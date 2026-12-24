'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const _moovCache = new Map();
const _inflight = new Map();
const MOOV_TTL = 15 * 60 * 1000;

function trimMap(m, max = 40) {
  while (m.size > max) m.delete(m.keys().next().value);
}

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const out = Buffer.allocUnsafe(8 + body.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, 4, 'latin1');
  body.copy(out, 8);
  return out;
}

function fullBox(type, version, flags, ...parts) {
  const hdr = Buffer.allocUnsafe(4);
  hdr[0] = version & 0xff;
  hdr[1] = (flags >>> 16) & 0xff;
  hdr[2] = (flags >>> 8) & 0xff;
  hdr[3] = flags & 0xff;
  return box(type, hdr, ...parts);
}

function findBoxes(buf, start, stop, name) {
  const out = [];
  let p = start;
  while (p + 8 <= stop) {
    let sz = buf.readUInt32BE(p);
    const tp = buf.slice(p + 4, p + 8).toString('latin1');
    let hdr = 8;
    if (sz === 1 && p + 16 <= stop) {
      sz = Number(buf.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (sz === 0) {
      sz = stop - p;
    }
    if (sz < hdr || p + sz > stop) break;
    if (!name || tp === name) out.push({ type: tp, off: p, hdr, sz, end: p + sz });
    p += sz;
  }
  return out;
}

function findBox(buf, start, stop, name) {
  return findBoxes(buf, start, stop, name)[0] || null;
}

async function fetchRange(url, headers, start, end, timeoutMs = 10500) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': UA,
          ...headers,
          Range: `bytes=${start}-${end}`,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (r.status === 200 || r.status === 206) {
        const cr = String(r.headers.get('content-range') || '');
        const totalMatch = /\/(\d+)\s*$/.exec(cr);
        const totalBytes = totalMatch ? Number(totalMatch[1]) : Number(r.headers.get('content-length') || 0);
        const ab = await r.arrayBuffer();
        const buf = Buffer.from(ab);
        if (r.status === 200 && buf.length > (end - start + 1) && start >= 0) {
          return { buf: buf.subarray(start, end + 1), totalBytes: buf.length, finalUrl: r.url || url };
        }
        return { buf, totalBytes, finalUrl: r.url || url };
      }
      try { if (r.body) await r.body.cancel(); } catch {}
      lastErr = new Error(`range-http-${r.status}`);
      if (r.status >= 400 && r.status < 500 && r.status !== 429) break;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((res) => setTimeout(res, 180));
  }
  throw lastErr || new Error('range-failed');
}

