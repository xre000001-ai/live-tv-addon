'use strict';

const crypto = require('crypto');
const proxyPool = require('./proxy_pool');
const segmentBuffer = require('./segment_buffer');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';
const INIT_CACHE = new Map();
const INIT_INFLIGHT = new Map();
const INIT_CACHE_TTL_MS = 30 * 60 * 1000;
const INIT_CACHE_MAX = 200;
const MPD_CACHE = new Map();
const MPD_IN_FLIGHT = new Map();
const MPD_CACHE_TTL_MS = 1500;
const MPD_CACHE_MAX = 80;
const MPD_HEIGHT_CACHE = new Map();
const MPD_HEIGHT_TTL_MS = 10 * 60 * 1000;
const MPD_HEIGHT_MAX = 500;
const LICENSE_KEY_CACHE = new Map();
const LICENSE_KEY_TTL_MS = 30 * 60 * 1000;
const SEG_WATCHER_REF = new Map(); // segCacheKey -> { watcherKey, pollFn, intervalMs }
const SEG_NEXT_MAP = new Map(); // segCacheKey -> [{ url, headers, keyHex, ivSize, fetchOpts }]
const LAST_260_SEGS = new Set(); // segment URLs that returned HTTP 260 (unready live edge)
const MPD_SEQ_TRACKER = new Map(); // repKey -> { segToSeq: Map, segToDisc: Map, maxSeq: number, maxDisc: number, lastUpdatedAt: number }
const MPD_SEQ_TRACKER_MAX = 400;

function normalizeMpdSeqUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (/^(?:hdntl|__hdnea__|token|tok|exp|hmac|st|acl|sig|auth)$/i.test(k)) continue;
      kept.push(`${k}=${v}`);
    }
    kept.sort();
    return `${u.origin}${u.pathname}${kept.length ? '?' + kept.join('&') : ''}`;
  } catch (_) {
    return String(rawUrl || '');
  }
}

function stableDashSegKey(seg) {
  let pathPart = '';
  try {
    pathPart = new URL(String(seg && seg.url || '')).pathname;
  } catch (_) {
    pathPart = String(seg && seg.url || '');
  }
  const pId = seg && (seg.periodId !== undefined ? seg.periodId : seg.periodIdx);
  return `${pId ?? ''}|${pathPart}`;
}

function applyMonotonicHlsSequence(parsed, mpdUrl) {
  if (!parsed || !parsed.isDynamic || !mpdUrl) return parsed;
  const baseUrl = normalizeMpdSeqUrl(mpdUrl);
  const now = Date.now();
  const trackList = [
    ...(Array.isArray(parsed.videoReps) ? parsed.videoReps.map((r) => ({ kind: 'v', rep: r })) : []),
    ...(Array.isArray(parsed.audioReps) ? parsed.audioReps.map((r) => ({ kind: 'a', rep: r })) : []),
  ];

  for (const item of trackList) {
    const rep = item.rep;
    if (!rep || !Array.isArray(rep.segments) || !rep.segments.length) continue;
    const repKey = `${baseUrl}|${item.kind}:${rep.id || '0'}`;
    let tracker = MPD_SEQ_TRACKER.get(repKey);
    if (!tracker) {
      if (MPD_SEQ_TRACKER.size >= MPD_SEQ_TRACKER_MAX) {
        const oldestKey = MPD_SEQ_TRACKER.keys().next().value;
        if (oldestKey) MPD_SEQ_TRACKER.delete(oldestKey);
      }
      const firstNum = Number(rep.segments[0].hlsSeq ?? rep.segments[0].number) || 1;
      tracker = {
        segToSeq: new Map(),
        segToDisc: new Map(),
        windowSegs: [],
        maxSeq: firstNum - 1,
        maxDisc: Number(rep.discontinuityBase) || 0,
        lastUpdatedAt: now,
      };
      MPD_SEQ_TRACKER.set(repKey, tracker);
    } else {
      MPD_SEQ_TRACKER.delete(repKey);
      MPD_SEQ_TRACKER.set(repKey, tracker);
    }

    const keys = rep.segments.map((s) => stableDashSegKey(s));
    let firstHitIdx = -1;
    for (let i = 0; i < keys.length; i++) {
      if (tracker.segToSeq.has(keys[i])) {
        firstHitIdx = i;
        break;
      }
    }

    if (firstHitIdx >= 0) {
      const hitSeq = tracker.segToSeq.get(keys[firstHitIdx]);
      const hitDisc = tracker.segToDisc.get(keys[firstHitIdx]) || 0;
      let curDisc = hitDisc;
      for (let i = firstHitIdx - 1; i >= 0; i--) {
        const backSeq = Math.max(0, hitSeq - (firstHitIdx - i));
        rep.segments[i].hlsSeq = backSeq;
        if (!tracker.segToSeq.has(keys[i])) {
          tracker.segToSeq.set(keys[i], backSeq);
          tracker.segToDisc.set(keys[i], hitDisc);
        }
      }
      for (let i = firstHitIdx; i < rep.segments.length; i++) {
        const k = keys[i];
        const seg = rep.segments[i];
        if (tracker.segToSeq.has(k)) {
          seg.hlsSeq = tracker.segToSeq.get(k);
          curDisc = tracker.segToDisc.get(k) ?? curDisc;
        } else {
          tracker.maxSeq += 1;
          if (seg.discontinuity) curDisc += 1;
          seg.hlsSeq = tracker.maxSeq;
          tracker.segToSeq.set(k, seg.hlsSeq);
          tracker.segToDisc.set(k, curDisc);
        }
      }
      tracker.maxDisc = Math.max(tracker.maxDisc, curDisc);
    } else {
      const avgDur = rep.segments.reduce((s, x) => s + (Number(x.durationSec) || 2), 0) / rep.segments.length;
      if (tracker.segToSeq.size > 0) {
        const elapsedSegs = Math.max(1, Math.round(((now - tracker.lastUpdatedAt) / 1000) / Math.max(0.8, avgDur)));
        tracker.maxSeq += elapsedSegs;
      }
      let curDisc = tracker.maxDisc;
      for (let i = 0; i < rep.segments.length; i++) {
        const seg = rep.segments[i];
        const k = keys[i];
        tracker.maxSeq += 1;
        if (i === 0 && tracker.segToSeq.size > 0 && seg.discontinuity) curDisc += 1;
        else if (i > 0 && seg.discontinuity) curDisc += 1;
        seg.hlsSeq = tracker.maxSeq;
        tracker.segToSeq.set(k, seg.hlsSeq);
        tracker.segToDisc.set(k, curDisc);
      }
      tracker.maxDisc = curDisc;
    }

    const firstKey = stableDashSegKey(rep.segments[0]);
    if (firstKey && tracker.segToDisc.has(firstKey)) {
      rep.discontinuityBase = tracker.segToDisc.get(firstKey);
    }
    tracker.lastUpdatedAt = now;

    if (tracker.segToSeq.size > 1200) {
      const drop = tracker.segToSeq.size - 600;
      let n = 0;
      for (const oldK of tracker.segToSeq.keys()) {
        tracker.segToSeq.delete(oldK);
        tracker.segToDisc.delete(oldK);
        if (++n >= drop) break;
      }
    }
  }
  return parsed;
}

function markSeg260(url) {
  if (!url) return;
  if (LAST_260_SEGS.size > 300) LAST_260_SEGS.clear();
  LAST_260_SEGS.add(url);
}

function parseBoxes(buf, start = 0, end = buf.length) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let sz = buf.readUInt32BE(p);
    const type = buf.subarray(p + 4, p + 8).toString('ascii');
    let hdr = 8;
    if (sz === 1 && p + 16 <= end) {
      sz = Number(buf.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (sz === 0) {
      sz = end - p;
    }
    if (sz < hdr || p + sz > end) break;
    out.push({ type, start: p, hdr, size: sz, dataStart: p + hdr, end: p + sz });
    p += sz;
  }
  return out;
}

function makeBox(type, payload) {
  const b = Buffer.allocUnsafe(8 + payload.length);
  b.writeUInt32BE(8 + payload.length, 0);
  b.write(type, 4, 4, 'ascii');
  payload.copy(b, 8);
  return b;
}

