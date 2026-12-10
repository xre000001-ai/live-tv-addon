'use strict';

const COUNTRY_CODE_MAP = {
  pak: 'pakistan', 'pak-a': 'pakistan a', 'pak a': 'pakistan a',
  pakistan: 'pak', 'pakistan a': 'pak a',
  sl: 'sri lanka', 'sl-a': 'sri lanka a', 'sl a': 'sri lanka a',
  'sri lanka': 'sl', 'sri lanka a': 'sl a',
  ind: 'india', 'ind-a': 'india a', 'ind a': 'india a',
  india: 'ind', 'india a': 'ind a',
  aus: 'australia', 'aus-a': 'australia a', 'aus a': 'australia a',
  australia: 'aus',
  eng: 'england', 'eng-a': 'england a', england: 'eng',
  ban: 'bangladesh', bd: 'bangladesh', 'ban-a': 'bangladesh a', 'bd-a': 'bangladesh a',
  bangladesh: 'ban',
  sa: 'south africa', rsa: 'south africa', 'sa-a': 'south africa a',
  'south africa': 'sa',
  nz: 'new zealand', 'nz-a': 'new zealand a', 'new zealand': 'nz',
  wi: 'west indies', 'west indies': 'wi',
  afg: 'afghanistan', afghanistan: 'afg',
  zim: 'zimbabwe', zimbabwe: 'zim',
  ire: 'ireland', sco: 'scotland', ned: 'netherlands', nam: 'namibia',
  nep: 'nepal', omn: 'oman', uae: 'united arab emirates', usa: 'united states',
  'man utd': 'manchester united', 'man united': 'manchester united',
  'manchester united': 'man utd',
  'man city': 'manchester city', 'manchester city': 'man city',
  spurs: 'tottenham', tottenham: 'spurs', 'tottenham hotspur': 'spurs',
  wolves: 'wolverhampton', wolverhampton: 'wolves', 'wolverhampton wanderers': 'wolves',
  psg: 'paris saint germain', 'paris saint germain': 'psg', 'paris saint-germain': 'psg',
  barca: 'barcelona', barcelona: 'barca',
  qpr: 'queens park rangers', hsv: 'hamburger sv', psv: 'psv eindhoven',
  hearts: 'heart of midlothian', 'heart of midlothian': 'hearts',
  leipzig: 'rb leipzig', 'rb leipzig': 'leipzig',
  gladbach: 'monchengladbach', monchengladbach: 'gladbach',
  'nottingham forest': "nott'm forest", "nott'm forest": 'nottingham forest',
  'brighton hove albion': 'brighton', 'brighton and hove albion': 'brighton',
  'newcastle united': 'newcastle', 'west ham united': 'west ham',
  'leicester city': 'leicester', 'inter milan': 'internazionale',
  'ac milan': 'milan', 'bayern munich': 'bayern', 'bayern munchen': 'bayern',
  'borussia dortmund': 'dortmund', 'atletico madrid': 'atletico',
};

