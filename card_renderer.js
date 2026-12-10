'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const teamLogoResolver = require('./team_logo_resolver');

const FONT_FILES = [
  path.join(__dirname, 'fonts', 'DejaVuSans.ttf'),
  path.join(__dirname, 'fonts', 'DejaVuSans-Bold.ttf'),
].filter((p) => fs.existsSync(p));

const LOGO_CACHE = new Map();
const LOGO_INFLIGHT = new Map();
const LIGHT_LOGO_CACHE = new Map();
const LOGO_TTL_MS = 15 * 60 * 1000;
const LOGO_MAX = 300;

const CARD_CACHE = new Map();
const CARD_INFLIGHT = new Map();
const CARD_TTL_MS = 5 * 60 * 1000;
const CARD_MAX = 220;

function escXml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function trunc(s, maxLen) {
  const t = String(s || '').trim();
  if (t.length <= maxLen) return t;
  return t.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
}

function detectImageMime(buf, headerCt) {
  if (!buf || buf.length < 16) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  // @resvg/resvg-js cannot decode WebP (VP8/VP8L/VP8X) or AVIF; reject so caller transcodes via PNG fallback
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    return '';
  }
  const head = buf.slice(0, 256).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  if (headerCt && /^image\/(png|jpeg|jpg|gif|svg\+xml)$/i.test(headerCt)) {
    return headerCt.toLowerCase() === 'image/jpg' ? 'image/jpeg' : headerCt.toLowerCase();
  }
  return '';
}

