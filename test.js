'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { server, ep, manifestJson, renderConfigureHtml, getPublicBaseUrl } = require('./server');

test('syntax check all JS files', () => {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    execFileSync(process.execPath, ['--check', path.join(__dirname, f)], { stdio: 'pipe' });
  }
});

test('ClownTV, JioTV+, and Sports are completely removed', () => {
  const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  assert.ok(!/clowntv|jiotv|jtv:|spt:|sports-all|sports-card\.png/i.test(src), 'server.js must have zero ClownTV/JioTV+/Sports references');
  assert.ok(!fs.existsSync(path.join(__dirname, 'sports_sources.js')), 'sports_sources.js must be removed');
  assert.ok(!fs.existsSync(path.join(__dirname, 'clowntv_sports_mapper.js')), 'clowntv_sports_mapper.js must be removed');
});

test('manifestJson exposes Eporner catalog, meta, and stream resources cleanly', () => {
  const m = manifestJson('https://ep.example');
  assert.strictEqual(m.id, 'community.eporner.addon');
  assert.deepStrictEqual(m.types, ['movie']);
  assert.deepStrictEqual(m.idPrefixes, ['ep']);
  assert.strictEqual(m.catalogs.length, 1);
  assert.strictEqual(m.catalogs[0].id, 'eporner');
  assert.strictEqual(m.catalogs[0].type, 'movie');
  assert.ok(m.catalogs[0].extra.some((e) => e.name === 'genre' && e.isRequired === false && Array.isArray(e.options) && e.options.length >= 20));
  assert.ok(m.catalogs[0].extra.some((e) => e.name === 'search' && e.isRequired === false));
  assert.ok(m.catalogs[0].extra.some((e) => e.name === 'skip' && e.isRequired === false));
  assert.ok(!m.catalogs[0].extra.find((e) => e.name === 'genre').options.some((o) => o.includes('/')));
});

test('hexHashToBase36 converts 32-char Eporner hex hash into 4 base36 chunks', () => {
  const b36 = ep.hexHashToBase36('0123456789abcdef0123456789abcdef');
  assert.strictEqual(b36.length > 10, true);
  assert.strictEqual(ep.hexHashToBase36('bad'), '');
});

test('signEpToken / verifyEpToken roundtrip & tamper rejection', () => {
  const tok = ep.signEpToken({ u: 'https://cdn.example/video.mp4', k: 'mp4', r: 'https://www.eporner.com/' });
  const dec = ep.verifyEpToken(tok);
  assert.strictEqual(dec.u, 'https://cdn.example/video.mp4');
  assert.strictEqual(dec.k, 'mp4');
  assert.strictEqual(ep.verifyEpToken(tok.slice(0, -1) + (tok.endsWith('a') ? 'b' : 'a')), null);
});

test('rewriteEpM3u8 rewrites variant playlists, segments, and key URIs via /ep-play/', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",URI="audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080',
    '1080p/index.m3u8?ip=1.2.3.4',
  ].join('\n');
  const rw = ep.rewriteEpM3u8(master, 'https://cdn.eporner.com/hls/v1/master.m3u8', 'https://addon.example');
  assert.ok(rw.includes('https://addon.example/ep-play/pl.m3u8?t='));
  assert.ok(!rw.includes('1080p/index.m3u8'));

  const media = ['#EXTM3U', '#EXTINF:6.0,', 'seg-001.ts?hash=abc'].join('\n');
  const rwMedia = ep.rewriteEpM3u8(media, 'https://cdn.eporner.com/hls/v1/1080p/index.m3u8', 'https://addon.example');
  assert.ok(rwMedia.includes('https://addon.example/ep-play/seg.ts?t='));
});

test('parseCategoryHtmlCards extracts Eporner cards from category HTML', () => {
  const html = `
    <div class="mb" data-id="19267790" id="vf19267790">
      <div class="mbimg"><div class="mbcontent">
        <a href="/video-GUadzX6RrsX/cheat-day/"><img src="https://static.eporner.com/12_240.jpg" alt="Cheat Day" /></a>
        <div class="mvhdico"><span>1080p</span></div>
      </div></div>
      <div class="mbunder">
        <p class="mbtit"><a href="/video-GUadzX6RrsX/cheat-day/">Cheat Day</a></p>
        <p class="mbstats"><span class="mbtim">45:10</span><span class="mbrate">96%</span><span class="mbvie">12,345</span></p>
      </div>
    </div>
  `;
  const cards = ep.parseCategoryHtmlCards(html);
  assert.strictEqual(cards.length, 1);
  assert.strictEqual(cards[0].id, 'ep:GUadzX6RrsX');
  assert.strictEqual(cards[0].name, 'Cheat Day');
  assert.strictEqual(cards[0].imdbRating, '9.6');
  assert.strictEqual(cards[0].runtime, '45:10');
});

test('parseMetaFromVideoHtml parses metadata cleanly', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Sample Title - EPORNER" />
        <meta property="og:image" content="https://static.eporner.com/poster.jpg" />
        <meta name="description" content="Desc text" />
        <script>{"duration":"PT12M30S","ratingValue":"92","uploadDate":"2026-08-01"}</script>
      </head>
      <body><h1>Sample Title</h1><a href="/cat/japanese/">Japanese</a></body>
    </html>
  `;
  const m = ep.parseMetaFromVideoHtml(html, 'abc123', 'https://www.eporner.com/video-abc123/');
  assert.strictEqual(m.id, 'ep:abc123');
  assert.strictEqual(m.name, 'Sample Title');
  assert.strictEqual(m.runtime, '12:30');
  assert.strictEqual(m.imdbRating, '9.2');
  assert.strictEqual(m.releaseInfo, '2026');
  assert.deepStrictEqual(m.genres, ['Japanese']);
});

test('HTTP server responds on /_health, /manifest.json, /configure, and /ep-play validation', async () => {
  const srv = http.createServer(require('./server').handleHttpRequest);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const h = await fetch(`${base}/_health`).then((r) => r.json());
    assert.strictEqual(h.ok, 1);
    assert.strictEqual(h.name, 'eporner');
    const man = await fetch(`${base}/manifest.json`).then((r) => r.json());
    assert.strictEqual(man.catalogs[0].id, 'eporner');
    const bad = await fetch(`${base}/ep-play/video.mp4?t=bad`);
    assert.strictEqual(bad.status, 400);
    const cfg = await fetch(`${base}/configure`).then((r) => r.text());
    assert.ok(cfg.includes('Eporner (18+)'));
  } finally {
    srv.close();
  }
});
