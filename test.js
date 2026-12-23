'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { server, ep, jp, manifestJson } = require('./server');

async function reqJson(base, p) {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, body: await r.json() };
}

async function main() {
  const srv = http.createServer(server.listeners('request')[0]);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  let passed = 0;

  try {
    // 1. Health & Dokku CHECKS compatibility ("200" substring required)
    const h = await fetch(`${base}/_health`);
    const hTxt = await h.text();
    assert.equal(h.status, 200);
    assert.ok(hTxt.includes('200'), 'health body must contain 200');
    const hj = JSON.parse(hTxt);
    assert.equal(hj.ok, 1);
    console.log('[PASS] /_health:', hj.version, 'epCats=', hj.epCategories, 'jpCats=', hj.jpCategories);
    passed++;

    // 2. Manifest exposes Eporner + JustPorn, no ClownTV/JioTV+/Sports
    const man = await reqJson(base, '/manifest.json');
    assert.equal(man.status, 200);
    assert.deepEqual(man.body.idPrefixes, ['ep', 'jp']);
    assert.deepEqual(man.body.catalogs.map((c) => c.id), ['eporner', 'justporn']);
    assert.ok(man.body.behaviorHints.adult === true);
    assert.ok(man.body.catalogs[0].extra[0].options.length >= 35);
    assert.ok(man.body.catalogs[1].extra[0].options.length >= 35);
    console.log('[PASS] /manifest.json epCats=', man.body.catalogs[0].extra[0].options.length, 'jpCats=', man.body.catalogs[1].extra[0].options.length);
    passed++;

    // 3. Eporner catalog, genre, search, pagination, meta, stream
    const epLatest = await reqJson(base, '/catalog/movie/eporner.json');
    assert.ok(epLatest.body.metas.length >= 10);
    const epFirst = epLatest.body.metas[0];
    assert.ok(epFirst.id.startsWith('ep:'));

    const epCat = await reqJson(base, '/catalog/movie/eporner/genre=4K%20UHD.json');
    assert.ok(epCat.body.metas.length >= 10);

    const epSrch = await reqJson(base, '/catalog/movie/eporner/search=asian.json');
    assert.ok(epSrch.body.metas.length >= 10);

    const epMeta = await reqJson(base, `/meta/movie/${encodeURIComponent(epFirst.id)}.json`);
    assert.ok(epMeta.body.meta && epMeta.body.meta.name);

    const epStrm = await reqJson(base, `/stream/movie/${encodeURIComponent(epFirst.id)}.json`);
    assert.ok(epStrm.body.streams.length >= 2);
    assert.ok(epStrm.body.streams.some((s) => /^https:\/\/.+\.eporner\.com\//i.test(s.url)));
    const epMp4 = epStrm.body.streams.find((s) => s._srv === 'MP4' && /^https:\/\//i.test(s.url));
    if (epMp4) {
      const epRange = await fetch(epMp4.url, { headers: { Range: 'bytes=102400-103423' } });
      assert.equal(epRange.status, 206);
      assert.match(epRange.headers.get('content-range') || '', /^bytes 102400-103423\/\d+/i);
      await epRange.body?.cancel();
    }
    console.log('[PASS] Eporner E2E + seek:', epFirst.id, 'streams=', epStrm.body.streams.length);
    passed++;

    // 4. JustPorn catalog, 4K category, search, pagination, meta, stream, AND live /jp-play 206 MP4 Range playback
    const jpLatest = await reqJson(base, '/catalog/movie/justporn.json');
    assert.ok(jpLatest.body.metas.length >= 20, `expected >=20 jp latest, got ${jpLatest.body.metas.length}`);
    const jpFirst = jpLatest.body.metas[0];
    assert.ok(jpFirst.id.startsWith('jp:'));
    assert.ok(jpFirst.poster);

    const jpPage2 = await reqJson(base, '/catalog/movie/justporn/skip=36.json');
    assert.ok(jpPage2.body.metas.length >= 15);
    assert.notEqual(jpPage2.body.metas[0].id, jpFirst.id);

    const jp4k = await reqJson(base, '/catalog/movie/justporn/genre=4K%20UHD.json');
    assert.ok(jp4k.body.metas.length >= 10);
    const jp4kId = jp4k.body.metas[0].id;

    const jpSrch = await reqJson(base, '/catalog/movie/justporn/search=asian.json');
    assert.ok(jpSrch.body.metas.length >= 10);

    const jpMeta = await reqJson(base, `/meta/movie/${encodeURIComponent(jp4kId)}.json`);
    assert.ok(jpMeta.body.meta && jpMeta.body.meta.name && jpMeta.body.meta.poster);

    const jpStrm = await reqJson(base, `/stream/movie/${encodeURIComponent(jp4kId)}.json`);
    assert.ok(jpStrm.body.streams.length >= 2, `expected >=2 jp streams, got ${jpStrm.body.streams.length}`);
    assert.ok(jpStrm.body.streams.some((s) => s.url.includes('/jp-play?t=')));
    assert.ok(!jpStrm.body.streams.some((s) => s.url.includes('.mp4?t=')));

    const playRes = await fetch(jpStrm.body.streams[0].url, { headers: { Range: 'bytes=500000-501023' } });
    assert.equal(playRes.status, 206, `expected 206 Range on /jp-play, got ${playRes.status}`);
    assert.match(playRes.headers.get('content-type') || '', /^video\/mp4/i);
    assert.match(playRes.headers.get('content-range') || '', /^bytes 500000-501023\/\d+/i);
    const crTotal = Number((/\/(\d+)$/.exec(playRes.headers.get('content-range') || '') || [])[1] || 0);
    assert.ok(crTotal > 150000 && crTotal !== 46010, `unexpected ip-limit total size ${crTotal}`);
    const buf = Buffer.from(await playRes.arrayBuffer());
    assert.equal(buf.length, 1024);
    console.log('[PASS] JustPorn E2E + 206 Range:', jp4kId, 'streams=', jpStrm.body.streams.length, 'top=', jpStrm.body.streams[0].name, 'cr=', playRes.headers.get('content-range'));
    passed++;

    // 5. Token tampering rejected
    const badEp = await fetch(`${base}/ep-play?t=bad.token`);
    const badJp = await fetch(`${base}/jp-play?t=bad.token`);
    assert.equal(badEp.status, 400);
    assert.equal(badJp.status, 400);
    assert.equal(ep.verifyEpToken('bad.token'), null);
    assert.equal(jp.verifyJpToken('bad.token'), null);
    console.log('[PASS] Signed token guards');
    passed++;

    console.log(`\nALL ${passed} LIVE-TV TESTS PASSED`);
  } finally {
    srv.close();
  }
}

main().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
