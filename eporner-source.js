'use strict';
/* eporner-source.js — Full Eporner catalog, categories, search, pagination, metadata & HLS/MP4 resolver
 * Supports:
 *  - Official Search JSON API (/api/v2/video/search/) for Latest, Top Weekly, Top Monthly, Most Popular, Top Rated, Longest & Search
 *  - Native Category pages (/cat/<slug>/<page>/ & /4k-porn/<page>/) + auto-discovered categories from /cats/
 *  - Rich metadata (poster, landscape cover, runtime, views, rating, uploader, tags/categories)
 *  - Direct XHR stream extraction (/xhr/video/<vid>?hash=<b36>&...) returning both HLS master + MP4 qualities (2160p 4K, 1440p, 1080p, 720p, 480p)
 *  - Signed /ep-play/ HLS + byte-Range MP4 proxy tokens (because Eporner CDN URLs are IP-bound to server egress IP)
 */

const crypto = require('node:crypto');

const BASE_URL = (process.env.EPORNER_BASE || 'https://www.eporner.com').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TOKEN_SECRET = crypto
  .createHash('sha256')
  .update(process.env.EPORNER_SECRET || 'eporner-addon-secret-v2')
  .digest();

const SORT_CATEGORIES = [
  { name: 'Top Weekly', kind: 'api', order: 'top-weekly', query: 'all' },
  { name: 'Latest', kind: 'api', order: 'latest', query: 'all' },
  { name: 'Top Monthly', kind: 'api', order: 'top-monthly', query: 'all' },
  { name: 'Most Popular', kind: 'api', order: 'most-popular', query: 'all' },
  { name: 'Top Rated', kind: 'api', order: 'top-rated', query: 'all' },
  { name: 'Longest', kind: 'api', order: 'longest', query: 'all' },
  { name: '4K UHD', kind: 'cat', path: '/cat/4k-porn/' },
];

const BASE_CATS = [
  { name: 'Japanese', kind: 'cat', path: '/cat/japanese/' },
  { name: 'Indian', kind: 'cat', path: '/cat/indian/' },
  { name: 'MILF', kind: 'cat', path: '/cat/milf/' },
  { name: 'Amateur', kind: 'cat', path: '/cat/amateur/' },
  { name: 'Asian', kind: 'cat', path: '/cat/asian/' },
  { name: 'Hentai', kind: 'cat', path: '/cat/hentai/' },
  { name: 'Big Tits', kind: 'cat', path: '/cat/big-tits/' },
  { name: 'Big Ass', kind: 'cat', path: '/cat/big-ass/' },
  { name: 'Anal', kind: 'cat', path: '/cat/anal/' },
  { name: 'POV', kind: 'cat', path: '/cat/pov-porn/' },
  { name: 'Teen', kind: 'cat', path: '/cat/teens/' },
  { name: 'Lesbian', kind: 'cat', path: '/cat/lesbian/' },
  { name: 'Creampie', kind: 'cat', path: '/cat/creampie/' },
  { name: 'Blowjob', kind: 'cat', path: '/cat/blowjob/' },
  { name: 'Homemade', kind: 'cat', path: '/cat/homemade/' },
  { name: 'Ebony', kind: 'cat', path: '/cat/ebony/' },
  { name: 'Latina', kind: 'cat', path: '/cat/latina/' },
  { name: 'Mature', kind: 'cat', path: '/cat/mature/' },
  { name: 'Stepmom', kind: 'cat', path: '/cat/stepmom/' },
  { name: 'Stepsister', kind: 'cat', path: '/cat/stepsister/' },
  { name: 'Massage', kind: 'cat', path: '/cat/massage/' },
  { name: 'Threesome', kind: 'cat', path: '/cat/threesome/' },
  { name: 'Cosplay', kind: 'cat', path: '/cat/cosplay/' },
  { name: 'Hardcore', kind: 'cat', path: '/cat/hardcore/' },
  { name: 'Interracial', kind: 'cat', path: '/cat/interracial/' },
  { name: 'Redhead', kind: 'cat', path: '/cat/redhead/' },
  { name: 'BDSM', kind: 'cat', path: '/cat/bdsm/' },
  { name: 'Group Sex', kind: 'cat', path: '/cat/group-sex/' },
  { name: 'Cuckold', kind: 'cat', path: '/cat/cuckold/' },
  { name: 'BBW', kind: 'cat', path: '/cat/bbw/' },
  { name: 'Pinay', kind: 'cat', path: '/cat/pinay/' },
  { name: 'Indonesia', kind: 'cat', path: '/cat/indonesia/' },
  { name: 'Vintage', kind: 'cat', path: '/cat/vintage/' },
  { name: 'VR', kind: 'cat', path: '/cat/vr-porn/' },
];

