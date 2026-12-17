'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  server,
  parsePlaylist,
  parseJtvPlaylist,
  extractJtvItems,
  collectSxcceIndianJtvM3u,
  mapJtvGenre,
  inferJtvLang,
  classifyGenres,
  searchChannels,
  resolveChannelById,
  manifestJson,
  buildStreamCard,
  buildStreamCards,
  buildStreamCardsAsync,
  orderPoolByCategorySerial,
  proxyPool,
  segmentBuffer,
  dashHls,
  sportsSources,
  cleanDisplayTitle,
  detectCardQuality,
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
} = require('./server');

const SAMPLE_M3U = `#EXTM3U
#EXTINF:-1,✦●✦ FIFA WC-REPLAYS ✦●✦
https://sxcce.dpdns.org/live/1426080.m3u8
#EXTINF:-1,BD|  SOMOY NEWS TV HD
https://sxcce.dpdns.org/live/171469.m3u8
#EXTINF:-1,OL-SRB| RTV 1 HD
https://sxcce.dpdns.org/live/88901.m3u8
#EXTINF:-1,IN| STAR SPORTS 1 HINDI FHD
https://sxcce.dpdns.org/live/10101.m3u8
#EXTINF:-1,BEIN| BEIN BBC EARTH FHD
https://sxcce.dpdns.org/live/20202.m3u8
#EXTINF:-1,US| ESPN 4K
https://sxcce.dpdns.org/live/30303.m3u8
#EXTINF:-1,US| ADULT SWIM HD
https://sxcce.dpdns.org/live/40404.m3u8
#EXTINF:-1,XXX| ADULT CHANNEL
https://sxcce.dpdns.org/live/99999.m3u8
`;

const SAMPLE_JTV = `#EXTM3U
#EXTINF:-1 tvg-id="301036" tvg-logo="https://img.media.jio.com/aaj.jpg" tvg-language="Hindi" group-title="News",Aaj Tak
https://sxcce.dpdns.org/jtv/301036.m3u8
#EXTINF:-1 tvg-id="302086" tvg-logo="https://img.media.jio.com/star.jpg" tvg-language="Hindi" group-title="Entertainment",STAR Utsav
https://sxcce.dpdns.org/jtv/sun/302086.mpd
#EXTINF:-1 tvg-id="302086" tvg-logo="https://img.media.jio.com/star.jpg" tvg-language="Hindi" group-title="Entertainment",STAR Utsav
https://sxcce.dpdns.org/jtv/302086.m3u8
`;

test('parsePlaylist strips banners, keeps Adult (18+) under Adult (18+) without matching Adult Swim, and populates ClownTV country genres', () => {
  const { channels, byGenre } = parsePlaylist(SAMPLE_M3U);
  assert.equal(channels.length, 7);
  assert.equal(channels.some((c) => c.name.includes('✦●✦')), false);

  const adult = byGenre.get('Adult (18+)');
  assert.equal(adult.length, 1);
  assert.equal(adult[0].id, 'ltv:99999');

  const us = byGenre.get('United States');
  assert.equal(us.some((c) => c.name.includes('ADULT SWIM')), true);

  const exyu = byGenre.get('Ex-Yugoslavia');
  assert.equal(exyu.length, 1);
  assert.equal(exyu[0].id, 'ltv:88901');

  const bd = byGenre.get('Bangladesh');
  assert.equal(bd.length, 1);
  assert.equal(bd[0].id, 'ltv:171469');
  assert.equal(bd[0].name, 'BD| SOMOY NEWS TV HD');

  const news = byGenre.get('News');
  assert.equal(news.some((c) => c.name.includes('BBC EARTH')), false);
  assert.equal(news.some((c) => c.name.includes('SOMOY NEWS')), true);

  assert.equal(classifyGenres('UK| BBC NEWS HD').includes('News'), true);
});

test('buildStreamCard uses ClownTV / JioTV+ names and supports optional Indian proxy relay', () => {
  const { byId } = parsePlaylist(SAMPLE_M3U);

  const somoy = buildStreamCard(byId.get('ltv:171469'));
  assert.equal(somoy.name, '▥ Auto ▥');
  assert.equal(somoy.title, '⧉ SOMOY NEWS TV HD |\n ⌘ ClownTV ⌗ Bengali · Bangladesh');
  assert.equal(somoy.description, somoy.title);
  assert.equal(somoy.bingeGroup, 'ltv|bangladesh');
  assert.equal(somoy.behaviorHints.notWebReady, false);
  assert.equal(somoy.headers, undefined);
  assert.equal(somoy.behaviorHints.proxyHeaders, undefined);

  const star = buildStreamCard(byId.get('ltv:10101'));
  assert.equal(star.name, '▥ 1080 ▥');
  assert.equal(star.title, '⧉ STAR SPORTS 1 HINDI |\n ⌘ ClownTV ⌗ Hindi · India');
  assert.equal(star.description, star.title);

  const espn = buildStreamCard(byId.get('ltv:30303'));
  assert.equal(espn.name, '▥ 2160 ▥');
  assert.equal(cleanDisplayTitle('BD|  SOMOY NEWS TV HD'), 'SOMOY NEWS TV HD');
  assert.equal(detectCardQuality('US| ESPN 720p'), '720');

  const jtv = parseJtvPlaylist(SAMPLE_JTV);
  assert.equal(jtv.channels.length, 2);
  const aajDirect = buildStreamCard(jtv.byId.get('jtv:301036'));
  assert.equal(aajDirect.title, '⧉ Aaj Tak |\n ⌘ JioTV+ ⌗ Hindi · News');
  assert.equal(aajDirect.url, 'https://sxcce.dpdns.org/jtv/301036.m3u8');

  const aajRelay = buildStreamCard(jtv.byId.get('jtv:301036'), {
    origin: 'https://293c2a7d7dd6-livetv.baby-beamup.club',
    jtvpx: 'http://103.143.8.126:8089',
  });
  assert.equal(aajRelay.title, '⧉ Aaj Tak |\n ⌘ JioTV+ ⌗ Hindi · News • IN Relay');
  assert(aajRelay.url.startsWith('https://293c2a7d7dd6-livetv.baby-beamup.club/jtv-relay/301036.m3u8?jtvpx='));

  assert.equal(sanitizeInProxy('http://1.2.3.4:8080'), 'http://1.2.3.4:8080');
  assert.equal(sanitizeInProxy('socks5://1.2.3.4:1080'), 'socks5://1.2.3.4:1080');
  assert.equal(sanitizeInProxy('bad proxy'), '');
  const rw = rewriteHlsForRelay('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nseg1.ts', 'https://cdn.example/live/master.m3u8', 'https://relay.example', 'http://1.2.3.4:8080');
  assert(rw.includes('https://relay.example/jtv-relay/seg?u=https%3A%2F%2Fcdn.example%2Flive%2Fkey.bin&jtvpx='));
  assert(rw.includes('https://relay.example/jtv-relay/seg?u=https%3A%2F%2Fcdn.example%2Flive%2Fseg1.ts&jtvpx='));
});

test('searchChannels ranks exact/token matches and manifestJson exposes ClownTV + JioTV+ & all 37 categories', () => {
  const { channels } = parsePlaylist(SAMPLE_M3U);
  const hits = searchChannels(channels, 'somoy news');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'ltv:171469');

  const m = manifestJson('https://293c2a7d7dd6-livetv.baby-beamup.club');
  assert.equal(m.version, '1.5.1');
  assert.equal(m.name, 'ClownTV');
  assert.equal(m.logo, 'https://293c2a7d7dd6-livetv.baby-beamup.club/logo.png');
  assert.deepEqual(m.types, ['tv']);
  assert.equal(m.idPrefixes.includes('spt'), true);
  assert.equal(m.catalogs[0].name, 'ClownTV');
  assert.equal(m.catalogs[0].extra[0].options.length, 37);
  assert.equal(m.catalogs[0].extra[0].options.includes('Adult (18+)'), true);
  assert.equal(m.catalogs[1].id, 'jiotv-plus');
  assert.deepEqual(m.catalogs[1].extra[0].options, JTV_CATEGORIES);
  assert.equal(m.catalogs[2].id, 'sports-all');
  assert.equal(m.catalogs[3].id, 'sports-football');
  assert.equal(m.catalogs[4].id, 'sports-cricket');
  assert.equal(m.catalogs[5].id, 'sports-f1');
  assert.equal(m.catalogs.length, 12);
  assert.equal(m.behaviorHints.configurable, true);
  assert(!m.catalogs.some((c) => /^sports-(?:livxow|sktech|playztv|playfy|sportzx|m3u)/.test(c.id)), 'No separate per-provider sports catalogs in manifest');

  const spOnly = manifestJson('https://293c2a7d7dd6-livetv.baby-beamup.club', { mode: 'sports' });
  assert.equal(spOnly.id, 'community.xre.livetv.sports');
  assert.equal(spOnly.name, 'ClownTV Sports');
  assert(spOnly.catalogs.every((c) => c.id.startsWith('sports-')));

  const tvOnly = manifestJson('https://293c2a7d7dd6-livetv.baby-beamup.club', { mode: 'livetv' });
  assert.equal(tvOnly.id, 'community.xre.livetv.tv');
  assert.deepEqual(tvOnly.catalogs.map((c) => c.id), ['live-tv-all', 'jiotv-plus']);
});

test('applyCatalogFilters filters by cats, q, lang, and exclude accurately', () => {
  const { channels } = parsePlaylist(SAMPLE_M3U);
  const u1 = new URL('http://localhost/catalog/tv/live-tv-all.json?cats=Bangladesh,India&q=1080&lang=hindi');
  const f1 = buildCatalogFilters(u1);
  const res1 = applyCatalogFilters(channels, f1);
  assert.equal(res1.length, 1);
  assert.equal(res1[0].id, 'ltv:10101');

  const u2 = new URL('http://localhost/catalog/tv/live-tv-all.json?exclude=somoy,espn');
  const res2 = applyCatalogFilters(channels, buildCatalogFilters(u2));
  assert.equal(res2.some((c) => /somoy|espn/i.test(c.name)), false);
});

test('ClownTV and JioTV+ return clean Direct stream cards by default without proxy', () => {
  const { byId } = parsePlaylist(SAMPLE_M3U);
  const cards = buildStreamCards(byId.get('ltv:171469'), { origin: 'https://ltv.example' });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, '▥ Auto ▥');
  assert.equal(cards[0].url, 'https://sxcce.dpdns.org/live/171469.m3u8');
  assert.equal(cards[0].behaviorHints.notWebReady, false);

  const jtv = parseJtvPlaylist(SAMPLE_JTV);
  const jCards = buildStreamCards(jtv.byId.get('jtv:301036'), { origin: 'https://ltv.example' });
  assert.equal(jCards.length, 1);
  assert.equal(jCards[0].url, 'https://sxcce.dpdns.org/jtv/301036.m3u8');
  assert.equal(jCards[0].behaviorHints.notWebReady, false);

  const jCardsPx = buildStreamCards(jtv.byId.get('jtv:301036'), { origin: 'https://ltv.example', jtvpx: 'http://1.2.3.4:8080' });
  assert.equal(jCardsPx.length, 2);
  assert(jCardsPx[0].url.includes('/jtv-relay/301036.m3u8?jtvpx='));

  const directRw = proxyPool.rewriteTokenPlaylist(
    '#EXTM3U\n#EXTINF:6,\nhttp://8246421.j01m.cc/hlsr/TOK123/seg1.ts\n',
    'https://sxcce.dpdns.org/live/171469.m3u8',
    { origin: 'https://ltv.example', subEndpoint: '/ltv-token/sub', relaySegEndpoint: '/jtv-relay/seg', directOk: true }
  );
  assert(directRw.includes('http://8246421.j01m.cc/hlsr/TOK123/seg1.ts'));
  assert(!directRw.includes('/jtv-relay/seg'));
});

test('multi-source JioTV+ aggregation handles extensionless HLS, yupptvfast LCN cleanup, sxcce Indian merge, and regional genres', () => {
  const raw = `#EXTM3U
#EXTINF:-1 group-title="General",284 Willow Sports
https://jmp2.uk/stvp-IN46000184H
#EXTINF:-1 group-title="News",24 Ghanta
https://cdn.example/ghanta.m3u8
`;
  const items = extractJtvItems(raw, { stripLcn: true });
  assert.equal(items.length, 2);
  assert(items[0].inf.endsWith(',Willow Sports'));
  assert(items[1].inf.endsWith(',Ghanta'));

  const noStrip = extractJtvItems(raw, { stripLcn: false });
  assert(noStrip[1].inf.endsWith(',24 Ghanta'));

  const parsed = parseJtvPlaylist(`#EXTM3U
#EXTINF:-1 group-title="Sports",Willow Sports
https://jmp2.uk/stvp-IN46000184H
#EXTINF:-1 tvg-id="sxcce_10101" tvg-language="Hindi" group-title="Sports",STAR SPORTS 1 HINDI FHD
https://sxcce.dpdns.org/live/10101.m3u8
#EXTINF:-1,ClearKey MPD
https://cdn.example/test.mpd
`);
  assert.equal(parsed.channels.length, 3);
  assert.equal(parsed.byId.has('jtv:sxcce:10101'), true);
  assert.equal(parsed.byId.get('jtv:sxcce:10101').genres[0], 'Sports');

  const { channels } = parsePlaylist(SAMPLE_M3U);
  const sxcceM3u = collectSxcceIndianJtvM3u(channels);
  assert(sxcceM3u.includes('tvg-id="sxcce_10101"'));
  assert(sxcceM3u.includes(',STAR SPORTS 1 HINDI FHD'));
  assert(!sxcceM3u.includes('SOMOY NEWS'));

  assert.equal(mapJtvGenre('', 'STAR JALSHA MOVIES FHD'), 'Movies');
  assert.equal(mapJtvGenre('', 'AASTHA BHAJAN HD'), 'Devotional');
  assert.equal(inferJtvLang('STAR VIJAY FHD', '', 'IN| STAR VIJAY FHD'), 'Tamil');
  assert.equal(inferJtvLang('STAR JALSHA MOVIES FHD', '', 'IN| STAR JALSHA MOVIES FHD'), 'Bengali');

  const fallback = resolveChannelById('jtv:sxcce:10101');
  assert.equal(fallback.isJtv, true);
  assert.equal(fallback.url, 'https://sxcce.dpdns.org/live/10101.m3u8');
});

