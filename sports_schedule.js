'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const teamLogoResolver = require('./team_logo_resolver');

const SCHEDULE_CACHE_FILE = path.join(__dirname, 'sports_schedule_cache.json');
const EPG_CACHE_FILE = '/tmp/sports_epg_cache.json';
const SPORTS_DB_FILE = path.join(__dirname, 'sports_channels_db.json');
const SCHEDULE_TTL_MS = 60 * 1000;
const MOTOGP_TTL_MS = 30 * 60 * 1000;
const EPG_TTL_MS = 3 * 60 * 60 * 1000;

let SPORTS_CHANNELS_DB = { iptvOrgSports: [], epgShareSports: [], clownTvSports: [] };
let EPG_SPORTS_IDS = new Set();
try {
  if (fs.existsSync(SPORTS_DB_FILE)) {
    SPORTS_CHANNELS_DB = JSON.parse(fs.readFileSync(SPORTS_DB_FILE, 'utf8'));
    EPG_SPORTS_IDS = new Set((SPORTS_CHANNELS_DB.epgShareSports || []).map((x) => x.id));
  }
} catch (_) {}

const EPG_FEEDS = [
  'IN1', 'UK1', 'US_SPORTS1', 'US2', 'AU1', 'ZA1', 'NZ1', 'AE1', 'BEIN1',
  'DE1', 'ES1', 'MY1', 'HR1', 'RS1', 'TR1', 'PT1', 'IT1', 'GR1', 'NL1', 'FR1',
];

let EPG_STATE = {
  entries: [],
  channels: {},
  updatedAt: 0,
  lastMs: 0,
};
let EPG_IN_FLIGHT = null;

let SCHEDULE_STATE = {
  entries: [],
  updatedAt: 0,
  lastMs: 0,
  counts: {},
};
let SCHEDULE_IN_FLIGHT = null;
let MOTOGP_CACHE = { updatedAt: 0, entries: [] };

function utcDateStr(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

function formatUtcShort(ms) {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('en-US', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'UTC',
    }) + ' UTC';
  } catch (_) {
    return '';
  }
}

function statusMetaFromState(state) {
  if (state === 'live') {
    return { state: 'live', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true, isBreak: false, isEnded: false };
  }
  if (state === 'break') {
    return { state: 'break', statusLabel: 'In Break', statusEmoji: '⏸️', isLive: false, isBreak: true, isEnded: false };
  }
  if (state === 'pre') {
    return { state: 'pre', statusLabel: 'Upcoming', statusEmoji: '🔜', isLive: false, isBreak: false, isEnded: false };
  }
  return { state: 'post', statusLabel: 'Ended', statusEmoji: '✅', isLive: false, isBreak: false, isEnded: true };
}

