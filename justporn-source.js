'use strict';
/* justporn-source.js — Full JustPorn (KVS CMS) catalog, categories, search, pagination, metadata & 4K/1080p/720p/480p MP4 resolver
 * Features:
 *  - Feeds: Latest (/latest-updates/), Top Rated (/top-rated/), Most Popular (/most-popular/), 4K UHD (/categories/4k/)
 *  - Live auto-discovered categories from /categories/ (80+ categories) + clean pagination (/2/, /3/, ...)
 *  - Search (/search/<query>/<page>/)
 *  - Rich metadata (title, landscape screenshot poster, duration, categories, tags, uploadDate)
 *  - KVS flashvars extraction (video_alt_url3 4K, video_alt_url2 1080p, video_alt_url 720p, video_url 480p)
 *  - Cookie/Referer-aware 302 resolution to storage CDN + signed /jp-play/ byte-Range MP4 relay (avoids IP-bound acctoken failures)
 */

const crypto = require('node:crypto');

const BASE_URL = (process.env.JUSTPORN_BASE || 'https://www.justporn.com').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TOKEN_SECRET = crypto
  .createHash('sha256')
  .update(process.env.JUSTPORN_SECRET || process.env.EPORNER_SECRET || 'justporn-addon-secret-v1')
  .digest();

const SORT_CATEGORIES = [
  { name: 'Latest', path: '/latest-updates/' },
  { name: 'Top Rated', path: '/top-rated/' },
  { name: 'Most Popular', path: '/most-popular/' },
  { name: '4K UHD', path: '/categories/4k/' },
];

const BASE_CATS = [
  { name: 'Amateur', path: '/categories/amateur/' },
  { name: 'Anal', path: '/categories/anal/' },
  { name: 'Asian', path: '/categories/asian/' },
  { name: 'Babe', path: '/categories/babe/' },
  { name: 'BBC', path: '/categories/bbc/' },
  { name: 'BBW', path: '/categories/bbw/' },
  { name: 'BDSM', path: '/categories/bdsm/' },
  { name: 'Big Ass', path: '/categories/big-ass/' },
  { name: 'Big Dick', path: '/categories/big-dick/' },
  { name: 'Big Tits', path: '/categories/big-tits/' },
  { name: 'Blonde', path: '/categories/blonde/' },
  { name: 'Blowjob', path: '/categories/blowjob/' },
  { name: 'Brunette', path: '/categories/brunette/' },
  { name: 'Creampie', path: '/categories/creampie/' },
  { name: 'Cumshot', path: '/categories/cumshot/' },
  { name: 'Deepthroat', path: '/categories/deepthroat/' },
  { name: 'Ebony', path: '/categories/ebony/' },
  { name: 'Fingering', path: '/categories/fingering/' },
  { name: 'Gangbang', path: '/categories/gangbang/' },
  { name: 'Hardcore', path: '/categories/hardcore/' },
  { name: 'Hentai', path: '/categories/hentai/' },
  { name: 'Interracial', path: '/categories/interracial/' },
  { name: 'Latina', path: '/categories/latina/' },
  { name: 'Lesbian', path: '/categories/lesbian/' },
  { name: 'Massage', path: '/categories/massage/' },
  { name: 'Masturbation', path: '/categories/masturbation/' },
  { name: 'MILF', path: '/categories/milf/' },
  { name: 'OnlyFans', path: '/categories/onlyfans/' },
  { name: 'Orgy', path: '/categories/orgy/' },
  { name: 'Petite', path: '/categories/petite/' },
  { name: 'POV', path: '/categories/pov/' },
  { name: 'Public', path: '/categories/public/' },
  { name: 'Redhead', path: '/categories/redhead/' },
  { name: 'Rough Sex', path: '/categories/rough-sex/' },
  { name: 'Solo', path: '/categories/solo/' },
  { name: 'Squirt', path: '/categories/squirt/' },
  { name: 'Teen', path: '/categories/teen/' },
  { name: 'Threesome', path: '/categories/threesome/' },
  { name: 'Toys', path: '/categories/toys/' },
  { name: 'Webcam', path: '/categories/webcam/' },
];

let _categories = [...SORT_CATEGORIES, ...BASE_CATS];
let _discoverAt = 0;
let _discoverFlight = null;

const CAT_TTL = 10 * 60 * 1000;
const META_TTL = 30 * 60 * 1000;
const STREAM_TTL = 4 * 60 * 1000;
const DISCOVER_TTL = 60 * 60 * 1000;
const PER_PAGE = 36;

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

function signJpToken(payload) {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url').slice(0, 16);
  return `${data}.${sig}`;
}