test('JioTV+ normalizes ISO languages, maps Regional & compound categories, and supports ClownTV-style catalog filters + clean names', () => {
  assert.equal(JTV_CATEGORIES.includes('Regional'), true);
  assert.equal(inferJtvLang('ETV Telugu', 'te', 'Telugu Local'), 'Telugu');
  assert.equal(inferJtvLang('NDTV 24x7', 'en', 'News'), 'English');
  assert.equal(inferJtvLang('Sun TV', 'ta', 'Tamil Entertainment'), 'Tamil');
  assert.equal(inferJtvLang('Aaj Tak', 'hi', 'Hindi News'), 'Hindi');
  assert.equal(mapJtvGenre('Telugu News', 'TV9'), 'News');
  assert.equal(mapJtvGenre('Hindu Devotional', 'Sanskar'), 'Devotional');
  assert.equal(mapJtvGenre('Regional Channels', 'DD Sahyadri'), 'Regional');
  assert.equal(mapJtvGenre('Wild Animals', 'Nat Geo Wild'), 'Infotainment');

  const parsed = parseJtvPlaylist(`#EXTM3U
#EXTINF:-1 tvg-id="1" tvg-language="te" group-title="Telugu News",TV9 Telugu (1080p) [Not 24/7]
https://cdn.example/tv9.m3u8
#EXTINF:-1 tvg-id="2" tvg-language="hi" group-title="Sports",Star Sports 1 (720p)
https://cdn.example/ss1.m3u8
#EXTINF:-1 tvg-id="3" tvg-language="ta" group-title="Regional Channels",Kalaignar TV (1080p)
https://cdn.example/kal.m3u8
`);
  const f1 = buildCatalogFilters(new URL('http://localhost/catalog/tv/jiotv-plus.json?cats=News,Regional&q=1080&lang=telugu,tamil&clean=1'), JTV_CATEGORIES);
  const res1 = applyCatalogFilters(parsed.channels, f1);
  assert.equal(res1.length, 2);
  assert.equal(toMetaPreview(res1[0], 'https://ltv.example', f1.clean).name, 'TV9 Telugu');

  const f2 = buildCatalogFilters(new URL('http://localhost/catalog/tv/jiotv-plus.json?exclude=kalaignar'), JTV_CATEGORIES);
  const res2 = applyCatalogFilters(parsed.channels, f2);
  assert.equal(res2.some((c) => /kalaignar/i.test(c.name)), false);
});

test('logo normalization encodes spaces, rejects HTML page links, cross-matches missing logos, and proxies http:// logos over HTTPS', () => {
  assert.equal(normalizeLogoUrl('https://lo1.in/ind/WILLOW CRICKET HD.png'), 'https://lo1.in/ind/WILLOW%20CRICKET%20HD.png');
  assert.equal(normalizeLogoUrl('https://ibb.co/Ng5nkX6F'), '');
  assert.equal(normalizeLogoUrl('https://xstreamcp-assets-msp.streamready.in/assets/LIVETV/LIVECHANNEL/LIVETV_LIVETVCHANNEL_SATSANG/images/LOGO_HD/image.png'), '');

  const ref = parsePlaylist(`#EXTM3U
#EXTINF:-1 tvg-logo="https://lo1.in/ind/AAJ TAK TEZ.png",IN| AAJ TAK TEZ
https://sxcce.dpdns.org/live/555.m3u8
`);
  assert.equal(ref.channels[0].logo, 'https://lo1.in/ind/AAJ%20TAK%20TEZ.png');

  const target = parseJtvPlaylist(`#EXTM3U
#EXTINF:-1 tvg-id="1" group-title="News",Aaj Tak Tez
https://cdn.example/aajtaktez.m3u8
#EXTINF:-1 tvg-id="2" tvg-logo="http://casomsapi.smartmobiletv.in/uploads/channels/c1.png" group-title="News",Local HTTP News
https://cdn.example/local.m3u8
#EXTINF:-1 tvg-id="3" group-title="News",Unknown Channel
https://cdn.example/unk.m3u8
`);
  const matched = enrichMissingLogos(target.channels, ref.channels);
  assert.equal(matched, 1);
  assert.equal(target.channels[0].logo, 'https://lo1.in/ind/AAJ%20TAK%20TEZ.png');

  assert.equal(resolveChannelPoster(target.channels[0], 'https://ltv.example'), 'https://lo1.in/ind/AAJ%20TAK%20TEZ.png');
  assert(resolveChannelPoster(target.channels[1], 'https://ltv.example').startsWith('https://ltv.example/logo-proxy?u='));
  assert.equal(resolveChannelPoster(target.channels[2], 'https://ltv.example'), 'https://ltv.example/poster.png');
});

test('extractExtinfName ignores commas inside quoted http-user-agent attributes', () => {
  const parsed = parseJtvPlaylist(`#EXTM3U
#EXTINF:-1 tvg-id="DDNational.in@HD" tvg-logo="https://example.com/dd.png" http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36" group-title="Entertainment",DD National HD (1080p)
#EXTVLCOPT:http-user-agent=#EXTVLCOPT:http-user-agent=Mozilla/5.0 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36
https://cdn.example/dd.m3u8
`);
  assert.equal(parsed.channels.length, 1);
  assert.equal(parsed.channels[0].name, 'DD National HD (1080p)');
  assert.equal(parsed.channels[0].genres[0], 'Entertainment');
  assert(!parsed.channels[0].ua.startsWith('#EXTVLCOPT:'));
});