// Canonical sports broadcaster definitions matched against ClownTV channel names
const BROADCASTER_SPECS = [
  { key: 'willow_cricket', label: 'Willow Cricket', re: /\bWILLOW\s*(?:CRICKET|SPORTS)\b/i },
  { key: 'willow_extra', label: 'Willow Extra', re: /\bWILLOW\s*(?:2\s*)?(?:XTRA|EXTRA)\b/i },
  { key: 'ptv_sports', label: 'PTV Sports', re: /\bPTV\s*SPORTS\b/i },
  { key: 'a_sports', label: 'A Sports', re: /(?:^|\|\s*)A\s*SPORTS\b/i },
  { key: 't_sports', label: 'T Sports', re: /(?:^|\|\s*)T\s*SPORTS\b/i },
  { key: 'ten_sports', label: 'Ten Sports', re: /\bTEN\s*SPORTS\b/i },
  { key: 'sony_ten_1', label: 'Sony Ten 1', re: /\bSONY\s*(?:SPORTS\s*)?TEN\s*1\b/i },
  { key: 'sony_ten_2', label: 'Sony Ten 2', re: /\bSONY\s*(?:SPORTS\s*)?TEN\s*2\b/i },
  { key: 'sony_ten_3', label: 'Sony Ten 3', re: /\bSONY\s*(?:SPORTS\s*)?TEN\s*3\b/i },
  { key: 'sony_ten_5', label: 'Sony Ten 5', re: /\bSONY\s*(?:SPORTS\s*)?TEN\s*5\b/i },
  { key: 'sony_max_uk', label: 'Sony Max UK', re: /\b(?:UK\|\s*SONY\s*MAX|SONY\s*MAX.*\bUK\b)/i },
  { key: 'sony_max_in', label: 'Sony Max IN', re: /^IN\|\s*SONY\s*MAX\b(?!.*\b(?:UK|USA)\b)/i },
  { key: 'star_sports_1', label: 'Star Sports 1', re: /\bSTAR\s*SPORTS\s*1\b(?!.*(?:HINDI|TAMIL|TELUGU|KANNADA|MALAYALAM))/i },
  { key: 'star_sports_1_hindi', label: 'Star Sports 1 Hindi', re: /\bSTAR\s*SPORTS\s*1\s*HINDI\b/i },
  { key: 'star_sports_2', label: 'Star Sports 2', re: /\bSTAR\s*SPORTS\s*2\b(?!.*(?:TAMIL|TELUGU|KANNADA|MALAYALAM))/i },
  { key: 'star_sports_3', label: 'Star Sports 3', re: /\bSTAR\s*SPORTS\s*3\b/i },
  { key: 'star_sports_select_1', label: 'Star Sports Select 1', re: /\bSTAR\s*SPORTS\s*SELECT\s*1\b/i },
  { key: 'star_sports_select_2', label: 'Star Sports Select 2', re: /\bSTAR\s*SPORTS\s*SELECT\s*2\b/i },
  { key: 'sports_18_1', label: 'Sports 18', re: /(?<!FLO\s)\bSPORTS\s*18\b(?!\d)(?!.*\b[23]\b)/i },
  { key: 'sports_18_2', label: 'Sports 18 2', re: /(?<!FLO\s)\bSPORTS\s*18\s+2\b(?!\d)/i },
  { key: 'sky_sports_cricket', label: 'Sky Sports Cricket', re: /\bSKY\s*SPORTS\s*CRICKET\b/i },
  { key: 'sky_sports_premier', label: 'Sky Sports Premier League', re: /\bSKY\s*SPORTS\s*PREMIER\s*LEAGUE\b/i },
  { key: 'sky_sports_football', label: 'Sky Sports Football', re: /\bSKY\s*SPORTS\s*FOOTBALL\b/i },
  { key: 'sky_sports_main', label: 'Sky Sports Main Event', re: /\bSKY\s*SPORTS\s*MAIN\s*EVENTS?\b/i },
  { key: 'sky_sports_f1', label: 'Sky Sports F1', re: /\bSKY\s*SPORTS\s*F1\b/i },
  { key: 'sky_sports_tennis', label: 'Sky Sports Tennis', re: /\bSKY\s*SPORTS\s*TENNIS\b/i },
  { key: 'sky_sports_arena', label: 'Sky Sports Arena', re: /\bSKY\s*SPORTS\s*ARENA\b/i },
  { key: 'sky_sports_mix', label: 'Sky Sports Mix', re: /\bSKY\s*SPORTS\s*MIX\b/i },
  { key: 'sky_sports_nfl', label: 'Sky Sports NFL', re: /\bSKY\s*SPORTS\s*NFL\b/i },
  { key: 'tnt_sport_1', label: 'TNT Sports 1', re: /\bTNT\s*SPORTS?\s*(?:1\b|ULTIMATE)/i },
  { key: 'tnt_sport_2', label: 'TNT Sports 2', re: /\bTNT\s*SPORTS?\s*2\b/i },
  { key: 'tnt_sport_3', label: 'TNT Sports 3', re: /\bTNT\s*SPORTS?\s*3\b/i },
  { key: 'tnt_sport_4', label: 'TNT Sports 4', re: /\bTNT\s*SPORTS?\s*4\b/i },
  { key: 'tnt_box_office', label: 'TNT / Sky Box Office', re: /\b(?:TNT\s*SPORTS|SKY)\s*BOX\s*OFFICE\b/i },
  { key: 'usa_network', label: 'USA Network', re: /\bUSA\s*NETWORK\b(?!.*NCAAF)/i },
  { key: 'universo', label: 'Universo', re: /\b(?:NBC\s*)?UNIVERSO\b/i },
  { key: 'nbc', label: 'NBC', re: /(?:^|\|\s*)NBC\s*(?:HD|FHD|SPORTS\s*FHD)\b/i },
  { key: 'cbs_sports', label: 'CBS Sports', re: /\bCBS\s*SPORTS\s*(?:NETWORK|GOLAZO)\b/i },
  { key: 'cbs', label: 'CBS', re: /(?:^|\|\s*)CBS\s*(?:02\s*\(WCBS\)|SPORTS\s*NETWORK)\b/i },
  { key: 'fox_sports_1', label: 'Fox Sports 1', re: /\bFOX\s*SPORTS\s*1\b/i },
  { key: 'fox_sports_2', label: 'Fox Sports 2', re: /\bFOX\s*SPORTS\s*2\b/i },
  { key: 'fox_soccer_plus', label: 'Fox Soccer Plus', re: /\bFOX\s*SOCCER\s*PLUS\b/i },
  { key: 'fox_us', label: 'FOX', re: /(?:^|\|\s*)FOX\s*(?:05\s*\(WNYW\)|SOCCER\s*PLUS|SPORTS\s*1)\b/i },
  { key: 'espn', label: 'ESPN', re: /(?:^|\|\s*)ESPN\s*(?:HD|FHD)?$/i },
  { key: 'espn_2', label: 'ESPN 2', re: /(?:^|\|\s*)ESPN\s*2\s*(?:HD|FHD)?$/i },
  { key: 'espn_deportes', label: 'ESPN Deportes', re: /\bESPN\s*DEPORTES\b/i },
  { key: 'caze_tv', label: 'CazéTV', re: /\bCAZ[EÉ]\s*TV\b/i },
  { key: 'dsports_1', label: 'DSports', re: /\bDIRECTV\s*SPORTS?\s*(?:1|PLUS|HD|FHD)?\b/i },
  { key: 'cz_sport_1', label: 'Sport 1 CZ', re: /^CZ\|\s*SPORT\s*1\b/i },
  { key: 'cz_canal_sport_1', label: 'Canal+ Sport 1 CZ', re: /^CZ\|\s*CANAL\+\s*SPORT\s*1\b/i },
  { key: 'tnt_us', label: 'TNT US', re: /(?:^|\|\s*)TNT\s*(?:EAST|WEST|HD|FHD)\b/i },
  { key: 'nba_tv', label: 'NBA TV', re: /\bNBA\s*TV\b/i },
  { key: 'nfl_network', label: 'NFL Network', re: /\bNFL\s*NETWORK\b/i },
  { key: 'bein_english', label: 'beIN Sports English', re: /\bBEIN\s*SPORTS?\s*(?:ENGLISH|1\s*ENGLISH|XTRA)\b/i },
  { key: 'bein_us', label: 'beIN Sports US', re: /^US\|\s*BEIN\s*SPORTS?\b(?!.*(?:2|3|4|5|6|7|8|9|ESPANOL|Ñ))/i },
  { key: 'bein_sports_1', label: 'beIN Sports 1', re: /\bBEIN\s*SPORTS?\s*0?1\b/i },
  { key: 'bein_sports_2', label: 'beIN Sports 2', re: /\bBEIN\s*SPORTS?\s*0?2\b/i },
  { key: 'bein_sports_3', label: 'beIN Sports 3', re: /\bBEIN\s*SPORTS?\s*0?3\b/i },
  { key: 'bein_tr_1', label: 'beIN Sports Turkey 1', re: /^TR\|\s*BEIN\s*SPORTS?\s*1\b/i },
  { key: 'bein_tr_2', label: 'beIN Sports Turkey 2', re: /^TR\|\s*BEIN\s*SPORTS?\s*2\b/i },
  { key: 'supersport_cricket', label: 'SuperSport Cricket', re: /\bSUPERSPORT\s*CRICKET\b/i },
  { key: 'supersport_premier', label: 'SuperSport Premier League', re: /\bSUPERSPORT\s*PREMIER\s*LEAGUE\b/i },
  { key: 'supersport_football', label: 'SuperSport Football', re: /\bSUPERSPORT\s*FOOTBALL\b/i },
  { key: 'supersport_laliga', label: 'SuperSport LaLiga', re: /\bSUPERSPORT\s*LA\s*LIGA\b/i },
  { key: 'supersport_motorsport', label: 'SuperSport Motorsport', re: /\bSUPERSPORT\s*MOTORSPORT\b/i },
  { key: 'supersport_action', label: 'SuperSport Action', re: /\bSUPERSPORT\s*ACTION\b/i },
  { key: 'supersport_rugby', label: 'SuperSport Rugby', re: /\bSUPERSPORT\s*RUGBY\b/i },
  { key: 'supersport_grandstand', label: 'SuperSport Grandstand', re: /\bSUPERSPORT\s*GRANDSTAND\b/i },
  { key: 'astro_cricket', label: 'Astro Cricket', re: /\bASTRO\s*CRICKET\b/i },
  { key: 'fox_cricket', label: 'Fox Cricket', re: /\bFOX\s*CRICKET\b/i },
  { key: 'geo_super', label: 'Geo Super', re: /\bGEO\s*SUPER\b/i },
  { key: 'gtv', label: 'GTV', re: /\bGTV\s*(?:HD|FHD)\b/i },
  { key: 'dazn_laliga', label: 'DAZN LaLiga', re: /\bDAZN\s*LALIGA\b/i },
  { key: 'movistar_laliga', label: 'Movistar LaLiga', re: /\bMOVISTAR\s*LALIGA\b/i },
  { key: 'movistar_ucl', label: 'Movistar UCL', re: /\bMOVISTAR\s*CHAMPIONS\s*LEAGUE\b/i },
  { key: 'dazn_es_1', label: 'DAZN Spain 1', re: /^ES\|\s*DAZN\s*1\b/i },
  { key: 'dazn_fr_1', label: 'DAZN France 1', re: /^FR\|\s*DAZN\s*0?1\b/i },
  { key: 'dazn_de_1', label: 'DAZN Germany 1', re: /\bDAZN\s*1\s*BAR\b/i },
  { key: 'dazn_de_2', label: 'DAZN Germany 2', re: /\bDAZN\s*2\s*BAR\b/i },
  { key: 'sky_sport_bundesliga_1', label: 'Sky Sport Bundesliga 1', re: /\bSKY\s*SPORT\s*BUNDESLIGA\b(?:\s*(?:1|UHD|FHD|HD))?/i },
  { key: 'sky_sport_bundesliga_2', label: 'Sky Sport Bundesliga 2', re: /\bSKY\s*SPORT\s*BUNDESLIGA\s*2\b/i },
  { key: 'bundesliga_shahid_1', label: 'Bundesliga Shahid 1', re: /\bBUNDESLIGA\s*SHAHID\s*1\b/i },
  { key: 'sky_sport_austria_1', label: 'Sky Sport Austria 1', re: /\bSKY\s*SPORT\s*AUSTRIA\s*1\b|^UEFA-AT\|\s*SKY\s*SPORT\s*1\b/i },
  { key: 'espn_nl_1', label: 'ESPN Netherlands 1', re: /^NL\|\s*ESPN\s*SPORTS?\s*1\b/i },
  { key: 'espn_nl_2', label: 'ESPN Netherlands 2', re: /^NL\|\s*ESPN\s*SPORTS?\s*2\b/i },
  { key: 'dk_tv2_sport', label: 'TV2 Sport', re: /^DK\|\s*TV2\s*SPORT\b/i },
  { key: 'dk_tv3_sport', label: 'TV3 Sport', re: /^(?:DK|SW)\|\s*TV3\s*SPORT\b/i },
  { key: 'match_premier', label: 'Match Premier', re: /\bMATCH\s*PREMIER\b/i },
  { key: 'setanta_1', label: 'Setanta Sports 1', re: /\bSETANTA\s*SPORTS?\s*1\b/i },
  { key: 'sport_tv_1', label: 'Sport TV 1', re: /\bSPORT\s*TV\s*1\b/i },
  { key: 'sport_tv_2', label: 'Sport TV 2', re: /\bSPORT\s*TV\s*2\b/i },
  { key: 'arena_sport_1', label: 'Arena Sport 1', re: /\bARENA\s*SPORT\s*1\b/i },
  { key: 'now_hk_premier_1', label: 'Now Premier Sports 1', re: /\bNOW\s*HK\s*PREMIER\s*SPORTS?\s*0?1\b/i },
  { key: 'hub_premier', label: 'Hub Premier', re: /\bHUB\s*PREMIER\b/i },
  { key: 'sky_sport_nz_1', label: 'Sky Sport NZ 1', re: /^(?:ASIA-NZ|OL-NZ)\|\s*SKY\s*SPORT\s*1\b/i },
  { key: 'al_sharjah', label: 'Al Sharjah Sport', re: /\bAL\s*SHARJAH\s*SPORT\b/i },
  { key: 'tennis_channel', label: 'Tennis Channel', re: /\bTENNIS\s*CHANNEL\b/i },
  { key: 'eurosport_1', label: 'Eurosport 1', re: /\bEUROSPORT\s*1\b/i },
  { key: 'premier_sports_1', label: 'Premier Sports 1', re: /\bPREMIER\s*SPORTS?\s*1\b/i },
  { key: 'premier_sports_2', label: 'Premier Sports 2', re: /\bPREMIER\s*SPORTS?\s*2\b/i },
  { key: 'itv_4', label: 'ITV 4', re: /\bITV\s*4\b|\(ITVX\)\s*ITV4/i },
  { key: 'bbc_one', label: 'BBC One', re: /\bBBC\s*(?:ONE|RED\s*BUTTON\s*01)\b/i },
  { key: 'pdc_dart', label: 'PDC Darts', re: /\bPDC\s*(?:EVENT|DART)\b/i },
  { key: 'zee_tv', label: 'Zee TV', re: /^UK\|\s*ZEE\s*(?:TV|CINEMA)\s*(?:HD|FHD)\b/i },
  { key: 'dazn_it', label: 'DAZN Italy', re: /^IT\|\s*(?:ZONA\s*DAZN|DAZN\s*1)\b/i },
  { key: 'astro_premier_1', label: 'Astro Premier League 1', re: /\bASTRO\s*PREMIER\s*LEAGUE\s*1\b/i },
  { key: 'astro_football', label: 'Astro Football', re: /\bASTRO\s*FOOTBALL\b/i },
  { key: 'starzplay_ad', label: 'StarzPlay AD Sports', re: /\bSTARZPLAY\s*\/?\s*AD\s*(?:PREMIER|SPORTS)\s*1\b/i },
  { key: 'f1_ppv', label: 'Formula 1 UHD', re: /^PPV\|\s*FORMULA\s*1\b/i },
  { key: 'nfl_redzone', label: 'NFL RedZone', re: /\bREDZONE\s*\|\s*NFL\s*GAME\s*PASS\b/i },
  { key: 'fanduel_sports', label: 'FanDuel Sports Network', re: /\bFANDUEL\s*SPORTS\b|\bBALLY\s*SPORTS\b/i },
  { key: 'nba_league_pass', label: 'NBA League Pass', re: /\bNBA\s*(?:LEAGUE\s*PASS|PPV|PASS)\b/i },
  { key: 'tsn_1', label: 'TSN 1', re: /(?:^|\|\s*)TSN\s*1\b/i },
  { key: 'tsn_2', label: 'TSN 2', re: /(?:^|\|\s*)TSN\s*2\b/i },
  { key: 'sportsnet', label: 'Sportsnet', re: /\bSPORTSNET\s*(?:ONE|ONTARIO|EAST|WEST|PACIFIC|360)?\b/i },
  { key: 'abc_us', label: 'ABC', re: /(?:^|\|\s*)ABC\s*(?:07|WABC|HD|FHD)\b/i },
  { key: 'tbs_us', label: 'TBS', re: /(?:^|\|\s*)TBS\s*(?:EAST|WEST|HD|FHD)\b/i },
  { key: 'trutv_us', label: 'truTV', re: /(?:^|\|\s*)TRUTV\b/i },
];