function normalizeCricketTournamentTag(label) {
  const s = String(label || '').toLowerCase();
  if (/international league t20|\bilt20\b/.test(s)) return 'ilt20';
  if (/women'?s big bash|\bwbbl\b/.test(s)) return 'wbbl';
  if (/\bbig bash\b|\bbbl\b/.test(s)) return 'bbl';
  if (/indian premier league|\bipl\b/.test(s)) return 'ipl';
  if (/pakistan super league|\bpsl\b/.test(s)) return 'psl';
  if (/caribbean premier league|\bcpl\b/.test(s)) return 'cpl';
  if (/bangladesh premier league|\bbpl\b/.test(s)) return 'bpl';
  if (/\bsa20\b/.test(s)) return 'sa20';
  if (/super smash/.test(s)) return 'super smash';
  if (/the hundred/.test(s)) return 'the hundred';
  return '';
}

function parseBbcCricket(bbcJson) {
  const out = [];
  if (!bbcJson || !Array.isArray(bbcJson.eventGroups)) return out;
  for (const eg of bbcJson.eventGroups) {
    for (const sg of (eg.secondaryGroups || [])) {
      for (const ev of (sg.events || [])) {
        const home = String(ev?.participants?.homeTeam?.name || '').trim();
        const away = String(ev?.participants?.awayTeam?.name || '').trim();
        if (!home || !away) continue;

        let state = 'post';
        if (ev.status === 'InPlay') state = 'live';
        else if (ev.status === 'ScheduledBreak') state = 'break';
        else if (ev.status === 'PreEvent') state = 'pre';
        else state = 'post';

        const league = String(
          ev.tournamentDescriptionLabel || ev.tournamentName || sg.displayLabel || 'Cricket'
        ).trim();
        const resultStr = String(ev?.matchSummary?.resultString || '').trim();
        const matchDay = String(ev?.matchDateSummary?.matchDay || '').trim();
        const liveInnings = []
          .concat(ev?.participants?.homeTeam?.innings || [], ev?.participants?.awayTeam?.innings || [])
          .find((inn) => inn && inn.isLive);

        let detail = '';
        let cardDetail = '';
        if (state === 'break') {
          const parts = [matchDay, resultStr].filter(Boolean);
          detail = parts.join(' · ') || 'In Break';
          cardDetail = matchDay ? `${matchDay} · Stumps / Break` : 'In Break';
        } else if (state === 'live') {
          let shortScore = '';
          if (liveInnings && liveInnings.runs != null) {
            const ov = liveInnings.overs ? ` (${liveInnings.overs} ov)` : '';
            const batTeam = (ev?.participants?.homeTeam?.innings || []).includes(liveInnings)
              ? (ev?.participants?.homeTeam?.shortName || home)
              : (ev?.participants?.awayTeam?.shortName || away);
            shortScore = `${batTeam} ${liveInnings.runs}/${liveInnings.wickets ?? 0}${ov}`;
          }
          detail = (resultStr && resultStr.length <= 72) ? resultStr : (shortScore || resultStr);
          cardDetail = shortScore || detail;
        } else if (state === 'post') {
          detail = resultStr && !/teams will be announced/i.test(resultStr) ? resultStr : 'Final';
          cardDetail = detail.length <= 32 ? detail : 'Final';
        }

        const startMs = Date.parse(ev.startDateTime || '') || 0;
        const sm = statusMetaFromState(state);
        out.push({
          id: `bbc:${ev.id || `${home}:${away}:${startMs}`}`,
          source: 'bbc-cricket',
          sport: 'Cricket',
          title: `${home} vs ${away}`,
          teamA: home,
          teamB: away,
          teamAImg: '',
          teamBImg: '',
          eventLogo: '',
          league,
          tournamentTag: normalizeCricketTournamentTag(league),
          startMs,
          timeDisplay: formatUtcShort(startMs),
          detail,
          cardDetail: cardDetail || formatUtcShort(startMs),
          ...sm,
        });
      }
    }
  }
  return out;
}

function extractEspnBroadcasts(comp) {
  const out = [];
  const seen = new Set();
  const add = (n) => {
    const s = String(n || '').trim();
    if (!s) return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };
  if (Array.isArray(comp?.broadcasts)) {
    for (const b of comp.broadcasts) {
      if (Array.isArray(b?.names)) b.names.forEach(add);
      if (b?.media?.shortName) add(b.media.shortName);
    }
  }
  if (Array.isArray(comp?.geoBroadcasts)) {
    for (const b of comp.geoBroadcasts) {
      if (b?.media?.shortName) add(b.media.shortName);
      if (Array.isArray(b?.names)) b.names.forEach(add);
    }
  }
  return out;
}

function parseEspnF1(espnJson) {
  const out = [];
  if (!espnJson || !Array.isArray(espnJson.events)) return out;
  for (const ev of espnJson.events) {
    const comps = Array.isArray(ev.competitions) ? ev.competitions : [];
    const liveComp = comps.find((c) => c?.status?.type?.state === 'in');
    const preComp = comps
      .filter((c) => c?.status?.type?.state === 'pre')
      .sort((a, b) => (Date.parse(a.date || '') || 0) - (Date.parse(b.date || '') || 0))[0];

    let state = 'post';
    let detail = 'Final';
    let startMs = Date.parse(ev.date || '') || 0;
    if (liveComp) {
      state = 'live';
      const label = liveComp?.type?.abbreviation || liveComp?.type?.text || 'Live';
      const clock = liveComp?.status?.type?.shortDetail || '';
      detail = [label, clock].filter(Boolean).join(' · ');
      startMs = Date.parse(liveComp.date || '') || startMs;
    } else if (preComp) {
      state = 'pre';
      const label = preComp?.type?.abbreviation || preComp?.type?.text || 'Session';
      startMs = Date.parse(preComp.date || '') || startMs;
      detail = `${label} · ${formatUtcShort(startMs)}`;
    } else {
      const topState = ev?.status?.type?.state;
      if (topState === 'in') state = 'live';
      else if (topState === 'pre') state = 'pre';
    }

    const sm = statusMetaFromState(state);
    const activeComp = liveComp || preComp || comps[0];
    const broadcasts = extractEspnBroadcasts(activeComp);
    const venue = String(activeComp?.venue?.fullName || '').trim();
    const gpName = String(ev.name || ev.shortName || 'Formula 1').trim();
    const fullTitle = /\bformula\s*1\b|\bf1\b/i.test(gpName) ? gpName : `Formula 1 · ${gpName}`;
    out.push({
      id: `espn:f1:${ev.id || ev.name}`,
      source: 'espn-f1',
      sport: 'Motorsport',
      title: fullTitle,
      eventName: gpName,
      teamA: fullTitle,
      teamB: '',
      teamAImg: '',
      teamBImg: '',
      eventLogo: '',
      league: gpName,
      venue,
      tournamentTag: 'formula 1',
      startMs,
      timeDisplay: formatUtcShort(startMs),
      detail,
      broadcasts,
      ...sm,
    });
  }
  return out;
}

function parseEspnScoreboard(espnJson, sport, opts = {}) {
  if (sport === 'Motorsport' && opts.isF1) return parseEspnF1(espnJson);
  const out = [];
  if (!espnJson || !Array.isArray(espnJson.events)) return out;
  const leagueDefault = String(espnJson.leagues?.[0]?.name || espnJson.leagues?.[0]?.abbreviation || sport).trim();
  const leagueLogo = String(espnJson.leagues?.[0]?.logos?.[0]?.href || '').trim();

  for (const ev of espnJson.events) {
    let comp = Array.isArray(ev.competitions) ? ev.competitions[0] : null;
    if (sport === 'MMA / Boxing' && Array.isArray(ev.competitions) && ev.competitions.length > 1) {
      const evLow = String(ev.name || ev.shortName || '').toLowerCase();
      const mainMatch = ev.competitions.find((c) => {
        const cs2 = Array.isArray(c?.competitors) ? c.competitors : [];
        return cs2.length >= 2 && cs2.every((x) => {
          const ln = String(x?.athlete?.lastName || x?.athlete?.displayName || '').trim().split(/\s+/).pop().toLowerCase();
          return ln.length >= 3 && evLow.includes(ln);
        });
      });
      comp = mainMatch || ev.competitions[ev.competitions.length - 1];
    }
    const cs = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const stType = ev?.status?.type || comp?.status?.type || {};
    const stName = String(stType.name || '');
    const stRaw = String(stType.state || 'pre').toLowerCase();
    const shortDet = String(stType.shortDetail || stType.description || '').trim();

    let state = 'pre';
    if (stRaw === 'post' || stType.completed === true) state = 'post';
    else if (stRaw === 'in') {
      if (/HALFTIME|HALF_TIME|DELAY|SUSPENDED|INTERRUPTED|BREAK|RAIN|POSTPONED|END_PERIOD/i.test(stName) ||
          /\b(?:halftime|half time|rain delay|delayed|intermission|break)\b/i.test(shortDet)) {
        state = 'break';
      } else {
        state = 'live';
      }
    } else if (/POSTPONED|CANCELED|CANCELLED/i.test(stName)) {
      state = 'post';
    }

    let teamA = '';
    let teamB = '';
    let teamAImg = '';
    let teamBImg = '';
    let scoreLine = '';
    if (cs.length >= 2) {
      teamA = String(cs[0]?.team?.displayName || cs[0]?.team?.shortDisplayName || cs[0]?.athlete?.displayName || '').trim();
      teamB = String(cs[1]?.team?.displayName || cs[1]?.team?.shortDisplayName || cs[1]?.athlete?.displayName || '').trim();
      teamAImg = String(cs[0]?.team?.logo || cs[0]?.athlete?.flag?.href || '').trim();
      teamBImg = String(cs[1]?.team?.logo || cs[1]?.athlete?.flag?.href || '').trim();
      if (state === 'live' || state === 'break' || state === 'post') {
        const sA = cs[0]?.score != null ? String(cs[0].score) : '';
        const sB = cs[1]?.score != null ? String(cs[1].score) : '';
        if (sA !== '' && sB !== '') scoreLine = `${sA}-${sB}`;
      }
    }

    const title = teamA && teamB && teamA !== teamB
      ? `${teamA} vs ${teamB}`
      : String(ev.name || ev.shortName || leagueDefault).trim();
    const startMs = Date.parse(ev.date || '') || 0;
    const rawSeasonSlug = ev.season?.slug ? ev.season.slug.replace(/^\d{4}(?:-\d{2})?-/, '').replace(/-/g, ' ').trim() : '';
    const isGenericStage = /^(?:league stage|group stage|round of \d+|knockout|regular season|quarterfinals?|semifinals?|final)$/i.test(rawSeasonSlug);
    const league = String(
      comp?.league?.name ||
      ev.league?.name ||
      (!isGenericStage ? rawSeasonSlug : '') ||
      leagueDefault
    ).trim();

    let detail = '';
    if (state === 'live' || state === 'break') {
      detail = [scoreLine, shortDet].filter(Boolean).join(' · ');
    } else if (state === 'post') {
      detail = [scoreLine, shortDet || 'Final'].filter(Boolean).join(' · ');
    } else {
      detail = formatUtcShort(startMs);
    }

    const sm = statusMetaFromState(state);
    const broadcasts = extractEspnBroadcasts(comp);
    const venueParts = [comp?.venue?.fullName, comp?.venue?.address?.city].filter(Boolean);
    const venue = venueParts.join(', ');
    out.push({
      id: `espn:${sport}:${ev.id || title}`,
      source: `espn-${sport.toLowerCase()}`,
      sport,
      altSport: opts.altSport || '',
      title,
      eventName: league,
      teamA: teamA || title,
      teamB,
      teamAImg,
      teamBImg,
      eventLogo: leagueLogo,
      league,
      venue,
      tournamentTag: opts.tag || '',
      startMs,
      timeDisplay: formatUtcShort(startMs),
      detail,
      broadcasts,
      ...sm,
    });
  }
  return out;
}

function parseMotoGpLive(liveJson, seasonArr) {
  const head = liveJson && liveJson.head;
  if (head && head.event_tv_name) {
    const st = String(head.session_status_id || head.session_status_name || '').toUpperCase();
    const sessName = String(head.session_name || head.session_shortname || 'Session').trim();
    const isRace = /\brace\b|^rac$/i.test(sessName) || /\brace\b|^rac$/i.test(String(head.session_shortname || ''));
    let state = 'pre';
    if (st === 'S' || st === 'L' || st === 'LIVE' || st === 'ACTIVE') state = 'live';
    else if (st === 'R' || st === 'I' || st === 'DELAY') state = 'break';
    else if (st === 'F' || st === 'FINISHED') state = isRace ? 'post' : 'pre';
    const sm = statusMetaFromState(state);
    const gpName = String(head.event_tv_name || 'MotoGP').trim();
    const fullTitle = /\bmotogp\b/i.test(gpName) ? gpName : `MotoGP · ${gpName}`;
    return [{
      id: `motogp:live:${head.event_id || head.event_shortname || 'current'}`,
      source: 'motogp-live',
      sport: 'Motorsport',
      title: fullTitle,
      eventName: gpName,
      teamA: fullTitle,
      teamB: '',
      teamAImg: '',
      teamBImg: '',
      eventLogo: '',
      league: gpName,
      tournamentTag: 'motogp',
      startMs: 0,
      timeDisplay: String(head.date_formated || '').trim(),
      detail: `${sessName}${state === 'live' ? ' · Live' : state === 'post' ? ' · Final' : state === 'pre' && st === 'F' ? ` · ${sessName} Finished` : ''}`,
      ...sm,
    }];
  }
  return parseMotoGpEvents(seasonArr);
}

function parseMotoGpEvents(arr) {
  if (!Array.isArray(arr)) return [];
  const now = Date.now();
  const out = [];
  for (const ev of arr) {
    if (!ev || !ev.date_start) continue;
    const startMs = Date.parse(ev.date_start) || 0;
    const endMs = Date.parse(ev.date_end || '') || (startMs ? startMs + 56 * 3600000 : 0);
    if (!startMs || now < startMs - 4 * 86400000 || now > endMs + 3 * 86400000) continue;
    let state = 'pre';
    if (now > endMs) state = 'post';
    else if (now < startMs) state = 'pre';
    else state = 'pre';
    const sm = statusMetaFromState(state);
    out.push({
      id: `motogp:${ev.id || ev.name}`,
      source: 'motogp',
      sport: 'Motorsport',
      title: 'MotoGP',
      eventName: String(ev.name || 'MotoGP').trim(),
      teamA: 'MotoGP',
      teamB: '',
      teamAImg: '',
      teamBImg: '',
      eventLogo: '',
      league: String(ev.name || 'MotoGP').trim(),
      tournamentTag: 'motogp',
      startMs,
      timeDisplay: formatUtcShort(startMs),
      detail: state === 'post' ? 'Final' : formatUtcShort(startMs),
      ...sm,
    });
  }
  return out;
}

async function fetchJsonSafe(url, timeoutMs = 4000) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (_) {
    return null;
  }
}