function cleanInitAndGetIvSize(buf) {
  let defaultIvSize = 8;
  let defaultConstantIv = null;
  let defaultKid = '';

  function readTenc(tencStart, tencEnd) {
    if (tencEnd - tencStart < 24) return;
    const version = buf[tencStart];
    defaultIvSize = buf[tencStart + 7];
    const kidHex = buf.subarray(tencStart + 8, tencStart + 24).toString('hex');
    if (kidHex && !/^0+$/.test(kidHex)) defaultKid = kidHex;
    if (defaultIvSize === 0 && version >= 1 && tencEnd - tencStart >= 25) {
      const cLen = buf[tencStart + 24];
      if (tencStart + 25 + cLen <= tencEnd) {
        defaultConstantIv = Buffer.from(buf.subarray(tencStart + 25, tencStart + 25 + cLen));
      }
    }
  }

  function rebuild(s, e) {
    const boxes = parseBoxes(buf, s, e);
    const chunks = [];
    for (const bx of boxes) {
      if (bx.type === 'pssh') continue;
      if (bx.type === 'sinf') {
        for (const sb of parseBoxes(buf, bx.dataStart, bx.end)) {
          if (sb.type === 'schi') {
            for (const tb of parseBoxes(buf, sb.dataStart, sb.end)) {
              if (tb.type === 'tenc') readTenc(tb.dataStart, tb.end);
            }
          }
        }
        continue;
      }
      if (
        bx.type === 'moov' ||
        bx.type === 'trak' ||
        bx.type === 'mdia' ||
        bx.type === 'minf' ||
        bx.type === 'stbl'
      ) {
        chunks.push(makeBox(bx.type, rebuild(bx.dataStart, bx.end)));
      } else if (bx.type === 'stsd') {
        if (bx.end - bx.dataStart < 8) {
          chunks.push(buf.subarray(bx.start, bx.end));
          continue;
        }
        const head = buf.subarray(bx.dataStart, bx.dataStart + 8);
        const inner = rebuild(bx.dataStart + 8, bx.end);
        chunks.push(makeBox('stsd', Buffer.concat([head, inner])));
      } else if (bx.type === 'encv' || bx.type === 'enca') {
        const entryHdrLen = bx.type === 'encv' ? 78 : 28;
        if (bx.end - bx.dataStart < entryHdrLen) {
          chunks.push(buf.subarray(bx.start, bx.end));
          continue;
        }
        const entryHdr = buf.subarray(bx.dataStart, bx.dataStart + entryHdrLen);
        let origFmt = bx.type === 'encv' ? 'avc1' : 'mp4a';
        for (const cb of parseBoxes(buf, bx.dataStart + entryHdrLen, bx.end)) {
          if (cb.type === 'sinf') {
            for (const sb of parseBoxes(buf, cb.dataStart, cb.end)) {
              if (sb.type === 'frma' && sb.end - sb.dataStart >= 4) {
                origFmt = buf.subarray(sb.dataStart, sb.dataStart + 4).toString('ascii');
              }
              if (sb.type === 'schi') {
                for (const tb of parseBoxes(buf, sb.dataStart, sb.end)) {
                  if (tb.type === 'tenc') readTenc(tb.dataStart, tb.end);
                }
              }
            }
          }
        }
        const inner = rebuild(bx.dataStart + entryHdrLen, bx.end);
        chunks.push(makeBox(origFmt, Buffer.concat([entryHdr, inner])));
      } else {
        chunks.push(buf.subarray(bx.start, bx.end));
      }
    }
    return Buffer.concat(chunks);
  }

  return {
    buf: rebuild(0, buf.length),
    defaultIvSize,
    defaultConstantIv,
    defaultKid,
  };
}

function decryptCencSegment(rawSegBuf, keyHex, defaultIvSize = 8) {
  if (!keyHex) return rawSegBuf;
  const cleanHex = String(keyHex).replace(/[^0-9a-fA-F]/g, '');
  if (cleanHex.length !== 32) return rawSegBuf;

  const segBuf = Buffer.from(rawSegBuf);
  const key = Buffer.from(cleanHex, 'hex');
  const topBoxes = parseBoxes(segBuf);
  const outChunks = [];

  for (let bi = 0; bi < topBoxes.length; bi++) {
    const bx = topBoxes[bi];
    if (bx.type !== 'moof') {
      outChunks.push(segBuf.subarray(bx.start, bx.end));
      continue;
    }

    const moofKids = parseBoxes(segBuf, bx.dataStart, bx.end);
    let trunSamples = [];
    let sencEntries = [];
    let defaultSampleSize = 0;

    for (const k of moofKids) {
      if (k.type !== 'traf') continue;
      for (const tk of parseBoxes(segBuf, k.dataStart, k.end)) {
        if (tk.type === 'tfhd') {
          const flags = segBuf.readUInt32BE(tk.dataStart) & 0xffffff;
          let off = tk.dataStart + 8;
          if (flags & 0x01) off += 8;
          if (flags & 0x02) off += 4;
          if (flags & 0x08) off += 4;
          if (flags & 0x10 && off + 4 <= tk.end) defaultSampleSize = segBuf.readUInt32BE(off);
        } else if (tk.type === 'trun') {
          const flags = segBuf.readUInt32BE(tk.dataStart) & 0xffffff;
          const cnt = segBuf.readUInt32BE(tk.dataStart + 4);
          let off = tk.dataStart + 8;
          if (flags & 0x01) off += 4;
          if (flags & 0x04) off += 4;
          for (let i = 0; i < cnt && off <= tk.end; i++) {
            let sz = defaultSampleSize;
            if (flags & 0x100) off += 4;
            if (flags & 0x200 && off + 4 <= tk.end) {
              sz = segBuf.readUInt32BE(off);
              off += 4;
            }
            if (flags & 0x400) off += 4;
            if (flags & 0x800) off += 4;
            trunSamples.push(sz);
          }
        } else if (tk.type === 'senc') {
          const flags = segBuf.readUInt32BE(tk.dataStart) & 0xffffff;
          const cnt = segBuf.readUInt32BE(tk.dataStart + 4);
          let off = tk.dataStart + 8;
          const useSub = !!(flags & 0x02);
          let ivSz = defaultIvSize || 8;
          if (!useSub && cnt > 0) {
            const rem = tk.end - off;
            if (rem === cnt * 16) ivSz = 16;
            else if (rem === cnt * 8) ivSz = 8;
          }
          for (let i = 0; i < cnt && off + ivSz <= tk.end; i++) {
            const ivRaw = segBuf.subarray(off, off + ivSz);
            off += ivSz;
            const iv16 = Buffer.alloc(16);
            ivRaw.copy(iv16, 0, 0, Math.min(16, ivRaw.length));
            let subs = null;
            if (useSub && off + 2 <= tk.end) {
              const subCnt = segBuf.readUInt16BE(off);
              off += 2;
              subs = [];
              for (let j = 0; j < subCnt && off + 6 <= tk.end; j++) {
                const clr = segBuf.readUInt16BE(off);
                const enc = segBuf.readUInt32BE(off + 2);
                off += 6;
                subs.push([clr, enc]);
              }
            }
            sencEntries.push({ iv16, subs });
          }
        }
      }
    }

    let mdatBx = null;
    for (let j = bi + 1; j < topBoxes.length; j++) {
      if (topBoxes[j].type === 'mdat') {
        mdatBx = topBoxes[j];
        break;
      }
      if (topBoxes[j].type === 'moof') break;
    }

    if (mdatBx && sencEntries.length) {
      let mOff = mdatBx.dataStart;
      for (let i = 0; i < sencEntries.length; i++) {
        const sSz = trunSamples[i] || 0;
        const { iv16, subs } = sencEntries[i];
        const cipher = crypto.createDecipheriv('aes-128-ctr', key, iv16);
        if (subs && subs.length) {
          let sPos = mOff;
          for (const [clr, enc] of subs) {
            sPos += clr;
            if (enc > 0 && sPos + enc <= mdatBx.end) {
              const dec = cipher.update(segBuf.subarray(sPos, sPos + enc));
              dec.copy(segBuf, sPos);
              sPos += enc;
            }
          }
        } else if (sSz > 0 && mOff + sSz <= mdatBx.end) {
          const dec = cipher.update(segBuf.subarray(mOff, mOff + sSz));
          dec.copy(segBuf, mOff);
        }
        mOff += sSz;
      }
    }

    const strippedMoofKids = [];
    for (const k of moofKids) {
      if (k.type === 'pssh') continue;
      if (k.type !== 'traf') {
        strippedMoofKids.push(segBuf.subarray(k.start, k.end));
        continue;
      }
      const tKids = [];
      for (const tk of parseBoxes(segBuf, k.dataStart, k.end)) {
        if (tk.type === 'senc' || tk.type === 'saio' || tk.type === 'saiz' || tk.type === 'sbgp' || tk.type === 'sgpd' || tk.type === 'pssh') {
          continue;
        }
        tKids.push(Buffer.from(segBuf.subarray(tk.start, tk.end)));
      }
      strippedMoofKids.push(makeBox('traf', Buffer.concat(tKids)));
    }

    const newMoof = makeBox('moof', Buffer.concat(strippedMoofKids));
    const delta = newMoof.length - bx.size;
    if (delta !== 0) {
      for (const k of parseBoxes(newMoof, 8, newMoof.length)) {
        if (k.type !== 'traf') continue;
        for (const tk of parseBoxes(newMoof, k.dataStart, k.end)) {
          if (tk.type === 'trun') {
            const flags = newMoof.readUInt32BE(tk.dataStart) & 0xffffff;
            if (flags & 0x01) {
              const oldOff = newMoof.readInt32BE(tk.dataStart + 8);
              newMoof.writeInt32BE(oldOff + delta, tk.dataStart + 8);
            }
          }
        }
      }
    }
    outChunks.push(newMoof);
  }

  return Buffer.concat(outChunks);
}

function parseXmlAttrs(attrStr) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr))) {
    attrs[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }
  return attrs;
}

function parseIsoDurationSec(dur) {
  const m = String(dur || '').match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!m) return 0;
  return (parseFloat(m[1] || '0') * 3600) + (parseFloat(m[2] || '0') * 60) + parseFloat(m[3] || '0');
}

function expandTemplate(tmpl, vars) {
  return String(tmpl || '')
    .replace(/\$RepresentationID\$/g, String(vars.repId || ''))
    .replace(/\$Bandwidth\$/g, String(vars.bandwidth || ''))
    .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, pad) => {
      const s = String(vars.number ?? '');
      return pad ? s.padStart(parseInt(pad, 10), '0') : s;
    })
    .replace(/\$Time(?:%0(\d+)d)?\$/g, (_, pad) => {
      const s = String(vars.time ?? '');
      return pad ? s.padStart(parseInt(pad, 10), '0') : s;
    })
    .replace(/\$\$/g, '$');
}