const SPEC_BY_KEY = new Map(BROADCASTER_SPECS.map((s) => [s.key, s]));

let _cachedIndex = null;
let _cachedIndexSig = '';

function cleanChannelTitle(raw) {
  return String(raw || '')
    .replace(/[✦●★☆]+/g, ' ')
    .replace(/^\s*(?:PPV\|)?\s*[A-Z0-9\s-]{2,14}\|\s*/i, '')
    .replace(/\s*\(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\)\s*/g, ' ')
    .replace(/\s*\[(?:BK|BACKUP|EVENT ONLY)\]\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function scoreClownTvChannel(ch, specKey = '') {
  const name = String(ch.name || '').toUpperCase();
  let score = 0;

  // Quality preference
  if (/\b50\s*FPS\b/.test(name)) score += 65;
  if (/\bUHD\b|\b4K\b/.test(name)) score += 55;
  else if (/\bFHD\b|\b1080P?\b/.test(name)) score += 45;
  else if (/\bHD\b|\b720P?\b/.test(name)) score += 30;
  else if (/\bSD\b|\b480P?\b/.test(name)) score -= 20;
  if (/\bHEVC\b/.test(name)) score -= 12;
  if (/\[BK\]|\bBACKUP\b/i.test(name)) score -= 45;
  if (/\[EVENT ONLY\]|\(EVENTS ONLY\)/i.test(name)) score -= 35;

  // Prefix reliability preference (tested against live ClownTV endpoints)
  if (/^BD\|/i.test(name)) score += 75;
  if (/^UK-IN\|/i.test(name)) score += 75;
  if (/^UK-CA\|/i.test(name)) score += 75;
  if (/^UK-PK\|/i.test(name)) score += 70;
  if (/^UK-MY\|/i.test(name)) score += 70;
  if (/^ASIA-PK\|/i.test(name)) score += 72;
  if (/^UK\|/i.test(name)) score += 68;
  if (/^US\|/i.test(name)) score += 62;
  if (/^BAB\|/i.test(name)) score += 26;
  if (/^PK\|/i.test(name)) score += 24;
  if (/^IN\|/i.test(name)) score += 22;
  if (/^OL-UK\|/i.test(name)) score += 24;
  if (/^UEFA-UK\|/i.test(name)) score += 22;
  if (/^LATIN-MX\|/i.test(name)) score += 20;
  if (/^ZA\|/i.test(name)) score += 18;
  if (/^FR\|/i.test(name)) score += 14;
  if (/^ASIA-IN\|/i.test(name) && specKey === 't_sports') score -= 45; // BD|/IN| preferred over ASIA-IN| for T Sports
  if (/^GHANA\|/i.test(name) && specKey === 'gtv') score -= 45;
  if (/^ID\|/i.test(name) && specKey === 'gtv') score -= 45;
  if (/\bHU\|/i.test(name) && specKey === 'sony_max') score -= 45;
  if (/\bSONY\s*MAX\s*2\b/i.test(name) && specKey === 'sony_max') score -= 12;
  if (/^IN\|/i.test(name) && specKey === 'sony_max') score += 32;
  if (/^UK\|/i.test(name) && specKey === 'sony_max') score += 26;
  if (/\bCL\|/i.test(name) && specKey.startsWith('tnt_sport')) score -= 40; // UK TNT Sport over Chile TNT
  if (/\bHINDI\b/i.test(name) && specKey === 'star_sports_1') score -= 5; // prefer English Star Sports 1 when available, keep Hindi fallback
  if (/\bWILLOW\s*CRICKET\b/i.test(name)) score += 16;
  if (/\bWILLOW\s*SPORTS\b/i.test(name)) score += 12;
  if (/\bEAST\b/i.test(name)) score += 6;

  return score;
}

function extractChannelRegion(raw) {
  const s = String(raw || '').trim();
  const prefM = s.match(/^([A-Za-z0-9/_ -]{2,16})\|/);
  if (prefM) {
    const p = prefM[1].trim().toLowerCase();
    if (p.includes('uk') || p === 'gb') return 'uk';
    if (p === 'ie') return 'ie';
    if (p === 'us' || p.includes('usa')) return 'us';
    if (p === 'ca') return 'ca';
    if (p.includes('exyu') || p === 'rs' || p === 'hr' || p === 'ba' || p === 'mk' || p === 'si') return 'exyu';
    if (p === 'pl' || p.includes('uefa-pl')) return 'pl';
    if (p === 'ro' || p.includes('uefa-ro')) return 'ro';
    if (p === 'pt' || p.includes('uefa-pt')) return 'pt';
    if (p === 'es' || p.includes('uefa-es')) return 'es';
    if (p === 'it' || p.includes('uefa-it')) return 'it';
    if (p === 'de' || p.includes('uefa-de')) return 'de';
    if (p === 'at' || p.includes('uefa-at')) return 'at';
    if (p === 'ch' || p.includes('uefa-ch')) return 'ch';
    if (p === 'fr' || p.includes('uefa-fr')) return 'fr';
    if (p === 'be' || p.includes('uefa-be')) return 'be';
    if (p === 'nl' || p.includes('uefa-nl')) return 'nl';
    if (p === 'cz' || p === 'sk') return 'cz';
    if (p === 'gr') return 'gr';
    if (p === 'tr') return 'tr';
    if (p === 'hu') return 'hu';
    if (p === 'bg') return 'bg';
    if (p === 'il') return 'il';
    if (p === 'ua') return 'ua';
    if (p === 'ru') return 'ru';
    if (p === 'dk' || p === 'se' || p === 'sw' || p === 'no' || p === 'fi') return 'nordic';
    if (p === 'ar' || p.includes('ar-sp') || p.includes('mena')) return 'ar';
    if (p === 'za' || p.includes('dstv')) return 'za';
    if (p.includes('my')) return 'my';
    if (p.includes('nz')) return 'nz';
    if (p.includes('au')) return 'au';
    if (p === 'in' || p.includes('asia-in')) return 'in';
    if (p === 'pk' || p.includes('asia-pk')) return 'pk';
    if (p === 'bd') return 'bd';
    if (p === 'br') return 'br';
  }
  const low = s.toLowerCase();
  if (/\b(?:srbija|hrvatska|bih|slovenija|mkd)\b/.test(low)) return 'exyu';
  if (/\bpolska\b/.test(low)) return 'pl';
  if (/\b(?:romania|\bro\b)\b/.test(low)) return 'ro';
  if (/\bportugal\b/.test(low)) return 'pt';
  if (/\b(?:espana|españa)\b/.test(low)) return 'es';
  if (/\bitalia\b/.test(low)) return 'it';
  if (/\bdeutsch\b|\b\bde\b/.test(low)) return 'de';
  if (/\baustria\b/.test(low)) return 'at';
  if (/\bfrance\b/.test(low)) return 'fr';
  if (/\bbelgium\b/.test(low)) return 'be';
  if (/\bnederland\b/.test(low)) return 'nl';
  if (/\b(?:cesko|czechia|czech)\b/.test(low)) return 'cz';
  if (/\bhellas\b/.test(low)) return 'gr';
  if (/\b(?:turkiye|türkiye)\b/.test(low)) return 'tr';
  if (/\bhungary\b/.test(low)) return 'hu';
  if (/\bbulgaria\b/.test(low)) return 'bg';
  if (/\bisrael\b/.test(low)) return 'il';
  if (/\bgeorgia\b/.test(low)) return 'ge';
  if (/\bmongolia\b/.test(low)) return 'mn';
  if (/\bukraine\b/.test(low)) return 'ua';
  if (/\buzbekistan\b/.test(low)) return 'uz';
  if (/\beurasia\b/.test(low)) return 'eurasia';
  if (/\bafrique\b/.test(low)) return 'afrique';
  if (/\bmena\b/.test(low)) return 'ar';
  if (/\baustralia\b/.test(low)) return 'au';
  if (/\b(?:nz|new zealand)\b/.test(low)) return 'nz';
  if (/\b(?:brazil|brasil)\b/.test(low)) return 'br';
  if (/\b(?:usa)\b/.test(low)) return 'us';
  if (/\b(?:uk|ireland|gb)\b/.test(low)) return 'uk';
  return '';
}

function normalizeBrandKey(raw) {
  let s = String(raw || '').trim();
  // Strip country/category prefix like "UK| ", "ASIA-IN| ", "UEFA-UK| ", "AR | "
  s = s.replace(/^[A-Za-z0-9/_ -]{2,16}\|\s*/i, '');
  // Strip bracketed tags & parenthetical region/status markers
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  // Normalize common abbreviations, LiveOnSat country/status tags, leading zeros, & plurals
  s = s
    .toLowerCase()
    .replace(/📺/g, ' ')
    .replace(/\btnt\s*sports\b/g, 'tnt sport')
    .replace(/\bsky\s*sport\b(?!s)/g, 'sky sports')
    .replace(/\bpremier\s*sports\b/g, 'premier sport')
    .replace(/\bdiscovery\+\b/g, 'discovery plus')
    .replace(/\bceltic\s*player\b/g, 'scottish premiership celtic tv')
    .replace(/\bm\+\s*/g, 'movistar ')
    .replace(/\bbein\s*sports?\s*mena\s*english\s*(\d+)/g, 'bein sports $1 english')
    .replace(/\bbein\s*sports?\s*mena\s*(\d+)/g, 'bein sports $1')
    .replace(/\barena\s*sport\s*(\d+)\s*(?:srbija|hrvatska|bih|slovenija)/g, 'arena sport $1')
    .replace(/\barena\s*premium\s*(\d+)\s*(?:srbija|hrvatska|bih|slovenija)/g, 'arena premium $1')
    .replace(/\bnova\s*sports\b/g, 'nova sport')
    .replace(/\b(?:fhd|uhd|4k|hd|sd|hevc|50\s*fps|60\s*fps|raw|vip|east|west|plus|extra|ultra|hdr|bar|online|streaming|tv)\b/g, ' ')
    .replace(/\b(?:srbija|hrvatska|bih|slovenija|polska|italia|deutsch|cesko|czechia|czech|turkiye|türkiye|nederland|portugal|espana|españa|mena|usa|uk|ireland|romania|hungary|georgia|ukraine|moldova|eurasia|mongolia|hellas|bulgaria|baltic|armenia|israel|australia|brazil|brasil|africa|afrique|nz|sr|hr|ro|gb|de|mkd)\b/g, ' ')
    .replace(/\b(?:bbc)\s*1\b/g, 'bbc one')
    .replace(/\b(?:bbc)\s*2\b/g, 'bbc two')
    .replace(/\b(?:bbc)\s*3\b/g, 'bbc three')
    .replace(/\b(?:bbc)\s*4\b/g, 'bbc four')
    .replace(/\b0+(\d+)\b/g, '$1')
    .replace(/\b(\d+)a\b/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return s;
}

function buildClownTvSportsIndex(channels) {
  const list = Array.isArray(channels) ? channels : [];
  const sig = `${list.length}:${list[0]?.id || ''}:${list[list.length - 1]?.id || ''}`;
  if (_cachedIndex && _cachedIndexSig === sig) return _cachedIndex;

  const bySpec = new Map();
  for (const s of BROADCASTER_SPECS) bySpec.set(s.key, []);
  const byBrand = new Map();
  const eventChannels = [];
  const sportsChannels = [];

  const pushBrand = (bKey, ch) => {
    if (!bKey || bKey.length < 4 || /^(?:server|stream|live|channel|event|backup|test)$/.test(bKey)) return;
    if (!byBrand.has(bKey)) byBrand.set(bKey, []);
    byBrand.get(bKey).push(ch);
  };

  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (!ch || !ch.name) continue;
    const n = ch.name;
    if (/^[✦●]/.test(n)) continue;
    const isSportsGenre = Array.isArray(ch.genres) && ch.genres.some((g) => /sport|ppv|bangladesh|india|pakistan|united kingdom|united states|africa/i.test(g));

    for (const s of BROADCASTER_SPECS) {
      if (s.re.test(n)) {
        bySpec.get(s.key).push(ch);
      }
    }

    const isBracketedEvent = /\[.+\]/.test(n) && !/\[(BK|Geo-blocked|EVENT ONLY|Multi-Sub|Sub|RAW|NUR WÄHREND DER SPIELE)\]/i.test(n);
    if (isBracketedEvent || /\b(?:vs\.?|v\.)(?:\s|$)|\sx\s|\s_\s|\b(?:FORMULA\s*1|APPLE\s*TV\s*F1|TOD\s*EV|MOTOGP|UFC\s*\d|PDC\s*(?:EVENT|DART)|NFL\s*GAME\s*PASS)\b/i.test(n)) {
      eventChannels.push(ch);
    } else {
      const strippedPref = n.replace(/^[A-Za-z0-9/_-]{2,14}\|\s*/i, '');
      if (strippedPref.includes('/')) {
        for (const part of strippedPref.split('/')) pushBrand(normalizeBrandKey(part), ch);
      }
      pushBrand(normalizeBrandKey(n), ch);
    }

    if (isSportsGenre || /\b(?:sport|cricket|football|soccer|tennis|f1|motogp|ufc|wwe|espn|bein|dazn|willow|sky|tnt|supersport|astro|fox|nbc|cbs)\b/i.test(n)) {
      sportsChannels.push(ch);
    }
  }

  for (const [key, arr] of bySpec.entries()) {
    arr.sort((a, b) => scoreClownTvChannel(b, key) - scoreClownTvChannel(a, key));
  }
  for (const arr of byBrand.values()) {
    arr.sort((a, b) => scoreClownTvChannel(b, '') - scoreClownTvChannel(a, ''));
  }

  _cachedIndex = { bySpec, byBrand, eventChannels, sportsChannels };
  _cachedIndexSig = sig;
  return _cachedIndex;
}

const SKIP_DYNAMIC_BROADCASTER_RE = /^(?:youtube|dazn\s*youtube|hbo\s*max|bbc\s*iplayer|bbc\s*sport\s*website|amazon\s*prime\s*video\s*ppv|sky\s*sports\+|sky\s*sports\s*ultra\s*hdr|sky\s*go\s*uk.*|fandango|peacock.*|espn\+.*|paramount.*|dazn(?:\s*sports|\s*deutsch|\s*italia|\s*fr|\s*france|\s*españa|\s*espana|\s*portugal|\s*canada|\s*belgium|\s*japan|\s*great\s*britain|\s*ireland)?(?:\s*\(.*)?|disney\+.*|fubo.*|server|stream|original|low\s*quality|playz\s*tv\s*live|prime\s*multi\s*audio|tapmad|prime\s*sports|fawasp|sktech|livxow|playfy|willow\s*(?:alt|adfree)|sonyliv\s*(?:ppv|prime.*)|premier\s*league\+.*|ligue\s*1\+.*|viaplay.*|onefootball.*|okko.*|megogo.*|voyo.*|s\s*sport\+.*|tv2\s*play.*|tv4\s*play.*|vg\+\s*sport.*|coupang.*|monomax.*|lab\s*channel.*)$/i;

function findDynamicChannelsByBrand(broadcasterNames, index) {
  const out = [];
  const seen = new Set();
  for (const raw of broadcasterNames) {
    const label = String(raw || '').trim();
    if (!label || SKIP_DYNAMIC_BROADCASTER_RE.test(label)) continue;
    const bKey = normalizeBrandKey(label);
    if (!bKey || bKey.length < 4) continue;
    if (!bKey.includes(' ') && !/^(?:bbc|itv|tnt|espn|tsn|fox|nbc|cbs|usa|dazn|bein|cazetv|uktv|s4c|tg4)$/i.test(bKey)) continue;
    const wantReg = extractChannelRegion(label);
    const hits = index.byBrand.get(bKey) || [];
    const sorted = wantReg
      ? [...hits].sort((a, b) => {
          const ma = extractChannelRegion(a.name) === wantReg ? 1 : 0;
          const mb = extractChannelRegion(b.name) === wantReg ? 1 : 0;
          if (ma !== mb) return mb - ma;
          return scoreClownTvChannel(b, '') - scoreClownTvChannel(a, '');
        })
      : hits;
    for (let i = 0; i < sorted.length; i++) {
      const ch = sorted[i];
      if (!ch || seen.has(ch.id)) continue;
      const chReg = extractChannelRegion(ch.name);
      if (wantReg && chReg && chReg !== wantReg && !(wantReg === 'uk' && chReg === 'ie') && !(wantReg === 'ie' && chReg === 'uk')) {
        continue;
      }
      const isSportsCh = (Array.isArray(ch.genres) && ch.genres.some((g) => /sport|ppv/i.test(g)))
        || /\b(?:sport|bbc|itv|channel\s*4|tnt|sky|sony\s*(?:ten|max|sab|six)|star\s*sports|espn|fox|cbs|nbc|usa|bein|dazn|premier|supersport|astro|ptv|willow|eurosport|viaplay|tsn|sportsnet|setanta|match|arena|ziggo|eleven|discovery|celtic|digi|prima|nova|sportv|telemundo|universo)\b/i.test(ch.name);
      if (!isSportsCh) continue;
      seen.add(ch.id);
      out.push({ ch, label });
      break; // top 1 best regional match per dynamic broadcaster avoids bloating 50+ channel lists
    }
  }
  return out;
}

function normalizeTeamStr(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(?:fc|cf|sc|ac|afc|club|city|united)\b/g, (m) => m) // keep words first for expansion
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandTeamTerms(side) {
  const norm = normalizeTeamStr(side);
  if (!norm) return [];
  const terms = new Set([norm]);
  if (COUNTRY_CODE_MAP[norm]) terms.add(COUNTRY_CODE_MAP[norm]);
  const spaceNorm = norm.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (spaceNorm !== norm) {
    terms.add(spaceNorm);
    if (COUNTRY_CODE_MAP[spaceNorm]) terms.add(COUNTRY_CODE_MAP[spaceNorm]);
  }
  // Strip trailing/leading club prefixes/suffixes (FC/AFC/FK/SK/SC/CF/City/United/Hotspur/Albion/Wanderers) for looser club matching
  const stripped = spaceNorm
    .replace(/\b(?:fc|cf|sc|ac|afc|fk|sk|bk|ik|nk|sv|vfl|vfb|tsg|rb|city|united|hotspur|albion|wanderers|rovers|athletic)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 5) {
    terms.add(stripped);
    if (COUNTRY_CODE_MAP[stripped]) terms.add(COUNTRY_CODE_MAP[stripped]);
  }
  const shortClub = spaceNorm.replace(/\b(?:fc|cf|sc|ac|afc|fk|sk|bk|ik|nk|sv|vfl|vfb|tsg|rb)\b/g, '').replace(/\s+/g, ' ').trim();
  if (shortClub.length >= 4) {
    terms.add(shortClub);
    if (COUNTRY_CODE_MAP[shortClub]) terms.add(COUNTRY_CODE_MAP[shortClub]);
  }
  return [...terms].filter((t) => t.length >= 3);
}

function findDirectEventChannelsInClownTv(ev, index) {
  const title = String(ev?.title || '').trim();
  const hay = `${title} ${ev?.eventName || ''} ${ev?.sport || ''}`.toLowerCase();
  const nowMs = Date.now();
  const refMs = Number(ev?.startMs) || nowMs;
  const withinSlotWindow = (chName) => {
    const dtM = String(chName).match(/\((\d{4}-\d{2}-\d{2})\s+\d{2}:\d{2}:\d{2}\)/);
    if (!dtM) return true;
    const slotMs = Date.parse(`${dtM[1]}T12:00:00Z`);
    return !Number.isFinite(slotMs) || Math.abs(slotMs - refMs) <= 38 * 3600 * 1000;
  };

  const vsM = title.match(/^(.+?)\s+(?:vs\.?|v\.?)\s+(.+)$/i);
  if (!vsM) {
    // Non-vs events: Formula 1, MotoGP, NFL RedZone, Darts, UFC/Boxing
    const out = [];
    const isF1 = /\b(?:formula\s*1|f1|grand\s*prix)\b/i.test(hay) && !/motogp/i.test(hay);
    const isMotoGp = /motogp/i.test(hay);
    const isRedZone = /\bredzone\b/i.test(hay);
    const isDarts = /\bdarts\b|\bpdc\b/i.test(hay);
    const isUfc = /\bufc\b|\bfight\s*night\b/i.test(hay);
    if (!isF1 && !isMotoGp && !isRedZone && !isDarts && !isUfc) return [];

    const locTokens = normalizeTeamStr(`${title} ${ev?.eventName || ''}`)
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !/^(?:formula|grand|prix|motogp|race|sprint|practice|qualifying|world|championship|player|final|live|sports|other|motorsport|darts|event)$/i.test(w));

    for (const ch of index.eventChannels) {
      if (!withinSlotWindow(ch.name)) continue;
      const n = ch.name;
      let match = false;
      let prio = 0;
      if (isF1 && /\b(?:FORMULA\s*1|APPLE\s*TV\s*F1|F1\s*WORLD\s*CHAMPIONSHIP)\b/i.test(n) && !/motogp/i.test(n)) {
        if (!locTokens.length || locTokens.some((t) => n.toLowerCase().includes(t))) {
          match = true;
          prio += /TOD|APPLE\s*TV\s*F1|UHD/i.test(n) ? 20 : 10;
        }
      } else if (isMotoGp && /\bmotogp\b/i.test(n)) {
        match = true;
        prio += /TOD|DAZN/i.test(n) ? 20 : 10;
      } else if (isRedZone && /\bredzone\b/i.test(n)) {
        match = true;
        prio += /DAZN|NFL\s*GAME\s*PASS/i.test(n) ? 20 : 10;
      } else if (isDarts && /\bpdc\s*(?:event|dart)\b/i.test(n)) {
        match = true;
        prio += /UK\|/i.test(n) ? 20 : 10;
      } else if (isUfc && /\bufc\b/i.test(n)) {
        if (!locTokens.length || locTokens.some((t) => n.toLowerCase().includes(t))) {
          match = true;
          prio += 15;
        }
      }
      if (match) out.push({ ch, prio });
    }
    out.sort((a, b) => b.prio - a.prio);
    return out.slice(0, 10).map((x) => x.ch);
  }

  const termsA = expandTeamTerms(vsM[1]);
  const termsB = expandTeamTerms(vsM[2]);
  if (!termsA.length || !termsB.length) return [];

  const out = [];

  for (const ch of index.eventChannels) {
    const low = normalizeTeamStr(ch.name);
    const hasA = termsA.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(low));
    const hasB = termsB.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(low));
    if (!hasA || !hasB) continue;

    // Check embedded date (YYYY-MM-DD HH:MM:SS) so next week's fixtures don't falsely match today's live match
    if (!withinSlotWindow(ch.name)) continue;

    let prio = 0;
    if (/DAZN|PRIME|DISNEY\+|ESPN\+|TSN\+|SN\+|PEACOCK|PARAMOUNT|TOD|TENNIS\s*CHANNEL\s*PLUS|UEFA|HUB PREMIER/i.test(ch.name)) prio += 20;
    if (/FLO\s*SPORTS/i.test(ch.name)) prio += 8;
    if (/FHD|HD/i.test(ch.name)) prio += 10;
    out.push({ ch, prio });
  }

  out.sort((a, b) => b.prio - a.prio);
  return out.slice(0, 14).map((x) => x.ch);
}

