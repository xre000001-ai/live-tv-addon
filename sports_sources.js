'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dashHls = require('./dash_hls');
const proxyPool = require('./proxy_pool');

const SPORTS_CACHE_FILE = path.join(__dirname, 'sports_cache.json');
const SPORTS_CACHE_TTL_MS = 3 * 60 * 1000;
const FIREBASE_TTL_MS = 6 * 60 * 60 * 1000;

const SPORTS_GENRES = [
  'Live Now',
  'Upcoming',
  'Highlights',
  'Football',
  'Cricket',
  'F1',
  'Motorsport',
  'Basketball',
  'Tennis',
  'Combat Sports',
  'MMA / Boxing',
  'Wrestling',
  'Hockey',
  'Rugby',
  'Golf',
  'Baseball',
  '24/7 Channels',
  'Other',
];

const SPORTS_HIGHLIGHTS_GENRES = [
  'Football',
  'Cricket',
  'F1',
  'Motorsport',
  'Basketball',
  'Tennis',
  'Combat Sports',
  'Hockey',
  'Rugby',
  'Golf',
  'Other',
];

const UNIFIED_SPORTS_CATALOGS = [
  { id: 'sports-all', name: 'Sports · All', sportFilter: '', kindFilter: '', genres: SPORTS_GENRES },
  { id: 'sports-football', name: 'Sports · Football', sportFilter: 'Football', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-cricket', name: 'Sports · Cricket', sportFilter: 'Cricket', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-f1', name: 'Sports · F1 & Motorsport', sportFilter: 'Motorsport', kindFilter: '', genres: ['F1', 'MotoGP', 'Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-basketball', name: 'Sports · Basketball', sportFilter: 'Basketball', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-tennis', name: 'Sports · Tennis', sportFilter: 'Tennis', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-combat', name: 'Sports · Combat Sports', sportFilter: 'Combat Sports', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights', 'MMA / Boxing', 'Wrestling'] },
  { id: 'sports-hockey', name: 'Sports · Hockey', sportFilter: 'Hockey', kindFilter: '', genres: ['Live Now', 'Upcoming', 'Highlights'] },
  { id: 'sports-highlights', name: 'Sports · Highlights', sportFilter: '', kindFilter: 'highlights', genres: SPORTS_HIGHLIGHTS_GENRES },
  { id: 'sports-channels', name: 'Sports · 24/7 Channels', sportFilter: '', kindFilter: 'channels', genres: SPORTS_HIGHLIGHTS_GENRES },
];
const UNIFIED_CATALOG_BY_ID = new Map(UNIFIED_SPORTS_CATALOGS.map((c) => [c.id, c]));
UNIFIED_CATALOG_BY_ID.set('sports-motorsport', UNIFIED_CATALOG_BY_ID.get('sports-f1'));

// Internal provider feed definitions — aggregated behind the scenes into unified catalogs
const SPORTS_CATALOGS = [
  { id: 'sports-livxow-live', sourceKey: 'lx-live', name: 'LivXow Live Events', provider: 'LivXow', kind: 'live' },
  { id: 'sports-livxow-hl', sourceKey: 'lx-hl', name: 'LivXow Highlights', provider: 'LivXow', kind: 'highlights' },
  { id: 'sports-sktech-live', sourceKey: 'sk-live', name: 'SKTech Live Events', provider: 'SKTech', kind: 'live' },
  { id: 'sports-sktech-hl', sourceKey: 'sk-hl', name: 'SKTech Highlights', provider: 'SKTech', kind: 'highlights' },
  { id: 'sports-playztv-live', sourceKey: 'pz-live', name: 'PlayZTV Live Events', provider: 'PlayZTV', kind: 'live' },
  { id: 'sports-playztv-hl', sourceKey: 'pz-hl', name: 'PlayZTV Highlights', provider: 'PlayZTV', kind: 'highlights' },
  { id: 'sports-playztv-sp', sourceKey: 'pz-sp', name: 'PlayZTV Sports Channels', provider: 'PlayZTV', kind: 'live' },
  { id: 'sports-playfy-live', sourceKey: 'pf-live', name: 'PlayFy Live Events', provider: 'PlayFy', kind: 'live' },
  { id: 'sports-playfy-hl', sourceKey: 'pf-hl', name: 'PlayFy Highlights', provider: 'PlayFy', kind: 'highlights' },
  { id: 'sports-playfy-sp', sourceKey: 'pf-sp', name: 'PlayFy Sports Channels', provider: 'PlayFy', kind: 'live' },
  { id: 'sports-sportzx-live', sourceKey: 'sx-live', name: 'SportzX Live Events', provider: 'SportzX', kind: 'live' },
  { id: 'sports-sportzx-hl', sourceKey: 'sx-hl', name: 'SportzX Highlights', provider: 'SportzX', kind: 'highlights' },
  { id: 'sports-m3u-live', sourceKey: 'm3u-live', name: 'Live Sports Channels', provider: 'Live Sports', kind: 'live' },
];

const SPORTS_M3U_FEEDS = [
  { tag: 'fancode', provider: 'Fancode', url: 'https://raw.githubusercontent.com/doctor-8trange/zyphx8/refs/heads/main/data/fancode.m3u' },
  { tag: 'fancode-drm', provider: 'Fancode', url: 'https://raw.githubusercontent.com/drmlive/fancode-live-events/refs/heads/main/fancode.m3u' },
  { tag: 'sonyliv-drm', provider: 'SonyLiv', url: 'https://raw.githubusercontent.com/drmlive/sliv-live-events/refs/heads/main/sonyliv.m3u' },
  { tag: 'sonyliv2', provider: 'SonyLiv', url: 'https://raw.githubusercontent.com/sportlive18/Sonyliv-Playlist-Autoupdate/refs/heads/main/sonyliv2.m3u' },
  { tag: 'zyphora-sony', provider: 'SonyLiv', url: 'https://raw.githubusercontent.com/doctor-8trange/zyphora/refs/heads/main/data/sony.m3u' },
  { tag: 'free-sports', provider: 'Free Sports', url: 'https://playlists-by-playztv.pages.dev/Free-Sports.m3u' },
  { tag: 'fawasp', provider: 'Fawasp', url: 'https://fawasp.pages.dev/playlist.txt' },
  { tag: 'willow', provider: 'Willow', url: 'https://raw.githubusercontent.com/srhady/willow-event/refs/heads/main/live_sports.m3u' },
  { tag: 'prime-sports', provider: 'Prime Sports', url: 'https://raw.githubusercontent.com/srhady/willow-event/refs/heads/main/primevideo_sports.m3u' },
  { tag: 'bdxtv-sports', provider: 'BDxTV Sports', url: 'https://raw.githubusercontent.com/abusaeeidx/BDxTV/refs/heads/main/playlist_s.m3u' },
  { tag: 'tapmad-ev', provider: 'Tapmad', url: 'https://gist.githubusercontent.com/albatr0ssss/3cff7a26be49b1d352c15f615067e7cd/raw/tapmad_bd.m3u' },
  { tag: 'alm-world', provider: 'World Sports', url: 'https://raw.githubusercontent.com/ALMehdaly/playlist/refs/heads/TV/WORLD' },
];
const M3U_SPORTS_STREAMS = new Map();

const CATALOG_BY_ID = new Map(SPORTS_CATALOGS.map((c) => [c.id, c]));
const CATALOG_BY_SOURCE = new Map(SPORTS_CATALOGS.map((c) => [c.sourceKey, c]));

const FIREBASE_CONFIGS = {
  livxow: {
    projectId: '459539398637',
    appId: '1:459539398637:android:96270124df48971af131e4',
    apiKey: 'AIzaSyBIfjXqlm2QLLctnTUQUNK9j9Kf2ybS7yw',
    urlKeys: ['api_url', 'web_url'],
    defaults: ['https://hsueuekaiwhhe.shop/', 'https://sohaidoegeve2.shop/', 'https://welalagaa.site/'],
    ua: 'okhttp/4.9.2',
  },
  playfy: {
    projectId: '239487160038',
    appId: '1:239487160038:android:308875071ce6f0fd48f527',
    apiKey: 'AIzaSyDdHIwVAD3XgP5bEwZOcR1QIz7gO5q5EoM',
    urlKeys: ['baseUrl', 'api_url'],
    defaults: ['https://easypdfmaker.online/', 'https://reliablewebcenter.online/'],
    ua: 'PLAYFy/1.7 (Android)',
    loraDefault: 'zH7hY9@lO=8uXk#f%mI/VvJd2G10Z5eU+L6Pi&aEbwA4scBCStQ3KyWqRjDgnoMRP',
  },
  playztv: {
    projectId: '516859456626',
    appId: '1:516859456626:android:12a75869902c4f8a6826eb',
    apiKey: 'AIzaSyDKRqLlbaZBIpHzLBiQTUrJqr3gN-nDWWc',
    urlKeys: ['api_url'],
    defaults: ['https://pabbdyzone.shop/', 'https://playztv2828.store/', 'https://tourniquest.site/', 'https://adsflw.xyz/'],
    ua: 'Dalvik/2.1.0 (Linux; U; Android 10; SM-A505F)',
  },
  sktech: {
    projectId: '330162934410',
    appId: '1:330162934410:android:0d81c4732e3d206d6cd373',
    apiKey: 'AIzaSyClGjK1EBL-ZLbCoep1z5QSmwMyHshimSk',
    urlKeys: ['api_url', 'web_url'],
    defaults: ['https://knskap.pages.dev/', 'https://sktech.live/'],
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  },
  sportzx: {
    projectId: '234785582029',
    appId: '1:234785582029:android:f5f9299eaa7a0d73c93284',
    apiKey: 'AIzaSyCTIFo_vw_-XrjzDeE1yG4KuAqGLchzZ0M',
    urlKeys: ['api_url', 'api_url_tv'],
    defaults: ['https://us.bandspx.com/', 'https://android.onlystream.stream/'],
    ua: 'Dalvik/2.1.0 (Linux; Android 13)',
  },
};

const REMOTE_CACHE = {
  updatedAt: 0,
  urls: {},
  lora: FIREBASE_CONFIGS.playfy.loraDefault,
};

let SPORTS_STATE = {
  all: [],
  bySource: new Map(SPORTS_CATALOGS.map((c) => [c.sourceKey, []])),
  byId: new Map(),
  updatedAt: 0,
  lastMs: 0,
  lastErr: '',
  source: 'none',
  counts: {},
};
let SPORTS_REFRESH_IN_FLIGHT = null;
let SPORTS_RETRY_TIMER = null;
const DEAD_SPORTS_IDS = new Map();
const DEAD_SPORTS_TTL_MS = 10 * 60 * 1000;

function isDeadSportsId(id) {
  const exp = DEAD_SPORTS_IDS.get(id);
  if (!exp) return false;
  if (Date.now() > exp) {
    DEAD_SPORTS_IDS.delete(id);
    return false;
  }
  return true;
}

function markDeadSportsId(id) {
  if (!id) return;
  if (DEAD_SPORTS_IDS.size > 1500) DEAD_SPORTS_IDS.clear();
  DEAD_SPORTS_IDS.set(id, Date.now() + DEAD_SPORTS_TTL_MS);
}

// ─────────────────────────────────────────────────────────────────────────────
// Crypto Implementations (all 5 native providers)
// ─────────────────────────────────────────────────────────────────────────────

function b64Pad(s) {
  const r = s.length % 4;
  return r ? s + '='.repeat(4 - r) : s;
}

function unpadPkcs7(b) {
  if (!b.length) return b;
  const p = b[b.length - 1];
  if (p >= 1 && p <= 16 && b.length >= p) {
    for (let i = b.length - p; i < b.length; i++) {
      if (b[i] !== p) return b;
    }
    return b.subarray(0, b.length - p);
  }
  return b;
}

function aesCbcDecrypt(ct, keyBuf, ivBuf, autoPad = true) {
  const d = crypto.createDecipheriv('aes-128-cbc', keyBuf, ivBuf);
  if (!autoPad) d.setAutoPadding(false);
  const out = Buffer.concat([d.update(ct), d.final()]);
  return autoPad ? out : unpadPkcs7(out);
}

function swapAdjacentBytes(buf) {
  const out = Buffer.from(buf);
  for (let i = 0; i + 1 < out.length; i += 2) {
    const t = out[i];
    out[i] = out[i + 1];
    out[i + 1] = t;
  }
  return out;
}

function swapAdjacentChars(str) {
  const arr = str.split('');
  for (let i = 0; i + 1 < arr.length; i += 2) {
    const t = arr[i];
    arr[i] = arr[i + 1];
    arr[i + 1] = t;
  }
  return arr.join('');
}

const LIVXOW_STD = 'aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ';
const LIVXOW_SHF = 'fFgGjJkKaApPbBmMoOzZeEnNcCdDrRqQtTvVuUxXhHiIwWyYlLsS';
const LIVXOW_MAP = Object.fromEntries(LIVXOW_SHF.split('').map((c, i) => [c, LIVXOW_STD[i]]));

function decryptLivXow(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{') || s.startsWith('[') || s.startsWith('#EXT')) return s;
  let sub = '';
  for (let i = 0; i < s.length; i++) sub += LIVXOW_MAP[s[i]] || s[i];
  try {
    const ct = Buffer.from(b64Pad(sub), 'base64');
    const out = aesCbcDecrypt(ct, Buffer.from('M8mkKlNL75K4nl15'), Buffer.from('kN7m5Kl1pN5nk4xK')).toString('utf8');
    if (/^\s*[\[{]/.test(out) || out.includes('#EXT')) return out;
  } catch (_) {}
  return null;
}

function decryptPlayFy(raw, lora = REMOTE_CACHE.lora || FIREBASE_CONFIGS.playfy.loraDefault) {
  let enc = String(raw || '').trim();
  if (!enc) return null;
  try {
    const j = JSON.parse(enc);
    if (j && typeof j.data === 'string') enc = j.data;
    else if (typeof j === 'object') return JSON.stringify(j);
  } catch (_) {}
  if (enc.startsWith('{') || enc.startsWith('[')) return enc;

  let ct;
  try {
    ct = Buffer.from(b64Pad(enc), 'base64');
  } catch (_) {
    return null;
  }

  const sig = 'Mc1pOdG+rjLRsO8tlGCxcBFqGIU';
  const sigBytes = Buffer.from(sig, 'latin1');
  const fnv1a = (bytes, seed) => {
    let h = seed >>> 0;
    for (const b of bytes) h = Math.imul((h ^ (b & 0xff)) >>> 0, 0x1000193) >>> 0;
    return h >>> 0;
  };

  let hKey = fnv1a(sigBytes, 0x811c9dc5);
  const key = Buffer.alloc(16);
  let off = 0;
  for (let i = 0; i < 16; i++) {
    hKey = (((sig.charCodeAt(i % sig.length) | 0) + off) ^ Math.imul(hKey | 0, 31)) >>> 0;
    key[i] = lora.charCodeAt(hKey % lora.length) & 0xff;
    off = (off + 13) >>> 0;
  }

  let hIv = fnv1a(sigBytes, 0x811c832a);
  const iv = Buffer.alloc(16);
  let idx = 0;
  let off2 = 0;
  for (let l = 0; l !== 48; l += 3) {
    hIv = (((sig.charCodeAt(l % sig.length) | 0) + off2) ^ Math.imul(hIv | 0, 29)) >>> 0;
    iv[idx++] = lora.charCodeAt(hIv % lora.length) & 0xff;
    off2 = (off2 + 7) >>> 0;
  }

  const pairs = [
    [key, iv],
    [Buffer.from('ouAzyvGQqd5yAi5G', 'latin1'), Buffer.from('QC4a1NX)XXEHq1bf', 'latin1')],
  ];
  for (const [k, v] of pairs) {
    try {
      const pt = aesCbcDecrypt(ct, k, v, false).toString('utf8').replace(/[\x00-\x1f]+$/g, '').trim();
      if (/^\s*[\[{]/.test(pt)) {
        try { JSON.parse(pt); return pt; } catch (_) {}
      }
    } catch (_) {}
  }
  return null;
}

function decryptPlayZTV(raw) {
  const s = String(raw || '').replace(/\s+/g, '');
  if (!s) return null;
  if (s.startsWith('{') || s.startsWith('[') || s.startsWith('#EXT')) return s;

  // 1. NativeLib: b64 -> reverse -> swap adjacent bytes -> ascii -> b64 -> AES-128-CBC
  try {
    const rev = Buffer.from(b64Pad(s), 'base64').reverse();
    const sw = swapAdjacentBytes(rev).toString('ascii').replace(/\s+/g, '');
    const ct = Buffer.from(b64Pad(sw), 'base64');
    const pt = aesCbcDecrypt(ct, Buffer.from('cz14RStkN01PVE5w'), Buffer.from('WTlEvckd2UR41sdk')).toString('utf8');
    if (/^\s*[\[{]/.test(pt) || pt.includes('#EXT')) return pt;
  } catch (_) {}

  // 2. Primary: sub-reverse -> b64 -> ascii -> b64 -> AES-128-CBC
  try {
    let r = '';
    for (let i = 0; i < s.length; i++) r += LIVXOW_MAP[s[i]] || s[i];
    const inner = Buffer.from(b64Pad(r), 'base64').toString('ascii');
    const ct = Buffer.from(b64Pad(inner), 'base64');
    const pt = aesCbcDecrypt(ct, Buffer.from('b/1jml5nk4x5k7pN'), Buffer.from('14nMk8mN5Kl5KL7l')).toString('utf8');
    if (/^\s*[\[{]/.test(pt) || pt.includes('#EXT')) return pt;
  } catch (_) {}

  // 3. Fallback: direct b64 -> AES-128-CBC
  try {
    const ct = Buffer.from(b64Pad(s), 'base64');
    const pt = aesCbcDecrypt(ct, Buffer.from('m5Kl5nk4xK1kN7pN'), Buffer.from('k5K4nM8mKlNL7l15')).toString('utf8');
    if (/^\s*[\[{]/.test(pt) || pt.includes('#EXT')) return pt;
  } catch (_) {}

  return null;
}

const SKTECH_LOOKUP =
  '\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f' +
  '\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f' +
  ' !"#$%&\'()*+,-./0123456789:;<=>?@EGMNKABUVCDYHLIFPOZQSRWTXJ[\\]^_`egmnkabuvcdyhlifpozqsrwtxj{|}~\u007f';

function sktechCustomToStd(x) {
  let r = '';
  for (let i = 0; i < x.length; i++) {
    const c = x.charCodeAt(i);
    r += c < SKTECH_LOOKUP.length ? SKTECH_LOOKUP[c] : x[i];
  }
  return r;
}

function decryptSKTech(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{') || s.startsWith('[') || s.startsWith('#EXT')) return s;

  const prep = (x) => {
    const src = x.startsWith('==') ? x.split('').reverse().join('') : x;
    let b = Buffer.from(b64Pad(src), 'base64');
    if (b.length > 12 && b.length % 16 === 12) b = b.subarray(12);
    return b;
  };

  for (const pre of [swapAdjacentChars(s).split('').reverse().join(''), swapAdjacentChars(s), s]) {
    try {
      const ct = prep(pre);
      for (const iv of ['V9LQR42pNKc7smaX', 'd2WT1lR4ckEvUsdk']) {
        try {
          const p = swapAdjacentBytes(aesCbcDecrypt(ct, Buffer.from('ST00ZGt3UGlPdVJP'), Buffer.from(iv)));
          const out = Buffer.from(p.toString('utf8'), 'base64').toString('utf8');
          if (/^\s*[\[{]/.test(out) || out.includes('#EXT')) return out;
        } catch (_) {}
      }
    } catch (_) {}

    try {
      const ct = Buffer.from(b64Pad(sktechCustomToStd(pre)), 'base64');
      const out = aesCbcDecrypt(ct, Buffer.from('l2l5kB7xC5qP1rK1'), Buffer.from('p1K5nP7uB8hH1l19')).toString('utf8');
      if (/^\s*[\[{]/.test(out) || out.includes('#EXT')) return out;
    } catch (_) {}
  }

  try {
    const rev = swapAdjacentBytes(Buffer.from(b64Pad(s), 'base64')).reverse();
    const out = aesCbcDecrypt(
      Buffer.from(rev.toString('ascii'), 'base64'),
      Buffer.from('ST00ZGt3UGlPdVJP'),
      Buffer.from('d2WT1lR4ckEvUsdk')
    ).toString('utf8');
    if (/^\s*[\[{]/.test(out) || out.includes('#EXT')) return out;
  } catch (_) {}

  for (const fn of [
    () => {
      const s1 = Buffer.from(b64Pad(sktechCustomToStd(s)), 'base64').toString('utf8').split('').reverse().join('');
      return aesCbcDecrypt(Buffer.from(b64Pad(s1), 'base64'), Buffer.from('l2l5kB7xC5qP1rK1'), Buffer.from('p1K5nP7uB8hH1l19')).toString('utf8');
    },
    () => aesCbcDecrypt(Buffer.from(b64Pad(s), 'base64'), Buffer.from('l2l5kB7xC5qP1rK1'), Buffer.from('p1K5nP7uB8hH1l19')).toString('utf8'),
  ]) {
    try {
      const out = fn();
      if (/^\s*[\[{]/.test(out) || out.includes('#EXT')) return out;
    } catch (_) {}
  }
  return null;
}

const SPORTZX_CTX_HASH = Buffer.from('1676ec7db4771b0d826d70369b579684b182d2c0133be041bdd55f5d6d79a98b', 'hex');
const SPORTZX_SC = [0x53585233 | 0, -0x61c88647 | 0, 0x7d3ca820 | 0, -0x3d4d51c3 | 0];
const SPORTZX_PEP = Buffer.from(
  [-0x4f, 0x65, 0x7d, -0x1d, 9, -0x2a, -0x19, -0x70, 0x60, 0x7a, 0x5c, 0x4e, -0x19, -0x2f, -0x51, 0x48,
    0x53, -0xb, 0x71, -0x7b, 0x7d, -0x37, 0x65, -0x1a, 0x5c, -0x4b, 0x67, 0x43, -0x6e, 0x3a, 0x45, 0x79].map((x) => x & 0xff)
);

function decryptSportzx(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  try {
    const j = JSON.parse(s);
    if (j && typeof j.data === 'string') s = j.data;
    else if (typeof j === 'object') return JSON.stringify(j);
  } catch (_) {}
  if (s.startsWith('{') || s.startsWith('[')) return s;

  const std = s.replace(/-/g, '+').replace(/_/g, '/');
  let blob;
  try {
    blob = Buffer.from(std + '='.repeat((4 - (std.length % 4)) % 4), 'base64');
  } catch (_) {
    return null;
  }

  // V3: SXR3/kdf sponge + ARX stream cipher
  if (blob.length >= 45 && blob[0] === 3) {
    const iv = blob.subarray(1, 17);
    const cw = [blob.readInt32LE(17), blob.readInt32LE(21), blob.readInt32LE(25)];
    const ct = blob.subarray(29, blob.length - 16);
    const rotl = (v, n) => ((v << n) | (v >>> (32 - n))) | 0;
    const qr = (st, a, b, c, d) => {
      st[a] = (st[a] + st[b]) | 0;
      st[d] = rotl(st[d] ^ st[a], 13);
      st[c] = (st[c] + st[d]) | 0;
      st[b] = rotl(st[b] ^ st[c], 17);
      st[a] = (st[a] + st[b]) | 0;
      st[d] = rotl(st[d] ^ st[a], 9);
      st[c] = (st[c] + st[d]) | 0;
      st[b] = rotl(st[b] ^ st[c], 25);
    };
    const perm = (st) => {
      for (let r = 0; r < 10; r++) {
        qr(st, 0, 4, 8, 12);
        qr(st, 1, 5, 9, 13);
        qr(st, 2, 6, 10, 14);
        qr(st, 3, 7, 11, 15);
        qr(st, 0, 5, 10, 15);
        qr(st, 1, 6, 11, 12);
        qr(st, 2, 7, 8, 13);
        qr(st, 3, 4, 9, 14);
      }
    };
    const prf = (data) => {
      const st = new Int32Array(16);
      for (let i = 0; i < 16; i++) st[i] = Math.imul(-0x61c88647, i + 1) | 0;
      const buf = Buffer.alloc(32);
      let pos = 0;
      for (let i = 0; i < data.length; i++) {
        buf[pos++] = data[i];
        if (pos === 32) {
          for (let j = 0; j < 8; j++) st[j] ^= buf.readInt32LE(j * 4);
          perm(st);
          pos = 0;
        }
      }
      buf[pos++] = 0x80;
      while (pos < 32) buf[pos++] = 0;
      for (let j = 0; j < 8; j++) st[j] ^= buf.readInt32LE(j * 4);
      perm(st);
      const out = Buffer.alloc(32);
      for (let j = 0; j < 8; j++) out.writeInt32LE(st[j], j * 4);
      return out;
    };
    const seed = prf(Buffer.concat([Buffer.from('SXR3/kdf'), SPORTZX_CTX_HASH, SPORTZX_PEP, iv]));
    const ek = prf(Buffer.concat([seed, Buffer.from([1])]));
    const ss = Array.from({ length: 8 }, (_, i) => ek.readInt32LE(i * 4));
    const pt = Buffer.alloc(ct.length);
    for (let off = 0, ctr = 0; off < ct.length; off += 64, ctr++) {
      const st = new Int32Array(16);
      st.set(SPORTZX_SC, 0);
      st.set(ss, 4);
      st[12] = ctr | 0;
      st.set(cw, 13);
      const w = new Int32Array(st);
      perm(w);
      const blk = Buffer.alloc(64);
      for (let i = 0; i < 16; i++) blk.writeInt32LE((w[i] + st[i]) | 0, i * 4);
      const take = Math.min(64, ct.length - off);
      for (let i = 0; i < take; i++) pt[off + i] = ct[off + i] ^ blk[i];
    }
    const out = pt.toString('utf8');
    if (/^\s*[\[{]/.test(out)) return out;
  }

  // V2: HMAC-SHA256 sportzx/v2/prk + AES-256-CBC
  if (blob.length >= 49 && blob[0] === 2) {
    try {
      const iv = blob.subarray(1, 17);
      const ct = blob.subarray(17, blob.length - 32);
      const prk = crypto.createHmac('sha256', Buffer.from('sportzx/v2/prk')).update(SPORTZX_CTX_HASH).digest();
      const key = crypto.createHmac('sha256', prk).update(Buffer.concat([iv, Buffer.from([1])])).digest();
      const d = crypto.createDecipheriv('aes-256-cbc', key, iv);
      const out = Buffer.concat([d.update(ct), d.final()]).toString('utf8');
      if (/^\s*[\[{]/.test(out)) return out;
    } catch (_) {}
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Firebase Remote Config & Network Fetch Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function refreshFirebaseConfig(force = false) {
  if (!force && REMOTE_CACHE.updatedAt && Date.now() - REMOTE_CACHE.updatedAt < FIREBASE_TTL_MS) {
    return REMOTE_CACHE;
  }
  await Promise.all(
    Object.entries(FIREBASE_CONFIGS).map(async ([name, cfg]) => {
      try {
        const res = await fetch(
          `https://firebaseremoteconfig.googleapis.com/v1/projects/${cfg.projectId}/namespaces/firebase:fetch?key=${cfg.apiKey}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ appId: cfg.appId, appInstanceId: `livetv-${name}-1` }),
            signal: AbortSignal.timeout(5000),
          }
        );
        if (!res.ok) return;
        const j = await res.json();
        const ent = (j && j.entries) || {};
        const discovered = [];
        for (const k of cfg.urlKeys) {
          if (ent[k] && /^https?:\/\//i.test(ent[k])) {
            discovered.push(ent[k].replace(/\/+$/, '') + '/');
          }
        }
        if (name === 'playfy' && ent.lora && ent.lora.length > 20) {
          REMOTE_CACHE.lora = ent.lora;
        }
        const merged = [...new Set([...discovered, ...cfg.defaults])];
        REMOTE_CACHE.urls[name] = merged;
      } catch (_) {
        if (!REMOTE_CACHE.urls[name]) REMOTE_CACHE.urls[name] = cfg.defaults;
      }
    })
  );
  REMOTE_CACHE.updatedAt = Date.now();
  return REMOTE_CACHE;
}

function getProviderBaseUrls(provName) {
  const list = REMOTE_CACHE.urls[provName];
  if (Array.isArray(list) && list.length) return list;
  return FIREBASE_CONFIGS[provName].defaults;
}

async function fetchDecryptedPath(provName, relPath, decryptFn, timeoutMs = 8000) {
  const bases = getProviderBaseUrls(provName);
  const ua = FIREBASE_CONFIGS[provName].ua;
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  const tryUrl = async (url, extraHdrs = {}) => {
    try {
      const res = await fetch(url, {
        headers: Object.assign({ 'User-Agent': ua, Accept: '*/*' }, extraHdrs),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      const txt = await res.text();
      return decryptFn(txt);
    } catch (_) {
      return null;
    }
  };

  const attempts = bases.map(async (base) => {
    const url = /^https?:\/\//i.test(cleanRel) ? cleanRel : (base.replace(/\/+$/, '') + '/' + cleanRel);
    const dec = await tryUrl(url);
    if (dec) return { text: dec, base };
    if (provName === 'sportzx') {
      const sep = url.includes('?') ? '&' : '?';
      const decRetry = await tryUrl(`${url}${sep}_=${Date.now()}`, { 'Cache-Control': 'no-cache' });
      if (decRetry) return { text: decRetry, base };
    }
    throw new Error('miss');
  });
  try {
    return await Promise.any(attempts);
  } catch (_) {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalization & Match Metadata Helpers
// ─────────────────────────────────────────────────────────────────────────────

function normalizeSportGenre(rawCat, title) {
  const s = (String(rawCat || '') + ' ' + String(title || '')).toLowerCase();
  if (/\bstrongman\b/.test(s)) return 'Other';
  if (/\b(cricket|ipl|bbl|wbbl|psl|cpl|bpl|ilt20|sa20|t20|odi|test match|big bash|super smash|ranji|vijay hazare|ashes|willow|cric|cricbuzz)\b/.test(s)) return 'Cricket';
  if (/\b(football|soccer|premier league|epl|champions league|ucl|europa|la liga|laliga|bundesliga|serie a|ligue 1|mls|fifa|uefa|world cup|fa cup|carabao|efl|afcon|isl|indian super league|k league|j league|liga profesional|primera a|division profesional|liga de primera|liga mx|eredivisie|primeira liga|scottish premiership|jupiler|super lig|saudi pro league|copa libertadores|copa sudamericana|concacaf|friendly match|stade rennais|heart of midlothian|union saint[- ]gilloise|standard li[eè]ge|club brugge|anderlecht|olympiacos|panathinaikos|fenerbahce|galatasaray|besiktas|sporting cp|benfica|porto|celtic|rangers|ajax|feyenoord|psv|deportivo|dfb|goal tv|sockers|nwsl|wsl)\b/.test(s)) return 'Football';
  if (/\b(wwe|wrestling|smackdown|nxt|raw|aew|tna|wrestlemania|royal rumble|summerslam|lucha|njpw|roh|mlw|gcw)\b/.test(s)) return 'Wrestling';
  if (/\b(ufc|mma|bellator|pfl|boxing|one championship|one friday|one fighting|one fc|oktagon|glory kickboxing|kickboxing|bkfc|zuffa|cage|fight network|united fight|fite 24|lights out|ksw|lfa|muay thai|karate combat)\b/.test(s)) return 'MMA / Boxing';
  if (/\b(formula 1|f1|motogp|moto2|moto3|nascar|indycar|motorsport|supercars|motorvision|racer international|mtrspt|speedvision|powersports|nhra|floracing|nitro circus|rally|wrc|grand prix|superbike|wsbk|dtm|imsa|wec|le mans|formula e)\b/.test(s)) return 'Motorsport';
  if (/\b(nba|wnba|basketball|euroleague|ncaa basketball|fiba|hoop tv|g league|nbl|acb|harlem globetrotters)\b/.test(s)) return 'Basketball';
  if (/\b(tennis|atp|wta|wimbledon|us open|french open|australian open|roland garros|davis cup|padel|laver cup)\b/.test(s)) return 'Tennis';
  if (/\b(nhl|hockey|ushl|ahl|khl|iihf|stanley cup)\b/.test(s)) return 'Hockey';
  if (/\b(rugby|nations championship|six nations|super rugby|svns|premiership rugby|urc)\b/.test(s)) return 'Rugby';
  if (/\b(golf|pga|lpga|dp world tour|liv golf|ryder cup)\b/.test(s)) return 'Golf';
  if (/\b(mlb|baseball|kbo|homerun|perfect game)\b/.test(s)) return 'Baseball';
  return 'Other';
}

function parseStartTimeMs(rawTime) {
  const s = String(rawTime || '').trim();
  if (!s) return 0;
  // Format like "2026/11/28 04:40:00 +0000" or ISO
  const norm = s.replace(/^(\d{4})\/(\d{2})\/(\d{2})/, '$1-$2-$3');
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
}

function formatUtcDisplay(ms) {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'UTC',
    }) + ' UTC';
  } catch (_) {
    return '';
  }
}

function computeStatus(kind, startMs, endMs, explicitLive) {
  if (kind === 'highlights') return { statusLabel: 'Highlights', statusEmoji: '✅', isLive: false, isEnded: true };
  const now = Date.now();
  if (explicitLive === true) return { statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true, isEnded: false };
  if (endMs && endMs > 86400000 && now > endMs) {
    return { statusLabel: 'Highlights', statusEmoji: '✅', isLive: false, isEnded: true };
  }
  if (startMs && now + 15 * 60 * 1000 < startMs) {
    return { statusLabel: 'Upcoming', statusEmoji: '🔜', isLive: false, isEnded: false };
  }
  return { statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true, isEnded: false };
}

function buildMatchCardQuery(info) {
  const params = new URLSearchParams();
  if (info.eventName || info.title) params.set('title', info.eventName || info.title);
  if (info.teamA) params.set('teamA', info.teamA);
  if (info.teamB && info.teamB !== info.teamA) params.set('teamB', info.teamB);
  if (info.teamAImg) params.set('teamAImg', info.teamAImg);
  if (info.teamBImg && info.teamBImg !== info.teamAImg) params.set('teamBImg', info.teamBImg);
  if (info.eventLogo) params.set('eventLogo', info.eventLogo);
  if (info.timeDisplay) params.set('time', info.timeDisplay);
  if (info.sport) params.set('sport', info.sport);
  params.set('isLive', info.isLive ? 'true' : 'false');
  params.set('isEnded', info.isEnded ? 'true' : 'false');
  return params.toString();
}

function encodeSportsId(sourceKey, ref) {
  return `spt:${sourceKey}:${Buffer.from(String(ref), 'utf8').toString('base64url')}`;
}

function decodeSportsId(rawId) {
  const s = decodeURIComponent(String(rawId || '').trim());
  const m = s.match(/^spt:([a-z0-9-]+):(.+)$/);
  if (!m) return null;
  const sourceKey = m[1];
  const rest = m[2];
  if (!CATALOG_BY_SOURCE.has(sourceKey)) return null;
  let ref = rest;
  try {
    const decoded = Buffer.from(rest, 'base64url').toString('utf8');
    if (decoded && /^[\x20-\x7E]+$/.test(decoded)) ref = decoded;
  } catch (_) {}
  return { id: s, sourceKey, ref };
}

function normalizeEventFromTypeA(row, sourceKey, isHl) {
  // Type A: LivXow / PlayZTV / SKTech JSON wrapper [{"event":"{...}"}] or [{"highlight":"{...}"}]
  const cat = CATALOG_BY_SOURCE.get(sourceKey);
  const rawStr = row && (row.event || row.highlight);
  let ev = row;
  if (typeof rawStr === 'string') {
    try { ev = JSON.parse(rawStr); } catch (_) { return null; }
  }
  if (!ev || ev.visible === false || !ev.links) return null;

  const teamA = String(ev.teamAName || ev.eventName || 'Match').trim();
  const teamB = String(ev.teamBName || '').trim();
  const title = teamA && teamB && teamA !== teamB ? `${teamA} vs ${teamB}` : (teamA || ev.eventName || 'Sports Event');
  const startMs = parseStartTimeMs(ev.startTime);
  const endMs = parseStartTimeMs(ev.endTime);
  const st = computeStatus(isHl ? 'highlights' : 'live', startMs, endMs);
  const timeDisplay = formatUtcDisplay(startMs);
  const sport = normalizeSportGenre(ev.category || ev.eventType, title + ' ' + (ev.eventName || ''));
  const poster = String(ev.eventLogo || ev.teamAFlag || '').trim();
  const cardQuery = (ev.teamAFlag || ev.teamBFlag || ev.eventLogo)
      ? buildMatchCardQuery({
        eventName: ev.eventName || title,
        teamA,
        teamB,
        teamAImg: ev.teamAFlag || ev.eventLogo || '',
        teamBImg: ev.teamBFlag || '',
        eventLogo: ev.eventLogo || ev.teamAFlag || '',
        timeDisplay,
        sport,
        isLive: st.isLive,
        isEnded: st.isEnded,
      })
    : '';

  return {
    id: encodeSportsId(sourceKey, ev.links),
    sourceKey,
    providerKey: sourceKey.split('-')[0],
    providerName: cat.provider,
    catalogName: cat.name,
    kind: cat.kind,
    ref: ev.links,
    title,
    eventName: String(ev.eventName || '').trim(),
    sport,
    statusLabel: st.statusLabel,
    statusEmoji: st.statusEmoji,
    isLive: st.isLive,
    isEnded: st.isEnded,
    startMs,
    timeDisplay,
    poster,
    cardQuery,
    fallbackLogo: ev.eventLogo || ev.teamAFlag || '',
    priority: Number(ev.priority || 0) || 0,
    isSports: true,
  };
}

function normalizeEventFromPlayFy(ev, sourceKey, isHl) {
  const cat = CATALOG_BY_SOURCE.get(sourceKey);
  if (!ev || !ev.id) return null;
  if (ev.publish === '0' || ev.publish === 0) return null;

  const info = ev.eventInfo || {};
  const teamA = String(info.teamA || ev.teamA || '').trim();
  const teamB = String(info.teamB || ev.teamB || '').trim();
  const title =
    teamA && teamB && teamA !== teamB
      ? `${teamA} vs ${teamB}`
      : String(ev.title || info.eventName || 'Sports Event').trim();
  const startMs = parseStartTimeMs(info.startTime || ev.startTime);
  const endMs = parseStartTimeMs(info.endTime || ev.endTime);
  const st = computeStatus(isHl ? 'highlights' : 'live', startMs, endMs);
  const timeDisplay = formatUtcDisplay(startMs);
  const sport = normalizeSportGenre(info.eventCat || info.eventType || ev.cat, title + ' ' + (info.eventName || ''));
  const hasTeams = !!(info.teamAFlag || info.eventLogo || ev.image);
  const poster = String(ev.image || info.eventLogo || info.teamAFlag || '').trim() || (hasTeams ? '' : '');
  const cardQuery = (info.teamAFlag || info.teamBFlag || info.eventLogo || ev.image)
    ? buildMatchCardQuery({
        eventName: info.eventName || title,
        teamA: teamA || title,
        teamB,
        teamAImg: info.teamAFlag || info.eventLogo || ev.image || '',
        teamBImg: info.teamBFlag || '',
        eventLogo: info.eventLogo || ev.image || info.teamAFlag || '',
        timeDisplay,
        sport,
        isLive: st.isLive,
        isEnded: st.isEnded,
      })
    : '';

  return {
    id: `spt:${sourceKey}:${String(ev.id)}`,
    sourceKey,
    providerKey: 'pf',
    providerName: cat.provider,
    catalogName: cat.name,
    kind: cat.kind,
    ref: String(ev.id),
    title,
    eventName: String(info.eventName || ev.title || '').trim(),
    sport,
    statusLabel: st.statusLabel,
    statusEmoji: st.statusEmoji,
    isLive: st.isLive,
    isEnded: st.isEnded,
    startMs,
    timeDisplay,
    poster,
    cardQuery,
    fallbackLogo: info.eventLogo || info.teamAFlag || ev.image || '',
    priority: Number(ev.position || 0) || 0,
    isSports: true,
    isChannel: sourceKey === 'pf-sp',
  };
}

function normalizeEventFromSportzx(ev, sourceKey, isHl) {
  const cat = CATALOG_BY_SOURCE.get(sourceKey);
  if (!ev || !ev.id) return null;
  const info = ev.eventInfo || {};
  const teamA = String(info.teamA || '').trim();
  const teamB = String(info.teamB || '').trim();
  const title =
    teamA && teamB && teamA !== teamB
      ? `${teamA} vs ${teamB}`
      : String(ev.title || info.eventName || 'Sports Event').trim();
  const startMs = parseStartTimeMs(info.startTime);
  const endMs = parseStartTimeMs(info.endTime);
  const st = computeStatus(isHl ? 'highlights' : 'live', startMs, endMs);
  const timeDisplay = formatUtcDisplay(startMs);
  const sport = normalizeSportGenre(info.eventCat || info.eventType || ev.cat, title + ' ' + (info.eventName || ''));
  const poster = String(ev.image || info.eventLogo || info.teamAFlag || '').trim();
  const cardQuery = (info.teamAFlag || info.teamBFlag || info.eventLogo || ev.image)
    ? buildMatchCardQuery({
        eventName: info.eventName || title,
        teamA: teamA || title,
        teamB,
        teamAImg: info.teamAFlag || info.eventLogo || ev.image || '',
        teamBImg: info.teamBFlag || '',
        eventLogo: info.eventLogo || ev.image || info.teamAFlag || '',
        timeDisplay,
        sport,
        isLive: st.isLive,
        isEnded: st.isEnded,
      })
    : '';

  return {
    id: `spt:${sourceKey}:${String(ev.id)}`,
    sourceKey,
    providerKey: 'sx',
    providerName: cat.provider,
    catalogName: cat.name,
    kind: cat.kind,
    ref: String(ev.id),
    title,
    eventName: String(info.eventName || ev.title || '').trim(),
    sport,
    statusLabel: st.statusLabel,
    statusEmoji: st.statusEmoji,
    isLive: st.isLive,
    isEnded: st.isEnded,
    startMs,
    timeDisplay,
    poster,
    cardQuery,
    fallbackLogo: info.eventLogo || info.teamAFlag || ev.image || '',
    priority: 0,
    isSports: true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Refresh All 8 Sports Catalogs
// ─────────────────────────────────────────────────────────────────────────────

function sortSportsEvents(list) {
  const rank = (ev) => (ev.isLive ? 0 : ev.kind === 'live' && !ev.isEnded ? 1 : 2);
  list.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (a.startMs && b.startMs && a.startMs !== b.startMs) return a.startMs - b.startMs;
    return 0;
  });
  return list;
}

function parseSportsM3uText(raw, feedMeta) {
  const lines = String(raw || '').split(/\r?\n/);
  const items = [];
  let pendingInf = '';
  let pendingProps = { key: '', licUrl: '', headers: {} };

  const consumeExtLine = (ln) => {
    if (ln.startsWith('#KODIPROP:')) {
      const kv = ln.slice(10).trim();
      const eq = kv.indexOf('=');
      if (eq > 0) {
        const k = kv.slice(0, eq).trim().toLowerCase();
        const v = kv.slice(eq + 1).trim();
        if (k === 'inputstream.adaptive.license_key' && v) {
          if (/^https?:\/\//i.test(v)) pendingProps.licUrl = v;
          else if (/^[0-9a-fA-F]{32}:[0-9a-fA-F]{32}$/.test(v)) pendingProps.key = v.toLowerCase();
          else {
            try {
              const j = JSON.parse(v);
              if (j && Array.isArray(j.keys) && j.keys[0]) {
                const kid = Buffer.from(String(j.keys[0].kid || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('hex');
                const key = Buffer.from(String(j.keys[0].k || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('hex');
                if (key.length === 32) pendingProps.key = (kid.length === 32 ? `${kid}:` : '') + key;
              }
            } catch (_) {}
          }
        } else if (k === 'inputstream.adaptive.stream_headers' && v) {
          for (const part of v.split('&')) {
            const pe = part.indexOf('=');
            if (pe > 0) {
              const hk = decodeURIComponent(part.slice(0, pe).trim());
              const hv = decodeURIComponent(part.slice(pe + 1).trim());
              if (hk && hv) pendingProps.headers[hk] = hv;
            }
          }
        }
      }
    } else if (ln.startsWith('#EXTVLCOPT:')) {
      const kv = ln.slice(11).trim();
      const eq = kv.indexOf('=');
      if (eq > 0) {
        const k = kv.slice(0, eq).trim().toLowerCase();
        const v = kv.slice(eq + 1).trim();
        if (k === 'http-user-agent' && v) pendingProps.headers['User-Agent'] = v.replace(/^#EXTVLCOPT:http-user-agent=/i, '').trim();
        else if (k === 'http-referrer' && v) pendingProps.headers.Referer = v;
        else if (k === 'http-origin' && v) pendingProps.headers.Origin = v;
        else if (k === 'http-cookie' && v) pendingProps.headers.Cookie = v;
      }
    } else if (ln.startsWith('#EXTHTTP:')) {
      try {
        const j = JSON.parse(ln.slice(9).trim());
        if (j && typeof j === 'object') {
          for (const [hk, hv] of Object.entries(j)) {
            if (hk && hv != null) pendingProps.headers[hk] = String(hv);
          }
        }
      } catch (_) {}
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln) continue;
    if (ln.startsWith('#EXTINF:')) {
      pendingInf = ln;
      continue;
    }
    if (ln.startsWith('#')) {
      consumeExtLine(ln);
      continue;
    }
    if (/^https?:\/\//i.test(ln) && pendingInf) {
      const pipeSplit = parsePipeLink(ln);
      const cleanUrl = pipeSplit.url;
      const lowUrl = cleanUrl.toLowerCase().split('?')[0];
      const comma = pendingInf.lastIndexOf(',');
      const rawName = (comma >= 0 ? pendingInf.slice(comma + 1) : '').trim() || feedMeta.provider;
      const logoM = pendingInf.match(/tvg-logo="([^"]*)"/i);
      const grpM = pendingInf.match(/group-title="([^"]*)"/i);
      const tvgNameM = pendingInf.match(/tvg-name="([^"]*)"/i);
      const rawNameClean = rawName.replace(/^(?:[A-Z]{2,5}\s*[|:\-]\s*)/i, '').trim();
      const isPromo = /\.mp4$/i.test(lowUrl) && (/\/promo\/|intro[-_]/i.test(lowUrl) || /\b(?:promo|intro)\b/i.test(rawNameClean));
      const isNonSportsJunk = (feedMeta && feedMeta.tag === 'free-sports' &&
        /^(?:joel osteen|popular science|american stories|documentary\+|the boat show|commune|omstars|skull bound|hunt fish|wired2fish|rvtv|horse & country|horse tv|drone tv|absinthe tv|more u|pursuit up|outdoor america|sports fishing|cowboy channel|greatest sports legends|outdoor channel|bassmaster|fishing tv|wildlife)/i.test(rawNameClean)) ||
        (feedMeta && feedMeta.tag === 'alm-world' &&
          !/\b(sport|fubo|sky live|dazn|tnt|bein|ufc|ht spor|premier|euro\s*sport|nova|varzesh|caze|nfl|tsn|nba|boxing|fsbl)\b/i.test(rawNameClean));
      if (!isPromo && !isNonSportsJunk && !isTokenExpired(cleanUrl)) {
        const mergedHeaders = Object.assign({}, pendingProps.headers, pipeSplit.headers);
        items.push({
          name: rawName,
          tvgName: tvgNameM ? tvgNameM[1].trim() : '',
          logo: logoM ? logoM[1] : '',
          group: grpM ? grpM[1] : feedMeta.provider,
          url: cleanUrl,
          api: pendingProps.key || pendingProps.licUrl || '',
          headers: mergedHeaders,
          provider: feedMeta.provider,
          tag: feedMeta.tag,
          kind: feedMeta.kind || 'live',
        });
      }
      pendingInf = '';
      pendingProps = { key: '', licUrl: '', headers: {} };
    }
  }
  return items;
}

async function fetchM3uSportsEvents() {
  const batches = await Promise.all(
    SPORTS_M3U_FEEDS.map(async (feed) => {
      try {
        const r = await fetch(feed.url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(7500),
        });
        if (!r.ok) return [];
        const txt = await r.text();
        return parseSportsM3uText(txt, feed);
      } catch (_) {
        return [];
      }
    })
  );

  const grouped = new Map();
  for (const list of batches) {
    for (const it of list) {
      let cleanTitle = it.name
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/^(?:ENG|HIN|BEN|TAM|TEL|MAL|KAN|MAR|PUN|URD|ARA|SPA|POR|FRE|GER|ITA|WORLD|INT|LIVE)\s*[|:\-]\s*/i, '')
        .replace(/\((?:2160p|1080p|720p|480p|360p|4K|FHD|HD|SD|WorldFeed|Hindi|English|Tamil|Telugu)\)/gi, ' ')
        .replace(/\s+\bVs\b\s+/g, ' vs ')
        .replace(/\s{2,}/g, ' ')
        .trim() || it.name;
      if (!/\bvs\b/i.test(cleanTitle) && it.tvgName && (/\btour\s+of\b/i.test(it.tvgName) || /\bvs\b/i.test(it.tvgName))) {
        cleanTitle = it.tvgName.replace(/\s+\bVs\b\s+/g, ' vs ').replace(/\s{2,}/g, ' ').trim();
      }
      if (/^(?:day\s*\d+|match\s*\d+|sprint\s*race|test\s*\d*|promo|channel\s*\d+)$/i.test(cleanTitle)) continue;
      const isHl = it.kind === 'highlights' || /^highlights?$/i.test(String(it.group || '').trim());
      const normKey = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const ref = `${it.tag}:${isHl ? 'hl:' : ''}${crypto.createHash('md5').update(normKey || it.url).digest('hex').slice(0, 12)}`;
      let g = grouped.get(ref);
      if (!g) {
        g = {
          ref,
          title: cleanTitle,
          group: it.tvgName || it.group,
          provider: it.provider,
          logo: it.logo,
          isHl,
          streams: [],
        };
        grouped.set(ref, g);
      }
      if (!g.logo && it.logo) g.logo = it.logo;
      g.streams.push({
        name: `${it.provider} • ${it.name}`,
        link: it.url,
        api: it.api || '',
        headers: it.headers || {},
      });
    }
  }

  const events = [];
  for (const g of grouped.values()) {
    const sport = normalizeSportGenre(g.group, `${g.title} ${g.group}`);
    const refB64 = Buffer.from(g.ref, 'utf8').toString('base64url');
    M3U_SPORTS_STREAMS.set(g.ref, g.streams);
    M3U_SPORTS_STREAMS.set(refB64, g.streams);
    events.push({
      id: `spt:m3u-live:${refB64}`,
      sourceKey: 'm3u-live',
      providerKey: 'm3u',
      providerName: g.provider,
      catalogName: g.isHl ? 'Sports Highlights' : 'Live Sports Channels',
      kind: g.isHl ? 'highlights' : 'live',
      ref: g.ref,
      title: g.title,
      eventName: g.group,
      sport,
      statusLabel: g.isHl ? 'Highlights' : 'Live Now',
      statusEmoji: g.isHl ? '✅' : '🔴',
      isLive: !g.isHl,
      isEnded: !!g.isHl,
      startMs: 0,
      timeDisplay: '',
      poster: g.logo || '',
      fallbackLogo: g.logo || '',
      priority: 0,
      isSports: true,
      _streams: g.streams,
    });
  }
  return events;
}

async function fetchPlayZtvSportsChannels() {
  const res = await fetchDecryptedPath('playztv', 'sports.txt', decryptPlayZTV, 8000);
  if (!res) return [];
  const catList = JSON.parse(res.text);
  if (!Array.isArray(catList)) return [];
  const encCats = [];
  for (const row of catList) {
    let catObj = row && row.cat;
    if (typeof catObj === 'string') {
      try { catObj = JSON.parse(catObj); } catch (_) { catObj = null; }
    }
    if (!catObj || catObj.visible === false) continue;
    const api = String(catObj.api || '').replace(/\\\//g, '/').trim();
    if (!api || /^https?:\/\//i.test(api)) continue;
    encCats.push({
      name: String(catObj.name || 'Sports').trim(),
      logo: String(catObj.logo || '').replace(/\\\//g, '/').trim(),
      api,
    });
  }
  const catPacks = await Promise.all(
    encCats.map(async (catMeta) => {
      try {
        const cr = await fetchDecryptedPath('playztv', catMeta.api, decryptPlayZTV, 6500);
        if (!cr || !cr.text) return [];
        const arr = JSON.parse(cr.text);
        return (Array.isArray(arr) ? arr : []).map((row) => ({ row, catMeta }));
      } catch (_) {
        return [];
      }
    })
  );
  const out = [];
  const seenRef = new Set();
  for (const pack of catPacks) {
    for (const { row, catMeta } of pack) {
      let ch = row && row.channel;
      if (typeof ch === 'string') {
        try { ch = JSON.parse(ch); } catch (_) { ch = null; }
      }
      if (!ch || ch.visible === false || !ch.links || ch.is_playlist) continue;
      const linksRef = String(ch.links || '').replace(/\\\//g, '/').trim();
      if (!linksRef || seenRef.has(linksRef)) continue;
      seenRef.add(linksRef);
      const rawTitle = String(ch.name || '').trim();
      if (!rawTitle) continue;
      const cleanTitle = rawTitle
        .replace(/^(?:ENG|HIN|BEN|TAM|TEL|MAL|KAN|MAR|PUN|URD|ARA|SPA|POR|FRE|GER|ITA|WORLD|INT|LIVE)\s*[|:\-]\s*/i, '')
        .replace(/\s*-\s*(?:AQ|HD|FHD|SD)\b/gi, '')
        .replace(/\s*\[[^\]]*\]\s*$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim() || rawTitle;
      const sport = normalizeSportGenre(catMeta.name, `${cleanTitle} ${catMeta.name}`);
      const logo = String(ch.logo || catMeta.logo || '').replace(/\\\//g, '/').trim();
      out.push({
        id: encodeSportsId('pz-sp', linksRef),
        sourceKey: 'pz-sp',
        providerKey: 'pz',
        providerName: 'PlayZTV',
        catalogName: 'PlayZTV Sports Channels',
        kind: 'live',
        ref: linksRef,
        title: cleanTitle,
        eventName: catMeta.name,
        sport,
        statusLabel: 'Live Now',
        statusEmoji: '🔴',
        isLive: true,
        isEnded: false,
        startMs: 0,
        timeDisplay: '',
        poster: logo,
        fallbackLogo: logo,
        priority: 0,
        isSports: true,
        isChannel: true,
      });
    }
  }
  return out;
}

async function fetchOneSource(sourceKey) {
  try {
    if (sourceKey === 'm3u-live') {
      return await fetchM3uSportsEvents();
    }
    if (sourceKey === 'lx-live' || sourceKey === 'lx-hl') {
      const isHl = sourceKey === 'lx-hl';
      const res = await fetchDecryptedPath('livxow', isHl ? 'highlights.txt' : 'events.txt', decryptLivXow, 8000);
      if (!res) return [];
      const arr = JSON.parse(res.text);
      return (Array.isArray(arr) ? arr : []).map((r) => normalizeEventFromTypeA(r, sourceKey, isHl)).filter(Boolean);
    }
    if (sourceKey === 'sk-live' || sourceKey === 'sk-hl') {
      const isHl = sourceKey === 'sk-hl';
      const res = await fetchDecryptedPath('sktech', isHl ? 'highlights.txt' : 'events.txt', decryptSKTech, 8000);
      if (!res) return [];
      const arr = JSON.parse(res.text);
      return (Array.isArray(arr) ? arr : []).map((r) => normalizeEventFromTypeA(r, sourceKey, isHl)).filter(Boolean);
    }
    if (sourceKey === 'pz-live' || sourceKey === 'pz-hl') {
      const isHl = sourceKey === 'pz-hl';
      const res = await fetchDecryptedPath('playztv', isHl ? 'highlights.txt' : 'events.txt', decryptPlayZTV, 8000);
      if (!res) return [];
      const arr = JSON.parse(res.text);
      return (Array.isArray(arr) ? arr : []).map((r) => normalizeEventFromTypeA(r, sourceKey, isHl)).filter(Boolean);
    }
    if (sourceKey === 'pz-sp') {
      return await fetchPlayZtvSportsChannels();
    }
    if (sourceKey === 'pf-live' || sourceKey === 'pf-hl' || sourceKey === 'pf-sp') {
      const isHl = sourceKey === 'pf-hl';
      const rel = isHl ? 'cats/highlights.json' : (sourceKey === 'pf-sp' ? 'cats/sports.json' : 'cats/live-events.json');
      const res = await fetchDecryptedPath('playfy', rel, decryptPlayFy, 8000);
      if (!res) return [];
      const parsed = JSON.parse(res.text);
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.channels) ? parsed.channels : []);
      return list.map((r) => normalizeEventFromPlayFy(r, sourceKey, isHl)).filter(Boolean);
    }
    if (sourceKey === 'sx-live' || sourceKey === 'sx-hl') {
      const isHl = sourceKey === 'sx-hl';
      const res = await fetchDecryptedPath('sportzx', isHl ? 'highlights.json' : 'events.json', decryptSportzx, 8000);
      if (!res) return [];
      const parsed = JSON.parse(res.text);
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.channels) ? parsed.channels : []);
      return list.map((r) => normalizeEventFromSportzx(r, sourceKey, isHl)).filter(Boolean);
    }
  } catch (_) {}
  return [];
}

function buildSportsStateFromBuckets(bySource, meta = {}) {
  const byId = new Map();
  const all = [];
  const counts = {};
  for (const cat of SPORTS_CATALOGS) {
    const arr = bySource.get(cat.sourceKey) || [];
    sortSportsEvents(arr);
    counts[cat.id] = arr.length;
    for (const ev of arr) {
      byId.set(ev.id, ev);
      all.push(ev);
    }
  }
  sortSportsEvents(all);
  const mergedAll = mergeSportsCatalogPool(all);
  return {
    all,
    mergedAll,
    bySource,
    byId,
    updatedAt: meta.updatedAt || Date.now(),
    lastMs: meta.lastMs || 0,
    lastErr: meta.lastErr || '',
    source: meta.source || 'live',
    counts,
  };
}

async function refreshSports(force = false) {
  const now = Date.now();
  if (!force && SPORTS_STATE.all.length && now - SPORTS_STATE.updatedAt < SPORTS_CACHE_TTL_MS) {
    return SPORTS_STATE;
  }
  if (SPORTS_REFRESH_IN_FLIGHT) return SPORTS_REFRESH_IN_FLIGHT;

  SPORTS_REFRESH_IN_FLIGHT = (async () => {
    const t0 = Date.now();
    try {
      await Promise.race([
        refreshFirebaseConfig(false).catch(() => {}),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
      const results = await Promise.all(SPORTS_CATALOGS.map((c) => fetchOneSource(c.sourceKey)));
      const bySource = new Map();
      let total = 0;
      let missingCore = false;
      for (let i = 0; i < SPORTS_CATALOGS.length; i++) {
        const key = SPORTS_CATALOGS[i].sourceKey;
        const fresh = results[i];
        const prev = SPORTS_STATE.bySource.get(key) || [];
        const chosen = fresh.length ? fresh : prev;
        if (!chosen.length && (key === 'lx-live' || key === 'sk-live' || key === 'pz-live' || key === 'pf-live')) {
          missingCore = true;
        }
        bySource.set(key, chosen);
        total += chosen.length;
      }
      if (!total) throw new Error('empty-sports-feeds');

      SPORTS_STATE = buildSportsStateFromBuckets(bySource, {
        updatedAt: Date.now(),
        lastMs: Date.now() - t0,
        lastErr: '',
        source: 'live',
      });
      const pruneTimer = setTimeout(() => {
        pruneDeadM3uSports(SPORTS_STATE.bySource.get('m3u-live') || [])
          .then((prunedCount) => {
            if (prunedCount > 0 && SPORTS_STATE.all.length) {
              SPORTS_STATE.mergedAll = mergeSportsCatalogPool(SPORTS_STATE.all);
            }
          })
          .catch(() => {});
      }, 12000);
      if (pruneTimer.unref) pruneTimer.unref();
      if (missingCore && !SPORTS_RETRY_TIMER) {
        SPORTS_RETRY_TIMER = setTimeout(() => {
          SPORTS_RETRY_TIMER = null;
          refreshSports(true).catch(() => {});
        }, 10000);
        if (SPORTS_RETRY_TIMER.unref) SPORTS_RETRY_TIMER.unref();
      }
      try {
        const serialized = {};
        for (const [k, v] of bySource.entries()) serialized[k] = v;
        fs.writeFile(SPORTS_CACHE_FILE, JSON.stringify(serialized), () => {});
      } catch (_) {}
    } catch (e) {
      SPORTS_STATE.lastErr = String((e && e.message) || e);
      SPORTS_STATE.lastMs = Date.now() - t0;
      if (!SPORTS_STATE.all.length) loadSportsCacheSync();
    } finally {
      SPORTS_REFRESH_IN_FLIGHT = null;
    }
    return SPORTS_STATE;
  })();

  return SPORTS_REFRESH_IN_FLIGHT;
}

function loadSportsCacheSync() {
  try {
    if (!fs.existsSync(SPORTS_CACHE_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(SPORTS_CACHE_FILE, 'utf8'));
    const bySource = new Map();
    for (const cat of SPORTS_CATALOGS) {
      const list = Array.isArray(raw[cat.sourceKey]) ? raw[cat.sourceKey] : [];
      for (const ev of list) {
        if (ev && ev.poster && /cncverse/i.test(ev.poster)) {
          ev.poster = ev.fallbackLogo || '';
        }
      }
      if (cat.sourceKey === 'm3u-live') {
        for (const ev of list) {
          if (ev && ev.ref && Array.isArray(ev._streams)) {
            M3U_SPORTS_STREAMS.set(ev.ref, ev._streams);
            M3U_SPORTS_STREAMS.set(Buffer.from(ev.ref, 'utf8').toString('base64url'), ev._streams);
          }
        }
      }
      bySource.set(cat.sourceKey, list);
    }
    const st = buildSportsStateFromBuckets(bySource, {
      updatedAt: fs.statSync(SPORTS_CACHE_FILE).mtimeMs || Date.now(),
      source: 'disk-cache',
    });
    if (st.all.length) {
      SPORTS_STATE = st;
      return true;
    }
  } catch (_) {}
  return false;
}

async function pruneDeadM3uSports(m3uEvents) {
  const list = Array.isArray(m3uEvents) ? m3uEvents.slice(0, 80) : [];
  let idx = 0;
  let pruned = 0;
  const worker = async () => {
    while (idx < list.length) {
      const ev = list[idx++];
      if (!ev || isDeadSportsId(ev.id)) continue;
      const streams = Array.isArray(ev._streams) ? ev._streams : [];
      if (!streams.length) {
        markDeadSportsId(ev.id);
        pruned++;
        continue;
      }
      let anyAlive = false;
      for (const s of streams.slice(0, 2)) {
        const u = String((s && (s.link || s.url)) || '').trim();
        if (!u || isTokenExpired(u)) continue;
        if (/\.mpd(?:\?|$)/i.test(u)) {
          const st = await dashHls.probeMpdStatus(u, s.headers || {}, 1500, { tryInOn403: false, waitIfEmpty: false, singleWave: true }).catch(() => null);
          if (!st || !st.dead) { anyAlive = true; break; }
        } else {
          const st = await probeHlsStatus(u, s.headers || {}, 1500).catch(() => null);
          if (!st || !st.dead) { anyAlive = true; break; }
        }
      }
      if (!anyAlive) {
        markDeadSportsId(ev.id);
        pruned++;
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return pruned;
}

async function ensureSports() {
  const now = Date.now();
  if (SPORTS_STATE.all.length) {
    if (now - SPORTS_STATE.updatedAt > SPORTS_CACHE_TTL_MS && !SPORTS_REFRESH_IN_FLIGHT) {
      refreshSports(true).catch(() => {});
    }
    return SPORTS_STATE;
  }
  await refreshSports(true);
  return SPORTS_STATE;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stream Link Parsing, TokenApi Resolution & Stream Card Formatting
// ─────────────────────────────────────────────────────────────────────────────

function parsePipeLink(rawLink) {
  const parts = String(rawLink || '').replace(/\\\//g, '/').split('|');
  const url = (parts[0] || '').trim();
  const headers = {};
  if (parts.length > 1) {
    const tail = parts.slice(1).join('|');
    for (const kv of tail.split('&')) {
      const idx = kv.indexOf('=');
      if (idx < 0) continue;
      const k = kv.slice(0, idx).trim();
      let v = kv.slice(idx + 1).trim();
      if (!k || !v || !/^[A-Za-z0-9-]+$/.test(k)) continue;
      if (/%[0-9a-f]{2}/i.test(v)) {
        try { v = decodeURIComponent(v); } catch (_) {}
      }
      const lk = k.toLowerCase();
      if (lk === 'user-agent') headers['User-Agent'] = v;
      else if (lk === 'referer' || lk === 'referrer') headers.Referer = v;
      else if (lk === 'origin') headers.Origin = v;
      else if (lk === 'cookie') headers.Cookie = v;
      else headers[k] = v;
    }
  }
  return { url, headers };
}

function isDirectPlayableUrl(url) {
  if (!/^https?:\/\//i.test(url)) return false;
  const low = url.toLowerCase().split('?')[0];
  if (/\.(m3u8|mpd|mp4|ts|mkv|webm|flv)$/i.test(low)) return true;
  if (/\/(hls|m3u8|playlist|master|live)\//i.test(low)) return true;
  return false;
}

async function extractStreamFromHtml(html, baseUrl) {
  const txt = String(html || '');
  const patterns = [
    /player\.load\(\s*\{[^}]*?source\s*:\s*["']([^"']+)["']/i,
    /(?:source|file|src|stream|playback_url|hlsUrl|streamUrl)\s*[:=]\s*["'](https?:\/\/[^"']+\.(?:m3u8|mpd)[^"']*)["']/i,
    /["'](https?:\/\/[^"'\s<>]+\.(?:m3u8|mpd)(?:\?[^"'\s<>]*)?)["']/i,
  ];
  for (const re of patterns) {
    const m = txt.match(re);
    if (m && m[1]) {
      try {
        return new URL(m[1], baseUrl).toString();
      } catch (_) {}
    }
  }
  return '';
}

async function resolveTokenApi(tokenApiRaw) {
  let cfg = tokenApiRaw;
  if (typeof cfg === 'string') {
    try { cfg = JSON.parse(cfg); } catch (_) { return ''; }
  }
  if (!cfg || typeof cfg !== 'object') return '';

  const typ = String(cfg.type || '').toLowerCase().trim();
  const linkKey = cfg.link_key || 'playback_url';
  const targetUrl = String(cfg.url || cfg.api || '').trim();
  let apiUrl = String(cfg.api || cfg.url || '').trim();

  if (typ === 'ls' && cfg.ip_api && !/ipify\.org/i.test(cfg.ip_api)) {
    let ipApi = String(cfg.ip_api).trim();
    if (ipApi.startsWith('aHR0')) {
      try { ipApi = Buffer.from(ipApi, 'base64').toString('utf8'); } catch (_) {}
    }
    if (/^https?:\/\//i.test(ipApi)) apiUrl = ipApi;
  }

  if (!/^https?:\/\//i.test(apiUrl)) return '';

  if (typ === 'embed' && isDirectPlayableUrl(targetUrl || apiUrl)) {
    return targetUrl || apiUrl;
  }

  try {
    const hdrs = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    let body = '';
    const res = await fetch(apiUrl, {
      headers: hdrs,
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 403 && proxyPool.POOL.in.length > 0) {
      const inR = await proxyPool.fetchViaInPool(apiUrl, hdrs, 3500, { returnHttpOnFail: true, waitIfEmpty: false });
      if (inR.status < 400 && inR.body) body = inR.body.toString('utf8').trim();
    } else if (res.ok) {
      body = (await res.text()).trim();
    }
    if (!body) return '';

    if (typ === 'json' || typ === 'sp' || typ === 'ls' || body.startsWith('{')) {
      try {
        const j = JSON.parse(body);
        const found = j[linkKey] || j.playback_url || j.stream_url || j.url || j.link || '';
        if (found && /^https?:\/\//i.test(String(found))) return String(found);
      } catch (_) {}
    }
    if (body.includes('#EXTM3U')) return apiUrl;
    const extracted = await extractStreamFromHtml(body, apiUrl);
    if (extracted) return extracted;
  } catch (_) {}

  return '';
}

function inferStreamLang(label, url = '') {
  const up = String(label || '').toUpperCase();
  const uUp = String(url || '').toUpperCase();
  if (/\b(HINDI|HIN)\b/.test(up) || /\/(?:HIN|HINDI)\//.test(uUp)) return 'Hindi';
  if (/\b(ENGLISH|ENG)\b/.test(up) || /\/(?:ENG|ENGLISH)\//.test(uUp)) return 'English';
  if (/\b(TAMIL|TAM)\b/.test(up) || /\/(?:TAM|TAMIL)\/|-TAM-\d*-/.test(uUp)) return 'Tamil';
  if (/\b(TELUGU|TEL)\b/.test(up) || /\/(?:TEL|TELUGU)\/|-TEL-\d*-/.test(uUp)) return 'Telugu';
  if (/\b(KANNADA|KAN)\b/.test(up) || /\/(?:KAN|KANNADA)\/|-KAN-\d*-/.test(uUp)) return 'Kannada';
  if (/\b(MALAYALAM|MAL)\b/.test(up) || /\/(?:MAL|MALAYALAM)\/|-MAL-\d*-/.test(uUp)) return 'Malayalam';
  if (/\b(BANGLA|BENGALI|BEN)\b/.test(up) || /\/(?:BEN|BENGALI|BANGLA)\//.test(uUp)) return 'Bengali';
  if (/\b(MARATHI|MAR)\b/.test(up) || /\/(?:MAR|MARATHI)\//.test(uUp)) return 'Marathi';
  if (/\b(PUNJABI|PUN)\b/.test(up) || /\/(?:PUN|PUNJABI)\//.test(uUp)) return 'Punjabi';
  if (/\b(URDU)\b/.test(up)) return 'Urdu';
  if (/\b(ARABIC|ARA)\b/.test(up)) return 'Arabic';
  if (/\b(SPANISH|ESPA[ÑN]OL|ESP)\b/.test(up)) return 'Spanish';
  if (/\b(FRENCH|FR)\b/.test(up)) return 'French';
  if (/\b(PORTUGUESE|PT)\b/.test(up)) return 'Portuguese';
  return '';
}

function detectSportsQuality(label) {
  const up = String(label || '').toUpperCase();
  if (/\b(?:2160P?|4K|UHD)\b/.test(up)) return '2160';
  if (/\b(?:1440P?|QHD)\b/.test(up)) return '1440';
  if (/\b(?:1080P?|FHD)\b/.test(up)) return '1080';
  if (/\b(?:720P?|HD)\b/.test(up)) return '720';
  if (/\b480P?\b/.test(up)) return '480';
  if (/\b360P?\b/.test(up)) return '360';
  return 'Auto';
}

function snapQuality(h) {
  const n = Number(h) || 0;
  if (n >= 2000) return '2160';
  if (n >= 1350) return '1440';
  if (n >= 900) return '1080';
  if (n >= 600) return '720';
  if (n >= 420) return '480';
  if (n > 0) return '360';
  return '';
}

const HLS_QUALITY_CACHE = new Map();
const HLS_QUALITY_TTL_MS = 5 * 60 * 1000;
const HLS_QUALITY_DEAD_TTL_MS = 90 * 1000;
const HLS_QUALITY_MAX = 800;

function isTokenExpired(url) {
  try {
    const s = String(url || '');
    if (/\.amagi\.tv\b/i.test(s)) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    const m1 = s.match(/(?:^|[?&~=])(?:exp|e)=(\d{9,11})\b/i);
    if (m1) {
      const ts = Number(m1[1]);
      if (ts > 1600000000 && ts < nowSec - 30) return true;
    }
    const m2 = s.match(/(?:hdnea|hdntl)=[^&]*?exp=(\d{9,11})\b/i);
    if (m2) {
      const ts = Number(m2[1]);
      if (ts > 1600000000 && ts < nowSec - 30) return true;
    }
  } catch (_) {}
  return false;
}

function parseTsH264Resolution(buf) {
  if (!buf || buf.length < 16) return null;
  for (let i = 0; i < buf.length - 10; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1 && ((buf[i + 3] & 0x1f) === 7)) {
      try {
        const end = Math.min(buf.length, i + 3 + 48);
        const rbsp = [];
        for (let k = i + 4; k < end; k++) {
          if (k >= i + 5 && buf[k] === 0x03 && buf[k - 1] === 0x00 && buf[k - 2] === 0x00) continue;
          rbsp.push(buf[k]);
        }
        let bitPos = 0;
        const readBits = (n) => {
          let v = 0;
          for (let b = 0; b < n; b++) {
            const bi = bitPos >> 3;
            if (bi >= rbsp.length) throw new Error('eof');
            v = (v << 1) | ((rbsp[bi] >> (7 - (bitPos & 7))) & 1);
            bitPos++;
          }
          return v;
        };
        const readUE = () => {
          let z = 0;
          while (readBits(1) === 0) { z++; if (z > 28) throw new Error('ue'); }
          return ((1 << z) - 1) + readBits(z);
        };
        const readSE = () => {
          const v = readUE();
          return (v & 1) ? ((v + 1) >> 1) : -(v >> 1);
        };
        const profileIdc = readBits(8);
        readBits(8);
        readBits(8);
        readUE();
        if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profileIdc)) {
          const chroma = readUE();
          if (chroma === 3) readBits(1);
          readUE();
          readUE();
          readBits(1);
          if (readBits(1)) {
            const cnt = chroma !== 3 ? 8 : 12;
            for (let s = 0; s < cnt; s++) {
              if (readBits(1)) {
                const sz = s < 6 ? 16 : 64;
                let last = 8;
                let next = 8;
                for (let j = 0; j < sz; j++) {
                  if (next !== 0) next = (last + readSE() + 256) % 256;
                  last = next === 0 ? last : next;
                }
              }
            }
          }
        }
        readUE();
        const poc = readUE();
        if (poc === 0) readUE();
        else if (poc === 1) {
          readBits(1); readSE(); readSE();
          const n = readUE();
          for (let p = 0; p < n; p++) readSE();
        }
        readUE();
        readBits(1);
        const wMbs = readUE() + 1;
        const hMap = readUE() + 1;
        const frameMbs = readBits(1);
        if (!frameMbs) readBits(1);
        readBits(1);
        let cL = 0, cR = 0, cT = 0, cB = 0;
        if (readBits(1)) {
          cL = readUE(); cR = readUE(); cT = readUE(); cB = readUE();
        }
        const w = wMbs * 16 - (cL + cR) * 2;
        const h = (2 - frameMbs) * hMap * 16 - (cT + cB) * 2;
        if (w >= 160 && w <= 7680 && h >= 120 && h <= 4320) return { w, h };
      } catch (_) {}
    }
  }
  return null;
}

async function probeHlsSegment(segUrl, reqHeaders, timeoutMs = 1200, needRes = false) {
  try {
    const r = await fetch(segUrl, {
      headers: Object.assign({ Range: needRes ? 'bytes=0-16383' : 'bytes=0-63' }, reqHeaders),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.status === 404 || r.status === 410 || r.status === 260 || r.status >= 500) {
      return { ok: false, dead: true, status: r.status };
    }
    if (proxyPool.isGeoHttpStatus(r.status)) {
      return { ok: false, dead: false, maybeGeo: true, status: r.status };
    }
    if (r.ok || r.status === 206) {
      let q = '';
      if (needRes) {
        try {
          const reader = r.body && r.body.getReader ? r.body.getReader() : null;
          let buf;
          if (reader) {
            const chunks = [];
            let total = 0;
            while (total < 24576) {
              const { value, done } = await reader.read();
              if (done || !value) break;
              chunks.push(Buffer.from(value));
              total += value.length;
            }
            reader.cancel().catch(() => {});
            buf = Buffer.concat(chunks, total);
          } else {
            buf = Buffer.from(await r.arrayBuffer()).slice(0, 24576);
          }
          const dim = parseTsH264Resolution(buf);
          if (dim && dim.h) q = snapQuality(dim.h);
        } catch (_) {}
      }
      return { ok: true, dead: false, status: r.status, q };
    }
  } catch (_) {}
  return { ok: false, dead: false, timedOut: true };
}

function extractFirstHlsEntry(txt, baseUrl, isMaster) {
  const lines = String(txt || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln) continue;
    if (isMaster && /^#EXT-X-STREAM-INF:/i.test(ln)) {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (next && !next.startsWith('#')) {
          try { return new URL(next, baseUrl).toString(); } catch (_) { return ''; }
        }
      }
    } else if (!isMaster && /^#EXTINF:/i.test(ln)) {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (next && !next.startsWith('#')) {
          try { return new URL(next, baseUrl).toString(); } catch (_) { return ''; }
        }
      }
    }
  }
  return '';
}

async function probeHlsStatus(url, headers = {}, timeoutMs = 1800) {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, dead: true, status: 0, q: '' };
  if (isTokenExpired(url)) return { ok: false, dead: true, expired: true, status: 410, q: '' };

  const key = url + '|' + JSON.stringify(headers || {});
  const hit = HLS_QUALITY_CACHE.get(key);
  const ttl = (hit && hit.val && hit.val.dead) ? HLS_QUALITY_DEAD_TTL_MS : HLS_QUALITY_TTL_MS;
  if (hit && Date.now() - hit.at < ttl && hit.val && typeof hit.val === 'object') return hit.val;

  const reqHeaders = Object.assign(
    {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
      Accept: '*/*',
    },
    headers || {}
  );
  let st = { ok: false, dead: false, status: 0, q: '', hasMaster: false };
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: reqHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
    st.status = res.status;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.status === 404 || res.status === 410 || res.status === 452 || res.status >= 500) {
      st.dead = true;
    } else if (proxyPool.isGeoHttpStatus(res.status)) {
      st.maybeGeo = true;
    } else if (res.status >= 400 && res.status !== 429) {
      st.dead = true;
    } else if (res.ok) {
      const txt = (await res.text()).slice(0, 131072);
      if (/text\/html/i.test(ct) || /^\s*(?:<!doctype|<html)\b/i.test(txt)) {
        st.dead = true;
        st.isHtml = true;
      } else if (txt.includes('#EXTM3U')) {
        const hasMaster = txt.includes('#EXT-X-STREAM-INF');
        const hasMedia = txt.includes('#EXTINF');
        st.hasMaster = hasMaster;
        const extDurs = hasMedia
          ? [...txt.matchAll(/#EXTINF:([\d.]+)/gi)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n))
          : [];
        const isDeadLoopStub = !hasMaster && extDurs.length >= 2 && extDurs.every((d) => d > 0 && d < 0.15);
        if ((!hasMaster && !hasMedia) || isDeadLoopStub) {
          st.dead = true;
        } else {
          const heights = [...txt.matchAll(/RESOLUTION=\d+x(\d+)/gi)].map((m) => Number(m[1])).filter(Boolean);
          if (heights.length) {
            st.q = snapQuality(Math.max(...heights));
          } else if (hasMaster) {
            const bws = [...txt.matchAll(/BANDWIDTH=(\d+)/gi)].map((m) => Number(m[1])).filter(Boolean);
            if (bws.length) {
              const mx = Math.max(...bws);
              st.q = mx >= 2200000 ? '1080' : mx >= 900000 ? '720' : mx >= 450000 ? '480' : '360';
            }
          }

          let mediaUrl = hasMedia ? url : '';
          let mediaTxt = hasMedia ? txt : '';
          if (!hasMedia && hasMaster) {
            const vUrl = extractFirstHlsEntry(txt, res.url || url, true);
            if (vUrl) {
              try {
                const vr = await fetch(vUrl, { headers: reqHeaders, signal: AbortSignal.timeout(Math.min(Math.max(timeoutMs, 1400), 2200)) });
                if (vr.status === 404 || vr.status === 410 || vr.status >= 500) {
                  st.dead = true;
                } else if (proxyPool.isGeoHttpStatus(vr.status)) {
                  st.maybeGeo = true;
                } else if (vr.ok) {
                  mediaTxt = (await vr.text()).slice(0, 131072);
                  if (/^\s*(?:<!doctype|<html)\b/i.test(mediaTxt) || !mediaTxt.includes('#EXTM3U')) {
                    st.dead = true;
                    st.isHtml = true;
                    mediaTxt = '';
                  } else {
                    mediaUrl = vr.url || vUrl;
                  }
                }
              } catch (_) {
                st.timedOut = true;
              }
            }
          }

          if (!st.dead && !st.maybeGeo) {
            const segUrl = mediaTxt ? extractFirstHlsEntry(mediaTxt, mediaUrl, false) : '';
            if (segUrl) {
              const segProbe = await probeHlsSegment(segUrl, reqHeaders, Math.min(Math.max(timeoutMs, 1400), 2200), !st.q);
              if (segProbe.dead) {
                st.dead = true;
                st.segStatus = segProbe.status;
              } else if (segProbe.maybeGeo) {
                st.maybeGeo = true;
              } else if (segProbe.ok) {
                st.ok = true;
                if (!st.q && segProbe.q) st.q = segProbe.q;
              } else if (segProbe.timedOut) {
                st.timedOut = true;
              }
            } else if (mediaTxt && mediaTxt.includes('#EXTM3U') && (hasMaster || hasMedia)) {
              st.ok = true;
            }
          }
        }
      }
    }
  } catch (err) {
    const isTimeout = !!(err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout/i.test(err.message || ''))) || (Date.now() - t0 >= Math.max(400, timeoutMs - 250));
    if (isTimeout) st.timedOut = true;
    else st.dead = true;
  }

  if (HLS_QUALITY_CACHE.size >= HLS_QUALITY_MAX) {
    const oldest = HLS_QUALITY_CACHE.keys().next().value;
    if (oldest) HLS_QUALITY_CACHE.delete(oldest);
  }
  HLS_QUALITY_CACHE.set(key, { at: Date.now(), val: st });
  return st;
}

async function probeHlsMaxQuality(url, headers = {}, timeoutMs = 1800) {
  const st = await probeHlsStatus(url, headers, timeoutMs);
  return st.q || '';
}

const TEAM_ALIASES = {
  nz: 'new zealand', ind: 'india', aus: 'australia', eng: 'england',
  sa: 'south africa', rsa: 'south africa', ban: 'bangladesh', bd: 'bangladesh',
  sl: 'sri lanka', pak: 'pakistan', wi: 'west indies', afg: 'afghanistan',
  zim: 'zimbabwe', ire: 'ireland', sco: 'scotland', ned: 'netherlands',
  nam: 'namibia', uae: 'united arab emirates', usa: 'united states',
  nep: 'nepal', omn: 'oman', ilt: 'ilt20', ilt20: 'ilt20',
  f1: 'formula 1', ufc: 'ufc', wwe: 'wwe', motogp: 'motogp', wbbl: 'wbbl', bbl: 'bbl',
  psg: 'paris saint germain', man: 'manchester', utd: 'united',
  hsv: 'hamburger sv', qpr: 'queens park rangers', wolves: 'wolverhampton',
  psv: 'psv eindhoven', ga: 'go ahead', st: 'saint',
};
const MATCH_STOP_WORDS = new Set([
  'live', 'highlights', 'highlight', 'full', 'match', 'extended', 'women', 'womens',
  'men', 'mens', 'big', 'bash', 'league', 'international', 't20', 'odi', 'test',
  'cup', 'series', '2025', '2026', 'the', 'of', 'and', 'fc', 'cf', 'sc', 'ac',
  'cd', 'ud', 'fk', 'ca', 'sv', 'bk', 'club', 'de', 'munchen', 'eindhoven', 'wanderers',
  'golf',
]);
const TOURNAMENT_CODES = new Set(['wbbl', 'bbl', 'ilt20', 'ipl', 'psl', 'bpl', 'cpl', 'sa20', 'mlc', 'motogp', 'wwe', 'ufc', 'formula']);

function normSportsTitle(t) {
  const s = String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[ıİ]/g, 'i')
    .replace(/ß/g, 'ss')
    .replace(/^(?:ENG|HIN|BEN|TAM|TEL|MAL|KAN|MAR|PUN|URD|ARA|SPA|POR|FRE|GER|ITA|WORLD|INT|LIVE)\s*[|:\-]\s*/i, '')
    .toLowerCase()
    .replace(/\bv\/?s\.?\b/g, ' vs ')
    .replace(/\bday\s+\d+\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/\binternational\s+league\s+t20\b/g, 'ilt20')
    .replace(/\bindian\s+super\s+league\s+isl\b/g, 'indian super league')
    .replace(/\ball\s+elite\s+wrestling(?:\s+aew)?\b/g, 'aew')
    .replace(/\b(?:wwe\s+)?(?:friday\s+night\s+)?smack\s*down(?:\s+friday)?\b/g, 'wwe smackdown')
    .replace(/\b(?:wwe\s+)?(?:monday\s+night\s+)?raw\b/g, 'wwe raw')
    .replace(/\bone\s+(?:fighting\s+championship|championship|friday\s+fights(?:\s+\d+)?|fc)\b/g, 'one championship')
    .replace(/\bwillow\s+(?:tv|cricket|sports)\b/g, 'willow');
  return s.split(' ').map((w) => TEAM_ALIASES[w] || w).join(' ');
}

function normChannelKey(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(?:ENG|HIN|BEN|TAM|TEL|MAL|KAN|MAR|PUN|URD|ARA|SPA|POR|FRE|GER|ITA|WORLD|INT|LIVE|UK|US|AU|NZ|CA|SA|IN|SAUDI|UAE)\s*[|:\-]\s*/i, '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(?:2160p|1440p|1080p|720p|480p|360p|4k|uhd|fhd|hd|sd|aq|hq|lq|english|eng|arabic|ar|saudi ip|india ip|usa ip|uk ip|live)\b/g, ' ')
    .replace(/\bwillow\s+(?:tv|cricket|sports)\b/g, 'willow')
    .replace(/\bbein\s+sports?\s+eng\s*(\d+)\b/g, 'bein sports $1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normSportsTeam(t) {
  return normSportsTitle(t).split(' ').filter((w) => w && !MATCH_STOP_WORDS.has(w)).join(' ');
}

function splitSportsVs(t) {
  const n = normSportsTitle(t);
  const m = n.split(/\s+vs\s+/);
  if (m.length === 2) return [normSportsTeam(m[0]), normSportsTeam(m[1])].filter(Boolean);
  const tm = n.match(/^(.+?)\s+tour\s+of\s+(.+?)(?:\s+\d{4}|\s+-|$)/);
  if (tm) return [normSportsTeam(tm[1]), normSportsTeam(tm[2])].filter(Boolean);
  return null;
}

function getSportsMatchMeta(ev) {
  const isCh = isChannelEvent(ev);
  const sig = `${ev.title || ''}|${ev.eventName || ''}|${isCh ? 1 : 0}`;
  if (ev._mk && ev._mk.sig === sig) return ev._mk;
  let mk;
  if (isCh) {
    mk = { sig, isCh: true, chKey: normChannelKey(ev.title) };
  } else {
    const va = splitSportsVs(ev.title) || splitSportsVs(ev.eventName);
    const t = normSportsTitle(ev.title).split(' ').filter((w) => w && !MATCH_STOP_WORDS.has(w));
    const e = normSportsTitle(ev.eventName).split(' ').filter((w) => w && !MATCH_STOP_WORDS.has(w));
    mk = {
      sig,
      isCh: false,
      vs: (va && va.length === 2) ? va : null,
      t,
      tKey: t.join(' '),
      eKey: e.join(' '),
    };
  }
  try {
    Object.defineProperty(ev, '_mk', { value: mk, configurable: true, writable: true });
  } catch (_) {}
  return mk;
}

function sportsTeamMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const ta = a.split(' ');
  const tb = b.split(' ');
  const qual = (x) => x.filter((w) => w === 'a' || w === 'u19' || w === 'under' || w === '19' || w === 'ii' || w === 'b').join(',');
  if (qual(ta) !== qual(tb)) return false;
  if (ta.length >= 1 && tb.length >= 1 && (a.includes(b) || b.includes(a))) return true;
  const inter = ta.filter((w) => tb.includes(w));
  return inter.length >= Math.min(ta.length, tb.length) && inter.length > 0;
}

const SERIES_OR_PROMOS = new Set([
  'motogp', 'formula 1', 'one championship', 'aew', 'aew dynamite',
  'aew collision', 'wwe smackdown', 'wwe raw', 'indian super league',
  'ilt20', 'wbbl', 'bbl',
]);

function sportsEventsMatch(a, b) {
  if (!a || !b) return false;
  if (a.id === b.id) return true;
  if (a.kind !== b.kind) return false;
  const ma = getSportsMatchMeta(a);
  const mb = getSportsMatchMeta(b);
  if (ma.isCh !== mb.isCh) return false;
  if (ma.isCh) {
    return Boolean(ma.chKey && mb.chKey && ma.chKey === mb.chKey);
  }
  if (a.sport && b.sport && a.sport !== 'Sports' && b.sport !== 'Sports' && a.sport !== 'Other' && b.sport !== 'Other' && a.sport !== b.sport) {
    return false;
  }
  const va = ma.vs;
  const vb = mb.vs;
  if (va && vb) {
    return (sportsTeamMatch(va[0], vb[0]) && sportsTeamMatch(va[1], vb[1])) ||
      (sportsTeamMatch(va[0], vb[1]) && sportsTeamMatch(va[1], vb[0]));
  }
  if (va || vb) return false;
  const ta = ma.t;
  const tb = mb.t;
  if (!ta.length || !tb.length) return false;
  const aKey = ma.tKey;
  const bKey = mb.tKey;
  if (aKey === bKey) return true;
  if (ta.length === 1 && tb.length > 1 && TOURNAMENT_CODES.has(ta[0]) && ta[0] !== 'wwe' && tb[0] === ta[0]) return true;
  if (tb.length === 1 && ta.length > 1 && TOURNAMENT_CODES.has(tb[0]) && tb[0] !== 'wwe' && ta[0] === tb[0]) return true;
  if (ta[0] === 'formula' && ta[1] === '1' && tb[0] === 'formula' && tb[1] === '1') return true;
  const aEvKey = ma.eKey;
  const bEvKey = mb.eKey;
  if (SERIES_OR_PROMOS.has(aKey) && bEvKey && (bEvKey === aKey || bEvKey.startsWith(aKey + ' '))) return true;
  if (SERIES_OR_PROMOS.has(bKey) && aEvKey && (aEvKey === bKey || aEvKey.startsWith(bKey + ' '))) return true;
  if (aKey === 'one' && (bKey === 'one championship' || bEvKey.startsWith('one '))) return true;
  if (bKey === 'one' && (aKey === 'one championship' || aEvKey.startsWith('one '))) return true;
  if (aKey === 'dynamite' && bEvKey.includes('aew')) return true;
  if (bKey === 'dynamite' && aEvKey.includes('aew')) return true;
  const inter = ta.filter((w) => tb.includes(w));
  return inter.length >= 2 && inter.length / Math.max(ta.length, tb.length) >= 0.75;
}

function findMatchingSportsEvents(ev, pool, allowedSources = []) {
  if (!ev) return [];
  const srcSet = Array.isArray(allowedSources) && allowedSources.length ? new Set(allowedSources) : null;
  const out = [ev];
  for (const cand of (pool || [])) {
    if (!cand || cand.id === ev.id) continue;
    if (srcSet && !srcSet.has(cand.sourceKey) && !srcSet.has(`sports-${cand.sourceKey}`) && !srcSet.has(cand.providerKey)) continue;
    if (sportsEventsMatch(ev, cand)) out.push(cand);
  }
  return out;
}

function cleanSportsServerName(rawSrv, evTitle, idx) {
  let s = String(rawSrv || '').trim();
  s = s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:2160p|1440p|1080p|720p|480p|360p|4K|UHD|FHD|HD|SD|HLS|MP4|AQ|HQ|LQ)\)/gi, ' ')
    .replace(/\b(?:2160p|1440p|1080p|720p|480p|360p|4K|UHD|FHD|HD|SD|HLS|MP4|AQ|HQ|LQ)\b/gi, ' ')
    .replace(/[-–|:]+$/g, ' ')
    .replace(/\s*-\s*$/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!s || s.toLowerCase() === String(evTitle || '').trim().toLowerCase()) {
    return `Server ${(idx || 0) + 1}`;
  }
  return s;
}

async function fetchRawStreamsForSportsId(rawId) {
  const parsed = decodeSportsId(rawId);
  if (!parsed) return [];
  const { sourceKey, ref } = parsed;

  if (sourceKey === 'm3u-live') {
    const direct = M3U_SPORTS_STREAMS.get(ref) || M3U_SPORTS_STREAMS.get(parsed.id.split(':')[2]);
    if (direct && direct.length) return direct;
    const evObj = SPORTS_STATE.byId.get(parsed.id);
    if (evObj && Array.isArray(evObj._streams)) return evObj._streams;
    return [];
  }

  let res = null;
  if (sourceKey === 'lx-live' || sourceKey === 'lx-hl') {
    res = await fetchDecryptedPath('livxow', ref, decryptLivXow, 7500);
  } else if (sourceKey === 'sk-live' || sourceKey === 'sk-hl') {
    res = await fetchDecryptedPath('sktech', ref, decryptSKTech, 7500);
  } else if (sourceKey === 'pz-live' || sourceKey === 'pz-hl' || sourceKey === 'pz-sp') {
    res = await fetchDecryptedPath('playztv', ref, decryptPlayZTV, 7500);
  } else if (sourceKey === 'pf-live' || sourceKey === 'pf-hl' || sourceKey === 'pf-sp') {
    res = await fetchDecryptedPath('playfy', `channels/${ref}.json`, decryptPlayFy, 7500);
  } else if (sourceKey === 'sx-live' || sourceKey === 'sx-hl') {
    res = await fetchDecryptedPath('sportzx', `channels/${ref}.json`, decryptSportzx, 7500);
  }

  if (!res || !res.text) return [];
  try {
    const j = JSON.parse(res.text);
    return Array.isArray(j) ? j : (j && Array.isArray(j.streams) ? j.streams : []);
  } catch (_) {
    return [];
  }
}

async function resolveSportsStreams(rawId, opt = {}) {
  const parsedId = decodeSportsId(rawId);
  if (!parsedId) return [];
  if (!SPORTS_STATE.all.length) {
    try { await ensureSports(); } catch (_) {}
  }
  const cat = CATALOG_BY_SOURCE.get(parsedId.sourceKey);
  const ev = SPORTS_STATE.byId.get(parsedId.id) || {
    id: parsedId.id,
    sourceKey: parsedId.sourceKey,
    providerKey: parsedId.sourceKey.split('-')[0],
    providerName: cat.provider,
    kind: cat.kind,
    title: cat.name,
    sport: 'Sports',
    statusLabel: cat.kind === 'highlights' ? 'Highlights' : 'Live Now',
  };

  const allowedSources = Array.isArray(opt.sources) ? opt.sources : [];
  const matchedEvents = findMatchingSportsEvents(ev, SPORTS_STATE.all, allowedSources);

  const rawBatches = await Promise.all(
    matchedEvents.map(async (mev) => {
      try {
        const list = await fetchRawStreamsForSportsId(mev.id);
        return { mev, list };
      } catch (_) {
        return { mev, list: [] };
      }
    })
  );

  // Deduplicate raw URLs across matched providers before probing (primary event wins ties)
  const seenRaw = new Set();
  const candidates = [];
  const normRawLink = (u) => String(u || '').replace(/[?&]+(?:\.m3u8?)?$/i, '').trim();
  for (const { mev, list } of rawBatches) {
    const isPrimary = mev.id === ev.id;
    for (let i = 0; i < Math.min(list.length, 30); i++) {
      const entry = list[i];
      if (!entry) continue;
      const quickLink = normRawLink(String(entry.link || entry.stream_url || entry.url || '').trim().split('|')[0]);
      if (quickLink && /^https?:\/\//i.test(quickLink)) {
        if (seenRaw.has(quickLink)) continue;
        seenRaw.add(quickLink);
      }
      candidates.push({ entry, mev, isPrimary, idx: i });
    }
  }
  if (!candidates.length) return [];

  const origin = opt.origin || '';
  const inHostProbeCache = new Map();
  const withTimeout = (p, ms) => Promise.race([
    p,
    new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), ms);
      if (t.unref) t.unref();
    }),
  ]);

  const probeCandidate = async ({ entry, mev, isPrimary, idx }) => {
    try {
      const srvName = String(entry.name || entry.title || `Server ${idx + 1}`).trim();
      let rawLink = String(entry.link || entry.stream_url || entry.url || '').trim();

      // Resolve tokenApi if link is empty or tokenApi exists
      if (entry.tokenApi && (!rawLink || !isDirectPlayableUrl(rawLink.split('|')[0]))) {
        const tokResolved = await resolveTokenApi(entry.tokenApi);
        if (tokResolved) rawLink = tokResolved;
      }
      if (!rawLink && entry.webLink && /^https?:\/\//i.test(String(entry.webLink).trim())) {
        rawLink = String(entry.webLink).trim();
      }
      if (!rawLink) return null;

      const { url: cleanUrl, headers: pipeHeaders } = parsePipeLink(rawLink);
      if (!/^https?:\/\//i.test(cleanUrl)) return null;
      if (isTokenExpired(cleanUrl)) return null;

      const mergedHeaders = Object.assign(
        {},
        entry.headers && typeof entry.headers === 'object' ? entry.headers : {},
        pipeHeaders
      );
      if (entry.scheme === 1 && !mergedHeaders['User-Agent']) {
        mergedHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
      }

      // Skip known dead/non-stream wrapper pages unless extractable
      let finalUrl = cleanUrl;
      const lowUrl = finalUrl.toLowerCase().split('?')[0];
      const isMpd = /\.mpd$/i.test(lowUrl);
      const isHlsOrVideo = /\.(m3u8|mp4|ts|mkv|webm)$/i.test(lowUrl) || /load-playlist/i.test(lowUrl);

      if (!isMpd && !isHlsOrVideo) {
        if (/hl\.playfytv\.online|embedseek\.com/i.test(finalUrl)) return null;
        if (/\/embed\/|\.php|\.html/i.test(lowUrl)) {
          try {
            const r = await fetch(finalUrl, {
              headers: Object.assign({ 'User-Agent': 'Mozilla/5.0' }, mergedHeaders),
              signal: AbortSignal.timeout(2200),
            });
            if (!r.ok) return null;
            const txt = await r.text();
            if (txt.includes('#EXTM3U')) {
              // Extensionless M3U8 playlist — valid!
            } else {
              const extracted = await extractStreamFromHtml(txt, finalUrl);
              if (!extracted) return null;
              finalUrl = extracted;
            }
          } catch (_) {
            return null;
          }
        }
      }

      if (isTokenExpired(finalUrl)) return null;

      const isFinalMpd = /\.mpd(?:\?|$)/i.test(finalUrl);
      const isDirectVideoFile = /\.(mp4|ts|mkv|webm|flv)(?:\?|$)/i.test(finalUrl);
      let outUrl = finalUrl;
      let needsProxyHeaders = Object.keys(mergedHeaders).length > 0;

      let probedQ = '';
      let tier = 1; // 0=verified playable, 1=unverified/geo-direct, 2=Pre-Live DASH
      let viaInTag = '';
      let hlsGeoBlocked = false;
      let hlsHasMaster = false;
      let inProxyCard = null;
      if (isFinalMpd) {
        const mpdSt = await dashHls.probeMpdStatus(finalUrl, mergedHeaders, 1600, { tryInOn403: false, waitIfEmpty: false });
        const isGeoMpd = !!(mpdSt.dead && (mpdSt.status === 401 || mpdSt.status === 403 || mpdSt.status === 450 || mpdSt.status === 451));
        if ((mpdSt.dead && !isGeoMpd) || (mpdSt.playable === false && !mpdSt.preLive && !isGeoMpd)) return null;
        probedQ = snapQuality(mpdSt.maxH);
        if (isGeoMpd) {
          tier = 2;
          outUrl = finalUrl;
          const isNonInMpd = /(?:tapmad\.com|tamashaweb|toffee|seriealeague\.akamaized\.net|aiv-cdn\.net|pv-cdn\.net)/i.test(finalUrl);
          if (!isNonInMpd && origin && proxyPool.POOL.in.length > 0) {
            const hB64 = Object.keys(mergedHeaders).length
              ? Buffer.from(JSON.stringify(mergedHeaders), 'utf8').toString('base64url')
              : '';
            let mpdHost = '';
            try { mpdHost = new URL(finalUrl).hostname.toLowerCase(); } catch (_) {}
            const mCacheKey = `mpd|${mpdHost}|${hB64}`;
            let inMpdPromise = inHostProbeCache.get(mCacheKey);
            if (!inMpdPromise) {
              inMpdPromise = withTimeout(dashHls.probeMpdStatus(finalUrl, mergedHeaders, 3000, {
                useIn: true,
                singleWave: false,
              }).catch(() => null), 3300);
              inHostProbeCache.set(mCacheKey, inMpdPromise);
            }
            const inMpdSt = await inMpdPromise;
            const isKnownInMpd = /(?:zee|sonyliv|slivcdn|fancode|jiotv|jio\.com|sunnxt|hotstar)/i.test(finalUrl) || /\(IND\)/i.test(srvName);
            if ((inMpdSt && (inMpdSt.playable || inMpdSt.preLive)) || (isKnownInMpd && !(inMpdSt && inMpdSt.dead))) {
              const inQ = (inMpdSt && snapQuality(inMpdSt.maxH)) || probedQ;
              if (!probedQ && inQ) probedQ = inQ;
              const canDashHls = !!(entry.api || entry.drm || (inMpdSt && !inMpdSt.hasDrm));
              const mSp = new URLSearchParams({ u: finalUrl });
              if (hB64) mSp.set('h', hB64);
              if (inMpdSt && inMpdSt.inPx) mSp.set('px', inMpdSt.inPx);
              inProxyCard = {
                url: canDashHls
                  ? dashHls.buildDashHlsMasterUrl(
                      origin,
                      finalUrl,
                      entry.api || entry.drm || '',
                      mergedHeaders,
                      { useIn: true, px: (inMpdSt && inMpdSt.inPx) || '' }
                    )
                  : `${origin}/in-proxy/seg?${mSp.toString()}`,
                q: inQ,
              };
            }
          }
        } else {
          tier = mpdSt.preLive ? 2 : (mpdSt.playable ? 0 : 1);
          if (mpdSt.preLive) viaInTag = ' \u2022 Pre-Live \u00b7 Buffered';
          else if (origin) viaInTag = ' \u2022 Buffered';
          if (origin) {
            outUrl = dashHls.buildDashHlsMasterUrl(
              origin,
              finalUrl,
              entry.api || entry.drm || '',
              mergedHeaders,
              {}
            );
            needsProxyHeaders = false; // /dash-hls handles upstream headers & decryption!
          }
        }
      }
      if (!isFinalMpd && !isDirectVideoFile) {
        const probeMs = /(?:sony|akamaized|hotstar|fancode|zee5|sunnxt|jio)/i.test(finalUrl) ? 1400 : 1500;
        const hlsSt = await probeHlsStatus(finalUrl, mergedHeaders, probeMs);
        if (hlsSt.dead && !hlsSt.maybeGeo) return null;
        probedQ = hlsSt.q || '';
        hlsGeoBlocked = !!hlsSt.maybeGeo;
        hlsHasMaster = !!hlsSt.hasMaster;
        tier = hlsSt.ok ? 0 : (hlsGeoBlocked ? 2 : 1);

        const isNonInGeo = /(?:tapmad\.com|tamashaweb|toffee|seriealeague\.akamaized\.net)/i.test(finalUrl);
        if (hlsGeoBlocked && !isNonInGeo && origin && proxyPool.POOL.in.length > 0) {
          const hB64 = Object.keys(mergedHeaders).length
            ? Buffer.from(JSON.stringify(mergedHeaders), 'utf8').toString('base64url')
            : '';
          let probeHost = '';
          try { probeHost = new URL(finalUrl).hostname.toLowerCase(); } catch (_) {}
          if (probeHost === 'sonymtmnew-akamaized.pages.dev') probeHost = 'sonyeventsglobal.akamaized.net';
          const cacheKey = `${probeHost}|${hB64}`;
          let inStPromise = inHostProbeCache.get(cacheKey);
          if (!inStPromise) {
            // For pages.dev wrappers pointing to sonyeventsglobal variants, probe the real sonyeventsglobal variant if available;
            // otherwise probe finalUrl once per host so we never hammer POOL.in with 15x concurrent probes.
            let probeTarget = finalUrl;
            if (/sonymtmnew-akamaized\.pages\.dev/i.test(finalUrl)) {
              try {
                const mr = await fetch(finalUrl, { headers: mergedHeaders, signal: AbortSignal.timeout(1400) });
                if (mr.ok) {
                  const mt = await mr.text();
                  const sub = mt.split(/\r?\n/).find((l) => l && !l.startsWith('#') && /^https?:\/\//i.test(l.trim()));
                  if (sub) probeTarget = sub.trim();
                }
              } catch (_) {}
            }
            inStPromise = withTimeout(proxyPool.resolveGeoHlsViaInPool(probeTarget, mergedHeaders, {
              origin,
              hB64,
              timeoutMs: 4000,
              waitIfEmpty: false,
              prefetch: false,
              skipSegProbe: true,
              singleWave: false,
              hedgeCount: 6,
            }).catch(() => null), 4400);
            inHostProbeCache.set(cacheKey, inStPromise);
          }
          const inSt = await inStPromise;
          const isKnownInGeo = /(?:sonyeventsglobal|sonyliv|slivcdn|fancode|zee5|hotstar|sunnxt|jiotv|jio\.com|r2\.amml\.in|amml\.in)/i.test(finalUrl) || /\(IND\)/i.test(srvName);
          if (inSt && inSt.ok) {
            if (!probedQ && inSt.q) probedQ = inSt.q;
            const sp = new URLSearchParams({ u: finalUrl });
            if (hB64) sp.set('h', hB64);
            if (inSt.px) sp.set('px', inSt.px);
            inProxyCard = {
              url: `${origin}/in-proxy/hls?${sp.toString()}`,
              q: probedQ,
            };
          } else if (isKnownInGeo && !(inSt && inSt.dead)) {
            const sp = new URLSearchParams({ u: finalUrl });
            if (hB64) sp.set('h', hB64);
            inProxyCard = {
              url: `${origin}/in-proxy/hls?${sp.toString()}`,
              q: probedQ,
            };
          }
        }
      }

      const labelQ = detectSportsQuality(`${srvName} ${entry.linkTag || ''} ${entry.quality || ''}`);
      const q = probedQ || labelQ;
      const lang = inferStreamLang(`${srvName} ${entry.defaultLanguage || ''}`, finalUrl);
      const eventTitle = String(ev.title || mev.title || (cat && cat.name) || 'Live Sports').replace(/\s+/g, ' ').trim();
      const sportTag = (ev.sport && ev.sport !== 'Other') ? ev.sport : ((mev.sport && mev.sport !== 'Other') ? mev.sport : 'Sports');
      const epLine = ` \u23e3 ${sportTag} \u00b7 ${ev.kind === 'highlights' ? 'Highlights' : 'Live'}`;
      const audioLabel = lang || 'Original';
      const serverLabel = cleanSportsServerName(srvName, eventTitle, idx);
      const cardText = `\u29c9 ${eventTitle} |\n${epLine}\n \u2318 ${mev.providerName} \u2317 ${audioLabel} \u2022 ${serverLabel}${viaInTag}`;

      const isGeoDirectFallback = !!(hlsGeoBlocked || (isFinalMpd && tier >= 2 && !viaInTag));
      // For multi-variant HLS masters (e.g. SKY SPORTS F1 load-playlist-multi), prefer stabilized Buffered (/ltv-token/sub) over raw Direct
      const preferBufferedOverDirect = !!(hlsHasMaster && !isFinalMpd && !isDirectVideoFile && !hlsGeoBlocked && origin);
      const directGroup = (viaInTag && viaInTag.includes('Buffered'))
        ? 1
        : (isGeoDirectFallback ? 3 : (preferBufferedOverDirect ? 1 : (tier === 0 ? 0 : 2)));
      const card = {
        name: `\u25a5 ${q} \u25a5`,
        title: cardText,
        description: cardText,
        url: outUrl,
        bingeGroup: `spt|${mev.sourceKey}`,
        behaviorHints: {
          notWebReady: needsProxyHeaders || /^http:\/\//i.test(outUrl),
          filename: `${mev.providerName.toLowerCase()}-${isFinalMpd && (!origin || outUrl === finalUrl) ? 'dash.mpd' : 'live.m3u8'}`,
        },
        _tier: tier,
        _group: directGroup,
        _qNum: parseInt(q, 10) || 0,
        _isPrimary: isPrimary ? 1 : 0,
        _isBuffered: 0,
        _idx: idx,
        _hasInProxy: !!inProxyCard,
      };
      if (needsProxyHeaders) {
        card.headers = mergedHeaders;
        card.behaviorHints.proxyHeaders = { request: mergedHeaders };
      }

      const isServerIpToken = /envivosenhd\.beer/i.test(finalUrl);
      const cardsOut = (isServerIpToken && origin && !isFinalMpd && !isDirectVideoFile && !hlsGeoBlocked) ? [] : [card];
      if (inProxyCard) {
        const inText = `\u29c9 ${eventTitle} |\n${epLine}\n \u2318 ${mev.providerName} \u2317 ${audioLabel} \u2022 ${serverLabel} \u2022 IN Proxy \u00b7 Buffered`;
        cardsOut.unshift({
          name: `\u25a5 ${inProxyCard.q || q} \u25a5`,
          title: inText,
          description: inText,
          url: inProxyCard.url,
          bingeGroup: `spt|${mev.sourceKey}`,
          behaviorHints: {
            notWebReady: /^http:\/\//i.test(inProxyCard.url),
            filename: `${mev.providerName.toLowerCase()}-live.m3u8`,
          },
          _tier: 1,
          _group: 2,
          _qNum: parseInt(inProxyCard.q || q, 10) || 0,
          _isPrimary: isPrimary ? 1 : 0,
          _isBuffered: 1,
          _idx: idx,
        });
      } else if (!isFinalMpd && !isDirectVideoFile && !hlsGeoBlocked && origin) {
        const sp = new URLSearchParams({ u: outUrl });
        if (Object.keys(mergedHeaders).length) {
          sp.set('h', Buffer.from(JSON.stringify(mergedHeaders), 'utf8').toString('base64url'));
        }
        const bufUrl = `${origin}/ltv-token/sub?${sp.toString()}`;
        const bufText = `\u29c9 ${eventTitle} |\n${epLine}\n \u2318 ${mev.providerName} \u2317 ${audioLabel} \u2022 ${serverLabel} \u2022 Buffered`;
        cardsOut.push({
          name: `\u25a5 ${q} \u25a5`,
          title: bufText,
          description: bufText,
          url: bufUrl,
          bingeGroup: `spt|${mev.sourceKey}`,
          behaviorHints: {
            notWebReady: /^http:\/\//i.test(bufUrl),
            filename: `${mev.providerName.toLowerCase()}-live.m3u8`,
          },
          _tier: tier,
          _group: preferBufferedOverDirect ? 0 : 1,
          _qNum: parseInt(q, 10) || 0,
          _isPrimary: isPrimary ? 1 : 0,
          _isBuffered: preferBufferedOverDirect ? 0 : 1,
          _idx: idx,
        });
      }
      return cardsOut;
    } catch (_) {
      return null;
    }
  };

  const resolvedGroups = await Promise.all(
    candidates.slice(0, 80).map((cand) => withTimeout(probeCandidate(cand), 5800))
  );

  const seenUrl = new Set();
  const seenLabel = new Set();
  let deduped = [];
  for (const grp of resolvedGroups) {
    if (!Array.isArray(grp)) continue;
    for (const c of grp) {
      if (!c) continue;
      const normU = String(c.url || '').replace(/[?&]+(?:\.m3u8?)?$/i, '');
      if (seenUrl.has(normU)) continue;
      const lblKey = `${c.name || ''}|${c.title || ''}`;
      if (seenLabel.has(lblKey)) continue;
      seenUrl.add(normU);
      seenLabel.add(lblKey);
      deduped.push(c);
    }
  }

  // If playable streams (_group <= 2) exist, drop dead geo-403 Direct fallback cards that have no IN Proxy
  if (deduped.some((c) => c._group <= 2)) {
    deduped = deduped.filter((c) => c._group !== 3 || c._hasInProxy);
  }

  deduped.sort((a, b) => {
    if (a._group !== b._group) return a._group - b._group;
    if (a._tier !== b._tier) return a._tier - b._tier;
    if (a._qNum !== b._qNum) return b._qNum - a._qNum;
    if (a._isPrimary !== b._isPrimary) return b._isPrimary - a._isPrimary;
    if (a._isBuffered !== b._isBuffered) return a._isBuffered - b._isBuffered;
    return (a._idx || 0) - (b._idx || 0);
  });

  if (!deduped.length && SPORTS_STATE.byId.has(ev.id)) {
    for (const mev of matchedEvents) markDeadSportsId(mev.id);
  }

  return deduped.map(({ _tier, _group, _qNum, _isPrimary, _isBuffered, _idx, _hasInProxy, ...card }) => card);
}

function mergeSportsCatalogPool(pool) {
  const groups = [];
  for (const ev of (pool || [])) {
    if (!ev || isDeadSportsId(ev.id)) continue;
    let matched = null;
    for (const g of groups) {
      if (sportsEventsMatch(g.primary, ev)) {
        matched = g;
        break;
      }
    }
    if (!matched) {
      groups.push({ primary: ev, providers: [ev.providerName], events: [ev] });
    } else {
      matched.events.push(ev);
      if (matched.providers.indexOf(ev.providerName) < 0) matched.providers.push(ev.providerName);
      if ((!matched.primary.cardQuery && ev.cardQuery) || (!matched.primary.poster && ev.poster)) {
        matched.primary = ev;
      }
    }
  }
  const statusRank = (ev) => (ev.isLive ? 0 : ev.kind === 'live' && !ev.isEnded ? 1 : 2);
  const provTier = (g) => (g.providers.length >= 2 ? 0 : g.primary.sourceKey !== 'm3u-live' ? 1 : 2);
  groups.sort((a, b) => {
    const sa = statusRank(a.primary);
    const sb = statusRank(b.primary);
    if (sa !== sb) return sa - sb;
    const pa = provTier(a);
    const pb = provTier(b);
    if (pa !== pb) return pa - pb;
    if (b.providers.length !== a.providers.length) return b.providers.length - a.providers.length;
    return 0;
  });
  return groups.map((g) => {
    if (g.providers.length <= 1) return g.primary;
    return Object.assign({}, g.primary, {
      matchedProviders: g.providers,
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalog Filtering, Search & Meta Formatting
// ─────────────────────────────────────────────────────────────────────────────

function filterSportsPool(pool, opts = {}) {
  const { genre = '', search = '', sources = [], excludes = [] } = opts;
  let out = (pool || []).filter((ev) => ev && !isDeadSportsId(ev.id));

  if (sources.length) {
    const srcSet = new Set(sources);
    out = out.filter((ev) => srcSet.has(ev.sourceKey) || srcSet.has(`sports-${ev.sourceKey}`) || srcSet.has(ev.providerKey));
  }

  if (genre) {
    const gLow = genre.toLowerCase();
    out = out.filter((ev) => {
      if (gLow === 'f1' || gLow === 'formula 1') {
        return /\b(?:formula\s*1|f1)\b/i.test(`${ev.title} ${ev.eventName}`);
      }
      if (gLow === 'motogp') {
        return /\b(?:motogp|moto\s*gp|grand prix of)\b/i.test(`${ev.title} ${ev.eventName}`);
      }
      if (gLow === 'combat sports') {
        return ev.sport === 'MMA / Boxing' || ev.sport === 'Wrestling';
      }
      if (gLow === 'other sports' || gLow === 'other') {
        return ev.sport === 'Other';
      }
      if (gLow === '24/7 channels' || gLow === 'channels') {
        return isChannelEvent(ev);
      }
      return (
        ev.sport.toLowerCase() === gLow ||
        ev.statusLabel.toLowerCase() === gLow ||
        ev.providerName.toLowerCase() === gLow
      );
    });
  }

  if (excludes.length) {
    out = out.filter((ev) => {
      const hay = `${ev.title} ${ev.eventName} ${ev.sport}`.toLowerCase();
      return !excludes.some((kw) => hay.includes(kw));
    });
  }

  if (search) {
    const qNorm = String(search).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const tokens = qNorm.split(' ').filter(Boolean);
    if (tokens.length) {
      out = out.filter((ev) => {
        const hay = `${ev.title} ${ev.eventName} ${ev.sport} ${ev.providerName}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        return tokens.every((t) => hay.includes(t));
      });
    }
  }

  return out;
}

function isChannelEvent(ev) {
  return !!(ev && (ev.isChannel || (ev.sourceKey === 'm3u-live' && !/\bvs\b/i.test(String(ev.title || '')))));
}

function filterUnifiedSportsCatalog(catId, pool, opts = {}) {
  const catDef = UNIFIED_CATALOG_BY_ID.get(catId);
  let out = (pool === SPORTS_STATE.all && Array.isArray(SPORTS_STATE.mergedAll))
    ? SPORTS_STATE.mergedAll.slice()
    : mergeSportsCatalogPool(pool || []);
  if (catDef) {
    if (catDef.sportFilter) {
      const sf = catDef.sportFilter.toLowerCase();
      out = out.filter((ev) => {
        if (sf === 'combat sports') return ev.sport === 'MMA / Boxing' || ev.sport === 'Wrestling';
        return ev.sport.toLowerCase() === sf;
      });
    }
    if (catDef.kindFilter === 'highlights') {
      out = out.filter((ev) => ev.kind === 'highlights' || ev.statusLabel === 'Highlights');
    } else if (catDef.kindFilter === 'channels') {
      out = out.filter((ev) => isChannelEvent(ev));
    } else if (catId === 'sports-all') {
      if (opts.excludeHighlights) out = out.filter((ev) => ev.kind !== 'highlights' && ev.statusLabel !== 'Highlights');
      if (opts.excludeChannels) out = out.filter((ev) => !isChannelEvent(ev));
    }
  }
  out = filterSportsPool(out, opts);
  // In unified browses (non-search, non-channel-only), keep live match events ahead of 24/7 channels & highlights
  if (!opts.search && (!catDef || catDef.kindFilter === '')) {
    const bucketRank = (ev) => {
      if (ev.kind === 'highlights' || ev.statusLabel === 'Highlights') return 3;
      if (isChannelEvent(ev)) return 2;
      if (ev.isLive) return 0;
      return 1; // Upcoming
    };
    out.sort((a, b) => bucketRank(a) - bucketRank(b));
  }
  return out;
}

function toSportsMetaPreview(ev, origin) {
  const customCard = (origin && ev.cardQuery) ? `${origin}/sports-card.png?${ev.cardQuery}` : '';
  const rawPoster = customCard || ((ev.poster && !/cncverse/i.test(ev.poster)) ? ev.poster : (ev.fallbackLogo || ''));
  const poster = rawPoster || (origin ? `${origin}/poster.png` : '');
  const safePoster =
    poster && (poster.startsWith('http://') || /\.svg(?:\?|$)/i.test(poster)) && origin
      ? `${origin}/logo-proxy?u=${Buffer.from(poster).toString('base64url')}`
      : poster || (origin ? `${origin}/poster.png` : '');

  const provCount = Array.isArray(ev.matchedProviders) && ev.matchedProviders.length > 1
    ? ev.matchedProviders.length
    : 1;
  const descParts = [
    ev.eventName,
    ev.statusLabel,
    ev.timeDisplay,
    provCount > 1 ? `${provCount} Sources` : '',
  ].filter(Boolean);
  const genres = [
    ev.sport,
    ev.statusLabel,
    isChannelEvent(ev) ? '24/7 Channels' : '',
    provCount > 1 ? 'Multi-Source' : '',
  ].filter((v, i, a) => v && a.indexOf(v) === i);
  return {
    id: ev.id,
    type: 'tv',
    name: `${ev.statusEmoji} ${ev.title}`,
    poster: safePoster,
    posterShape: 'landscape',
    background: safePoster,
    genres,
    description: descParts.join(' · '),
    behaviorHints: {
      defaultVideoId: ev.id,
    },
  };
}

function getSportsDiagnostics() {
  const merged = Array.isArray(SPORTS_STATE.mergedAll)
    ? SPORTS_STATE.mergedAll
    : mergeSportsCatalogPool(SPORTS_STATE.all);
  const bySport = {};
  for (const ev of merged) {
    bySport[ev.sport] = (bySport[ev.sport] || 0) + 1;
  }
  return {
    total: SPORTS_STATE.all.length,
    unifiedTotal: merged.length,
    updatedAt: SPORTS_STATE.updatedAt ? new Date(SPORTS_STATE.updatedAt).toISOString() : null,
    lastMs: SPORTS_STATE.lastMs,
    lastErr: SPORTS_STATE.lastErr || null,
    source: SPORTS_STATE.source,
    counts: SPORTS_STATE.counts,
    bySport,
  };
}

module.exports = {
  UNIFIED_SPORTS_CATALOGS,
  UNIFIED_CATALOG_BY_ID,
  SPORTS_CATALOGS,
  SPORTS_GENRES,
  CATALOG_BY_ID,
  CATALOG_BY_SOURCE,
  SPORTS_CACHE_TTL_MS,
  decryptLivXow,
  decryptPlayFy,
  decryptPlayZTV,
  decryptSKTech,
  decryptSportzx,
  parsePipeLink,
  isTokenExpired,
  snapQuality,
  parseTsH264Resolution,
  probeHlsStatus,
  probeHlsMaxQuality,
  cleanSportsServerName,
  sportsEventsMatch,
  findMatchingSportsEvents,
  mergeSportsCatalogPool,
  isChannelEvent,
  filterUnifiedSportsCatalog,
  encodeSportsId,
  decodeSportsId,
  normalizeSportGenre,
  refreshFirebaseConfig,
  refreshSports,
  ensureSports,
  loadSportsCacheSync,
  filterSportsPool,
  toSportsMetaPreview,
  resolveSportsStreams,
  getSportsDiagnostics,
  getSportsState: () => SPORTS_STATE,
  parseSportsM3uText,
  SPORTS_M3U_FEEDS,
};