function parseMpdDocument(xml, mpdUrl) {
  const text = String(xml || '');
  const mpdMatch = text.match(/<MPD\b([^>]*)>/i);
  const mpdAttrs = parseXmlAttrs(mpdMatch ? mpdMatch[1] : '');
  const isDynamic = String(mpdAttrs.type || 'static').toLowerCase() === 'dynamic';

  // Extract MPD-level BaseURL (before first <Period> if present)
  const firstPeriodPos = text.search(/<Period\b/i);
  const mpdHeaderScope = firstPeriodPos >= 0 ? text.slice(0, firstPeriodPos) : text;
  const mpdBaseM = mpdHeaderScope.match(/<BaseURL>([^<]+)<\/BaseURL>/i);
  let mpdDocBase = mpdUrl;
  if (mpdBaseM && mpdBaseM[1]) {
    try { mpdDocBase = new URL(mpdBaseM[1].trim(), mpdUrl).toString(); } catch (_) {}
  }
  const kidM = text.match(/default_KID="([0-9a-fA-F-]{32,36})"/i);
  const defaultKid = kidM ? kidM[1].replace(/-/g, '').toLowerCase() : '';

  // Parse ALL <Period> elements so live multi-period DASH streams (ad breaks / program switches) advance seamlessly
  const periodMatches = [...text.matchAll(/<Period\b([^>]*)>([\s\S]*?)<\/Period>/gi)];
  const periodScopes = periodMatches.length
    ? periodMatches.map((pm, idx) => ({ attrs: parseXmlAttrs(pm[1]), body: pm[2], idx }))
    : [{ attrs: {}, body: text, idx: 0 }];

  const videoMap = new Map();
  const audioMap = new Map();

  for (const pScope of periodScopes) {
    const scope = pScope.body;
    const pIdx = pScope.idx;
    const pId = pScope.attrs.id || String(pIdx);
    const firstAdaptPos = scope.search(/<AdaptationSet\b/i);
    const pHeaderScope = firstAdaptPos >= 0 ? scope.slice(0, firstAdaptPos) : scope;
    const pBaseM = pHeaderScope.match(/<BaseURL>([^<]+)<\/BaseURL>/i);
    let docBase = mpdDocBase;
    if (pBaseM && pBaseM[1]) {
      try { docBase = new URL(pBaseM[1].trim(), mpdDocBase).toString(); } catch (_) {}
    }

    const adaptRe = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
    let am;
    while ((am = adaptRe.exec(scope))) {
      const aAttrs = parseXmlAttrs(am[1]);
      const aBody = am[2];
      const aKidM = aBody.match(/default_KID="([0-9a-fA-F-]{32,36})"/i);
      const adaptKid = aKidM ? aKidM[1].replace(/-/g, '').toLowerCase() : '';
      const mime = (aAttrs.mimeType || aAttrs.contentType || '').toLowerCase();
      const adaptTmplM = aBody.match(/<SegmentTemplate\b([^>]*)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/i);
      const adaptTmplAttrs = adaptTmplM ? parseXmlAttrs(adaptTmplM[1]) : null;
      const adaptTmplBody = adaptTmplM ? (adaptTmplM[2] || '') : '';

      const repRe = /<Representation\b([^>]*)(?:\/>|>([\s\S]*?)<\/Representation>)/gi;
      let rm;
      while ((rm = repRe.exec(aBody))) {
        const rAttrs = parseXmlAttrs(rm[1]);
        const rBody = rm[2] || '';
        const rKidM = rBody.match(/default_KID="([0-9a-fA-F-]{32,36})"/i);
        const repKid = (rKidM ? rKidM[1].replace(/-/g, '').toLowerCase() : '') || adaptKid || defaultKid;
        const rMime = (rAttrs.mimeType || mime || '').toLowerCase();
        const codecs = rAttrs.codecs || aAttrs.codecs || '';
        const isVideo = rMime.includes('video') || (!rMime && (rAttrs.width || /^avc|^hev|^hvc|^vp|^av01/i.test(codecs)));
        const isAudio = rMime.includes('audio') || (!rMime && /^mp4a|^ac-3|^ec-3|^opus/i.test(codecs));
        if (!isVideo && !isAudio) continue;

        const repTmplM = rBody.match(/<SegmentTemplate\b([^>]*)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/i);
        const tAttrs = Object.assign({}, adaptTmplAttrs || {}, repTmplM ? parseXmlAttrs(repTmplM[1]) : {});
        const tBody = (repTmplM && repTmplM[2]) || adaptTmplBody || '';
        if (!tAttrs.media) continue;

        const timescale = Math.max(1, parseInt(tAttrs.timescale || '1', 10) || 1);
        const startNumber = Math.max(0, parseInt(tAttrs.startNumber || '1', 10) || 1);
        const repBaseM = rBody.match(/<BaseURL>([^<]+)<\/BaseURL>/i);
        let repBase = docBase;
        if (repBaseM && repBaseM[1]) {
          try { repBase = new URL(repBaseM[1].trim(), docBase).toString(); } catch (_) {}
        }

        const initTmpl = tAttrs.initialization || '';
        const initUrl = initTmpl
          ? new URL(expandTemplate(initTmpl, { repId: rAttrs.id, bandwidth: rAttrs.bandwidth }), repBase).toString()
          : '';

        const pSegs = [];
        const tlM = tBody.match(/<SegmentTimeline\b[^>]*>([\s\S]*?)<\/SegmentTimeline>/i);
        if (tlM) {
          let curT = 0;
          let curN = startNumber;
          const sNodes = [];
          const sRe = /<S\b([^>]*)\/?>/gi;
          let sm;
          while ((sm = sRe.exec(tlM[1]))) sNodes.push(parseXmlAttrs(sm[1]));
          for (let si = 0; si < sNodes.length; si++) {
            const sa = sNodes[si];
            if (sa.t !== undefined) curT = Number(sa.t);
            const d = Number(sa.d || 0);
            const r = sa.r !== undefined ? Number(sa.r) : 0;
            if (d <= 0) continue;
            let count = r >= 0 ? (r + 1) : 1;
            if (r < 0 && sNodes[si + 1] && sNodes[si + 1].t !== undefined) {
              const nextT = Number(sNodes[si + 1].t);
              if (nextT > curT) count = Math.max(1, Math.min(500, Math.round((nextT - curT) / d)));
            } else if (r < 0 && !sNodes[si + 1]) {
              if (isDynamic && mpdAttrs.availabilityStartTime) {
                const availMs = Date.parse(mpdAttrs.availabilityStartTime);
                if (Number.isFinite(availMs)) {
                  const elapsedTicks = Math.max(0, ((Date.now() - availMs) / 1000 - 4) * timescale);
                  if (elapsedTicks > curT) count = Math.max(1, Math.min(500, Math.floor((elapsedTicks - curT) / d)));
                }
              } else if (mpdAttrs.mediaPresentationDuration) {
                const totalTicks = parseIsoDurationSec(mpdAttrs.mediaPresentationDuration) * timescale;
                if (totalTicks > curT) count = Math.max(1, Math.min(2000, Math.ceil((totalTicks - curT) / d)));
              }
            }
            for (let k = 0; k < count; k++) {
              const segUrl = new URL(
                expandTemplate(tAttrs.media, {
                  repId: rAttrs.id,
                  bandwidth: rAttrs.bandwidth,
                  number: curN,
                  time: curT,
                }),
                repBase
              ).toString();
              pSegs.push({
                number: curN,
                durationSec: d / timescale,
                url: segUrl,
                initUrl,
                kid: repKid,
                periodIdx: pIdx,
                periodId: pId,
              });
              curT += d;
              curN += 1;
            }
          }
        } else if (tAttrs.duration) {
          const segDurSec = Number(tAttrs.duration) / timescale;
          if (segDurSec > 0) {
            let endN = startNumber + 7;
            let beginN = startNumber;
            if (isDynamic && mpdAttrs.availabilityStartTime) {
              const availMs = Date.parse(mpdAttrs.availabilityStartTime);
              if (Number.isFinite(availMs)) {
                const periodStartSec = parseIsoDurationSec(pScope.attrs.start || '');
                const leadSec = Math.max(4, segDurSec * 2);
                const elapsedSec = Math.max(0, (Date.now() - availMs) / 1000 - periodStartSec - leadSec);
                const curNum = startNumber + Math.max(0, Math.floor(elapsedSec / segDurSec));
                const targetWinSegs = Math.min(20, Math.max(8, Math.ceil(20 / Math.max(0.8, segDurSec))));
                endN = curNum;
                beginN = Math.max(startNumber, endN - (targetWinSegs - 1));
              }
            } else if (mpdAttrs.mediaPresentationDuration) {
              const totalSec = parseIsoDurationSec(mpdAttrs.mediaPresentationDuration);
              if (totalSec > 0) {
                const totalCnt = Math.min(2000, Math.ceil(totalSec / segDurSec));
                endN = startNumber + totalCnt - 1;
              }
            }
            for (let n = beginN; n <= endN; n++) {
              const segUrl = new URL(
                expandTemplate(tAttrs.media, {
                  repId: rAttrs.id,
                  bandwidth: rAttrs.bandwidth,
                  number: n,
                  time: (n - startNumber) * Number(tAttrs.duration),
                }),
                repBase
              ).toString();
              pSegs.push({
                number: n,
                durationSec: segDurSec,
                url: segUrl,
                initUrl,
                kid: repKid,
                periodIdx: pIdx,
                periodId: pId,
              });
            }
          }
        }

        if (!pSegs.length) continue;
        const tMap = isVideo ? videoMap : audioMap;
        const w = parseInt(rAttrs.width || '0', 10) || 0;
        const h = parseInt(rAttrs.height || '0', 10) || 0;
        const bw = parseInt(rAttrs.bandwidth || '0', 10) || 0;
        const repId = rAttrs.id || String(tMap.size + 1);
        const matchKey = isVideo
          ? (rAttrs.id ? `id:${rAttrs.id}` : `res:${w}x${h}:${bw}`)
          : (rAttrs.id ? `id:${rAttrs.id}` : `aud:${aAttrs.lang || 'und'}:${bw}`);

        let entry = tMap.get(matchKey);
        if (!entry) {
          entry = {
            id: repId,
            bandwidth: bw,
            width: w,
            height: h,
            codecs,
            lang: aAttrs.lang || 'und',
            kid: repKid,
            initUrl,
            segments: [],
            isDynamic,
          };
          tMap.set(matchKey, entry);
        } else {
          if (bw) entry.bandwidth = bw;
          if (w) entry.width = w;
          if (h) entry.height = h;
          if (repKid) entry.kid = repKid;
          if (initUrl) entry.initUrl = initUrl;
        }
        const prevSeg = entry.segments[entry.segments.length - 1];
        for (let si = 0; si < pSegs.length; si++) {
          const seg = pSegs[si];
          if (si === 0 && prevSeg && (seg.periodIdx !== prevSeg.periodIdx || seg.initUrl !== prevSeg.initUrl || seg.kid !== prevSeg.kid)) {
            seg.discontinuity = true;
          }
          const lastOut = entry.segments[entry.segments.length - 1];
          seg.hlsSeq = lastOut
            ? (seg.number > (lastOut.hlsSeq ?? lastOut.number) ? seg.number : (lastOut.hlsSeq ?? lastOut.number) + 1)
            : seg.number;
          entry.segments.push(seg);
        }
      }
    }
  }

  const finalizeReps = (tMap) => {
    const out = [];
    for (const entry of tMap.values()) {
      if (!entry.segments.length) continue;
      let liveSegs = entry.segments;
      let discBase = 0;
      const tailSample = entry.segments.slice(-6);
      const avgDur = tailSample.reduce((s, x) => s + (Number(x.durationSec) || 2), 0) / Math.max(1, tailSample.length);
      const targetWinSegs = Math.min(20, Math.max(10, Math.ceil(20 / Math.max(0.8, avgDur))));
      if (isDynamic && entry.segments.length > targetWinSegs) {
        const cut = entry.segments.length - targetWinSegs;
        for (let i = 0; i < cut; i++) {
          if (entry.segments[i].discontinuity) discBase++;
        }
        liveSegs = entry.segments.slice(cut);
      }
      entry.segments = liveSegs;
      entry.discontinuityBase = discBase;
      const tail = liveSegs[liveSegs.length - 1];
      if (tail && tail.initUrl) entry.initUrl = tail.initUrl;
      if (tail && tail.kid) entry.kid = tail.kid;
      out.push(entry);
    }
    return out;
  };

  const videoReps = finalizeReps(videoMap);
  const audioReps = finalizeReps(audioMap);

  videoReps.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
  audioReps.sort((a, b) => b.bandwidth - a.bandwidth);
  const allKids = [...new Set([...videoReps, ...audioReps].map((r) => r.kid).filter(Boolean))];
  if (defaultKid && !allKids.includes(defaultKid)) allKids.push(defaultKid);
  return { isDynamic, defaultKid, allKids, videoReps, audioReps };
}