function parseTrack(buf, trakBox, trackId) {
  const tkhd = findBox(buf, trakBox.off + trakBox.hdr, trakBox.end, 'tkhd');
  const mdia = findBox(buf, trakBox.off + trakBox.hdr, trakBox.end, 'mdia');
  if (!mdia) return null;
  const mdhd = findBox(buf, mdia.off + mdia.hdr, mdia.end, 'mdhd');
  const hdlr = findBox(buf, mdia.off + mdia.hdr, mdia.end, 'hdlr');
  const minf = findBox(buf, mdia.off + mdia.hdr, mdia.end, 'minf');
  if (!mdhd || !hdlr || !minf) return null;

  const hdlrType = buf.slice(hdlr.off + 16, hdlr.off + 20).toString('latin1');
  if (hdlrType !== 'vide' && hdlrType !== 'soun') return null;

  const mdVer = buf[mdhd.off + 8];
  const timescale = mdVer === 1 ? buf.readUInt32BE(mdhd.off + 28) : buf.readUInt32BE(mdhd.off + 20);
  const mdDuration = mdVer === 1 ? Number(buf.readBigUInt64BE(mdhd.off + 32)) : buf.readUInt32BE(mdhd.off + 24);

  let widthFP = 0;
  let heightFP = 0;
  if (tkhd) {
    const tkVer = buf[tkhd.off + 8];
    const whOff = tkVer === 1 ? tkhd.off + 96 : tkhd.off + 84;
    if (whOff + 8 <= tkhd.end) {
      widthFP = buf.readUInt32BE(whOff);
      heightFP = buf.readUInt32BE(whOff + 4);
    }
  }

  const stbl = findBox(buf, minf.off + minf.hdr, minf.end, 'stbl');
  if (!stbl) return null;

  const stsd = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stsd');
  const stts = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stts');
  const ctts = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'ctts');
  const stss = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stss');
  const stsc = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stsc');
  const stsz = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stsz');
  const stco = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'stco');
  const co64 = findBox(buf, stbl.off + stbl.hdr, stbl.end, 'co64');
  if (!stsd || !stts || !stsc || !stsz || (!stco && !co64)) return null;

  // stsz -> sampleCount + sizes
  const uniSize = buf.readUInt32BE(stsz.off + 12);
  const sampleCount = buf.readUInt32BE(stsz.off + 16);
  const sizes = new Uint32Array(sampleCount);
  if (uniSize > 0) {
    sizes.fill(uniSize);
  } else {
    for (let i = 0; i < sampleCount; i++) {
      sizes[i] = buf.readUInt32BE(stsz.off + 20 + i * 4);
    }
  }

  // stco / co64 -> chunk offsets
  const chunkBox = stco || co64;
  const chunkCount = buf.readUInt32BE(chunkBox.off + 12);
  const chunkOffsets = new Float64Array(chunkCount);
  if (stco) {
    for (let i = 0; i < chunkCount; i++) chunkOffsets[i] = buf.readUInt32BE(stco.off + 16 + i * 4);
  } else {
    for (let i = 0; i < chunkCount; i++) chunkOffsets[i] = Number(buf.readBigUInt64BE(co64.off + 16 + i * 8));
  }

  // stsc -> sample offsets
  const stscCount = buf.readUInt32BE(stsc.off + 12);
  const stscEntries = [];
  for (let i = 0; i < stscCount; i++) {
    const base = stsc.off + 16 + i * 12;
    stscEntries.push({
      firstChunk: buf.readUInt32BE(base),
      samplesPerChunk: buf.readUInt32BE(base + 4),
    });
  }
  const offsets = new Float64Array(sampleCount);
  let sIdx = 0;
  let stscIdx = 0;
  for (let c = 1; c <= chunkCount && sIdx < sampleCount; c++) {
    while (stscIdx + 1 < stscEntries.length && c >= stscEntries[stscIdx + 1].firstChunk) {
      stscIdx++;
    }
    const spc = stscEntries[stscIdx].samplesPerChunk;
    let off = chunkOffsets[c - 1];
    for (let k = 0; k < spc && sIdx < sampleCount; k++) {
      offsets[sIdx] = off;
      off += sizes[sIdx];
      sIdx++;
    }
  }

  // stts -> sample durations & decode times
  const sttsCount = buf.readUInt32BE(stts.off + 12);
  const durations = new Uint32Array(sampleCount);
  let di = 0;
  for (let i = 0; i < sttsCount && di < sampleCount; i++) {
    const cnt = buf.readUInt32BE(stts.off + 16 + i * 8);
    const dur = buf.readUInt32BE(stts.off + 20 + i * 8);
    for (let k = 0; k < cnt && di < sampleCount; k++) durations[di++] = dur;
  }

  // ctts -> composition time offsets (optional)
  let ctsOffsets = null;
  if (ctts) {
    const cttsVer = buf[ctts.off + 8];
    const cttsCount = buf.readUInt32BE(ctts.off + 12);
    ctsOffsets = new Int32Array(sampleCount);
    let ci = 0;
    for (let i = 0; i < cttsCount && ci < sampleCount; i++) {
      const cnt = buf.readUInt32BE(ctts.off + 16 + i * 8);
      const val = cttsVer === 1 ? buf.readInt32BE(ctts.off + 20 + i * 8) : buf.readUInt32BE(ctts.off + 20 + i * 8);
      for (let k = 0; k < cnt && ci < sampleCount; k++) ctsOffsets[ci++] = val;
    }
  }

  // stss -> sync samples (0-based indices)
  const syncSet = new Set();
  if (stss) {
    const stssCount = buf.readUInt32BE(stss.off + 12);
    for (let i = 0; i < stssCount; i++) {
      syncSet.add(buf.readUInt32BE(stss.off + 16 + i * 4) - 1);
    }
  }

  // Cumulative decode times (start time of each sample in timescale units)
  const dts = new Float64Array(sampleCount + 1);
  let acc = 0;
  for (let i = 0; i < sampleCount; i++) {
    dts[i] = acc;
    acc += durations[i];
  }
  dts[sampleCount] = acc;

  return {
    trackId,
    type: hdlrType,
    timescale,
    duration: mdDuration || acc,
    widthFP,
    heightFP,
    stsdRaw: Buffer.from(buf.subarray(stsd.off, stsd.end)),
    hdlrRaw: Buffer.from(buf.subarray(hdlr.off, hdlr.end)),
    sampleCount,
    sizes,
    offsets,
    durations,
    ctsOffsets,
    syncSet,
    dts,
  };
}