function verifyJpToken(token) {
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

function extractCookieHeader(res) {
  try {
    const arr = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    return arr
      .map((c) => String(c || '').split(';')[0].trim())
      .filter((kv) => kv && !/=deleted$/i.test(kv))
      .join('; ');
  } catch {
    return '';
  }
}

async function fetchPageRetry(url, opts = {}, timeoutMs = 9000) {
  const t0 = Date.now();
  const budget = Math.max(2500, Number(timeoutMs) || 9000);
  const once = async (ms) => {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: {
        'User-Agent': UA,
        Accept: opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: opts.referer || `${BASE_URL}/`,
        ...(opts.headers || {}),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(Math.max(1800, ms)),
    });
    if (!res.ok) throw new Error(`jp-http-${res.status}`);
    const cookies = extractCookieHeader(res);
    const finalUrl = res.url || url;
    const text = await res.text();
    return { text, cookies, url: finalUrl };
  };
  try {
    return await once(Math.min(budget, 5200));
  } catch (err) {
    const rem = budget - (Date.now() - t0);
    if (rem >= 2000) return await once(rem);
    throw err;
  }
}

function extractCategoriesFromHtml(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="(?:https?:\/\/(?:www\.)?justporn\.com)?\/categories\/([a-z0-9-]+)\/"[^>]*>([\s\S]{1,220}?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const slug = m[1].toLowerCase();
    let name = stripTags(m[2])
      .replace(/\s+\d+(?:\.\d+)?[kKmM]?$/g, '')
      .replace(/\bPorn\b/gi, '')
      .replace(/\//g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!slug || !name || name.length > 36 || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ name, path: `/categories/${slug}/` });
  }
  return out;
}

async function discoverCategories(force = false) {
  const now = Date.now();
  if (!force && _discoverAt && now - _discoverAt < DISCOVER_TTL) return _categories;
  if (_discoverFlight) return _discoverFlight;
  _discoverFlight = (async () => {
    try {
      const { text } = await fetchPageRetry(`${BASE_URL}/categories/`, {}, 6500);
      const found = extractCategoriesFromHtml(text);
      const merged = [...SORT_CATEGORIES];
      const seenNames = new Set(merged.map((c) => c.name.toLowerCase()));
      const seenPaths = new Set(merged.map((c) => c.path));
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

function parseThumbCards(html) {
  const out = [];
  const seen = new Set();
  const parts = String(html || '').split(/<div\b[^>]*class="[^"]*\bthumb\b[^"]*"[^>]*>/i);
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i].slice(0, 2600);
    const linkM = /<a\b[^>]*href="(https?:\/\/(?:www\.)?justporn\.com\/video\/(\d+)\/[^"]*)"[^>]*>/i.exec(chunk)
      || /<a\b[^>]*href="(\/video\/(\d+)\/[^"]*)"[^>]*>/i.exec(chunk);
    if (!linkM) continue;
    const postUrl = absUrl(linkM[1]);
    const vid = linkM[2];
    if (!vid || seen.has(vid)) continue;
    seen.add(vid);

    const titleM = /\btitle="([^"]+)"/i.exec(linkM[0])
      || /\balt="([^"]+)"/i.exec(chunk)
      || /<strong\b[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/strong>/i.exec(chunk);
    const title = stripTags(titleM ? titleM[1] : `JustPorn ${vid}`);
    if (!title) continue;

    const imgM = /<img[^>]+(?:data-original|data-webp|data-src|src)="([^"]+)"/i.exec(chunk);
    const poster = imgM ? absUrl(imgM[1]) : undefined;

    const durM = /<div\b[^>]*class="[^"]*\btime\b[^"]*"[^>]*>([^<]+)</i.exec(chunk);
    const dur = stripTags(durM ? durM[1] : '');

    const qM = /<span\b[^>]*class="[^"]*\bqualtiy\b[^"]*"[^>]*>([^<]+)</i.exec(chunk)
      || /<span\b[^>]*class="[^"]*\bquality\b[^"]*"[^>]*>([^<]+)</i.exec(chunk);
    const qBadge = stripTags(qM ? qM[1] : '');

    _videoUrlById.set(vid, postUrl);
    trimMap(_videoUrlById, 3000);

    out.push({
      id: `jp:${vid}`,
      type: 'movie',
      name: title,
      poster,
      background: poster,
      posterShape: 'landscape',
      ...(dur ? { runtime: dur } : {}),
      ...(qBadge ? { genres: [qBadge] } : {}),
      description: [qBadge, dur ? `Duration ${dur}` : ''].filter(Boolean).join(' • ') || undefined,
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
    const slugQ = q.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || encodeURIComponent(q);
    const url = page > 1
      ? `${BASE_URL}/search/${encodeURIComponent(slugQ)}/${page}/`
      : `${BASE_URL}/search/${encodeURIComponent(slugQ)}/`;
    const hit = _catCache.get(url);
    if (hit && Date.now() - hit.at < CAT_TTL) return hit.items;
    return dedupe(`cat:${url}`, async () => {
      let text = '';
      try {
        ({ text } = await fetchPageRetry(url, {}, timeoutMs));
      } catch (err) {
        if (page > 1) return [];
        throw err;
      }
      let items = parseThumbCards(text);
      if (!items.length && page === 1 && slugQ !== encodeURIComponent(q)) {
        const altUrl = `${BASE_URL}/search/${encodeURIComponent(q)}/`;
        const altRes = await fetchPageRetry(altUrl, {}, Math.min(4500, timeoutMs)).catch(() => null);
        if (altRes && altRes.text) items = parseThumbCards(altRes.text);
      }
      if (items.length) {
        trimMap(_catCache, 220);
        _catCache.set(url, { at: Date.now(), items });
      }
      return items;
    });
  }

  const cat = _categories.find((c) => c.name.toLowerCase() === g.toLowerCase()) || _categories[0];
  const cleanPath = cat.path.endsWith('/') ? cat.path : `${cat.path}/`;
  const url = page > 1 ? `${BASE_URL}${cleanPath}${page}/` : `${BASE_URL}${cleanPath}`;
  const hit = _catCache.get(url);
  if (hit && Date.now() - hit.at < CAT_TTL) return hit.items;
  return dedupe(`cat:${url}`, async () => {
    let text = '';
    try {
      ({ text } = await fetchPageRetry(url, {}, timeoutMs));
    } catch (err) {
      if (page > 1) return [];
      throw err;
    }
    const items = parseThumbCards(text);
    if (items.length) {
      trimMap(_catCache, 220);
      _catCache.set(url, { at: Date.now(), items });
    }
    return items;
  });
}

function parseFlashvars(html) {
  const s = String(html || '');
  const idx = s.indexOf('flashvars = {');
  if (idx < 0) return {};
  const end = s.indexOf('};', idx);
  const block = end > idx ? s.slice(idx, end + 2) : s.slice(idx, idx + 4500);
  const out = {};
  const re = /\b([a-zA-Z0-9_]+)\s*:\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(block)) !== null) out[m[1]] = decodeHtml(m[2]);
  return out;
}

