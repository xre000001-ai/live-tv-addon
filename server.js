'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');
const proxyPool = require('./proxy_pool');
const segmentBuffer = require('./segment_buffer');
const dashHls = require('./dash_hls');
const sportsSources = require('./sports_sources');
const cardRenderer = require('./card_renderer');

const PORT = Number(process.env.PORT || 7000);
const VERSION = '1.5.1';
const PLAYLIST_URL = (process.env.LTV_PLAYLIST_URL || 'https://sxcce.dpdns.org/playlist.m3u').trim();
const JTV_PLAYLIST_URL = (process.env.LTV_JTV_URL || '').trim();
const JTV_NATIVE_URL = (process.env.LTV_JTV_NATIVE_URL || 'https://sxcce.dpdns.org/jtv.m3u').trim();
const JTV_SOURCES = [
  { tag: 'jstar', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/jstar.m3u', curated: true },
  { tag: 'zio', url: 'https://raw.githubusercontent.com/sportlive18/sportlink-update/refs/heads/main/zio.m3u', curated: true },
  { tag: 'z5', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/z5.m3u', curated: true },
  { tag: 'sony', url: 'https://raw.githubusercontent.com/sportlive18/Sportlink-wtf/refs/heads/main/sony.m3u', curated: true },
  { tag: 'jcinema', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/jcinema.m3u', curated: true },
  { tag: 'dishtv', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/dishtv.m3u', curated: true },
  { tag: 'sunxt', url: 'https://playlists-by-playztv.pages.dev/snxt' },
  { tag: 'tataplay-bd', url: 'https://hg-ht.pages.dev/asiiiisa-tv.m3u' },
  { tag: 'jiobd', url: 'https://m3u-tvb2.pages.dev/asia-s44.m3u' },
  { tag: 'ayna', url: 'https://aynaa.playztv.workers.dev/pl', ua: 'bc' },
  { tag: 'toffee-bd', url: 'https://raw.githubusercontent.com/sm-monirulislam/Toffee-Auto-Update/refs/heads/main/toffee_playlist.m3u' },
  { tag: 'tamasha-pz', url: 'https://playztv-ol-pl.deadxploit.workers.dev/?get-pl&id=tmatv-playztv.m3u', ua: 'mozila', curated: true },
  { tag: 'tapmad-pz', url: 'https://playztv-ol-pl.deadxploit.workers.dev/?get-pl&id=tapmadpkkonly', ua: 'mozila', curated: true },
  { tag: 'zee5-pz', url: 'https://playztv-ol-pl.deadxploit.workers.dev/?get-pl&id=z5.m3u', ua: 'mozila', curated: true },
  { tag: 'iptv-in', url: 'https://iptv-org.github.io/iptv/countries/in.m3u' },
  { tag: 'iptv-hin', url: 'https://iptv-org.github.io/iptv/languages/hin.m3u' },
  { tag: 'iptv-ben', url: 'https://iptv-org.github.io/iptv/languages/ben.m3u' },
  { tag: 'iptv-tam', url: 'https://iptv-org.github.io/iptv/languages/tam.m3u' },
  { tag: 'iptv-tel', url: 'https://iptv-org.github.io/iptv/languages/tel.m3u' },
  { tag: 'iptv-mal', url: 'https://iptv-org.github.io/iptv/languages/mal.m3u' },
  { tag: 'iptv-kan', url: 'https://iptv-org.github.io/iptv/languages/kan.m3u' },
  { tag: 'iptv-mar', url: 'https://iptv-org.github.io/iptv/languages/mar.m3u' },
  { tag: 'iptv-guj', url: 'https://iptv-org.github.io/iptv/languages/guj.m3u' },
  { tag: 'iptv-pan', url: 'https://iptv-org.github.io/iptv/languages/pan.m3u' },
  { tag: 'iptv-ori', url: 'https://iptv-org.github.io/iptv/languages/ori.m3u' },
  { tag: 'iptv-asm', url: 'https://iptv-org.github.io/iptv/languages/asm.m3u' },
  { tag: 'samsungtv', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/samsungtv.m3u', curated: true },
  { tag: 'suntv', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/suntv.m3u', curated: true },
  { tag: 'waves', url: 'https://raw.githubusercontent.com/alex4528y/m3u/refs/heads/main/waves.m3u', curated: true },
  { tag: 'smartplay', url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u', curated: true },
  { tag: 'ektv', url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u', curated: true },
  { tag: 'yupptvfast', url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u', curated: true },
  { tag: 'riptv', url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/riptv.m3u', curated: true },
];
const JTV_REFRESH_TTL_MS = Number(process.env.LTV_JTV_TTL || 60 * 60 * 1000);
const STREAM_BASE = (process.env.LTV_STREAM_BASE || 'https://sxcce.dpdns.org/live').replace(/\/+$/, '');
const JTV_STREAM_BASE = (process.env.LTV_JTV_STREAM_BASE || 'https://sxcce.dpdns.org/jtv').replace(/\/+$/, '');
const JTV_IN_PROXY = (process.env.LTV_IN_PROXY || '').trim();
const CACHE_TTL_MS = Number(process.env.LTV_CACHE_TTL || 20 * 60 * 1000);
const STALE_MS = Number(process.env.LTV_STALE_MS || 10 * 60 * 1000);
const PAGE_SIZE = 100;
const CACHE_FILE = path.join(__dirname, 'playlist_cache.json');
const JTV_CACHE_FILE = path.join(__dirname, 'jtv_playlist_cache.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const JTV_UA = 'OTT Navigator/1.7.1.4 (Linux;Android 13; en; 1fin92n)';

const CATEGORIES = [
  'Bangladesh',
  'India',
  'Pakistan',
  'Sri Lanka',
  'Sports & PPV',
  '24/7',
  'Movies & Drama',
  'News',
  'Kids',
  'Music',
  'United States',
  'United Kingdom',
  'Canada',
  'Australia & NZ',
  'Latin America',
  'Arabic',
  'Turkey',
  'Iran & Afghanistan',
  'Israel',
  'Africa',
  'France',
  'Germany',
  'Spain',
  'Italy',
  'Portugal',
  'Netherlands & Belgium',
  'Nordic',
  'Albania',
  'Ex-Yugoslavia',
  'Greece',
  'Poland',
  'Romania',
  'Russia & Ukraine',
  'Europe',
  'Asia & Middle East',
  'Other',
  'Adult (18+)',
];

const JTV_CATEGORIES = [
  'News',
  'Sports',
  'Entertainment',
  'Movies',
  'Music',
  'Kids',
  'Devotional',
  'Infotainment',
  'Comedy',
  'Lifestyle',
  'Business',
  'Educational',
  'Regional',
];

function ltvSlug(cat) {
  return String(cat || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';
}
const LIVETV_SLUG_MAP = Object.fromEntries(CATEGORIES.map((c) => ['live-tv-cat-' + ltvSlug(c), c]));
const JTV_SLUG_MAP = Object.fromEntries(JTV_CATEGORIES.map((c) => ['jiotv-cat-' + ltvSlug(c), c]));

// Tiny zero-dependency RGBA PNG generator for Stremio Android/TV/Desktop compatibility
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePng(w, h, pixelFn) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 4);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixelFn(x, y, w, h);
      const off = row + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildTvBadgePng(w, h) {
  const fx0 = Math.round(w * 0.28);
  const fx1 = Math.round(w * 0.72);
  const fy0 = Math.round(h * 0.24);
  const fy1 = Math.round(h * 0.76);
  const border = Math.max(4, Math.round(Math.min(w, h) * 0.04));
  const cx = w * 0.52;
  const cy = h * 0.5;
  const triH = Math.min(w, h) * 0.16;
  const triW = triH * 1.45;
  return makePng(w, h, (x, y) => {
    const u = x / w;
    const v = y / h;
    // Asura obsidian -> royal-purple subtle background gradient
    let r = Math.round(14 + 28 * u * v);
    let g = Math.round(14 + 8 * u);
    let b = Math.round(20 + 42 * (u * 0.6 + v * 0.4));
    // Crimson TV frame
    const inOuter = x >= fx0 && x <= fx1 && y >= fy0 && y <= fy1;
    const inInner = x >= fx0 + border && x <= fx1 - border && y >= fy0 + border && y <= fy1 - border;
    if (inOuter && !inInner) {
      r = 225; g = 29; b = 72;
    } else if (inInner) {
      r = 22; g = 21; b = 32;
    }
    // Gold play triangle centered inside screen
    const tx0 = cx - triW * 0.45;
    const tx1 = cx + triW * 0.55;
    if (x >= tx0 && x <= tx1) {
      const prog = (x - tx0) / (tx1 - tx0);
      const half = triH * (1 - prog);
      if (Math.abs(y - cy) <= half) {
        r = 251; g = 191; b = 36;
      }
    }
    return [r, g, b, 255];
  });
}

const POSTER_PNG = buildTvBadgePng(320, 180);
const LOGO_PNG = buildTvBadgePng(128, 128);

let STATE = {
  channels: [],
  byId: new Map(),
  byGenre: new Map(),
  updatedAt: 0,
  lastAttemptAt: 0,
  lastMs: 0,
  lastErr: '',
  source: 'none',
};
let REFRESH_IN_FLIGHT = null;

const DIAG = {
  req: 0,
  catalog: 0,
  search: 0,
  meta: 0,
  stream: 0,
  refreshOk: 0,
  refreshFail: 0,
};

function normalizeRawName(name) {
  return String(name || '')
    .replace(/\s*\|\s*/g, '| ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isBannerDivider(rawName) {
  const s = String(rawName || '').trim();
  if (!s) return true;
  // M3U divider/banner rows such as "✦●✦ FIFA WC-REPLAYS ✦●✦" or "✦●✦| CHRISTMAS |✦●✦"
  return /[✦●★▪■◆]{2,}/.test(s) || /^[✦●★▪■◆▶◀=*\s|-]{3,}$/.test(s);
}

let JTV_STATE = {
  channels: [],
  byId: new Map(),
  byGenre: new Map(),
  updatedAt: 0,
  lastAttemptAt: 0,
  lastMs: 0,
  lastErr: '',
  source: 'none',
};
let JTV_REFRESH_IN_FLIGHT = null;

function classifyGenres(name, groupTitle) {
  const raw = String(name || '').trim();
  const up = raw.toUpperCase();
  const gt = String(groupTitle || '').toUpperCase();
  const pm = up.match(/^([^|:]{1,24})\|/);
  const pre = pm ? pm[1].replace(/[✦●\s]+/g, ' ').trim() : '';
  const rest = pm ? up.slice(pm[0].length).trim() : up;

  if (pre === 'XXX' || /\b(XXX|PORN|BRAZZERS|EROTIC|MILF|BLOWJOB|18\+|ADULT \+18)\b/.test(up + ' ' + gt)) {
    return ['Adult (18+)'];
  }

  const genres = [];
  const add = (g) => { if (!genres.includes(g)) genres.push(g); };

  // Region / Country
  const isEuroPre = /^(FR|SW|DE|ES|AL|NL|DK|IT|GR|NO|EXYU|PL|PT|BE|FI|RO|RU|BG|CZ|HU|IE|AT|SRB|BIH|MK|UKR|HR|LV|LT|SI|CY|SK|GE|EE|MT|IC|FR-CAR|FR-REU|ESPAÑA|OL-|UEFA-|24\/7-FR|24\/7-GR|24\/7-PT|24\/7-ES|24\/7-DE|ARM)$/.test(pre);
  if (/^(BD|BANGLA)/.test(pre) || (!isEuroPre && /\b(BANGLADESH|BANGLA|SOMOY|JAMUNA|EKATTOR|ATN BANGLA|ATN NEWS|CHANNEL I|NTV BANGLA|GAZI TV|T SPORTS|TSPORTS|MAASRANGA|BOISHAKHI|DESH TV|DBC NEWS|INDEPENDENT TV|NAGORIK|NEXUS TV|EKUSHEY|MOHONA|SANGBAD)\b/.test(rest)) || (pre === 'BD' && /\b(RTV|GTV|MY TV)\b/.test(rest))) {
    add('Bangladesh');
  }
  if (/^(IN|ASIA-IN|UK-IN|24\/7-IN|24\/7 IN)$/.test(pre) || /\b(STAR PLUS|STAR SPORTS|SONY|ZEE|COLORS|AAJ TAK|ABP|JIO|HOTSTAR|SUN TV|VIJAY|GEMINI|ETV|SAB TV|B4U|NDTV|REPUBLIC|DOORDARSHAN|DD )\b/.test(rest)) {
    add('India');
  }
  if (/^(PK|VIP - PK|ASIA-PK|UK-PK)$/.test(pre) || /\b(ARY|GEO |HUM TV|PTV|SAMA|DUNYA|EXPRESS NEWS|BOL NEWS|PAKISTAN)\b/.test(rest)) {
    add('Pakistan');
  }
  if (/^(SL|LK|SRI LANKA)$/.test(pre) || /\b(SRI LANKA|HIRU TV|SIRASA|DERANA|RUPAVAHINI|SWARNAVAHINI|ITN SRI)\b/.test(rest)) {
    add('Sri Lanka');
  }
  if (/^(US|USA|USA-L|ASIA-US)$/.test(pre)) add('United States');
  if (/^(UK|OL-UK|UK-CA|UK-MY|UK-DSTV|UK-PK|UK-WAFCON)$/.test(pre)) add('United Kingdom');
  if (/^(CA|UK-CA)$/.test(pre)) add('Canada');
  if (/^(AU|ASIA-AU|NZ|OL-NZ|ASIA-NZ)$/.test(pre)) add('Australia & NZ');
  if (/^(AR|AR_NS|AR-SP|AR-KIDS|AR-WAFCON|24\/7-AR|24\/7 AR|EGY|IRAQ|KSA|UAE|JOR|LEB|SYR|PALES|KUW|YEMEN|LBY|SUDAN|BAHR|OMAN|QATAR|TUN|DZ|MA|MBC|OSN|ROT|ART|MYHD|SH|ISLAM|ARAB)/.test(pre)) {
    add('Arabic');
  }
  if (/^(TR|24\/7-TR)$/.test(pre)) add('Turkey');
  if (/^(IR|AFG)$/.test(pre)) add('Iran & Afghanistan');
  if (/^(IL)$/.test(pre)) add('Israel');
  if (/^(FR|FR-CAR|FR-REU|24\/7-FR)$/.test(pre)) add('France');
  if (/^(DE|AT|24\/7-DE)$/.test(pre)) add('Germany');
  if (/^(ES|ESPAÑA|24\/7-ES)$/.test(pre)) add('Spain');
  if (/^(IT)$/.test(pre)) add('Italy');
  if (/^(PT|24\/7-PT)$/.test(pre)) add('Portugal');
  if (/^(NL|BE)$/.test(pre)) add('Netherlands & Belgium');
  if (/^(SW|DK|NO|FI|IC)$/.test(pre)) add('Nordic');
  if (/^(AL)$/.test(pre)) add('Albania');
  if (/^(EXYU|SRB|BIH|MK|HR|SI|OL-SRB)$/.test(pre)) add('Ex-Yugoslavia');
  if (/^(GR|CY|24\/7-GR)$/.test(pre)) add('Greece');
  if (/^(PL)$/.test(pre)) add('Poland');
  if (/^(RO)$/.test(pre)) add('Romania');
  if (/^(RU|UKR|ARM)$/.test(pre)) add('Russia & Ukraine');
  if (/^(BG|CZ|HU|IE|MT|LV|LT|SK|EE|GE|OL-|UEFA-)/.test(pre)) {
    add('Europe');
  }
  if (/^(MX|BR|LATIN|LATINO|ARG|CO|UY|DO|CR|HT|CL|PE|EC|VE|HN|PA|BO|SV|PY|PUERTO|CINE|URUGUAY|EL SALVADOR|NIC|PANAMA|ARGENTINA|CAR)/.test(pre)) {
    add('Latin America');
  }
  if (/^(AF|AF-WAFCON|DSTV|SENEGAL|NIGERIA|GHANA|CAMEROON|ZA|SOMAL|ETHIOPIA|KENYA|TANZANIA|UGANDA|CONGO|GABON|MALI|COTEDIVOIRE|BENIN|BURKINAFASO|GUINEE|ZAMBIA|GAMBIA|MOZAMBIQUE|CAPEVERDE|TCHAD|TOGO|MALAWI|ANGOLA|DJIBOUTI|ROWANDA|ERITREA)/.test(pre)) {
    add('Africa');
  }
  if (/^(KU|MY|24\/7-MY|TH|ID|PH|CN|SG|KP|TW|AZE|KZ|JP|KH|VIETNAM|ASIA-)/.test(pre)) {
    add('Asia & Middle East');
  }

  // Topic tags (can overlap cleanly with Region)
  const sportsKw = /\b(PPV|FIFA|UEFA|WAFCON|CRICKET|WILLOW|ESPN|DAZN|BEIN SPORTS|SKY SPORTS|TNT SPORTS|BT SPORT|NBA|NFL|NHL|MLB|UFC|WWE|F1|MOTOGP|SPORTS?|FOX SPORTS|CBS SPORTS|EUROSPORT|SUPERSPORT|T SPORTS|TSPORTS|PTV SPORTS|TEN SPORTS|STAR SPORTS|SONY TEN|GOLF|TENNIS)\b/;
  if (/^(PPV|AR-SP|ASIA-PPV|BEIN|TOD|UEFA|AF-WAFCON|UK-WAFCON|AR-WAFCON)$/.test(pre) || sportsKw.test(up)) {
    add('Sports & PPV');
  }
  if (/^24\/7/.test(pre) || /\b24\/7\b/.test(up)) add('24/7');
  if (/^(KIDS|AR-KIDS)/.test(pre) || /\b(CARTOON|NICKELODEON|NICK JR|DISNEY|BOOMERANG|CBEEBIES|POGO|HUNGAMA|BABY TV|KIDS|NICKTOONS|SONIC|CN )\b/.test(up)) {
    add('Kids');
  }
  if (/^(MUSIC)/.test(pre) || /\b(MTV|VH1|MUSIC|9XM|B4U MUSIC|MASTIII|SANGEET)\b/.test(up)) {
    add('Music');
  }
  if (/^(MOVIES|ENTER|CINE)/.test(pre) || /\b(HBO|CINEMAX|SHOWTIME|STARZ|MOVIES?|CINEMA|AMC|TCM|HALLMARK|SYFY|FX|SONY MAX|ZEE CINEMA|STAR GOLD|COLORS CINEPLEX)\b/.test(up)) {
    add('Movies & Drama');
  }
  if (/\b(NEWS|CNN|BBC NEWS|BBC WORLD|AL JAZEERA|FOX NEWS|MSNBC|CNBC|BLOOMBERG|SKY NEWS|DW|FRANCE 24|SOMOY|JAMUNA|EKATTOR|ATN NEWS|DBC NEWS|INDEPENDENT|AAJ TAK|ABP NEWS|NDTV|GEO NEWS|ARY NEWS)\b/.test(up)) {
    add('News');
  }

  if (!genres.length) add('Other');
  return genres;
}

function cleanDisplayTitle(rawName) {
  let s = normalizeRawName(rawName);
  // Strip raw country/group prefix (e.g., "BD| SOMOY NEWS TV HD" -> "SOMOY NEWS TV HD")
  s = s.replace(/^[^|:]{1,24}\|\s*/, '').trim() || s;
  s = s.replace(/^[✦●★▪■◆\s]+|[✦●★▪■◆\s]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  return s || 'Live TV Channel';
}

function cleanCardTitle(rawName) {
  let s = cleanDisplayTitle(rawName);
  s = s
    .replace(/(?:\s*\((?:2160p|1440p|1080p|720p|576p|480p|360p|240p|4K|UHD|FHD|HD|SD)\)|\s*\[[^\]]+\])+/gi, '')
    .replace(/\s+\b(?:2160p|1440p|1080p|720p|4K|UHD|FHD)\b(?:\s*$)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s || cleanDisplayTitle(rawName);
}

function detectCardQuality(rawName) {
  const up = String(rawName || '').toUpperCase();
  if (/\b(?:2160P?|4K|UHD)\b/.test(up)) return '2160';
  if (/\b(?:1440P?|QHD)\b/.test(up)) return '1440';
  if (/\b(?:1080P?|FHD)\b/.test(up)) return '1080';
  if (/\b720P\b/.test(up)) return '720';
  if (/\b480P\b/.test(up)) return '480';
  if (/\b360P\b/.test(up)) return '360';
  return 'Auto';
}

function inferLanguage(ch) {
  const up = String(ch.name || '').toUpperCase();
  const pm = up.match(/^([^|:]{1,24})\|/);
  const pre = pm ? pm[1].trim() : '';

  if (/\b(HINDI)\b/.test(up)) return 'Hindi';
  if (/\b(BANGLA|BENGALI)\b/.test(up)) return 'Bengali';
  if (/\b(TAMIL)\b/.test(up)) return 'Tamil';
  if (/\b(TELUGU)\b/.test(up)) return 'Telugu';
  if (/\b(MALAYALAM)\b/.test(up)) return 'Malayalam';
  if (/\b(KANNADA)\b/.test(up)) return 'Kannada';
  if (/\b(MARATHI)\b/.test(up)) return 'Marathi';
  if (/\b(PUNJABI)\b/.test(up)) return 'Punjabi';
  if (/\b(GUJARATI)\b/.test(up)) return 'Gujarati';
  if (/\b(ODIA|ORIYA)\b/.test(up)) return 'Odia';
  if (/\b(URDU)\b/.test(up)) return 'Urdu';
  if (/\b(ENGLISH)\b/.test(up)) return 'English';
  if (/\b(ARABIC)\b/.test(up)) return 'Arabic';
  if (/\b(FRENCH)\b/.test(up)) return 'French';
  if (/\b(SPANISH)\b/.test(up)) return 'Spanish';
  if (/\b(PORTUGUESE)\b/.test(up)) return 'Portuguese';
  if (/\b(GERMAN)\b/.test(up)) return 'German';
  if (/\b(ITALIAN)\b/.test(up)) return 'Italian';
  if (/\b(TURKISH)\b/.test(up)) return 'Turkish';
  if (/\b(RUSSIAN)\b/.test(up)) return 'Russian';

  if (ch.genres.includes('Bangladesh')) return 'Bengali';
  if (ch.genres.includes('Pakistan')) return 'Urdu';
  if (ch.genres.includes('India')) return 'Hindi';
  if (ch.genres.includes('Arabic')) return 'Arabic';
  if (/^BR/.test(pre)) return 'Portuguese';
  if (ch.genres.includes('Latin America')) return 'Spanish';
  if (/^FR/.test(pre)) return 'French';
  if (/^DE/.test(pre)) return 'German';
  if (/^IT/.test(pre)) return 'Italian';
  if (/^ES/.test(pre)) return 'Spanish';
  if (/^PT/.test(pre)) return 'Portuguese';
  if (/^TR/.test(pre)) return 'Turkish';
  if (/^RU/.test(pre)) return 'Russian';
  if (ch.genres.some((g) => ['United States', 'United Kingdom', 'Canada', 'Australia & NZ'].includes(g))) {
    return 'English';
  }
  return '';
}

function buildCardHeaders(ch) {
  const hdrs = Object.assign({}, (ch && ch.headers && typeof ch.headers === 'object') ? ch.headers : {});
  if (ch && ch.referer && !hdrs.Referer && !hdrs.referer) hdrs.Referer = ch.referer;
  if (ch && ch.ua && !hdrs['User-Agent'] && !hdrs['user-agent']) hdrs['User-Agent'] = ch.ua;
  return hdrs;
}

function buildStreamCard(ch, opt = {}) {
  const labelQ = detectCardQuality(ch.name);
  const q = opt.probedQ || labelQ;
  const title = cleanCardTitle(ch.name);
  const lang = ch.lang || inferLanguage(ch);
  const tag = ch.genres[0] || (ch.isJtv ? 'JioTV+' : 'ClownTV');
  const bits = [];
  if (lang) bits.push(lang);
  if (tag && tag !== 'Other' && tag.toLowerCase() !== lang.toLowerCase()) bits.push(tag);
  if (!bits.length) bits.push(ch.isJtv ? 'JioTV+' : 'ClownTV');

  const srcName = (opt.sourceLabel) || (ch.isJtv ? 'JioTV+' : 'ClownTV');
  let streamUrl = opt.overrideUrl || ch.url;
  let viaTag = opt.viaTag || 'Direct';
  let hasRelay = false;
  let cardLabel = opt.badge || `\u25a5 ${q} \u25a5`;

  if (ch.isJtv && !opt.overrideUrl) {
    const px = String(opt.jtvpx || JTV_IN_PROXY || '').trim();
    if (px && opt.origin) {
      const m = ch.id.match(/^jtv:(\d+)$/);
      const relayPath = m ? `/jtv-relay/${m[1]}.m3u8` : `/jtv-relay/live.m3u8`;
      const sp = new URLSearchParams();
      if (!m) sp.set('u', ch.url);
      if (opt.jtvpx) sp.set('jtvpx', opt.jtvpx);
      const qs = sp.toString();
      streamUrl = `${opt.origin}${relayPath}${qs ? '?' + qs : ''}`;
      viaTag = 'IN Relay';
      hasRelay = true;
    }
  }

  // Exact Phoenix / Vidy card format:
  // name: "▥ <Q> ▥"
  // title === description: "⧉ <Title> |\n ⌘ <Source> ⌗ <Audio · Category>" (+ " • <IN Relay|Direct>" only when relay mode is active)
  const srvSuffix = (opt.showVia || hasRelay) ? ` \u2022 ${viaTag}` : '';
  const cardText = `\u29c9 ${title} |\n \u2318 ${srcName} \u2317 ${bits.join(' \u00b7 ')}${srvSuffix}`;
  const slug = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'live';

  const cardHdrs = opt.omitProxyHeaders ? {} : buildCardHeaders(ch);
  const hasHdrs = Object.keys(cardHdrs).length > 0;

  const card = {
    name: cardLabel,
    title: cardText,
    description: cardText,
    url: streamUrl,
    bingeGroup: `${ch.isJtv ? 'jtv' : 'ltv'}|${slug}`,
    behaviorHints: {
      notWebReady: hasHdrs || /^http:\/\//i.test(streamUrl),
      filename: ch.isJtv ? 'jiotv.m3u8' : 'clowntv.m3u8',
    },
  };
  if (hasHdrs) {
    if (!cardHdrs['User-Agent'] && !cardHdrs['user-agent']) cardHdrs['User-Agent'] = ch.isJtv ? JTV_UA : UA;
    card.headers = cardHdrs;
    card.behaviorHints.proxyHeaders = { request: cardHdrs };
  }
  return card;
}

function buildStreamCards(ch, opt = {}) {
  const origin = opt.origin || '';
  if (!ch.isJtv) {
    return [buildStreamCard(ch, opt)];
  }

  const px = String(opt.jtvpx || JTV_IN_PROXY || '').trim();
  if (px && origin) {
    const relayCard = buildStreamCard(ch, Object.assign({}, opt, { showVia: true, omitProxyHeaders: true }));
    const directCard = buildStreamCard(ch, Object.assign({}, opt, {
      overrideUrl: ch.url,
      viaTag: 'Direct',
      showVia: true,
    }));
    return [relayCard, directCard];
  }

  return [buildStreamCard(ch, opt)];
}

async function resolveOneStreamItem(ch, item, opt = {}) {
  const origin = opt.origin || '';
  const hdrs = buildCardHeaders(item);
  if (!hdrs['User-Agent'] && !hdrs['user-agent']) hdrs['User-Agent'] = ch.isJtv ? JTV_UA : UA;
  const itemCh = Object.assign({}, ch, {
    url: item.url,
    referer: item.referer || '',
    ua: item.ua || '',
    headers: item.headers || {},
    clearKey: item.clearKey || '',
    licUrl: item.licUrl || '',
  });
  const srcSuffix = item.sourceTag ? ` (${item.sourceTag})` : '';
  const isMpd = /\.mpd(?:\?|$)/i.test(item.url);

  if (isMpd) {
    const mpdSt = await dashHls.probeMpdStatus(item.url, hdrs, 2200, { tryInOn403: true, waitIfEmpty: false, singleWave: true });
    const isTransientGeoMpd = mpdSt.dead && !mpdSt.preLive && (item.clearKey || item.licUrl) &&
      (proxyPool.isGeoHttpStatus(mpdSt.status) || mpdSt.status === 0) && proxyPool.POOL.in.length > 0;
    if (mpdSt.dead && !mpdSt.preLive && !isTransientGeoMpd) {
      if (opt._stats) opt._stats.dead++;
      return [];
    }
    const probedQ = mpdSt.maxH ? `${mpdSt.maxH >= 2000 ? '2160' : mpdSt.maxH >= 1350 ? '1440' : mpdSt.maxH >= 900 ? '1080' : mpdSt.maxH >= 600 ? '720' : mpdSt.maxH >= 420 ? '480' : '360'}` : '';
    if (origin) {
      const useIn = !!(mpdSt.viaInProxy || isTransientGeoMpd || /sxcce\.dpdns\.org\/jtv\//i.test(item.url));
      const dashUrl = dashHls.buildDashHlsMasterUrl(
        origin,
        item.url,
        item.clearKey || item.licUrl || '',
        hdrs,
        {
          licenseUrl: item.licUrl || '',
          useIn,
          px: mpdSt.inPx || '',
        }
      );
      const viaBits = [];
      if (useIn) viaBits.push('IN Proxy');
      viaBits.push('Buffered');
      if (mpdSt.preLive) viaBits.push('Pre-Live');
      const card = buildStreamCard(itemCh, Object.assign({}, opt, {
        probedQ,
        overrideUrl: dashUrl,
        viaTag: viaBits.join(' \u00b7 ') + srcSuffix,
        showVia: true,
        omitProxyHeaders: true,
      }));
      // Rank Direct ClearKey MPDs first (tier 0), but keep IN-proxied ClearKey MPDs (tier 3) below fast working HLS!
      card._tier = (mpdSt.preLive || isTransientGeoMpd) ? 4 : (useIn ? 3 : 0);
      card._isClearKey = !!(item.clearKey || item.licUrl || isMpd);
      card._isProxy = !!useIn;
      return [card];
    }
    const rawDashCard = buildStreamCard(itemCh, Object.assign({}, opt, { probedQ, viaTag: 'DASH' + srcSuffix, showVia: !!srcSuffix }));
    rawDashCard._isClearKey = !!(item.clearKey || item.licUrl || isMpd);
    return [rawDashCard];
  }

  let probedQ = '';
  let directOk = false;
  let directGeoBlocked = false;
  let directRateLimited = false;
  let directDead = false;
  const isGeoHost = !!(item.url && /(?:sxcce\.dpdns\.org|jiotv|jio\.com|slivcdn|sonyliv|hotstar|fancode|sunnxt|zee5|tapmad|tamasha|toffee|ayna|akamaized)/i.test(item.url));
  const isSxcceHost = !!(item.url && /sxcce\.dpdns\.org/i.test(item.url));
  const isSxcceJtv = !!(item.url && /sxcce\.dpdns\.org\/jtv\//i.test(item.url));
  const hasAlt = Array.isArray(ch.altStreams) && ch.altStreams.length > 0;

  if (ch.isJtv && isSxcceJtv) {
    // sxcce.dpdns.org/jtv/* segments always live on Jio CDN (HTTP 451 outside IN); skip wasted direct segment timeout!
    directGeoBlocked = true;
  } else if (detectCardQuality(ch.name) === 'Auto' || ch.isJtv || isSxcceHost || hasAlt) {
    const probeMs = (ch.isJtv || isSxcceHost || isGeoHost) ? 2600 : 1800;
    const hSt = await sportsSources.probeHlsStatus(item.url, hdrs, probeMs);
    probedQ = hSt.q || '';
    directOk = !!hSt.ok;
    directGeoBlocked = !!hSt.maybeGeo;
    directDead = !!(hSt.dead && !hSt.maybeGeo);
    directRateLimited = (hSt.status === 429);
    if (ch.isJtv && isSxcceHost && !directOk && !directDead) {
      directGeoBlocked = true;
    }
  }
  if (directDead && opt._stats) opt._stats.dead++;

  const out = [];
  const hasCustomHdrs = Object.keys(item.headers || {}).length > 0 || !!item.referer || !!item.ua;

  if (directGeoBlocked && origin) {
    const hB64 = Buffer.from(JSON.stringify(hdrs), 'utf8').toString('base64url');
    if (proxyPool.POOL.in.length > 0) {
      if (ch.isJtv && !hasCustomHdrs && !isSxcceHost) {
        const m = ch.id.match(/^jtv:(\d+)$/);
        const tokenUrl = m
          ? `${origin}/jtv-token/${m[1]}.m3u8`
          : `${origin}/jtv-token/sub?${new URLSearchParams({ u: item.url }).toString()}`;
        proxyPool.resolveTokenM3u8(item.url, {
          origin,
          subEndpoint: '/jtv-token/sub',
          relaySegEndpoint: '/jtv-relay/seg',
          cacheSegEndpoint: '/jtv-cache/seg',
          ua: hdrs['User-Agent'] || JTV_UA,
          preferIn: true,
          prefetch: true,
        }).catch(() => {});
        const c = buildStreamCard(itemCh, Object.assign({}, opt, {
          probedQ,
          overrideUrl: tokenUrl,
          viaTag: 'IN Proxy' + srcSuffix,
          showVia: true,
          omitProxyHeaders: true,
        }));
        c._tier = 1;
        c._isProxy = true;
        out.push(c);
      } else {
        const inSt = await proxyPool.resolveGeoHlsViaInPool(item.url, hdrs, {
          origin,
          hB64,
          timeoutMs: 3600,
          waitIfEmpty: false,
          prefetch: false,
          skipSegProbe: true,
          singleWave: true,
        });
        if (inSt && inSt.ok) {
          // Pre-buffer master + top 1080p variant + live-edge segments into RAM right now so Play starts at 0ms!
          const bStats = segmentBuffer.getStats ? segmentBuffer.getStats() : { inflight: 0 };
          if ((bStats.inflight || 0) < 6) {
            proxyPool.resolveGeoHlsViaInPool(item.url, hdrs, {
              origin,
              hB64,
              preferredPx: inSt.px || '',
              timeoutMs: 6000,
              waitIfEmpty: false,
              prefetch: true,
              skipSegProbe: true,
            }).catch(() => {});
          }
          const sp = new URLSearchParams({ u: item.url, h: hB64 });
          if (inSt.px) sp.set('px', inSt.px);
          const c = buildStreamCard(itemCh, Object.assign({}, opt, {
            probedQ: inSt.q || probedQ,
            overrideUrl: `${origin}/in-proxy/hls?${sp.toString()}`,
            viaTag: 'IN Proxy' + srcSuffix,
            showVia: true,
            omitProxyHeaders: true,
          }));
          c._tier = 1;
          c._isProxy = true;
          out.push(c);
        } else if (ch.isJtv && isSxcceHost && !(inSt && inSt.dead)) {
          const sp = new URLSearchParams({ u: item.url, h: hB64 });
          const c = buildStreamCard(itemCh, Object.assign({}, opt, {
            probedQ,
            overrideUrl: `${origin}/in-proxy/hls?${sp.toString()}`,
            viaTag: 'IN Proxy' + srcSuffix,
            showVia: true,
            omitProxyHeaders: true,
          }));
          c._tier = 2;
          c._isProxy = true;
          out.push(c);
        }
      }
    }
    if (!out.length && proxyPool.POOL.global.length > 0) {
      const glbSt = await proxyPool.resolveGeoHlsViaGlobalPool(item.url, hdrs, {
        origin,
        hB64,
        timeoutMs: 3600,
        waitIfEmpty: false,
        prefetch: false,
        skipSegProbe: true,
        singleWave: true,
      });
      if (glbSt && glbSt.ok) {
        const sp = new URLSearchParams({ u: item.url, h: hB64 });
        if (glbSt.px) sp.set('px', glbSt.px);
        const c = buildStreamCard(itemCh, Object.assign({}, opt, {
          probedQ: glbSt.q || probedQ,
          overrideUrl: `${origin}/global-proxy/hls?${sp.toString()}`,
          viaTag: 'Geo Proxy' + srcSuffix,
          showVia: true,
          omitProxyHeaders: true,
        }));
        c._tier = 2;
        c._isProxy = true;
        out.push(c);
      }
    }
  }

  const isSxcceLivePath = !!(item.url && /sxcce\.dpdns\.org\/live\//i.test(item.url));
  const hB64Common = Buffer.from(JSON.stringify(hdrs), 'utf8').toString('base64url');

  if (!directDead && !directGeoBlocked) {
    const cards = buildStreamCards(itemCh, Object.assign({}, opt, {
      probedQ,
      viaTag: 'Direct' + srcSuffix,
      showVia: !!(ch.isJtv || srcSuffix || hasAlt),
    }));
    for (const c of cards) {
      c._tier = directRateLimited ? 1 : 0;
      c._isDirect = true;
      c._isProxy = !!(opt.jtvpx || JTV_IN_PROXY);
      out.push(c);
    }
  }

  if (!directDead && !directGeoBlocked && origin && !opt.jtvpx && !JTV_IN_PROXY) {
    if (ch.isJtv) {
      const mJ = ch.id.match(/^jtv:(\d+)$/);
      const bufUrl = (mJ && !hasCustomHdrs && !isSxcceHost)
        ? `${origin}/jtv-token/${mJ[1]}.m3u8`
        : `${origin}/ltv-token/sub?${new URLSearchParams({ u: item.url, ...(hasCustomHdrs ? { h: hB64Common } : {}) }).toString()}`;
      const bufCard = buildStreamCard(itemCh, Object.assign({}, opt, {
        probedQ,
        overrideUrl: bufUrl,
        viaTag: 'Buffered' + srcSuffix,
        showVia: true,
        omitProxyHeaders: true,
      }));
      bufCard._tier = 1;
      bufCard._isProxy = true;
      out.push(bufCard);

      if (!isSxcceLivePath && proxyPool.POOL.in.length > 0) {
        const inPxUrl = `${origin}/in-proxy/hls?${new URLSearchParams({ u: item.url, h: hB64Common }).toString()}`;
        const inCard = buildStreamCard(itemCh, Object.assign({}, opt, {
          probedQ,
          overrideUrl: inPxUrl,
          viaTag: 'IN Proxy \u00b7 Buffered' + srcSuffix,
          showVia: true,
          omitProxyHeaders: true,
        }));
        inCard._tier = 2;
        inCard._isProxy = true;
        out.push(inCard);
      }
    } else {
      const mL = ch.id.match(/^ltv:(\d+)$/);
      const tokenUrl = mL
        ? `${origin}/ltv-token/${mL[1]}.m3u8`
        : `${origin}/ltv-token/sub?${new URLSearchParams({ u: item.url, ...(hasCustomHdrs ? { h: hB64Common } : {}) }).toString()}`;
      const bufCard = buildStreamCard(itemCh, Object.assign({}, opt, {
        probedQ,
        overrideUrl: tokenUrl,
        viaTag: 'Buffered' + srcSuffix,
        showVia: true,
        omitProxyHeaders: true,
      }));
      bufCard._tier = (directRateLimited || directGeoBlocked) ? 0 : 2;
      bufCard._isProxy = true;
      out.push(bufCard);
    }
  }

  return out;
}

async function buildStreamCardsAsync(ch, opt = {}) {
  if (!ch || !ch.url) return [];
  const items = [{
    url: ch.url,
    referer: ch.referer || '',
    ua: ch.ua || '',
    headers: ch.headers || {},
    clearKey: ch.clearKey || '',
    licUrl: ch.licUrl || '',
    sourceTag: ch.sourceTag || '',
  }];
  if (Array.isArray(ch.altStreams)) {
    for (const alt of ch.altStreams.slice(0, 4)) {
      if (alt && alt.url && !items.some((x) => x.url === alt.url)) items.push(alt);
    }
  }
  const withTimeout = (p, ms) => Promise.race([
    p,
    new Promise((resolve) => {
      const t = setTimeout(() => resolve([]), ms);
      if (t.unref) t.unref();
    }),
  ]);
  const itemStats = { dead: 0 };
  const itemOpt = Object.assign({}, opt, { _stats: itemStats });
  const batches = await Promise.all(items.map((it) => withTimeout(resolveOneStreamItem(ch, it, itemOpt).catch(() => []), 9000)));
  let flat = [].concat(...batches).filter(Boolean);
  if (ch.isJtv) {
    if (flat.some((c) => !c._isClearKey)) {
      flat = flat.filter((c) => !c._isClearKey);
    }
  }
  const qRank = (card) => {
    const m = String(card && card.name || '').match(/(\d{3,4})/);
    return m ? Number(m[1]) : 0;
  };
  flat.sort((a, b) => ((a._tier || 0) - (b._tier || 0)) || (qRank(b) - qRank(a)));
  const seen = new Set();
  const deduped = [];
  let sawDirect = false;
  for (const c of flat) {
    if (seen.has(c.url)) continue;
    if (ch.isJtv && c._isDirect) {
      if (sawDirect) continue;
      sawDirect = true;
    }
    seen.add(c.url);
    const { _tier, _isClearKey, _isProxy, _isDirect, ...clean } = c;
    deduped.push(clean);
  }
  if (!deduped.length && !itemStats.dead && !/\.mpd(?:\?|$)/i.test(ch.url)) {
    return buildStreamCards(ch, opt);
  }
  return deduped;
}

const LOGO_PROXY_CACHE = new Map();
const LOGO_PROXY_TTL_MS = 60 * 60 * 1000;
const LOGO_PROXY_MAX = 250;
const LOGO_PROXY_MAX_ITEM_BYTES = 512 * 1024;
const LOGO_PROXY_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
let LOGO_PROXY_BYTES = 0;

function normalizeLogoUrl(rawLogo) {
  let u = String(rawLogo || '').trim();
  if (!/^https?:\/\//i.test(u)) return '';
  // Reject webpage links that aren't direct image files (e.g. ibb.co/abc, imgur.com/abc)
  if (/^https?:\/\/(?:www\.)?(?:ibb\.co|imgur\.com)\/[^/]+$/i.test(u)) return '';
  // Reject known-dead placeholder LOGO_HD/image.png paths on streamready
  if (/xstreamcp-assets-msp\.streamready\.in\/assets\/LIVETV\/LIVECHANNEL\/LIVETV_LIVETVCHANNEL_[^/]+\/images\/LOGO_HD\/image\.png$/i.test(u)) return '';
  u = u.replace(/ /g, '%20');
  return u;
}

function logoNormKey(name) {
  return cleanDisplayTitle(name)
    .replace(/(?:\s*\((?:2160p|1080p|720p|576p|480p|360p|240p|4K|FHD|HD|SD)\)|\s*\[[^\]]+\])+/gi, '')
    .replace(/\b(?:FHD|UHD|4K|HD|SD)\b/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function enrichMissingLogos(targetChannels, extraRefChannels = []) {
  const logoMap = new Map();
  const addRef = (ch) => {
    if (!ch || !ch.logo || !ch.logo.startsWith('https://')) return;
    if (/\.svg(?:\?|$)/i.test(ch.logo)) return;
    const k = logoNormKey(ch.name);
    if (k && !logoMap.has(k)) logoMap.set(k, ch.logo);
  };
  for (const ch of targetChannels) addRef(ch);
  for (const ch of extraRefChannels) addRef(ch);

  let matched = 0;
  for (const ch of targetChannels) {
    if (ch.logo && ch.logo.startsWith('https://')) continue;
    const k = logoNormKey(ch.name);
    const hit = k ? logoMap.get(k) : '';
    if (hit) {
      ch.logo = hit;
      matched++;
    }
  }
  return matched;
}

function resolveChannelPoster(ch, origin) {
  const logo = String((ch && ch.logo) || '').trim();
  if (!logo) return (origin || '') + '/poster.png';
  if (logo.startsWith('http://') || /\.svg(?:\?|$)/i.test(logo)) {
    const b64 = Buffer.from(logo).toString('base64url');
    return (origin || '') + '/logo-proxy?u=' + b64;
  }
  return logo;
}

function isValidRasterImage(buf, ct) {
  if (!buf || buf.length < 12) return '';
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  // WebP
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (/^image\/(png|jpe?g|webp|gif|bmp|x-icon)$/i.test(String(ct || '').split(';')[0].trim())) {
    return String(ct).split(';')[0].trim();
  }
  return '';
}

function extractExtinfName(line) {
  const s = String(line || '');
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && s[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      return s.slice(i + 1);
    }
  }
  return '';
}

function parsePlaylist(m3uText) {
  const lines = String(m3uText || '').split(/\r?\n/);
  const channels = [];
  const byId = new Map();
  const byGenre = new Map();
  for (const cat of CATEGORIES) byGenre.set(cat, []);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF')) continue;

    // Find next non-empty, non-comment URL line
    let url = '';
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) continue;
      url = next;
      i = j;
      break;
    }
    if (!/^https?:\/\//i.test(url)) continue;

    const rawName = normalizeRawName(extractExtinfName(line) || 'Live Channel');
    if (isBannerDivider(rawName)) continue;

    const logoM = line.match(/tvg-logo="([^"]*)"/i);
    const groupM = line.match(/group-title="([^"]*)"/i);
    const logo = normalizeLogoUrl(logoM ? logoM[1] : '');
    const genres = classifyGenres(rawName, groupM ? groupM[1] : '');

    const liveM = url.match(/\/live\/([A-Za-z0-9_-]+)\.m3u8(?:\?.*)?$/i);
    const id = liveM ? ('ltv:' + liveM[1]) : ('ltv:u:' + Buffer.from(url).toString('base64url'));
    if (byId.has(id)) continue;

    const norm = rawName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const ch = {
      id,
      name: rawName,
      norm,
      url,
      logo,
      genres,
    };
    channels.push(ch);
    byId.set(id, ch);
    for (const g of genres) {
      const arr = byGenre.get(g);
      if (arr) arr.push(ch);
    }
  }

  // Prioritize native country-prefixed channels at the top of Bangladesh/India/Pakistan
  const prioritize = (genre, re) => {
    const arr = byGenre.get(genre);
    if (!arr || arr.length < 2) return;
    arr.sort((a, b) => (re.test(b.name) ? 1 : 0) - (re.test(a.name) ? 1 : 0));
  };
  prioritize('Bangladesh', /^BD\|/i);
  prioritize('India', /^(?:IN|ASIA-IN)\|/i);
  prioritize('Pakistan', /^(?:PK|VIP - PK)\|/i);

  return { channels, byId, byGenre };
}

function mapJtvGenre(rawGroup, rawName) {
  const parts = String(rawGroup || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
  for (const p of parts) {
    if (JTV_CATEGORIES.includes(p)) return p;
    const low = p.toLowerCase();
    if (/\bbusiness\b/.test(low)) return 'Business';
    if (/\b(religious|devotional|spiritual|darshan)\b/.test(low)) return 'Devotional';
    if (/\b(documentary|science|infotainment|wild|animal)\b/.test(low)) return 'Infotainment';
    if (/\b(education|educational)\b/.test(low)) return 'Educational';
    if (/\b(animation|kids)\b/.test(low)) return 'Kids';
    if (/\b(cooking|travel|outdoor|culture|weather|lifestyle)\b/.test(low)) return 'Lifestyle';
    if (/\b(legislative|news)\b/.test(low)) return 'News';
    if (/\b(movies|movie|cinema)\b/.test(low)) return 'Movies';
    if (/\bmusic\b/.test(low)) return 'Music';
    if (/\bsports?\b/.test(low)) return 'Sports';
    if (/\bcomedy\b/.test(low)) return 'Comedy';
    if (/\b(regional|local|odiya|odia|dd channels|national channels|urdu channels)\b/.test(low)) return 'Regional';
    if (/\b(general|family|classic|entertainment)\b/.test(low)) return 'Entertainment';
  }
  const up = String(rawName || '').toUpperCase();
  if (/\b(SPORT|SPORTS ?18|CRICKET|WILLOW|TEN \d|SONY TEN|STAR SPORTS|EUROSPORT|DD SPORTS|JIO EVENTS|HUB SPORTS|KABBADI|KABADDI)\b/.test(up)) return 'Sports';
  if (/\b(NEWS|AAJ TAK|NDTV|ABP|WION|REPUBLIC|TIMES NOW|CNBC|MIRROR NOW|24 GHANTA|TAAS|KALAK|SANSAD|DD INDIA|TV9|ZEE BUSINESS)\b/.test(up)) return 'News';
  if (/\b(MOVIE|CINEMA|CINEPLEX|MAX|FILMY|B4U MOVIES|B4U KADAK|GOLDMINES|STAR GOLD|UTSAV MOVIES|KTV|PIX|FLIX|PICTURES|JALSHA MOVIES|THIRAI|TALKIES)\b/.test(up)) return 'Movies';
  if (/\b(MUSIC|9XM|9X |MASTII|ZING|MH1|B4U MUSIC|MTV|SANGEET|YRF MUSIC)\b/.test(up)) return 'Music';
  if (/\b(KIDS|CARTOON|POGO|YAY|SONIC|NICK|DISNEY|HUNGAMA|CHINTU|KOCHU|BABY TV)\b/.test(up)) return 'Kids';
  if (/\b(DEVOTIONAL|SPIRITUAL|AASTHA|SANSKAR|BHAKTI|SHUBH|DIVYA|VEDIC|PEACE OF MIND|OM SHANTI|GURBANI|JINVANI|SATSANG|ARIHANT|ISHWAR|HARVEST|HAREKRSNA|KRISHNA VANI)\b/.test(up)) return 'Devotional';
  if (/\b(DISCOVERY|ANIMAL PLANET|HISTORY|NAT GEO|TLC|BBC EARTH|EPIC|DOCUBAY|TRAVEL XP)\b/.test(up)) return 'Infotainment';
  if (/\b(COMEDY|SAB|SIRIPPOLI|TADKA)\b/.test(up)) return 'Comedy';
  if (/\b(FOOD|GOOD TIMES)\b/.test(up)) return 'Lifestyle';
  if (/\b(DD |DOORDARSHAN)\b/.test(up)) return 'Regional';
  return 'Entertainment';
}

const JTV_LANG_MAP = {
  hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi',
  bn: 'Bengali', ben: 'Bengali', bangla: 'Bengali', bengali: 'Bengali',
  ta: 'Tamil', tam: 'Tamil', tamil: 'Tamil',
  te: 'Telugu', tel: 'Telugu', telugu: 'Telugu',
  ml: 'Malayalam', mal: 'Malayalam', malayalam: 'Malayalam',
  kn: 'Kannada', kan: 'Kannada', kannada: 'Kannada',
  mr: 'Marathi', mar: 'Marathi', marathi: 'Marathi',
  gu: 'Gujarati', guj: 'Gujarati', gujarati: 'Gujarati',
  pa: 'Punjabi', pan: 'Punjabi', punjabi: 'Punjabi',
  or: 'Odia', ori: 'Odia', odia: 'Odia', oriya: 'Odia',
  as: 'Assamese', asm: 'Assamese', assamese: 'Assamese',
  ur: 'Urdu', urd: 'Urdu', urdu: 'Urdu',
  en: 'English', eng: 'English', english: 'English',
  bh: 'Bhojpuri', bho: 'Bhojpuri', bhojpuri: 'Bhojpuri',
};

function inferJtvLang(rawName, langAttr, rawGroup) {
  const normAttr = String(langAttr || '').trim().toLowerCase();
  if (normAttr) {
    if (JTV_LANG_MAP[normAttr]) return JTV_LANG_MAP[normAttr];
    return String(langAttr).trim();
  }
  const up = (String(rawName || '') + ' ' + String(rawGroup || '')).toUpperCase();
  if (/\b(BANGLA|BENGALI|ANANDA|GHANTA|JALSHA|AATH|RUPOSHI|SANGBAD|KOLKATA|TARA)\b/.test(up)) return 'Bengali';
  if (/\b(TAMIL|SUN TV|KALAIGNAR|POLIMER|VIJAY|JAYA|PUTHIYA|THANTHI|KTV|THIRAI|SIRIPPOLI|ADITHYA|RIDSYS)\b/.test(up)) return 'Tamil';
  if (/\b(TELUGU|ETV|MAA|GEMINI|SAKSHI|NTV|TV9 TELUGU|ABN|V6|ANDHRA|TELANGANA)\b/.test(up)) return 'Telugu';
  if (/\b(MALAYALAM|ASIANET|MAZHAVIL|MANORAMA|KAIRALI|AMRITA|FLOWERS|SURYA|KOCHU)\b/.test(up)) return 'Malayalam';
  if (/\b(KANNADA|SUVARNA|UDAYA|PUBLIC TV|KASTURI|CHANDANA)\b/.test(up)) return 'Kannada';
  if (/\b(MARATHI|PRAVAH|MAJHA|TAAS|LOKSHAHI|SAAM|FAKT)\b/.test(up)) return 'Marathi';
  if (/\b(GUJARATI|ASMITA|KALAK|SANDESH|VTV)\b/.test(up)) return 'Gujarati';
  if (/\b(PUNJABI|PTC|SANJHA|MH1|TASHAN|CHARDIKLA|PITAARA|GURBANI)\b/.test(up)) return 'Punjabi';
  if (/\b(BHOJPURI|BIHAR)\b/.test(up)) return 'Bhojpuri';
  if (/\b(ODIA|ODIYA|KALINGA|KANAK|TARANG)\b/.test(up)) return 'Odia';
  if (/\b(ASSAMESE|PRATIDIN|PRAG|RANG|DY365)\b/.test(up)) return 'Assamese';
  if (/\b(URDU|DD URDU|MUNSIF|ETV URDU)\b/.test(up)) return 'Urdu';
  if (/\b(ENGLISH|NDTV 24X7|WION|MIRROR NOW|TIMES NOW|REPUBLIC TV|CNN NEWS18|INDIA TODAY|STAR MOVIES|SONY PIX|FLIX|BBC EARTH|CRICKET GOLD|WILLOW)\b/.test(up)) return 'English';
  return 'Hindi';
}

function parseM3uDirectiveLine(ln, props) {
  if (!ln || !props) return false;
  if (ln.startsWith('#KODIPROP:')) {
    const kv = ln.slice(10).trim();
    const eq = kv.indexOf('=');
    if (eq > 0) {
      const k = kv.slice(0, eq).trim().toLowerCase();
      const v = kv.slice(eq + 1).trim();
      if (k === 'inputstream.adaptive.license_key' && v) {
        if (/^https?:\/\//i.test(v)) props.licUrl = v;
        else if (/^[0-9a-fA-F]{32}:[0-9a-fA-F]{32}$/.test(v)) props.clearKey = v.toLowerCase();
        else {
          try {
            const j = JSON.parse(v);
            if (j && Array.isArray(j.keys) && j.keys[0]) {
              const kid = Buffer.from(String(j.keys[0].kid || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('hex');
              const key = Buffer.from(String(j.keys[0].k || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('hex');
              if (key.length === 32) props.clearKey = (kid.length === 32 ? `${kid}:` : '') + key;
            }
          } catch (_) {}
        }
      } else if (k === 'inputstream.adaptive.stream_headers' && v) {
        for (const part of v.split('&')) {
          const pe = part.indexOf('=');
          if (pe > 0) {
            try {
              const hk = decodeURIComponent(part.slice(0, pe).trim());
              const hv = decodeURIComponent(part.slice(pe + 1).trim());
              if (hk && hv) props.headers[hk] = hv;
            } catch (_) {}
          }
        }
      }
    }
    return true;
  }
  if (ln.startsWith('#EXTVLCOPT:')) {
    const kv = ln.slice(11).trim();
    const eq = kv.indexOf('=');
    if (eq > 0) {
      const k = kv.slice(0, eq).trim().toLowerCase();
      const v = kv.slice(eq + 1).trim();
      if (k === 'http-user-agent' && v) props.headers['User-Agent'] = v.replace(/^#EXTVLCOPT:http-user-agent=/i, '').trim();
      else if ((k === 'http-referrer' || k === 'http-referer') && v) props.headers.Referer = v;
      else if (k === 'http-origin' && v) props.headers.Origin = v;
      else if (k === 'http-cookie' && v) props.headers.Cookie = v;
    }
    return true;
  }
  if (ln.startsWith('#EXTHTTP:')) {
    try {
      const j = JSON.parse(ln.slice(9).trim());
      if (j && typeof j === 'object') {
        for (const [hk, hv] of Object.entries(j)) {
          if (hk && hv != null) props.headers[hk] = String(hv);
        }
      }
    } catch (_) {}
    return true;
  }
  return false;
}

function parsePipeStreamUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  const pipeIdx = s.indexOf('|');
  if (pipeIdx < 0) return { url: s, headers: {} };
  const url = s.slice(0, pipeIdx).trim();
  const tail = s.slice(pipeIdx + 1);
  const headers = {};
  for (const part of tail.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const rawK = part.slice(0, eq).trim();
    let rawV = part.slice(eq + 1).trim();
    if (!rawK || !rawV || !/^[A-Za-z0-9-]+$/.test(rawK)) continue;
    if (/%[0-9a-f]{2}/i.test(rawV)) {
      try { rawV = decodeURIComponent(rawV); } catch (_) {}
    }
    const lk = rawK.toLowerCase();
    if (lk === 'user-agent' || lk === 'ua') headers['User-Agent'] = rawV;
    else if (lk === 'referer' || lk === 'referrer') headers.Referer = rawV;
    else if (lk === 'origin') headers.Origin = rawV;
    else if (lk === 'cookie') headers.Cookie = rawV;
    else headers[rawK] = rawV;
  }
  return { url, headers };
}

function isBlockedDeadJtvUrl(url) {
  const s = String(url || '');
  return /^https?:\/\/(?:line\.tivi-one\.net|204\.52\.191\.254)(?::\d+)?\//i.test(s) ||
    /playztv\.pages\.dev\/promo\//i.test(s) ||
    /alex4528\.site\/zee5\//i.test(s);
}

function parseJtvPlaylist(m3uText) {
  const lines = String(m3uText || '').split(/\r?\n/);
  const channels = [];
  const byId = new Map();
  const byGenre = new Map();
  for (const cat of JTV_CATEGORIES) byGenre.set(cat, []);

  let pendingInf = '';
  let pendingProps = { clearKey: '', licUrl: '', headers: {} };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pendingInf = line;
      continue;
    }
    if (line.startsWith('#')) {
      parseM3uDirectiveLine(line, pendingProps);
      continue;
    }
    if (!/^https?:\/\//i.test(line) || !pendingInf) {
      if (!/^https?:\/\//i.test(line)) {
        pendingInf = '';
        pendingProps = { clearKey: '', licUrl: '', headers: {} };
      }
      continue;
    }

    const pipeParsed = parsePipeStreamUrl(line);
    const url = pipeParsed.url;
    const inf = pendingInf;
    const mergedHeaders = Object.assign({}, pendingProps.headers, pipeParsed.headers);
    const clearKey = pendingProps.clearKey || '';
    const licUrl = pendingProps.licUrl || '';
    pendingInf = '';
    pendingProps = { clearKey: '', licUrl: '', headers: {} };

    if (!/^https?:\/\//i.test(url) || isBlockedDeadJtvUrl(url)) continue;

    const rawName = normalizeRawName(extractExtinfName(inf) || 'JioTV+ Channel');
    const logoM = inf.match(/tvg-logo="([^"]*)"/i);
    const groupM = inf.match(/group-title="([^"]*)"/i);
    const langM = inf.match(/tvg-language="([^"]*)"/i);
    const idM = inf.match(/tvg-id="([^"]*)"/i) || url.match(/\/jtv\/([A-Za-z0-9_-]+)\.(?:m3u8|mpd)/i);
    const rawTid = idM ? idM[1].trim().replace(/[^A-Za-z0-9._-]+/g, '_') : '';
    const id = rawTid ? (rawTid.startsWith('sxcce_') ? ('jtv:sxcce:' + rawTid.slice(6)) : ('jtv:' + rawTid)) : ('jtv:u:' + Buffer.from(url).toString('base64url'));

    const referer = mergedHeaders.Referer || '';
    const ua = mergedHeaders['User-Agent'] || '';

    const existing = byId.get(id);
    if (existing) {
      if (existing.url !== url) {
        if (!Array.isArray(existing.altStreams)) existing.altStreams = [];
        if (!existing.altStreams.some((a) => a.url === url)) {
          existing.altStreams.push({
            url,
            referer,
            ua,
            headers: mergedHeaders,
            clearKey,
            licUrl,
            sourceTag: '',
          });
        }
      }
      continue;
    }

    const rawGroup = groupM ? groupM[1] : '';
    const g = mapJtvGenre(rawGroup, rawName);
    const logo = normalizeLogoUrl(logoM ? logoM[1] : '');
    const lang = inferJtvLang(rawName, langM ? langM[1].trim() : '', rawGroup);
    const norm = rawName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const ch = {
      id,
      name: rawName,
      norm,
      url,
      logo,
      lang,
      referer,
      ua,
      headers: mergedHeaders,
      clearKey,
      licUrl,
      genres: [g],
      isJtv: true,
    };
    channels.push(ch);
    byId.set(id, ch);
    byGenre.get(g).push(ch);
  }

  // Cross-merge Sony LIV Sports N onto matching Sony Sports Ten N / SONY TEN N HLS channels
  const sonyTenByNum = new Map();
  for (const c of channels) {
    const m = c.name.match(/\bsony\s*(?:sports\s*)?ten\s*([1-5])(?:\b|hd|fhd)/i);
    if (m && !/\.mpd(?:\?|$)/i.test(c.url)) {
      const n = m[1];
      if (!sonyTenByNum.has(n)) sonyTenByNum.set(n, []);
      sonyTenByNum.get(n).push(c);
    }
  }
  for (const c of channels) {
    const m = c.name.match(/\bsony\s*liv\s*sports\s*([1-5])\b/i);
    if (!m) continue;
    const matches = sonyTenByNum.get(m[1]) || [];
    for (const src of matches) {
      if (src.url === c.url) continue;
      if (!Array.isArray(c.altStreams)) c.altStreams = [];
      if (!c.altStreams.some((a) => a.url === src.url)) {
        c.altStreams.push({
          url: src.url,
          referer: src.referer || '',
          ua: src.ua || '',
          headers: src.headers || {},
          clearKey: '',
          licUrl: '',
          sourceTag: '',
        });
      }
    }
  }

  // Attach matching sxcce IN Willow Cricket stream onto Willow Sports / Willow TV so JioTV+ always has IN Proxy
  const sxcceWillow = channels.find((c) => /^jtv:sxcce:/i.test(c.id) && /\bwillow\b/i.test(c.name));
  if (sxcceWillow) {
    for (const c of channels) {
      if (c.id !== sxcceWillow.id && /\bwillow\b/i.test(c.name)) {
        if (!Array.isArray(c.altStreams)) c.altStreams = [];
        if (!c.altStreams.some((a) => a.url === sxcceWillow.url) && c.url !== sxcceWillow.url) {
          c.altStreams.push({
            url: sxcceWillow.url,
            referer: sxcceWillow.referer || '',
            ua: sxcceWillow.ua || '',
            headers: sxcceWillow.headers || {},
            clearKey: '',
            licUrl: '',
            sourceTag: '',
          });
        }
      }
    }
  }

  // Float flagship Indian channels first for instant browseability
  const majorRe = /\b(star plus|star sports|sports ?18|star gold|star jalsha|star vijay|star maa|star pravah|zee tv|zee cinema|sony tv|sony hd|sony sab|sony max|sony pix|sony yay|colors|sun tv|ktv|etv|aaj tak|abp news|abp ananda|ndtv|dd national|discovery|cartoon network|hungama|disney|animal planet|history tv|9xm|b4u|wion|republic|asianet|willow|dangal|atrangii|jio events)\b/i;
  const sortJtv = (a, b) => {
    const am = majorRe.test(a.name) ? 1 : 0;
    const bm = majorRe.test(b.name) ? 1 : 0;
    if (bm !== am) return bm - am;
    const aq = /\b(FHD|4K|UHD|1080)\b/i.test(a.name) ? 1 : 0;
    const bq = /\b(FHD|4K|UHD|1080)\b/i.test(b.name) ? 1 : 0;
    return bq - aq;
  };
  channels.sort(sortJtv);
  for (const cat of JTV_CATEGORIES) {
    const arr = byGenre.get(cat);
    if (arr && arr.length > 1) arr.sort(sortJtv);
  }

  return { channels, byId, byGenre };
}

function fetchViaCurl(url, timeoutMs = 18000) {
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-sS', '-L', '--compressed', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA, url],
      { maxBuffer: 24 * 1024 * 1024, timeout: timeoutMs + 1500 },
      (err, stdout) => {
        if (err) return reject(err);
        if (!stdout || !stdout.includes('#EXTINF')) return reject(new Error('invalid-m3u'));
        resolve(stdout);
      }
    );
  });
}

async function fetchViaNode(url, timeoutMs = 15000, customUa = '') {
  const res = await fetch(url, {
    headers: { 'user-agent': customUa || UA, accept: '*/*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error('http-' + res.status);
  const txt = await res.text();
  if (!txt || !txt.includes('#EXTINF')) throw new Error('invalid-m3u');
  return txt;
}

async function refreshPlaylist(force = false) {
  const now = Date.now();
  if (!force && STATE.channels.length && now - STATE.updatedAt < CACHE_TTL_MS) {
    return STATE;
  }
  if (REFRESH_IN_FLIGHT) return REFRESH_IN_FLIGHT;

  REFRESH_IN_FLIGHT = (async () => {
    const t0 = Date.now();
    STATE.lastAttemptAt = t0;
    try {
      let raw = '';
      try {
        raw = await fetchViaCurl(PLAYLIST_URL, 18000);
      } catch (_) {
        raw = await fetchViaNode(PLAYLIST_URL, 15000);
      }
      const parsed = parsePlaylist(raw);
      if (!parsed.channels.length) throw new Error('empty-playlist');
      enrichMissingLogos(parsed.channels, JTV_STATE.channels);
      STATE = {
        channels: parsed.channels,
        byId: parsed.byId,
        byGenre: parsed.byGenre,
        updatedAt: Date.now(),
        lastAttemptAt: t0,
        lastMs: Date.now() - t0,
        lastErr: '',
        source: 'live',
      };
      DIAG.refreshOk++;
      try {
        fs.writeFile(CACHE_FILE, raw, () => {});
      } catch (_) {}
      raw = '';
      if (global.gc) try { global.gc(); } catch (_) {}
    } catch (e) {
      DIAG.refreshFail++;
      STATE.lastErr = String((e && e.message) || e);
      STATE.lastMs = Date.now() - t0;
      if (!STATE.channels.length && fs.existsSync(CACHE_FILE)) {
        try {
          const diskRaw = fs.readFileSync(CACHE_FILE, 'utf8');
          const parsed = parsePlaylist(diskRaw);
          if (parsed.channels.length) {
            STATE.channels = parsed.channels;
            STATE.byId = parsed.byId;
            STATE.byGenre = parsed.byGenre;
            STATE.source = 'disk-cache';
          }
        } catch (_) {}
      }
    } finally {
      REFRESH_IN_FLIGHT = null;
    }
    return STATE;
  })();

  return REFRESH_IN_FLIGHT;
}

function extractJtvItems(raw, opts = {}) {
  const lines = String(raw || '').split(/\r?\n/);
  const items = [];
  let pendingInf = '';
  let pendingDirectives = [];
  let pendingProps = { clearKey: '', licUrl: '', headers: {} };

  for (let i = 0; i < lines.length; i++) {
    let l = lines[i].trim();
    if (!l) continue;
    if (l.startsWith('#EXTINF')) {
      if (opts.stripLcn) {
        const comma = l.indexOf(',');
        const rawName = comma >= 0 ? l.slice(comma + 1).trim() : '';
        const cleaned = rawName.replace(/^\d{1,4}\s+(?=[A-Za-z]{2,})/, '').trim();
        if (cleaned && comma >= 0) l = l.slice(0, comma + 1) + cleaned;
      }
      pendingInf = l;
      continue;
    }
    if (l.startsWith('#')) {
      if (parseM3uDirectiveLine(l, pendingProps)) {
        pendingDirectives.push(l);
      }
      continue;
    }
    if (/^https?:\/\//i.test(l) && pendingInf) {
      const pipeParsed = parsePipeStreamUrl(l);
      const cleanUrl = pipeParsed.url;
      const mergedHeaders = Object.assign({}, pendingProps.headers, pipeParsed.headers);
      if (/^https?:\/\//i.test(cleanUrl) && !isBlockedDeadJtvUrl(cleanUrl)) {
        items.push({
          inf: pendingInf,
          extras: pendingDirectives,
          url: cleanUrl,
          rawUrl: l,
          ua: mergedHeaders['User-Agent'] || '',
          referer: mergedHeaders.Referer || '',
        });
      }
    }
    pendingInf = '';
    pendingDirectives = [];
    pendingProps = { clearKey: '', licUrl: '', headers: {} };
  }
  return items;
}

function collectSxcceIndianJtvM3u(channels) {
  if (!Array.isArray(channels) || !channels.length) return '';
  const out = [];
  for (const ch of channels) {
    if (!/^(?:IN|ASIA-IN|UK-IN|24\/7-IN)\|/i.test(ch.name) && !/^(?:CA|UK-CA|BAB)\|\s*WILLOW\b/i.test(ch.name)) continue;
    const cleanName = cleanDisplayTitle(ch.name).replace(/,/g, ' ');
    const m = String(ch.id || '').match(/^ltv:([A-Za-z0-9_-]+)$/);
    const tid = m ? ('sxcce_' + m[1]) : ('sxcce_' + Buffer.from(ch.url).toString('base64url').slice(0, 16));
    const g = mapJtvGenre('', cleanName);
    const lang = inferJtvLang(cleanName, '', ch.name);
    const logoAttr = ch.logo ? ` tvg-logo="${ch.logo.replace(/"/g, '')}"` : '';
    out.push(`#EXTINF:-1 tvg-id="${tid}"${logoAttr} tvg-language="${lang}" group-title="${g}",${cleanName}`);
    out.push(ch.url);
  }
  return out.join('\n');
}

async function filterPlayableJtvM3u(raw) {
  const items = extractJtvItems(raw);
  if (!items.length) return raw;
  const deadline = Date.now() + Number(process.env.LTV_JTV_PROBE_MS || 12000);
  const probeCap = Math.min(items.length, Number(process.env.LTV_JTV_PROBE_CAP || 160));
  let idx = 0;
  const ok = [];
  await Promise.all(Array.from({ length: 40 }, async () => {
    while (idx < probeCap && Date.now() < deadline) {
      const it = items[idx++];
      if (/\.mpd(?:\?.*)?$/i.test(it.url)) {
        ok.push(it);
        continue;
      }
      const hdr = { 'user-agent': it.ua || UA };
      if (it.referer) hdr.referer = it.referer;
      try {
        const r = await fetch(it.url, { headers: hdr, signal: AbortSignal.timeout(2600) });
        if (proxyPool.isGeoHttpStatus(r.status)) {
          // Geo-blocked Indian/regional stream — keep in JioTV+ so Proxy card can play it!
          ok.push(it);
          continue;
        }
        if (r.status !== 200) continue;
        const txt = await r.text();
        if (!txt.includes('#EXTM3U')) continue;
        if (txt.includes('#EXT-X-STREAM-INF')) {
          const sub = txt.split(/\r?\n/).find(l => l.trim() && !l.startsWith('#'));
          if (!sub) continue;
          const sr = await fetch(new URL(sub.trim(), r.url || it.url).toString(), { headers: hdr, signal: AbortSignal.timeout(2600) });
          if (proxyPool.isGeoHttpStatus(sr.status)) {
            ok.push(it);
            continue;
          }
          if (sr.status !== 200) continue;
          const st = await sr.text();
          if (!st.includes('#EXTM3U')) continue;
        }
        ok.push(it);
      } catch (_) {}
    }
  }));
  if (ok.length < 30) return raw;
  const out = ['#EXTM3U'];
  for (const it of ok) {
    out.push(it.inf);
    for (const x of it.extras) out.push(x);
    out.push(it.rawUrl || it.url);
  }
  for (let k = probeCap; k < items.length; k++) {
    const it = items[k];
    out.push(it.inf);
    for (const x of it.extras) out.push(x);
    out.push(it.rawUrl || it.url);
  }
  return out.join('\n') + '\n';
}

async function fetchAggregatedJtvM3u() {
  if (JTV_PLAYLIST_URL) {
    let raw = '';
    try { raw = await fetchViaCurl(JTV_PLAYLIST_URL, 18000); } catch (_) { raw = await fetchViaNode(JTV_PLAYLIST_URL, 15000); }
    return await filterPlayableJtvM3u(raw);
  }

  const allSources = JTV_SOURCES;
  const [nativeRaw, fetched] = await Promise.all([
    JTV_NATIVE_URL
      ? fetchViaNode(JTV_NATIVE_URL, 7000).catch(() => '')
      : Promise.resolve(''),
    Promise.all(allSources.map(async (src) => {
      try {
        const txt = await fetchViaNode(src.url, src.timeout || 15000, src.ua || '');
        return {
          tag: src.tag,
          curated: !!src.curated,
          items: extractJtvItems(txt, { stripLcn: src.tag === 'yupptvfast' }),
        };
      } catch (_) {
        return { tag: src.tag, curated: !!src.curated, items: [] };
      }
    })),
  ]);

  let nativeItems = [];
  if (nativeRaw) {
    const candidates = extractJtvItems(nativeRaw);
    const m3uProbes = candidates.filter((it) => !/\.mpd(?:\?.*)?$/i.test(it.url)).slice(0, 3);
    const probes = m3uProbes.length ? m3uProbes : candidates.slice(0, 3);
    const probeOk = await Promise.all(probes.map(async (it) => {
      try {
        const r = await fetch(it.url, { headers: { 'user-agent': JTV_UA }, signal: AbortSignal.timeout(4000) });
        if (proxyPool.isGeoHttpStatus(r.status)) return true;
        if (r.status !== 200) return false;
        const txt = await r.text();
        return txt.includes('#EXTM3U') || /<MPD\b/i.test(txt);
      } catch (_) {
        return false;
      }
    }));
    if (probeOk.some(Boolean)) nativeItems = candidates;
  }

  const seenUrl = new Set();
  const curatedLines = ['#EXTM3U'];
  const communityLines = ['#EXTM3U'];
  let communityCount = 0;

  for (const src of [{ tag: 'sxcce-jtv', curated: true, items: nativeItems }, ...fetched]) {
    const dest = src.curated ? curatedLines : communityLines;
    for (const it of src.items) {
      if (seenUrl.has(it.url)) continue;
      seenUrl.add(it.url);
      dest.push(it.inf);
      for (const x of it.extras) dest.push(x);
      dest.push(it.rawUrl || it.url);
      if (!src.curated) communityCount++;
    }
  }

  const verifiedCommunity = communityCount > 0 ? await filterPlayableJtvM3u(communityLines.join('\n')) : '';
  const sxccePart = collectSxcceIndianJtvM3u(STATE.channels);
  const parts = [curatedLines.join('\n')];
  if (verifiedCommunity) parts.push(verifiedCommunity.replace(/^#EXTM3U\r?\n?/, ''));
  if (sxccePart) parts.push(sxccePart);
  return parts.join('\n') + '\n';
}

async function refreshJtvPlaylist(force = false) {
  const now = Date.now();
  if (!force && JTV_STATE.channels.length && now - JTV_STATE.updatedAt < JTV_REFRESH_TTL_MS) {
    return JTV_STATE;
  }
  if (JTV_REFRESH_IN_FLIGHT) return JTV_REFRESH_IN_FLIGHT;

  JTV_REFRESH_IN_FLIGHT = (async () => {
    const t0 = Date.now();
    JTV_STATE.lastAttemptAt = t0;
    try {
      const verifiedRaw = await fetchAggregatedJtvM3u();
      const parsed = parseJtvPlaylist(verifiedRaw);
      if (!parsed.channels.length) throw new Error('empty-jtv-playlist');
      enrichMissingLogos(parsed.channels, STATE.channels);
      JTV_STATE = {
        channels: parsed.channels,
        byId: parsed.byId,
        byGenre: parsed.byGenre,
        updatedAt: Date.now(),
        lastAttemptAt: t0,
        lastMs: Date.now() - t0,
        lastErr: '',
        source: 'live-verified',
      };
      try { fs.writeFile(JTV_CACHE_FILE, verifiedRaw, () => {}); } catch (_) {}
      if (global.gc) try { global.gc(); } catch (_) {}
    } catch (e) {
      JTV_STATE.lastErr = String((e && e.message) || e);
      JTV_STATE.lastMs = Date.now() - t0;
      if (!JTV_STATE.channels.length && fs.existsSync(JTV_CACHE_FILE)) {
        try {
          const diskRaw = fs.readFileSync(JTV_CACHE_FILE, 'utf8');
          const parsed = parseJtvPlaylist(diskRaw);
          if (parsed.channels.length) {
            enrichMissingLogos(parsed.channels, STATE.channels);
            JTV_STATE.channels = parsed.channels;
            JTV_STATE.byId = parsed.byId;
            JTV_STATE.byGenre = parsed.byGenre;
            JTV_STATE.source = 'disk-cache';
          }
        } catch (_) {}
      }
    } finally {
      JTV_REFRESH_IN_FLIGHT = null;
    }
    return JTV_STATE;
  })();
  return JTV_REFRESH_IN_FLIGHT;
}

function loadDiskCacheSync() {
  let ok = false;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, 'utf8');
      const parsed = parsePlaylist(raw);
      if (parsed.channels.length) {
        STATE = {
          channels: parsed.channels,
          byId: parsed.byId,
          byGenre: parsed.byGenre,
          updatedAt: fs.statSync(CACHE_FILE).mtimeMs || Date.now(),
          lastAttemptAt: Date.now(),
          lastMs: 0,
          lastErr: '',
          source: 'disk-cache',
        };
        ok = true;
      }
    }
  } catch (_) {}
  try {
    if (fs.existsSync(JTV_CACHE_FILE)) {
      let rawJ = fs.readFileSync(JTV_CACHE_FILE, 'utf8');
      const sxccePart = STATE.channels.length ? collectSxcceIndianJtvM3u(STATE.channels) : '';
      if (sxccePart && !rawJ.includes('sxcce_5788')) {
        rawJ = rawJ.trimEnd() + '\n' + sxccePart + '\n';
      }
      const parsedJ = parseJtvPlaylist(rawJ);
      if (parsedJ.channels.length) {
        JTV_STATE = {
          channels: parsedJ.channels,
          byId: parsedJ.byId,
          byGenre: parsedJ.byGenre,
          updatedAt: fs.statSync(JTV_CACHE_FILE).mtimeMs || Date.now(),
          lastAttemptAt: Date.now(),
          lastMs: 0,
          lastErr: '',
          source: 'disk-cache',
        };
      }
    }
  } catch (_) {}
  if (STATE.channels.length || JTV_STATE.channels.length) {
    enrichMissingLogos(STATE.channels, JTV_STATE.channels);
    enrichMissingLogos(JTV_STATE.channels, STATE.channels);
  }
  sportsSources.loadSportsCacheSync();
  return ok;
}

async function ensurePlaylist() {
  const now = Date.now();
  if (STATE.channels.length) {
    if (now - STATE.updatedAt > STALE_MS && !REFRESH_IN_FLIGHT) {
      refreshPlaylist(true).catch(() => {});
    }
    return STATE;
  }
  await refreshPlaylist(true);
  return STATE;
}

async function ensureJtvPlaylist() {
  const now = Date.now();
  if (JTV_STATE.channels.length) {
    if (now - JTV_STATE.updatedAt > JTV_REFRESH_TTL_MS && !JTV_REFRESH_IN_FLIGHT) {
      refreshJtvPlaylist(true).catch(() => {});
    }
    return JTV_STATE;
  }
  await refreshJtvPlaylist(true);
  return JTV_STATE;
}

function buildCatalogFilters(u, allowedCats = CATEGORIES) {
  const catsRaw = (u.searchParams.get('cats') || '').trim();
  const qRaw = (u.searchParams.get('q') || '').trim();
  const langRaw = (u.searchParams.get('lang') || '').trim();
  const excRaw = (u.searchParams.get('exclude') || '').trim();
  const clean = u.searchParams.get('clean') === '1';

  const rawSet = new Set(catsRaw ? catsRaw.split(',').map((s) => s.trim()).filter((s) => allowedCats.includes(s)) : []);
  const cats = rawSet.size ? allowedCats.filter((c) => rawSet.has(c)) : [];
  const quals = qRaw ? qRaw.split(',').map((s) => String(s).trim()).filter((s) => /^(2160|1080|720|Auto)$/i.test(s)) : [];
  const langs = langRaw ? langRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  const excludes = excRaw ? excRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  return { cats, quals, langs, excludes, clean };
}

function orderPoolByCategorySerial(pool, orderedCats) {
  if (!orderedCats || !orderedCats.length || !pool.length) return pool;
  const rank = new Map();
  for (let i = 0; i < orderedCats.length; i++) rank.set(orderedCats[i], i);
  const buckets = Array.from({ length: orderedCats.length + 1 }, () => []);
  for (let i = 0; i < pool.length; i++) {
    const ch = pool[i];
    let best = orderedCats.length;
    for (let j = 0; j < ch.genres.length; j++) {
      const r = rank.get(ch.genres[j]);
      if (r !== undefined && r < best) best = r;
    }
    buckets[best].push(ch);
  }
  return [].concat(...buckets);
}

function applyCatalogFilters(pool, f) {
  if (!f.cats.length && !f.quals.length && !f.langs.length && !f.excludes.length) return pool;
  const out = [];
  for (let i = 0; i < pool.length; i++) {
    const ch = pool[i];
    if (f.cats.length && !ch.genres.some((g) => f.cats.includes(g))) continue;
    if (f.quals.length) {
      const cq = detectCardQuality(ch.name);
      if (!f.quals.includes(cq)) continue;
    }
    if (f.langs.length) {
      const cl = (ch.lang || inferLanguage(ch)).toLowerCase();
      if (!cl || !f.langs.includes(cl)) continue;
    }
    if (f.excludes.length) {
      const hay = (ch.name + ' ' + ch.norm).toLowerCase();
      if (f.excludes.some((kw) => hay.includes(kw))) continue;
    }
    out.push(ch);
  }
  return out;
}

function toMetaPreview(ch, origin, clean) {
  const poster = resolveChannelPoster(ch, origin);
  let name = clean ? cleanDisplayTitle(ch.name) : ch.name;
  if (clean && ch.isJtv) {
    name = name.replace(/(?:\s*\((?:2160p|1080p|720p|576p|480p|360p|240p|4K|FHD|HD|SD)\)|\s*\[[^\]]+\])+/gi, '').replace(/\s{2,}/g, ' ').trim() || name;
  }
  return {
    id: ch.id,
    type: 'tv',
    name,
    poster,
    posterShape: 'landscape',
    background: poster,
    genres: ch.genres,
    description: ch.genres.join(' · '),
    behaviorHints: {
      defaultVideoId: ch.id,
    },
  };
}

function searchChannels(pool, query) {
  const qNorm = String(query || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!qNorm) return pool;
  const tokens = qNorm.split(' ').filter(Boolean);
  if (!tokens.length) return pool;

  const scored = [];
  for (let i = 0; i < pool.length; i++) {
    const ch = pool[i];
    const hay = ch.norm + ' ' + ch.genres.join(' ').toLowerCase();
    let matchedAll = true;
    for (let k = 0; k < tokens.length; k++) {
      if (!hay.includes(tokens[k])) { matchedAll = false; break; }
    }
    if (!matchedAll) continue;

    let score = 0;
    if (ch.norm === qNorm) score += 100;
    else if (ch.norm.startsWith(qNorm)) score += 60;
    else if (ch.norm.includes(qNorm)) score += 35;
    if (tokens.length > 1 && tokens.every((t) => ch.norm.includes(t))) score += 20;
    if (/\b(2160P?|4K|UHD|1080P?|FHD|HD)\b/i.test(ch.name)) score += 50;
    if (/\b(2160P?|4K|UHD|1080P?|FHD)\b/i.test(ch.name)) score += 10;
    scored.push({ ch, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.ch);
}

function resolveChannelById(rawId) {
  const id = decodeURIComponent(String(rawId || '').trim());
  const hit = STATE.byId.get(id) || JTV_STATE.byId.get(id);
  if (hit) return hit;

  let m = id.match(/^ltv:u:([A-Za-z0-9_-]+)$/);
  if (m) {
    try {
      const url = Buffer.from(m[1], 'base64url').toString('utf8');
      if (/^https?:\/\//i.test(url)) {
        return { id, name: 'ClownTV Channel', norm: 'clowntv channel', url, logo: '', genres: ['Other'] };
      }
    } catch (_) {}
  }

  m = id.match(/^ltv:([A-Za-z0-9_-]+)$/);
  if (m) {
    return {
      id,
      name: `ClownTV #${m[1]}`,
      norm: `clowntv ${m[1]}`,
      url: `${STREAM_BASE}/${m[1]}.m3u8`,
      logo: '',
      genres: ['Other'],
    };
  }

  m = id.match(/^jtv:u:([A-Za-z0-9_-]+)$/);
  if (m) {
    try {
      const url = Buffer.from(m[1], 'base64url').toString('utf8');
      if (/^https?:\/\//i.test(url)) {
        return { id, name: 'JioTV+ Channel', norm: 'jiotv channel', url, logo: '', genres: ['Entertainment'], isJtv: true };
      }
    } catch (_) {}
  }

  m = id.match(/^jtv:sxcce:([A-Za-z0-9_-]+)$/);
  if (m) {
    const baseCh = STATE.byId.get('ltv:' + m[1]);
    if (baseCh) {
      const cleanName = cleanDisplayTitle(baseCh.name);
      return {
        id,
        name: cleanName,
        norm: cleanName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
        url: baseCh.url,
        logo: baseCh.logo,
        lang: inferJtvLang(cleanName, '', baseCh.name),
        genres: [mapJtvGenre('', cleanName)],
        isJtv: true,
      };
    }
    return {
      id,
      name: `JioTV+ #${m[1]}`,
      norm: `jiotv ${m[1]}`,
      url: `${STREAM_BASE}/${m[1]}.m3u8`,
      logo: '',
      genres: ['Entertainment'],
      isJtv: true,
    };
  }

  m = id.match(/^jtv:([A-Za-z0-9_-]+)$/);
  if (m) {
    return {
      id,
      name: `JioTV+ #${m[1]}`,
      norm: `jiotv ${m[1]}`,
      url: `${JTV_STREAM_BASE}/${m[1]}.m3u8`,
      logo: '',
      genres: ['Entertainment'],
      isJtv: true,
    };
  }
  return null;
}

function encodeAddonConfig(cfg) {
  const clean = cfg && typeof cfg === 'object' ? cfg : {};
  return Buffer.from(JSON.stringify(clean), 'utf8').toString('base64url');
}

function decodeAddonConfig(rawCfg) {
  if (!rawCfg) return {};
  try {
    const obj = JSON.parse(Buffer.from(String(rawCfg), 'base64url').toString('utf8'));
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (_) {
    return {};
  }
}


function renderConfigureHtml(origin, cfg = {}) {
  const tvCats = [
    { id: 'live-tv-all', name: 'ClownTV' },
    { id: 'jiotv-plus', name: 'JioTV+' },
  ];
  const spCats = sportsSources.UNIFIED_SPORTS_CATALOGS || [];
  const selected = Array.isArray(cfg.catalogs) && cfg.catalogs.length ? new Set(cfg.catalogs) : null;
  const chk = (id) => (!selected || selected.has(id)) ? 'checked' : '';
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ClownTV Configure</title></head><body>
<h1>ClownTV v${VERSION}</h1>
<h2>1. Live TV Catalogs</h2>
${tvCats.map((c) => `<label><input type="checkbox" class="cat" value="${c.id}" ${chk(c.id)}> ${esc(c.name)}</label><br>`).join('\n')}
<h2>2. Sports Catalogs</h2>
${spCats.map((c) => `<label><input type="checkbox" class="cat" value="${c.id}" ${chk(c.id)}> ${esc(c.name)}</label><br>`).join('\n')}
<script>const BASE=${JSON.stringify(origin || '')};</script></body></html>`;
}

function manifestJson(origin, opt = {}) {
  const mode = String((opt && opt.mode) || '').toLowerCase();
  const tvCatalogs = [
    {
      type: 'tv',
      id: 'live-tv-all',
      name: 'ClownTV',
      extra: [
        { name: 'genre', isRequired: false, options: CATEGORIES },
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false },
      ],
    },
    {
      type: 'tv',
      id: 'jiotv-plus',
      name: 'JioTV+',
      extra: [
        { name: 'genre', isRequired: false, options: JTV_CATEGORIES },
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false },
      ],
    },
  ];
  const sportsCatalogs = (sportsSources.UNIFIED_SPORTS_CATALOGS || []).map((c) => ({
    type: 'tv',
    id: c.id,
    name: c.name,
    extra: [
      { name: 'genre', isRequired: false, options: c.genres || sportsSources.SPORTS_GENRES },
      { name: 'search', isRequired: false },
      { name: 'skip', isRequired: false },
    ],
  }));

  let id = 'community.xre.livetv';
  let name = 'ClownTV';
  let catalogs = [...tvCatalogs, ...sportsCatalogs];
  let idPrefixes = ['ltv', 'jtv', 'spt'];
  if (mode === 'sports') {
    id = 'community.xre.livetv.sports';
    name = 'ClownTV Sports';
    catalogs = sportsCatalogs;
    idPrefixes = ['spt'];
  } else if (mode === 'livetv' || mode === 'tv') {
    id = 'community.xre.livetv.tv';
    name = 'ClownTV Live TV';
    catalogs = tvCatalogs;
    idPrefixes = ['ltv', 'jtv'];
  }
  if (Array.isArray(opt.catalogs) && opt.catalogs.length) {
    const allow = new Set(opt.catalogs);
    catalogs = catalogs.filter((c) => allow.has(c.id));
  }

  return {
    id,
    version: VERSION,
    name,
    description: 'ClownTV (28,000+ worldwide channels across 37 categories incl. 18+), JioTV+ (India/BD/PK OTT, ClearKey MPD, Geo-blocked + IN/Geo Proxy), and Unified Live Sports & Highlights',
    logo: (origin || '') + '/logo.png',
    types: ['tv'],
    idPrefixes,
    resources: [
      'catalog',
      { name: 'meta', types: ['tv'], idPrefixes },
      { name: 'stream', types: ['tv'], idPrefixes },
    ],
    catalogs,
    behaviorHints: {
      configurable: true,
      configurationRequired: false,
    },
  };
}

function sanitizeInProxy(rawPx) {
  const s = String(rawPx || '').trim();
  if (!s) return '';
  if (!/^(https?|socks[45][ah]?):\/\/[^\s"'<>]+$/i.test(s)) return '';
  return s;
}

function fetchBufferViaProxy(targetUrl, proxyUrl, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const args = ['-sS', '-L', '-i', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', JTV_UA];
    if (proxyUrl) {
      if (/^socks5/i.test(proxyUrl)) {
        args.push('--socks5-hostname', proxyUrl.replace(/^socks5h?:\/\//i, ''));
      } else if (/^socks4/i.test(proxyUrl)) {
        args.push('--socks4a', proxyUrl.replace(/^socks4a?:\/\//i, ''));
      } else {
        args.push('-x', proxyUrl);
      }
    }
    args.push(targetUrl);
    execFile('curl', args, { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs + 2000 }, (err, stdout) => {
      if (err) return reject(err);
      const sep = Buffer.from('\r\n\r\n');
      let lastIdx = -1;
      let pos = 0;
      while (true) {
        const idx = stdout.indexOf(sep, pos);
        if (idx < 0) break;
        const headStr = stdout.slice(pos, idx).toString('latin1');
        if (/^HTTP\/\d/i.test(headStr)) lastIdx = idx;
        pos = idx + 4;
        if (!/HTTP\/\d\.\d\s+(?:200 Connection established|30[12378])/i.test(headStr)) break;
      }
      if (lastIdx < 0) return resolve({ status: 200, contentType: '', finalUrl: targetUrl, body: stdout });
      const prevStart = Math.max(0, stdout.lastIndexOf(Buffer.from('HTTP/'), lastIdx));
      const hdrBlock = stdout.slice(prevStart, lastIdx).toString('latin1');
      const statusM = hdrBlock.match(/HTTP\/[\d.]+\s+(\d+)/i);
      const ctM = hdrBlock.match(/^content-type:\s*([^\r\n]+)/im);
      const locM = hdrBlock.match(/^location:\s*([^\r\n]+)/im);
      resolve({
        status: statusM ? parseInt(statusM[1], 10) : 200,
        contentType: ctM ? ctM[1].trim() : '',
        finalUrl: locM ? locM[1].trim() : targetUrl,
        body: stdout.slice(lastIdx + 4),
      });
    });
  });
}

function rewriteHlsForRelay(m3uTxt, baseUrl, origin, jtvpx) {
  const segUrl = (target) => {
    const abs = new URL(target, baseUrl).toString();
    const sp = new URLSearchParams({ u: abs });
    if (jtvpx) sp.set('jtvpx', jtvpx);
    return `${origin}/jtv-relay/seg?${sp.toString()}`;
  };
  return String(m3uTxt || '').split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${segUrl(uri)}"`);
    }
    return segUrl(t);
  }).join('\n');
}

function originOf(req) {
  const h = req.headers || {};
  let host = String(h['x-forwarded-host'] || '').split(',')[0].trim() || String(h.host || '');
  let proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim() || (/^(127\.|localhost|\[)/.test(host) ? 'http' : 'https');
  if (!host || host.indexOf('.') < 0) {
    host = process.env.PUBLIC_HOST || '293c2a7d7dd6-livetv.baby-beamup.club';
    proto = 'https';
  }
  return proto + '://' + host;
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function parseExtra(extraPath) {
  const ex = {};
  if (!extraPath) return ex;
  for (const part of String(extraPath).split('&')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try {
        ex[decodeURIComponent(part.slice(0, i).replace(/\+/g, ' '))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
      } catch (_) {}
    }
  }
  return ex;
}

async function handleHttpRequest(req, res) {
  try {
    DIAG.req++;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      });
      return res.end();
    }

    const rawUrl = req.url || '/';
    let p = rawUrl.split('?')[0];
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);

    if (p === '/_health' || p === '/health' || p === '/healthz') {
      const pxSt = proxyPool.getStatus();
      const spDiag = sportsSources.getSportsDiagnostics();
      return sendJson(res, 200, {
        ok: 1,
        status: '200 OK',
        version: VERSION,
        name: 'ClownTV',
        channels: STATE.channels.length,
        jtvChannels: JTV_STATE.channels.length,
        sportsEvents: spDiag.total,
        categories: CATEGORIES.length,
        jtvCategories: JTV_CATEGORIES.length,
        sportsCatalogs: sportsSources.SPORTS_CATALOGS.length,
        source: STATE.source,
        jtvSource: JTV_STATE.source,
        sportsSource: spDiag.source,
        proxies: {
          globalReady: pxSt.global.ready,
          inReady: pxSt.in.ready,
          inJtvReady: pxSt.in.jtvReady,
          tokenDirectOk: pxSt.tokenStats.directOk,
          tokenRelayFallback: pxSt.tokenStats.relayFallback,
        },
        buffer: segmentBuffer.getStats(),
        lastMs: STATE.lastMs,
        lastErr: STATE.lastErr || undefined,
        up: Math.round(process.uptime()),
      });
    }

    if (p === '/_proxies') {
      const u = new URL(rawUrl, 'http://localhost');
      if (u.searchParams.get('refresh') === '1') {
        await Promise.allSettled([proxyPool.refreshGlobalPool(), proxyPool.refreshInPool()]);
      }
      return sendJson(res, 200, { ok: 1, version: VERSION, ...proxyPool.getStatus(), buffer: segmentBuffer.getStats() });
    }

    if (p === '/_diag') {
      const genreCounts = {};
      for (const c of CATEGORIES) genreCounts[c] = (STATE.byGenre.get(c) || []).length;
      const jtvGenreCounts = {};
      for (const c of JTV_CATEGORIES) jtvGenreCounts[c] = (JTV_STATE.byGenre.get(c) || []).length;
      return sendJson(res, 200, {
        ok: 1,
        version: VERSION,
        diag: DIAG,
        channels: STATE.channels.length,
        jtvChannels: JTV_STATE.channels.length,
        updatedAt: STATE.updatedAt ? new Date(STATE.updatedAt).toISOString() : null,
        source: STATE.source,
        jtvSource: JTV_STATE.source,
        lastErr: STATE.lastErr || null,
        genreCounts,
        jtvGenreCounts,
        sports: sportsSources.getSportsDiagnostics(),
      });
    }

    if (p === '/poster.png') {
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': POSTER_PNG.length,
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=86400',
      });
      return res.end(req.method === 'HEAD' ? undefined : POSTER_PNG);
    }

    if (p === '/sports-card.png') {
      const u = new URL(rawUrl, 'http://localhost');
      const sp = u.searchParams;
      const info = {
        title: sp.get('title') || 'Live Sports',
        teamA: sp.get('teamA') || '',
        teamB: sp.get('teamB') || '',
        teamAImg: sp.get('teamAImg') || '',
        teamBImg: sp.get('teamBImg') || '',
        eventLogo: sp.get('eventLogo') || '',
        time: sp.get('time') || '',
        sport: sp.get('sport') || '',
        isLive: sp.get('isLive') === 'true',
        isEnded: sp.get('isEnded') === 'true',
        isChannel: sp.get('isChannel') === 'true',
      };
      try {
        const png = await cardRenderer.renderSportsCardPng(info, u.search || JSON.stringify(info));
        res.writeHead(200, {
          'content-type': 'image/png',
          'content-length': png.length,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=1800',
        });
        return res.end(req.method === 'HEAD' ? undefined : png);
      } catch (_) {
        res.writeHead(200, {
          'content-type': 'image/png',
          'content-length': POSTER_PNG.length,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=300',
        });
        return res.end(req.method === 'HEAD' ? undefined : POSTER_PNG);
      }
    }

    if (p === '/logo-proxy') {
      const u = new URL(rawUrl, 'http://localhost');
      const rawB64 = String(u.searchParams.get('u') || '').trim();
      let target = '';
      try { target = Buffer.from(rawB64, 'base64url').toString('utf8'); } catch (_) {}
      const sendFallback = () => {
        res.writeHead(200, {
          'content-type': 'image/png',
          'content-length': POSTER_PNG.length,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=3600',
        });
        return res.end(req.method === 'HEAD' ? undefined : POSTER_PNG);
      };
      if (!/^https?:\/\//i.test(target)) return sendFallback();
      const hit = LOGO_PROXY_CACHE.get(target);
      if (hit && Date.now() - hit.at < LOGO_PROXY_TTL_MS) {
        res.writeHead(200, {
          'content-type': hit.ct,
          'content-length': hit.buf.length,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=86400',
        });
        return res.end(req.method === 'HEAD' ? undefined : hit.buf);
      }
      try {
        const r = await fetch(target, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(6000) });
        if (!r.ok) return sendFallback();
        const buf = Buffer.from(await r.arrayBuffer());
        const ct = isValidRasterImage(buf, r.headers.get('content-type'));
        if (!ct) return sendFallback();
        if (buf.length <= LOGO_PROXY_MAX_ITEM_BYTES) {
          while ((LOGO_PROXY_CACHE.size >= LOGO_PROXY_MAX || LOGO_PROXY_BYTES + buf.length > LOGO_PROXY_MAX_TOTAL_BYTES) && LOGO_PROXY_CACHE.size > 0) {
            const oldestKey = LOGO_PROXY_CACHE.keys().next().value;
            if (!oldestKey) break;
            const old = LOGO_PROXY_CACHE.get(oldestKey);
            if (old && old.buf) LOGO_PROXY_BYTES = Math.max(0, LOGO_PROXY_BYTES - old.buf.length);
            LOGO_PROXY_CACHE.delete(oldestKey);
          }
          LOGO_PROXY_CACHE.set(target, { ct, buf, at: Date.now() });
          LOGO_PROXY_BYTES += buf.length;
        }
        res.writeHead(200, {
          'content-type': ct,
          'content-length': buf.length,
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=86400',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (_) {
        return sendFallback();
      }
    }

    if (p === '/logo.png') {
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': LOGO_PNG.length,
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=86400',
      });
      return res.end(req.method === 'HEAD' ? undefined : LOGO_PNG);
    }

    if (p === '/logo.svg') {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#111118"/><rect x="20" y="30" width="88" height="58" rx="10" fill="none" stroke="#e11d48" stroke-width="6"/><polygon points="56,47 56,71 78,59" fill="#fbbf24"/><text x="64" y="108" font-family="sans-serif" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">CLOWNTV</text></svg>';
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' });
      return res.end(svg);
    }

    const origin = originOf(req);

    if (p === '/configure' || /^\/cfg\/[^/]+\/configure$/.test(p)) {
      const cfgM = /^\/cfg\/([^/]+)\/configure$/.exec(p);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
      return res.end(renderConfigureHtml(origin, cfgM ? decodeAddonConfig(cfgM[1]) : {}));
    }

    if (p === '' || p === '/' || p === '/manifest.json' || /^\/cfg\/[^/]+\/manifest\.json$/.test(p)) {
      const u = new URL(rawUrl, 'http://localhost');
      const cfgM = /^\/cfg\/([^/]+)\/manifest\.json$/.exec(p);
      let opt = { mode: u.searchParams.get('mode') || '' };
      if (!opt.mode && cfgM) {
        if (/^(?:sports|livetv|tv)$/i.test(cfgM[1])) opt.mode = cfgM[1].toLowerCase();
        else opt = Object.assign(opt, decodeAddonConfig(cfgM[1]));
      }
      return sendJson(res, 200, manifestJson(origin, opt));
    }

    if (p.startsWith('/dash-hls/')) {
      const u = new URL(rawUrl, 'http://localhost');
      return await dashHls.handleDashHlsRequest(req, res, p, u.searchParams, origin);
    }

    // Vidy-style Proxy-Token -> Direct CDN endpoints (ClownTV & JioTV+)
    let m = p.match(/^\/ltv-token\/(\d+)\.m3u8$/);
    if (m || p === '/ltv-token/sub') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = m ? `${STREAM_BASE}/${m[1]}.m3u8` : (u.searchParams.get('u') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      try {
        const r = await proxyPool.resolveTokenM3u8(target, {
          origin,
          preferIn: false,
          ua: UA,
          subEndpoint: '/ltv-token/sub',
          relaySegEndpoint: '/jtv-relay/seg',
          cacheSegEndpoint: '/seg-cache',
        });
        const buf = Buffer.from(r.m3u8, 'utf8');
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': buf.length,
          'x-token-mode': r.mode,
          'x-token-proxy': r.px,
          'x-token-ms': String(r.ms),
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (e) {
        proxyPool.POOL.stats.tokenErr++;
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    m = p.match(/^\/jtv-token\/(\d+)\.m3u8$/);
    if (m || p === '/jtv-token/sub') {
      const u = new URL(rawUrl, 'http://localhost');
      const jtvpx = sanitizeInProxy(u.searchParams.get('jtvpx') || JTV_IN_PROXY);
      const target = m ? `${JTV_STREAM_BASE}/${m[1]}.m3u8` : (u.searchParams.get('u') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      try {
        const r = await proxyPool.resolveTokenM3u8(target, {
          origin,
          preferIn: true,
          userProxy: jtvpx || undefined,
          ua: JTV_UA,
          subEndpoint: '/jtv-token/sub',
          relaySegEndpoint: '/jtv-relay/seg',
          cacheSegEndpoint: '/seg-cache',
        });
        const buf = Buffer.from(r.m3u8, 'utf8');
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': buf.length,
          'x-token-mode': r.mode,
          'x-token-proxy': r.px,
          'x-token-ms': String(r.ms),
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (e) {
        proxyPool.POOL.stats.tokenErr++;
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    if (p === '/seg-cache') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      try {
        const seg = await proxyPool.fetchCachedHlsSegment(target, { 'User-Agent': JTV_UA }, {
          useIn: false,
          requireJtvOk: false,
          timeoutMs: 10000,
        });
        const ct = seg.contentType || 'application/octet-stream';
        if (/mpegurl/i.test(ct) || /\.m3u8(?:\?|$)/i.test(target) || seg.buf.slice(0, 7).toString('utf8') === '#EXTM3U') {
          const txt = seg.buf.toString('utf8');
          const rewritten = proxyPool.rewriteTokenPlaylist(txt, target, {
            origin,
            subEndpoint: '/jtv-token/sub',
            relaySegEndpoint: '/jtv-relay/seg',
            cacheSegEndpoint: '/seg-cache',
            directOk: true,
            preferIn: false,
          });
          const buf = Buffer.from(rewritten, 'utf8');
          res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': buf.length, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
          return res.end(req.method === 'HEAD' ? undefined : buf);
        }
        res.writeHead(seg.status || 200, {
          'content-type': ct,
          'content-length': seg.buf.length,
          'x-seg-cache': seg.cacheHit ? 'hit' : 'miss',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=60',
        });
        return res.end(req.method === 'HEAD' ? undefined : seg.buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    // JioTV+ Indian-proxy HLS relay
    m = p.match(/^\/jtv-relay\/(\d+)\.m3u8$/);
    if (m || p === '/jtv-relay/live.m3u8') {
      const u = new URL(rawUrl, 'http://localhost');
      const jtvpx = sanitizeInProxy(u.searchParams.get('jtvpx') || JTV_IN_PROXY);
      const target = m ? `${JTV_STREAM_BASE}/${m[1]}.m3u8` : (u.searchParams.get('u') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      try {
        let resp;
        if (jtvpx) {
          resp = await proxyPool.fetchViaProxy(jtvpx, target, { 'User-Agent': JTV_UA }, 12000);
        } else {
          const h = await proxyPool.fetchM3uViaHedge(target, { preferIn: true, ua: JTV_UA, timeoutMs: 10000 });
          resp = { status: 200, finalUrl: h.finalUrl, body: Buffer.from(h.txt), usedPx: h.px };
        }
        const bodyTxt = resp.body.toString('utf8');
        if (resp.status >= 400 || !bodyTxt.includes('#EXTM3U')) {
          res.writeHead(resp.status >= 400 ? resp.status : 502, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
          return res.end(req.method === 'HEAD' ? undefined : bodyTxt.slice(0, 400));
        }
        const usedPx = jtvpx || resp.usedPx || '';
        const meta = proxyPool.extractPlaylistMeta(bodyTxt, resp.finalUrl || target);
        if (meta.segUrls.length) {
          proxyPool.prefetchHlsPlaylistMedia(meta, { 'User-Agent': JTV_UA }, {
            useIn: !!usedPx,
            userProxy: usedPx || '',
            requireJtvOk: true,
            timeoutMs: 9000,
          }).catch(() => {});
        }
        const rewritten = rewriteHlsForRelay(bodyTxt, resp.finalUrl || target, origin, usedPx);
        const buf = Buffer.from(rewritten, 'utf8');
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': buf.length,
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    if (p === '/jtv-relay/seg') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      const jtvpx = sanitizeInProxy(u.searchParams.get('jtvpx') || JTV_IN_PROXY);
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      try {
        const seg = await proxyPool.fetchCachedHlsSegment(target, { 'User-Agent': JTV_UA }, {
          useIn: !!jtvpx || /jiotv|jio\.com/i.test(target),
          userProxy: jtvpx || '',
          requireJtvOk: true,
          timeoutMs: 9000,
        });
        const ct = seg.contentType || 'application/octet-stream';
        if (/mpegurl/i.test(ct) || target.includes('.m3u8') || seg.buf.slice(0, 7).toString('utf8') === '#EXTM3U') {
          const txt = seg.buf.toString('utf8');
          const meta = proxyPool.extractPlaylistMeta(txt, target);
          if (meta.segUrls.length) {
            proxyPool.prefetchHlsPlaylistMedia(meta, { 'User-Agent': JTV_UA }, {
              useIn: true,
              userProxy: jtvpx || seg.px || '',
              requireJtvOk: true,
              timeoutMs: 9000,
            }).catch(() => {});
          }
          const rewritten = rewriteHlsForRelay(txt, target, origin, jtvpx || seg.px || '');
          const buf = Buffer.from(rewritten, 'utf8');
          res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': buf.length, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
          return res.end(req.method === 'HEAD' ? undefined : buf);
        }
        res.writeHead(seg.status || 200, {
          'content-type': ct,
          'content-length': seg.buf.length,
          'x-seg-cache': seg.cacheHit ? 'hit' : 'miss',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=60',
        });
        return res.end(req.method === 'HEAD' ? undefined : seg.buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    // Verified Indian Proxy Pool HLS manifest/token & segment endpoints (Sports & Geo-blocked feeds)
    if (p === '/in-proxy/hls') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      const hB64 = u.searchParams.get('h') || '';
      const px = sanitizeInProxy(u.searchParams.get('px') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      let hdrs = {};
      if (hB64) {
        try { hdrs = JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8')) || {}; } catch (_) {}
      }
      try {
        const r = await proxyPool.resolveGeoHlsViaInPool(target, hdrs, {
          origin,
          hB64,
          preferredPx: px,
          skipSegProbe: true,
          timeoutMs: 6500,
        });
        if (!r.ok || !r.m3u8) return sendJson(res, r.status >= 400 ? r.status : 502, { err: r.err || 'in-hls-failed' });
        const buf = Buffer.from(r.m3u8, 'utf8');
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': buf.length,
          'x-in-proxy': r.px || '',
          'x-in-ms': String(r.ms || 0),
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    if (p === '/in-proxy/seg') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      const hB64 = u.searchParams.get('h') || '';
      const px = sanitizeInProxy(u.searchParams.get('px') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      let hdrs = {};
      if (hB64) {
        try { hdrs = JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8')) || {}; } catch (_) {}
      }
      try {
        const seg = await proxyPool.fetchCachedHlsSegment(target, hdrs, {
          useIn: true,
          preferredPx: px,
          timeoutMs: 9000,
        });
        const ct = seg.contentType || 'application/octet-stream';
        if (/mpegurl/i.test(ct) || /\.m3u8(?:\?|$)/i.test(target) || seg.buf.slice(0, 7).toString('utf8') === '#EXTM3U') {
          const txt = seg.buf.toString('utf8');
          const meta = proxyPool.extractPlaylistMeta(txt, target);
          if (meta.segUrls.length) {
            const wKey = `in-seg-sub|${target}`;
            const wInt = Math.max(1100, Math.min(2200, Math.round((meta.targetDurSec || 3) * 450)));
            const wInfo = {
              watcherKey: wKey,
              intervalMs: wInt,
              pollFn: async () => {
                await proxyPool.resolveGeoHlsViaInPool(target, hdrs, {
                  origin,
                  hB64,
                  preferredPx: seg.px || px,
                  force: true,
                  skipSegProbe: true,
                });
              },
            };
            segmentBuffer.touchWatcher(wKey, wInfo.pollFn, wInt);
            proxyPool.prefetchHlsPlaylistMedia(meta, hdrs, {
              useIn: true,
              preferredPx: seg.px || px,
              timeoutMs: 9000,
            }, wInfo).catch(() => {});
          }
          const rewritten = proxyPool.rewriteInGeoPlaylist(txt, target, {
            origin,
            hB64,
            px: seg.px || px,
          });
          const buf = Buffer.from(rewritten, 'utf8');
          res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': buf.length, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
          return res.end(req.method === 'HEAD' ? undefined : buf);
        }
        res.writeHead(seg.status || 200, {
          'content-type': ct,
          'content-length': seg.buf.length,
          'x-in-proxy': seg.px || '',
          'x-seg-cache': seg.cacheHit ? 'hit' : 'miss',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=60',
        });
        return res.end(req.method === 'HEAD' ? undefined : seg.buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    // Global Proxy Pool HLS manifest/token & segment endpoints (Non-IN geo-blocked feeds like Tapmad/BD/PK)
    if (p === '/global-proxy/hls') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      const hB64 = u.searchParams.get('h') || '';
      const px = sanitizeInProxy(u.searchParams.get('px') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      let hdrs = {};
      if (hB64) {
        try { hdrs = JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8')) || {}; } catch (_) {}
      }
      try {
        const r = await proxyPool.resolveGeoHlsViaGlobalPool(target, hdrs, {
          origin,
          hB64,
          preferredPx: px,
          skipSegProbe: true,
          timeoutMs: 6500,
        });
        if (!r.ok || !r.m3u8) return sendJson(res, r.status >= 400 ? r.status : 502, { err: r.err || 'global-hls-failed' });
        const buf = Buffer.from(r.m3u8, 'utf8');
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': buf.length,
          'x-global-proxy': r.px || '',
          'x-global-ms': String(r.ms || 0),
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    if (p === '/global-proxy/seg') {
      const u = new URL(rawUrl, 'http://localhost');
      const target = u.searchParams.get('u') || '';
      const hB64 = u.searchParams.get('h') || '';
      const px = sanitizeInProxy(u.searchParams.get('px') || '');
      if (!/^https?:\/\//i.test(target)) return sendJson(res, 400, { err: 'bad-url' });
      let hdrs = {};
      if (hB64) {
        try { hdrs = JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8')) || {}; } catch (_) {}
      }
      try {
        const seg = await proxyPool.fetchCachedHlsSegment(target, hdrs, {
          useIn: false,
          useGlobal: true,
          preferredPx: px,
          timeoutMs: 9000,
        });
        const ct = seg.contentType || 'application/octet-stream';
        if (/mpegurl/i.test(ct) || /\.m3u8(?:\?|$)/i.test(target) || seg.buf.slice(0, 7).toString('utf8') === '#EXTM3U') {
          const txt = seg.buf.toString('utf8');
          const meta = proxyPool.extractPlaylistMeta(txt, target);
          if (meta.segUrls.length) {
            const wKey = `global-seg-sub|${target}`;
            const wInt = Math.max(1100, Math.min(2200, Math.round((meta.targetDurSec || 3) * 450)));
            const wInfo = {
              watcherKey: wKey,
              intervalMs: wInt,
              pollFn: async () => {
                await proxyPool.resolveGeoHlsViaGlobalPool(target, hdrs, {
                  origin,
                  hB64,
                  preferredPx: seg.px || px,
                  force: true,
                  skipSegProbe: true,
                });
              },
            };
            segmentBuffer.touchWatcher(wKey, wInfo.pollFn, wInt);
            proxyPool.prefetchHlsPlaylistMedia(meta, hdrs, {
              useIn: false,
              useGlobal: true,
              preferredPx: seg.px || px,
              timeoutMs: 9000,
            }, wInfo).catch(() => {});
          }
          const rewritten = proxyPool.rewriteInGeoPlaylist(txt, target, {
            origin,
            hB64,
            px: seg.px || px,
            routePrefix: '/global-proxy',
          });
          const buf = Buffer.from(rewritten, 'utf8');
          res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': buf.length, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
          return res.end(req.method === 'HEAD' ? undefined : buf);
        }
        res.writeHead(seg.status || 200, {
          'content-type': ct,
          'content-length': seg.buf.length,
          'x-global-proxy': seg.px || '',
          'x-seg-cache': seg.cacheHit ? 'hit' : 'miss',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=60',
        });
        return res.end(req.method === 'HEAD' ? undefined : seg.buf);
      } catch (e) {
        return sendJson(res, 502, { err: String((e && e.message) || e) });
      }
    }

    m = p.match(/^\/catalog\/tv\/([A-Za-z0-9_-]+)(?:\/(.*))?\.json$/);
    if (m) {
      DIAG.catalog++;
      const catId = m[1];
      const ex = parseExtra(m[2] || '');
      const u = new URL(rawUrl, 'http://localhost');

      if (catId === 'sports-all' || (sportsSources.UNIFIED_CATALOG_BY_ID && sportsSources.UNIFIED_CATALOG_BY_ID.has(catId)) || sportsSources.CATALOG_BY_ID.has(catId)) {
        const spState = await sportsSources.ensureSports();
        const genre = ex.genre || u.searchParams.get('genre') || '';
        const search = ex.search || u.searchParams.get('search') || '';
        const skip = Math.max(0, parseInt(ex.skip || u.searchParams.get('skip') || '0', 10) || 0);
        const srcRaw = (u.searchParams.get('source') || u.searchParams.get('sources') || '').trim();
        const sources = srcRaw ? srcRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
        const excRaw = (u.searchParams.get('exclude') || '').trim();
        const excludes = excRaw ? excRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
        let pool;
        if (sportsSources.UNIFIED_CATALOG_BY_ID && sportsSources.UNIFIED_CATALOG_BY_ID.has(catId) && typeof sportsSources.filterUnifiedSportsCatalog === 'function') {
          pool = sportsSources.filterUnifiedSportsCatalog(catId, spState.all, { genre, search, sources, excludes });
        } else {
          const catDef = sportsSources.CATALOG_BY_ID.get(catId);
          pool = catDef ? (spState.bySource.get(catDef.sourceKey) || []) : spState.all;
          pool = sportsSources.filterSportsPool(pool, { genre, search, sources, excludes });
          if (!catDef) pool = sportsSources.mergeSportsCatalogPool(pool);
        }
        const page = pool.slice(skip, skip + PAGE_SIZE).map((ev) => sportsSources.toSportsMetaPreview(ev, origin));
        return sendJson(res, 200, { metas: page, total: pool.length, hasMore: skip + PAGE_SIZE < pool.length });
      }

      const isJtv = catId === 'jiotv-plus' || catId.startsWith('jiotv-cat-');
      const catGenre = isJtv ? (JTV_SLUG_MAP[catId] || '') : (LIVETV_SLUG_MAP[catId] || '');
      if (isJtv ? (catId !== 'jiotv-plus' && !catGenre) : (catId !== 'live-tv-all' && !catGenre)) {
        return sendJson(res, 200, { metas: [], total: 0, hasMore: false });
      }
      const genre = catGenre || ex.genre || u.searchParams.get('genre') || '';
      const search = ex.search || u.searchParams.get('search') || '';
      const skip = Math.max(0, parseInt(ex.skip || u.searchParams.get('skip') || '0', 10) || 0);
      const filters = buildCatalogFilters(u, isJtv ? JTV_CATEGORIES : CATEGORIES);

      if (isJtv) {
        await ensureJtvPlaylist();
        let pool = JTV_STATE.channels;
        if (genre && JTV_STATE.byGenre.has(genre)) pool = JTV_STATE.byGenre.get(genre);
        const effFilters = genre ? { cats: [], quals: filters.quals, langs: filters.langs, excludes: filters.excludes, clean: filters.clean } : filters;
        pool = applyCatalogFilters(pool, effFilters);
        if (search) {
          DIAG.search++;
          pool = searchChannels(pool, search);
        } else if (!genre) {
          pool = orderPoolByCategorySerial(pool, filters.cats.length ? filters.cats : JTV_CATEGORIES);
        }
        const page = pool.slice(skip, skip + PAGE_SIZE).map((ch) => toMetaPreview(ch, origin, filters.clean));
        return sendJson(res, 200, { metas: page, total: pool.length, hasMore: skip + PAGE_SIZE < pool.length });
      }

      await ensurePlaylist();
      let pool = STATE.channels;
      if (genre && STATE.byGenre.has(genre)) {
        pool = STATE.byGenre.get(genre);
      }
      const effFilters = genre ? { cats: [], quals: filters.quals, langs: filters.langs, excludes: filters.excludes, clean: filters.clean } : filters;
      pool = applyCatalogFilters(pool, effFilters);
      if (search) {
        DIAG.search++;
        pool = searchChannels(pool, search);
      } else if (!genre) {
        pool = orderPoolByCategorySerial(pool, filters.cats.length ? filters.cats : CATEGORIES);
      }
      const page = pool.slice(skip, skip + PAGE_SIZE).map((ch) => toMetaPreview(ch, origin, filters.clean));
      return sendJson(res, 200, {
        metas: page,
        total: pool.length,
        hasMore: skip + PAGE_SIZE < pool.length,
      });
    }

    m = p.match(/^\/meta\/tv\/(.+)\.json$/);
    if (m) {
      DIAG.meta++;
      const rawId = decodeURIComponent(m[1]);
      if (rawId.startsWith('spt:')) {
        const spState = await sportsSources.ensureSports();
        const ev = spState.byId.get(rawId);
        if (!ev) {
          const decoded = sportsSources.decodeSportsId(rawId);
          if (!decoded) return sendJson(res, 200, { meta: null });
          const cat = sportsSources.CATALOG_BY_SOURCE.get(decoded.sourceKey);
          return sendJson(res, 200, {
            meta: {
              id: decoded.id,
              type: 'tv',
              name: cat ? cat.name : 'Sports Event',
              poster: origin + '/poster.png',
              posterShape: 'landscape',
              background: origin + '/poster.png',
              logo: origin + '/poster.png',
              genres: ['Sports'],
              description: cat ? cat.provider : 'Sports',
              behaviorHints: { defaultVideoId: decoded.id },
            },
          });
        }
        const preview = sportsSources.toSportsMetaPreview(ev, origin);
        preview.logo = preview.poster;
        return sendJson(res, 200, { meta: preview });
      }
      if (rawId.startsWith('jtv:')) {
        if (!JTV_STATE.channels.length) await ensureJtvPlaylist();
      } else {
        if (!STATE.channels.length) await ensurePlaylist();
      }
      const ch = resolveChannelById(rawId);
      if (!ch) return sendJson(res, 200, { meta: null });
      const poster = resolveChannelPoster(ch, origin);
      return sendJson(res, 200, {
        meta: {
          id: ch.id,
          type: 'tv',
          name: ch.name,
          poster,
          posterShape: 'landscape',
          background: poster,
          logo: poster,
          genres: ch.genres,
          description: `${ch.isJtv ? 'JioTV+' : 'ClownTV'} · ${ch.genres.join(' · ')}`,
          behaviorHints: { defaultVideoId: ch.id },
        },
      });
    }

    m = p.match(/^\/stream\/tv\/(.+)\.json$/);
    if (m) {
      DIAG.stream++;
      const rawId = decodeURIComponent(m[1]);
      if (rawId.startsWith('spt:')) {
        if (!sportsSources.getSportsState().all.length) await sportsSources.ensureSports().catch(() => {});
        const u = new URL(rawUrl, 'http://localhost');
        const srcRaw = (u.searchParams.get('source') || u.searchParams.get('sources') || '').trim();
        const sources = srcRaw ? srcRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
        const streams = await sportsSources.resolveSportsStreams(rawId, { origin, sources });
        return sendJson(res, 200, { streams });
      }
      if (rawId.startsWith('jtv:')) {
        if (!JTV_STATE.channels.length) await ensureJtvPlaylist();
      } else {
        if (!STATE.channels.length) await ensurePlaylist();
      }
      const ch = resolveChannelById(rawId);
      if (!ch || !ch.url) return sendJson(res, 200, { streams: [] });
      const u = new URL(rawUrl, 'http://localhost');
      const jtvpx = sanitizeInProxy(u.searchParams.get('jtvpx') || '');
      return sendJson(res, 200, {
        streams: await buildStreamCardsAsync(ch, { origin, jtvpx }),
      });
    }

    return sendJson(res, 404, { err: 'not-found' });
  } catch (e) {
    return sendJson(res, 500, { err: String((e && e.message) || e) });
  }
}

const server = http.createServer(handleHttpRequest);

if (require.main === module) {
  loadDiskCacheSync();
  proxyPool.startDaemon();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ClownTV & JioTV+ addon v${VERSION} listening on ${PORT}`);
    sportsSources.refreshSports(true).then((sp) => {
      console.log(`Sports feeds ready: ${sp.all.length} events (${sp.source}, ${sp.lastMs}ms)`);
    }).catch(() => {});
    refreshPlaylist(true).then((st) => {
      console.log(`ClownTV playlist ready: ${st.channels.length} channels (${st.source}, ${st.lastMs}ms)`);
      return refreshJtvPlaylist(true);
    }).then((jst) => {
      console.log(`JioTV+ playlist ready: ${jst.channels.length} channels (${jst.source}, ${jst.lastMs}ms)`);
    }).catch(() => {});
    const timer = setInterval(() => {
      refreshPlaylist(true).catch(() => {});
    }, CACHE_TTL_MS);
    const jtvTimer = setInterval(() => {
      refreshJtvPlaylist(true).catch(() => {});
    }, JTV_REFRESH_TTL_MS);
    const sportsTimer = setInterval(() => {
      sportsSources.refreshSports(true).catch(() => {});
    }, sportsSources.SPORTS_CACHE_TTL_MS);
    if (timer.unref) timer.unref();
    if (jtvTimer.unref) jtvTimer.unref();
    if (sportsTimer.unref) sportsTimer.unref();
  });
}

module.exports = {
  server,
  parsePlaylist,
  parseJtvPlaylist,
  parseM3uDirectiveLine,
  parsePipeStreamUrl,
  extractJtvItems,
  collectSxcceIndianJtvM3u,
  fetchAggregatedJtvM3u,
  mapJtvGenre,
  inferJtvLang,
  classifyGenres,
  searchChannels,
  resolveChannelById,
  manifestJson,
  encodeAddonConfig,
  decodeAddonConfig,
  renderConfigureHtml,
  isBlockedDeadJtvUrl,
  buildStreamCard,
  buildStreamCards,
  buildStreamCardsAsync,
  orderPoolByCategorySerial,
  cleanCardTitle,
  proxyPool,
  segmentBuffer,
  dashHls,
  sportsSources,
  cleanDisplayTitle,
  detectCardQuality,
  inferLanguage,
  buildCatalogFilters,
  applyCatalogFilters,
  toMetaPreview,
  normalizeLogoUrl,
  enrichMissingLogos,
  resolveChannelPoster,
  sanitizeInProxy,
  rewriteHlsForRelay,
  CATEGORIES,
  JTV_CATEGORIES,
  handleHttpRequest,
};