function buildTrackInit(tr) {
  const tkhd = Buffer.allocUnsafe(80);
  tkhd.fill(0);
  // tkhd version 0: creation(4), mod(4), track_id(4), res(4), dur(4), res(8), layer(2), alt(2), vol(2), res(2), matrix(36), w(4), h(4)
  tkhd.writeUInt32BE(tr.trackId, 8);
  if (tr.type === 'soun') tkhd.writeUInt16BE(0x0100, 32);
  // Unity matrix
  tkhd.writeInt32BE(0x00010000, 36);
  tkhd.writeInt32BE(0x00010000, 52);
  tkhd.writeInt32BE(0x40000000, 68);
  if (tr.type === 'vide') {
    tkhd.writeUInt32BE(tr.widthFP, 72);
    tkhd.writeUInt32BE(tr.heightFP, 76);
  }
  const tkhdBox = fullBox('tkhd', 0, 0x000003, tkhd);

  const mdhd = Buffer.allocUnsafe(20);
  mdhd.fill(0);
  mdhd.writeUInt32BE(tr.timescale, 8);
  mdhd.writeUInt32BE(0, 12);
  mdhd.writeUInt16BE(0x55c4, 16); // und
  const mdhdBox = fullBox('mdhd', 0, 0, mdhd);

  const vmhdOrSmhd = tr.type === 'vide'
    ? fullBox('vmhd', 0, 1, Buffer.alloc(8))
    : fullBox('smhd', 0, 0, Buffer.alloc(4));

  const dref = fullBox('dref', 0, 0, Buffer.from([0, 0, 0, 1]), fullBox('url ', 0, 1));
  const dinf = box('dinf', dref);

  const emptyCount = Buffer.alloc(4);
  const emptyStsz = Buffer.alloc(8);
  const stbl = box(
    'stbl',
    tr.stsdRaw,
    fullBox('stts', 0, 0, emptyCount),
    fullBox('stsc', 0, 0, emptyCount),
    fullBox('stsz', 0, 0, emptyStsz),
    fullBox('stco', 0, 0, emptyCount)
  );

  const minf = box('minf', vmhdOrSmhd, dinf, stbl);
  const mdia = box('mdia', mdhdBox, tr.hdlrRaw, minf);
  return box('trak', tkhdBox, mdia);
}