let _categories = [...SORT_CATEGORIES, ...BASE_CATS];
let _discoverAt = 0;
let _discoverFlight = null;

const CAT_TTL = 10 * 60 * 1000;
const META_TTL = 30 * 60 * 1000;
const STREAM_TTL = 5 * 60 * 1000;
const DISCOVER_TTL = 60 * 60 * 1000;
const PER_PAGE = 30;

const _catCache = new Map();
const _metaCache = new Map();
const _streamCache = new Map();
const _videoUrlById = new Map();
const _inflight = new Map();

function trimMap(m, max) {
  while (m.size > max) m.delete(m.keys().next().value);
}

function decodeHtml(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripTags(s) {
  return decodeHtml(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function absUrl(raw, base = BASE_URL) {
  const s = decodeHtml(String(raw || '').replace(/\\\//g, '/').trim());
  if (!s || /^data:/i.test(s)) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  return `${base.replace(/\/+$/, '')}${s.startsWith('/') ? '' : '/'}${s}`;
}

function dedupe(key, fn) {
  if (_inflight.has(key)) return _inflight.get(key);
  const p = Promise.resolve().then(fn).finally(() => _inflight.delete(key));
  _inflight.set(key, p);
  return p;
}

function signEpToken(payload) {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url').slice(0, 16);
  return `${data}.${sig}`;
}

function verifyEpToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const exp = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url').slice(0, 16);
  if (sig.length !== exp.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function hexHashToBase36(hashHex) {
  const hex = String(hashHex || '').trim();
  if (!/^[0-9a-f]{16,64}$/i.test(hex)) return '';
  let out = '';
  for (let i = 0; i < hex.length; i += 8) {
    out += parseInt(hex.slice(i, i + 8), 16).toString(36);
  }
  return out;
}

async function fetchTextRetry(url, opts = {}, timeoutMs = 9000) {
  const t0 = Date.now();
  const budget = Math.max(2500, Number(timeoutMs) || 9000);
  const once = async (ms) => {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: {
        'User-Agent': UA,
        Accept: opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: `${BASE_URL}/`,
        ...(opts.headers || {}),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(Math.max(1800, ms)),
    });
    if (!res.ok) throw new Error(`ep-http-${res.status}`);
    return res.text();
  };
  try {
    return await once(Math.min(budget, 5200));
  } catch (err) {
    const rem = budget - (Date.now() - t0);
    if (rem >= 2000) return await once(rem);
    throw err;
  }
}

async function fetchJsonRetry(url, opts = {}, timeoutMs = 9000) {
  const txt = await fetchTextRetry(url, {
    ...opts,
    accept: 'application/json,text/plain,*/*',
  }, timeoutMs);
  return JSON.parse(txt);
}

function extractCategoriesFromHtml(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="\/cat\/([a-z0-9-]+)\/"[^>]*>([\s\S]{1,120}?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const slug = m[1].toLowerCase();
    const name = stripTags(m[2]).replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
    if (!slug || !name || name.length > 36 || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ name, kind: 'cat', path: `/cat/${slug}/` });
  }
  return out;
}

async function discoverCategories(force = false) {
  const now = Date.now();
  if (!force && _discoverAt && now - _discoverAt < DISCOVER_TTL) return _categories;
  if (_discoverFlight) return _discoverFlight;
  _discoverFlight = (async () => {
    try {
      const html = await fetchTextRetry(`${BASE_URL}/cats/`, {}, 6500);
      const found = extractCategoriesFromHtml(html);
      const merged = [...SORT_CATEGORIES];
      const seenNames = new Set(merged.map((c) => c.name.toLowerCase()));
      const seenPaths = new Set(merged.map((c) => c.path || c.name));
      for (const c of [...BASE_CATS, ...found]) {
        const nk = c.name.toLowerCase();
        if (seenNames.has(nk) || seenPaths.has(c.path)) continue;
        seenNames.add(nk);
        seenPaths.add(c.path);
        merged.push(c);
      }
      _categories = merged.slice(0, 96);
      _discoverAt = Date.now();
    } catch {
      _discoverAt = Date.now() - DISCOVER_TTL + 120000;
    }
    return _categories;
  })().finally(() => { _discoverFlight = null; });
  return _discoverFlight;
}

function getCategories() {
  return _categories;
}

function formatDuration(secRaw) {
  const sec = Number(secRaw) || 0;
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function toImdbScaleRating(rawRate) {
  const n = parseFloat(String(rawRate || '').replace('%', '').trim());
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n <= 10) return n.toFixed(1);
  if (n <= 100) return (n / 10).toFixed(1);
  return undefined;
}

function apiVideoToCard(v) {
  if (!v || !v.id || !v.title) return null;
  const id = String(v.id).trim();
  const title = stripTags(v.title);
  const poster = absUrl((v.default_thumb && v.default_thumb.src) || (Array.isArray(v.thumbs) && v.thumbs[0] && v.thumbs[0].src) || '');
  const dur = v.length_min || formatDuration(v.length_sec);
  const rate10 = toImdbScaleRating(v.rate);
  const views = v.views ? `${Number(v.views).toLocaleString('en-US')} views` : '';
  const added = String(v.added || '').slice(0, 10);
  const yr = (added.match(/^(?:19|20)\d{2}/) || [])[0];
  const kw = String(v.keywords || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5);
  if (v.url) {
    _videoUrlById.set(id, absUrl(v.url));
    trimMap(_videoUrlById, 2500);
  }
  const metaObj = {
    id: `ep:${id}`,
    type: 'movie',
    name: title,
    poster: poster || undefined,
    background: poster || undefined,
    posterShape: 'landscape',
    ...(yr ? { releaseInfo: yr } : {}),
    ...(rate10 ? { imdbRating: rate10 } : {}),
    ...(dur ? { runtime: dur } : {}),
    ...(kw.length ? { genres: kw } : {}),
    description: [dur ? `Duration ${dur}` : '', views, added, kw.join(' · ')].filter(Boolean).join(' • ') || undefined,
  };
  return metaObj;
}

function parseCategoryHtmlCards(html) {
  const out = [];
  const seen = new Set();
  const parts = String(html || '').split(/<div\b[^>]*class="[^"]*\bmb\b[^"]*"[^>]*data-id="[^"]+"/i);
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i].slice(0, 3200);
    const linkM = /href="(\/video-([A-Za-z0-9]+)\/[^"]*)"/i.exec(chunk);
    if (!linkM) continue;
    const postUrl = absUrl(linkM[1]);
    const vid = linkM[2];
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);

    const titleM = /<p\b[^>]*class="[^"]*\bmbtit\b[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i.exec(chunk)
      || /\balt="([^"]+)"/i.exec(chunk);
    const title = stripTags(titleM ? titleM[1] : `Video ${vid}`);
    if (!title) continue;

    const imgM = /<img[^>]+(?:data-src|src)="([^"]+)"/i.exec(chunk);
    const poster = imgM ? absUrl(imgM[1]) : undefined;
    const qM = /class="[^"]*\bmvhdico\b[^"]*"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/i.exec(chunk);
    const qBadge = stripTags(qM ? qM[1] : '');
    const durM = /class="[^"]*\bmbtim\b[^"]*"[^>]*>([^<]+)</i.exec(chunk);
    const dur = stripTags(durM ? durM[1] : '');
    const rateM = /class="[^"]*\bmbrate\b[^"]*"[^>]*>([^<]+)</i.exec(chunk);
    const rate10 = toImdbScaleRating(rateM ? rateM[1] : '');
    const viewM = /class="[^"]*\bmbvie\b[^"]*"[^>]*>([^<]+)</i.exec(chunk);
    const views = stripTags(viewM ? viewM[1] : '');

    _videoUrlById.set(vid, postUrl);
    trimMap(_videoUrlById, 2500);

    out.push({
      id: `ep:${vid}`,
      type: 'movie',
      name: title,
      poster,
      background: poster,
      posterShape: 'landscape',
      ...(rate10 ? { imdbRating: rate10 } : {}),
      ...(dur ? { runtime: dur } : {}),
      ...(qBadge ? { genres: [qBadge] } : {}),
      description: [qBadge, dur ? `Duration ${dur}` : '', views ? `${views} views` : ''].filter(Boolean).join(' • ') || undefined,
    });
  }
  return out;
}