async function fetchMotoGpSchedule() {
  const now = Date.now();
  const yr = new Date().getUTCFullYear();
  const livePromise = fetchJsonSafe('https://api.pulselive.motogp.com/motogp/v1/timing-gateway/livetiming-lite', 2500);
  let seasonArr = MOTOGP_CACHE.rawSeason || null;
  if (!seasonArr || now - MOTOGP_CACHE.updatedAt >= MOTOGP_TTL_MS) {
    seasonArr = await fetchJsonSafe(`https://api.pulselive.motogp.com/motogp/v1/events?seasonYear=${yr}`, 3500);
    if (Array.isArray(seasonArr)) {
      MOTOGP_CACHE = { updatedAt: Date.now(), entries: MOTOGP_CACHE.entries || [], rawSeason: seasonArr };
    }
  }
  const liveJson = await livePromise;
  const parsed = parseMotoGpLive(liveJson, seasonArr);
  if (parsed.length) MOTOGP_CACHE.entries = parsed;
  return MOTOGP_CACHE.entries || [];
}

let TV_GUIDE_STATE = {
  entries: [],
  liveOnSatEntries: [],
  updatedAt: 0,
};

function normalizeGuideTeam(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b(?:fc|cf|afc|sc|ac|as|ssc|rc|rcd|cd|ud|sd|real|sporting|club|united|city|hotspur|albion|wanderers|rovers|athletic)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const GUIDE_ALIASES = {
  'pak a': ['pakistan a', 'pak-a'],
  'pakistan a': ['pak a', 'pak-a'],
  'sl a': ['sri lanka a', 'sl-a'],
  'sri lanka a': ['sl a', 'sl-a'],
  'ind a': ['india a', 'ind-a'],
  'india a': ['ind a', 'ind-a'],
  spurs: ['tottenham', 'tottenham hotspur'],
  tottenham: ['spurs', 'tottenham hotspur'],
  hearts: ['heart of midlothian'],
  'heart of midlothian': ['hearts'],
  'man utd': ['manchester united'],
  'man city': ['manchester city'],
  wolves: ['wolverhampton'],
  psg: ['paris saint germain'],
  barca: ['barcelona'],
  leipzig: ['rb leipzig'],
  'rb leipzig': ['leipzig'],
  brighton: ['brighton h a', 'brighton and hove albion', 'brighton hove albion'],
  'brighton h a': ['brighton', 'brighton hove albion'],
  'brighton hove albion': ['brighton', 'brighton h a'],
  ind: ['india'],
  india: ['ind'],
  pak: ['pakistan'],
  pakistan: ['pak'],
  sl: ['sri lanka'],
  'sri lanka': ['sl'],
  nz: ['new zealand'],
  'new zealand': ['nz'],
  aus: ['australia'],
  australia: ['aus'],
  eng: ['england'],
  england: ['eng'],
  sa: ['south africa'],
  'south africa': ['sa'],
  ban: ['bangladesh'],
  bangladesh: ['ban'],
  wi: ['west indies'],
  'west indies': ['wi'],
};

function expandGuideTeam(raw) {
  const n = normalizeGuideTeam(raw);
  if (!n) return [];
  const out = new Set([n]);
  for (const a of (GUIDE_ALIASES[n] || [])) out.add(normalizeGuideTeam(a));
  return [...out].filter((x) => x.length >= 2);
}

function parseWhereTheMatchHtml(html) {
  const txt = String(html || '');
  if (!txt) return [];
  const rows = txt.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const entries = [];
  for (const r of rows) {
    const channels = [];
    for (const m of r.matchAll(/Broadcast on ([^"]+)/gi)) {
      const ch = m[1].trim();
      if (ch && !channels.includes(ch)) channels.push(ch);
    }
    if (!channels.length) continue;
    const fixM = r.match(/class="fixture-details[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
    const fixTxt = (fixM ? fixM[1] : r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!fixTxt) continue;
    const vsM = fixTxt.match(/^(.+?)\s+(?:v|vs\.?)\s+(.+?)(?:\s{2,}|\s+(?:Premier League|La Liga|Serie A|Bundesliga|Ligue 1|Asia Cup|International League|Scottish|Eredivisie|NFL|NBA|NHL|Champions|Europa|FA Cup|Carabao|EFL|MLS|Test|ODI|T20)|$)/i);
    let teamA = '';
    let teamB = '';
    if (vsM) {
      teamA = vsM[1].trim();
      teamB = vsM[2].trim();
    } else {
      const simpleVs = fixTxt.match(/([A-Za-z0-9' .-]{2,35})\s+v\s+([A-Za-z0-9' .-]{2,35})/i);
      if (simpleVs) {
        teamA = simpleVs[1].trim();
        teamB = simpleVs[2].trim();
      }
    }
    entries.push({
      text: fixTxt.slice(0, 140),
      low: normalizeGuideTeam(fixTxt),
      teamATerms: teamA ? expandGuideTeam(teamA) : [],
      teamBTerms: teamB ? expandGuideTeam(teamB) : [],
      channels,
    });
  }
  return entries;
}

function parseLiveOnSatHtml(html) {
  const txt = String(html || '');
  if (!txt) return [];
  const re = /background-color:#ffd379;color:#800000[^>]*>([^<]+)<[\s\S]*?data-timestamp="(\d+)"/gi;
  const positions = [];
  let m;
  while ((m = re.exec(txt)) !== null) {
    positions.push({ title: m[1].trim(), ts: Number(m[2]) * 1000, idx: m.index });
  }
  const out = [];
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i].idx;
    const end = i + 1 < positions.length ? positions[i + 1].idx : txt.length;
    const chunk = txt.slice(start, end);
    const channels = [];
    const seen = new Set();
    for (const cm of chunk.matchAll(/onmouseout="return nd\(\);">\s*([^<]+)/gi)) {
      const ch = cm[1].replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
      if (ch && !seen.has(ch)) {
        seen.add(ch);
        channels.push(ch);
      }
    }
    if (!channels.length) continue;
    const rawTitle = positions[i].title;
    const vsM = rawTitle.match(/^(.+?)\s+(?:v|vs\.?)\s+(.+)$/i);
    if (!vsM) continue;
    out.push({
      text: rawTitle,
      low: normalizeGuideTeam(rawTitle),
      teamATerms: expandGuideTeam(vsM[1]),
      teamBTerms: expandGuideTeam(vsM[2]),
      startMs: positions[i].ts || 0,
      channels,
    });
  }
  return out;
}

function parseXmltvUtcMs(str, tz) {
  if (!str || str.length < 14) return 0;
  const iso = `${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}T${str.slice(8, 10)}:${str.slice(10, 12)}:${str.slice(12, 14)}${tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : 'Z'}`;
  return Date.parse(iso) || 0;
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseXmltvBlock(block, chNames, winMin, winMax, out) {
  const gt = block.indexOf('>');
  if (gt === -1) return;
  const attrs = block.slice(0, gt);
  const chM = attrs.match(/channel="([^"]+)"/i);
  if (!chM || !EPG_SPORTS_IDS.has(chM[1])) return;
  const stM = attrs.match(/start="(\d{14})\s*([+-]\d{4})?/i);
  if (!stM) return;
  const spM = attrs.match(/stop="(\d{14})\s*([+-]\d{4})?/i);
  const startMs = parseXmltvUtcMs(stM[1], stM[2]);
  const stopMs = parseXmltvUtcMs(spM && spM[1], spM && spM[2]) || (startMs + 7200000);
  if (!startMs || stopMs < winMin || startMs > winMax) return;
  const body = block.slice(gt + 1);
  const tM = body.match(/<title[^>]*>([^<]+)<\/title>/i);
  const dM = body.match(/<desc[^>]*>([^<]+)<\/desc>/i);
  const title = decodeXmlEntities(tM ? tM[1].slice(0, 130) : '');
  const desc = decodeXmlEntities(dM ? dM[1].slice(0, 160) : '');
  const chId = Buffer.from(chM[1]).toString();
  out.push({
    id: chId,
    ch: chNames.get(chId) || chId,
    startMs,
    stopMs,
    title: Buffer.from(title).toString(),
    hay: Buffer.from(normalizeGuideTeam(`${title} ${desc}`)).toString(),
  });
}

async function streamEpgFeed(code, winMin, winMax, out, chMap) {
  const r = await fetch(`https://epgshare01.online/epgshare01/epg_ripper_${code}.xml.gz`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok || !r.body) return;
  const gunzip = zlib.createGunzip();
  const src = Readable.fromWeb(r.body);
  src.on('error', () => { try { gunzip.destroy(); } catch (_) {} });
  gunzip.on('error', () => {});
  src.pipe(gunzip);
  const chNames = new Map();
  let buf = '';
  try {
    for await (const chunk of gunzip) {
      buf += chunk.toString('utf8');
      let cIdx;
      while ((cIdx = buf.indexOf('<channel id="')) !== -1) {
        const cEnd = buf.indexOf('</channel>', cIdx);
        if (cEnd === -1) break;
        const blk = buf.slice(cIdx + 13, cEnd);
        const q = blk.indexOf('"');
        const id = q !== -1 ? blk.slice(0, q) : '';
        if (id && EPG_SPORTS_IDS.has(id)) {
          const dnM = blk.match(/<display-name[^>]*>([^<]+)<\/display-name>/i);
          const ownedId = Buffer.from(id).toString();
          const ownedDn = Buffer.from(decodeXmlEntities(dnM ? dnM[1] : id)).toString();
          chNames.set(ownedId, ownedDn);
          chMap[ownedId] = ownedDn;
        }
        buf = buf.slice(cEnd + 10);
      }
      let pIdx;
      while ((pIdx = buf.indexOf('<programme ')) !== -1) {
        const pEnd = buf.indexOf('</programme>', pIdx);
        if (pEnd === -1) break;
        parseXmltvBlock(buf.slice(pIdx + 11, pEnd), chNames, winMin, winMax, out);
        buf = buf.slice(pEnd + 12);
      }
      if (buf.length > 262144 && buf.indexOf('<programme ') === -1 && buf.indexOf('<channel ') === -1) {
        buf = buf.slice(-65536);
      }
    }
  } finally {
    try { src.destroy(); } catch (_) {}
    try { gunzip.destroy(); } catch (_) {}
  }
}

async function refreshLiveEpg(force = false) {
  const now = Date.now();
  if (!force && EPG_STATE.entries.length && now - EPG_STATE.updatedAt < EPG_TTL_MS) {
    return EPG_STATE;
  }
  if (EPG_IN_FLIGHT) return EPG_IN_FLIGHT;
  EPG_IN_FLIGHT = (async () => {
    const t0 = Date.now();
    const winMin = now - 6 * 3600000;
    const winMax = now + 30 * 3600000;
    const entries = [];
    const channels = {};
    for (const code of EPG_FEEDS) {
      await streamEpgFeed(code, winMin, winMax, entries, channels).catch(() => {});
      await new Promise((res) => setTimeout(res, 40));
    }
    if (entries.length) {
      EPG_STATE = {
        entries,
        channels,
        updatedAt: Date.now(),
        lastMs: Date.now() - t0,
      };
      try {
        fs.writeFile(EPG_CACHE_FILE, JSON.stringify(EPG_STATE), () => {});
      } catch (_) {}
    }
    return EPG_STATE;
  })().finally(() => {
    EPG_IN_FLIGHT = null;
  });
  return EPG_IN_FLIGHT;
}

function epgChannelToLabel(chId, chName) {
  const id = String(chId || '');
  const dn = String(chName || id).replace(/\s*\(Pacific\)|\s*\(East\)|\s*\(West\)/gi, '').trim();
  if (/^SONY\.MAX(?:\.HD|\.2)?\.uk$/i.test(id)) return 'Sony Max UK';
  if (/^Sony\.Max\.nl$/i.test(id)) return 'Sony Max NL';
  if (/^Sony\.Max/i.test(id)) return 'Sony Max IN';
  if (/^Willow\.2\.Xtra/i.test(id)) return 'Willow Extra';
  if (/^Willow\.Cricket/i.test(id)) return 'Willow Cricket';
  if (/^SkySp\.PL/i.test(id)) return 'Sky Sports Premier League';
  if (/^SkySpMainEv/i.test(id)) return 'Sky Sports Main Event';
  if (/^SkySp\.Fball|^SkySp\.Football/i.test(id)) return 'Sky Sports Football';
  if (/^SkySp\.F1/i.test(id)) return 'Sky Sports F1';
  if (/^SkySp\.Cricket/i.test(id)) return 'Sky Sports Cricket';
  if (/^SkySp\.Action/i.test(id)) return 'Sky Sports Action';
  if (/^SkySp\.Arena/i.test(id)) return 'Sky Sports Arena';
  if (/^SkySp\.Golf/i.test(id)) return 'Sky Sports Golf';
  if (/^SkySp\.Tennis/i.test(id)) return 'Sky Sports Tennis';
  if (/^SkySp\+/i.test(id)) return 'Sky Sports+';
  if (/^SS\.Premier\.League/i.test(id)) return 'SuperSport Premier League';
  if (/^SS\.La\.Liga/i.test(id)) return 'SuperSport LaLiga';
  if (/^SS\.Football/i.test(id)) return 'SuperSport Football';
  if (/^SS\.Cricket/i.test(id)) return 'SuperSport Cricket';
  if (/^SS\.Motorsport/i.test(id)) return 'SuperSport Motorsport';
  if (/^USA\.Network/i.test(id)) return 'USA Network';
  if (/^beIN_SPORTS(\d+)_DIGITAL/i.test(id)) {
    const m = id.match(/^beIN_SPORTS(\d+)/i);
    return `beIN Sports ${m[1]}`;
  }
  return dn
    .replace(/\b(?:HD|SD|FHD|UHD)\b/gi, '')
    .replace(/\((?:RS|HR|EU|UK|US|AU|CA|MY|IN)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const NON_LIVE_EPG_RE = /\b(?:hls|highlights?|review|preview|repeat|wrap|re-?air|magazine|story|stories|profile|best of|filler|build\s*up|countdown|replay)\b/i;

function lookupLiveEpgBroadcasters(ev, epgEntries = EPG_STATE.entries) {
  if (!Array.isArray(epgEntries) || !epgEntries.length || !ev) {
    return { matched: [], rejected: [] };
  }
  const now = Date.now();
  const evMs = Number(ev.startMs) || 0;
  const winStart = evMs > 0 ? (evMs - 45 * 60000) : (now - 3.5 * 3600000);
  const winEnd = evMs > 0 ? (evMs + 4 * 3600000) : (now + 45 * 60000);

  const title = String(ev.title || '').trim();
  const eventName = String(ev.eventName || '').trim();
  const sportLow = String(ev.sport || '').toLowerCase();
  const vsM = title.match(/^(.+?)\s+(?:vs\.?|v\.?|@)\s+(.+)$/i);
  const tA = vsM ? expandGuideTeam(vsM[1]) : [];
  const tB = vsM ? expandGuideTeam(vsM[2]) : [];

  const evLow = normalizeGuideTeam(`${title} ${eventName}`);
  const tournTokens = [...new Set(normalizeGuideTeam(eventName).split(/\s+/).filter((w) => w.length >= 4 && !/^(?:sport|sports|live|final|match|world|series|cup|league|open|tour|round|game|202\d)$/i.test(w)))];
  const singleEvTokens = !vsM ? [...new Set(evLow.split(/\s+/).filter((w) => w.length >= 4 && !/^(?:sport|sports|other|live|final|match|world|series|championship|cup|league|open|tour|grand|prix|round|game|202\d)$/i.test(w)))] : [];

  const matchedMap = new Map();
  const rejectedMap = new Map();

  const hasTerm = (hay, term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay);

  for (const p of epgEntries) {
    if (p.stopMs < winStart || p.startMs > winEnd) continue;
    const isNonLive = NON_LIVE_EPG_RE.test(p.title);
    let hitType = '';
    if (!isNonLive && vsM && tA.length && tB.length) {
      if (tA.some((t) => hasTerm(p.hay, t)) && tB.some((t) => hasTerm(p.hay, t))) {
        hitType = 'epg-exact';
      } else if (tournTokens.length >= 2) {
        const tm = tournTokens.filter((t) => hasTerm(p.hay, t));
        const sportOk = !sportLow || sportLow === 'other' || p.hay.includes(sportLow) || /asiacup|asia cup|ilt20|premier league|laliga|bundesliga|serie a|ligue 1|grand prix|motogp|ipl|psl|bbl|wbbl/i.test(p.hay);
        if (tm.length >= Math.min(tournTokens.length, 2) && sportOk && /\blive\b|\b202\d\b|from\s+[a-z]/i.test(`${p.title} ${p.hay}`)) {
          hitType = 'epg-tournament';
        }
      }
    } else if (!isNonLive && !vsM && singleEvTokens.length) {
      const sm = singleEvTokens.filter((t) => hasTerm(p.hay, t));
      if (sm.length >= Math.min(singleEvTokens.length, 2)) {
        hitType = 'epg-event';
      }
    }

    const label = epgChannelToLabel(p.id, p.ch);
    if (hitType) {
      const prev = matchedMap.get(label);
      if (!prev || (hitType === 'epg-exact' && prev.hitType !== 'epg-exact')) {
        matchedMap.set(label, { label, chId: p.id, chName: p.ch, title: p.title, hitType });
      }
      rejectedMap.delete(label);
    } else if (p.startMs <= (evMs > 0 ? evMs : now) && p.stopMs >= (evMs > 0 ? evMs : now)) {
      // Negative evidence: channel is live during this event airing a non-sports show/movie/different match
      const hasAnySportsWord = /\b(?:sport|sports|cricket|football|soccer|live|match|vs|cup|league|grand prix|tennis|nba|nfl|nhl|ufc|f1|rugby|golf|darts|snooker|boxing|hockey|motogp|bundesliga|laliga|serie a|ligue 1|premier league)\b/i.test(p.hay);
      const isMovieOrOther = !hasAnySportsWord ||
        /\b(?:movie|cinema|film|drama|comedy|news|documentary|softball)\b/i.test(p.hay) ||
        (/^[a-z0-9 .'-]+\s+(?:v|vs\.?|@|x|-)\s+[a-z0-9 .'-]+/i.test(p.title) && !isNonLive);
      if ((isMovieOrOther || (sportLow === 'cricket' && /\b(?:football|soccer|rugby|tennis|golf|ufc|nba|nhl|nfl|f1|sailgp)\b/i.test(p.hay)) ||
          (sportLow === 'football' && /\b(?:cricket|rugby|tennis|golf|ufc|nba|nhl|nfl|f1|softball)\b/i.test(p.hay))) && !matchedMap.has(label)) {
        rejectedMap.set(label, { label, chId: p.id, title: p.title });
      }
    }
  }

  const matched = Array.from(matchedMap.values()).sort((a, b) => {
    const rank = (x) => (x.hitType === 'epg-exact' ? 0 : x.hitType === 'epg-event' ? 1 : 2);
    return rank(a) - rank(b);
  });
  return {
    matched,
    rejected: Array.from(rejectedMap.values()),
  };
}

function lookupTvGuideBroadcasters(ev) {
  const entries = TV_GUIDE_STATE.entries || [];
  const losEntries = TV_GUIDE_STATE.liveOnSatEntries || [];
  if ((!entries.length && !losEntries.length) || !ev) return [];
  const title = String(ev.title || '').trim();
  const vsM = title.match(/^(.+?)\s+(?:vs\.?|v\.?)\s+(.+)$/i);
  const out = [];
  const addAll = (chs) => {
    for (const c of chs) {
      if (c && !out.includes(c)) out.push(c);
    }
  };
  const evMs = Number(ev.startMs) || 0;

  if (vsM) {
    const tA = expandGuideTeam(vsM[1]);
    const tB = expandGuideTeam(vsM[2]);
    if (!tA.length || !tB.length) return [];
    const matchEntry = (e) => {
      if (evMs > 0 && e.startMs > 0 && Math.abs(e.startMs - evMs) > 24 * 3600 * 1000) return false;
      const hay = e.low;
      const hasA = tA.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay));
      const hasB = tB.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay));
      return hasA && hasB;
    };
    for (const e of entries) {
      if (matchEntry(e)) addAll(e.channels);
    }
    for (const e of losEntries) {
      if (matchEntry(e)) addAll(e.channels);
    }
    return out;
  }

  // Non-vs events (e.g. Snooker UK Championship, Qatar Grand Prix, MotoGP Valencia, Darts)
  const hayEv = normalizeGuideTeam(`${title} ${ev.eventName || ''}`);
  const tokens = [...new Set(hayEv.split(/\s+/).filter((w) => w.length >= 4 && !/^(?:other|live|final|match|sports|world|series|championship|championships|cup|league|open|tour|grand|prix|round|placement|game)$/i.test(w)))];
  if (!tokens.length) return [];
  const need = tokens.length >= 2 ? 2 : 1;
  for (const e of entries) {
    const matched = tokens.filter((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(e.low));
    if (matched.length >= need) addAll(e.channels);
  }
  return out;
}

function parseEspnPersonalizedHeader(hdrJson, sport, opts = {}) {
  const out = [];
  const leagues = (hdrJson && Array.isArray(hdrJson.sports) && hdrJson.sports[0] && Array.isArray(hdrJson.sports[0].leagues))
    ? hdrJson.sports[0].leagues
    : [];
  for (const lg of leagues) {
    const leagueName = String(lg.name || lg.shortName || sport).trim();
    const leagueLogo = String(lg.logo || (Array.isArray(lg.logos) && lg.logos[0] && lg.logos[0].href) || '').trim();
    for (const ev of (lg.events || [])) {
      const cs = Array.isArray(ev.competitors) ? ev.competitors : [];
      const stType = ev?.fullStatus?.type || {};
      const stRaw = String(ev.status || stType.state || 'pre').toLowerCase();
      const shortDet = String(stType.shortDetail || stType.description || ev.summary || '').trim();
      const longSum = String(ev?.fullStatus?.longSummary || ev?.fullStatus?.summary || '').trim();
      let state = 'pre';
      if (stRaw === 'post' || stType.completed === true) state = 'post';
      else if (stRaw === 'in') {
        if (/match scheduled to begin|yet to begin|starts at/i.test(`${shortDet} ${longSum}`)) {
          state = 'pre';
        } else if (/HALFTIME|HALF_TIME|DELAY|SUSPENDED|INTERRUPTED|BREAK|RAIN|STUMPS|LUNCH|TEA|DRINKS|INNINGS/i.test(`${stType.name || ''} ${shortDet} ${longSum}`)) {
          state = 'break';
        } else {
          state = 'live';
        }
      }
      let teamA = '';
      let teamB = '';
      let teamAImg = '';
      let teamBImg = '';
      let scoreLine = '';
      if (cs.length >= 2) {
        teamA = String(cs[0]?.displayName || cs[0]?.location || cs[0]?.name || '').trim();
        teamB = String(cs[1]?.displayName || cs[1]?.location || cs[1]?.name || '').trim();
        teamAImg = String(cs[0]?.logo || '').trim();
        teamBImg = String(cs[1]?.logo || '').trim();
        if (state === 'live' || state === 'break' || state === 'post') {
          const sA = cs[0]?.score != null ? String(cs[0].score).trim() : '';
          const sB = cs[1]?.score != null ? String(cs[1].score).trim() : '';
          if (sport === 'Cricket') {
            const cA = sA ? `${cs[0]?.abbreviation || teamA} ${sA}` : '';
            const cB = sB ? `${cs[1]?.abbreviation || teamB} ${sB}` : '';
            scoreLine = [cA, cB].filter(Boolean).join(' · ');
          } else if (sA !== '' && sB !== '') {
            scoreLine = `${sA}-${sB}`;
          }
        }
      }
      const title = teamA && teamB && teamA !== teamB
        ? `${teamA} vs ${teamB}`
        : String(ev.name || ev.shortName || leagueName).trim();
      const startMs = Date.parse(ev.date || '') || 0;
      let detail = '';
      let cardDetail = '';
      if (state === 'live' || state === 'break') {
        detail = [longSum || shortDet, scoreLine].filter(Boolean).join(' · ') || formatUtcShort(startMs);
        cardDetail = scoreLine || shortDet || longSum;
      } else if (state === 'post') {
        detail = [longSum, scoreLine || shortDet || 'Final'].filter(Boolean).join(' · ');
        cardDetail = (longSum && longSum.length <= 36) ? longSum : (scoreLine || 'Final');
      } else {
        detail = formatUtcShort(startMs);
        cardDetail = detail;
      }
      const sm = statusMetaFromState(state);
      const broadcasts = extractEspnBroadcasts(ev);
      const venue = String(ev.location || '').trim();
      out.push({
        id: `espn-hdr:${sport}:${ev.id || title}`,
        source: `espn-hdr-${sport.toLowerCase()}`,
        sport,
        title,
        eventName: leagueName,
        teamA: teamA || title,
        teamB,
        teamAImg,
        teamBImg,
        eventLogo: leagueLogo,
        league: leagueName,
        venue,
        tournamentTag: sport === 'Cricket' ? normalizeCricketTournamentTag(leagueName) : (opts.tag || ''),
        startMs,
        timeDisplay: formatUtcShort(startMs),
        detail,
        cardDetail,
        broadcasts,
        ...sm,
      });
    }
  }
  return out;
}

function parseBbcFootball(bbcJson) {
  const out = [];
  if (!bbcJson || !Array.isArray(bbcJson.eventGroups)) return out;
  for (const eg of bbcJson.eventGroups) {
    const groupLeague = String(eg.displayLabel || '').trim();
    for (const sg of (eg.secondaryGroups || [])) {
      for (const ev of (sg.events || [])) {
        const home = String(ev?.home?.fullName || ev?.home?.shortName || '').trim();
        const away = String(ev?.away?.fullName || ev?.away?.shortName || '').trim();
        if (!home || !away) continue;
        let state = 'pre';
        const stRaw = String(ev.status || '').trim();
        const periodVal = String(ev?.periodLabel?.value || ev?.statusComment?.value || '').trim();
        if (stRaw === 'PostEvent' || /^FT|AET|P$/i.test(periodVal)) state = 'post';
        else if (stRaw === 'InPlay') {
          state = /^(?:HT|Half\s*Time|Break|Delayed|Suspended)$/i.test(periodVal) ? 'break' : 'live';
        } else if (stRaw === 'PreEvent') state = 'pre';
        else state = 'post';

        const league = String(ev?.tournament?.name || ev?.eventGroupingLabel || groupLeague || 'Football').trim();
        const startMs = Date.parse(ev.startDateTime || ev?.date?.iso || '') || 0;
        const sH = ev?.home?.score != null ? String(ev.home.score) : '';
        const sA = ev?.away?.score != null ? String(ev.away.score) : '';
        const scoreLine = (sH !== '' && sA !== '' && state !== 'pre') ? `${sH}-${sA}` : '';
        const detail = state === 'pre'
          ? formatUtcShort(startMs)
          : ([scoreLine, periodVal || (state === 'post' ? 'Final' : 'Live')].filter(Boolean).join(' · '));
        const sm = statusMetaFromState(state);
        out.push({
          id: `bbc:fb:${ev.id || `${home}:${away}:${startMs}`}`,
          source: 'bbc-football',
          sport: 'Football',
          title: `${home} vs ${away}`,
          eventName: league,
          teamA: home,
          teamB: away,
          teamAImg: '',
          teamBImg: '',
          eventLogo: '',
          league,
          tournamentTag: '',
          startMs,
          timeDisplay: formatUtcShort(startMs),
          detail,
          cardDetail: scoreLine || formatUtcShort(startMs),
          broadcasts: [],
          ...sm,
        });
      }
    }
  }
  return out;
}

function parseNhlSchedule(nhlJson) {
  const out = [];
  const weeks = Array.isArray(nhlJson && nhlJson.gameWeek) ? nhlJson.gameWeek : [];
  for (const day of weeks.slice(0, 2)) {
    for (const g of (day.games || [])) {
      const away = String(g?.awayTeam?.placeName?.default ? `${g.awayTeam.placeName.default} ${g.awayTeam.commonName?.default || ''}`.trim() : (g?.awayTeam?.abbrev || '')).trim();
      const home = String(g?.homeTeam?.placeName?.default ? `${g.homeTeam.placeName.default} ${g.homeTeam.commonName?.default || ''}`.trim() : (g?.homeTeam?.abbrev || '')).trim();
      if (!away || !home) continue;
      const gs = String(g.gameState || '').toUpperCase();
      let state = 'pre';
      if (gs === 'LIVE' || gs === 'CRIT') state = 'live';
      else if (gs === 'FINAL' || gs === 'OFF') state = 'post';
      const startMs = Date.parse(g.startTimeUTC || '') || 0;
      const scoreLine = (state !== 'pre' && g.awayTeam?.score != null && g.homeTeam?.score != null)
        ? `${g.homeTeam.score}-${g.awayTeam.score}`
        : '';
      const broadcasts = Array.isArray(g.tvBroadcasts)
        ? [...new Set(g.tvBroadcasts.map((b) => String(b?.network || '').trim()).filter(Boolean))]
        : [];
      const sm = statusMetaFromState(state);
      out.push({
        id: `nhl:${g.id || `${home}:${away}:${startMs}`}`,
        source: 'nhl-api',
        sport: 'Hockey',
        title: `${home} vs ${away}`,
        eventName: 'NHL',
        teamA: home,
        teamB: away,
        teamAImg: String(g?.homeTeam?.logo || '').trim(),
        teamBImg: String(g?.awayTeam?.logo || '').trim(),
        eventLogo: '',
        league: 'NHL',
        venue: String(g?.venue?.default || '').trim(),
        tournamentTag: '',
        startMs,
        timeDisplay: formatUtcShort(startMs),
        detail: scoreLine || formatUtcShort(startMs),
        cardDetail: scoreLine || formatUtcShort(startMs),
        broadcasts,
        ...sm,
      });
    }
  }
  return out;
}

function parseTvMazeCombat(tvmArr) {
  const out = [];
  if (!Array.isArray(tvmArr)) return out;
  const now = Date.now();
  const seen = new Set();
  for (const ep of tvmArr) {
    const showName = String(ep?.show?.name || '').trim();
    if (!showName) continue;
    const isWwe = /\b(?:wwe\s+(?:monday\s+night\s+raw|friday\s+night\s+smackdown|nxt)|(?:all\s+elite\s+wrestling|aew)[:\s]+(?:dynamite|collision|rampage)|tna\s+impact|ufc\s+(?:fight\s+night|\d+))\b/i.test(showName);
    if (!isWwe) continue;
    const startMs = Date.parse(ep.airstamp || '') || 0;
    if (!startMs) continue;
    const durMs = (Number(ep.runtime) || 120) * 60000;
    const state = (now >= startMs - 10 * 60000 && now <= startMs + durMs) ? 'live' : (now < startMs ? 'pre' : 'post');
    const sport = /\bufc\b/i.test(showName) ? 'MMA / Boxing' : 'Wrestling';
    const netName = String(ep?.show?.network?.name || ep?.show?.webChannel?.name || '').trim();
    const img = String(ep?.show?.image?.original || ep?.show?.image?.medium || '').trim();
    const dedupK = `${showName.toLowerCase()}|${new Date(startMs).toISOString().slice(0, 10)}`;
    if (seen.has(dedupK)) continue;
    seen.add(dedupK);
    const sm = statusMetaFromState(state);
    out.push({
      id: `tvmaze:${ep.id || dedupK}`,
      source: 'tvmaze-combat',
      sport,
      title: showName,
      eventName: ep.name && ep.name !== showName && !/^\d+$/.test(String(ep.name).trim()) ? `${showName}: ${ep.name}` : showName,
      teamA: showName,
      teamB: '',
      teamAImg: img,
      teamBImg: '',
      eventLogo: img,
      league: showName,
      venue: '',
      tournamentTag: showName.toLowerCase(),
      startMs,
      timeDisplay: formatUtcShort(startMs),
      detail: state === 'pre' ? formatUtcShort(startMs) : (netName ? `${sm.statusLabel} · ${netName}` : sm.statusLabel),
      broadcasts: netName ? [netName] : [],
      ...sm,
    });
  }
  return out;
}

function mergeScheduleDuplicates(rawEntries) {
  const out = [];
  const keyIndex = new Map();
  const rankState = (s) => (s === 'live' ? 0 : s === 'break' ? 1 : s === 'pre' ? 2 : 3);
  const enrich = (dst, src) => {
    if (!dst.teamAImg && src.teamAImg) dst.teamAImg = src.teamAImg;
    if (!dst.teamBImg && src.teamBImg) dst.teamBImg = src.teamBImg;
    if (!dst.eventLogo && src.eventLogo) dst.eventLogo = src.eventLogo;
    if (!dst.venue && src.venue) dst.venue = src.venue;
    if ((!dst.league || /^(?:league stage|group stage|round of \d+|knockout|regular season)$/i.test(dst.league)) &&
        src.league && !/^(?:league stage|group stage|round of \d+|knockout|regular season)$/i.test(src.league)) {
      dst.league = src.league;
      dst.eventName = src.league;
    }
    if (!dst.tournamentTag && src.tournamentTag) dst.tournamentTag = src.tournamentTag;
    if (Array.isArray(src.broadcasts) && src.broadcasts.length) {
      const mergedBc = new Set([...(dst.broadcasts || []), ...src.broadcasts]);
      dst.broadcasts = Array.from(mergedBc);
    }
    if (rankState(src.state) < rankState(dst.state) || (src.detail && (!dst.detail || dst.detail === dst.timeDisplay))) {
      dst.state = src.state;
      dst.statusLabel = src.statusLabel;
      dst.statusEmoji = src.statusEmoji;
      dst.isLive = src.isLive;
      dst.isBreak = src.isBreak;
      dst.isEnded = src.isEnded;
      if (src.detail) dst.detail = src.detail;
      if (src.cardDetail) dst.cardDetail = src.cardDetail;
    }
  };
  for (const it of rawEntries) {
    if (!it) continue;
    const sp = (it.altSport || it.sport || 'Other').toLowerCase();
    let k = '';
    if (it.teamA && it.teamB) {
      const a = normTeamToken(it.teamA);
      const b = normTeamToken(it.teamB);
      const pair = a <= b ? `${a}|${b}` : `${b}|${a}`;
      const dayBucket = it.startMs ? Math.round(it.startMs / (18 * 3600000)) : 0;
      k = `${sp}|${pair}|${dayBucket}`;
    } else {
      k = it.id;
    }
    const existing = keyIndex.get(k);
    if (!existing) {
      const copy = Object.assign({}, it, { broadcasts: Array.isArray(it.broadcasts) ? it.broadcasts.slice() : [] });
      keyIndex.set(k, copy);
      out.push(copy);
    } else {
      enrich(existing, it);
    }
  }
  return out;
}

async function fetchTextSafe(url, timeoutMs = 4500) {
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return '';
    return await r.text();
  } catch (_) {
    return '';
  }
}

const TV_GUIDE_TTL_MS = 5 * 60 * 1000;

async function refreshTvGuides(force = false) {
  const now = Date.now();
  if (!force && TV_GUIDE_STATE.entries.length && now - TV_GUIDE_STATE.updatedAt < TV_GUIDE_TTL_MS) {
    return TV_GUIDE_STATE;
  }
  const d0 = new Date(now);
  const d1 = new Date(now + 86400000);
  const dd0 = String(d0.getUTCDate()).padStart(2, '0');
  const mm0 = String(d0.getUTCMonth() + 1).padStart(2, '0');
  const yy0 = d0.getUTCFullYear();
  const dd1 = String(d1.getUTCDate()).padStart(2, '0');
  const mm1 = String(d1.getUTCMonth() + 1).padStart(2, '0');
  const yy1 = d1.getUTCFullYear();
  const losUrl = `https://liveonsat.com/2day.php?start_dd=${dd0}&start_mm=${mm0}&start_yyyy=${yy0}&end_dd=${dd1}&end_mm=${mm1}&end_yyyy=${yy1}`;

  const [wtmHtml, losHtml] = await Promise.all([
    fetchTextSafe('https://www.wheresthematch.com/live-sport-on-tv/', 4500),
    fetchTextSafe(losUrl, 4500),
  ]);
  const wtmEntries = wtmHtml ? parseWhereTheMatchHtml(wtmHtml) : [];
  const losEntries = losHtml ? parseLiveOnSatHtml(losHtml) : [];
  if (wtmEntries.length) TV_GUIDE_STATE.entries = wtmEntries;
  if (losEntries.length) TV_GUIDE_STATE.liveOnSatEntries = losEntries;
  if (wtmEntries.length || losEntries.length) TV_GUIDE_STATE.updatedAt = Date.now();
  return TV_GUIDE_STATE;
}

async function refreshSchedule(force = false) {
  const now = Date.now();
  if (!force && SCHEDULE_STATE.entries.length && now - SCHEDULE_STATE.updatedAt < SCHEDULE_TTL_MS) {
    return SCHEDULE_STATE;
  }
  if (SCHEDULE_IN_FLIGHT) return SCHEDULE_IN_FLIGHT;

  SCHEDULE_IN_FLIGHT = (async () => {
    const t0 = Date.now();
    const dM1 = utcDateStr(-1);
    const d0 = utcDateStr(0);
    const dP1 = utcDateStr(1);
    const dP2 = utcDateStr(2);
    const dP3 = utcDateStr(3);
    const dP4 = utcDateStr(4);
    const dP5 = utcDateStr(5);
    const dP6 = utcDateStr(6);
    const dP7 = utcDateStr(7);
    const ymdM1 = dM1.replace(/-/g, '');
    const ymd0 = d0.replace(/-/g, '');
    const ymdP1 = dP1.replace(/-/g, '');
    const ymdP2 = dP2.replace(/-/g, '');
    const ymdP7 = dP7.replace(/-/g, '');

    const tasks = [
      { key: 'espn-cricket-hdr', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/personalized/v2/scoreboard/header?sport=cricket&region=in&tz=Asia/Calcutta'), parse: (j) => parseEspnPersonalizedHeader(j, 'Cricket') },
      {
        key: 'bbc-cricket',
        fn: () => fetchJsonSafe(`https://web-cdn.api.bbci.co.uk/wc-poll-data/container/sport-data-scores-fixtures?selectedEndDate=${dP7}&selectedStartDate=${dM1}&todayDate=${d0}&urn=urn%3Abbc%3Asportsdata%3Acricket%3Atournament-collection%3Acollated`),
        parse: (j) => parseBbcCricket(j),
      },
      { key: 'espn-fb-m1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymdM1}`), parse: (j) => parseEspnScoreboard(j, 'Football') },
      { key: 'espn-fb-0', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymd0}`), parse: (j) => parseEspnScoreboard(j, 'Football') },
      { key: 'espn-fb-p1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymdP1}`), parse: (j) => parseEspnScoreboard(j, 'Football') },
      { key: 'espn-fb-p2', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymdP2}`), parse: (j) => parseEspnScoreboard(j, 'Football') },
      { key: 'espn-soccer-hdr', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/personalized/v2/scoreboard/header?sport=soccer'), parse: (j) => parseEspnPersonalizedHeader(j, 'Football') },
      {
        key: 'bbc-football',
        fn: () => fetchJsonSafe(`https://web-cdn.api.bbci.co.uk/wc-poll-data/container/sport-data-scores-fixtures?selectedEndDate=${dP1}&selectedStartDate=${d0}&todayDate=${d0}&urn=urn%3Abbc%3Asportsdata%3Afootball%3Atournament-collection%3Acollated`),
        parse: (j) => parseBbcFootball(j),
      },
      { key: 'espn-nba-m1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymdM1}`), parse: (j) => parseEspnScoreboard(j, 'Basketball') },
      { key: 'espn-nba-0', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymd0}`), parse: (j) => parseEspnScoreboard(j, 'Basketball') },
      { key: 'espn-nba-p1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymdP1}`), parse: (j) => parseEspnScoreboard(j, 'Basketball') },
      { key: 'espn-nba-p2', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymdP2}`), parse: (j) => parseEspnScoreboard(j, 'Basketball') },
      { key: 'espn-wnba-0', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard'), parse: (j) => parseEspnScoreboard(j, 'Basketball') },
      { key: 'espn-nhl-m1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${ymdM1}`), parse: (j) => parseEspnScoreboard(j, 'Hockey') },
      { key: 'espn-nhl-0', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${ymd0}`), parse: (j) => parseEspnScoreboard(j, 'Hockey') },
      { key: 'espn-nhl-p1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${ymdP1}`), parse: (j) => parseEspnScoreboard(j, 'Hockey') },
      { key: 'espn-nhl-p2', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${ymdP2}`), parse: (j) => parseEspnScoreboard(j, 'Hockey') },
      { key: 'nhl-api', fn: () => fetchJsonSafe(`https://api-web.nhle.com/v1/schedule/${d0}`), parse: (j) => parseNhlSchedule(j) },
      { key: 'espn-nfl-0', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Other', { altSport: 'Football' }) },
      { key: 'espn-cfb-m1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=${ymdM1}`), parse: (j) => parseEspnScoreboard(j, 'Other', { altSport: 'Football' }) },
      { key: 'espn-cfb-0', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=${ymd0}-${ymdP2}`), parse: (j) => parseEspnScoreboard(j, 'Other', { altSport: 'Football' }) },
      { key: 'espn-f1', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Motorsport', { isF1: true }) },
      { key: 'espn-irl', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/racing/irl/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Motorsport') },
      { key: 'espn-nascar', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/racing/nascar-premier/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Motorsport') },
      { key: 'espn-ufc', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'MMA / Boxing') },
      { key: 'espn-pfl', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/mma/pfl/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'MMA / Boxing') },
      { key: 'espn-mma-all', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/mma/all/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'MMA / Boxing') },
      { key: 'espn-atp', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Tennis') },
      { key: 'espn-wta', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Tennis') },
      { key: 'espn-rugby-all', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/rugby/all/scoreboard'), parse: (j) => parseEspnScoreboard(j, 'Rugby') },
      { key: 'espn-rugby-270559', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/rugby/270559/scoreboard'), parse: (j) => parseEspnScoreboard(j, 'Rugby') },
      { key: 'espn-rugby-league', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/rugby-league/all/scoreboard'), parse: (j) => parseEspnScoreboard(j, 'Rugby') },
      { key: 'espn-pga', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Golf') },
      { key: 'espn-eur', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/golf/eur/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Golf') },
      { key: 'espn-liv', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/golf/liv/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Golf') },
      { key: 'espn-lpga', fn: () => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/golf/lpga/scoreboard?dates=${ymd0}-${ymdP7}`), parse: (j) => parseEspnScoreboard(j, 'Golf') },
      { key: 'espn-mlb', fn: () => fetchJsonSafe('https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard'), parse: (j) => parseEspnScoreboard(j, 'Baseball') },
      { key: 'tvmaze-m1', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dM1}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-0', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${d0}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p1', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP1}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p2', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP2}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p3', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP3}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p4', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP4}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p5', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP5}`), parse: (j) => parseTvMazeCombat(j) },
      { key: 'tvmaze-p6', fn: () => fetchJsonSafe(`https://api.tvmaze.com/schedule?country=US&date=${dP6}`), parse: (j) => parseTvMazeCombat(j) },
    ];

    const [results, motogp, guides] = await Promise.race([
      Promise.all([
        Promise.all(tasks.map((t) => t.fn())),
        fetchMotoGpSchedule().catch(() => []),
        refreshTvGuides(false).catch(() => TV_GUIDE_STATE),
      ]),
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve([tasks.map(() => null), MOTOGP_CACHE.entries || [], TV_GUIDE_STATE]), 14000);
        if (timer.unref) timer.unref();
      }),
    ]);
    const tvGuide = (guides && guides.entries) || TV_GUIDE_STATE.entries || [];
    const losGuide = (guides && guides.liveOnSatEntries) || TV_GUIDE_STATE.liveOnSatEntries || [];

    const rawCollected = [];
    const counts = { tvGuide: tvGuide.length, liveOnSat: losGuide.length };
    for (let i = 0; i < tasks.length; i++) {
      const items = results[i] ? tasks[i].parse(results[i]) : [];
      counts[tasks[i].key] = items.length;
      for (const it of items) rawCollected.push(it);
    }
    for (const m of motogp) {
      counts.motogp = (counts.motogp || 0) + 1;
      rawCollected.push(m);
    }

    const entries = mergeScheduleDuplicates(rawCollected);
    for (const it of entries) {
      teamLogoResolver.applyCachedLogosToEvent(it);
    }
    if (entries.length) {
      SCHEDULE_STATE = {
        entries,
        tvGuide: TV_GUIDE_STATE.entries,
        liveOnSat: TV_GUIDE_STATE.liveOnSatEntries,
        updatedAt: Date.now(),
        lastMs: Date.now() - t0,
        counts,
      };
      try {
        fs.writeFile(SCHEDULE_CACHE_FILE, JSON.stringify(SCHEDULE_STATE), () => {});
      } catch (_) {}
    }
    return SCHEDULE_STATE;
  })().finally(() => {
    SCHEDULE_IN_FLIGHT = null;
  });

  return SCHEDULE_IN_FLIGHT;
}