function buildInitMp4(vide, soun) {
  const ftyp = box('ftyp', Buffer.from('isom\x00\x00\x02\x00isomiso6mp41', 'latin1'));
  const mvhd = Buffer.allocUnsafe(96);
  mvhd.fill(0);
  mvhd.writeUInt32BE(1000, 8); // timescale
  mvhd.writeUInt32BE(0, 12);   // duration 0 (fragmented)
  mvhd.writeUInt32BE(0x00010000, 16); // rate 1.0
  mvhd.writeUInt16BE(0x0100, 20);     // volume 1.0
  mvhd.writeInt32BE(0x00010000, 32);
  mvhd.writeInt32BE(0x00010000, 48);
  mvhd.writeInt32BE(0x40000000, 64);
  mvhd.writeUInt32BE(soun ? 3 : 2, 92); // next_track_id
  const mvhdBox = fullBox('mvhd', 0, 0, mvhd);

  const makeTrex = (tid, defFlags) => {
    const b = Buffer.alloc(20);
    b.writeUInt32BE(tid, 0);
    b.writeUInt32BE(1, 4); // default_sample_description_index
    b.writeUInt32BE(defFlags, 16);
    return fullBox('trex', 0, 0, b);
  };

  const parts = [mvhdBox, buildTrackInit(vide)];
  if (soun) parts.push(buildTrackInit(soun));
  parts.push(box('mvex', ...(soun ? [makeTrex(vide.trackId, 0x01010000), makeTrex(soun.trackId, 0x02000000)] : [makeTrex(vide.trackId, 0x01010000)])));
  return Buffer.concat([ftyp, box('moov', ...parts)]);
}

function buildSegments(vide, soun, targetSec = 6) {
  const segs = [];
  const keyframes = [];
  if (vide.syncSet.size > 0) {
    for (let i = 0; i < vide.sampleCount; i++) {
      if (vide.syncSet.has(i)) keyframes.push(i);
    }
  }
  if (!keyframes.length || keyframes[0] !== 0) keyframes.unshift(0);

  const boundaries = [0];
  let lastT = 0;
  for (let k = 1; k < keyframes.length; k++) {
    const s = keyframes[k];
    const t = vide.dts[s] / vide.timescale;
    if (t - lastT >= targetSec) {
      boundaries.push(s);
      lastT = t;
    }
  }
  boundaries.push(vide.sampleCount);

  let aCursor = 0;
  for (let b = 0; b < boundaries.length - 1; b++) {
    const vStart = boundaries[b];
    const vEnd = boundaries[b + 1];
    const tStart = vide.dts[vStart] / vide.timescale;
    const tEnd = vide.dts[vEnd] / vide.timescale;
    const dur = Math.max(0.1, tEnd - tStart);

    let aStart = aCursor;
    let aEnd = aCursor;
    if (soun) {
      const targetAudioDts = b === boundaries.length - 2
        ? soun.dts[soun.sampleCount]
        : tEnd * soun.timescale;
      while (aEnd < soun.sampleCount && soun.dts[aEnd] < targetAudioDts) aEnd++;
      aCursor = aEnd;
    }

    let minOff = vide.offsets[vStart];
    let maxOff = vide.offsets[vEnd - 1] + vide.sizes[vEnd - 1] - 1;
    if (soun && aEnd > aStart) {
      minOff = Math.min(minOff, soun.offsets[aStart]);
      maxOff = Math.max(maxOff, soun.offsets[aEnd - 1] + soun.sizes[aEnd - 1] - 1);
    }

    segs.push({
      index: b,
      duration: dur,
      vStart,
      vEnd,
      aStart,
      aEnd,
      fetchStart: minOff,
      fetchEnd: maxOff,
    });
  }
  return segs;
}

