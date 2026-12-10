'use strict';

const fs = require('node:fs');

const CACHE_FILE = '/tmp/team_logos_cache.json';
const HIT_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 20 * 60 * 1000;
const MAX_CACHE = 2500;

const LOGO_CACHE = new Map();
const INFLIGHT = new Map();

// Load persistent disk cache if present
try {
  if (fs.existsSync(CACHE_FILE)) {
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    const now = Date.now();
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === 'object' && v.exp > now) {
          LOGO_CACHE.set(k, v);
        }
      }
    }
  }
} catch (_) {}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const out = {};
      const now = Date.now();
      for (const [k, v] of LOGO_CACHE.entries()) {
        if (v && v.exp > now) out[k] = v;
      }
      fs.writeFile(CACHE_FILE, JSON.stringify(out), () => {});
    } catch (_) {}
  }, 4000);
  if (saveTimer.unref) saveTimer.unref();
}

const COUNTRY_ISO = {
  india: 'in', ind: 'in',
  pakistan: 'pk', pak: 'pk',
  bangladesh: 'bd', ban: 'bd', bd: 'bd',
  australia: 'au', aus: 'au',
  england: 'gb-eng', eng: 'gb-eng',
  scotland: 'gb-sct', sco: 'gb-sct',
  wales: 'gb-wls', wal: 'gb-wls',
  ireland: 'ie', ire: 'ie',
  'northern ireland': 'gb-nir',
  'new zealand': 'nz', nz: 'nz',
  'south africa': 'za', sa: 'za', rsa: 'za',
  'sri lanka': 'lk', sl: 'lk',
  afghanistan: 'af', afg: 'af',
  zimbabwe: 'zw', zim: 'zw',
  netherlands: 'nl', ned: 'nl', holland: 'nl',
  nepal: 'np', nep: 'np',
  oman: 'om', omn: 'om',
  uae: 'ae', 'united arab emirates': 'ae',
  usa: 'us', 'united states': 'us',
  canada: 'ca', can: 'ca',
  namibia: 'na', nam: 'na',
  uganda: 'ug', kenya: 'ke',
  'hong kong': 'hk', singapore: 'sg', malaysia: 'my', thailand: 'th',
  france: 'fr', fra: 'fr',
  germany: 'de', ger: 'de',
  spain: 'es', esp: 'es',
  italy: 'it', ita: 'it',
  portugal: 'pt', por: 'pt',
  brazil: 'br', bra: 'br',
  argentina: 'ar', arg: 'ar',
  uruguay: 'uy', uru: 'uy',
  colombia: 'co', col: 'co',
  chile: 'cl', chi: 'cl',
  ecuador: 'ec', peru: 'pe', paraguay: 'py', bolivia: 'bo', venezuela: 've',
  mexico: 'mx', mex: 'mx', 'costa rica': 'cr', panama: 'pa', jamaica: 'jm',
  japan: 'jp', jpn: 'jp',
  'south korea': 'kr', korea: 'kr', 'korea republic': 'kr',
  china: 'cn', 'saudi arabia': 'sa', qatar: 'qa', bahrain: 'bh', kuwait: 'kw',
  iran: 'ir', iraq: 'iq', jordan: 'jo',
  morocco: 'ma', egypt: 'eg', nigeria: 'ng', senegal: 'sn', cameroon: 'cm',
  ghana: 'gh', algeria: 'dz', tunisia: 'tn', 'ivory coast': 'ci',
  poland: 'pl', belgium: 'be', croatia: 'hr', switzerland: 'ch', austria: 'at',
  denmark: 'dk', sweden: 'se', norway: 'no', finland: 'fi',
  turkey: 'tr', greece: 'gr', ukraine: 'ua', czechia: 'cz', 'czech republic': 'cz',
  hungary: 'hu', romania: 'ro', serbia: 'rs',
};