function parseIsoDuration(raw) {
  const iso = String(raw || '').replace(/^PT/i, '');
  if (!iso) return '';
  const h = Number((/(\d+)H/i.exec(iso) || [])[1] || 0);
  const m = Number((/(\d+)M/i.exec(iso) || [])[1] || 0);
  const sc = Number((/(\d+)S/i.exec(iso) || [])[1] || 0);
  if (!h && !m && !sc) return '';
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(sc).padStart(2, '0')}`
    : `${m}:${String(sc).padStart(2, '0')}`;
}

function parseMetaFromVideoHtml(html, vid, videoUrl) {
  const s = String(html || '');
  const fv = parseFlashvars(s);
  const titleM = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(s)
    || /<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(s);
  const name = stripTags(fv.video_title || (titleM ? titleM[1] : `JustPorn ${vid}`))
    .replace(/\s*[-|]\s*JustPorn.*$/i, '')
    .trim() || `JustPorn ${vid}`;

  const posterM = /<meta\s+property="og:image"\s+content="([^"]+)"/i.exec(s);
  const poster = absUrl(fv.preview_url || (posterM ? posterM[1] : '')) || undefined;

  const durIsoM = /"duration"\s*:\s*"(PT[^"]+)"/i.exec(s);
  const runtime = parseIsoDuration(durIsoM ? durIsoM[1] : '')
    || (fv.timeline_screens_count && fv.timeline_screens_interval
      ? parseIsoDuration(`PT${Number(fv.timeline_screens_count) * Number(fv.timeline_screens_interval)}S`)
      : '');

  const dateM = /"uploadDate"\s*:\s*"((?:19|20)\d{2}-\d{2}-\d{2})/i.exec(s);
  const yr = dateM ? dateM[1].slice(0, 4) : undefined;
  const released = dateM ? `${dateM[1]}T00:00:00.000Z` : undefined;

  const catList = String(fv.video_categories || '')
    .split(',')
    .map((x) => x.replace(/\//g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const tagList = String(fv.video_tags || '')
    .split(',')
    .map((x) => x.replace(/\//g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const genres = [...new Set([...catList, ...tagList])].slice(0, 10);

  const models = String(fv.video_models || '').split(',').map((x) => x.trim()).filter(Boolean);
  const descM = /<meta\s+name="description"\s+content="([^"]+)"/i.exec(s);
  const rawDesc = stripTags(descM ? descM[1] : '');

  return {
    id: `jp:${vid}`,
    type: 'movie',
    name,
    poster,
    background: poster,
    posterShape: 'landscape',
    ...(yr ? { releaseInfo: yr } : {}),
    ...(released ? { released } : {}),
    ...(runtime ? { runtime } : {}),
    ...(models.length ? { cast: models } : {}),
    ...(genres.length ? { genres } : {}),
    description: [models.length ? `Models: ${models.join(', ')}` : '', runtime ? `Duration: ${runtime}` : '', rawDesc].filter(Boolean).join(' • ') || undefined,
    _videoUrl: videoUrl,
  };
}

async function resolveVideoPageUrl(vid) {
  if (_videoUrlById.has(vid)) return _videoUrlById.get(vid);
  return `${BASE_URL}/video/${encodeURIComponent(vid)}/`;
}

async function getMeta(rawId, timeoutMs = 10000) {
  const vid = String(rawId || '').replace(/^jp:/i, '').split(':')[0].trim();
  if (!vid) return null;

  const hit = _metaCache.get(vid);
  if (hit && Date.now() - hit.at < META_TTL) return hit.meta;

  return dedupe(`meta:${vid}`, async () => {
    const videoUrl = await resolveVideoPageUrl(vid);
    const { text, url } = await fetchPageRetry(videoUrl, {}, timeoutMs);
    if (url) {
      _videoUrlById.set(vid, url);
      trimMap(_videoUrlById, 3000);
    }
    const meta = parseMetaFromVideoHtml(text, vid, url || videoUrl);
    trimMap(_metaCache, 350);
    _metaCache.set(vid, { at: Date.now(), meta });
    return meta;
  });
}

function parseQualityNum(label, sizeStr, srcUrl) {
  const m = /(2160|1440|1080|720|480|360|240)/i.exec(String(label || ''))
    || /\b4k\b/i.test(String(label || '')) && ['2160', '2160']
    || /_(2160|1440|1080|720|480|360)p\.mp4/i.exec(String(srcUrl || ''))
    || /\d+x(2160|1440|1080|720|480|360)/i.exec(String(sizeStr || ''));
  return m ? Number(m[1]) : 480;
}

async function resolveStorageRedirect(getFileUrl, referer, cookies, timeoutMs = 4500) {
  let cur = getFileUrl;
  for (let hop = 0; hop < 3; hop++) {
    try {
      const res = await fetch(cur, {
        method: 'GET',
        headers: {
          'User-Agent': UA,
          Referer: referer,
          ...(cookies ? { Cookie: cookies } : {}),
          Range: 'bytes=0-1',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1500, timeoutMs)),
      });
      const loc = res.headers.get('location') || '';
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      const cr = String(res.headers.get('content-range') || '');
      const cl = Number(res.headers.get('content-length') || 0);
      try { if (res.body) await res.body.cancel(); } catch {}
      if (res.status >= 300 && res.status < 400 && loc) {
        const abs = absUrl(loc, cur);
        if (!abs || /ip-limit\.mp4/i.test(abs)) return '';
        cur = abs;
        continue;
      }
      const totalBytes = Number((/\/(\d+)\s*$/.exec(cr) || [])[1] || 0) || (res.status === 200 ? cl : 0);
      if (/ip-limit\.mp4/i.test(res.url || cur)) return '';
      if (totalBytes === 46010 || (totalBytes > 0 && totalBytes < 150000)) return '';
      if ((res.status === 200 || res.status === 206) && /video\/|octet-stream/i.test(ct)) {
        return cur;
      }
      return '';
    } catch {
      return '';
    }
  }
  return '';
}

async function getStreams(rawId, publicBaseUrl = '', timeoutMs = 10400) {
  const vid = String(rawId || '').replace(/^jp:/i, '').split(':')[0].trim();
  if (!vid) return [];

  const base = String(publicBaseUrl || '').replace(/\/+$/, '');
  const ckKey = `${vid}|${base}`;
  const hit = _streamCache.get(ckKey);
  if (hit && Date.now() - hit.at < STREAM_TTL) return hit.streams;

  return dedupe(`stream:${ckKey}`, async () => {
    const t0 = Date.now();
    const budget = Math.max(4000, Number(timeoutMs) || 10400);
    const rem = () => Math.max(1200, budget - (Date.now() - t0));

    const videoUrl = await resolveVideoPageUrl(vid);
    const { text: html, cookies, url: finalUrl } = await fetchPageRetry(videoUrl, {}, Math.min(5200, rem()));
    const pageUrl = finalUrl || videoUrl;
    if (finalUrl) {
      _videoUrlById.set(vid, finalUrl);
      trimMap(_videoUrlById, 3000);
    }

    const meta = parseMetaFromVideoHtml(html, vid, pageUrl);
    if (meta) {
      trimMap(_metaCache, 350);
      _metaCache.set(vid, { at: Date.now(), meta });
    }

    const fv = parseFlashvars(html);
    const rawCandidates = [
      { url: fv.video_alt_url3, text: fv.video_alt_url3_text || '4K', size: fv.video_alt_url3_size },
      { url: fv.video_alt_url2, text: fv.video_alt_url2_text || '1080p', size: fv.video_alt_url2_size },
      { url: fv.video_alt_url, text: fv.video_alt_url_text || '720p', size: fv.video_alt_url_size },
      { url: fv.video_url, text: fv.video_url_text || '480p', size: fv.video_url_size },
    ]
      .map((c) => ({
        url: absUrl(c.url || '', pageUrl),
        text: String(c.text || '').trim(),
        size: String(c.size || '').trim(),
        q: parseQualityNum(c.text, c.size, c.url),
      }))
      .filter((c) => /^https?:\/\//i.test(c.url) && !/ip-limit\.mp4/i.test(c.url));

    if (!rawCandidates.length) return [];

    // Dedupe by URL & sort highest resolution first
    const seen = new Set();
    const uniq = [];
    for (const c of rawCandidates.sort((a, b) => b.q - a.q)) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      uniq.push(c);
    }

    // Resolve all KVS get_file 302 redirects to storage CDN in parallel
    const resolvedList = await Promise.all(
      uniq.map(async (c) => {
        const direct = await resolveStorageRedirect(c.url, pageUrl, cookies, Math.min(4200, rem()));
        return { ...c, direct };
      })
    );

    const hasHi = resolvedList.some((x) => x.direct && x.q >= 720);
    const yr = meta && meta.releaseInfo ? ` | ${meta.releaseInfo} |` : '';
    const titleName = (meta && meta.name) || `JustPorn ${vid}`;
    const streams = [];

    for (const item of resolvedList) {
      if (!item.direct) continue;
      if (hasHi && item.q > 0 && item.q < 480) continue;
      const qLabel = item.q >= 240 ? String(item.q) : 'Auto';
      const tok = signJpToken({ u: item.direct, raw: item.url, r: pageUrl, ck: cookies, q: qLabel, vid });
      const encTok = encodeURIComponent(tok);
      const qTag = item.q >= 2160 ? '4K UHD' : (item.text || `${qLabel}p`);
      if (base) {
        const hlsUrl = `${base}/jp-hls/master.m3u8?t=${encTok}`;
        const hlsTitle = `\u29c9 ${titleName}${yr}\n \u2318 JustPorn \u2317 HLS (Seekable) \u2022 ${qTag}`;
        streams.push({
          name: `\u25a5 ${qLabel} \u25a5`,
          title: hlsTitle,
          description: hlsTitle,
          url: hlsUrl,
          _src: 'JustPorn',
          _srv: 'HLS',
          _q: item.q >= 240 ? String(item.q) : '',
          behaviorHints: {
            notWebReady: true,
            isBingeable: false,
            filename: `justporn-${vid}-${qLabel}p.m3u8`,
          },
        });
      }
      if (!base || streams.length === 1) {
        const playUrl = base ? `${base}/jp-play?t=${encTok}` : item.direct;
        const title = `\u29c9 ${titleName}${yr}\n \u2318 JustPorn \u2317 MP4 \u2022 ${qTag}`;
        streams.push({
          name: `\u25a5 ${qLabel} \u25a5`,
          title,
          description: title,
          url: playUrl,
          _src: 'JustPorn',
          _srv: 'MP4',
          _q: item.q >= 240 ? String(item.q) : '',
          behaviorHints: {
            notWebReady: false,
            isBingeable: false,
            filename: `justporn-${vid}-${qLabel}p.mp4`,
          },
        });
      }
    }

    if (streams.length) {
      trimMap(_streamCache, 200);
      _streamCache.set(ckKey, { at: Date.now(), streams });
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
  parseThumbCards,
  parseFlashvars,
  parseMetaFromVideoHtml,
  signJpToken,
  verifyJpToken,
  resolveStorageRedirect,
};