async function getParsedMp4(cacheKey, url, headers) {
  const hit = _moovCache.get(cacheKey);
  if (hit && Date.now() - hit.at < MOOV_TTL) return hit.data;
  if (_inflight.has(cacheKey)) return _inflight.get(cacheKey);

  const job = (async () => {
    const head = await fetchRange(url, headers, 0, 255, 6500);
    const hBuf = head.buf;
    const activeUrl = head.finalUrl || url;
    // Walk top-level box headers in head buffer (size may extend past hBuf.length)
    let moovBox = null;
    let p = 0;
    while (p + 8 <= hBuf.length) {
      let sz = hBuf.readUInt32BE(p);
      const tp = hBuf.slice(p + 4, p + 8).toString('latin1');
      let hdr = 8;
      if (sz === 1 && p + 16 <= hBuf.length) {
        sz = Number(hBuf.readBigUInt64BE(p + 8));
        hdr = 16;
      }
      if (sz < hdr) break;
      if (tp === 'moov') {
        moovBox = { type: tp, off: p, hdr, sz };
        break;
      }
      if (p + sz > hBuf.length) break;
      p += sz;
    }
    let fullBuf = null;
    let moovOffsetInFull = 0;

    if (moovBox) {
      const end = moovBox.off + moovBox.sz - 1;
      const got = await fetchRange(activeUrl, headers, 0, end, 9500);
      fullBuf = got.buf;
      moovOffsetInFull = moovBox.off;
    } else {
      // Fallback: check if moov is at the end of file
      const total = head.totalBytes;
      if (!total || total < 1024) throw new Error('moov-not-found');
      const tailStart = Math.max(0, total - 4 * 1024 * 1024);
      const got = await fetchRange(activeUrl, headers, tailStart, total - 1, 9500);
      // Scan boxes in tail buffer for moov signature
      for (let i = 0; i + 8 <= got.buf.length; i++) {
        if (got.buf[i + 4] === 0x6d && got.buf[i + 5] === 0x6f && got.buf[i + 6] === 0x6f && got.buf[i + 7] === 0x76) {
          const sz = got.buf.readUInt32BE(i);
          if (sz >= 64 && i + sz <= got.buf.length) {
            fullBuf = got.buf;
            moovOffsetInFull = i;
            break;
          }
        }
      }
      if (!fullBuf) throw new Error('moov-tail-not-found');
    }

    const moov = findBox(fullBuf, moovOffsetInFull, fullBuf.length, 'moov');
    if (!moov) throw new Error('moov-parse-fail');
    const traks = findBoxes(fullBuf, moov.off + moov.hdr, moov.end, 'trak');
    let vide = null;
    let soun = null;
    for (const t of traks) {
      const parsed = parseTrack(fullBuf, t, t === traks[0] ? 1 : 2);
      if (!parsed) continue;
      if (parsed.type === 'vide' && !vide) { parsed.trackId = 1; vide = parsed; }
      else if (parsed.type === 'soun' && !soun) { parsed.trackId = 2; soun = parsed; }
    }
    if (!vide) throw new Error('no-video-track');

    const initBuf = buildInitMp4(vide, soun);
    const segments = buildSegments(vide, soun, 4);
    const data = { vide, soun, initBuf, segments, resolvedUrl: activeUrl };
    trimMap(_moovCache, 32);
    _moovCache.set(cacheKey, { at: Date.now(), data });
    return data;
  })().finally(() => {
    _inflight.delete(cacheKey);
  });

  _inflight.set(cacheKey, job);
  return job;
}

function buildTraf(tr, startSample, endSample, includeFlags, dataOffsetPlaceholder) {
  const count = Math.max(0, endSample - startSample);
  const tfhdBody = Buffer.allocUnsafe(4);
  tfhdBody.writeUInt32BE(tr.trackId, 0);
  const tfhd = fullBox('tfhd', 0, 0x020000, tfhdBody); // default-base-is-moof

  const tfdtBody = Buffer.allocUnsafe(8);
  tfdtBody.writeBigUInt64BE(BigInt(Math.round(tr.dts[startSample])), 0);
  const tfdt = fullBox('tfdt', 1, 0, tfdtBody);

  const hasCts = Boolean(tr.ctsOffsets && includeFlags);
  let trunFlags = 0x0001 | 0x0100 | 0x0200; // data-offset + duration + size
  if (includeFlags) trunFlags |= 0x0400; // sample-flags
  if (hasCts) trunFlags |= 0x0800; // sample-composition-time-offset

  const fieldsPerSample = 2 + (includeFlags ? 1 : 0) + (hasCts ? 1 : 0);
  const trunBody = Buffer.allocUnsafe(8 + count * fieldsPerSample * 4);
  trunBody.writeUInt32BE(count, 0);
  trunBody.writeInt32BE(dataOffsetPlaceholder, 4);

  let p = 8;
  for (let i = startSample; i < endSample; i++) {
    trunBody.writeUInt32BE(tr.durations[i], p); p += 4;
    trunBody.writeUInt32BE(tr.sizes[i], p); p += 4;
    if (includeFlags) {
      const isSync = tr.syncSet.size === 0 || tr.syncSet.has(i);
      trunBody.writeUInt32BE(isSync ? 0x02000000 : 0x01010000, p);
      p += 4;
    }
    if (hasCts) {
      trunBody.writeInt32BE(tr.ctsOffsets[i], p);
      p += 4;
    }
  }
  const trun = fullBox('trun', hasCts ? 1 : 0, trunFlags, trunBody);
  return { traf: box('traf', tfhd, tfdt, trun), dataOffsetRelInTraf: -1 };
}