function mapBroadcasterTextToSpecKeys(text, ev = null) {
  const s = String(text || '').trim();
  if (!s) return [];
  const keys = [];
  const add = (k) => { if (k && !keys.includes(k)) keys.push(k); };
  const evHay = `${ev?.sport || ''} ${ev?.eventName || ''} ${ev?.title || ''}`.toLowerCase();

  if (/\bwillow\b/i.test(s)) {
    if (/extra|xtra/i.test(s)) add('willow_extra');
    else add('willow_cricket');
  }
  if (/\bptv\s*sports?\b/i.test(s)) add('ptv_sports');
  if (/\ba\s*sports\b/i.test(s)) add('a_sports');
  if (/\bt\s*sports\b/i.test(s)) add('t_sports');
  if (/\bten\s*sports\b/i.test(s)) add('ten_sports');
  if (/\btamasha\b/i.test(s)) { add('ptv_sports'); add('a_sports'); add('ten_sports'); }
  if (/\bsony\s*(?:liv|sports|ten|max)\b|\bsonylib\b/i.test(s)) {
    if (/ten\s*1\b/i.test(s)) add('sony_ten_1');
    else if (/ten\s*2\b/i.test(s)) add('sony_ten_2');
    else if (/ten\s*3\b/i.test(s)) add('sony_ten_3');
    else if (/ten\s*5\b/i.test(s)) add('sony_ten_5');
    else if (/\bsony\s*max\s*in\b|\bIN\|.*sony\s*max(?!.*\buk\b)|\bsony\s*max\s*(?:fhd|sd)\b(?!.*\buk\b)/i.test(s)) add('sony_max_in');
    else if (/\bsony\s*max\s*nl\b/i.test(s)) add('sony_max_uk');
    else if (/sony\s*max/i.test(s)) add('sony_max_uk');
    else if (/sonyliv/i.test(s)) {
      add('sony_ten_1');
      add('sony_ten_5');
    }
  }
  if (/\bstar\s*sports\b/i.test(s)) {
    if (/select\s*1/i.test(s)) add('star_sports_select_1');
    else if (/select\s*2/i.test(s)) add('star_sports_select_2');
    else if (/hindi/i.test(s)) add('star_sports_1_hindi');
    else if (/3\b/i.test(s)) add('star_sports_3');
    else if (/2\b/i.test(s)) add('star_sports_2');
    else { add('star_sports_1'); add('star_sports_1_hindi'); add('star_sports_2'); }
  }
  if (/\bsports\s*18\b|\bjiocinema\b|\bviacom\b/i.test(s)) {
    add('sports_18_1');
    add('sports_18_2');
  }
  if (/\bsky\s*sports\b|\bsky\s*sport\s*pl\b|\bsky\s*premier\s*league\b/i.test(s) && !/ultra\s*hdr|racing|news|mix|f1\s*uhd|italia|deutsch|austria|\bnz\b|\bde\b|swiss|schweiz/i.test(s)) {
    if (/cricket/i.test(s)) add('sky_sports_cricket');
    if (/premier|\bpl\b/i.test(s)) add('sky_sports_premier');
    if (/football/i.test(s)) add('sky_sports_football');
    if (/main/i.test(s)) add('sky_sports_main');
    if (/\bf1\b|formula/i.test(s)) add('sky_sports_f1');
    if (/tennis/i.test(s)) add('sky_sports_tennis');
    if (/arena/i.test(s)) add('sky_sports_arena');
    if (/nfl/i.test(s)) add('sky_sports_nfl');
  }
  if (/\btnt\s*sports?\b|\bbt\s*sport\b/i.test(s)) {
    if (/1\b/i.test(s)) add('tnt_sport_1');
    else if (/2\b/i.test(s)) add('tnt_sport_2');
    else if (/3\b/i.test(s)) add('tnt_sport_3');
    else if (/4\b/i.test(s)) add('tnt_sport_4');
    else if (!/\b[5-9]\b|\b10\b/i.test(s)) { add('tnt_sport_1'); add('tnt_sport_2'); }
  }
  if (/\busa\s*net/i.test(s)) add('usa_network');
  if (/\buniverso\b/i.test(s)) add('universo');
  if (/\bnbc\b/i.test(s) && !/universo/i.test(s)) add('nbc');
  // NOTE: Do NOT map "Fubo" -> FUBO SPORTS XTRA HD (a 24/7 FAST highlight channel, not live EPL/NBC)
  if (/\bcbs\b|\bparamount/i.test(s)) add('cbs_sports');
  if (/\bfox\s*sports\b/i.test(s)) { add('fox_sports_1'); add('fox_sports_2'); }
  else if (/\bfox\b/i.test(s) && !/cricket/i.test(s)) add('fox_us');
  if (/\bfox\s*cricket\b/i.test(s)) add('fox_cricket');
  if (/\bastro\s*cricket\b/i.test(s)) add('astro_cricket');
  if (/\bgeo\s*super\b/i.test(s)) add('geo_super');
  if (/\bespn\s*([12])\s*(?:nederland|nl)\b/i.test(s) || (/\beredivisie|keuken\s*kampioen\b/i.test(evHay) && /\bespn\s*([12])\b/i.test(s))) {
    const num = (s.match(/\bespn\s*([12])\b/i) || [])[1];
    if (num === '1') add('espn_nl_1');
    if (num === '2') add('espn_nl_2');
  } else if (/\bespn\s*2\b/i.test(s)) add('espn_2');
  else if (/\bespn\s*deportes\b/i.test(s)) add('espn_deportes');
  else if (/\bespn\b/i.test(s) && !/\bespn\+/i.test(s)) add('espn');
  if (/\btnt\b/i.test(s) && !/tnt\s*sports?/i.test(s)) add('tnt_us');
  if (/\bnba\s*tv\b/i.test(s)) add('nba_tv');
  if (/\bnfl\s*net/i.test(s)) add('nfl_network');
  if (/\bbein\b/i.test(s) && !/connect|australia|turkiye|türkiye|afrique|france|hong\s*kong|astro/i.test(s)) {
    if (/english/i.test(s)) add('bein_english');
    else if (/\bmena\b/i.test(s)) {
      if (/\b1\b/i.test(s)) add('bein_sports_1');
      else if (/\b2\b/i.test(s)) add('bein_sports_2');
      else if (/\b3\b/i.test(s)) add('bein_sports_3');
    } else if (!/\b[3-9]\b|max/i.test(s)) {
      if (/\b1\b/i.test(s)) add('bein_sports_1');
      else if (/\b2\b/i.test(s)) add('bein_sports_2');
      else add('bein_us');
    }
  }
  if (/\bsupersport\b/i.test(s)) {
    if (/cricket/i.test(s)) add('supersport_cricket');
    else if (/premier/i.test(s)) add('supersport_premier');
    else if (/laliga/i.test(s)) add('supersport_laliga');
    else if (/moto/i.test(s)) add('supersport_motorsport');
    else if (/action/i.test(s)) add('supersport_action');
    else if (/rugby/i.test(s)) add('supersport_rugby');
    else if (/grandstand/i.test(s)) add('supersport_grandstand');
    else if (/football/i.test(s)) add('supersport_football');
  }
  if (/\bcaz[eé]\s*tv\b/i.test(s)) add('caze_tv');
  if (/\bd\s*sports\b|\bdirectv\s*sports\b/i.test(s)) add('dsports_1');
  if (/\bsport\s*1\s*cz\b/i.test(s)) add('cz_sport_1');
  if (/\bzee\s*(?:zest|tv|cinema)\b/i.test(s)) add('zee_tv');
  if (/\bitv\s*4\b/i.test(s)) add('itv_4');
  if (/\bdazn\b/i.test(s)) {
    if (/laliga|liga/i.test(s) || /la\s*liga|laliga/i.test(evHay)) { add('dazn_laliga'); add('dazn_es_1'); }
    else if (/bundesliga/i.test(evHay)) { add('dazn_de_1'); add('dazn_de_2'); }
    else if (/ligue\s*1/i.test(evHay)) { add('dazn_fr_1'); }
    else if (/serie\s*a/i.test(evHay)) { add('dazn_it'); }
  }
  if (/\beurosport\b/i.test(s)) add('eurosport_1');
  if (/\bpremier\s*sports?\b/i.test(s) && !/mongolia|ireland|asia/i.test(s)) {
    if (/2\b/i.test(s)) add('premier_sports_2');
    else if (!/\b[3-9]\b/i.test(s)) add('premier_sports_1');
  }
  if (/\btennis\s*channel\b/i.test(s)) add('tennis_channel');
  if (/\bfanduel\s*sports|\bbally\s*sports/i.test(s)) add('fanduel_sports');
  if (/\bnba\s*league\s*pass|\bleague\s*pass/i.test(s)) add('nba_league_pass');
  if (/\btsn\b/i.test(s)) {
    if (/2\b/i.test(s)) add('tsn_2');
    else add('tsn_1');
  }
  if (/\bsportsnet\b/i.test(s)) add('sportsnet');
  if (/\babc\b/i.test(s)) add('abc_us');
  if (/\btbs\b/i.test(s)) add('tbs_us');
  if (/\btrutv\b/i.test(s)) add('trutv_us');
  if (/\bfancode\b/i.test(s)) { /* India digital-only aggregator — let tournament/other broadcasters handle linear TV */ }

  return keys;
}

