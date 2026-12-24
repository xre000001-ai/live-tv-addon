'use strict';

const http = require('node:http');
const { Readable } = require('node:stream');
const ep = require('./eporner-source');
const jp = require('./justporn-source');
const mp4Hls = require('./mp4-hls');

const PORT = Number(process.env.PORT || 7000);
const VERSION = (() => { try { return require('./package.json').version || '2.1.0'; } catch { return '2.1.0'; } })();
const DEFAULT_PUBLIC = (process.env.PUBLIC_URL || 'https://293c2a7d7dd6-livetv.baby-beamup.club').replace(/\/+$/, '');

const DIAG = { req: 0, catalog: 0, meta: 0, stream: 0, relay: 0, relayFail: 0 };

function sendJson(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': b.length,
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'cache-control': 'no-store, max-age=0',
  });
  res.end(b);
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return String(process.env.PUBLIC_URL).replace(/\/+$/, '');
  const hdr = (req && req.headers) || {};
  const pick = (v) => String(v || '').split(',')[0].trim();
  const xf = pick(hdr['x-forwarded-host']).replace(/[^a-z0-9.\-:]/gi, '');
  const host = pick(hdr.host).replace(/[^a-z0-9.\-:]/gi, '');
  const rawProto = pick(hdr['x-forwarded-proto']).toLowerCase();
  let proto = (rawProto === 'https' || rawProto === 'http') ? rawProto : 'https';
  if (/^(127\.|localhost|\[)/i.test(host) && !xf) proto = 'http';
  const hasDot = (v) => !!v && v.indexOf('.') > 0;
  const isBare = (v) => /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(v || '');
  let h;
  if (hasDot(xf)) h = xf;
  else if (hasDot(host) && !isBare(host)) h = host;
  else if (xf) h = `${xf}.baby-beamup.club`;
  else if (host && !isBare(host)) h = `${host}.baby-beamup.club`;
  else if (isBare(host)) return `http://${host}`;
  else return DEFAULT_PUBLIC;
  if (/\.baby-beamup\.club$/i.test(h)) proto = 'https';
  return `${proto}://${h}`;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function manifestJson(origin) {
  const epCats = ep.getCategories().map((c) => c.name);
  const jpCats = jp.getCategories().map((c) => c.name);
  return {
    id: 'community.livetv.adult.addon',
    version: VERSION,
    name: 'Eporner & JustPorn (18+)',
    description: 'Eporner & JustPorn adult catalogs, categories, search, pagination, rich metadata & 4K/1080p/720p HLS/MP4 streams.',
    logo: origin ? `${origin}/logo.svg` : undefined,
    types: ['movie'],
    idPrefixes: ['ep', 'jp'],
    resources: [
      'catalog',
      { name: 'meta', types: ['movie'], idPrefixes: ['ep', 'jp'] },
      { name: 'stream', types: ['movie'], idPrefixes: ['ep', 'jp'] },
    ],
    catalogs: [
      {
        type: 'movie',
        id: 'eporner',
        name: 'Eporner (18+)',
        extra: [
          { name: 'genre', isRequired: false, options: epCats },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'movie',
        id: 'justporn',
        name: 'JustPorn (18+)',
        extra: [
          { name: 'genre', isRequired: false, options: jpCats },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
    ],
    behaviorHints: {
      adult: true,
      configurable: true,
      configurationRequired: false,
    },
  };
}

function renderConfigureHtml(origin) {
  const manifestUrl = `${origin}/manifest.json`;
  const stremioUrl = `stremio://${manifestUrl.replace(/^https?:\/\//, '')}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Eporner &amp; JustPorn (18+) — Stremio Addon</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #0b0f17; color: #e6edf3; margin: 0; padding: 32px 16px; }
  .wrap { max-width: 560px; margin: 0 auto; background: #131a26; border: 1px solid #243045; border-radius: 16px; padding: 28px; box-shadow: 0 18px 50px rgba(0,0,0,.45); }
  h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: -.3px; }
  .sub { color: #94a3b8; font-size: 14px; margin-bottom: 20px; }
  .pill { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #1e293b; border: 1px solid #334155; font-size: 12px; color: #f472b6; margin: 0 6px 8px 0; }
  .actions { display: flex; gap: 10px; margin-top: 20px; flex-wrap: wrap; }
  .btn { padding: 11px 18px; border-radius: 10px; font-weight: 700; font-size: 14px; text-decoration: none; cursor: pointer; border: 1px solid #2b3b55; background: #1a2436; color: #e6edf3; }
  .btn.primary { background: #be185d; border-color: #f472b6; color: #fff; }
  .url { margin-top: 16px; padding: 10px 12px; background: #080c13; border: 1px solid #202b3d; border-radius: 8px; font-family: ui-monospace, monospace; font-size: 12px; word-break: break-all; color: #f9a8d4; }
</style>
</head>
<body>
<div class="wrap">
  <h1>Eporner &amp; JustPorn (18+) <small style="font-size:13px;color:#f472b6">v${escapeHtml(VERSION)}</small></h1>
  <div class="sub">Eporner (${ep.getCategories().length}+ categories) &amp; JustPorn (${jp.getCategories().length}+ categories), live search, pagination, rich metadata &amp; 4K/1080p/720p HLS + MP4 playback.</div>
  <div>
    <span class="pill">Eporner 4K &amp; HLS</span>
    <span class="pill">JustPorn 4K &amp; MP4</span>
    <span class="pill">Byte-Range Relay</span>
    <span class="pill">Search &amp; Pagination</span>
  </div>
  <div class="actions">
    <a class="btn primary" href="${escapeHtml(stremioUrl)}">Install in Stremio</a>
    <button class="btn" type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(${JSON.stringify(manifestUrl)})">Copy Manifest URL</button>
  </div>
  <div class="url">${escapeHtml(manifestUrl)}</div>
</div>
</body>
</html>`;
}

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#111827"/><rect x="8" y="8" width="112" height="112" rx="18" fill="#1f2937" stroke="#f43f5e" stroke-width="4"/><text x="64" y="76" font-family="system-ui,sans-serif" font-weight="900" font-size="44" text-anchor="middle" fill="#f43f5e">18+</text></svg>`;

async function pipeMediaResponse(req, res, targetUrl, hdrs, defaultCt = 'video/mp4') {
  const ac = new AbortController();
  const hdrTimer = setTimeout(() => { try { ac.abort(); } catch {} }, 15000);
  res.once('close', () => { clearTimeout(hdrTimer); try { ac.abort(); } catch {} });
  try {
    if (req.headers.range) hdrs.Range = req.headers.range;
    const up = await fetch(targetUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: hdrs,
      redirect: 'follow',
      signal: ac.signal,
    });
    clearTimeout(hdrTimer);
    const ct = up.headers.get('content-type') || defaultCt;
    const cr = String(up.headers.get('content-range') || '');
    const cl = Number(up.headers.get('content-length') || 0);
    const totalBytes = Number((/\/(\d+)\s*$/.exec(cr) || [])[1] || 0) || (up.status === 200 ? cl : 0);
    if (/text\/html|image\/gif/i.test(ct) || /ip-limit\.mp4/i.test(up.url || '') || totalBytes === 46010) {
      try { if (up.body) await up.body.cancel(); } catch {}
      DIAG.relayFail++;
      res.writeHead(502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      res.end('invalid upstream media');
      return false;
    }
    const outH = {
      'content-type': ct,
      'access-control-allow-origin': '*',
      'accept-ranges': up.headers.get('accept-ranges') || 'bytes',
      'cache-control': 'no-store',
    };
    if (up.headers.get('content-range')) outH['content-range'] = up.headers.get('content-range');
    if (up.headers.get('content-length')) outH['content-length'] = up.headers.get('content-length');
    res.writeHead(up.status, outH);
    if (req.method === 'HEAD' || !up.body) { res.end(); return true; }
    const st = Readable.fromWeb(up.body);
    res.once('close', () => { try { st.destroy(); } catch {} });
    st.on('error', () => { if (!res.writableEnded) res.end(); });
    st.pipe(res);
    return true;
  } catch (e) {
    clearTimeout(hdrTimer);
    throw e;
  }
}

async function handleEpPlay(req, res, urlObj) {
  DIAG.relay++;
  const tok = urlObj.searchParams.get('t');
  const data = ep.verifyEpToken(tok);
  if (!data || !data.u) {
    DIAG.relayFail++;
    res.writeHead(400, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end('invalid token');
  }
  const hdrs = {
    'User-Agent': ep.UA,
    Referer: data.r || `${ep.BASE_URL}/`,
    Origin: ep.BASE_URL,
  };
  if (data.k === 'pl') {
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      });
      return res.end();
    }
    try {
      const up = await fetch(data.u, { headers: hdrs, redirect: 'follow', signal: AbortSignal.timeout(8000) });
      const txt = up.ok ? await up.text() : '';
      if (!up.ok || !txt.includes('#EXTM3U')) {
        DIAG.relayFail++;
        res.writeHead(up.status || 502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
        return res.end('ep playlist error');
      }
      const rw = ep.rewriteEpM3u8(txt, up.url || data.u, getPublicBaseUrl(req));
      res.writeHead(200, {
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      });
      return res.end(rw);
    } catch (e) {
      DIAG.relayFail++;
      res.writeHead(502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      return res.end(e.message || 'ep playlist err');
    }
  }

  try {
    return await pipeMediaResponse(req, res, data.u, hdrs, data.k === 'mp4' ? 'video/mp4' : 'video/mp2t');
  } catch (e) {
    DIAG.relayFail++;
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end(e.message || 'ep media err');
  }
}

const crypto = require('node:crypto');
const _hlsSessions = new Map();

function registerHlsSession(tok, data) {
  const sid = crypto.createHash('sha1').update(tok).digest('base64url').slice(0, 14);
  while (_hlsSessions.size > 120) _hlsSessions.delete(_hlsSessions.keys().next().value);
  _hlsSessions.set(sid, { data, at: Date.now() });
  return sid;
}

async function handleJpHls(req, res, urlObj, what, sidFromPath = '') {
  DIAG.relay++;
  const tok = urlObj.searchParams.get('t');
  let data = tok ? jp.verifyJpToken(tok) : null;
  if (!data && sidFromPath) {
    const sess = _hlsSessions.get(sidFromPath);
    if (sess) data = sess.data;
  }
  if (!data || !data.u) {
    DIAG.relayFail++;
    res.writeHead(tok ? 400 : 410, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end(tok ? 'invalid token' : 'session expired');
  }
  const hdrs = {
    'User-Agent': jp.UA,
    Referer: data.r || `${jp.BASE_URL}/`,
    ...(data.ck ? { Cookie: data.ck } : {}),
  };
  const cacheKey = `${data.vid || 'v'}:${data.q || 'q'}:${data.raw || data.u}`;
  const loadParsed = async () => {
    try {
      return await mp4Hls.getParsedMp4(cacheKey, data.u, hdrs);
    } catch (err) {
      if (data.raw && data.raw !== data.u) {
        const freshUrl = await jp.resolveStorageRedirect(data.raw, hdrs.Referer, data.ck || '', 4500);
        if (freshUrl) return mp4Hls.getParsedMp4(cacheKey, freshUrl, hdrs);
      }
      throw err;
    }
  };
  try {
    const parsed = await loadParsed();
    if (what === 'master') {
      const origin = getPublicBaseUrl(req);
      const sid = registerHlsSession(tok, data);
      const body = mp4Hls.renderPlaylistM3u8(
        parsed,
        `${origin}/jp-hls/s/${sid}/seg_`,
        `${origin}/jp-hls/s/${sid}/init.mp4`
      );
      res.writeHead(200, {
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    if (what === 'init') {
      res.writeHead(200, {
        'content-type': 'video/mp4',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=3600',
        'content-length': parsed.initBuf.length,
      });
      return res.end(req.method === 'HEAD' ? undefined : parsed.initBuf);
    }
    const segM = /^seg_(\d+)$/.exec(what);
    if (segM) {
      const idx = Number(segM[1]);
      if (idx < 0 || idx >= parsed.segments.length) {
        res.writeHead(404, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
        return res.end('seg oob');
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'content-type': 'video/iso.segment',
          'access-control-allow-origin': '*',
        });
        return res.end();
      }
      const segBuf = await mp4Hls.buildSegmentM4s(parsed, idx, data.u, hdrs);
      res.writeHead(200, {
        'content-type': 'video/iso.segment',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=3600',
        'content-length': segBuf.length,
      });
      return res.end(segBuf);
    }
    res.writeHead(404, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end('bad hls path');
  } catch (e) {
    DIAG.relayFail++;
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end(e.message || 'jp hls err');
  }
}

async function handleJpPlay(req, res, urlObj) {
  DIAG.relay++;
  const tok = urlObj.searchParams.get('t');
  const data = jp.verifyJpToken(tok);
  if (!data || !data.u) {
    DIAG.relayFail++;
    res.writeHead(400, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end('invalid token');
  }
  const hdrs = {
    'User-Agent': jp.UA,
    Referer: data.r || `${jp.BASE_URL}/`,
    ...(data.ck ? { Cookie: data.ck } : {}),
  };
  try {
    return await pipeMediaResponse(req, res, data.u, { ...hdrs }, 'video/mp4');
  } catch (e) {
    if (data.raw && data.raw !== data.u && !res.headersSent) {
      try {
        const freshUrl = await jp.resolveStorageRedirect(data.raw, data.r || `${jp.BASE_URL}/`, data.ck || '', 4500);
        if (freshUrl) return await pipeMediaResponse(req, res, freshUrl, { ...hdrs }, 'video/mp4');
      } catch {}
    }
    DIAG.relayFail++;
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    return res.end(e.message || 'jp media err');
  }
}

async function handleHttpRequest(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, HEAD, OPTIONS',
        'access-control-allow-headers': '*',
      });
      return res.end();
    }

    const urlObj = new URL(req.url || '/', 'http://localhost');
    const rawPath = urlObj.pathname;
    let decodedPath = rawPath;
    try { decodedPath = decodeURIComponent(rawPath); } catch {}
    const origin = getPublicBaseUrl(req);
    if (rawPath !== '/_health') DIAG.req++;

    if (rawPath === '/_health') {
      const mu = process.memoryUsage();
      return sendJson(res, 200, {
        ok: 1,
        status: '200 OK',
        name: 'livetv-adult',
        version: VERSION,
        epCategories: ep.getCategories().length,
        jpCategories: jp.getCategories().length,
        uptimeSec: Math.round(process.uptime()),
        rssMB: Math.round(mu.rss / 1e6),
        diag: DIAG,
      });
    }

    if (rawPath === '/logo.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' });
      return res.end(req.method === 'HEAD' ? undefined : LOGO_SVG);
    }

    if (rawPath === '/' || rawPath === '/configure') {
      const html = renderConfigureHtml(origin);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }

    if (rawPath === '/manifest.json') {
      await Promise.all([
        ep.discoverCategories(false).catch(() => {}),
        jp.discoverCategories(false).catch(() => {}),
      ]);
      return sendJson(res, 200, manifestJson(origin));
    }

    if (rawPath === '/ep-play' || /^\/ep-play\/[^/]+\.(?:m3u8|ts|mp4)$/i.test(rawPath)) {
      return handleEpPlay(req, res, urlObj);
    }

    if (rawPath === '/jp-play' || /^\/jp-play\/[^/]+\.mp4$/i.test(rawPath)) {
      return handleJpPlay(req, res, urlObj);
    }

    if (rawPath === '/jp-hls/master.m3u8') {
      return handleJpHls(req, res, urlObj, 'master');
    }
    const jpSidM = /^\/jp-hls\/s\/([A-Za-z0-9_-]+)\/(init\.mp4|(seg_\d+)\.m4s)$/i.exec(rawPath);
    if (jpSidM) {
      return handleJpHls(req, res, urlObj, jpSidM[3] || 'init', jpSidM[1]);
    }
    if (rawPath === '/jp-hls/init.mp4') {
      return handleJpHls(req, res, urlObj, 'init');
    }
    const jpSegM = /^\/jp-hls\/(seg_\d+)\.m4s$/i.exec(rawPath);
    if (jpSegM) {
      return handleJpHls(req, res, urlObj, jpSegM[1]);
    }

    const tmoParam = parseInt(urlObj.searchParams.get('tmo') || '0', 10);
    const tmoMs = Number.isFinite(tmoParam) && tmoParam >= 2000 ? Math.min(15000, tmoParam) : 10400;

    let m = /^\/catalog\/movie\/(eporner|justporn)(?:\/(.*))?\.json$/.exec(decodedPath);
    if (m) {
      DIAG.catalog++;
      const ex = {};
      if (m[2]) {
        m[2].split('&').forEach((kv) => {
          const idx = kv.indexOf('=');
          if (idx > 0) ex[kv.slice(0, idx)] = decodeURIComponent(kv.slice(idx + 1));
        });
      }
      for (const [qk, qv] of urlObj.searchParams) if (!ex[qk]) ex[qk] = qv;
      const src = m[1] === 'justporn' ? jp : ep;
      const metas = await src.getCatalog(ex.genre || '', ex.search || '', Number(ex.skip || 0) || 0, tmoMs).catch(() => []);
      return sendJson(res, 200, { metas });
    }

    m = /^\/meta\/movie\/(ep|jp):([A-Za-z0-9_-]+)\.json$/i.exec(decodedPath);
    if (m) {
      DIAG.meta++;
      const src = m[1].toLowerCase() === 'jp' ? jp : ep;
      const meta = await src.getMeta(m[2], tmoMs).catch(() => null);
      return sendJson(res, 200, { meta });
    }

    m = /^\/stream\/movie\/(ep|jp):([A-Za-z0-9_-]+)\.json$/i.exec(decodedPath);
    if (m) {
      DIAG.stream++;
      const src = m[1].toLowerCase() === 'jp' ? jp : ep;
      const streams = await src.getStreams(m[2], origin, tmoMs).catch(() => []);
      return sendJson(res, 200, { streams });
    }

    return sendJson(res, 404, { err: 'not-found' });
  } catch (e) {
    return sendJson(res, 500, { err: String((e && e.message) || e) });
  }
}

const server = http.createServer(handleHttpRequest);

if (require.main === module) {
  process.on('uncaughtException', (e) => console.error('[uncaught]', e && e.stack || e));
  process.on('unhandledRejection', (e) => console.error('[unhandled]', e && e.stack || e));
  server.keepAliveTimeout = 61000;
  server.headersTimeout = 65000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LiveTV Adult addon v${VERSION} listening on 0.0.0.0:${PORT}`);
    setTimeout(() => {
      ep.discoverCategories(true).catch(() => {});
      jp.discoverCategories(true).catch(() => {});
    }, 250).unref();
    setInterval(() => {
      ep.discoverCategories(true).catch(() => {});
      jp.discoverCategories(true).catch(() => {});
    }, 60 * 60 * 1000).unref();
  });
}

module.exports = {
  server,
  ep,
  jp,
  manifestJson,
  renderConfigureHtml,
  getPublicBaseUrl,
  handleHttpRequest,
};