async function buildSegmentM4s(parsed, segIdx, url, headers) {
  const seg = parsed.segments[segIdx];
  if (!seg) throw new Error('seg-oob');
  const targetUrl = parsed.resolvedUrl || url;
  const { buf } = await fetchRange(targetUrl, headers, seg.fetchStart, seg.fetchEnd, 12000);
  const base = seg.fetchStart;

  const { vide, soun } = parsed;
  const vChunks = [];
  let vTotal = 0;
  for (let i = seg.vStart; i < seg.vEnd; i++) {
    const rel = vide.offsets[i] - base;
    const sz = vide.sizes[i];
    if (rel < 0 || rel + sz > buf.length) throw new Error('v-sample-oob');
    vChunks.push(buf.subarray(rel, rel + sz));
    vTotal += sz;
  }

  const aChunks = [];
  let aTotal = 0;
  if (soun && seg.aEnd > seg.aStart) {
    for (let i = seg.aStart; i < seg.aEnd; i++) {
      const rel = soun.offsets[i] - base;
      const sz = soun.sizes[i];
      if (rel < 0 || rel + sz > buf.length) throw new Error('a-sample-oob');
      aChunks.push(buf.subarray(rel, rel + sz));
      aTotal += sz;
    }
  }

  const mfhdBody = Buffer.allocUnsafe(4);
  mfhdBody.writeUInt32BE(segIdx + 1, 0);
  const mfhd = fullBox('mfhd', 0, 0, mfhdBody);

  const vTraf = buildTraf(vide, seg.vStart, seg.vEnd, true, 0).traf;
  const trafs = [vTraf];
  if (soun && seg.aEnd > seg.aStart) {
    trafs.push(buildTraf(soun, seg.aStart, seg.aEnd, false, 0).traf);
  }
  const moof = box('moof', mfhd, ...trafs);

  // Walk moof -> traf -> trun cleanly to patch data_offset
  const vDataOffset = moof.length + 8;
  const aDataOffset = vDataOffset + vTotal;
  const trafsFound = findBoxes(moof, 8, moof.length, 'traf');
  trafsFound.forEach((trBox, idx) => {
    const trunBox = findBox(moof, trBox.off + trBox.hdr, trBox.end, 'trun');
    if (trunBox) {
      moof.writeInt32BE(idx === 0 ? vDataOffset : aDataOffset, trunBox.off + 16);
    }
  });

  const mdatHdr = Buffer.allocUnsafe(8);
  mdatHdr.writeUInt32BE(8 + vTotal + aTotal, 0);
  mdatHdr.write('mdat', 4, 4, 'latin1');

  return Buffer.concat([moof, mdatHdr, ...vChunks, ...aChunks]);
}

function renderPlaylistM3u8(parsed, segBaseUrl, initUrl) {
  const maxDur = Math.max(1, Math.ceil(Math.max(...parsed.segments.map((s) => s.duration))));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-TARGETDURATION:' + maxDur,
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MAP:URI="${initUrl}"`,
  ];
  for (const s of parsed.segments) {
    lines.push(`#EXTINF:${s.duration.toFixed(3)},`);
    lines.push(`${segBaseUrl}${s.index}.m4s`);
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

module.exports = {
  getParsedMp4,
  buildSegmentM4s,
  renderPlaylistM3u8,
};