const DIRECT_TEAM_OR_LEAGUE_LOGOS = {
  'west indies': 'https://a.espncdn.com/i/teamlogos/cricket/500/4.png',
  wi: 'https://a.espncdn.com/i/teamlogos/cricket/500/4.png',
  'formula 1': 'https://a.espncdn.com/i/leaguelogos/rpm/500/f1.png',
  f1: 'https://a.espncdn.com/i/leaguelogos/rpm/500/f1.png',
  motogp: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a0/Moto_Gp_logo.svg/512px-Moto_Gp_logo.svg.png',
  ufc: 'https://a.espncdn.com/i/leaguelogos/mma/500/ufc.png',
  wwe: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/03/WWE_Logo.svg/512px-WWE_Logo.svg.png',
  aew: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/59/All_Elite_Wrestling_logo_%282024%29.svg/512px-All_Elite_Wrestling_logo_%282024%29.svg.png',
  nba: 'https://a.espncdn.com/i/leaguelogos/leagues/500/nba.png',
  wnba: 'https://a.espncdn.com/i/leaguelogos/leagues/500/wnba.png',
  nfl: 'https://a.espncdn.com/i/leaguelogos/leagues/500/nfl.png',
  nhl: 'https://a.espncdn.com/i/leaguelogos/leagues/500/nhl.png',
  mlb: 'https://a.espncdn.com/i/leaguelogos/leagues/500/mlb.png',
  atp: 'https://a.espncdn.com/i/leaguelogos/tennis/500/atp.png',
  wta: 'https://a.espncdn.com/i/leaguelogos/tennis/500/wta.png',
  pga: 'https://a.espncdn.com/i/leaguelogos/golf/500/pga.png',
  'premier league': 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  'uefa champions league': 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png',
  'champions league': 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png',
  'la liga': 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  laliga: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  'serie a': 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
  bundesliga: 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png',
  'ligue 1': 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
  mls: 'https://a.espncdn.com/i/leaguelogos/soccer/500/19.png',
  'south australia': 'https://a.espncdn.com/i/teamlogos/cricket/500/1191.png',
  tasmania: 'https://a.espncdn.com/i/teamlogos/cricket/500/1192.png',
  'new south wales': 'https://a.espncdn.com/i/teamlogos/cricket/500/1189.png',
  'western australia': 'https://a.espncdn.com/i/teamlogos/cricket/500/1194.png',
  victoria: 'https://a.espncdn.com/i/teamlogos/cricket/500/1193.png',
  queensland: 'https://a.espncdn.com/i/teamlogos/cricket/500/1190.png',
  'perth scorchers women': 'https://a.espncdn.com/i/teamlogos/cricket/500/896405.png',
  'brisbane heat women': 'https://a.espncdn.com/i/teamlogos/cricket/500/896397.png',
  kasimpasa: 'https://a.espncdn.com/i/teamlogos/soccer/500/6870.png',
};