function loadScheduleCacheSync() {
  try {
    if (fs.existsSync(EPG_CACHE_FILE)) {
      const epgRaw = JSON.parse(fs.readFileSync(EPG_CACHE_FILE, 'utf8'));
      if (epgRaw && Array.isArray(epgRaw.entries) && epgRaw.entries.length) {
        EPG_STATE = epgRaw;
      }
    }
  } catch (_) {}
  try {
    if (!fs.existsSync(SCHEDULE_CACHE_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(SCHEDULE_CACHE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.entries) && raw.entries.length) {
      SCHEDULE_STATE = raw;
      if (Array.isArray(raw.tvGuide) && raw.tvGuide.length) {
        TV_GUIDE_STATE.entries = raw.tvGuide;
        TV_GUIDE_STATE.updatedAt = raw.updatedAt || Date.now();
      }
      if (Array.isArray(raw.liveOnSat) && raw.liveOnSat.length) {
        TV_GUIDE_STATE.liveOnSatEntries = raw.liveOnSat;
        TV_GUIDE_STATE.updatedAt = raw.updatedAt || Date.now();
      }
      return true;
    }
  } catch (_) {}
  return false;
}

async function ensureSchedule() {
  const now = Date.now();
  if (SCHEDULE_STATE.entries.length) {
    if (now - SCHEDULE_STATE.updatedAt > SCHEDULE_TTL_MS && !SCHEDULE_IN_FLIGHT) {
      refreshSchedule(true).catch(() => {});
    }
    return SCHEDULE_STATE;
  }
  loadScheduleCacheSync();
  if (SCHEDULE_STATE.entries.length) {
    refreshSchedule(true).catch(() => {});
    return SCHEDULE_STATE;
  }
  return refreshSchedule(true);
}

function normTeamToken(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b(?:fc|cf|sc|ac|afc|club|united|city|women'?s?|w)\b/g, (m) => (m.startsWith('w') ? ' w ' : ' '))
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractVsPair(title) {
  const m = String(title || '').match(/^(.+?)\s+(?:vs\.?|v\.?|@)\s+(.+)$/i);
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

function sportsCompatible(evSport, sched) {
  if (!evSport || evSport === 'Other' || evSport === 'Sports') return true;
  if (!sched.sport || sched.sport === 'Other' || sched.sport === 'Sports') {
    return !sched.altSport || sched.altSport === evSport || evSport === 'Football';
  }
  if (evSport === sched.sport) return true;
  if (sched.altSport && evSport === sched.altSport) return true;
  return false;
}

function matchEventToSchedule(ev, matcherFn, scheduleEntries = SCHEDULE_STATE.entries) {
  if (!ev || !Array.isArray(scheduleEntries) || !scheduleEntries.length) return null;
  if (ev.kind === 'highlights' || ev.isChannel) return null;

  const evPair = extractVsPair(ev.title);
  const evNormTitle = String(ev.title || '').toLowerCase().trim();
  const evNormEvent = String(ev.eventName || '').toLowerCase().trim();
  const now = Date.now();

  const candidates = [];
  for (const sc of scheduleEntries) {
    if (!sportsCompatible(ev.sport, sc)) continue;

    if (evPair && sc.teamA && sc.teamB) {
      if (typeof matcherFn === 'function' && matcherFn.length === 2 && !matcherFn.isTeamMatcher) {
        if (matcherFn(ev, sc)) candidates.push(sc);
        continue;
      }
      const a1 = normTeamToken(evPair[0]);
      const a2 = normTeamToken(evPair[1]);
      const b1 = normTeamToken(sc.teamA);
      const b2 = normTeamToken(sc.teamB);
      const direct = (matcherFn(a1, b1) && matcherFn(a2, b2)) ||
        (matcherFn(a1, b2) && matcherFn(a2, b1));
      if (direct) candidates.push(sc);
      continue;
    }

    if (!evPair && sc.tournamentTag) {
      if (sc.tournamentTag === 'formula 1' && /\b(?:formula\s*1|f1)\b/i.test(`${evNormTitle} ${evNormEvent}`)) {
        candidates.push(sc);
        continue;
      }
      if (sc.tournamentTag === 'motogp' && /\bmotogp\b/i.test(`${evNormTitle} ${evNormEvent}`)) {
        candidates.push(sc);
        continue;
      }
      // Generic tournament card like "ILT20" or "WBBL" -> match active tournament fixtures near now
      if (evNormTitle === sc.tournamentTag || evNormTitle.startsWith(sc.tournamentTag + ' ')) {
        if (!sc.startMs || Math.abs(sc.startMs - now) <= 30 * 3600000) {
          candidates.push(sc);
        }
      }
    }
  }

  if (!candidates.length) return null;
  if (candidates.length === 1) {
    const only = candidates[0];
    if (ev.startMs && only.startMs && Math.abs(ev.startMs - only.startMs) > 36 * 3600000) {
      // Allow ScheduledBreak Test matches (whose startDateTime is Day 1, e.g. 4 days ago!)
      if (only.state !== 'live' && only.state !== 'break') return null;
    }
    return only;
  }

  // Pick best candidate among multiples (e.g. AUS vs ENG today vs Dec 1):
  // 1) Active live/break first if provider startMs is empty or within +/- 18h (or Test ScheduledBreak)
  // 2) Closest startMs to ev.startMs (if ev.startMs present), else closest to now
  const rankState = (s) => (s.state === 'live' ? 0 : s.state === 'break' ? 1 : s.state === 'pre' ? 2 : 3);
  candidates.sort((a, b) => {
    if (ev.startMs > 0) {
      const da = a.startMs ? Math.abs(a.startMs - ev.startMs) : 9e12;
      const db = b.startMs ? Math.abs(b.startMs - ev.startMs) : 9e12;
      // If a Test/live/break match is active right now and ev.startMs is within 18h of now, prefer active state
      const aActiveNow = (a.state === 'live' || a.state === 'break') && Math.abs(ev.startMs - now) <= 20 * 3600000;
      const bActiveNow = (b.state === 'live' || b.state === 'break') && Math.abs(ev.startMs - now) <= 20 * 3600000;
      if (aActiveNow !== bActiveNow) return aActiveNow ? -1 : 1;
      if (Math.abs(da - db) > 6 * 3600000) return da - db;
    }
    const ra = rankState(a);
    const rb = rankState(b);
    if (ra !== rb) return ra - rb;
    const da = a.startMs ? Math.abs(a.startMs - now) : 9e12;
    const db = b.startMs ? Math.abs(b.startMs - now) : 9e12;
    return da - db;
  });
  return candidates[0];
}

module.exports = {
  SCHEDULE_TTL_MS,
  refreshSchedule,
  ensureSchedule,
  loadScheduleCacheSync,
  getScheduleState: () => SCHEDULE_STATE,
  matchEventToSchedule,
  parseBbcCricket,
  parseBbcFootball,
  parseEspnScoreboard,
  parseEspnPersonalizedHeader,
  parseEspnF1,
  parseNhlSchedule,
  parseTvMazeCombat,
  mergeScheduleDuplicates,
  parseMotoGpEvents,
  parseMotoGpLive,
  statusMetaFromState,
  parseWhereTheMatchHtml,
  parseLiveOnSatHtml,
  lookupTvGuideBroadcasters,
  getTvGuideState: () => TV_GUIDE_STATE,
  refreshLiveEpg,
  refreshTvGuides,
  lookupLiveEpgBroadcasters,
  getEpgState: () => EPG_STATE,
  getSportsChannelsDb: () => SPORTS_CHANNELS_DB,
};