function inferCompetitionBroadcasters(ev) {
  const hay = `${ev?.sport || ''} ${ev?.eventName || ''} ${ev?.title || ''}`.toLowerCase();
  const keys = [];
  const add = (...ks) => ks.forEach((k) => { if (k && !keys.includes(k)) keys.push(k); });

  if (/cricket/i.test(ev?.sport || '') || /cricket|asia cup|rising stars|ilt20|international league t20|ipl|psl|bpl|bbl|wbbl|sa20|cpl|ashes|\bodi\b|\bt20\b|test match|world test championship/i.test(hay)) {
    if (/asia cup|rising stars|emerging/i.test(hay)) {
      add('willow_cricket', 'sony_ten_1', 'sony_ten_5', 'sony_max', 'ptv_sports', 'a_sports', 'ten_sports');
      return keys;
    }
    if (/ilt20|international league t20|knight riders|warriorz|vipers|capitals|giants|emirates/i.test(hay)) {
      add('willow_cricket', 'a_sports', 'ptv_sports', 'ten_sports', 'zee_tv', 'al_sharjah');
      return keys;
    }
    if (/new zealand|\bnz\b/i.test(hay) && /india|\bind\b/i.test(hay)) {
      add('sky_sport_nz_1', 'sony_ten_1', 'sony_ten_5', 'willow_cricket', 'tnt_sport_1', 'tnt_sport_2', 'ptv_sports', 'a_sports');
      return keys;
    }
    if (/pakistan|\bpak\b|\bpsl\b/i.test(hay)) add('ptv_sports', 'a_sports', 'ten_sports', 'geo_super', 'willow_cricket');
    if (/bangladesh|\bban\b|\bbpl\b/i.test(hay)) add('t_sports', 'gtv', 'willow_cricket');
    if (/india|\bind\b|\bipl\b|\bwpl\b/i.test(hay)) add('star_sports_1', 'star_sports_1_hindi', 'star_sports_2', 'sports_18_1', 'willow_cricket', 'sky_sports_cricket');
    if (/australia|\baus\b|\bbbl\b|\bwbbl\b|\bashes\b/i.test(hay)) add('fox_cricket', 'willow_cricket', 'sky_sports_cricket');
    if (/england|\beng\b|hundred/i.test(hay)) add('sky_sports_cricket', 'sky_sports_main', 'sony_ten_1', 'willow_cricket');
    if (/south africa|\bsa20\b/i.test(hay)) add('supersport_cricket', 'willow_cricket');
    if (!keys.length) add('willow_cricket', 'sky_sports_cricket', 'ptv_sports', 'a_sports', 'ten_sports', 'sony_ten_1');
    return keys;
  }

  if (/formula 1|\bf1\b|grand prix/i.test(hay) && !/motogp/i.test(hay)) {
    add('f1_ppv', 'sky_sports_f1', 'espn', 'espn_2', 'supersport_motorsport');
  } else if (/motogp/i.test(hay)) {
    add('tnt_sport_2', 'tnt_sport_1', 'fox_sports_1', 'supersport_motorsport', 'eurosport_1');
  } else if (/rugby|nations championship|six nations|super rugby/i.test(hay) || /rugby/i.test(ev?.sport || '')) {
    add('sky_sports_main', 'sky_sports_arena', 'tnt_sport_1', 'premier_sports_1', 'supersport_rugby', 'sky_sport_nz_1');
  } else if (/\b(?:ufc|boxing|mma|fight night|wwe)\b/i.test(hay)) {
    add('tnt_sport_1', 'tnt_box_office', 'espn', 'sony_ten_2', 'sky_sports_arena', 'usa_network');
  } else if (/\bnba\b/i.test(hay)) {
    add('espn', 'espn_2', 'tnt_us', 'nba_tv', 'sky_sports_arena');
  } else if (/\bnfl\b/i.test(hay)) {
    add('nfl_redzone', 'cbs', 'fox_us', 'nbc', 'espn', 'nfl_network', 'sky_sports_nfl');
  } else if (/\b(?:tennis|atp|wta|wimbledon|us open|roland garros|australian open|davis cup)\b/i.test(hay)) {
    add('sky_sports_tennis', 'tennis_channel', 'sony_ten_2', 'eurosport_1', 'bein_english');
  } else if (/\bdarts\b|\bpdc\b/i.test(hay)) {
    add('itv_4', 'pdc_dart', 'sky_sports_arena');
  } else if (/\bsnooker\b/i.test(hay)) {
    add('bbc_one', 'tnt_sport_1', 'tnt_sport_2', 'eurosport_1');
  } else if (/russian|rostov|krasnodar|zenit|spartak|cska|lokomotiv|dinamo moscow/i.test(hay)) {
    add('match_premier', 'setanta_1', 'arena_sport_1');
  } else if (/indian super league|\bisl\b|mohun bagan|east bengal|kerala blasters|fc goa|mumbai city|bengaluru/i.test(hay)) {
    add('sony_ten_1', 'sony_ten_5', 'sports_18_1', 'sports_18_2');
  } else if (/scottish|hearts|heart of midlothian|celtic|rangers|hibernian|aberdeen/i.test(hay)) {
    add('sky_sports_football', 'sky_sports_main', 'cbs_sports', 'premier_sports_1');
  } else if (/premier league|epl/i.test(hay) && !/russian|scottish|ukrainian|indian|egyptian|israel|thai|south africa/i.test(hay)) {
    add('sky_sports_premier', 'sky_sports_main', 'astro_premier_1', 'now_hk_premier_1', 'supersport_premier', 'hub_premier', 'cz_canal_sport_1');
  } else if (/efl\s*championship|carabao|fa cup|\bchampionship\b/i.test(hay) && !/player championship|uk championship/i.test(hay)) {
    add('sky_sports_football', 'sky_sports_main', 'cbs_sports', 'bein_english', 'supersport_football');
  } else if (/champions league|europa league|conference league|uefa/i.test(hay)) {
    add('tnt_sport_1', 'tnt_sport_2', 'cbs_sports', 'sony_ten_1', 'sony_ten_5', 'bein_sports_1', 'movistar_ucl');
  } else if (/la liga|laliga/i.test(hay)) {
    add('dazn_laliga', 'movistar_laliga', 'dazn_es_1', 'espn_deportes', 'premier_sports_1', 'supersport_laliga');
  } else if (/serie\s*b|sudtirol|mantova|modena|padova/i.test(hay)) {
    add('dazn_it');
  } else if (/serie\s*a/i.test(hay)) {
    add('tnt_sport_1', 'dazn_it', 'cbs_sports', 'bein_english', 'cz_sport_1');
  } else if (/bundesliga/i.test(hay) && !/austria/i.test(hay)) {
    add('sky_sport_bundesliga_1', 'sky_sport_bundesliga_2', 'dazn_de_1', 'dazn_de_2', 'bundesliga_shahid_1', 'sony_ten_2');
  } else if (/austria|\bried\b|hartberg|sturm graz|rapid wien|salzburg|lask|\bwsg\s*tirol\b/i.test(hay)) {
    add('sky_sport_austria_1', 'arena_sport_1');
  } else if (/eredivisie|feyenoord|ajax|psv|fortuna|heerenveen|utrecht|az alkmaar/i.test(hay)) {
    add('espn_nl_1', 'espn_nl_2', 'premier_sports_1');
  } else if (/super lig|süper lig|galatasaray|fenerbah|besiktas|eyupspor|eyüpspor|basaksehir|başakşehir|trabzonspor/i.test(hay)) {
    add('bein_tr_1', 'bein_tr_2', 'bein_english');
  } else if (/superliga|randers|horsens|lyngby|viborg|midtjylland|brondby|copenhagen/i.test(hay)) {
    add('dk_tv2_sport', 'dk_tv3_sport');
  } else if (/ligue 1/i.test(hay)) {
    add('dazn_fr_1', 'bein_sports_1', 'bein_sports_2');
  } else if (/vasteras|hammarby|allsvenskan|malmo|djurgarden|aik|elfsborg/i.test(hay)) {
    add('dk_tv3_sport', 'eurosport_1', 'espn');
  } else if (/football|soccer/i.test(ev?.sport || '')) {
    // Unknown/minor football competition: keep fallback ultra-narrow rather than dumping EPL channels
    add('espn', 'bein_sports_1', 'arena_sport_1');
  } else {
    add('espn', 'sky_sports_main', 'eurosport_1');
  }

  return keys;
}