async function getCatalog(genre, search, skip = 0, timeoutMs = 10000) {
  await discoverCategories(false).catch(() => {});
  const page = Math.floor(Math.max(0, Number(skip) || 0) / PER_PAGE) + 1;
  const q = String(search || '').trim();
  const g = String(genre || '').trim();

  if (q) {
    const url = `${BASE_URL}/api/v2/video/search/?query=${encodeURIComponent(q)}&per_page=${PER_PAGE}&page=${page}&thumbsize=big&order=top-weekly&gay=0&lq=1&format=json`;
    const hit = _catCache.get(url);
    if (hit && Date.now() - hit.at < CAT_TTL) return hit.items;
    return dedupe(`cat:${url}`, async () => {
      const data = await fetchJsonRetry(url, {}, timeoutMs);
      const items = (Array.isArray(data && data.videos) ? data.videos : []).map(apiVideoToCard).filter(Boolean);
      if (items.length) {
        trimMap(_catCache, 220);
        _catCache.set(url, { at: Date.now(), items });
      }
      return items;
    });
  }

  const cat = _categories.find((c) => c.name.toLowerCase() === g.toLowerCase()) || _categories[0];
  if (cat.kind === 'api') {
    const url = `${BASE_URL}/api/v2/video/search/?query=${encodeURIComponent(cat.query || 'all')}&per_page=${PER_PAGE}&page=${page}&thumbsize=big&order=${encodeURIComponent(cat.order || 'top-weekly')}&gay=0&lq=1&format=json`;
    const hit = _catCache.get(url);
    if (hit && Date.now() - hit.at < CAT_TTL) return hit.items;
    return dedupe(`cat:${url}`, async () => {
      const data = await fetchJsonRetry(url, {}, timeoutMs);
      const items = (Array.isArray(data && data.videos) ? data.videos : []).map(apiVideoToCard).filter(Boolean);
      if (items.length) {
        trimMap(_catCache, 220);
        _catCache.set(url, { at: Date.now(), items });
      }
      return items;
    });
  }

  const cleanPath = cat.path.endsWith('/') ? cat.path : `${cat.path}/`;
  const url = page > 1 ? `${BASE_URL}${cleanPath}${page}/` : `${BASE_URL}${cleanPath}`;
  const hit = _catCache.get(url);
  if (hit && Date.now() - hit.at < CAT_TTL) return hit.items;
  return dedupe(`cat:${url}`, async () => {
    let html = '';
    try {
      html = await fetchTextRetry(url, {}, timeoutMs);
    } catch (err) {
      if (page > 1) return [];
      throw err;
    }
    let items = parseCategoryHtmlCards(html);
    if (!items.length && cat.name) {
      // Fallback to API v2 keyword search if category HTML yielded empty
      const apiUrl = `${BASE_URL}/api/v2/video/search/?query=${encodeURIComponent(cat.name)}&per_page=${PER_PAGE}&page=${page}&thumbsize=big&order=top-weekly&gay=0&lq=1&format=json`;
      const data = await fetchJsonRetry(apiUrl, {}, Math.min(4500, timeoutMs)).catch(() => null);
      items = (Array.isArray(data && data.videos) ? data.videos : []).map(apiVideoToCard).filter(Boolean);
    }
    if (items.length) {
      trimMap(_catCache, 220);
      _catCache.set(url, { at: Date.now(), items });
    }
    return items;
  });
}