test('sportsSources normalizes sports genres, round-trips IDs, parses pipe headers, and filters catalogs cleanly', () => {
  assert.ok(sportsSources.SPORTS_CATALOGS.length >= 9);
  assert.equal(sportsSources.normalizeSportGenre('Cricket', 'NZ vs IND'), 'Cricket');
  assert.equal(sportsSources.normalizeSportGenre('Combat', 'UFC 315'), 'MMA / Boxing');
  assert.equal(sportsSources.normalizeSportGenre('', 'Formula 1 Qatar GP'), 'Motorsport');
  assert.equal(sportsSources.normalizeSportGenre('', 'WWE Monday Night Raw'), 'Wrestling');

  const id = sportsSources.encodeSportsId('lx-live', 'pro/abc123.txt');
  const dec = sportsSources.decodeSportsId(id);
  assert.equal(dec.sourceKey, 'lx-live');
  assert.equal(dec.ref, 'pro/abc123.txt');

  const pipe = sportsSources.parsePipeLink('https://cdn.example/live.m3u8|Referer=https%3A%2F%2Fref.example%2F&User-Agent=Mozilla%2F5.0');
  assert.equal(pipe.url, 'https://cdn.example/live.m3u8');
  assert.equal(pipe.headers.Referer, 'https://ref.example/');
  assert.equal(pipe.headers['User-Agent'], 'Mozilla/5.0');

  const samplePool = [
    { id: 'spt:lx-live:1', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', title: 'NZ vs IND', eventName: 'T20', sport: 'Cricket', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
    { id: 'spt:pf-hl:2', sourceKey: 'pf-hl', providerKey: 'pf', providerName: 'PlayFy', kind: 'highlights', title: 'PSG vs Arsenal', eventName: 'UCL Final', sport: 'Football', statusLabel: 'Highlights', statusEmoji: '✅', isLive: false },
  ];
  assert.equal(sportsSources.filterSportsPool(samplePool, { genre: 'Cricket' }).length, 1);
  assert.equal(sportsSources.filterSportsPool(samplePool, { search: 'arsenal' }).length, 1);
  assert.equal(sportsSources.filterSportsPool(samplePool, { sources: ['pf-hl'] }).length, 1);

  const meta = sportsSources.toSportsMetaPreview(samplePool[0], 'https://ltv.example');
  assert.equal(meta.name, '🔴 NZ vs IND');
  assert.equal(meta.posterShape, 'landscape');

  assert.equal(sportsSources.snapQuality(1080), '1080');
  assert.equal(sportsSources.snapQuality(720), '720');
  assert.equal(sportsSources.snapQuality(2160), '2160');
  assert.equal(sportsSources.cleanSportsServerName('WILLOW FHD', 'NZ vs IND', 0), 'WILLOW');
  assert.equal(sportsSources.cleanSportsServerName('WILLOW - AQ', 'NZ vs IND', 0), 'WILLOW');
  assert.equal(sportsSources.cleanSportsServerName('NZ vs IND', 'NZ vs IND', 2), 'Server 3');

  const { channels } = parsePlaylist(SAMPLE_M3U);
  const ordered = orderPoolByCategorySerial(channels, CATEGORIES);
  assert.equal(ordered[0].genres[0], 'Bangladesh');
});

test('dashHls parses MPD SegmentTimeline and generates valid ClearKey HLS master & variant playlists', () => {
  const sampleMpd = `<?xml version="1.0"?>
  <MPD type="dynamic" minBufferTime="PT30S">
    <Period id="0">
      <AdaptationSet mimeType="video/mp4">
        <Representation id="1" width="1280" height="720" bandwidth="2100000" codecs="avc1.64001F">
          <SegmentTemplate timescale="30000" media="v_$Number$.mp4" initialization="v_init.mp4" startNumber="100">
            <SegmentTimeline><S t="300000" d="60000" r="-1"/><S t="480000" d="60000" r="0"/></SegmentTimeline>
          </SegmentTemplate>
        </Representation>
      </AdaptationSet>
      <AdaptationSet mimeType="audio/mp4" lang="eng">
        <Representation id="2" bandwidth="128000" codecs="mp4a.40.2">
          <SegmentTemplate timescale="48000" media="a_$Number$.mp4" initialization="a_init.mp4" startNumber="100">
            <SegmentTimeline><S t="480000" d="96000" r="2"/></SegmentTimeline>
          </SegmentTemplate>
        </Representation>
      </AdaptationSet>
    </Period>
  </MPD>`;
  const parsed = dashHls.parseMpdDocument(sampleMpd, 'https://cdn.example/live/cenc.mpd');
  assert.equal(parsed.isDynamic, true);
  assert.equal(parsed.videoReps.length, 1);
  assert.equal(parsed.audioReps.length, 1);
  assert.equal(parsed.videoReps[0].segments.length, 4);
  assert.equal(parsed.videoReps[0].segments[3].url, 'https://cdn.example/live/v_103.mp4');

  const masterUrl = dashHls.buildDashHlsMasterUrl(
    'https://ltv.example',
    'https://cdn.example/live/cenc.mpd',
    '85b277daf5aae05833fe43a68f587968:d52d7e9bc0bcd98787efd547ac91eca0',
    { Referer: 'https://ref.example/' }
  );
  assert(masterUrl.startsWith('https://ltv.example/dash-hls/master.m3u8?'));

  const masterM3u = dashHls.buildMasterM3u8(parsed, 'https://ltv.example', { uB64: 'dGVzdA', kParam: 'k', hParam: '' });
  assert(masterM3u.includes('#EXT-X-MEDIA:TYPE=AUDIO'));
  assert(masterM3u.includes('#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=1280x720'));

  const varM3u = dashHls.buildVariantM3u8(parsed.videoReps[0], parsed, 'https://ltv.example', { kParam: 'k', hParam: '' }, 8);
  assert(varM3u.includes('#EXT-X-MAP:URI="https://ltv.example/dash-hls/init.mp4?'));
  assert(varM3u.includes('/dash-hls/seg.m4s?'));
});

test('sports token expiry, cross-provider event matching, and catalog pooling work accurately', () => {
  assert.equal(sportsSources.isTokenExpired('https://cdn.example/live.m3u8?hdnea=st=1700000000~exp=1700010000~acl=*'), true);
  assert.equal(sportsSources.isTokenExpired('https://dishmt.slivcdn.com/hls/live/2011747/TEN1HD/hdntl=exp=1700010000~acl=%2f*/master_3500.m3u8'), true);
  assert.equal(sportsSources.isTokenExpired('https://cdn.example/live.m3u8?e=1700010000'), true);
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  assert.equal(sportsSources.isTokenExpired(`https://cdn.example/live.m3u8?exp=${futureExp}`), false);

  const a = { id: 'spt:sk-live:1', sourceKey: 'sk-live', providerKey: 'sk', providerName: 'SKTech', kind: 'live', sport: 'Cricket', title: 'New Zealand vs India' };
  const b = { id: 'spt:lx-live:2', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', sport: 'Cricket', title: 'NZ vs IND' };
  const c = { id: 'spt:pz-live:3', sourceKey: 'pz-live', providerKey: 'pz', providerName: 'PlayZTV', kind: 'live', sport: 'Cricket', title: 'India A vs New Zealand A' };
  const d = { id: 'spt:lx-live:4', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', sport: 'Wrestling', title: 'WWE RAW' };
  const e = { id: 'spt:sx-live:5', sourceKey: 'sx-live', providerKey: 'sx', providerName: 'SportzX', kind: 'live', sport: 'Wrestling', title: 'WWE' };
  const f = { id: 'spt:pf-live:6', sourceKey: 'pf-live', providerKey: 'pf', providerName: 'PlayFy', kind: 'live', sport: 'Wrestling', title: 'WWE: Raw' };

  assert.equal(sportsSources.sportsEventsMatch(a, b), true);
  assert.equal(sportsSources.sportsEventsMatch(a, c), false);
  assert.equal(sportsSources.sportsEventsMatch(d, e), false);
  assert.equal(sportsSources.sportsEventsMatch(d, f), true);

  const matched = sportsSources.findMatchingSportsEvents(a, [a, b, c, d], []);
  assert.deepEqual(matched.map((x) => x.id), ['spt:sk-live:1', 'spt:lx-live:2']);

  const iltA = { id: 'spt:sx-live:10', sourceKey: 'sx-live', providerKey: 'sx', providerName: 'SportzX', kind: 'live', sport: 'Cricket', title: 'International League T20' };
  const iltB = { id: 'spt:pf-live:11', sourceKey: 'pf-live', providerKey: 'pf', providerName: 'PlayFy', kind: 'live', sport: 'Cricket', title: 'ILT International League T20' };
  assert.equal(sportsSources.sportsEventsMatch(iltA, iltB), true);

  const merged = sportsSources.mergeSportsCatalogPool([a, b, c, iltA, iltB]);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged[0].matchedProviders, ['SKTech', 'LivXow']);

  const mmaEv = { id: 'spt:pz-live:20', sourceKey: 'pz-live', providerKey: 'pz', providerName: 'PlayZTV', kind: 'live', sport: 'MMA / Boxing', title: 'GROMDA', statusLabel: 'Live Now', statusEmoji: '🔴', eventName: 'PPV' };
  const otherEv = { id: 'spt:lx-live:21', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', sport: 'Other', title: 'Darts', statusLabel: 'Live Now', statusEmoji: '🔴', eventName: 'PDC' };
  assert.equal(sportsSources.filterSportsPool([mmaEv, otherEv], { genre: 'Combat Sports' }).length, 1);
  assert.equal(sportsSources.filterSportsPool([mmaEv, otherEv], { genre: 'Other Sports' }).length, 1);
});

test('probeHlsStatus verifies first media segment and rejects 200 playlists whose .ts segment is 404', async () => {
  const http = require('node:http');
  const srv = http.createServer((req, res) => {
    if (req.url === '/dead.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\n/seg_dead.ts\n');
    }
    if (req.url === '/live.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\n/seg_ok.ts\n');
    }
    if (req.url === '/seg_dead.ts') {
      res.writeHead(404);
      return res.end('not found');
    }
    if (req.url === '/seg_ok.ts') {
      res.writeHead(206, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    const dead = await sportsSources.probeHlsStatus(`http://127.0.0.1:${port}/dead.m3u8`, {}, 1500);
    assert.equal(dead.dead, true);
    assert.equal(dead.ok, false);
    assert.equal(dead.segStatus, 404);

    const live = await sportsSources.probeHlsStatus(`http://127.0.0.1:${port}/live.m3u8`, {}, 1500);
    assert.equal(live.dead, false);
    assert.equal(live.ok, true);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('Indian proxy pool rewrites geo-blocked HLS + keys + tokens, fails over segments, and propagates in=1 on DASH-HLS', async () => {
  const net = require('node:net');
  const http = require('node:http');

  const rw = proxyPool.rewriteInGeoPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080\nsub/720.m3u8?tok=abc\n',
    'https://geo.cdn.in/live/master.m3u8',
    { origin: 'https://ltv.example', hB64: 'eyJSZWZlcmVyIjoiaHR0cHM6Ly9pbi5leGFtcGxlLyJ9', px: 'http://103.1.2.3:8080' }
  );
  assert(rw.includes('https://ltv.example/in-proxy/seg?u=https%3A%2F%2Fgeo.cdn.in%2Flive%2Fkey.bin'));
  assert(rw.includes('https://ltv.example/in-proxy/hls?u=https%3A%2F%2Fgeo.cdn.in%2Flive%2Fsub%2F720.m3u8%3Ftok%3Dabc'));
  assert(rw.includes('px=http%3A%2F%2F103.1.2.3%3A8080'));

  const dashInUrl = dashHls.buildDashHlsMasterUrl(
    'https://ltv.example',
    'https://geo.cdn.in/cenc.mpd',
    '85b277daf5aae05833fe43a68f587968:d52d7e9bc0bcd98787efd547ac91eca0',
    { Referer: 'https://in.example/' },
    { useIn: true, px: 'http://103.1.2.3:8080' }
  );
  assert(dashInUrl.includes('in=1'));
  assert(dashInUrl.includes('px=http%3A%2F%2F103.1.2.3%3A8080'));

  // Spin up an ephemeral origin + HTTP CONNECT proxy to verify resolveGeoHlsViaInPool end-to-end
  const originSrv = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      res.writeHead(302, { Location: '/tokenized.m3u8?hdnea=exp=1999999999' });
      return res.end();
    }
    if (req.url.startsWith('/tokenized.m3u8')) {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.0,\nseg0.ts?hdnea=exp=1999999999\n');
    }
    if (req.url.startsWith('/seg0.ts')) {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => originSrv.listen(0, '127.0.0.1', r));
  const originPort = originSrv.address().port;

  const pxSrv = http.createServer((req, res) => { res.writeHead(405); res.end(); });
  pxSrv.on('connect', (req, clientSock, head) => {
    const [h, p] = req.url.split(':');
    const up = net.connect(Number(p), h, () => {
      clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(clientSock);
      clientSock.pipe(up);
    });
    up.on('error', () => clientSock.destroy());
  });
  await new Promise((r) => pxSrv.listen(0, '127.0.0.1', r));
  const pxPort = pxSrv.address().port;

  const savedIn = proxyPool.POOL.in.slice();
  const savedLastIn = proxyPool.POOL.stats.lastInAt;
  try {
    proxyPool.POOL.in = [{ px: `http://127.0.0.1:${pxPort}`, ip: '103.1.2.3', ms: 10, loc: 'IN', jtvOk: true, ltvOk: true, streamOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
    proxyPool.POOL.stats.lastInAt = Date.now();

    const res = await proxyPool.resolveGeoHlsViaInPool(`http://127.0.0.1:${originPort}/master.m3u8`, {}, {
      origin: 'https://ltv.example',
      timeoutMs: 2500,
    });
    assert.equal(res.ok, true);
    assert.equal(res.px, `http://127.0.0.1:${pxPort}`);
    assert(res.finalUrl.includes('hdnea=exp=1999999999'));
    assert(res.m3u8.includes('https://ltv.example/in-proxy/seg?u=http%3A%2F%2F127.0.0.1%3A' + originPort + '%2Fseg0.ts%3Fhdnea%3Dexp%3D1999999999'));
    assert(res.m3u8.includes('px=http%3A%2F%2F127.0.0.1%3A' + pxPort));
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.in = savedIn;
    proxyPool.POOL.stats.lastInAt = savedLastIn;
    await new Promise((r) => pxSrv.close(r));
    await new Promise((r) => originSrv.close(r));
  }
});

test('segmentBuffer preloads live playlist segments, deduplicates in-flight fetches, and serves cached segments with zero wait', async () => {
  segmentBuffer.clearCache();
  let fetchCalls = 0;
  try {
    const items = [0, 1, 2, 3].map((i) => ({
      key: `test-seg-${i}`,
      fetcher: async () => {
        fetchCalls++;
        await new Promise((r) => setTimeout(r, 25));
        return { buf: Buffer.from(`SEG-${i}`), contentType: 'video/mp2t', status: 200 };
      },
    }));
    await segmentBuffer.prefetchBatch(items, 4);
    assert.equal(fetchCalls, 4);
    assert.equal(segmentBuffer.getStats().entries, 4);

    // Subsequent fetch hits cache immediately without incrementing fetchCalls
    const hit = await segmentBuffer.getOrFetchSeg('test-seg-2', async () => {
      fetchCalls++;
      return { buf: Buffer.from('MISS'), contentType: 'video/mp2t', status: 200 };
    });
    assert.equal(hit.cacheHit, true);
    assert.equal(hit.buf.toString('utf8'), 'SEG-2');
    assert.equal(fetchCalls, 4);

    // Concurrent in-flight deduplication
    let inflightCalls = 0;
    const [a, b] = await Promise.all([
      segmentBuffer.getOrFetchSeg('dedup-seg', async () => {
        inflightCalls++;
        await new Promise((r) => setTimeout(r, 30));
        return { buf: Buffer.from('DEDUP'), contentType: 'video/mp2t', status: 200 };
      }),
      segmentBuffer.getOrFetchSeg('dedup-seg', async () => {
        inflightCalls++;
        return { buf: Buffer.from('OTHER'), contentType: 'video/mp2t', status: 200 };
      }),
    ]);
    assert.equal(inflightCalls, 1);
    assert.equal(a.buf.toString('utf8'), 'DEDUP');
    assert.equal(b.buf.toString('utf8'), 'DEDUP');
  } finally {
    segmentBuffer.clearCache();
  }
});

test('prefetchHlsPlaylistMedia fetches newest live-edge segments first and buildStreamCardsAsync adds Buffered fallback on sxcce', async () => {
  const http = require('http');
  segmentBuffer.clearCache();
  const seenOrder = [];
  const srv = http.createServer((req, res) => {
    seenOrder.push(req.url);
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      res.end(Buffer.from('TSDATA-' + req.url));
    }, 15);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const savedGlobal = proxyPool.POOL.global;
  try {
    const meta = {
      isMaster: false,
      subUrls: [],
      keyUrls: [],
      segUrls: [1, 2, 3, 4, 5].map((n) => `http://127.0.0.1:${port}/seg${n}.ts`),
      targetDurSec: 3,
    };
    await proxyPool.prefetchHlsPlaylistMedia(meta, {}, { useIn: false });
    // Concurrency=4 starts with the newest live-edge segments (seg5..seg2) before seg1
    assert(seenOrder.slice(0, 4).includes('/seg5.ts'));
    assert(seenOrder.slice(0, 4).includes('/seg4.ts'));
    assert(!seenOrder.slice(0, 4).includes('/seg1.ts'));

    proxyPool.POOL.global = [{ px: 'http://127.0.0.1:9999', ms: 50, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
    const cards = await buildStreamCardsAsync(
      { id: 'ltv:12345', name: 'IN| TEST HD', url: `http://127.0.0.1:${port}/sxcce.dpdns.org/live/12345.m3u8`, genres: ['India'] },
      { origin: 'https://ltv.example' }
    );
    assert(cards.some((c) => c.url === 'https://ltv.example/ltv-token/12345.m3u8' && c.title.includes('Buffered')));
  } finally {
    proxyPool.POOL.global = savedGlobal;
    segmentBuffer.clearCache();
    await new Promise((r) => srv.close(r));
  }
});

test('parseJtvPlaylist retains [Geo-blocked] & .mpd, parses pre/post #KODIPROP/#EXTHTTP/pipe headers, and aggregates altStreams', () => {
  const m3u = `#EXTM3U
#KODIPROP:inputstream.adaptive.license_key=https://lic.example/ck?id=123
#EXTINF:-1 tvg-id="hotstar-1" group-title="Sports",JioHotstar Sports [Geo-blocked]
#EXTHTTP:{"Cookie":"hdnea=abc","Origin":"https://hotstar.com"}
https://live.example/star.mpd|User-Agent=HotstarUA%2F1.0

#EXTINF:-1 tvg-id="hotstar-1" group-title="Sports",Star Sports 1 Backup
https://cdn.example/star_backup.m3u8|Referer=https%3A%2F%2Fref.example%2F
`;
  const parsed = parseJtvPlaylist(m3u);
  assert.equal(parsed.channels.length, 1);
  const ch = parsed.byId.get('jtv:hotstar-1');
  assert(ch);
  assert.equal(ch.url, 'https://live.example/star.mpd');
  assert.equal(ch.licUrl, 'https://lic.example/ck?id=123');
  assert.equal(ch.headers.Cookie, 'hdnea=abc');
  assert.equal(ch.headers.Origin, 'https://hotstar.com');
  assert.equal(ch.headers['User-Agent'], 'HotstarUA/1.0');
  assert.equal(Array.isArray(ch.altStreams), true);
  assert.equal(ch.altStreams.length, 1);
  assert.equal(ch.altStreams[0].url, 'https://cdn.example/star_backup.m3u8');
  assert.equal(ch.altStreams[0].referer, 'https://ref.example/');
});

test('dashHls extracts defaultKid from MPD & tenc, builds lic master URLs, and resolves GET/POST ClearKey licenses', async () => {
  const http = require('http');
  const kidHex = '00112233445566778899aabbccddeeff';
  const keyHex = 'ffeeddccbbaa99887766554433221100';
  const kidB64 = Buffer.from(kidHex, 'hex').toString('base64url');
  const keyB64 = Buffer.from(keyHex, 'hex').toString('base64url');

  const mpdXml = `<MPD type="dynamic">
    <Period><AdaptationSet contentType="video">
      <ContentProtection cenc:default_KID="00112233-4455-6677-8899-aabbccddeeff"/>
      <Representation id="v1" bandwidth="2000000" width="1280" height="720" codecs="avc1.4d401f">
        <SegmentTemplate timescale="1000" initialization="init.mp4" media="seg-$Number$.m4s" startNumber="1">
          <SegmentTimeline><S t="0" d="3000" r="1"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet></Period>
  </MPD>`;
  const parsed = dashHls.parseMpdDocument(mpdXml, 'https://cdn.example/manifest.mpd');
  assert.equal(parsed.defaultKid, kidHex);

  // Build synthetic sinf -> schi -> tenc box [version+flags(4), 0,0, default_IsProtected(1), default_Per_Sample_IV_Size(1), default_KID(16)]
  const tencPayload = Buffer.alloc(24);
  tencPayload[6] = 1;
  tencPayload[7] = 8;
  Buffer.from(kidHex, 'hex').copy(tencPayload, 8);
  const mkBox = (t, p) => {
    const h = Buffer.alloc(8);
    h.writeUInt32BE(8 + p.length, 0);
    h.write(t, 4, 'ascii');
    return Buffer.concat([h, p]);
  };
  const sinfBox = mkBox('sinf', mkBox('schi', mkBox('tenc', tencPayload)));
  const cleaned = dashHls.cleanInitAndGetIvSize(sinfBox);
  assert.equal(cleaned.defaultIvSize, 8);
  assert.equal(cleaned.defaultKid, kidHex);

  const masterUrl = dashHls.buildDashHlsMasterUrl('https://ltv.example', 'https://cdn.example/m.mpd', 'https://lic.example/ck', { Cookie: 'a=1' }, { useIn: true });
  assert(masterUrl.includes('lic='));
  assert(masterUrl.includes('in=1'));

  const licSrv = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/get') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ keys: [{ kty: 'oct', kid: kidB64, k: keyB64 }] }));
    }
    if (req.method === 'POST' && req.url === '/post') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const j = JSON.parse(body);
        assert.deepEqual(j.kids, [kidB64]);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [{ kty: 'oct', kid: kidB64, k: keyB64 }], type: 'temporary' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => licSrv.listen(0, '127.0.0.1', r));
  const port = licSrv.address().port;
  try {
    const p1 = await dashHls.resolveLicenseKeyPair(`http://127.0.0.1:${port}/get`, kidHex);
    assert.deepEqual(p1, { kid: kidHex, key: keyHex });
    const p2 = await dashHls.resolveLicenseKeyPair(`http://127.0.0.1:${port}/post`, kidHex);
    assert.deepEqual(p2, { kid: kidHex, key: keyHex });
  } finally {
    await new Promise((r) => licSrv.close(r));
  }
});

test('proxyPool.isGeoHttpStatus & resolveGeoHlsViaGlobalPool rewrite streams to /global-proxy/seg', async () => {
  const http = require('http');
  const net = require('net');
  assert.equal(proxyPool.isGeoHttpStatus(401), true);
  assert.equal(proxyPool.isGeoHttpStatus(403), true);
  assert.equal(proxyPool.isGeoHttpStatus(451), true);
  assert.equal(proxyPool.isGeoHttpStatus(475), true);
  assert.equal(proxyPool.isGeoHttpStatus(404), false);

  const originSrv = http.createServer((req, res) => {
    if (req.url === '/live.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3.0,\nseg0.ts\n');
    }
    res.writeHead(200, { 'content-type': 'video/mp2t' });
    res.end(Buffer.from('TS'));
  });
  await new Promise((r) => originSrv.listen(0, '127.0.0.1', r));
  const originPort = originSrv.address().port;

  const pxSrv = http.createServer((req, res) => {
    const u = new URL(req.url);
    const up = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: req.method, headers: req.headers }, (upRes) => {
      res.writeHead(upRes.statusCode, upRes.headers);
      upRes.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  pxSrv.on('connect', (req, clientSock) => {
    const [h, p] = String(req.url).split(':');
    const up = net.connect(Number(p || 80), h, () => {
      clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.pipe(clientSock);
      clientSock.pipe(up);
    });
    up.on('error', () => clientSock.destroy());
  });
  await new Promise((r) => pxSrv.listen(0, '127.0.0.1', r));
  const pxPort = pxSrv.address().port;

  const savedGlobal = proxyPool.POOL.global.slice();
  try {
    proxyPool.POOL.global = [{ px: `http://127.0.0.1:${pxPort}`, ms: 10, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
    const res = await proxyPool.resolveGeoHlsViaGlobalPool(`http://127.0.0.1:${originPort}/live.m3u8`, {}, {
      origin: 'https://ltv.example',
      skipSegProbe: true,
      timeoutMs: 2500,
    });
    assert.equal(res.ok, true);
    assert(res.m3u8.includes('https://ltv.example/global-proxy/seg?u='));
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.global = savedGlobal;
    await new Promise((r) => pxSrv.close(r));
    await new Promise((r) => originSrv.close(r));
  }
});

test('sportsSources.parseSportsM3uText filters .mp4 promos and parses KODIPROP + pipe headers', () => {
  const m3u = `#EXTM3U
#EXTINF:-1,BDxTV Intro Promo
https://playztv.pages.dev/promo/intro-2.mp4
#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100
#EXTINF:-1 group-title="Cricket",IND vs NZ (WorldFeed)
https://cdn.example/ind-nz.mpd|User-Agent=CustomUA
`;
  const items = sportsSources.parseSportsM3uText(m3u, { tag: 'bdxtv-sports', provider: 'BDxTV Sports' });
  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'IND vs NZ (WorldFeed)');
  assert.equal(items[0].api, '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100');
  assert.equal(items[0].headers['User-Agent'], 'CustomUA');
});

test('sanitizeInProxy keeps socks4/socks4a/socks5h and buildStreamCardsAsync ranks HLS above IN-proxied ClearKey MPD', async () => {
  assert.equal(sanitizeInProxy('socks4://1.2.3.4:5678'), 'socks4://1.2.3.4:5678');
  assert.equal(sanitizeInProxy('socks4a://1.2.3.4:5678'), 'socks4a://1.2.3.4:5678');
  assert.equal(sanitizeInProxy('socks5h://1.2.3.4:1080'), 'socks5h://1.2.3.4:1080');
  assert.equal(sanitizeInProxy('javascript:alert(1)'), '');

  const httpCard = buildStreamCard({ id: 'ltv:1', name: 'Test HTTP', url: 'http://cdn.example/live.m3u8', genres: ['UK'] });
  assert.equal(httpCard.behaviorHints.notWebReady, true);

  const httpsNoHdrCard = buildStreamCard({ id: 'ltv:2', name: 'Test HTTPS', url: 'https://cdn.example/live.m3u8', genres: ['UK'] });
  assert.equal(httpsNoHdrCard.behaviorHints.notWebReady, false);

  const http = require('node:http');
  const srv = http.createServer((req, res) => {
    if (req.url === '/ok.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n');
    }
    if (req.url === '/seg0.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  try {
    const ch = {
      id: 'jtv:test1',
      name: 'Test Channel',
      norm: 'test channel',
      url: `http://127.0.0.1:${port}/missing.mpd`,
      clearKey: '00112233445566778899aabbccddeeff:00112233445566778899aabbccddeeff',
      genres: ['Entertainment'],
      isJtv: true,
      altStreams: [
        { url: `http://127.0.0.1:${port}/ok.m3u8`, headers: {}, clearKey: '', licUrl: '', sourceTag: '' },
      ],
    };
    const cards = await buildStreamCardsAsync(ch, { origin: 'https://ltv.example' });
    assert(cards.length >= 2, 'must emit Direct and Buffered (plus IN Proxy when ready)');
    assert.equal(cards[0].url, `http://127.0.0.1:${port}/ok.m3u8`);
    assert(cards.every((c) => !/ClearKey/i.test(c.title || '')));
    assert(cards.some((c) => /Buffered/i.test(c.title || '')));
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('dashHls resolves separate per-track ClearKey KIDs for audio and video and infers 1080p from bandwidth when height=0', async () => {
  const audioKid = 'c380a03b71ed5a4d98298cd11e143ba4';
  const audioKey = 'cc37b021133c3b9e2d4d6391edc4bff5';
  const videoKid = 'e109173bd0695526a3c1c97aeb4d5449';
  const videoKey = '9642f7c04a74e93fa85b10ce9fd1c50c';

  const multiKidMpd = `<?xml version="1.0"?>
  <MPD type="dynamic" availabilityStartTime="1970-01-01T00:00:00Z">
    <Period>
      <AdaptationSet contentType="audio" lang="ben">
        <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" cenc:default_KID="c380a03b-71ed-5a4d-9829-8cd11e143ba4"/>
        <Representation id="aud1" bandwidth="64000" codecs="mp4a.40.2">
          <SegmentTemplate timescale="1000" initialization="aud_init.mp4" media="aud_$Number$.m4s" startNumber="10">
            <SegmentTimeline><S t="10000" d="2000" r="1"/></SegmentTimeline>
          </SegmentTemplate>
        </Representation>
      </AdaptationSet>
      <AdaptationSet contentType="video">
        <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" cenc:default_KID="e109173b-d069-5526-a3c1-c97aeb4d5449"/>
        <Representation id="vid1" bandwidth="3724000" codecs="hvc1.1.6.L120.90">
          <SegmentTemplate timescale="1000" initialization="vid_init.mp4" media="vid_$Number$.m4s" startNumber="10">
            <SegmentTimeline><S t="10000" d="2000" r="1"/></SegmentTimeline>
          </SegmentTemplate>
        </Representation>
      </AdaptationSet>
    </Period>
  </MPD>`;

  const parsed = dashHls.parseMpdDocument(multiKidMpd, 'https://cdn.example/jtv/sun/301972.mpd');
  assert.equal(parsed.audioReps[0].kid, audioKid);
  assert.equal(parsed.videoReps[0].kid, videoKid);
  assert.deepEqual(parsed.allKids.sort(), [audioKid, videoKid].sort());

  const master = dashHls.buildMasterM3u8(parsed, 'https://ltv.example', {
    uB64: 'dGVzdA',
    keyMap: { [audioKid]: audioKey, [videoKid]: videoKey },
    hParam: '',
  });
  const audLine = master.split('\n').find((l) => l.includes('kind=audio') || l.includes('kind%3Daudio') || l.includes('TYPE=AUDIO'));
  const vidLine = master.split('\n').find((l) => l.includes('kind=video'));
  assert(audLine && audLine.includes(`${audioKid}%3A${audioKey}`), 'Audio variant must carry audio KID:key');
  assert(vidLine && vidLine.includes(`${videoKid}%3A${videoKey}`), 'Video variant must carry video KID:key');

  const http = require('node:http');
  const srv = http.createServer((req, res) => {
    if (req.url === '/hd0.mpd') {
      res.writeHead(200, { 'content-type': 'application/dash+xml' });
      return res.end(multiKidMpd);
    }
    if (req.url === '/ck') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        keys: [
          { kty: 'oct', kid: Buffer.from(audioKid, 'hex').toString('base64url'), k: Buffer.from(audioKey, 'hex').toString('base64url') },
          { kty: 'oct', kid: Buffer.from(videoKid, 'hex').toString('base64url'), k: Buffer.from(videoKey, 'hex').toString('base64url') },
        ],
      }));
    }
    if (/\.m4s$/.test(req.url)) {
      res.writeHead(200, { 'content-type': 'video/iso.segment' });
      return res.end(Buffer.from([0x00, 0x00, 0x00, 0x08]));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  try {
    const kMap = await dashHls.resolveLicenseKeyMap(`http://127.0.0.1:${port}/ck`, [audioKid, videoKid]);
    assert.equal(kMap[audioKid], audioKey);
    assert.equal(kMap[videoKid], videoKey);

    const mpdSt = await dashHls.probeMpdStatus(`http://127.0.0.1:${port}/hd0.mpd`, {}, 2000);
    assert.equal(mpdSt.playable, true);
    assert.equal(mpdSt.maxH, 1080);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('searchChannels prioritizes HD/1080p channels over SD exact matches and probeHlsStatus marks 452 dead', async () => {
  const { searchChannels } = require('./server');
  const sd = { id: 'jtv:302100', name: 'Star Jalsha', norm: 'star jalsha', genres: ['Entertainment'], isJtv: true };
  const hd = { id: 'jtv:301972', name: 'Star Jalsha HD', norm: 'star jalsha hd', genres: ['Entertainment'], isJtv: true };
  const res = searchChannels([sd, hd], 'star jalsha');
  assert.equal(res[0].id, 'jtv:301972');

  const http = require('node:http');
  const srv = http.createServer((req, res) => {
    res.writeHead(452);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  try {
    const st = await sportsSources.probeHlsStatus(`http://127.0.0.1:${port}/stalker.m3u8`, {}, 1500);
    assert.equal(st.dead, true);
    assert.equal(st.status, 452);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('proxyPool treats HTTP 450 as geo/IP block, isolates the blocked proxy per-host, and fails over cleanly', async () => {
  assert.equal(proxyPool.isGeoHttpStatus(450), true);
  const http = require('node:http');
  // Origin: returns 200 OK
  const originSrv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(Buffer.from('OK_DATA'));
  });
  await new Promise((r) => originSrv.listen(0, '127.0.0.1', r));
  const originPort = originSrv.address().port;

  // Proxy 1: returns 450 (datacenter IP block on this host)
  const px450 = http.createServer((req, res) => { res.writeHead(450); res.end(); });
  px450.on('connect', (req, clientSock) => {
    clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    clientSock.once('data', () => {
      clientSock.end('HTTP/1.1 450 Blocked\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  await new Promise((r) => px450.listen(0, '127.0.0.1', r));
  const p1 = px450.address().port;

  // Proxy 2: healthy tunnel to origin
  const net = require('node:net');
  const pxOk = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  pxOk.on('connect', (req, clientSock) => {
    const [h, p] = req.url.split(':');
    const up = net.connect(Number(p), h, () => {
      clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.pipe(clientSock);
      clientSock.pipe(up);
    });
    up.on('error', () => clientSock.destroy());
  });
  await new Promise((r) => pxOk.listen(0, '127.0.0.1', r));
  const p2 = pxOk.address().port;

  const savedIn = proxyPool.POOL.in.slice();
  try {
    proxyPool.POOL.in = [
      { px: `http://127.0.0.1:${p1}`, ms: 5, jtvOk: true, jtvDashOk: false, ok: 10, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: `http://127.0.0.1:${p2}`, ms: 20, jtvOk: true, jtvDashOk: true, ok: 5, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    const r = await proxyPool.fetchViaInPool(`http://127.0.0.1:${originPort}/seg.m4s`, {}, 2500, {
      preferredPx: `http://127.0.0.1:${p1}`,
      returnHttpOnFail: true,
    });
    assert.equal(r.status, 200);
    assert.equal(r.px, `http://127.0.0.1:${p2}`);
    assert.equal(r.body.toString('utf8'), 'OK_DATA');
  } finally {
    proxyPool.POOL.in = savedIn;
    await new Promise((r) => px450.close(r));
    await new Promise((r) => pxOk.close(r));
    await new Promise((r) => originSrv.close(r));
  }
});

test('pickProxies selects jtvDashOk for jiotvpllive and variant.m3u8 does not hang on slow initUrl when KID is known', async () => {
  const savedIn = proxyPool.POOL.in.slice();
  try {
    proxyPool.POOL.in = [
      { px: 'http://10.0.0.1:8080', ms: 500, jtvOk: true, jtvDashOk: false, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'https://10.0.0.2:8080', ms: 700, jtvOk: false, jtvDashOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'socks5h://10.0.0.3:1080', ms: 1200, jtvOk: false, jtvDashOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'http://10.0.0.4:8080', ms: 800, jtvOk: false, jtvDashOk: false, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'http://10.0.0.5:8080', ms: 900, jtvOk: false, jtvDashOk: false, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    const dashPicks = proxyPool.pickProxies('in', 5, true, null, 'jiotvpllive.cdn.jio.com');
    assert.equal(dashPicks.length, 5);
    assert.equal(dashPicks[0].px, 'https://10.0.0.2:8080');
    assert.equal(dashPicks[1].px, 'socks5h://10.0.0.3:1080');
  } finally {
    proxyPool.POOL.in = savedIn;
  }

  // Verify variant.m3u8 returns < 1800ms even if initUrl takes 4000ms when MPD already has default_KID + ClearKey
  const http = require('node:http');
  const kid = '2a19442cb6a65a0d9547b7a887029334';
  const key = '00112233445566778899aabbccddeeff';
  const timers = [];
  const srv = http.createServer((req, res) => {
    if (req.url === '/slow.mpd') {
      res.writeHead(200, { 'content-type': 'application/dash+xml' });
      return res.end(`<?xml version="1.0"?>
<MPD type="dynamic" minBufferTime="PT2S" availabilityStartTime="2020-01-01T00:00:00Z">
  <Period start="PT0S">
    <AdaptationSet mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="2a19442c-b6a6-5a0d-9547-b7a887029334"/>
      <Representation id="v1" bandwidth="3000000" width="1920" height="1080">
        <SegmentTemplate initialization="/slow-init.mp4" media="/seg-$Number$.m4s" timescale="1000" duration="2000" startNumber="1"/>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`);
    }
    if (req.url === '/slow-init.mp4') {
      const t = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'video/mp4' });
          res.end(Buffer.from('ftyp'));
        }
      }, 3500);
      if (t.unref) t.unref();
      timers.push(t);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const dashSrv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    return dashHls.handleDashHlsRequest(req, res, u.pathname, u.searchParams, `http://127.0.0.1:${port}`);
  });
  await new Promise((r) => dashSrv.listen(0, '127.0.0.1', r));
  const dPort = dashSrv.address().port;
  try {
    const uB64 = Buffer.from(`http://127.0.0.1:${port}/slow.mpd`).toString('base64url');
    const t0 = Date.now();
    const vr = await fetch(`http://127.0.0.1:${dPort}/dash-hls/variant.m3u8?u=${uB64}&kind=video&rep=v1&k=${kid}:${key}`);
    const ms = Date.now() - t0;
    const vt = await vr.text();
    assert.equal(vr.status, 200);
    assert(vt.includes('#EXT-X-MAP:URI='));
    assert(ms < 2200, `expected variant.m3u8 < 2200ms, got ${ms}ms`);
  } finally {
    for (const t of timers) clearTimeout(t);
    segmentBuffer.clearCache();
    dashSrv.closeAllConnections?.();
    srv.closeAllConnections?.();
    await new Promise((r) => dashSrv.close(r));
    await new Promise((r) => srv.close(r));
  }
});

test('JioTV+ drops dead Stalker URLs, keeps proxy-only without ClearKey when proxy HLS exists, and adds Geo Proxy for Willow Sports', async () => {
  const { parseJtvPlaylist } = require('./server');
  const m3u = `#EXTM3U
#EXTINF:-1 group-title="Sports",DEAD STALKER
http://line.tivi-one.net:80/play/live.php?mac=A0:BB:3E:75:52:64&stream=373197&extension=m3u8
#EXTINF:-1 group-title="Sports",DEAD 511
http://204.52.191.254:80/play/live.php?mac=00:1A:79:7A:2A:0F&stream=441115&extension=m3u8
#EXTINF:-1 tvg-id="284" group-title="Sports",Willow Sports
https://amagi.example/willow/playlist.m3u8
#EXTINF:-1 tvg-id="sxcce_5788" group-title="Sports",WILLOW CRICKET HD
https://sxcce.dpdns.org/live/5788.m3u8
`;
  const parsed = parseJtvPlaylist(m3u);
  assert.equal(parsed.channels.length, 2);
  const willow = parsed.byId.get('jtv:284');
  assert(willow.altStreams.some((a) => a.url === 'https://sxcce.dpdns.org/live/5788.m3u8'));

  // Mock origin + proxy server to verify proxy-only + ClearKey removal + no dead-card resurrection
  const http = require('node:http');
  const net = require('node:net');
  const originSrv = http.createServer((req, res) => {
    if (req.url === '/ok.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXTINF:4.0,\nseg0.ts\n');
    }
    if (req.url === '/seg0.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    if (req.url === '/ok.mpd') {
      res.writeHead(200, { 'content-type': 'application/dash+xml' });
      return res.end('<?xml version="1.0"?><MPD><Period><AdaptationSet mimeType="video/mp4"><Representation id="v1" width="1920" height="1080" bandwidth="3000000"><SegmentTemplate initialization="/init.mp4" media="/seg-$Number$.m4s" timescale="1000" duration="2000" startNumber="1"/></Representation></AdaptationSet></Period></MPD>');
    }
    if (req.url === '/init.mp4' || req.url.startsWith('/seg-')) {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(Buffer.from('ftyp'));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => originSrv.listen(0, '127.0.0.1', r));
  const oPort = originSrv.address().port;

  const pxSrv = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  pxSrv.on('connect', (req, clientSock) => {
    const [h, p] = req.url.split(':');
    const up = net.connect(Number(p), h, () => {
      clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.pipe(clientSock);
      clientSock.pipe(up);
    });
    up.on('error', () => clientSock.destroy());
  });
  await new Promise((r) => pxSrv.listen(0, '127.0.0.1', r));
  const pPort = pxSrv.address().port;

  const savedGlobal = proxyPool.POOL.global.slice();
  const savedIn = proxyPool.POOL.in.slice();
  try {
    proxyPool.POOL.global = [{ px: `http://127.0.0.1:${pPort}`, ms: 10, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
    proxyPool.POOL.in = [{ px: `http://127.0.0.1:${pPort}`, ms: 10, jtvOk: true, jtvDashOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];

    // 1. Dead URL must return [] (not resurrect raw dead URL)
    const deadCards = await buildStreamCardsAsync({
      id: 'jtv:dead',
      name: 'Dead Channel',
      url: `http://127.0.0.1:${oPort}/missing.m3u8`,
      genres: ['Sports'],
      isJtv: true,
    }, { origin: 'https://ltv.example' });
    assert.equal(deadCards.length, 0);

    // 2. Live HLS + ClearKey MPD -> Direct + Buffered + IN Proxy · Buffered cleanly grouped (zero ClearKey!)
    const jtvCards = await buildStreamCardsAsync({
      id: 'jtv:999',
      name: 'Test Sports',
      url: `http://127.0.0.1:${oPort}/ok.m3u8`,
      genres: ['Sports'],
      isJtv: true,
      altStreams: [{
        url: `http://127.0.0.1:${oPort}/ok.mpd`,
        clearKey: '00112233445566778899aabbccddeeff:00112233445566778899aabbccddeeff',
        headers: {},
        licUrl: '',
        sourceTag: '',
      }],
    }, { origin: 'https://ltv.example' });
    assert.equal(jtvCards.length, 3);
    assert(jtvCards[0].title.includes('Direct'));
    assert(jtvCards[1].title.includes('Buffered') && !jtvCards[1].title.includes('IN Proxy'));
    assert(jtvCards[2].title.includes('IN Proxy · Buffered'));
    assert(jtvCards.every((c) => !/ClearKey/i.test(c.title || '') && !c.url.includes('/dash-hls/')));
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.global = savedGlobal;
    proxyPool.POOL.in = savedIn;
    await new Promise((r) => pxSrv.close(r));
    await new Promise((r) => originSrv.close(r));
  }
});

test('sportsSources uses official upstream posters (never cncverse) and never injects JioTV+ cards', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, 'sports_sources.js'), 'utf8');
  assert(!src.includes('card.cncverse.dpdns.org'), 'must not use cncverse card generator');
  const { toSportsMetaPreview } = require('./sports_sources');
  const meta = toSportsMetaPreview({
    id: 'spt:lx-live:abc',
    sourceKey: 'lx-live',
    providerName: 'LivXow',
    title: 'NZ vs IND',
    eventName: 'ICC World Test Championship',
    sport: 'Cricket',
    statusLabel: 'Live Now',
    statusEmoji: '🔴',
    timeDisplay: '',
    poster: 'https://card.cncverse.dpdns.org/?title=ICC',
    fallbackLogo: 'https://img.sofascore.com/api/v1/unique-tournament/18833/image/dark',
  }, 'https://ltv.example');
  assert.equal(meta.poster, 'https://img.sofascore.com/api/v1/unique-tournament/18833/image/dark');
  assert(!/cncverse/i.test(meta.poster));
});

test('cardRenderer generates local PNG sports match cards and toSportsMetaPreview links /sports-card.png', async () => {
  const cardRenderer = require('./card_renderer');
  const { toSportsMetaPreview } = require('./sports_sources');
  const svg = cardRenderer.buildCardSvg({
    title: 'ICC World Test Championship',
    teamA: 'NZ',
    teamB: 'IND',
    time: 'NOV 28, 2026, 04:40 AM UTC',
    isLive: true,
    isEnded: false,
  }, '', '', '');
  assert(svg.includes('NZ'));
  assert(svg.includes('IND'));
  assert(svg.includes('VS'));
  assert(!/cncverse/i.test(svg));

  const png = await cardRenderer.renderSportsCardPng({
    title: 'ICC World Test Championship',
    teamA: 'NZ',
    teamB: 'IND',
    isLive: true,
    isEnded: false,
  }, 'test-nz-ind');
  assert(Buffer.isBuffer(png) && png.length > 5000);
  assert.deepEqual(png.slice(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const singlePng = await cardRenderer.renderSportsCardPng({
    title: 'Formula 1 Qatar Grand Prix',
    teamA: 'Formula 1',
    isLive: false,
    isEnded: false,
  }, 'test-f1');
  assert(Buffer.isBuffer(singlePng) && singlePng.length > 5000);

  const meta = toSportsMetaPreview({
    id: 'spt:lx-live:abc',
    sourceKey: 'lx-live',
    providerName: 'LivXow',
    title: 'NZ vs IND',
    eventName: 'ICC World Test Championship',
    sport: 'Cricket',
    statusLabel: 'Live Now',
    statusEmoji: '🔴',
    timeDisplay: 'Nov 28, 2026',
    cardQuery: 'title=ICC&teamA=NZ&teamB=IND&isLive=true&isEnded=false',
    fallbackLogo: 'https://img.sofascore.com/api/v1/unique-tournament/18833/image/dark',
  }, 'https://ltv.example');
  assert(meta.poster.startsWith('https://ltv.example/sports-card.png?'));
});

test('sportsSources matches accented clubs, abbreviations (HSV/QPR/Wolves/PSV/Formula 1), and M3U language prefixes cleanly', () => {
  const { sportsEventsMatch, mergeSportsCatalogPool } = require('./sports_sources');
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Football', title: 'HSV vs Bayern' },
    { id: '2', kind: 'live', sport: 'Football', title: 'Hamburger SV vs FC Bayern München' }
  ));
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Football', title: 'QPR vs Sheffield Utd' },
    { id: '2', kind: 'live', sport: 'Football', title: 'Queens Park Rangers vs Sheffield United' }
  ));
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Football', title: 'Lincoln vs Wolves' },
    { id: '2', kind: 'live', sport: 'Football', title: 'Lincoln City vs Wolverhampton' }
  ));
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Football', title: 'PSV vs GA Eagles' },
    { id: '2', kind: 'live', sport: 'Football', title: 'PSV Eindhoven vs Go Ahead Eagles' }
  ));
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Football', title: 'Málaga vs Athletic Club' },
    { id: '2', kind: 'live', sport: 'Football', title: 'ENG | Malaga vs Athletic Club' }
  ));
  assert(sportsEventsMatch(
    { id: '1', kind: 'live', sport: 'Motorsport', title: 'Formula 1' },
    { id: '2', kind: 'live', sport: 'Motorsport', title: 'Formula 1 Qatar Grand Prix' }
  ));

  const merged = mergeSportsCatalogPool([
    { id: 'm1', sourceKey: 'm3u-live', providerName: 'Fancode', kind: 'live', isLive: true, isEnded: false, sport: 'Football', title: 'Solo M3U' },
    { id: 'l1', sourceKey: 'lx-live', providerName: 'LivXow', kind: 'live', isLive: true, isEnded: false, sport: 'Football', title: 'HSV vs Bayern', cardQuery: 'q=1' },
    { id: 's1', sourceKey: 'sk-live', providerName: 'SKTech', kind: 'live', isLive: true, isEnded: false, sport: 'Football', title: 'Hamburger SV vs FC Bayern München' },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'HSV vs Bayern');
  assert.deepEqual(merged[0].matchedProviders, ['LivXow', 'SKTech']);
});

test('resolveTokenM3u8 returns newly added live HLS segments immediately and forwards custom headers on Sports Buffered cards', async () => {
  const http = require('http');
  segmentBuffer.clearCache();
  let seq = 1;
  let seenReferer = '';
  const srv = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      seenReferer = req.headers.referer || '';
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\n/live/sub.m3u8\n');
    }
    if (req.url === '/live/sub.m3u8') {
      seenReferer = req.headers.referer || '';
      const s = seq;
      const body = [
        '#EXTM3U',
        '#EXT-X-TARGETDURATION:4',
        `#EXT-X-MEDIA-SEQUENCE:${s}`,
        `#EXTINF:4,\n/live/seg_${s}.ts`,
        `#EXTINF:4,\n/live/seg_${s + 1}.ts`,
        `#EXTINF:4,\n/live/seg_${s + 2}.ts`,
      ].join('\n') + '\n';
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end(body);
    }
    if (req.url.startsWith('/live/seg_')) {
      seenReferer = req.headers.referer || '';
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from('TS-' + req.url));
    }
    if (req.url === '/geo-only.m3u8') {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('geo-blocked');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const base = `http://127.0.0.1:${port}`;
    const hdrs = { Referer: 'https://sports.example/', 'User-Agent': 'SportUA/1.0' };
    const hB64 = Buffer.from(JSON.stringify(hdrs), 'utf8').toString('base64url');

    // 1. Master playlist rewrites external variant sub-playlist to /ltv-token/sub with h=
    const masterRes = await proxyPool.resolveTokenM3u8(`${base}/master.m3u8`, {
      origin: 'https://ltv.example',
      preferIn: false,
      headers: hdrs,
      hB64,
      subEndpoint: '/ltv-token/sub',
      relaySegEndpoint: '/jtv-relay/seg',
      cacheSegEndpoint: '/seg-cache',
      cacheExternalSubs: true,
    });
    assert(masterRes.m3u8.includes('https://ltv.example/ltv-token/sub?'));
    assert(masterRes.m3u8.includes(`h=${hB64}`));
    assert.equal(seenReferer, 'https://sports.example/');

    // 2. Live media playlist adds new segment immediately (<300ms later, no 750ms/1800ms stale cache!)
    const r1 = await proxyPool.resolveTokenM3u8(`${base}/live/sub.m3u8`, {
      origin: 'https://ltv.example',
      preferIn: false,
      headers: hdrs,
      hB64,
      subEndpoint: '/ltv-token/sub',
      relaySegEndpoint: '/jtv-relay/seg',
      cacheSegEndpoint: '/seg-cache',
      cacheExternalSubs: true,
    });
    assert(r1.m3u8.includes('seg_3.ts'));
    assert(r1.m3u8.includes('/seg-cache?'));

    seq = 2; // live edge advances immediately!
    await new Promise((r) => setTimeout(r, 270));
    const t0 = Date.now();
    const r2 = await proxyPool.resolveTokenM3u8(`${base}/live/sub.m3u8`, {
      origin: 'https://ltv.example',
      preferIn: false,
      headers: hdrs,
      hB64,
      subEndpoint: '/ltv-token/sub',
      relaySegEndpoint: '/jtv-relay/seg',
      cacheSegEndpoint: '/seg-cache',
      cacheExternalSubs: true,
    });
    assert(r2.m3u8.includes('seg_4.ts'), 'Expected newly added live segment seg_4.ts immediately');
    assert(Date.now() - t0 < 300, 'Expected zero blocking prefetch delay on live playlist poll');

    // 3. Sports resolveSportsStreams pairs every Direct HLS stream with a Buffered card
    const st = sportsSources.getSportsState();
    const evId = 'spt:m3u-live:buf-test';
    const evObj = {
      id: evId,
      sourceKey: 'm3u-live',
      providerKey: 'm3u',
      providerName: 'Fancode',
      catalogName: 'Fancode',
      kind: 'live',
      ref: [],
      title: 'Team Alpha vs Team Beta',
      eventName: 'Test Cup',
      sport: 'Football',
      statusLabel: 'Live Now',
      statusEmoji: '🔴',
      isLive: true,
      isEnded: false,
      startMs: Date.now(),
      timeDisplay: '',
      poster: '',
      cardQuery: '',
      fallbackLogo: '',
      priority: 1,
      isSports: true,
      _streams: [{
        name: 'Team Alpha vs Team Beta',
        link: `${base}/live/sub.m3u8`,
        headers: hdrs,
      }],
    };
    const hadAll = st.all.slice();
    st.byId.set(evId, evObj);
    st.all.push(evObj);
    try {
      const cards = await sportsSources.resolveSportsStreams(evId, { origin: 'https://ltv.example' });
      assert.equal(cards.length, 2);
      assert.equal(cards[0].url, `${base}/live/sub.m3u8`);
      assert(cards[1].url.startsWith('https://ltv.example/ltv-token/sub?'));
      assert(cards[1].title.includes('• Buffered'));

      // 4. Geo-403 Sports HLS: without IN proxies -> Direct only; with working IN proxy -> [IN Proxy, Direct] (never /global-proxy/)
      const geoId = 'spt:m3u-live:geo-direct-test';
      const geoObj = Object.assign({}, evObj, {
        id: geoId,
        title: 'Fancode Team X vs Team Y',
        _streams: [{ name: 'SONYLIV [TEL]', link: `${base}/geo-only.m3u8`, headers: hdrs }],
      });
      st.byId.set(geoId, geoObj);
      st.all.push(geoObj);
      try {
        const gCards = await sportsSources.resolveSportsStreams(geoId, { origin: 'https://ltv.example' });
        assert.equal(gCards.length, 1);
        assert.equal(gCards[0].url, `${base}/geo-only.m3u8`);
        assert(gCards[0].title.includes('Telugu'));
        assert(!gCards.some((c) => c.url.includes('/in-proxy/') || c.url.includes('/global-proxy/') || c.url.includes('/ltv-token/')));

        const net = require('net');
        const geoOrigin = http.createServer((greq, gres) => {
          gres.writeHead(403);
          gres.end('geo');
        });
        const geoOriginIn = http.createServer((greq, gres) => {
          gres.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
          gres.end('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg1.ts\n');
        });
        await new Promise((r) => geoOrigin.listen(0, '127.0.0.1', r));
        await new Promise((r) => geoOriginIn.listen(0, '127.0.0.1', r));
        const gPort = geoOrigin.address().port;
        const gInPort = geoOriginIn.address().port;
        const inPxSrv = http.createServer((preq, pres) => { pres.writeHead(405); pres.end(); });
        inPxSrv.on('connect', (preq, clientSock, head) => {
          const up = net.connect(gInPort, '127.0.0.1', () => {
            clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head && head.length) up.write(head);
            up.pipe(clientSock);
            clientSock.pipe(up);
          });
          up.on('error', () => clientSock.destroy());
        });
        await new Promise((r) => inPxSrv.listen(0, '127.0.0.1', r));
        const inPxUrl = `http://127.0.0.1:${inPxSrv.address().port}`;
        const savedIn = proxyPool.POOL.in.slice();
        const savedLastIn = proxyPool.POOL.stats.lastInAt;
        proxyPool.POOL.in = [{ px: inPxUrl, ip: '127.0.0.1', ms: 50, loc: 'IN', ltvOk: true, jtvOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
        proxyPool.POOL.stats.lastInAt = Date.now();
        try {
          const inEvId = 'spt:m3u-live:geo-in-test';
          const inEvObj = Object.assign({}, evObj, {
            id: inEvId,
            title: 'SonyLIV Team A vs Team B',
            _streams: [{ name: 'SONYLIV [MAL]', link: `http://127.0.0.1:${gPort}/MAL/master.m3u8`, headers: hdrs }],
          });
          st.byId.set(inEvId, inEvObj);
          st.all.push(inEvObj);
          try {
            const inCards = await sportsSources.resolveSportsStreams(inEvId, { origin: 'https://ltv.example' });
            assert.equal(inCards.length, 2);
            assert(inCards[0].url.startsWith('https://ltv.example/in-proxy/hls?'));
            assert(inCards[0].title.includes('• IN Proxy · Buffered'));
            assert(inCards[0].title.includes('Malayalam'));
            assert.equal(inCards[1].url, `http://127.0.0.1:${gPort}/MAL/master.m3u8`);
            assert(!inCards.some((c) => c.url.includes('/global-proxy/')));
          } finally {
            st.byId.delete(inEvId);
          }
        } finally {
          proxyPool.POOL.in = savedIn;
          proxyPool.POOL.stats.lastInAt = savedLastIn;
          await new Promise((r) => inPxSrv.close(r));
          await new Promise((r) => geoOriginIn.close(r));
          await new Promise((r) => geoOrigin.close(r));
        }
      } finally {
        st.byId.delete(geoId);
      }

      // 5. ClownTV (!isJtv) never uses /in-proxy/ or /global-proxy/ on geo-403, and serves Direct + Buffered on healthy HLS
      const cGeo = await buildStreamCardsAsync({
        id: 'ltv:geo-clown',
        name: 'Geo Clown HD',
        genres: ['Bangladesh'],
        isJtv: false,
        url: `${base}/geo-only.m3u8`,
        headers: hdrs,
      }, { origin: 'https://ltv.example' });
      assert.equal(cGeo.length, 1);
      assert.equal(cGeo[0].url, `${base}/geo-only.m3u8`);
      assert(!cGeo.some((c) => c.url.includes('/in-proxy/') || c.url.includes('/global-proxy/')));

      const cOk = await buildStreamCardsAsync({
        id: 'ltv:ok-clown',
        name: 'Healthy Clown HD',
        genres: ['Bangladesh'],
        isJtv: false,
        url: `${base}/live/sub.m3u8`,
        headers: hdrs,
      }, { origin: 'https://ltv.example' });
      assert.equal(cOk.length, 2);
      assert.equal(cOk[0].url, `${base}/live/sub.m3u8`);
      assert(cOk[1].url.startsWith('https://ltv.example/ltv-token/sub?'));
      assert(cOk[1].title.includes('Buffered'));
    } finally {
      st.byId.delete(evId);
      st.all = hadAll;
    }
  } finally {
    segmentBuffer.clearCache();
    await new Promise((r) => srv.close(r));
  }
});

test('pickProxies avoids cloud/Akamai-blocked IPs on akamaized.net and geo-403 Sports MPDs emit IN Proxy · Buffered + Direct', async () => {
  const http = require('http');
  const net = require('net');
  assert.equal(proxyPool.isCloudDatacenterIp('20.235.56.94'), true);
  assert.equal(proxyPool.isCloudDatacenterIp('139.59.1.14'), true);
  assert.equal(proxyPool.isCloudDatacenterIp('49.207.177.65'), false);

  const savedIn = proxyPool.POOL.in;
  const savedLastIn = proxyPool.POOL.stats.lastInAt;
  try {
    proxyPool.POOL.in = [
      { px: 'http://20.235.56.94:8080', ip: '20.235.56.94', ms: 500, loc: 'IN', streamOk: true, akamaiBlocked: true, ok: 5, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'socks4://49.207.177.65:5678', ip: '49.207.177.65', ms: 1800, loc: 'IN', streamOk: true, akamaiBlocked: false, ok: 5, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'http://111.92.88.27:3128', ip: '111.92.88.27', ms: 900, loc: 'IN', streamOk: true, akamaiBlocked: false, ok: 5, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    proxyPool.POOL.stats.lastInAt = Date.now();
    const akPicks = proxyPool.pickProxies('in', 3, false, null, 'sonyeventsglobal.akamaized.net');
    assert.equal(akPicks.length, 2);
    assert(akPicks.every((p) => !p.akamaiBlocked), 'akamaized.net picks should skip akamaiBlocked cloud IPs when >=2 clean ISP proxies exist');

    const cfPicks = proxyPool.pickProxies('in', 3, false, null, 'd1iwj24qiokrul.cloudfront.net');
    assert.equal(cfPicks.length, 3, 'non-Akamai hosts can still use fast cloud proxies');

    // Mock geo-403 Sports MPD that returns 200 <MPD> through IN proxy
    const mpdXml = '<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT6S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="v1" bandwidth="2800000" height="1080"><SegmentTemplate media="seg-$Number$.m4s" initialization="init.mp4" timescale="1000" duration="2000" startNumber="1"/></Representation></AdaptationSet></Period></MPD>';
    const origin403 = http.createServer((req, res) => { res.writeHead(403); res.end('geo'); });
    const originIn = http.createServer((req, res) => {
      if (req.url.includes('/live.mpd')) {
        res.writeHead(200, { 'content-type': 'application/dash+xml' });
        return res.end(mpdXml);
      }
      res.writeHead(200); res.end('ok');
    });
    const inPxSrv = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    inPxSrv.on('connect', (req, clientSock, head) => {
      const [h, p] = req.url.split(':');
      const up = net.connect(Number(p) || 80, h, () => {
        clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) up.write(head);
        up.pipe(clientSock);
        clientSock.pipe(up);
      });
      up.on('error', () => clientSock.destroy());
    });
    await new Promise((r) => origin403.listen(0, '127.0.0.1', r));
    await new Promise((r) => originIn.listen(0, '127.0.0.1', r));
    await new Promise((r) => inPxSrv.listen(0, '127.0.0.1', r));
    const gPort = origin403.address().port;
    const iPort = originIn.address().port;
    const pPort = inPxSrv.address().port;

    proxyPool.POOL.in = [
      { px: `http://127.0.0.1:${pPort}`, ip: '111.92.88.27', ms: 100, loc: 'IN', streamOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    const st = sportsSources.getSportsState();
    const evId = 'spt:m3u-live:testgeompd';
    const realUrl = `http://127.0.0.1:${gPort}/live.mpd`;
    const origFetchViaIn = proxyPool.fetchViaInPool;
    // Redirect IN proxy MPD fetch to our IN-origin mock port while keeping direct probe on gPort (403)
    proxyPool.fetchViaInPool = async (u, hdrs, ms, opts) => origFetchViaIn(u.replace(`:${gPort}/`, `:${iPort}/`), hdrs, ms, opts);
    const evObj = {
      id: evId,
      ref: [],
      title: 'Geo MPD Test',
      sport: 'Cricket',
      kind: 'live',
      providerKey: 'm3u',
      providerName: 'LivXow',
      sourceKey: 'm3u-live',
      isLive: true,
      isSports: true,
      _streams: [{ name: 'ZEE ZEST (IND)', link: realUrl }],
    };
    const hadAll = st.all.slice();
    st.byId.set(evId, evObj);
    st.all.push(evObj);
    try {
      const cards = await sportsSources.resolveSportsStreams(evId, { origin: 'https://ltv.example' });
      assert.equal(cards.length, 2);
      assert(cards[0].url.startsWith('https://ltv.example/dash-hls/master.m3u8?'));
      assert(cards[0].url.includes('in=1'));
      assert(cards[0].title.includes('• IN Proxy · Buffered'));
      assert.equal(cards[1].url, realUrl);
    } finally {
      proxyPool.fetchViaInPool = origFetchViaIn;
      st.byId.delete(evId);
      st.all = hadAll;
      await new Promise((r) => inPxSrv.close(r));
      await new Promise((r) => originIn.close(r));
      await new Promise((r) => origin403.close(r));
    }
  } finally {
    proxyPool.POOL.in = savedIn;
    proxyPool.POOL.stats.lastInAt = savedLastIn;
  }
});

test('Sports stream cards are grouped by mode (never interleaved Direct/Buffered/Direct) and truncated proxy segments fail over cleanly', async () => {
  const http = require('http');
  const net = require('net');
  segmentBuffer.clearCache();

  // 1. Grouped card order across mixed Direct, Buffered, IN Proxy · Buffered, and geo-403 Direct feeds
  const okM3u = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg1.ts\n';
  const dirSrv = http.createServer((req, res) => {
    if (req.url.includes('/geo')) { res.writeHead(403); return res.end('geo'); }
    if (req.url.endsWith('.ts')) { res.writeHead(200, { 'content-type': 'video/mp2t' }); return res.end(Buffer.from('TSOK')); }
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    res.end(okM3u);
  });
  const inOrigin = http.createServer((req, res) => {
    if (req.url.includes('/trunc.ts')) {
      res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': '5000' });
      res.write(Buffer.alloc(200, 0x47));
      return res.destroy(); // premature truncated body!
    }
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    res.end(okM3u);
  });
  const goodOrigin = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': '2048' });
    res.end(Buffer.alloc(2048, 0x47));
  });
  const makeTunnel = (destPort, forceTrunc = false) => {
    const s = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    s.on('connect', (req, clientSock, head) => {
      const targetPort = forceTrunc ? inOrigin.address().port : destPort;
      const up = net.connect(targetPort, '127.0.0.1', () => {
        clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) up.write(head);
        up.pipe(clientSock);
        clientSock.pipe(up);
      });
      up.on('error', () => clientSock.destroy());
    });
    return s;
  };
  await new Promise((r) => dirSrv.listen(0, '127.0.0.1', r));
  await new Promise((r) => inOrigin.listen(0, '127.0.0.1', r));
  await new Promise((r) => goodOrigin.listen(0, '127.0.0.1', r));
  const badPx = makeTunnel(inOrigin.address().port, true);
  const goodPx = makeTunnel(goodOrigin.address().port, false);
  await new Promise((r) => badPx.listen(0, '127.0.0.1', r));
  await new Promise((r) => goodPx.listen(0, '127.0.0.1', r));

  const savedIn = proxyPool.POOL.in.slice();
  const savedLastIn = proxyPool.POOL.stats.lastInAt;
  const st = sportsSources.getSportsState();
  const hadAll = st.all.slice();
  const evId = 'spt:m3u-live:grouped-order-test';
  try {
    const badPxUrl = `http://127.0.0.1:${badPx.address().port}`;
    const goodPxUrl = `http://127.0.0.1:${goodPx.address().port}`;
    proxyPool.POOL.in = [
      { px: goodPxUrl, ip: '111.92.88.27', ms: 60, loc: 'IN', streamOk: true, ok: 5, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: badPxUrl, ip: '49.207.177.65', ms: 20, loc: 'IN', streamOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    proxyPool.POOL.stats.lastInAt = Date.now();

    const base = `http://127.0.0.1:${dirSrv.address().port}`;
    const evObj = {
      id: evId,
      ref: [],
      title: 'Group Order Match',
      sport: 'Cricket',
      kind: 'live',
      providerKey: 'm3u',
      providerName: 'LivXow',
      sourceKey: 'm3u-live',
      isLive: true,
      isSports: true,
      _streams: [
        { name: 'FEED A', link: `${base}/a.m3u8` },
        { name: 'SONYLIV ENG', link: `${base}/geo-a.m3u8` },
        { name: 'FEED B', link: `${base}/b.m3u8` },
        { name: 'SONYLIV HIN', link: `${base}/geo-b.m3u8` },
      ],
    };
    st.byId.set(evId, evObj);
    st.all.push(evObj);

    const cards = await sportsSources.resolveSportsStreams(evId, { origin: 'https://ltv.example' });
    const kindOf = (c) => /IN Proxy/.test(c.title) ? 'IN' : (/Buffered/.test(c.title) ? 'BUF' : (/geo-/.test(c.url) ? 'GEO_DIR' : 'DIR'));
    const kinds = cards.map(kindOf);
    assert.deepEqual(kinds, ['DIR', 'DIR', 'BUF', 'BUF', 'IN', 'IN', 'GEO_DIR', 'GEO_DIR']);

    // 2. Truncated Content-Length response on preferredPx automatically fails over to complete 2048B segment on backup proxy
    const seg = await proxyPool.fetchCachedHlsSegment(`http://127.0.0.1:${inOrigin.address().port}/trunc.ts`, {}, {
      useIn: true,
      preferredPx: badPxUrl,
      timeoutMs: 8000,
    });
    assert.equal(seg.buf.length, 2048);
    assert.equal(seg.px, goodPxUrl);
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.in = savedIn;
    proxyPool.POOL.stats.lastInAt = savedLastIn;
    st.byId.delete(evId);
    st.all = hadAll;
    await new Promise((r) => badPx.close(r));
    await new Promise((r) => goodPx.close(r));
    await new Promise((r) => goodOrigin.close(r));
    await new Promise((r) => inOrigin.close(r));
    await new Promise((r) => dirSrv.close(r));
  }
});

test('JioTV+ removes ClearKey everywhere, cross-merges Sony LIV Sports onto HLS, keeps Direct+Buffered+IN Proxy, and prioritizes slivOk proxies', async () => {
  const http = require('node:http');
  const { parseJtvPlaylist } = require('./server');
  segmentBuffer.clearCache();

  // 1. Cross-merge Sony LIV Sports 1 (ClearKey MPD) with Sony Sports Ten 1HD (HLS)
  const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="3372" group-title="Sports",Sony LIV Sports 1
#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:00112233445566778899aabbccddeeff
https://jiotvmblive.cdn.jio.com/bpk-tv/SonyLIV_Sports_1_MOB/WDVLive/index.mpd
#EXTINF:-1 tvg-id="sony-ten-1-hd" group-title="Sports",Sony Sports Ten 1HD
https://sliv.tgaadi.workers.dev/ten1hd.m3u8
#EXTINF:-1 tvg-id="sxcce_33613" group-title="Sports",SONY TEN 1 FHD
https://sxcce.dpdns.org/live/33613.m3u8
`;
  const parsed = parseJtvPlaylist(m3u);
  const sliv1 = parsed.byId.get('jtv:3372');
  assert(sliv1 && Array.isArray(sliv1.altStreams));
  assert(sliv1.altStreams.some((a) => a.url.includes('33613.m3u8')), 'Sony LIV Sports 1 must inherit SONY TEN 1 FHD HLS stream');
  assert(sliv1.altStreams.some((a) => a.url.includes('ten1hd.m3u8')), 'Sony LIV Sports 1 must inherit sliv.tgaadi HLS stream');

  // 2. MPD-only channel with ClearKey must NEVER emit "ClearKey" label anywhere
  const mpdOnlySrv = http.createServer((req, res) => {
    if (req.url === '/only.mpd') {
      res.writeHead(200, { 'content-type': 'application/dash+xml' });
      return res.end('<?xml version="1.0"?><MPD><Period><AdaptationSet mimeType="video/mp4"><Representation id="v1" width="1280" height="720" bandwidth="1800000"><SegmentTemplate initialization="/init.mp4" media="/seg-$Number$.m4s" timescale="1000" duration="2000" startNumber="1"/></Representation></AdaptationSet></Period></MPD>');
    }
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end(Buffer.from('ftyp'));
  });
  await new Promise((r) => mpdOnlySrv.listen(0, '127.0.0.1', r));
  const mPort = mpdOnlySrv.address().port;
  const savedIn = proxyPool.POOL.in.slice();
  try {
    proxyPool.POOL.in = [
      { px: 'http://49.207.10.1:8080', ip: '49.207.10.1', ms: 1200, loc: 'IN', streamOk: true, slivOk: false, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
      { px: 'socks4://111.92.88.27:1080', ip: '111.92.88.27', ms: 1400, loc: 'IN', streamOk: true, slivOk: true, ok: 2, fail: 0, cd: 0, verifiedAt: Date.now() },
    ];
    const mpdCards = await buildStreamCardsAsync({
      id: 'jtv:onlympd',
      name: 'MPD Only Test',
      url: `http://127.0.0.1:${mPort}/only.mpd`,
      clearKey: '00112233445566778899aabbccddeeff:00112233445566778899aabbccddeeff',
      genres: ['Entertainment'],
      isJtv: true,
    }, { origin: 'https://ltv.example' });
    assert.equal(mpdCards.length, 1);
    assert(mpdCards[0].title.includes('Buffered'));
    assert(!/ClearKey/i.test(mpdCards[0].title), 'ClearKey must never appear in stream title');

    // 3. pickProxies prefers slivOk proxies on sliv.tgaadi.workers.dev
    const slivPicks = proxyPool.pickProxies('in', 2, false, null, 'sliv.tgaadi.workers.dev');
    assert.equal(slivPicks[0].px, 'socks4://111.92.88.27:1080');
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.in = savedIn;
    await new Promise((r) => mpdOnlySrv.close(r));
  }
});

test('probeHlsStatus rejects HTML Access Denied variants, blocks alex4528/zee5, and prevents split Direct cards on JioTV+', async () => {
  const http = require('node:http');
  const { isBlockedDeadJtvUrl } = require('./server');
  segmentBuffer.clearCache();

  assert.equal(isBlockedDeadJtvUrl('https://alex4528.site/zee5/aaj-tak/manifest.m3u8'), true);

  const srv = http.createServer((req, res) => {
    if (req.url === '/z5_master.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n/z5_var.m3u8\n');
    }
    if (req.url === '/z5_var.m3u8') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY>Denied</BODY></HTML>');
    }
    if (req.url === '/sxcce.dpdns.org/live/99999.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\n/seg.ts\n');
    }
    if (req.url === '/geo.m3u8') {
      res.writeHead(403);
      return res.end('geo');
    }
    if (req.url === '/seg.ts') {
      res.writeHead(206, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const savedIn = proxyPool.POOL.in.slice();
  try {
    const htmlVar = await sportsSources.probeHlsStatus(`http://127.0.0.1:${port}/z5_master.m3u8`, {}, 1500);
    assert.equal(htmlVar.dead, true);
    assert.equal(htmlVar.isHtml, true);

    proxyPool.POOL.in = [{ px: 'http://103.1.2.3:8080', ip: '103.1.2.3', ms: 100, loc: 'IN', streamOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() }];
    const cards = await buildStreamCardsAsync({
      id: 'jtv:test-order',
      name: 'Test Order Channel',
      url: `http://127.0.0.1:${port}/sxcce.dpdns.org/live/99999.m3u8`,
      altStreams: [{ url: `http://127.0.0.1:${port}/geo.m3u8`, referer: '', ua: '', headers: {}, clearKey: '', licUrl: '', sourceTag: '' }],
      genres: ['News'],
      isJtv: true,
    }, { origin: 'https://ltv.example' });
    // Working Direct must appear at top, Buffered next, and NO geo-blocked Direct at bottom nor sxcce/live wrapped in /in-proxy/hls
    assert(cards.length >= 2);
    assert(cards[0].title.includes('Direct'));
    assert(cards[1].title.includes('Buffered'));
    assert(!cards.slice(1).some((c) => c.title.includes('Direct')), 'Direct must never appear again at the bottom');
    assert(!cards.some((c) => c.url.includes('/in-proxy/hls') && c.url.includes('sxcce.dpdns.org%2Flive')), 'sxcce/live must not be wrapped in /in-proxy/hls');
  } finally {
    segmentBuffer.clearCache();
    proxyPool.POOL.in = savedIn;
    await new Promise((r) => srv.close(r));
  }
});

test('Unified Sports catalogs, sport classification, /configure page, and dead-403 sports stream filtering work cleanly', async () => {
  const http = require('node:http');
  const { decodeAddonConfig, encodeAddonConfig, renderConfigureHtml } = require('./server');
  segmentBuffer.clearCache();

  // 1. Sport classification accuracy
  assert.equal(sportsSources.normalizeSportGenre('South Korea K League', 'Incheon vs Gangwon'), 'Football');
  assert.equal(sportsSources.normalizeSportGenre('Japan J League', 'Machida vs Tokyo Verdy'), 'Football');
  assert.equal(sportsSources.normalizeSportGenre('NHL Hockey', 'Seattle Kraken vs Edmonton Oilers'), 'Hockey');
  assert.equal(sportsSources.normalizeSportGenre('Nations Championship', 'Scotland vs Argentina'), 'Rugby');
  assert.equal(sportsSources.normalizeSportGenre('Golf PGA', 'BMW Australian PGA Championship'), 'Golf');
  assert.equal(sportsSources.normalizeSportGenre('OKTAGON 99', 'ARAS vs FLORES'), 'MMA / Boxing');
  assert.equal(sportsSources.normalizeSportGenre('Supercars', 'Supercars Championship 2026'), 'Motorsport');
  assert.equal(sportsSources.normalizeSportGenre('Sports', 'K-Baseball TV (KBO)'), 'Baseball');

  // 2. Non-sports junk filtered out of Free-Sports M3U
  const junkM3u = `#EXTM3U
#EXTINF:-1 group-title="Sports",Joel Osteen network
https://cdn.example/joel.m3u8
#EXTINF:-1 group-title="Sports",Goal TV
https://cdn.example/goaltv.m3u8
`;
  const parsedFeed = sportsSources.parseSportsM3uText(junkM3u, { tag: 'free-sports', provider: 'Free Sports' });
  assert.equal(parsedFeed.length, 1);
  assert.equal(parsedFeed[0].name, 'Goal TV');

  // 3. Unified sports catalogs merge across sources & filter by sport/highlights/channels
  const samplePool = [
    { id: 'spt:lx-live:c1', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', title: 'Arsenal vs Chelsea', eventName: 'EPL', sport: 'Football', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
    { id: 'spt:sk-live:c2', sourceKey: 'sk-live', providerKey: 'sk', providerName: 'SKTech', kind: 'live', title: 'Arsenal vs Chelsea', eventName: 'Premier League', sport: 'Football', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
    { id: 'spt:pz-live:c3', sourceKey: 'pz-live', providerKey: 'pz', providerName: 'PlayZTV', kind: 'live', title: 'NZ vs IND', eventName: 'T20I', sport: 'Cricket', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
    { id: 'spt:pf-hl:c4', sourceKey: 'pf-hl', providerKey: 'pf', providerName: 'PlayFy', kind: 'highlights', title: 'Real Madrid vs Barcelona', eventName: 'LaLiga', sport: 'Football', statusLabel: 'Highlights', statusEmoji: '✅', isLive: false },
    { id: 'spt:m3u-live:c5', sourceKey: 'm3u-live', providerKey: 'm3u', providerName: 'Willow', kind: 'live', title: 'Willow Cricket', eventName: 'Willow', sport: 'Cricket', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
  ];
  const footballList = sportsSources.filterUnifiedSportsCatalog('sports-football', samplePool, {});
  assert.equal(footballList.length, 2);
  assert.equal(footballList[0].title, 'Arsenal vs Chelsea');
  assert.deepEqual(footballList[0].matchedProviders, ['LivXow', 'SKTech']);
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-cricket', samplePool, {}).length, 2);
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-highlights', samplePool, {}).length, 1);
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-channels', samplePool, {}).length, 1);
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-all', samplePool, { excludeHighlights: true, excludeChannels: true }).length, 2);

  // Meta preview does not expose scraper names in genres
  const preview = sportsSources.toSportsMetaPreview(footballList[0], 'https://ltv.example');
  assert(!preview.genres.includes('LivXow') && !preview.genres.includes('SKTech'));
  assert(preview.genres.includes('Football') && preview.genres.includes('Multi-Source'));

  // 4. Configure HTML & encoded config manifest filtering (no separate per-provider catalogs)
  const cfgObj = { catalogs: ['sports-all', 'sports-football', 'sports-cricket'], excludeAdult: true, excludeHighlights: true };
  const enc = encodeAddonConfig(cfgObj);
  const dec = decodeAddonConfig(enc);
  assert.deepEqual(dec.catalogs, ['sports-all', 'sports-football', 'sports-cricket']);
  assert.equal(dec.excludeAdult, true);
  const customManifest = manifestJson('https://ltv.example', dec);
  assert.deepEqual(customManifest.catalogs.map((c) => c.id), ['sports-all', 'sports-football', 'sports-cricket']);
  const cfgHtml = renderConfigureHtml('https://ltv.example', dec);
  assert(cfgHtml.includes('Sports · All') && cfgHtml.includes('Sports · Football') && cfgHtml.includes('Sports · Cricket') && cfgHtml.includes('Sports · F1 &amp; Motorsport'));
  assert(cfgHtml.includes('1. Live TV Catalogs') && cfgHtml.includes('2. Sports Catalogs'));
  assert(!/LivXow Live Events|SKTech Live Events|PlayZTV Live Events|PlayFy Live Events|SportzX Live Events/.test(cfgHtml));

  // F1 genre filtering
  const f1Pool = [
    { id: 'spt:lx-live:f1', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', title: 'Formula 1', eventName: 'F1 GP', sport: 'Motorsport', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
    { id: 'spt:lx-live:mgp', sourceKey: 'lx-live', providerKey: 'lx', providerName: 'LivXow', kind: 'live', title: 'MotoGP', eventName: 'Valencia', sport: 'Motorsport', statusLabel: 'Live Now', statusEmoji: '🔴', isLive: true },
  ];
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-f1', f1Pool, { genre: 'F1' }).length, 1);
  assert.equal(sportsSources.filterUnifiedSportsCatalog('sports-all', f1Pool, { genre: 'F1' }).length, 1);

  // 5. resolveSportsStreams drops unplayable 403 Direct fallback cards when playable streams exist & dedups ?&.m3u
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/ok.m3u8')) {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.0,\n/seg.ts\n');
    }
    if (req.url === '/seg.ts') {
      res.writeHead(206, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    if (req.url === '/geo403.m3u8') {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const st = sportsSources.getSportsState();
  const evId = 'spt:m3u-live:dGVzdC11bmlmaWVk';
  const hadAll = st.all.slice();
  try {
    const evObj = {
      id: evId,
      sourceKey: 'm3u-live',
      providerKey: 'm3u',
      providerName: 'Fawasp',
      kind: 'live',
      sport: 'Football',
      title: 'Test Unified Match',
      statusLabel: 'Live Now',
      statusEmoji: '🔴',
      _streams: [
        { name: 'Working Feed', link: `http://127.0.0.1:${port}/ok.m3u8?` },
        { name: 'Dup Working Feed', link: `http://127.0.0.1:${port}/ok.m3u8?&.m3u` },
        { name: 'Dead Foreign 403', link: `http://127.0.0.1:${port}/geo403.m3u8` },
      ],
    };
    st.byId.set(evId, evObj);
    st.all.push(evObj);

    const cards = await sportsSources.resolveSportsStreams(evId, { origin: 'https://ltv.example' });
    assert.equal(cards.length, 2, 'Only Working Direct + Buffered cards (deduped ?&.m3u and dropped unplayable 403)');
    assert(!cards.some((c) => c.url.includes('geo403.m3u8')), 'Unplayable 403 without IN proxy must be dropped');
  } finally {
    segmentBuffer.clearCache();
    st.byId.delete(evId);
    st.all = hadAll;
    await new Promise((r) => srv.close(r));
  }
});

test('fetchCachedHlsSegment never caches #EXTM3U playlists, retries transient 502s, and prefetch warms -3 live-edge segment', async () => {
  const http = require('http');
  segmentBuffer.clearCache();
  let plHits = 0;
  let tsHits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === '/extless-audio') {
      plHits++;
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${plHits}\n#EXTINF:4,\n/s${plHits}.ts\n`);
    }
    if (req.url === '/flaky.ts') {
      tsHits++;
      if (tsHits === 1) {
        res.writeHead(502, { 'content-type': 'text/plain' });
        return res.end('bad gateway');
      }
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from([0x47, 0x40, 0x00, 0x10]));
    }
    if (req.url.startsWith('/seg-')) {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end(Buffer.from('TS:' + req.url));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const base = `http://127.0.0.1:${port}`;
    const p1 = await proxyPool.fetchCachedHlsSegment(`${base}/extless-audio`, {});
    const p2 = await proxyPool.fetchCachedHlsSegment(`${base}/extless-audio`, {});
    assert.equal(p1.buf.toString('utf8').includes('MEDIA-SEQUENCE:1'), true);
    assert.equal(p2.buf.toString('utf8').includes('MEDIA-SEQUENCE:2'), true, 'Extensionless #EXTM3U must never be frozen in SEG_CACHE');

    const flaky = await proxyPool.fetchCachedHlsSegment(`${base}/flaky.ts`, {});
    assert.equal(flaky.status, 200);
    assert.equal(tsHits, 2, 'Transient 502 must be retried automatically');

    const segUrls = [1, 2, 3, 4, 5].map((n) => `${base}/seg-${n}.ts`);
    await proxyPool.prefetchHlsPlaylistMedia({ segUrls, keyUrls: [] }, {}, { useIn: false });
    assert.equal(segmentBuffer.isCached(`hls|dir|${base}/seg-3.ts`), true, 'Live-edge -3 segment must be prefetched');
  } finally {
    segmentBuffer.clearCache();
    await new Promise((r) => srv.close(r));
  }
});

test('fetchViaPoolKind deduplicates proxy host:port in wave1 and allows wave2 on requireM3u 9500ms budget', async () => {
  const http = require('http');
  const net = require('net');
  const originSrv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    res.end('#EXTM3U\n#EXTINF:4,\nseg1.ts\n');
  });
  const okProxy = http.createServer((req, res) => { res.writeHead(405); res.end(); });
  okProxy.on('connect', (req, clientSock, head) => {
    const [host, port] = String(req.url || '').split(':');
    const up = net.connect(Number(port), host, () => {
      clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(clientSock);
      clientSock.pipe(up);
    });
    up.on('error', () => clientSock.destroy());
  });
  // Dead proxy on a distinct port that closes immediately
  const deadPort = await new Promise((resolve) => {
    const tmp = net.createServer();
    tmp.listen(0, '127.0.0.1', () => {
      const p = tmp.address().port;
      tmp.close(() => resolve(p));
    });
  });
  await new Promise((r) => originSrv.listen(0, '127.0.0.1', r));
  await new Promise((r) => okProxy.listen(0, '127.0.0.1', r));

  const savedIn = proxyPool.POOL.in.slice();
  const savedLastIn = proxyPool.POOL.stats.lastInAt;
  const okUrl = `http://127.0.0.1:${okProxy.address().port}`;
  // Put http + https entries for deadPort (2 entries, 1 host:port) + 4 more dead ports -> total 6 entries before okUrl so okUrl lands in wave2 if dupes were kept, or wave1 if deduped!
  const fakeDead = [0, 1, 2, 3, 4].map((i) => ({
    px: `http://127.0.0.1:${deadPort + i}`,
    ip: '127.0.0.1',
    ms: 10 + i,
    loc: 'IN',
    streamOk: true,
    ok: 10,
    fail: 0,
    cd: 0,
    verifiedAt: Date.now(),
  }));
  proxyPool.POOL.in = [
    fakeDead[0],
    { px: `https://127.0.0.1:${deadPort}`, ip: '127.0.0.1', ms: 12, loc: 'IN', streamOk: true, ok: 10, fail: 0, cd: 0, verifiedAt: Date.now() },
    fakeDead[1],
    fakeDead[2],
    fakeDead[3],
    fakeDead[4],
    { px: okUrl, ip: '127.0.0.1', ms: 200, loc: 'IN', streamOk: true, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() },
  ];
  proxyPool.POOL.stats.lastInAt = Date.now();
  try {
    const t0 = Date.now();
    const res = await proxyPool.fetchViaInPool(`http://127.0.0.1:${originSrv.address().port}/test.m3u8`, {}, 9500, {
      requireM3u: true,
      hedgeCount: 5,
    });
    assert.equal(res.status, 200);
    assert(res.body.toString('utf8').includes('#EXTM3U'));
    assert(Date.now() - t0 < 5000, 'Wave 1/2 failover must finish well under 5s instead of hanging 9.5s');
  } finally {
    proxyPool.POOL.in = savedIn;
    proxyPool.POOL.stats.lastInAt = savedLastIn;
    await new Promise((r) => originSrv.close(r));
    await new Promise((r) => okProxy.close(r));
  }
});

test('Master playlists preserve all quality options while putting highest quality first, deduplicating rungs, and normalizing ABR BANDWIDTH', () => {
  const invertedMaster = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=96000,CODECS="mp4a.40.2"',
    'audio_only.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=278080,AVERAGE-BANDWIDTH=272800,CODECS="avc1.42c00d,mp4a.40.2",RESOLUTION=320x180',
    'low_180.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3572800,AVERAGE-BANDWIDTH=3440800,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720',
    'mid_720.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3502400,AVERAGE-BANDWIDTH=3370400,CODECS="avc1.4d4028,mp4a.40.2",RESOLUTION=1920x1080',
    'top_1080.m3u8',
  ].join('\n');

  const meta = proxyPool.extractPlaylistMeta(invertedMaster, 'https://cdn.example/live/master.m3u8');
  assert.equal(meta.topSubUrl, 'https://cdn.example/live/top_1080.m3u8');
  assert.equal(meta.secondSubUrl, 'https://cdn.example/live/mid_720.m3u8');

  const rwGeo = proxyPool.rewriteInGeoPlaylist(invertedMaster, 'https://cdn.example/live/master.m3u8', {
    origin: 'https://ltv.example',
    px: 'http://103.1.2.3:8080',
  });
  const infs = rwGeo.split('\n').filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
  assert.equal(infs.length, 3, 'Audio-only fallback stripped while all 3 video qualities stay in player menu');
  assert(infs[0].includes('RESOLUTION=1920x1080'), '1080p must come first');
  assert(infs[1].includes('RESOLUTION=1280x720'), '720p must come second');
  assert(infs[2].includes('RESOLUTION=320x180'), '180p must come last');
  const bws = infs.map((l) => Number((l.match(/BANDWIDTH=(\d+)/) || [])[1]));
  assert(bws[0] <= 2400000 && bws[0] > bws[1] && bws[1] > bws[2], `Monotonic ABR bandwidths expected, got ${bws}`);

  const rwTok = proxyPool.rewriteTokenPlaylist(invertedMaster, 'https://sxcce.dpdns.org/live/master.m3u8', {
    origin: 'https://ltv.example',
    subEndpoint: '/ltv-token/sub',
    relaySegEndpoint: '/jtv-relay/seg',
    cacheSegEndpoint: '/seg-cache',
    directOk: true,
    cacheExternalSubs: true,
  });
  const tokInfs = rwTok.split('\n').filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
  assert.equal(tokInfs.length, 3);
  assert(tokInfs[0].includes('RESOLUTION=1920x1080'));

  const parsedDash = {
    isDynamic: true,
    defaultKid: '',
    allKids: [],
    audioReps: [{ id: 'a0', bandwidth: 128000, codecs: 'mp4a.40.2', lang: 'en', kid: '', segments: [] }],
    videoReps: [
      { id: 'v1080', bandwidth: 8200000, width: 1920, height: 1080, codecs: 'avc1.640028', kid: '', segments: [] },
      { id: 'v720a', bandwidth: 4200000, width: 1280, height: 720, codecs: 'avc1.64001F', kid: '', segments: [] },
      { id: 'v720b', bandwidth: 2100000, width: 1280, height: 720, codecs: 'avc1.64001F', kid: '', segments: [] },
      { id: 'v576', bandwidth: 1400000, width: 1024, height: 576, codecs: 'avc1.64001F', kid: '', segments: [] },
      { id: 'v480', bandwidth: 850000, width: 854, height: 480, codecs: 'avc1.64001E', kid: '', segments: [] },
    ],
  };
  const dashMaster = dashHls.buildMasterM3u8(parsedDash, 'https://ltv.example', { uB64: 'dGVzdA', kParam: '', hParam: '' });
  const dashInfs = dashMaster.split('\n').filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
  assert.equal(dashInfs.length, 4, 'Duplicate 720p rung deduplicated, keeping 1080/720/576/480');
  assert(dashInfs[0].includes('BANDWIDTH=2400000,RESOLUTION=1920x1080'));
  assert(dashInfs[1].includes('BANDWIDTH=1650000,RESOLUTION=1280x720'));
  assert(dashInfs[2].includes('RESOLUTION=1024x576'));
  assert(dashInfs[3].includes('RESOLUTION=854x480'));
});

test('Sports probeHlsStatus detects TS H.264 resolution (avoiding Auto), rejects <0.15s loop stubs, and ranks Buffered above multi-variant Direct', async () => {
  const http = require('node:http');
  // Real 360p H.264 SPS NAL unit (67 4d 40 1e a9 18 14 05 ff 2e 02 20 00) inside TS packet
  const spsChunk = Buffer.concat([
    Buffer.from([0x47, 0x41, 0x00, 0x10, 0x00, 0x00, 0x01, 0xe0, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x01]),
    Buffer.from('674d401ea9181405ff2e02200000', 'hex'),
  ]);
  const dim = sportsSources.parseTsH264Resolution(spsChunk);
  assert.deepEqual(dim, { w: 640, h: 360 });

  const srv = http.createServer((req, res) => {
    if (req.url === '/single_sps.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6.0,\n/sps.ts\n');
    }
    if (req.url === '/sps.ts') {
      res.writeHead(206, { 'content-type': 'video/mp2t' });
      return res.end(spsChunk);
    }
    if (req.url === '/dead_loop.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:0.023,\n/a.ts\n#EXTINF:0.020,\n/b.ts\n');
    }
    if (req.url === '/multi.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=853x480\n/low.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=1280x720\n/hd.m3u8\n');
    }
    if (req.url === '/hd.m3u8' || req.url === '/low.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.0,\n/sps.ts\n');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const spsSt = await sportsSources.probeHlsStatus(`${base}/single_sps.m3u8`, {}, 1500);
    assert.equal(spsSt.ok, true);
    assert.equal(spsSt.q, '360', 'Media playlist without RESOLUTION tag must extract quality from H.264 SPS');

    const loopSt = await sportsSources.probeHlsStatus(`${base}/dead_loop.m3u8`, {}, 1500);
    assert.equal(loopSt.dead, true, '0.02s offline loop playlists must be rejected as dead');

    const st = sportsSources.getSportsState();
    const evId = 'spt:m3u-live:multi-master-order';
    const evObj = {
      id: evId,
      sourceKey: 'm3u-live',
      providerKey: 'm3u',
      providerName: 'Fawasp',
      catalogName: 'Sports',
      kind: 'live',
      ref: [],
      title: 'Formula 1 Test',
      eventName: 'F1',
      sport: 'Motorsport',
      statusLabel: 'Live Now',
      statusEmoji: '🔴',
      isLive: true,
      isEnded: false,
      startMs: Date.now(),
      timeDisplay: '',
      poster: '',
      cardQuery: '',
      fallbackLogo: '',
      priority: 1,
      isSports: true,
      _streams: [{ name: 'SKY F1', link: `${base}/multi.m3u8` }],
    };
    st.byId.set(evId, evObj);
    const hadAll = st.all.slice();
    st.all.push(evObj);
    try {
      const cards = await sportsSources.resolveSportsStreams(evId, { origin: 'https://ltv.example' });
      assert.equal(cards.length, 2);
      assert(cards[0].url.startsWith('https://ltv.example/ltv-token/sub?'), 'Multi-variant master must rank stabilized Buffered above raw Direct');
      assert(cards[0].title.includes('• Buffered'));
      assert.equal(cards[1].url, `${base}/multi.m3u8`);
    } finally {
      st.byId.delete(evId);
      st.all = hadAll;
    }
  } finally {
    await new Promise((r) => srv.close(r));
  }
});










test('HTTP /sports-card.png route serves valid PNG and /_health exposes sports diagnostics', async () => {
  const http = require('node:http');
  const { handleHttpRequest } = require('./server');
  const srv = http.createServer(handleHttpRequest);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  try {
    const r = await fetch(`http://127.0.0.1:${port}/sports-card.png?title=IPL&teamA=MI&teamB=CSK&isLive=true&isEnded=false`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    const buf = Buffer.from(await r.arrayBuffer());
    assert(buf.length > 5000);
    assert.deepEqual(buf.slice(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const hr = await fetch(`http://127.0.0.1:${port}/_health`);
    assert.equal(hr.status, 200);
    const hj = await hr.json();
    assert.equal(hj.version, '1.5.1');
    assert.equal(typeof hj.sportsCatalogs, 'number');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test.after(() => {
  try { require('node:http').globalAgent.destroy(); } catch (_) {}
  try { require('node:https').globalAgent.destroy(); } catch (_) {}
});