async function fetchRawSupportedImage(targetUrl, timeoutMs = 4200) {
  const r = await fetch(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.5',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > 2 * 1024 * 1024) return null;
  const ct = (r.headers.get('content-type') || '').split(';')[0].trim();
  const mime = detectImageMime(buf, ct);
  if (!mime) return null;
  return { buf, mime };
}

async function fetchImageDataUri(url) {
  const origUrl = String(url || '').trim();
  let u = origUrl;
  if (!/^https?:\/\//i.test(u)) return '';
  // Wikia/Logopedia thumbnails return VP8L WebP by default; ?format=original gives SVG/PNG that Resvg renders crisply
  if (/static\.wikia\.nocookie\.net\/.*\/revision\/latest\/scale-to-width-down\/\d+/i.test(u)) {
    u = u.replace(/\/revision\/latest\/scale-to-width-down\/\d+.*$/i, '/revision/latest?format=original');
  }
  // Hotstar/Cloudinary f_auto can serve WebP/AVIF to cloud IPs; request PNG directly
  if (/img1\.hotstarext\.com\/image\/upload\//i.test(u)) {
    u = u.replace(/([/,])f_auto([/,])/i, '$1f_png$2');
  }
  const now = Date.now();
  const hit = LOGO_CACHE.get(u);
  if (hit && hit.exp > now) return hit.val;
  if (LOGO_INFLIGHT.has(u)) return LOGO_INFLIGHT.get(u);

  const p = (async () => {
    try {
      let img = await fetchRawSupportedImage(u, 4200).catch(() => null);
      if (!img && u !== origUrl) {
        img = await fetchRawSupportedImage(origUrl, 3600).catch(() => null);
      }
      if (!img && !/^https?:\/\/(?:127\.0\.0\.1|localhost|wsrv\.nl)/i.test(origUrl)) {
        const wsrvUrl = `https://wsrv.nl/?url=${encodeURIComponent(origUrl)}&output=png&n=-1`;
        img = await fetchRawSupportedImage(wsrvUrl, 4200).catch(() => null);
      }
      if (!img) return '';
      const uri = `data:${img.mime};base64,${img.buf.toString('base64')}`;
      // Detect white/very-bright logos on transparent background so they don't vanish on pure #ffffff TV cards
      let isLight = false;
      try {
        const probeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><image href="${uri}" x="0" y="0" width="96" height="64" preserveAspectRatio="xMidYMid meet"/></svg>`;
        const px = new Resvg(probeSvg).render().pixels;
        let opaque = 0;
        let bright = 0;
        let dark = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 40) continue;
          opaque++;
          const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (lum > 222) bright++;
          else if (lum < 180) dark++;
        }
        if (opaque >= 25 && (bright * 100 / opaque) >= 45 && (dark * 100 / opaque) <= 35) {
          isLight = true;
        }
      } catch (_) {}
      if (LOGO_CACHE.size >= LOGO_MAX) {
        const firstKey = LOGO_CACHE.keys().next().value;
        if (firstKey) {
          const oldEntry = LOGO_CACHE.get(firstKey);
          if (oldEntry && oldEntry.val) LIGHT_LOGO_CACHE.delete(oldEntry.val);
          LOGO_CACHE.delete(firstKey);
        }
      }
      LOGO_CACHE.set(u, { val: uri, exp: Date.now() + LOGO_TTL_MS });
      LIGHT_LOGO_CACHE.set(uri, isLight);
      return uri;
    } catch (_) {
      return '';
    } finally {
      LOGO_INFLIGHT.delete(u);
    }
  })();
  LOGO_INFLIGHT.set(u, p);
  return p;
}

function initialsOf(name) {
  const clean = String(name || '').replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (!words.length) return 'TV';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
}

function wrapLines(text, maxChars, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const restStart = lines.reduce((acc, l) => acc + l.split(' ').length, 0);
  const rem = words.slice(restStart).join(' ');
  if (rem && lines.length < maxLines) lines.push(rem);
  else if (cur && lines.length < maxLines && !lines.includes(cur)) lines.push(cur);
  return lines.slice(0, maxLines).map((l, i) => (i === maxLines - 1 ? trunc(l, maxChars + 2) : l));
}

// Bold Rich Split-Color Palette System — vibrant stadium gradients + crisp accent lines
function sportAccentTheme(sportRaw, isLive = false) {
  const s = String(sportRaw || '').toLowerCase();
  if (/cricket/.test(s)) {
    return {
      leftBg: '#059669',
      leftBg2: '#064e3b',
      rightBg: '#1d4ed8',
      rightBg2: '#1e3a8a',
      glowL: 'rgba(52,211,153,0.40)',
      glowR: 'rgba(96,165,250,0.36)',
      accent: '#34d399',
      accentB: '#60a5fa',
      accentSoft: '#a7f3d0',
      pillBg: 'rgba(16,185,129,0.24)',
      pillBorder: 'rgba(110,231,183,0.55)',
      tag: 'CRICKET',
    };
  }
  if (/football|soccer/.test(s)) {
    return isLive
      ? {
          leftBg: '#be123c',
          leftBg2: '#7f1d1d',
          rightBg: '#1d4ed8',
          rightBg2: '#1e1b4b',
          glowL: 'rgba(251,113,133,0.40)',
          glowR: 'rgba(96,165,250,0.38)',
          accent: '#fb7185',
          accentB: '#60a5fa',
          accentSoft: '#fecdd3',
          pillBg: 'rgba(225,29,72,0.26)',
          pillBorder: 'rgba(251,113,133,0.55)',
          tag: 'FOOTBALL',
        }
      : {
          leftBg: '#0284c7',
          leftBg2: '#0c4a6e',
          rightBg: '#4338ca',
          rightBg2: '#1e1b4b',
          glowL: 'rgba(56,189,248,0.40)',
          glowR: 'rgba(129,140,248,0.38)',
          accent: '#38bdf8',
          accentB: '#818cf8',
          accentSoft: '#bae6fd',
          pillBg: 'rgba(56,189,248,0.22)',
          pillBorder: 'rgba(125,211,252,0.52)',
          tag: 'FOOTBALL',
        };
  }
  if (/f1|formula|moto|racing/.test(s)) {
    return {
      leftBg: '#dc2626',
      leftBg2: '#7f1d1d',
      rightBg: '#1e293b',
      rightBg2: '#0f172a',
      glowL: 'rgba(248,113,113,0.42)',
      glowR: 'rgba(251,146,60,0.30)',
      accent: '#f87171',
      accentB: '#fb923c',
      accentSoft: '#fecaca',
      pillBg: 'rgba(220,38,38,0.24)',
      pillBorder: 'rgba(248,113,113,0.55)',
      tag: 'MOTORSPORT',
    };
  }
  if (/ufc|mma|boxing|combat|wwe|wrestling/.test(s)) {
    return {
      leftBg: '#ea580c',
      leftBg2: '#7c2d12',
      rightBg: '#9d174d',
      rightBg2: '#500724',
      glowL: 'rgba(251,146,60,0.40)',
      glowR: 'rgba(244,114,182,0.32)',
      accent: '#fb923c',
      accentB: '#f472b6',
      accentSoft: '#fed7aa',
      pillBg: 'rgba(234,88,12,0.24)',
      pillBorder: 'rgba(251,146,60,0.55)',
      tag: /wrestling|wwe/.test(s) ? 'WRESTLING' : 'COMBAT',
    };
  }
  if (/basketball|nba|wnba/.test(s)) {
    return {
      leftBg: '#d97706',
      leftBg2: '#78350f',
      rightBg: '#3730a3',
      rightBg2: '#1e1b4b',
      glowL: 'rgba(251,191,36,0.38)',
      glowR: 'rgba(129,140,248,0.34)',
      accent: '#fbbf24',
      accentB: '#818cf8',
      accentSoft: '#fde68a',
      pillBg: 'rgba(217,119,6,0.24)',
      pillBorder: 'rgba(251,191,36,0.55)',
      tag: 'BASKETBALL',
    };
  }
  if (/hockey|nhl/.test(s)) {
    return {
      leftBg: '#0369a1',
      leftBg2: '#0c4a6e',
      rightBg: '#1e3a8a',
      rightBg2: '#172554',
      glowL: 'rgba(56,189,248,0.40)',
      glowR: 'rgba(147,197,253,0.34)',
      accent: '#38bdf8',
      accentB: '#93c5fd',
      accentSoft: '#bae6fd',
      pillBg: 'rgba(14,165,233,0.22)',
      pillBorder: 'rgba(125,211,252,0.52)',
      tag: 'HOCKEY',
    };
  }
  if (/tennis|golf/.test(s)) {
    return {
      leftBg: '#059669',
      leftBg2: '#064e3b',
      rightBg: '#0f766e',
      rightBg2: '#134e4a',
      glowL: 'rgba(52,211,153,0.40)',
      glowR: 'rgba(163,230,53,0.34)',
      accent: '#34d399',
      accentB: '#a3e635',
      accentSoft: '#bef264',
      pillBg: 'rgba(16,185,129,0.22)',
      pillBorder: 'rgba(163,230,53,0.50)',
      tag: s.toUpperCase(),
    };
  }
  if (/rugby|baseball|nfl|american/.test(s)) {
    return {
      leftBg: '#1d4ed8',
      leftBg2: '#1e3a8a',
      rightBg: '#0f766e',
      rightBg2: '#115e59',
      glowL: 'rgba(96,165,250,0.40)',
      glowR: 'rgba(52,211,153,0.32)',
      accent: '#60a5fa',
      accentB: '#34d399',
      accentSoft: '#bfdbfe',
      pillBg: 'rgba(59,130,246,0.22)',
      pillBorder: 'rgba(96,165,250,0.52)',
      tag: /nfl|american/.test(s) ? 'NFL' : s.toUpperCase(),
    };
  }
  return {
    leftBg: '#1d4ed8',
    leftBg2: '#1e293b',
    rightBg: '#6d28d9',
    rightBg2: '#3b0764',
    glowL: 'rgba(96,165,250,0.38)',
    glowR: 'rgba(167,139,250,0.34)',
    accent: '#60a5fa',
    accentB: '#a78bfa',
    accentSoft: '#ddd6fe',
    pillBg: 'rgba(96,165,250,0.22)',
    pillBorder: 'rgba(167,139,250,0.52)',
    tag: (s && s.toLowerCase() !== 'other') ? s.toUpperCase() : 'SPORTS',
  };
}

// Circular frosted emblem crest (builds on 3883fed split-crest design so dark/light logos both pop)
function circularCrest(dataUri, cx, cy, r, name, accentHex, plateId) {
  if (dataUri) {
    const imgSize = Math.round(r * 1.42);
    const ix = Math.round(cx - imgSize / 2);
    const iy = Math.round(cy - imgSize / 2);
    return `<g>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${plateId})" stroke="rgba(255,255,255,0.48)" stroke-width="3.5"/>
      <image href="${dataUri}" x="${ix}" y="${iy}" width="${imgSize}" height="${imgSize}" preserveAspectRatio="xMidYMid meet"/>
    </g>`;
  }
  const label = escXml(initialsOf(name));
  const fs = label.length >= 3 ? Math.round(r * 0.48) : Math.round(r * 0.56);
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(10,16,30,0.74)" stroke="${accentHex}" stroke-width="3.5"/>
    <text x="${cx}" y="${cy + Math.round(fs * 0.35)}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${fs}" letter-spacing="1.5">${label}</text>
  </g>`;
}

function teamNameSize(name) {
  const len = String(name || '').length;
  if (len <= 9) return 36;
  if (len <= 14) return 30;
  if (len <= 20) return 26;
  return 22;
}

function buildCardSvg(info, imgA, imgB, imgEvent) {
  const title = String(info.title || info.eventName || 'Live Sports').trim();
  const teamA = String(info.teamA || '').trim();
  const teamB = String(info.teamB || '').trim();
  const isMatchup = !!(teamA && teamB && teamA.toLowerCase() !== teamB.toLowerCase());
  const rawTime = String(info.time || info.timeDisplay || '').trim();
  const rawStartTime = String(info.startTime || '').trim();
  const rawSport = String(info.sport || '').trim();
  const isLive = info.isLive === true || info.isLive === 'true';
  const isBreak = info.isBreak === true || info.isBreak === 'true';
  const isEnded = info.isEnded === true || info.isEnded === 'true';
  const theme = sportAccentTheme(rawSport, isLive);
  const rawStatus = String(info.statusLabel || '').trim().toUpperCase();
  const subDetail = String(info.subDetail || '').trim();

  let statusFill = '#d97706';
  let statusAccent = '#fbbf24';
  let statusText = 'UPCOMING';

  if (isLive || rawStatus === 'LIVE NOW' || rawStatus === 'LIVE') {
    statusFill = '#e11d48';
    statusAccent = '#fda4af';
    statusText = 'LIVE';
  } else if (isBreak || rawStatus === 'IN BREAK') {
    statusFill = '#0284c7';
    statusAccent = '#7dd3fc';
    statusText = 'IN BREAK';
  } else if (isEnded || rawStatus === 'HIGHLIGHTS' || rawStatus === 'ENDED') {
    statusFill = rawStatus === 'HIGHLIGHTS' ? '#059669' : '#334155';
    statusAccent = rawStatus === 'HIGHLIGHTS' ? '#6ee7b7' : '#cbd5e1';
    statusText = rawStatus === 'HIGHLIGHTS' ? 'HIGHLIGHTS' : 'ENDED';
  } else if (rawStatus === 'STREAM' || rawStatus === '24/7 LIVE') {
    statusFill = '#334155';
    statusAccent = '#cbd5e1';
    statusText = rawStatus;
  }

  const pillW = Math.max(114, 56 + statusText.length * 13);
  const isDateOrClockStr = /\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/20\d{2}\b|\b\d{1,2}:\d{2}\s*(?:AM|PM|UTC|GMT|[A-Z]{2,5})\b/i.test(rawTime);
  const looksLikeScore = !isDateOrClockStr && /(?:\d+\s*-\s*\d+|\d+\/\d+|\b(?:ov|ht|ft|stumps|tea|lunch|q[1-4]|set\s*\d)\b)/i.test(rawTime);
  // Show exact start time in the large bottom-right footer (when it started or will start)
  const resolvedStartTime = rawStartTime || (!looksLikeScore ? rawTime : '');
  const timeText = escXml(trunc(resolvedStartTime.toUpperCase(), 38));

  // Detect live score / match clock in `rawTime`, splitting cleanly without leaving unbalanced parentheses
  const rawScoreUpper = looksLikeScore && rawTime ? rawTime.trim().toUpperCase() : '';
  let scoreLines = [];
  if (rawScoreUpper) {
    if (isMatchup && rawScoreUpper.length > 22) {
      const targetSplit = rawScoreUpper.match(/^(.+?)\s*\(\s*([^()]+?)\s*,\s*(TARGET\s+[^)]+)\)\s*(?:·\s*(.+))?$/);
      if (targetSplit) {
        const line1 = `${targetSplit[1].trim()} (${targetSplit[2].trim()})`;
        const line2 = targetSplit[4] ? `${targetSplit[3].trim()} · ${targetSplit[4].trim()}` : targetSplit[3].trim();
        scoreLines = [trunc(line1, 26), trunc(line2, 26)];
      } else {
        const dotIdx = rawScoreUpper.indexOf(' · ');
        if (dotIdx > 0) {
          scoreLines = [trunc(rawScoreUpper.slice(0, dotIdx), 26), trunc(rawScoreUpper.slice(dotIdx + 3), 26)];
        } else {
          scoreLines = [trunc(rawScoreUpper, 28)];
        }
      }
    } else {
      scoreLines = [trunc(rawScoreUpper, 28)];
    }
  }
  const centerScoreSub = scoreLines.map(escXml).join(' ');
  const compHeaderRaw = isMatchup ? title : (subDetail || title);
  const compHeaderClean = trunc(compHeaderRaw.toUpperCase(), 38);

  if (info.isChannel === true || info.isChannel === 'true') {
    const chName = teamA || title;
    const chLogo = imgA || imgEvent || imgB;
    const chLines = wrapLines(chName, 20, 2);
    const chFs = chLines.length > 1 ? 36 : (chName.length <= 14 ? 44 : 34);
    const chFootLeft = escXml(trunc(`${theme.tag} · 24/7 CHANNEL`, 42));
    const chPlateId = (chLogo && LIGHT_LOGO_CACHE.get(chLogo)) ? 'darkCrestPlate' : 'chCrestPlate';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
      <defs>
        <linearGradient id="bgLeft" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${theme.leftBg}"/>
          <stop offset="100%" stop-color="${theme.leftBg2}"/>
        </linearGradient>
        <linearGradient id="bgRight" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${theme.rightBg}"/>
          <stop offset="100%" stop-color="${theme.rightBg2}"/>
        </linearGradient>
        <clipPath id="rightHalf">
          <polygon points="540,0 960,0 960,540 420,540"/>
        </clipPath>
        <linearGradient id="chCrestPlate" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(255,255,255,0.88)"/>
          <stop offset="100%" stop-color="rgba(255,255,255,0.68)"/>
        </linearGradient>
        <linearGradient id="darkCrestPlate" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(15,23,42,0.88)"/>
          <stop offset="100%" stop-color="rgba(15,23,42,0.72)"/>
        </linearGradient>
        <radialGradient id="glowL" cx="0.22" cy="0.46" r="0.46">
          <stop offset="0%" stop-color="${theme.glowL}"/>
          <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
        </radialGradient>
        <radialGradient id="glowR" cx="0.78" cy="0.46" r="0.46">
          <stop offset="0%" stop-color="${theme.glowR}"/>
          <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
        </radialGradient>
        <clipPath id="chFootClip">
          <rect x="32" y="468" width="720" height="72"/>
        </clipPath>
      </defs>
      <rect width="960" height="540" fill="url(#bgLeft)"/>
      <rect width="960" height="540" fill="url(#bgRight)" clip-path="url(#rightHalf)"/>
      <rect width="960" height="540" fill="url(#glowL)"/>
      <rect width="960" height="540" fill="url(#glowR)"/>
      <polygon points="528,0 554,0 434,540 408,540" fill="rgba(255,255,255,0.08)"/>

      <rect x="0" y="0" width="960" height="78" fill="rgba(5,9,18,0.28)"/>
      <rect x="28" y="19" width="154" height="40" rx="20" fill="#e11d48"/>
      <circle cx="50" cy="39" r="5" fill="#ffffff"/>
      <text x="64" y="45" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="18" letter-spacing="1.2">LIVE 24/7</text>

      ${circularCrest(chLogo, 210, 266, 98, chName, theme.accent, chPlateId)}
      <text x="364" y="${chLines.length > 1 ? 236 : 260}" fill="rgba(0,0,0,0.5)" font-family="DejaVu Sans" font-weight="bold" font-size="${chFs}">${escXml(chLines[0])}</text>
      <text x="364" y="${chLines.length > 1 ? 233 : 257}" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${chFs}">${escXml(chLines[0])}</text>
      ${chLines[1] ? `
        <text x="364" y="286" fill="rgba(0,0,0,0.5)" font-family="DejaVu Sans" font-weight="bold" font-size="${chFs}">${escXml(chLines[1])}</text>
        <text x="364" y="283" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${chFs}">${escXml(chLines[1])}</text>
      ` : ''}
      <text x="364" y="${chLines.length > 1 ? 326 : 302}" fill="#e2e8f0" font-family="DejaVu Sans" font-weight="bold" font-size="22" letter-spacing="0.4">24/7 Live Channel</text>

      <rect x="0" y="468" width="960" height="72" fill="rgba(5,9,18,0.68)"/>
      <text x="32" y="511" fill="#f1f5f9" font-family="DejaVu Sans" font-weight="bold" font-size="19" letter-spacing="0.7" clip-path="url(#chFootClip)">${chFootLeft}</text>
      <text x="932" y="514" text-anchor="end" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="28" letter-spacing="0.8">LIVE TV</text>
    </svg>`;
  }

  let bodySvg = '';
  if (isMatchup) {
    const logoA = imgA || '';
    const logoB = imgB || '';
    const linesA = teamA.length > 18 ? wrapLines(teamA, 18, 2) : [teamA];
    const linesB = teamB.length > 18 ? wrapLines(teamB, 18, 2) : [teamB];
    const fsA = linesA.length > 1 ? 23 : teamNameSize(teamA);
    const fsB = linesB.length > 1 ? 23 : teamNameSize(teamB);
    const showEventBadge = !!(imgEvent && imgEvent !== logoA && imgEvent !== logoB);
    const scoreOne = scoreLines[0] || '';
    const scoreTwo = scoreLines[1] || '';
    const scoreFs = scoreTwo
      ? 24
      : (scoreOne.length <= 10 ? 40 : (scoreOne.length <= 16 ? 35 : (scoreOne.length <= 22 ? 30 : 25)));

    bodySvg = `
      ${showEventBadge ? `
        <circle cx="480" cy="116" r="28" fill="rgba(255,255,255,0.22)"/>
        <image href="${imgEvent}" x="460" y="96" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>
      ` : ''}
      ${circularCrest(logoA, 184, 236, 84, teamA, theme.accent, 'crestPlate')}
      ${circularCrest(logoB, 776, 236, 84, teamB, theme.accentB, 'crestPlate')}

      ${scoreLines.length ? `
        <text x="480" y="${scoreTwo ? 202 : 212}" text-anchor="middle" fill="rgba(0,0,0,0.65)" font-family="DejaVu Sans" font-weight="bold" font-size="17" letter-spacing="2.0">${isLive ? 'LIVE SCORE' : 'FINAL'}</text>
        <text x="480" y="${scoreTwo ? 200 : 210}" text-anchor="middle" fill="${statusAccent}" font-family="DejaVu Sans" font-weight="bold" font-size="17" letter-spacing="2.0">${isLive ? 'LIVE SCORE' : 'FINAL'}</text>
        <text x="480" y="${(scoreTwo ? 236 : 252) + 2}" text-anchor="middle" fill="rgba(0,0,0,0.72)" font-family="DejaVu Sans" font-weight="bold" font-size="${scoreFs}">${escXml(scoreOne)}</text>
        <text x="480" y="${scoreTwo ? 236 : 252}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${scoreFs}">${escXml(scoreOne)}</text>
        ${scoreTwo ? `
          <text x="480" y="270" text-anchor="middle" fill="rgba(0,0,0,0.72)" font-family="DejaVu Sans" font-weight="bold" font-size="22">${escXml(scoreTwo)}</text>
          <text x="480" y="268" text-anchor="middle" fill="#e2e8f0" font-family="DejaVu Sans" font-weight="bold" font-size="22">${escXml(scoreTwo)}</text>
        ` : ''}
      ` : `
        <circle cx="480" cy="236" r="38" fill="rgba(6,10,20,0.78)" stroke="rgba(255,255,255,0.35)" stroke-width="2.5"/>
        <text x="480" y="246" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="28" letter-spacing="2">VS</text>
      `}

      <text x="184" y="${linesA.length > 1 ? 375 : 385}" text-anchor="middle" fill="rgba(0,0,0,0.55)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsA}">${escXml(linesA[0])}</text>
      <text x="184" y="${linesA.length > 1 ? 372 : 382}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${fsA}">${escXml(linesA[0])}</text>
      ${linesA[1] ? `
        <text x="184" y="405" text-anchor="middle" fill="rgba(0,0,0,0.55)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsA}">${escXml(linesA[1])}</text>
        <text x="184" y="402" text-anchor="middle" fill="#f1f5f9" font-family="DejaVu Sans" font-weight="bold" font-size="${fsA}">${escXml(linesA[1])}</text>
      ` : ''}
      <text x="776" y="${linesB.length > 1 ? 375 : 385}" text-anchor="middle" fill="rgba(0,0,0,0.55)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsB}">${escXml(linesB[0])}</text>
      <text x="776" y="${linesB.length > 1 ? 372 : 382}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${fsB}">${escXml(linesB[0])}</text>
      ${linesB[1] ? `
        <text x="776" y="405" text-anchor="middle" fill="rgba(0,0,0,0.55)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsB}">${escXml(linesB[1])}</text>
        <text x="776" y="402" text-anchor="middle" fill="#f1f5f9" font-family="DejaVu Sans" font-weight="bold" font-size="${fsB}">${escXml(linesB[1])}</text>
      ` : ''}
    `;
  } else {
    const mainName = teamA || title;
    const mainLogo = imgEvent || imgA || imgB;
    const titleLines = wrapLines(mainName, 20, 2);
    const fsMain = titleLines.length > 1 ? 36 : (mainName.length <= 14 ? 44 : 34);
    const subLine = (subDetail && subDetail.toLowerCase() !== mainName.toLowerCase())
      ? subDetail
      : (title && title.toLowerCase() !== mainName.toLowerCase() ? title : '');
    const singleScoreFs = centerScoreSub
      ? (centerScoreSub.length <= 16 ? 34 : 28)
      : 32;

    bodySvg = `
      ${circularCrest(mainLogo, 210, 266, 98, mainName, theme.accent, 'crestPlate')}
      <text x="364" y="${titleLines.length > 1 ? 236 : 260}" fill="rgba(0,0,0,0.5)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsMain}">${escXml(titleLines[0])}</text>
      <text x="364" y="${titleLines.length > 1 ? 233 : 257}" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${fsMain}">${escXml(titleLines[0])}</text>
      ${titleLines[1] ? `
        <text x="364" y="286" fill="rgba(0,0,0,0.5)" font-family="DejaVu Sans" font-weight="bold" font-size="${fsMain}">${escXml(titleLines[1])}</text>
        <text x="364" y="283" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${fsMain}">${escXml(titleLines[1])}</text>
      ` : ''}
      ${subLine ? `<text x="364" y="${titleLines.length > 1 ? 326 : 302}" fill="#e2e8f0" font-family="DejaVu Sans" font-weight="bold" font-size="22" letter-spacing="0.4">${escXml(trunc(subLine, 34))}</text>` : ''}
      ${centerScoreSub ? `
        <text x="364" y="${(titleLines.length > 1 ? 378 : 356) + 2}" fill="rgba(0,0,0,0.7)" font-family="DejaVu Sans" font-weight="bold" font-size="${singleScoreFs}" letter-spacing="0.6">${centerScoreSub}</text>
        <text x="364" y="${titleLines.length > 1 ? 378 : 356}" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${singleScoreFs}" letter-spacing="0.6">${centerScoreSub}</text>
      ` : ''}
    `;
  }

  const hasFootTime = !!timeText;
  const rightFootText = hasFootTime ? timeText : statusText;
  const rightFootFs = !hasFootTime
    ? 36
    : (rightFootText.length <= 16 ? 40 : (rightFootText.length <= 21 ? 34 : (rightFootText.length <= 25 ? 29 : (rightFootText.length <= 29 ? 25 : 22))));
  const estRightW = Math.round(rightFootText.length * rightFootFs * 0.65);
  const footLeftMaxX = Math.max(220, 932 - estRightW - 28);
  const maxLeftChars = Math.max(10, Math.floor((footLeftMaxX - 32) / 13.6));
  const compFoot = (isMatchup && subDetail && subDetail.toLowerCase() !== title.toLowerCase())
    ? `${theme.tag} · ${subDetail.toUpperCase()}`
    : (compHeaderClean && compHeaderClean !== teamA.toUpperCase() ? `${theme.tag} · ${compHeaderClean}` : `${theme.tag} · MATCHDAY`);
  const footLeftText = escXml(trunc(compFoot, maxLeftChars));
  const rightFootY = 504 + Math.round(rightFootFs * 0.36);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
    <defs>
      <linearGradient id="bgLeft" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${theme.leftBg}"/>
        <stop offset="100%" stop-color="${theme.leftBg2}"/>
      </linearGradient>
      <linearGradient id="bgRight" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${theme.rightBg}"/>
        <stop offset="100%" stop-color="${theme.rightBg2}"/>
      </linearGradient>
      <clipPath id="rightHalf">
        <polygon points="540,0 960,0 960,540 420,540"/>
      </clipPath>
      <clipPath id="footLeftClip">
        <rect x="32" y="468" width="${footLeftMaxX - 32}" height="72"/>
      </clipPath>
      <linearGradient id="crestPlate" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(255,255,255,0.34)"/>
        <stop offset="100%" stop-color="rgba(255,255,255,0.14)"/>
      </linearGradient>
      <radialGradient id="glowL" cx="0.22" cy="0.46" r="0.46">
        <stop offset="0%" stop-color="${theme.glowL}"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
      </radialGradient>
      <radialGradient id="glowR" cx="0.78" cy="0.46" r="0.46">
        <stop offset="0%" stop-color="${theme.glowR}"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
      </radialGradient>
    </defs>

    <!-- Bold Split Background -->
    <rect width="960" height="540" fill="url(#bgLeft)"/>
    <rect width="960" height="540" fill="url(#bgRight)" clip-path="url(#rightHalf)"/>
    <rect width="960" height="540" fill="url(#glowL)"/>
    <rect width="960" height="540" fill="url(#glowR)"/>
    <polygon points="528,0 554,0 434,540 408,540" fill="rgba(255,255,255,0.08)"/>

    <!-- Minimalist Top Bar: Status Top-Left -->
    <rect x="0" y="0" width="960" height="78" fill="rgba(5,9,18,0.28)"/>
    <rect x="28" y="19" width="${pillW}" height="40" rx="20" fill="${statusFill}"/>
    <circle cx="50" cy="39" r="5" fill="#ffffff"/>
    <text x="64" y="45" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="18" letter-spacing="1.2">${statusText}</text>

    ${bodySvg}

    <!-- Minimalist Footer: Competition / Detail + Large Start Time (no box) -->
    <rect x="0" y="468" width="960" height="72" fill="rgba(5,9,18,0.68)"/>
    <text x="32" y="511" fill="#f1f5f9" font-family="DejaVu Sans" font-weight="bold" font-size="19" letter-spacing="0.7" clip-path="url(#footLeftClip)">${footLeftText}</text>
    <text x="932" y="${rightFootY + 2}" text-anchor="end" fill="rgba(0,0,0,0.75)" font-family="DejaVu Sans" font-weight="bold" font-size="${rightFootFs}" letter-spacing="0.5">${rightFootText}</text>
    <text x="932" y="${rightFootY}" text-anchor="end" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="${rightFootFs}" letter-spacing="0.5">${rightFootText}</text>
  </svg>`;
}

function buildTvCardSvg(info, logoDataUri = '') {
  const title = String(info.title || 'Live TV').trim();
  const shape = info.shape === 'square' ? 'square' : 'landscape';
  const isLight = !!(logoDataUri && LIGHT_LOGO_CACHE.get(logoDataUri));
  const haloDef = isLight
    ? `<defs><filter id="darkHalo" x="-15%" y="-15%" width="130%" height="130%"><feMorphology in="SourceAlpha" operator="dilate" radius="3.5" result="dilated"/><feFlood flood-color="#0f172a" flood-opacity="0.92" result="ink"/><feComposite in="ink" in2="dilated" operator="in" result="outline"/><feMerge><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`
    : '';
  const haloAttr = isLight ? ' filter="url(#darkHalo)"' : '';

  if (shape === 'square') {
    const lines = wrapLines(title, 18, 2);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <title>${escXml(title)}</title>
      ${haloDef}
      <rect width="512" height="512" fill="#ffffff"/>
      ${logoDataUri
        ? `<image href="${logoDataUri}" x="56" y="56" width="400" height="400" preserveAspectRatio="xMidYMid meet"${haloAttr}/>`
        : `<circle cx="256" cy="210" r="84" fill="#0f172a"/>
           <text x="256" y="228" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="48" letter-spacing="2">${escXml(initialsOf(title))}</text>
           <text x="256" y="346" text-anchor="middle" fill="#0f172a" font-family="DejaVu Sans" font-weight="bold" font-size="28">${escXml(lines[0])}</text>
           ${lines[1] ? `<text x="256" y="382" text-anchor="middle" fill="#334155" font-family="DejaVu Sans" font-weight="bold" font-size="24">${escXml(lines[1])}</text>` : ''}`}
    </svg>`;
  }

  // 960x540 Pure White Landscape Card with Centered Channel Logo (for JioTV+ and ClownTV)
  const lines = wrapLines(title, 22, 2);
  const fs = lines.length > 1 ? 38 : (title.length <= 16 ? 44 : 34);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
    <title>${escXml(title)}</title>
    ${haloDef}
    <rect width="960" height="540" fill="#ffffff"/>
    ${logoDataUri
      ? `<image href="${logoDataUri}" x="130" y="60" width="700" height="420" preserveAspectRatio="xMidYMid meet"${haloAttr}/>`
      : `<circle cx="480" cy="212" r="88" fill="#0f172a"/>
         <text x="480" y="232" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans" font-weight="bold" font-size="52" letter-spacing="2">${escXml(initialsOf(title))}</text>
         <text x="480" y="${lines.length > 1 ? 356 : 370}" text-anchor="middle" fill="#0f172a" font-family="DejaVu Sans" font-weight="bold" font-size="${fs}">${escXml(lines[0])}</text>
         ${lines[1] ? `<text x="480" y="402" text-anchor="middle" fill="#334155" font-family="DejaVu Sans" font-weight="bold" font-size="${fs - 4}">${escXml(lines[1])}</text>` : ''}`}
  </svg>`;
}

function renderSvgToPng(svg, targetWidth = 0) {
  const opts = {
    shapeRendering: 2,
    textRendering: 2,
    imageRendering: 0,
    font: {
      fontFiles: FONT_FILES,
      loadSystemFonts: true,
      defaultFontFamily: 'DejaVu Sans',
      sansSerifFamily: 'DejaVu Sans',
    },
  };
  if (targetWidth > 0) opts.fitTo = { mode: 'width', value: targetWidth };
  const resvg = new Resvg(svg, opts);
  return Buffer.from(resvg.render().asPng());
}

function renderBrandIconPng(w = 512, h = 512) {
  const isWide = w > h;
  const cx = w / 2;
  const cy = isWide ? h * 0.45 : h * 0.43;
  const fw = isWide ? 240 : 210;
  const fh = isWide ? 150 : 140;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="brandBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0b0e14"/>
        <stop offset="100%" stop-color="#141b29"/>
      </linearGradient>
      <linearGradient id="brandAcc" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#e11d48"/>
        <stop offset="100%" stop-color="#f59e0b"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#brandBg)"/>
    <circle cx="${cx}" cy="${cy}" r="${Math.min(w, h) * 0.34}" fill="#e11d48" fill-opacity="0.09"/>
    <rect x="${cx - fw / 2}" y="${cy - fh / 2}" width="${fw}" height="${fh}" rx="20" fill="#0d121c" stroke="url(#brandAcc)" stroke-width="8"/>
    <polygon points="${cx - 24},${cy - 34} ${cx - 24},${cy + 34} ${cx + 38},${cy}" fill="#fbbf24"/>
    <text x="${cx}" y="${cy + fh / 2 + 56}" text-anchor="middle" fill="#f8fafc" font-family="DejaVu Sans" font-weight="bold" font-size="${isWide ? 36 : 34}" letter-spacing="4">CLOWNTV</text>
    <text x="${cx}" y="${cy + fh / 2 + 86}" text-anchor="middle" fill="#94a3b8" font-family="DejaVu Sans" font-weight="bold" font-size="16" letter-spacing="3">LIVE TV · SPORTS</text>
  </svg>`;
  return renderSvgToPng(svg);
}

async function renderTvCardPngDetailed(info, cacheKey) {
  const key = 'tv|' + String(cacheKey || JSON.stringify(info || {}));
  const now = Date.now();
  const hit = CARD_CACHE.get(key);
  if (hit && hit.exp > now) return { buf: hit.buf, fallbackUsed: !!hit.fallbackUsed };
  if (CARD_INFLIGHT.has(key)) return CARD_INFLIGHT.get(key);

  const task = (async () => {
    const requestedLogo = !!(info && String(info.logo || '').trim());
    const logoUri = requestedLogo ? await fetchImageDataUri(info.logo) : '';
    const fallbackUsed = requestedLogo && !logoUri;
    const png = renderSvgToPng(buildTvCardSvg(info, logoUri), info && info.shape === 'square' ? 0 : 640);
    if (!fallbackUsed) {
      if (CARD_CACHE.size >= CARD_MAX) {
        const firstKey = CARD_CACHE.keys().next().value;
        if (firstKey) CARD_CACHE.delete(firstKey);
      }
      CARD_CACHE.set(key, { buf: png, exp: Date.now() + CARD_TTL_MS, fallbackUsed: false });
    }
    return { buf: png, fallbackUsed };
  })().finally(() => {
    CARD_INFLIGHT.delete(key);
  });
  CARD_INFLIGHT.set(key, task);
  return task;
}

async function renderTvCardPng(info, cacheKey) {
  const out = await renderTvCardPngDetailed(info, cacheKey);
  return out.buf;
}

async function renderSportsCardPng(info, cacheKey) {
  const key = String(cacheKey || JSON.stringify(info || {}));
  const now = Date.now();
  const hit = CARD_CACHE.get(key);
  if (hit && hit.exp > now) return hit.buf;
  if (CARD_INFLIGHT.has(key)) return CARD_INFLIGHT.get(key);

  const task = (async () => {
    const isCh = info.isChannel === true || info.isChannel === 'true';
    const cleanCrestUrl = (u) => {
      const s = String(u || '').trim();
      if (!s) return '';
      if (!isCh && ((info.eventLogo && s === info.eventLogo) || /\/unique-tournament\//i.test(s))) return '';
      return s;
    };
    let urlA = cleanCrestUrl(info.teamAImg);
    let urlB = cleanCrestUrl(info.teamBImg);
    let urlEv = (info.eventLogo && info.eventLogo !== urlA && info.eventLogo !== urlB) ? info.eventLogo : '';
    if (!urlA && info.teamA) {
      urlA = isCh
        ? teamLogoResolver.getInstantChannelLogo(info.teamA, info.sport || '')
        : await teamLogoResolver.resolveTeamLogo(info.teamA, info.sport || '', 2400).catch(() => '');
    }
    if (!isCh && !urlB && info.teamB && info.teamB !== info.teamA) {
      urlB = await teamLogoResolver.resolveTeamLogo(info.teamB, info.sport || '', 2400).catch(() => '');
    }
    if (!urlEv && (info.title || info.sport)) {
      urlEv = teamLogoResolver.getInstantEventLogo(info.title, info.sport || '');
    }

    let [imgA, imgB, imgEvent] = await Promise.all([
      fetchImageDataUri(urlA),
      fetchImageDataUri(urlB),
      urlEv && urlEv !== urlA && urlEv !== urlB ? fetchImageDataUri(urlEv) : Promise.resolve(''),
    ]);
    if (!isCh && !imgA && info.teamA && urlA) {
      const fbA = await teamLogoResolver.resolveTeamLogo(info.teamA, info.sport || '', 1500).catch(() => '');
      if (fbA && fbA !== urlA) imgA = await fetchImageDataUri(fbA);
    } else if (isCh && !imgA && info.teamA) {
      const fbCh = teamLogoResolver.getInstantChannelLogo(info.teamA, info.sport || '');
      if (fbCh && fbCh !== urlA) imgA = await fetchImageDataUri(fbCh);
    }
    if (!isCh && !imgB && info.teamB && info.teamB !== info.teamA && urlB) {
      const fbB = await teamLogoResolver.resolveTeamLogo(info.teamB, info.sport || '', 1500).catch(() => '');
      if (fbB && fbB !== urlB) imgB = await fetchImageDataUri(fbB);
    }
    const svg = buildCardSvg(info, imgA, imgB, imgEvent);
    const png = renderSvgToPng(svg, 640);
    if (CARD_CACHE.size >= CARD_MAX) {
      const firstKey = CARD_CACHE.keys().next().value;
      if (firstKey) CARD_CACHE.delete(firstKey);
    }
    CARD_CACHE.set(key, { buf: png, exp: Date.now() + CARD_TTL_MS });
    return png;
  })().finally(() => {
    CARD_INFLIGHT.delete(key);
  });
  CARD_INFLIGHT.set(key, task);
  return task;
}

module.exports = {
  renderSportsCardPng,
  renderTvCardPng,
  renderTvCardPngDetailed,
  renderBrandIconPng,
  buildCardSvg,
  buildTvCardSvg,
};