function findMatchingClownTv247Channels(ev, index) {
  const q = normalizeTeamStr(ev?.title || '').replace(/\b(?:hd|fhd|uhd|4k|sd|live|24\/7|tv)\b/g, '').trim();
  if (!q) return [];
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  if (!words.length) return [];

  const scored = [];
  for (const ch of index.sportsChannels) {
    const clean = normalizeTeamStr(cleanChannelTitle(ch.name));
    if (!clean) continue;
    let hits = 0;
    for (const w of words) {
      if (clean.includes(w)) hits++;
    }
    if (hits === words.length || (words.length >= 2 && hits >= words.length - 1 && clean.includes(words[0]))) {
      scored.push({ ch, score: hits * 100 + scoreClownTvChannel(ch) - Math.abs(clean.length - q.length) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((x) => x.ch);
}

function resolveClownTvStreams(ev, matchedEvents, rawBatches, clownTvChannels, origin = '', opts = {}) {
  if (!Array.isArray(clownTvChannels) || !clownTvChannels.length) return [];
  const index = buildClownTvSportsIndex(clownTvChannels);
  const streamBase = String(opts.streamBase || 'https://sxcce.dpdns.org/live').replace(/\/+$/, '');

  const pickedChannels = [];
  const seenIds = new Set();
  const addChannel = (ch, reason) => {
    if (!ch || !ch.id || seenIds.has(ch.id)) return false;
    seenIds.add(ch.id);
    pickedChannels.push({ ch, reason });
    return true;
  };

  if (ev && ev.isChannel) {
    for (const ch of findMatchingClownTv247Channels(ev, index)) {
      addChannel(ch, 'ClownTV 24/7');
    }
  } else {
    // Signal D: Direct event-tagged ClownTV channels (DAZN / PRIME / DISNEY+ / ESPN+ / TSN+ / FLO / PEACOCK PPV / PARAMOUNT PPV / TOD)
    const eventSlots = findDirectEventChannelsInClownTv(ev, index);

    // Signal A: Official ESPN broadcasts (ev.broadcasts)
    const confirmedSpecKeys = [];
    const pushConfirmed = (k) => { if (k && !confirmedSpecKeys.includes(k)) confirmedSpecKeys.push(k); };
    const signalTexts = [];
    const dynamicBroadcasterNames = [];
    const pushDynName = (name) => {
      const t = String(name || '').trim();
      if (t && !dynamicBroadcasterNames.includes(t)) dynamicBroadcasterNames.push(t);
    };
    const verifiedGuideLabels = [];
    if (Array.isArray(ev?.broadcasts)) {
      for (const b of ev.broadcasts) {
        const s = String(b || '').trim();
        if (!s) continue;
        verifiedGuideLabels.push(s);
        signalTexts.push(s);
        pushDynName(s);
        mapBroadcasterTextToSpecKeys(s, ev).forEach(pushConfirmed);
      }
    }

    // Signal A2 (Live XMLTV EPG across 20 global feeds + Multi-Sport TV Guides: wheresthematch.com + liveonsat.com):
    // Checks what is ACTUALLY scheduled on each TV/sports channel at the match's time window (no blind guesses).
    let hasResolvedGuide = false;
    const epgRejectedSpecs = new Set();
    try {
      const sportsSchedule = require('./sports_schedule');
      const epgRes = sportsSchedule.lookupLiveEpgBroadcasters ? sportsSchedule.lookupLiveEpgBroadcasters(ev) : { matched: [], rejected: [] };
      const epgLabels = (epgRes.matched || []).map((x) => x.label).filter(Boolean);
      const tvGuideChs = sportsSchedule.lookupTvGuideBroadcasters ? sportsSchedule.lookupTvGuideBroadcasters(ev) : [];
      const allGuideChs = [...epgLabels];
      for (const b of tvGuideChs) {
        if (b && !allGuideChs.includes(b)) allGuideChs.push(b);
      }

      for (const rej of (epgRes.rejected || [])) {
        for (const k of mapBroadcasterTextToSpecKeys(rej.label, ev)) {
          epgRejectedSpecs.add(k);
        }
      }

      const guideDyn = allGuideChs.length ? findDynamicChannelsByBrand(allGuideChs, index) : [];
      const guideSpecs = [];
      for (const b of allGuideChs) {
        verifiedGuideLabels.push(b);
        signalTexts.push(b);
        pushDynName(b);
        for (const k of mapBroadcasterTextToSpecKeys(b, ev)) {
          guideSpecs.push(k);
          epgRejectedSpecs.delete(k);
          pushConfirmed(k);
        }
      }
      hasResolvedGuide = guideDyn.length > 0 || guideSpecs.length > 0;
    } catch (_) {}

    // Signal B: Real upstream sports website channel/server names (URLs ignored — names ONLY).
    // When Live EPG / Global TV Guide already resolved real ClownTV channels, only accept
    // specific unambiguous Signal B broadcasters (Willow, CazéTV, DSports, PTV/A/T/Ten Sports)
    // and ALWAYS skip any channel whose live EPG shows a movie/unrelated show right now.
    const TRUSTED_PROVIDER_RE = /^(?:willow)$/i;
    const SPECIFIC_SIGNAL_B_RE = /\b(?:willow|sony\s*ten|caz[eé]\s*tv|d\s*sports|directv|ptv\s*sports|a\s*sports|t\s*sports|ten\s*sports|espn\s*deportes|universo|usa\s*net|premier\s*sports|sport\s*1\s*cz)\b/i;
    const hasConfirmedTnt = confirmedSpecKeys.some((k) => k.startsWith('tnt_sport_'));
    const hasConfirmedSky = confirmedSpecKeys.some((k) => k.startsWith('sky_sports_'));
    if (Array.isArray(rawBatches)) {
      for (const batch of rawBatches) {
        const provName = String(batch?.mev?.providerName || '').trim();
        if (TRUSTED_PROVIDER_RE.test(provName)) {
          signalTexts.push(provName);
          mapBroadcasterTextToSpecKeys(provName, ev).forEach(pushConfirmed);
        }
        const list = Array.isArray(batch?.list) ? batch.list : [];
        for (let i = 0; i < Math.min(list.length, 30); i++) {
          const entry = list[i];
          if (!entry) continue;
          const lbl = `${entry.name || ''} ${entry.title || ''}`.trim();
          if (hasResolvedGuide && !SPECIFIC_SIGNAL_B_RE.test(lbl)) continue;
          if (/\bsony\s*max\b/i.test(lbl)) continue; // Sony Max is a movie channel unless confirmed by Live EPG / TV Guide
          signalTexts.push(lbl);
          if (entry.name) pushDynName(entry.name);
          for (const k of mapBroadcasterTextToSpecKeys(lbl, ev)) {
            if (epgRejectedSpecs.has(k)) continue;
            if (hasConfirmedTnt && k.startsWith('tnt_sport_')) continue;
            if (hasConfirmedSky && k.startsWith('sky_sports_')) continue;
            pushConfirmed(k);
          }
        }
      }
    }
    const signalAllText = signalTexts.join(' ');
    const isPeacockOnly = /\bpeacock\b/i.test(signalAllText) && !/\busa\s*net|nbc|universo|tnt\s*sports?\b/i.test(signalAllText) && !hasResolvedGuide;

    // Filter out cross-sport false positives and EPG-disproven channels
    const evSportLow = String(ev?.sport || '').toLowerCase();
    const isCricketEv = evSportLow === 'cricket' || /cricket|asia cup|ilt20|international league t20|ipl|psl|bpl|bbl|ashes/i.test(`${ev?.eventName || ''} ${ev?.title || ''}`);
    const isFootballEv = evSportLow === 'football' || evSportLow === 'soccer';
    const isMotorsportEv = evSportLow === 'motorsport' || /formula 1|\bf1\b|motogp/i.test(`${ev?.eventName || ''} ${ev?.title || ''}`);
    const CRICKET_ONLY_KEYS = new Set(['willow_cricket', 'willow_extra', 'sky_sports_cricket', 'astro_cricket', 'fox_cricket', 'supersport_cricket']);
    const FOOTBALL_ONLY_KEYS = new Set([
      'sky_sports_premier', 'sky_sports_football', 'dazn_laliga', 'movistar_laliga', 'movistar_ucl',
      'supersport_premier', 'supersport_football', 'supersport_laliga',
      'sky_sport_bundesliga_1', 'sky_sport_bundesliga_2', 'dazn_de_1', 'dazn_de_2', 'bundesliga_shahid_1',
      'bein_tr_1', 'bein_tr_2', 'espn_nl_1', 'espn_nl_2', 'sky_sport_austria_1',
      'dk_tv2_sport', 'dk_tv3_sport', 'match_premier', 'now_hk_premier_1', 'hub_premier', 'fox_soccer_plus',
      'cz_canal_sport_1', 'dazn_it', 'astro_premier_1', 'astro_football',
    ]);
    const MOTORSPORT_ONLY_KEYS = new Set(['sky_sports_f1', 'supersport_motorsport', 'f1_ppv']);
    const filterSpecs = (keys) => keys.filter((k) => {
      if (epgRejectedSpecs.has(k)) return false;
      if (!isCricketEv && CRICKET_ONLY_KEYS.has(k)) return false;
      if (!isFootballEv && FOOTBALL_ONLY_KEYS.has(k)) return false;
      if (!isMotorsportEv && MOTORSPORT_ONLY_KEYS.has(k)) return false;
      if (isMotorsportEv && (k === 't_sports' || k === 'ptv_sports' || k === 'a_sports' || k === 'ten_sports' || k === 'geo_super')) return false;
      return true;
    });

    // NO blind Signal C competition guessing: only use verified channels from Live EPG, TV Guides, Official Broadcasts, Specific Upstream Providers, and Direct [Event Feed] channels.
    const activeSpecs = filterSpecs(confirmedSpecKeys);
    const isFallbackOnly = activeSpecs.length === 0;
    const isDartsEv = /darts|pdc|players championship/i.test(`${ev?.sport || ''} ${ev?.eventName || ''} ${ev?.title || ''}`);
    const eventSlotsFirst = isMotorsportEv || isDartsEv || isPeacockOnly || isFallbackOnly;
    if (eventSlotsFirst) {
      for (const ch of eventSlots) {
        if (pickedChannels.length >= 14) break;
        addChannel(ch, 'Event Feed');
      }
    }

    const maxTotal = isFallbackOnly ? Math.min(pickedChannels.length + 6, 20) : 45;
    const perSpecCap = isFallbackOnly ? 1 : 2;

    // Prioritize confirmed 24/7 linear TV broadcasters FIRST (Willow, TNT Sport 4, Sky Sports, Sony Ten, PTV, Arena Sport, DAZN 1 Bar, etc.)
    // because PPV [Event Feed] slots on ClownTV often return 502 until kickoff or expire, whereas 24/7 linear channels are always live.
    for (let si = 0; si < activeSpecs.length && pickedChannels.length < maxTotal; si++) {
      const key = activeSpecs[si];
      const spec = SPEC_BY_KEY.get(key);
      const candidates = index.bySpec.get(key) || [];
      const limitForSpec = si < 6 ? perSpecCap : 1;
      let addedForSpec = 0;
      for (const ch of candidates) {
        if (pickedChannels.length >= maxTotal) break;
        if (addedForSpec > 0 && /\[BK\]|\bBACKUP\b|\bHEVC\b|\bSD\b/i.test(ch.name) && candidates.length > 2) continue;
        if (addChannel(ch, spec ? spec.label : 'ClownTV')) {
          addedForSpec++;
          if (addedForSpec >= limitForSpec) break;
        }
      }
    }

    for (const hit of findDynamicChannelsByBrand(dynamicBroadcasterNames, index)) {
      if (pickedChannels.length >= maxTotal) break;
      const hitSpecs = mapBroadcasterTextToSpecKeys(hit.ch?.name || '', ev);
      if (hitSpecs.some((k) => epgRejectedSpecs.has(k))) continue;
      if (hitSpecs.includes('sony_max_in') && !confirmedSpecKeys.includes('sony_max_in')) continue;
      addChannel(hit.ch, hit.label);
    }

    if (!eventSlotsFirst) {
      for (const ch of eventSlots) {
        if (pickedChannels.length >= maxTotal + 10) break;
        addChannel(ch, 'Event Feed');
      }
    }
  }

  const eventTitle = String(ev?.title || 'Live Sports').trim();
  const sportLabel = String(ev?.sport || 'Sports').trim();
  const statusLabel = String(ev?.statusLabel || 'Live Now').trim();
  const detailText = String(ev?.timeDisplay || '').trim();
  const epParts = [sportLabel, statusLabel, detailText].filter(Boolean);
  const epLine = epParts.length ? ` \u23e3 ${epParts.join(' \u00b7 ')} ` : '';

  const streams = [];
  for (const { ch, reason } of pickedChannels) {
    const numId = String(ch.id || '').replace(/^ltv:/i, '').trim();
    if (!numId) continue;

    const cleanCh = cleanChannelTitle(ch.name);
    const qualM = String(ch.name || '').match(/\b(2160|1080|720|576|480|360)p?\b|\b(UHD|4K|FHD|50\s*FPS|HD|SD)\b/i);
    let q = 'HD';
    if (qualM) {
      const tok = (qualM[1] || qualM[2] || '').toUpperCase().replace(/\s+/g, ' ');
      if (tok === '2160' || tok === 'UHD' || tok === '4K') q = '4K';
      else if (tok === '1080' || tok === 'FHD' || tok === '50 FPS') q = '1080';
      else if (tok === '720' || tok === 'HD') q = '720';
      else if (tok === '576' || tok === '480' || tok === 'SD') q = '480';
      else q = tok;
    }

    const langRaw = String(ch.lang || '').trim();
    const langLabel = langRaw ? (langRaw.charAt(0).toUpperCase() + langRaw.slice(1)) : 'Original';
    const directUrl = (ch.url && /^https?:\/\//i.test(ch.url)) ? ch.url : `${streamBase}/${numId}.m3u8`;
    const baseInfo = `${cleanCh}${reason && !cleanCh.toLowerCase().includes(reason.toLowerCase()) ? ` (${reason})` : ''}`;

    const directTitle = `\u29c9 ${eventTitle} |\n${epLine}\n \u2318 ClownTV \u2317 ${langLabel} \u2022 ${baseInfo} \u2022 Direct`;
    streams.push({
      name: `\u25a5 ${q} \u25a5`,
      title: directTitle,
      description: directTitle,
      url: directUrl,
      bingeGroup: `spt|clowntv|${numId}`,
      behaviorHints: {
        notWebReady: /^http:\/\//i.test(directUrl),
        filename: `clowntv-${numId}.m3u8`,
      },
    });

    if (origin) {
      const bufUrl = `${origin.replace(/\/+$/, '')}/ltv-token/${encodeURIComponent(numId)}.m3u8`;
      const bufTitle = `\u29c9 ${eventTitle} |\n${epLine}\n \u2318 ClownTV \u2317 ${langLabel} \u2022 ${baseInfo} \u2022 Buffered`;
      streams.push({
        name: `\u25a5 ${q} \u25a5`,
        title: bufTitle,
        description: bufTitle,
        url: bufUrl,
        bingeGroup: `spt|clowntv|${numId}`,
        behaviorHints: {
          notWebReady: /^http:\/\//i.test(bufUrl),
          filename: `clowntv-${numId}.m3u8`,
        },
      });
    }
  }

  return streams;
}

module.exports = {
  BROADCASTER_SPECS,
  normalizeBrandKey,
  buildClownTvSportsIndex,
  findDynamicChannelsByBrand,
  findDirectEventChannelsInClownTv,
  mapBroadcasterTextToSpecKeys,
  inferCompetitionBroadcasters,
  resolveClownTvStreams,
};