const DIRECT_CHANNEL_LOGOS = [
  [/\bdazn\b/i, 'https://i.imgur.com/2Z2EmZF.png'],
  [/\btnt\s*sports?\b/i, 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/d3/TNT_Sports_2021_logo.svg/960px-TNT_Sports_2021_logo.svg.png'],
  [/\bfubo\b/i, 'https://i.imgur.com/qFNRJLb.png'],
  [/\bsky\s*(?:live\s*event|sports?|f1|racing)\b/i, 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/eb/Sky_Sport_F1_-_Logo_2020.svg/960px-Sky_Sport_F1_-_Logo_2020.svg.png'],
  [/\bnetflix\b/i, 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/Netflix_2015_logo.svg/512px-Netflix_2015_logo.svg.png'],
  [/\bpersiana\b/i, 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQfa1LJy0816tRWD7ITg3sWkdlkoEIYdiddN4b9v3ZDtg&s=10'],
  [/\btvs\s*sports?\b/i, 'https://i.imgur.com/Lwwq62E.png'],
  [/\bfsbl\b/i, 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png'],
];

const SPORT_DEFAULT_EMBLEMS = {
  Cricket: 'https://a.espncdn.com/i/leaguelogos/cricket/500/icc.png',
  Football: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  Motorsport: 'https://a.espncdn.com/i/leaguelogos/rpm/500/f1.png',
  Basketball: 'https://a.espncdn.com/i/leaguelogos/leagues/500/nba.png',
  Hockey: 'https://a.espncdn.com/i/leaguelogos/leagues/500/nhl.png',
  Tennis: 'https://a.espncdn.com/i/leaguelogos/tennis/500/atp.png',
  Golf: 'https://a.espncdn.com/i/leaguelogos/golf/500/pga.png',
  Baseball: 'https://a.espncdn.com/i/leaguelogos/leagues/500/mlb.png',
  'MMA / Boxing': 'https://a.espncdn.com/i/leaguelogos/mma/500/ufc.png',
};

function getInstantChannelLogo(name, sport = '') {
  const raw = String(name || '').trim();
  if (!raw) return '';
  for (const [re, url] of DIRECT_CHANNEL_LOGOS) {
    if (re.test(raw)) return url;
  }
  return SPORT_DEFAULT_EMBLEMS[sport] || '';
}

function normalizeLookupName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(?:women'?s?|men'?s?|u-?\d{2}|xi|1st|2nd|a)\b$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getInstantTeamLogo(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';
  const low = raw.toLowerCase().trim();
  if (DIRECT_TEAM_OR_LEAGUE_LOGOS[low]) return DIRECT_TEAM_OR_LEAGUE_LOGOS[low];
  if (COUNTRY_ISO[low]) return `https://flagcdn.com/w160/${COUNTRY_ISO[low]}.png`;

  const stripped = normalizeLookupName(raw);
  if (DIRECT_TEAM_OR_LEAGUE_LOGOS[stripped]) return DIRECT_TEAM_OR_LEAGUE_LOGOS[stripped];
  if (COUNTRY_ISO[stripped]) return `https://flagcdn.com/w160/${COUNTRY_ISO[stripped]}.png`;

  // Also check prefixes like "Formula 1 · Abu Dhabi Grand Prix" or "MotoGP · Valencia"
  if (/\b(?:formula\s*1|f1)\b/i.test(raw)) return DIRECT_TEAM_OR_LEAGUE_LOGOS['formula 1'];
  if (/\bmotogp\b/i.test(raw)) return DIRECT_TEAM_OR_LEAGUE_LOGOS.motogp;
  if (/\bufc\b/i.test(raw)) return DIRECT_TEAM_OR_LEAGUE_LOGOS.ufc;
  if (/\bwwe\b/i.test(raw)) return DIRECT_TEAM_OR_LEAGUE_LOGOS.wwe;
  if (/\baew\b/i.test(raw)) return DIRECT_TEAM_OR_LEAGUE_LOGOS.aew;
  return '';
}

function getInstantEventLogo(eventName, sport) {
  const low = String(eventName || '').toLowerCase().trim();
  if (DIRECT_TEAM_OR_LEAGUE_LOGOS[low]) return DIRECT_TEAM_OR_LEAGUE_LOGOS[low];
  for (const [k, v] of Object.entries(DIRECT_TEAM_OR_LEAGUE_LOGOS)) {
    if (k.length >= 3 && low.includes(k)) return v;
  }
  return SPORT_DEFAULT_EMBLEMS[sport] || '';
}

function getCachedLogoSync(name, sport = '') {
  const instant = getInstantTeamLogo(name);
  if (instant) return instant;
  const key = `${String(sport || '').toLowerCase()}|${String(name || '').toLowerCase().trim()}`;
  const hit = LOGO_CACHE.get(key);
  if (hit && hit.exp > Date.now()) return hit.url || '';
  return '';
}

function setCacheEntry(key, url) {
  if (LOGO_CACHE.size >= MAX_CACHE) {
    const oldest = LOGO_CACHE.keys().next().value;
    if (oldest) LOGO_CACHE.delete(oldest);
  }
  LOGO_CACHE.set(key, {
    url: url || '',
    exp: Date.now() + (url ? HIT_TTL_MS : MISS_TTL_MS),
  });
  scheduleSave();
}

function sportMatchesTsdb(tsdbSport, ourSport) {
  if (!ourSport || ourSport === 'Other' || ourSport === 'Sports') return true;
  const t = String(tsdbSport || '').toLowerCase();
  const s = String(ourSport || '').toLowerCase();
  if (s === 'football') return t === 'soccer' || t === 'football' || t === 'american football';
  if (s === 'cricket') return t === 'cricket';
  if (s === 'basketball') return t === 'basketball';
  if (s === 'hockey') return t === 'ice hockey' || t === 'field hockey' || t === 'hockey';
  if (s === 'rugby') return t === 'rugby';
  if (s === 'baseball') return t === 'baseball';
  if (s === 'motorsport') return t === 'motorsport';
  return true;
}

async function fetchTeamLogoFromApis(rawName, sport = '', timeoutMs = 2000) {
  const clean = String(rawName || '')
    .replace(/\b(?:FC|CF|SC|AC|AFC|U\d{2}|Women'?s?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const queries = [...new Set([String(rawName || '').trim(), clean].filter((q) => q.length >= 3))];
  for (const q of queries) {
    const [tsdbRes, espnRes] = await Promise.all([
      (async () => {
        try {
          const r = await fetch(`https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t=${encodeURIComponent(q)}`, {
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!r.ok) return '';
          const j = await r.json();
          const teams = Array.isArray(j && j.teams) ? j.teams : [];
          const match = teams.find((t) => sportMatchesTsdb(t.strSport, sport) && (t.strBadge || t.strLogo))
            || teams.find((t) => t.strBadge || t.strLogo);
          const badge = match && (match.strBadge || match.strLogo);
          return (badge && /^https?:\/\//i.test(badge)) ? badge.trim() : '';
        } catch (_) {
          return '';
        }
      })(),
      (async () => {
        try {
          const r = await fetch(`https://site.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(q)}&type=team&limit=3`, {
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!r.ok) return '';
          const j = await r.json();
          const items = Array.isArray(j && j.items) ? j.items : [];
          for (const it of items) {
            const href = it?.logos?.[0]?.href || it?.image || '';
            if (href && /^https?:\/\//i.test(href)) return href.trim();
          }
          return '';
        } catch (_) {
          return '';
        }
      })(),
    ]);
    if (tsdbRes) return tsdbRes;
    if (espnRes) return espnRes;
  }
  return '';
}

async function resolveTeamLogo(name, sport = '', timeoutMs = 1800) {
  const raw = String(name || '').trim();
  if (!raw || raw.length < 2) return '';
  const instant = getInstantTeamLogo(raw);
  if (instant) return instant;

  const key = `${String(sport || '').toLowerCase()}|${raw.toLowerCase()}`;
  const hit = LOGO_CACHE.get(key);
  if (hit && hit.exp > Date.now()) return hit.url || '';
  if (INFLIGHT.has(key)) return INFLIGHT.get(key);

  const task = (async () => {
    const found = await fetchTeamLogoFromApis(raw, sport, timeoutMs).catch(() => '');
    setCacheEntry(key, found);
    return found;
  })().finally(() => {
    INFLIGHT.delete(key);
  });
  INFLIGHT.set(key, task);
  return task;
}

function splitVsTeams(title) {
  const m = String(title || '').match(/^(.+?)\s+(?:vs\.?|v\.?|@)\s+(.+)$/i);
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

function applyCachedLogosToEvent(ev) {
  if (!ev || ev.kind === 'highlights') return false;
  let changed = false;
  if (ev.isChannel) {
    if (!ev.poster && !ev.fallbackLogo) {
      const chImg = getInstantChannelLogo(ev.title, ev.sport);
      if (chImg) {
        ev.poster = chImg;
        ev.fallbackLogo = chImg;
        changed = true;
      }
    }
    return changed;
  }
  const pair = splitVsTeams(ev.title);
  const tA = (ev.teamA || (pair && pair[0]) || '').trim();
  const tB = (ev.teamB || (pair && pair[1]) || '').trim();

  if (tA && !ev.teamA) ev.teamA = tA;
  if (tB && !ev.teamB) ev.teamB = tB;

  if (!ev.teamAImg && tA) {
    const imgA = getCachedLogoSync(tA, ev.sport);
    if (imgA) { ev.teamAImg = imgA; changed = true; }
  }
  if (!ev.teamBImg && tB) {
    const imgB = getCachedLogoSync(tB, ev.sport);
    if (imgB) { ev.teamBImg = imgB; changed = true; }
  }
  if (!ev.eventLogo) {
    const eImg = getInstantEventLogo(ev.eventName || ev.league, ev.sport);
    if (eImg) { ev.eventLogo = eImg; changed = true; }
  }
  if (!ev.poster && (ev.teamAImg || ev.eventLogo)) {
    ev.poster = ev.eventLogo || ev.teamAImg || '';
    changed = true;
  }
  if (!ev.fallbackLogo && (ev.eventLogo || ev.teamAImg)) {
    ev.fallbackLogo = ev.eventLogo || ev.teamAImg || '';
  }
  return changed;
}

let WARM_IN_FLIGHT = null;
async function warmTeamLogos(events, onUpdated, maxLookups = 90) {
  if (!Array.isArray(events) || !events.length) return 0;
  for (const ev of events) applyCachedLogosToEvent(ev);
  if (WARM_IN_FLIGHT) return WARM_IN_FLIGHT;

  WARM_IN_FLIGHT = (async () => {
    const queue = [];
    const queuedKeys = new Set();
    for (const ev of events) {
      if (!ev || ev.kind === 'highlights' || ev.isChannel) continue;
      const pair = splitVsTeams(ev.title);
      const tA = (ev.teamA || (pair && pair[0]) || '').trim();
      const tB = (ev.teamB || (pair && pair[1]) || '').trim();
      for (const [team, hasImg] of [[tA, ev.teamAImg], [tB, ev.teamBImg]]) {
        if (!team || hasImg) continue;
        const k = `${String(ev.sport || '').toLowerCase()}|${team.toLowerCase()}`;
        const hit = LOGO_CACHE.get(k);
        if ((hit && hit.exp > Date.now()) || queuedKeys.has(k)) continue;
        queuedKeys.add(k);
        queue.push({ team, sport: ev.sport || '' });
        if (queue.length >= maxLookups) break;
      }
      if (queue.length >= maxLookups) break;
    }

    if (!queue.length) return 0;
    let idx = 0;
    let resolved = 0;
    const worker = async () => {
      while (idx < queue.length) {
        const item = queue[idx++];
        const url = await resolveTeamLogo(item.team, item.sport, 1500).catch(() => '');
        if (url) resolved++;
      }
    };
    await Promise.all(Array.from({ length: 4 }, () => worker()));

    if (resolved > 0) {
      for (const ev of events) applyCachedLogosToEvent(ev);
      if (typeof onUpdated === 'function') {
        try { onUpdated(); } catch (_) {}
      }
    }
    return resolved;
  })().finally(() => {
    WARM_IN_FLIGHT = null;
  });

  return WARM_IN_FLIGHT;
}

module.exports = {
  getInstantTeamLogo,
  getInstantChannelLogo,
  getInstantEventLogo,
  getCachedLogoSync,
  resolveTeamLogo,
  applyCachedLogosToEvent,
  warmTeamLogos,
  SPORT_DEFAULT_EMBLEMS,
};