function parseMetaFromVideoHtml(html, vid, videoUrl) {
  const s = String(html || '');
  const titleM = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(s)
    || /<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(s);
  const name = stripTags(titleM ? titleM[1] : `Eporner ${vid}`).replace(/\s*-\s*EPORNER.*$/i, '').trim() || `Eporner ${vid}`;

  const posterM = /<meta\s+property="og:image"\s+content="([^"]+)"/i.exec(s)
    || /EP\.video\.player\.poster\s*=\s*['"]([^'"]+)['"]/i.exec(s);
  const poster = posterM ? absUrl(posterM[1]) : undefined;

  const descM = /<meta\s+name="description"\s+content="([^"]+)"/i.exec(s);
  const rawDesc = stripTags(descM ? descM[1] : '');

  const durM = /"duration"\s*:\s*"PT([^"]+)"/i.exec(s) || /Duration:\s*<[^>]*>([^<]+)</i.exec(s);
  let runtime = '';
  if (durM) {
    const iso = durM[1];
    const h = Number((/(\d+)H/i.exec(iso) || [])[1] || 0);
    const m = Number((/(\d+)M/i.exec(iso) || [])[1] || 0);
    const sc = Number((/(\d+)S/i.exec(iso) || [])[1] || 0);
    runtime = h || m || sc ? (h ? `${h}:${String(m).padStart(2, '0')}:${String(sc).padStart(2, '0')}` : `${m}:${String(sc).padStart(2, '0')}`) : stripTags(iso);
  }

  const rateM = /"ratingValue"\s*:\s*"?([\d.]+)"?/i.exec(s) || /class="[^"]*\bstar-rate\b[^"]*"[^>]*>([\d.]+)%?/i.exec(s);
  const imdbRating = toImdbScaleRating(rateM ? rateM[1] : '');

  const dateM = /"uploadDate"\s*:\s*"((?:19|20)\d{2}-\d{2}-\d{2})/i.exec(s);
  const yr = dateM ? dateM[1].slice(0, 4) : undefined;
  const released = dateM ? `${dateM[1]}T00:00:00.000Z` : undefined;

  const uploaderM = /href="\/profile\/[^"]+"[^>]*>([\s\S]*?)<\/a>/i.exec(s);
  const uploader = stripTags(uploaderM ? uploaderM[1] : '');

  const genres = [...new Set([
    ...[...s.matchAll(/href="\/cat\/[^"]+"[^>]*>([\s\S]{1,60}?)<\/a>/gi)].map((x) => stripTags(x[1])),
    ...[...s.matchAll(/href="\/tag\/[^"]+"[^>]*>([\s\S]{1,60}?)<\/a>/gi)].map((x) => stripTags(x[1])),
  ].filter((g) => g && g.length <= 36))].slice(0, 10);

  return {
    id: `ep:${vid}`,
    type: 'movie',
    name,
    poster,
    background: poster,
    posterShape: 'landscape',
    ...(yr ? { releaseInfo: yr } : {}),
    ...(released ? { released } : {}),
    ...(imdbRating ? { imdbRating } : {}),
    ...(runtime ? { runtime } : {}),
    ...(uploader ? { director: [uploader] } : {}),
    ...(genres.length ? { genres } : {}),
    description: [uploader ? `Uploader: ${uploader}` : '', runtime ? `Duration: ${runtime}` : '', rawDesc].filter(Boolean).join(' • ') || undefined,
    _videoUrl: videoUrl,
  };
}

async function resolveVideoPageUrl(vid) {
  if (_videoUrlById.has(vid)) return _videoUrlById.get(vid);
  try {
    const j = await fetchJsonRetry(`${BASE_URL}/api/v2/video/id/?id=${encodeURIComponent(vid)}&thumbsize=big&format=json`, {}, 4500);
    if (j && j.url) {
      const u = absUrl(j.url);
      _videoUrlById.set(vid, u);
      return u;
    }
  } catch {}
  return `${BASE_URL}/video-${encodeURIComponent(vid)}/`;
}

async function getMeta(rawId, timeoutMs = 10000) {
  const vid = String(rawId || '').replace(/^ep:/i, '').split(':')[0].trim();
  if (!vid) return null;

  const hit = _metaCache.get(vid);
  if (hit && Date.now() - hit.at < META_TTL) return hit.meta;

  return dedupe(`meta:${vid}`, async () => {
    const videoUrl = await resolveVideoPageUrl(vid);
    const html = await fetchTextRetry(videoUrl, {}, timeoutMs);
    const meta = parseMetaFromVideoHtml(html, vid, videoUrl);
    trimMap(_metaCache, 350);
    _metaCache.set(vid, { at: Date.now(), meta });
    return meta;
  });
}

function parseQualityNum(label, srcUrl) {
  const m = /(2160|1440|1080|720|480|360|240)/i.exec(String(label || ''))
    || /-(2160|1440|1080|720|480|360|240)p\./i.exec(String(srcUrl || ''));
  return m ? Number(m[1]) : 0;
}

function rewriteEpM3u8(text, baseUrl, publicBaseUrl) {
  const lines = String(text || '').split(/\r?\n/);
  const base = String(publicBaseUrl || '').replace(/\/+$/, '');
  const isMedia = String(text || '').includes('#EXTINF:');
  return lines.map((raw) => {
    const l = raw.trim();
    if (!l) return '';
    if (l.startsWith('#')) {
      return l.replace(/URI="([^"]+)"/gi, (_, uri) => {
        let abs = uri;
        try { abs = new URL(uri, baseUrl).href; } catch {}
        const isPl = /\.m3u8(?:$|[?#])/i.test(abs);
        const tok = signEpToken({ u: abs, k: isPl ? 'pl' : 'seg' });
        return `URI="${base}/ep-play/${isPl ? 'pl.m3u8' : 'seg.ts'}?t=${encodeURIComponent(tok)}"`;
      });
    }
    let abs = l;
    try { abs = new URL(l, baseUrl).href; } catch {}
    const isPl = !isMedia || /\.m3u8(?:$|[?#])/i.test(abs);
    const tok = signEpToken({ u: abs, k: isPl ? 'pl' : 'seg' });
    return `${base}/ep-play/${isPl ? 'pl.m3u8' : 'seg.ts'}?t=${encodeURIComponent(tok)}`;
  }).filter(Boolean).join('\n') + '\n';
}

async function getStreams(rawId, publicBaseUrl = '', timeoutMs = 10400) {
  const vid = String(rawId || '').replace(/^ep:/i, '').split(':')[0].trim();
  if (!vid) return [];

  const base = String(publicBaseUrl || '').replace(/\/+$/, '');
  const ck = `${vid}|${base}`;
  const hit = _streamCache.get(ck);
  if (hit && Date.now() - hit.at < STREAM_TTL) return hit.streams;

  return dedupe(`stream:${ck}`, async () => {
    const t0 = Date.now();
    const budget = Math.max(4000, Number(timeoutMs) || 10400);
    const rem = () => Math.max(1200, budget - (Date.now() - t0));

    const videoUrl = await resolveVideoPageUrl(vid);
    const html = await fetchTextRetry(videoUrl, {}, Math.min(5200, rem()));
    const meta = parseMetaFromVideoHtml(html, vid, videoUrl);
    if (meta) {
      trimMap(_metaCache, 350);
      _metaCache.set(vid, { at: Date.now(), meta });
    }

    const pVidM = /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/i.exec(html);
    const pHashM = /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/i.exec(html);
    if (!pVidM || !pHashM) return [];

    const b36 = hexHashToBase36(pHashM[1]);
    if (!b36) return [];

    const xhrUrl = `${BASE_URL}/xhr/video/${encodeURIComponent(pVidM[1])}?hash=${encodeURIComponent(b36)}&domain=www.eporner.com&fallback=false&embed=false&supportedFormats=hls,mp4`;
    const xhrJson = await fetchJsonRetry(xhrUrl, {
      headers: {
        Referer: videoUrl,
        'X-Requested-With': 'XMLHttpRequest',
      },
    }, Math.min(4800, rem()));

    const sources = (xhrJson && xhrJson.sources) || {};
    const streams = [];
    const yr = meta && meta.releaseInfo ? ` | ${meta.releaseInfo} |` : '';
    const titleName = (meta && meta.name) || `Eporner ${vid}`;

    // 1) MP4 sources (2160p 4K, 1440p, 1080p, 720p, 480p — skip 240p/360p if higher exists)
    const mp4Entries = Object.entries(sources.mp4 || {})
      .map(([lbl, obj]) => ({
        lbl,
        src: obj && obj.src ? String(obj.src) : '',
        q: parseQualityNum(lbl, obj && obj.src),
      }))
      .filter((x) => /^https?:\/\//i.test(x.src))
      .sort((a, b) => b.q - a.q);

    const hasHi = mp4Entries.some((x) => x.q >= 480);
    for (const item of mp4Entries) {
      if (hasHi && item.q > 0 && item.q < 480) continue;
      const qLabel = item.q >= 240 ? String(item.q) : 'Auto';
      const playUrl = base
        ? `${base}/ep-play/video.mp4?t=${encodeURIComponent(signEpToken({ u: item.src, k: 'mp4', r: `${BASE_URL}/` }))}`
        : item.src;
      const title = `\u29c9 ${titleName}${yr}\n \u2318 Eporner \u2317 MP4 \u2022 ${item.lbl || `${qLabel}p`}`;
      streams.push({
        name: `\u25a5 ${qLabel} \u25a5`,
        title,
        description: title,
        url: playUrl,
        _src: 'Eporner',
        _srv: 'MP4',
        _q: item.q >= 240 ? String(item.q) : '',
        behaviorHints: {
          notWebReady: false,
          isBingeable: false,
          filename: `eporner-${vid}-${qLabel}p.mp4`,
        },
      });
    }

    // 2) HLS auto master playlist
    const hlsEntries = Object.entries(sources.hls || {})
      .map(([lbl, obj]) => ({ lbl, src: obj && obj.src ? String(obj.src) : '' }))
      .filter((x) => /^https?:\/\//i.test(x.src));

    const bestMp4Q = mp4Entries.length ? mp4Entries[0].q : 0;
    for (const h of hlsEntries) {
      const qLabel = bestMp4Q >= 360 ? String(bestMp4Q) : 'Auto';
      const playUrl = base
        ? `${base}/ep-play/master.m3u8?t=${encodeURIComponent(signEpToken({ u: h.src, k: 'pl', r: `${BASE_URL}/` }))}`
        : h.src;
      const title = `\u29c9 ${titleName}${yr}\n \u2318 Eporner \u2317 HLS \u2022 Adaptive`;
      streams.push({
        name: `\u25a5 ${qLabel} \u25a5`,
        title,
        description: title,
        url: playUrl,
        _src: 'Eporner',
        _srv: 'HLS',
        _q: bestMp4Q >= 360 ? String(bestMp4Q) : '',
        behaviorHints: {
          notWebReady: false,
          isBingeable: false,
          filename: `eporner-${vid}.m3u8`,
        },
      });
    }

    if (streams.length) {
      trimMap(_streamCache, 200);
      _streamCache.set(ck, { at: Date.now(), streams });
    }
    return streams;
  });
}

module.exports = {
  BASE_URL,
  UA,
  PER_PAGE,
  SORT_CATEGORIES,
  BASE_CATS,
  discoverCategories,
  getCategories,
  getCatalog,
  getMeta,
  getStreams,
  hexHashToBase36,
  parseCategoryHtmlCards,
  parseMetaFromVideoHtml,
  apiVideoToCard,
  signEpToken,
  verifyEpToken,
  rewriteEpM3u8,
};