function encodeDashToken(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function decodeDashToken(str) {
  try {
    return JSON.parse(Buffer.from(String(str || ''), 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function normalizeClearKeyPair(rawApi) {
  const s = String(rawApi || '').trim();
  if (!s || /^https?:\/\//i.test(s)) return null;
  const m = s.match(/([0-9a-fA-F]{32})\s*[:=]\s*([0-9a-fA-F]{32})/);
  if (m) return { kid: m[1].toLowerCase(), key: m[2].toLowerCase() };
  const m2 = s.match(/\b([0-9a-fA-F]{32})\b/);
  if (m2) return { kid: '', key: m2[1].toLowerCase() };
  if (/^[A-Za-z0-9+/=_-]{24,}$/.test(s)) {
    try {
      const clean = s.replace(/-/g, '+').replace(/_/g, '/');
      const pad = clean.length % 4 ? clean + '='.repeat(4 - (clean.length % 4)) : clean;
      const dec = Buffer.from(pad, 'base64').toString('utf8').trim();
      const bm = dec.match(/([0-9a-fA-F]{32})\s*[:=]\s*([0-9a-fA-F]{32})/);
      if (bm) return { kid: bm[1].toLowerCase(), key: bm[2].toLowerCase() };
      const bm2 = dec.match(/\b([0-9a-fA-F]{32})\b/);
      if (bm2) return { kid: '', key: bm2[1].toLowerCase() };
    } catch (_) {}
  }
  return null;
}

function b64ToHex32(b64) {
  try {
    const clean = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4 ? clean + '='.repeat(4 - (clean.length % 4)) : clean;
    const buf = Buffer.from(pad, 'base64');
    if (buf.length === 16) return buf.toString('hex').toLowerCase();
  } catch (_) {}
  return '';
}

async function resolveLicenseKeyMap(licUrl, kidHints = [], headers = {}, opts = {}) {
  const outMap = {};
  if (!/^https?:\/\//i.test(String(licUrl || ''))) return outMap;
  const kids = [...new Set(
    (Array.isArray(kidHints) ? kidHints : [kidHints])
      .map((k) => String(k || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase())
      .filter((k) => k.length === 32)
  )];

  const now = Date.now();
  let allCached = kids.length > 0;
  for (const k of kids) {
    const hit = LICENSE_KEY_CACHE.get(`${licUrl}|${k}`);
    if (hit && now - hit.at < LICENSE_KEY_TTL_MS && hit.val && hit.val.key) {
      outMap[k] = hit.val.key;
      if (!outMap._default) outMap._default = hit.val.key;
    } else {
      allCached = false;
    }
  }
  if (!kids.length) {
    const defHit = LICENSE_KEY_CACHE.get(`${licUrl}|`);
    if (defHit && now - defHit.at < LICENSE_KEY_TTL_MS && defHit.val && defHit.val.key) {
      outMap._default = defHit.val.key;
      if (defHit.val.kid) outMap[defHit.val.kid] = defHit.val.key;
      return outMap;
    }
  }
  if (allCached && Object.keys(outMap).length) return outMap;

  const parseAllKeys = (txt) => {
    const found = {};
    try {
      const j = JSON.parse(txt);
      if (j && Array.isArray(j.keys) && j.keys.length) {
        for (const entry of j.keys) {
          const kHex = b64ToHex32(entry && entry.k);
          const kId = b64ToHex32(entry && entry.kid);
          if (kHex) {
            if (kId) found[kId] = kHex;
            if (!found._default) found._default = kHex;
          }
        }
      }
      if (!found._default && j && typeof j.key === 'string' && /^[0-9a-fA-F]{32}$/.test(j.key.trim())) {
        found._default = j.key.trim().toLowerCase();
      }
    } catch (_) {}
    if (!found._default) {
      for (const m of String(txt || '').matchAll(/([0-9a-fA-F]{32})\s*:\s*([0-9a-fA-F]{32})/g)) {
        found[m[1].toLowerCase()] = m[2].toLowerCase();
        if (!found._default) found._default = m[2].toLowerCase();
      }
    }
    return Object.keys(found).length ? found : null;
  };

  let parsed = null;
  const hdrs = Object.assign({ 'User-Agent': DEFAULT_UA }, headers || {});

  // 1. Try GET first (e.g. sxcce.dpdns.org/jtv/ck/<id> returns ALL audio+video keys!)
  for (let a = 0; a < 2 && !parsed; a++) {
    try {
      const r = await fetch(licUrl, { headers: hdrs, signal: AbortSignal.timeout(3000) });
      if (r.ok) parsed = parseAllKeys(await r.text());
      else if (r.status < 500 && r.status !== 429) break;
    } catch (_) {}
  }

  // 2. Try W3C ClearKey POST with all known KIDs
  if (!parsed && kids.length) {
    const kidB64Urls = kids.map((k) => Buffer.from(k, 'hex').toString('base64url'));
    const body = JSON.stringify({ kids: kidB64Urls, type: 'temporary' });
    for (let a = 0; a < 2 && !parsed; a++) {
      try {
        const r = await fetch(licUrl, {
          method: 'POST',
          headers: Object.assign({}, hdrs, { 'Content-Type': 'application/json' }),
          body,
          signal: AbortSignal.timeout(3200),
        });
        if (r.ok) parsed = parseAllKeys(await r.text());
        else if (r.status < 500 && r.status !== 429) break;
      } catch (_) {}
    }
  }

  // 3. Fallback through IN proxy if direct GET failed with geo/network error
  if (!parsed && opts.useIn && proxyPool.POOL.in.length > 0) {
    try {
      const ir = await proxyPool.fetchViaInPool(licUrl, hdrs, 4500, { returnHttpOnFail: true, waitIfEmpty: false });
      if (ir && ir.status < 400 && ir.body) {
        parsed = parseAllKeys(Buffer.from(ir.body).toString('utf8'));
      }
    } catch (_) {}
  }

  if (parsed) {
    if (LICENSE_KEY_CACHE.size > 600) LICENSE_KEY_CACHE.clear();
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '_default') {
        LICENSE_KEY_CACHE.set(`${licUrl}|`, { at: Date.now(), val: { kid: '', key: v } });
      } else {
        LICENSE_KEY_CACHE.set(`${licUrl}|${k}`, { at: Date.now(), val: { kid: k, key: v } });
      }
      outMap[k] = v;
    }
  }
  return outMap;
}

async function resolveLicenseKeyPair(licUrl, kidHex = '', headers = {}, opts = {}) {
  const normKid = String(kidHex || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  const map = await resolveLicenseKeyMap(licUrl, normKid ? [normKid] : [], headers, opts);
  if (normKid && map[normKid]) return { kid: normKid, key: map[normKid] };
  const firstEntry = Object.entries(map).find(([k]) => k !== '_default');
  if (firstEntry) return { kid: firstEntry[0], key: firstEntry[1] };
  if (map._default) return { kid: normKid, key: map._default };
  return null;
}

function buildDashHlsMasterUrl(origin, mpdUrl, clearKeyApi, headers = {}, opts = {}) {
  const ck = normalizeClearKeyPair(clearKeyApi);
  const licUrl = (opts && opts.licenseUrl) || (/^https?:\/\//i.test(String(clearKeyApi || '').trim()) ? String(clearKeyApi).trim() : '');
  const sp = new URLSearchParams();
  sp.set('u', Buffer.from(String(mpdUrl), 'utf8').toString('base64url'));
  if (ck && ck.key) sp.set('k', ck.kid ? `${ck.kid}:${ck.key}` : ck.key);
  if (!ck && licUrl) sp.set('lic', Buffer.from(licUrl, 'utf8').toString('base64url'));
  const hdrKeys = Object.keys(headers || {});
  if (hdrKeys.length) {
    sp.set('h', encodeDashToken(headers));
  }
  if (opts && opts.useIn) sp.set('in', '1');
  if (opts && opts.px) sp.set('px', String(opts.px));
  return `${origin}/dash-hls/master.m3u8?${sp.toString()}`;
}

const DASH_DIRECT_HOST_CACHE = new Map();

async function fetchBinaryWithHeaders(url, headers = {}, timeoutMs = 10000, opts = {}) {
  const reqHdrs = Object.assign({ 'User-Agent': DEFAULT_UA }, headers || {});
  if (opts && opts.useIn) {
    // Fast direct CDN check: if only the MPD/license was geo-blocked but CDN segments are open, avoid SOCKS proxy latency!
    let hostKey = '';
    try {
      const u = new URL(url);
      hostKey = `${u.host.toLowerCase()}|${u.pathname.split('/').slice(0, 3).join('/')}`;
    } catch (_) {}
    const isSxcce = /^https?:\/\/[^/]*sxcce\.dpdns\.org\//i.test(url);
    const isKnownGeo = /(?:jiotv|jio\.com|sxcce\.dpdns\.org\/jtv|hotstar|sonyliv|slivcdn|zee5|sunnxt|fancode)/i.test(url);
    const dHit = hostKey && !isKnownGeo ? DASH_DIRECT_HOST_CACHE.get(hostKey) : null;
    const tryDirect = isSxcce || (!isKnownGeo && (!dHit || (dHit.ok && dHit.exp > Date.now()) || dHit.exp <= Date.now()));
    if (tryDirect) {
      try {
        const dr = await fetch(url, { headers: reqHdrs, signal: AbortSignal.timeout(Math.min(timeoutMs, isSxcce ? 3000 : 1800)) });
        if (dr.ok) {
          const buf = Buffer.from(await dr.arrayBuffer());
          if (buf.length) {
            if (hostKey && !isKnownGeo) DASH_DIRECT_HOST_CACHE.set(hostKey, { ok: true, exp: Date.now() + 5 * 60 * 1000 });
            return buf;
          }
        } else if (hostKey && !isKnownGeo) {
          DASH_DIRECT_HOST_CACHE.set(hostKey, { ok: false, exp: Date.now() + 5 * 60 * 1000 });
        }
      } catch (_) {
        if (hostKey && !isKnownGeo) DASH_DIRECT_HOST_CACHE.set(hostKey, { ok: false, exp: Date.now() + 5 * 60 * 1000 });
      }
    }
    const r = await proxyPool.fetchViaInPool(url, reqHdrs, timeoutMs, {
      preferredPx: opts.px || '',
      returnHttpOnFail: true,
      waitIfEmpty: false,
      hedgeCount: opts.hedgeCount || 4,
      singleWave: !!opts.singleWave,
      requireJtvOk: /jiotv|jio\.com|sxcce\.dpdns\.org\/jtv/i.test(url),
    });
    if (!r) throw new Error('in-pool-unavailable');
    if (r.status === 260) {
      markSeg260(url);
      throw new Error('http-260');
    }
    if (r.status >= 400) throw new Error(`http-${r.status}`);
    if (!r.body || !r.body.length) throw new Error(`empty-body-${r.status}`);
    return r.body;
  }
  const maxAttempts = timeoutMs >= 3000 ? 3 : 1;
  const perAttemptMs = maxAttempts > 1 ? Math.max(3000, Math.min(timeoutMs, 6500)) : timeoutMs;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const attemptHdrs = attempt > 0 ? Object.assign({}, reqHdrs, { Connection: 'close' }) : reqHdrs;
      const res = await fetch(url, {
        headers: attemptHdrs,
        signal: AbortSignal.timeout(perAttemptMs),
      });
      if (res.status === 260) {
        markSeg260(url);
        throw new Error('http-260');
      }
      if (!res.ok) {
        const err = new Error(`http-${res.status}`);
        if (res.status < 500 && res.status !== 429) throw Object.assign(err, { noRetry: true });
        throw err;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error(`empty-body-${res.status}`);
      return buf;
    } catch (e) {
      lastErr = e;
      if (e && (e.noRetry || e.message === 'http-260')) throw e;
    }
  }
  throw lastErr || new Error('dash-fetch-failed');
}

async function getParsedMpd(mpdUrl, headers = {}, opts = {}) {
  const useIn = !!(opts && opts.useIn);
  const key = mpdUrl + '|' + JSON.stringify(headers || {}) + (useIn ? '|in' : '');
  const hit = MPD_CACHE.get(key);
  if (!opts.force && hit && Date.now() - hit.at < MPD_CACHE_TTL_MS) return hit.val;
  if (MPD_IN_FLIGHT.has(key)) return MPD_IN_FLIGHT.get(key);

  const p = (async () => {
    const mpdBuf = await fetchBinaryWithHeaders(mpdUrl, headers, 10000, opts);
    const parsed = applyMonotonicHlsSequence(parseMpdDocument(mpdBuf.toString('utf8'), mpdUrl), mpdUrl);
    if (MPD_CACHE.size >= MPD_CACHE_MAX) {
      const oldest = MPD_CACHE.keys().next().value;
      if (oldest) MPD_CACHE.delete(oldest);
    }
    MPD_CACHE.set(key, { at: Date.now(), val: parsed });
    return parsed;
  })().finally(() => {
    MPD_IN_FLIGHT.delete(key);
  });

  MPD_IN_FLIGHT.set(key, p);
  return p;
}

function dashSegCacheKey(segUrl, keyHex = '', ivSize = 8, useIn = false) {
  return `dash|${useIn ? 'in' : 'dir'}|${keyHex || ''}|${ivSize || 8}|${segUrl}`;
}

async function fetchDecryptDashSeg(segUrl, headers, keyHex, ivSize, fetchOpts) {
  const rawSeg = await fetchBinaryWithHeaders(segUrl, headers, 8500, fetchOpts);
  const outSeg = keyHex ? decryptCencSegment(rawSeg, keyHex, ivSize) : rawSeg;
  if (!outSeg || !outSeg.length) throw new Error('empty-seg');
  return { buf: outSeg, contentType: 'video/iso.segment', status: 200 };
}

async function prefetchDashRep(rep, headers, keyHex, fetchOpts, ivSizeOverride = null, watcherInfo = null, maxSegs = 10) {
  if (!rep || !Array.isArray(rep.segments) || !rep.segments.length) return;
  let ivSize = ivSizeOverride || 8;
  if (rep.initUrl && keyHex && ivSizeOverride === null) {
    try {
      const initInfo = await getCleanInit(rep.initUrl, headers, fetchOpts);
      ivSize = initInfo.defaultIvSize || 8;
    } catch (_) {}
  } else if (rep.initUrl) {
    getCleanInit(rep.initUrl, headers, fetchOpts).catch(() => {});
  }
  const useIn = !!(fetchOpts && fetchOpts.useIn);
  // Link SEG_NEXT_MAP across the full window (4 segments ahead = 8-16s) so playback never buffers
  if (SEG_WATCHER_REF.size > 4000) SEG_WATCHER_REF.clear();
  if (SEG_NEXT_MAP.size > 4000) SEG_NEXT_MAP.clear();
  for (let i = 0; i < rep.segments.length - 1; i++) {
    const ck = dashSegCacheKey(rep.segments[i].url, keyHex, ivSize, useIn);
    const nx = [];
    for (let look = 1; look <= 4; look++) {
      if (rep.segments[i + look]) nx.push({ url: rep.segments[i + look].url, headers, keyHex, ivSize, fetchOpts });
    }
    if (nx.length) SEG_NEXT_MAP.set(ck, nx);
  }
  const tailSegs = rep.segments.slice(-maxSegs);
  const orderedSegs = (maxSegs <= 4 && tailSegs.length >= 3)
    ? tailSegs.slice()
    : tailSegs.slice().reverse();
  const items = orderedSegs.map((seg) => {
    const k = dashSegCacheKey(seg.url, keyHex, ivSize, useIn);
    if (watcherInfo) {
      SEG_WATCHER_REF.set(k, watcherInfo);
    }
    return {
      key: k,
      fetcher: () => fetchDecryptDashSeg(seg.url, headers, keyHex, ivSize, fetchOpts),
    };
  });
  await segmentBuffer.prefetchBatch(items, useIn ? 2 : 4);
}

function scheduleDashLivePrefetch(targetUrl, headers, fetchOpts, keyHex, kind, repId, parsedHint = null, audioKeyHex = '') {
  const useIn = !!(fetchOpts && fetchOpts.useIn);
  const watcherKey = `dash|${targetUrl}|${kind}|${repId}|${useIn ? 'in' : 'dir'}`;
  const sampleRep = parsedHint && (kind === 'audio' ? parsedHint.audioReps : parsedHint.videoReps);
  const r0 = sampleRep && (sampleRep.find((r) => r.id === repId) || sampleRep[0]);
  const avgDur = r0 && r0.segments && r0.segments[0] ? r0.segments[0].durationSec : 2;
  const intervalMs = Math.max(1000, Math.min(2000, Math.round(avgDur * 500)));
  const watcherInfo = { watcherKey, intervalMs };

  const pollFn = async () => {
    const latest = await getParsedMpd(targetUrl, headers, Object.assign({}, fetchOpts, { force: true }));
    if (!latest || !latest.isDynamic) return;
    const pool = kind === 'audio' ? latest.audioReps : latest.videoReps;
    const rep = pool.find((r) => r.id === repId) || pool[0];
    if (rep) {
      await prefetchDashRep(rep, headers, keyHex, fetchOpts, null, watcherInfo, useIn ? 3 : 4);
    }
    if (kind === 'video' && latest.audioReps && latest.audioReps[0]) {
      const aRep = latest.audioReps[0];
      const aKey = audioKeyHex || (aRep.kid && aRep.kid === (rep && rep.kid) ? keyHex : '');
      if (aKey || !aRep.kid) {
        prefetchDashRep(aRep, headers, aKey, fetchOpts, null, null, useIn ? 2 : 3).catch(() => {});
      }
    }
  };
  watcherInfo.pollFn = pollFn;

  if (!parsedHint || parsedHint.isDynamic) {
    segmentBuffer.touchWatcher(watcherKey, pollFn, intervalMs);
  }
  return watcherInfo;
}

async function probeMpdStatus(mpdUrl, headers = {}, timeoutMs = 1800, opts = {}) {
  if (!mpdUrl) return { maxH: 0, playable: false, dead: true, status: 0 };
  const useIn = !!(opts && opts.useIn);
  const key = mpdUrl + '|' + JSON.stringify(headers || {}) + (useIn ? '|in' : '');
  const hHit = MPD_HEIGHT_CACHE.get(key);
  const ttl = (hHit && hHit.val && hHit.val.timedOut)
    ? 12 * 1000
    : ((hHit && hHit.val && hHit.val.playable === false) ? 90 * 1000 : MPD_HEIGHT_TTL_MS);
  if (hHit && Date.now() - hHit.at < ttl && hHit.val && typeof hHit.val === 'object') {
    return hHit.val;
  }
  let resObj = { maxH: 0, playable: false, dead: false, status: 0, viaInProxy: false, inPx: '' };
  let mpdPx = '';
  const t0 = Date.now();
  try {
    const cached = MPD_CACHE.get(key);
    let parsed = cached && Date.now() - cached.at < MPD_CACHE_TTL_MS ? cached.val : null;
    if (!parsed) {
      let mpdBuf;
      if (useIn) {
        const reqHdrs = Object.assign({ 'User-Agent': DEFAULT_UA }, headers || {});
        const ir = await proxyPool.fetchViaInPool(mpdUrl, reqHdrs, timeoutMs, {
          preferredPx: opts.px || '',
          returnHttpOnFail: true,
          waitIfEmpty: false,
          hedgeCount: 4,
          singleWave: !!opts.singleWave,
        });
        if (!ir) throw new Error('in-pool-unavailable');
        if (ir.status >= 400 || ir.status === 260) throw new Error(`http-${ir.status}`);
        if (!ir.body || !ir.body.length) throw new Error(`empty-body-${ir.status}`);
        mpdBuf = ir.body;
        mpdPx = ir.px || '';
      } else {
        mpdBuf = await fetchBinaryWithHeaders(mpdUrl, headers, timeoutMs, opts);
      }
      parsed = applyMonotonicHlsSequence(parseMpdDocument(mpdBuf.toString('utf8'), mpdUrl), mpdUrl);
      if (MPD_CACHE.size >= MPD_CACHE_MAX) {
        const oldest = MPD_CACHE.keys().next().value;
        if (oldest) MPD_CACHE.delete(oldest);
      }
      MPD_CACHE.set(key, { at: Date.now(), val: parsed });
    } else if (useIn && !mpdPx) {
      try {
        const hostSticky = proxyPool.getStickyPx && proxyPool.getStickyPx(`in:host:${new URL(mpdUrl).host}`);
        if (hostSticky && hostSticky.px) mpdPx = hostSticky.px;
      } catch (_) {}
    }
    let maxH = (parsed.videoReps || []).reduce((mx, r) => Math.max(mx, Number(r && r.height) || 0), 0);
    if (!maxH) {
      const maxBw = (parsed.videoReps || []).reduce((mx, r) => Math.max(mx, Number(r && r.bandwidth) || 0), 0);
      if (maxBw >= 2600000) maxH = 1080;
      else if (maxBw >= 1300000) maxH = 720;
      else if (maxBw >= 650000) maxH = 480;
    }
    resObj.maxH = maxH;
    resObj.hasDrm = !!(parsed.defaultKid || (parsed.allKids && parsed.allKids.length > 0));
    const rep0 = parsed.videoReps && parsed.videoReps[0];
    const segs = rep0 && Array.isArray(rep0.segments) ? rep0.segments : [];
    const probeSeg = segs.length >= 2 ? segs[segs.length - 2] : segs[0];
    if (!rep0 || !probeSeg || !probeSeg.url) {
      resObj.playable = false;
      resObj.dead = true;
    } else if (useIn) {
      // Valid 200 OK MPD already fetched via verified IN proxy; avoid doubling SOCKS latency with a second segment probe
      resObj.status = 200;
      resObj.playable = true;
      resObj.dead = false;
      resObj.viaInProxy = true;
      resObj.inPx = mpdPx;
    } else if (!opts.noProxy && /(?:jiotv|jio\.com)/i.test(probeSeg.url) && proxyPool.POOL.in.length > 0) {
      // JioTV CDN segments are geo-locked to India while MPD is accessible directly; route segments via IN proxy immediately (~500ms)
      resObj.status = 200;
      resObj.playable = true;
      resObj.dead = false;
      resObj.viaInProxy = true;
    } else {
      try {
        const reqHdrs = Object.assign({ 'User-Agent': DEFAULT_UA, Range: 'bytes=0-63' }, headers || {});
        const sr = await fetch(probeSeg.url, { headers: reqHdrs, signal: AbortSignal.timeout(Math.min(Math.max(timeoutMs, 1500), 2200)) });
        resObj.status = sr.status;
        if (sr.status === 260) {
          resObj.playable = false;
          resObj.dead = false;
          resObj.preLive = true;
        } else if (sr.status === 404 || sr.status === 410 || sr.status >= 500) {
          resObj.playable = false;
          resObj.dead = true;
        } else if (proxyPool.isGeoHttpStatus(sr.status)) {
          resObj.playable = false;
          resObj.dead = true;
        } else if (sr.ok) {
          const buf = Buffer.from(await sr.arrayBuffer());
          resObj.playable = buf.length > 0;
          resObj.dead = buf.length === 0;
        }
      } catch (_) {
        const isKnownGeoSeg = /(?:jiotv|jio\.com|hotstar|slivcdn|sonyliv|sunnxt|zee5|fancode)/i.test(probeSeg.url);
        if (isKnownGeoSeg) {
          resObj.status = 403;
          resObj.playable = false;
          resObj.dead = true;
        } else {
          resObj.playable = false;
          resObj.timedOut = true; // non-geo timeout on segment alone: allow through as unverified (tier=1) below verified streams
        }
      }
    }
  } catch (e) {
    const msg = String((e && e.message) || '');
    const stM = msg.match(/^http-(\d+)$/);
    if (stM) {
      const code = Number(stM[1]);
      resObj.status = code;
      if (proxyPool.isGeoHttpStatus(code) || code === 404 || code === 410 || code === 260 || code >= 500) resObj.dead = true;
    } else if (/empty-body/.test(msg)) {
      resObj.dead = true;
    } else if (
      (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) ||
      /timeout|abort/i.test(msg) ||
      (Date.now() - t0 >= Math.max(400, timeoutMs - 250))
    ) {
      resObj.timedOut = true;
    }
  }

  // If direct probe hit 401/403/451/473/475 and verified Indian proxy pool is available, retry from India!
  if (!useIn && proxyPool.isGeoHttpStatus(resObj.status) && opts.tryInOn403 !== false && proxyPool.POOL.in.length > 0) {
    const inTry = await probeMpdStatus(mpdUrl, headers, Math.max(timeoutMs, 3600), {
      useIn: true,
      singleWave: opts.singleWave !== false,
    });
    if (inTry && (inTry.playable || inTry.preLive)) {
      inTry.viaInProxy = true;
      MPD_HEIGHT_CACHE.set(key, { at: Date.now(), val: inTry });
      return inTry;
    }
  }

  if (MPD_HEIGHT_CACHE.size >= MPD_HEIGHT_MAX) {
    const oldest = MPD_HEIGHT_CACHE.keys().next().value;
    if (oldest) MPD_HEIGHT_CACHE.delete(oldest);
  }
  MPD_HEIGHT_CACHE.set(key, { at: Date.now(), val: resObj });
  return resObj;
}

async function probeMpdMaxHeight(mpdUrl, headers = {}, timeoutMs = 1800) {
  const st = await probeMpdStatus(mpdUrl, headers, timeoutMs);
  return st.maxH || 0;
}

async function getCleanInit(initUrl, headers = {}, opts = {}) {
  if (!initUrl) return { buf: Buffer.alloc(0), defaultIvSize: 8 };
  const useIn = !!(opts && opts.useIn);
  const cacheKey = initUrl + '|' + JSON.stringify(headers || {}) + (useIn ? '|in' : '');
  const hit = INIT_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < INIT_CACHE_TTL_MS) return hit.val;
  if (INIT_INFLIGHT.has(cacheKey)) return INIT_INFLIGHT.get(cacheKey);

  const p = (async () => {
    const raw = await fetchBinaryWithHeaders(initUrl, headers, 7000, opts);
    const cleaned = cleanInitAndGetIvSize(raw);
    if (INIT_CACHE.size >= INIT_CACHE_MAX) {
      const oldest = INIT_CACHE.keys().next().value;
      if (oldest) INIT_CACHE.delete(oldest);
    }
    INIT_CACHE.set(cacheKey, { at: Date.now(), val: cleaned });
    return cleaned;
  })().finally(() => {
    INIT_INFLIGHT.delete(cacheKey);
  });

  INIT_INFLIGHT.set(cacheKey, p);
  return p;
}

function pickRepKParam(rep, keyMap, kParam, ck) {
  const kid = rep && rep.kid ? rep.kid : '';
  if (keyMap && kid && keyMap[kid]) return `${kid}:${keyMap[kid]}`;
  if (ck && ck.key && (!ck.kid || !kid || ck.kid === kid)) {
    return ck.kid ? `${ck.kid}:${ck.key}` : ck.key;
  }
  if (keyMap && keyMap._default && !kid) return keyMap._default;
  if (keyMap && keyMap._default && Object.keys(keyMap).filter((x) => x !== '_default').length === 0) {
    return keyMap._default;
  }
  return (!kid && kParam) ? kParam : '';
}

function buildMasterM3u8(parsed, origin, params) {
  const { uB64, kParam, keyMap = null, licParam, hParam, useIn, pxParam } = params;
  const ck = normalizeClearKeyPair(kParam);
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];

  const audio = parsed.audioReps[0] || null;
  let audioGroup = '';
  if (audio) {
    audioGroup = 'aud';
    const sp = new URLSearchParams({ u: uB64, kind: 'audio', rep: audio.id });
    const aK = pickRepKParam(audio, keyMap, kParam, ck);
    if (aK) sp.set('k', aK);
    if (licParam) sp.set('lic', licParam);
    if (hParam) sp.set('h', hParam);
    if (useIn) sp.set('in', '1');
    if (pxParam) sp.set('px', pxParam);
    const aUri = `${origin}/dash-hls/variant.m3u8?${sp.toString()}`;
    const lang = audio.lang || 'und';
    lines.push(
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${lang.toUpperCase()}",LANGUAGE="${lang}",DEFAULT=YES,AUTOSELECT=YES,URI="${aUri}"`
    );
  }

  // Pick up to 5 distinct quality rungs (2160/1440/1080/720/540/480/360), highest first, with ABR-stable BANDWIDTH hints
  const vReps = [];
  const seenRung = new Set();
  for (const vr of parsed.videoReps) {
    const rung = vr.height > 0 ? proxyPool.snapMasterRung(vr.height) : 0;
    const key = rung > 0 ? `h:${rung}` : `bw:${vr.bandwidth || vr.id}`;
    if (seenRung.has(key)) continue;
    seenRung.add(key);
    vReps.push(vr);
    if (vReps.length >= 5) break;
  }
  const multi = vReps.length > 1;
  let prevBw = 0;
  for (let idx = 0; idx < vReps.length; idx++) {
    const v = vReps[idx];
    const sp = new URLSearchParams({ u: uB64, kind: 'video', rep: v.id });
    const vK = pickRepKParam(v, keyMap, kParam, ck);
    if (vK) sp.set('k', vK);
    if (licParam) sp.set('lic', licParam);
    if (hParam) sp.set('h', hParam);
    if (useIn) sp.set('in', '1');
    if (pxParam) sp.set('px', pxParam);
    const vUri = `${origin}/dash-hls/variant.m3u8?${sp.toString()}`;
    const ceil = v.height > 0 ? proxyPool.normMasterMaxBw(v.height, multi) : 2400000;
    const rawBw = Math.max(100000, v.bandwidth || 1500000);
    let bw = Math.min(rawBw, ceil);
    if (idx > 0 && bw >= prevBw) {
      bw = Math.max(150000, Math.min(ceil, Math.round(prevBw * 0.68)));
    }
    bw = Math.max(100000, bw);
    prevBw = bw;
    const parts = [`BANDWIDTH=${bw}`];
    if (v.width && v.height) parts.push(`RESOLUTION=${v.width}x${v.height}`);
    const codecs = [v.codecs, audio && audio.codecs].filter(Boolean).join(',');
    if (codecs) parts.push(`CODECS="${codecs}"`);
    if (audioGroup) parts.push(`AUDIO="${audioGroup}"`);
    lines.push(`#EXT-X-STREAM-INF:${parts.join(',')}`);
    lines.push(vUri);
  }
  return lines.join('\n') + '\n';
}

function buildVariantM3u8(rep, parsed, origin, params, ivSize = 8) {
  const { kParam, hParam, useIn, pxParam } = params;
  const maxDur = Math.max(2, Math.ceil(Math.max(...rep.segments.map((s) => s.durationSec), 2)));
  const seq = rep.segments[0] ? (rep.segments[0].hlsSeq ?? rep.segments[0].number) : 0;
  const discBase = Number(rep.discontinuityBase) || 0;
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${maxDur}`,
    `#EXT-X-MEDIA-SEQUENCE:${seq}`,
  ];
  if (discBase > 0) lines.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${discBase}`);
  if (!parsed.isDynamic) lines.push('#EXT-X-PLAYLIST-TYPE:VOD');

  const makeInitUri = (u) => {
    const initSp = new URLSearchParams({ u: Buffer.from(u, 'utf8').toString('base64url') });
    if (hParam) initSp.set('h', hParam);
    if (useIn) initSp.set('in', '1');
    if (pxParam) initSp.set('px', pxParam);
    return `${origin}/dash-hls/init.mp4?${initSp.toString()}`;
  };

  let curInitUrl = (rep.segments[0] && rep.segments[0].initUrl) || rep.initUrl || '';
  if (curInitUrl) {
    lines.push(`#EXT-X-MAP:URI="${makeInitUri(curInitUrl)}"`);
  }

  for (let i = 0; i < rep.segments.length; i++) {
    const seg = rep.segments[i];
    if (i > 0 && seg.discontinuity) {
      lines.push('#EXT-X-DISCONTINUITY');
      if (seg.initUrl && seg.initUrl !== curInitUrl) {
        curInitUrl = seg.initUrl;
        lines.push(`#EXT-X-MAP:URI="${makeInitUri(curInitUrl)}"`);
      }
    }
    const segSp = new URLSearchParams({ u: Buffer.from(seg.url, 'utf8').toString('base64url') });
    if (kParam) segSp.set('k', kParam);
    if (hParam) segSp.set('h', hParam);
    if (useIn) segSp.set('in', '1');
    if (pxParam) segSp.set('px', pxParam);
    segSp.set('iv', String(ivSize || 8));
    lines.push(`#EXTINF:${seg.durationSec.toFixed(3)},`);
    lines.push(`${origin}/dash-hls/seg.m4s?${segSp.toString()}`);
  }
  if (!parsed.isDynamic) lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

async function handleDashHlsRequest(req, res, pathname, searchParams, origin) {
  const sendErr = (status, msg) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ err: msg }));
  };

  const uB64 = searchParams.get('u') || '';
  let targetUrl = '';
  try { targetUrl = Buffer.from(uB64, 'base64url').toString('utf8'); } catch (_) {}
  if (!/^https?:\/\//i.test(targetUrl)) return sendErr(400, 'bad-dash-url');

  let kParam = (searchParams.get('k') || '').trim();
  const licParam = (searchParams.get('lic') || '').trim();
  let licUrl = '';
  if (licParam) {
    try { licUrl = Buffer.from(licParam, 'base64url').toString('utf8'); } catch (_) {}
  }
  const hParam = (searchParams.get('h') || '').trim();
  const useIn = searchParams.get('in') === '1';
  const pxParam = (searchParams.get('px') || '').trim();
  const headers = hParam ? (decodeDashToken(hParam) || {}) : {};
  let ck = normalizeClearKeyPair(kParam);
  let keyHex = ck ? ck.key : '';
  const fetchOpts = useIn ? { useIn: true, px: pxParam } : {};

  try {
    if (pathname === '/dash-hls/master.m3u8') {
      const parsed = await getParsedMpd(targetUrl, headers, fetchOpts);
      if (!parsed.videoReps.length) return sendErr(502, 'empty-mpd');
      let effectivePx = pxParam;
      if (useIn && !effectivePx && proxyPool.getStickyPx && parsed.videoReps[0]) {
        try {
          const segRefUrl = parsed.videoReps[0].initUrl || (parsed.videoReps[0].segments[0] && parsed.videoReps[0].segments[0].url) || targetUrl;
          const st = proxyPool.getStickyPx(`in:host:${new URL(segRefUrl).host}`);
          if (st && st.px) effectivePx = st.px;
        } catch (_) {}
      }
      const effOpts = useIn ? { useIn: true, px: effectivePx } : {};
      let keyMap = {};
      if (licUrl) {
        const kidHints = [...(parsed.allKids || [])];
        if (!kidHints.length) {
          for (const sampleRep of [parsed.videoReps[0], parsed.audioReps[0]]) {
            if (sampleRep && sampleRep.initUrl) {
              try {
                const initInfo = await getCleanInit(sampleRep.initUrl, headers, effOpts);
                if (initInfo && initInfo.defaultKid && !kidHints.includes(initInfo.defaultKid)) {
                  kidHints.push(initInfo.defaultKid);
                  if (!sampleRep.kid) sampleRep.kid = initInfo.defaultKid;
                }
              } catch (_) {}
            }
          }
        }
        keyMap = await resolveLicenseKeyMap(licUrl, kidHints, headers, effOpts);
        if (!keyHex) {
          const v0 = parsed.videoReps[0];
          const vKey = (v0 && v0.kid && keyMap[v0.kid]) || keyMap._default || '';
          if (vKey) {
            keyHex = vKey;
            kParam = (v0 && v0.kid && keyMap[v0.kid]) ? `${v0.kid}:${vKey}` : vKey;
          }
        }
      }
      const v0 = parsed.videoReps[0];
      const a0 = parsed.audioReps[0];
      const v0Key = (v0 && v0.kid && keyMap[v0.kid]) || (ck && (!ck.kid || !v0 || !v0.kid || ck.kid === v0.kid) ? ck.key : '') || keyMap._default || keyHex;
      const a0Key = (a0 && a0.kid && keyMap[a0.kid]) || (ck && (!ck.kid || !a0 || !a0.kid || ck.kid === a0.kid) ? ck.key : '') || (a0 && a0.kid ? '' : (keyMap._default || keyHex));
      // Pre-warm only the single newest live-edge video+audio segment on master.m3u8 so bandwidth is never saturated
      if (v0) {
        const wInfo = scheduleDashLivePrefetch(targetUrl, headers, effOpts, v0Key, 'video', v0.id, parsed, a0Key);
        prefetchDashRep(v0, headers, v0Key, effOpts, null, wInfo, 1).catch(() => {});
      }
      if (a0 && (a0Key || !licUrl)) {
        prefetchDashRep(a0, headers, a0Key, effOpts, null, null, 1).catch(() => {});
      }
      const m3u = buildMasterM3u8(parsed, origin, { uB64, kParam, keyMap, licParam, hParam, useIn, pxParam: effectivePx });
      const buf = Buffer.from(m3u, 'utf8');
      res.writeHead(200, {
        'content-type': 'application/vnd.apple.mpegurl',
        'content-length': buf.length,
        'access-control-allow-origin': '*',
        'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
      });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }

    if (pathname === '/dash-hls/variant.m3u8') {
      const kind = searchParams.get('kind') || 'video';
      const repId = searchParams.get('rep') || '';
      const parsed = await getParsedMpd(targetUrl, headers, fetchOpts);
      const pool = kind === 'audio' ? parsed.audioReps : parsed.videoReps;
      const rep = pool.find((r) => r.id === repId) || pool[0];
      if (!rep) return sendErr(404, 'rep-not-found');
      let effectivePx = pxParam;
      if (useIn && !effectivePx && proxyPool.getStickyPx) {
        try {
          const segRefUrl = rep.initUrl || (rep.segments[0] && rep.segments[0].url) || targetUrl;
          const st = proxyPool.getStickyPx(`in:host:${new URL(segRefUrl).host}`);
          if (st && st.px) effectivePx = st.px;
        } catch (_) {}
      }
      const effOpts = useIn ? { useIn: true, px: effectivePx } : {};
      let ivSize = 8;
      let trackKid = rep.kid || parsed.defaultKid || '';
      const initKnown = !!(trackKid && (keyHex || !licUrl) && !(ck && ck.kid && trackKid && ck.kid !== trackKid));
      if (rep.initUrl && (keyHex || licUrl)) {
        const initP = getCleanInit(rep.initUrl, headers, effOpts).catch(() => null);
        try {
          const initInfo = initKnown
            ? await Promise.race([initP, new Promise((r) => setTimeout(() => r(null), 1200))])
            : await initP;
          if (initInfo) {
            ivSize = initInfo.defaultIvSize || 8;
            if (initInfo.defaultKid) trackKid = initInfo.defaultKid;
          }
        } catch (_) {}
      }
      const kidMismatch = !!(ck && ck.kid && trackKid && ck.kid !== trackKid);
      if ((!keyHex || kidMismatch) && licUrl) {
        const resolved = await resolveLicenseKeyPair(licUrl, trackKid, headers, effOpts);
        if (resolved && resolved.key) {
          keyHex = resolved.key;
          kParam = resolved.kid ? `${resolved.kid}:${resolved.key}` : resolved.key;
        }
      }
      // Full-window preload up to live edge (3 over IN proxy, 10 direct) + keep live-edge auto-prefetcher running
      const a0 = parsed.audioReps[0];
      let a0Key = '';
      if (kind === 'video' && a0) {
        if (a0.kid && a0.kid === trackKid) a0Key = keyHex;
        else if (licUrl && a0.kid) {
          const aHit = LICENSE_KEY_CACHE.get(`${licUrl}|${a0.kid}`);
          if (aHit && aHit.val && aHit.val.key) a0Key = aHit.val.key;
        }
      }
      // Trim trailing unready edge segments (HTTP 260) or sub-0.75s partial edge fragments so player never stalls on live edge
      let repForPlaylist = rep;
      if (parsed.isDynamic && rep.segments.length > 3) {
        let trimIdx = rep.segments.length;
        while (trimIdx > 3 && (LAST_260_SEGS.has(rep.segments[trimIdx - 1].url) || Number(rep.segments[trimIdx - 1].durationSec) < 0.75)) {
          trimIdx--;
        }
        if (trimIdx < rep.segments.length) {
          repForPlaylist = Object.assign({}, rep, { segments: rep.segments.slice(0, trimIdx) });
        }
      }

      if (SEG_NEXT_MAP.size > 4000) SEG_NEXT_MAP.clear();
      if (SEG_WATCHER_REF.size > 4000) SEG_WATCHER_REF.clear();
      const wInfo = scheduleDashLivePrefetch(targetUrl, headers, effOpts, keyHex, kind, rep.id, parsed, a0Key);
      const segList = repForPlaylist.segments || [];
      for (let si = 0; si < segList.length; si++) {
        const curKey = dashSegCacheKey(segList[si].url, keyHex, ivSize, useIn);
        SEG_WATCHER_REF.set(curKey, wInfo);
        if (si < segList.length - 1) {
          const nxt = [];
          for (let look = 1; look <= 4; look++) {
            if (segList[si + look]) nxt.push({ url: segList[si + look].url, headers, keyHex, ivSize, fetchOpts: effOpts });
          }
          SEG_NEXT_MAP.set(curKey, nxt);
        }
      }

      const warmCount = useIn ? 3 : 4;
      const entryIdx = Math.max(0, segList.length - 3);
      const entrySeg = segList[entryIdx];
      const warmDone = prefetchDashRep(repForPlaylist, headers, keyHex, effOpts, ivSize, wInfo, warmCount).catch(() => {});
      if (entrySeg && !segmentBuffer.isCached(dashSegCacheKey(entrySeg.url, keyHex, ivSize, useIn))) {
        await Promise.race([warmDone, new Promise((r) => setTimeout(r, useIn ? 700 : 1200))]);
      }

      const m3u = buildVariantM3u8(repForPlaylist, parsed, origin, { kParam, hParam, useIn, pxParam: effectivePx }, ivSize);
      const buf = Buffer.from(m3u, 'utf8');
      res.writeHead(200, {
        'content-type': 'application/vnd.apple.mpegurl',
        'content-length': buf.length,
        'access-control-allow-origin': '*',
        'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
      });
      return res.end(req.method === 'HEAD' ? undefined : buf);
    }

    if (pathname === '/dash-hls/init.mp4') {
      const initInfo = await getCleanInit(targetUrl, headers, fetchOpts);
      res.writeHead(200, {
        'content-type': 'video/mp4',
        'content-length': initInfo.buf.length,
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=300',
      });
      return res.end(req.method === 'HEAD' ? undefined : initInfo.buf);
    }

    if (pathname === '/dash-hls/seg.m4s') {
      const ivSize = Math.max(0, parseInt(searchParams.get('iv') || '8', 10) || 8);
      const cKey = dashSegCacheKey(targetUrl, keyHex, ivSize, useIn);
      const wRef = SEG_WATCHER_REF.get(cKey);
      if (wRef && wRef.pollFn) {
        segmentBuffer.touchWatcher(wRef.watcherKey, wRef.pollFn, wRef.intervalMs);
      }
      const segEntry = await segmentBuffer.getOrFetchSeg(cKey, () =>
        fetchDecryptDashSeg(targetUrl, headers, keyHex, ivSize, fetchOpts)
      );
      const nextList = SEG_NEXT_MAP.get(cKey);
      if (Array.isArray(nextList) && nextList.length) {
        for (const nx of nextList) {
          const nk = dashSegCacheKey(nx.url, nx.keyHex, nx.ivSize, !!(nx.fetchOpts && nx.fetchOpts.useIn));
          segmentBuffer.prefetchSeg(nk, () => fetchDecryptDashSeg(nx.url, nx.headers, nx.keyHex, nx.ivSize, nx.fetchOpts)).catch(() => {});
        }
      }
      const outSeg = segEntry && segEntry.buf;
      if (!outSeg || !outSeg.length) return sendErr(502, 'empty-seg');
      res.writeHead(200, {
        'content-type': 'video/iso.segment',
        'content-length': outSeg.length,
        'x-seg-cache': segEntry.cacheHit ? 'hit' : 'miss',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=60',
      });
      return res.end(req.method === 'HEAD' ? undefined : outSeg);
    }
  } catch (e) {
    return sendErr(502, String((e && e.message) || e));
  }
  return sendErr(404, 'unknown-dash-route');
}

module.exports = {
  parseBoxes,
  cleanInitAndGetIvSize,
  decryptCencSegment,
  parseMpdDocument,
  applyMonotonicHlsSequence,
  normalizeClearKeyPair,
  resolveLicenseKeyPair,
  resolveLicenseKeyMap,
  buildDashHlsMasterUrl,
  buildMasterM3u8,
  buildVariantM3u8,
  probeMpdStatus,
  probeMpdMaxHeight,
  handleDashHlsRequest,
};
