'use strict';
const net = require('net');
const tls = require('tls');
const dns = require('dns');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { URL } = require('url');
const segmentBuffer = require('./segment_buffer');

const CACHE_FILE = path.join(__dirname, 'proxy_pool_cache.json');
const DAEMON_PID_FILE = path.join(__dirname, '.pool_daemon.pid');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const JTV_UA = 'OTT Navigator/1.7.1.4 (Linux;Android 13; en; 1fin92n)';
const DIRECT_HTTP_AGENT = new http.Agent({ keepAlive: true, maxSockets: 64, keepAliveMsecs: 15000 });
const DIRECT_HTTPS_AGENT = new https.Agent({ keepAlive: true, maxSockets: 64, keepAliveMsecs: 15000 });

// Tier-ordered Global lists (freshly re-validated 2026 sources first)
const GLOBAL_LISTS = [
  ['raw', 'https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/http.txt'],
  ['s5', 'https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks5.txt'],
  ['s4', 'https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks4.txt'],
  ['raw', 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/all/data.txt'],
  ['raw', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=http&proxy_format=ipport&format=text&timeout=2500&supports_https=true'],
  ['raw', 'https://raw.githubusercontent.com/litportnet/free-proxy-list/live/proxies/http.txt'],
  ['s5', 'https://raw.githubusercontent.com/litportnet/free-proxy-list/live/proxies/socks5.txt'],
  ['raw', 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt'],
  ['s5', 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt'],
  ['s4', 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt'],
  ['raw', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'],
  ['s4', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt'],
  ['s5', 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt'],
  ['raw', 'https://vakhov.github.io/fresh-proxy-list/http.txt'],
  ['s4', 'https://vakhov.github.io/fresh-proxy-list/socks4.txt'],
  ['s5', 'https://vakhov.github.io/fresh-proxy-list/socks5.txt'],
  ['raw', 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt'],
  ['s4', 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS4_RAW.txt'],
  ['s5', 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt'],
  ['raw', 'https://raw.githubusercontent.com/prxchk/proxy-list/main/http.txt'],
  ['s4', 'https://raw.githubusercontent.com/prxchk/proxy-list/main/socks4.txt'],
  ['s5', 'https://raw.githubusercontent.com/prxchk/proxy-list/main/socks5.txt'],
  ['raw', 'https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/all.txt'],
  ['raw', 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/all-proxies.txt'],
  ['raw', 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.txt'],
  ['fpl', 'https://free-proxy-list.net/'],
];

// Tier-ordered IN lists (verified 2026 live sources; dead 429/empty sources removed)
const IN_LISTS = [
  ['hproxy_in', 'https://hproxy.com/api/proxy-list?format=json&country=IN'],
  ['proxmint_all_json', 'https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/all.json'],
  ['proxmint_api_in', 'https://proxmint.com/api/free-proxies?country=IN&format=txt'],
  ['ps_gh_in_json', 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/countries/in/data.json'],
  ['ps_gh_in_txt', 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/countries/in/data.txt'],
  ['ps_http', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=http&proxy_format=protocolipport&format=text&timeout=10000&country=in'],
  ['ps_https', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=https&proxy_format=protocolipport&format=text&timeout=10000&country=in'],
  ['ps_s5', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=socks5&proxy_format=protocolipport&format=text&timeout=10000&country=in'],
  ['ps_s4', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=socks4&proxy_format=protocolipport&format=text&timeout=10000&country=in'],
  ['ps_in_all', 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&country=in&proxy_format=protocolipport&format=text&timeout=5000'],
  ['gfpcom_in', 'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=all&timeout=10000&country=IN&ssl=all&anonymity=all'],
  ['hproxy_in_txt', 'https://raw.githubusercontent.com/hproxy-com/free-proxy-list/main/by-country/IN.txt'],
  ['databay_in_http', 'https://raw.githubusercontent.com/databay-labs/free-proxy-list/master/by-country/in/http.txt'],
  ['databay_in_s4', 'https://raw.githubusercontent.com/databay-labs/free-proxy-list/master/by-country/in/socks4.txt'],
  ['databay_in_s5', 'https://raw.githubusercontent.com/databay-labs/free-proxy-list/master/by-country/in/socks5.txt'],
  ['thordata_in', 'https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/by-country/IN.txt'],
  ['thordata_json', 'https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/json/all.json'],
  ['gn_in', 'https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc&country=IN'],
  ['vakhov_in', 'https://vakhov.github.io/fresh-proxy-list/proxylist.json'],
  ['hideip_http', 'https://raw.githubusercontent.com/zloi-user/hideip.me/main/http.txt'],
  ['hideip_https', 'https://raw.githubusercontent.com/zloi-user/hideip.me/main/https.txt'],
  ['hideip_s4', 'https://raw.githubusercontent.com/zloi-user/hideip.me/main/socks4.txt'],
  ['hideip_s5', 'https://raw.githubusercontent.com/zloi-user/hideip.me/main/socks5.txt'],
  ['spys_me', 'https://spys.me/proxy.txt'],
  ['sunny_http', 'https://sunny9577.github.io/proxy-scraper/generated/http_proxies.txt'],
  ['fpl_in', 'https://free-proxy-list.net/'],
  ['ssl_in', 'https://www.sslproxies.org/'],
  ['socks_in', 'https://www.socks-proxy.net/'],
  ['pf_in_json', 'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/countries/IN/data.json'],
  ['pf_in', 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/IN/data.txt'],
  ['pf_in_raw', 'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/countries/IN/data.txt'],
  ['pf_json', 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.json'],
];

const POOL = {
  global: [], // { px, ms, ok, att, fail, cd, verifiedAt, lastOkAt }
  in: [],     // { px, ip, ms, loc, jtvOk, jtvDashOk, slivOk, ltvOk, streamOk, akamaiOk, akamaiBlocked, ok, att, fail, cd, verifiedAt, lastOkAt }
  stats: {
    globalHarvested: 0,
    globalTested: 0,
    inHarvested: 0,
    inTested: 0,
    tokenDirectOk: 0,
    tokenRelayFallback: 0,
    tokenErr: 0,
    prunedIn: 0,
    prunedGlobal: 0,
    subnetBans: 0,
    daemonPid: 0,
    lastGlobalAt: 0,
    lastInAt: 0,
    refreshingGlobal: false,
    refreshingIn: false,
  },
};

// --- Vidy-style Multi-Node Controls: Concurrency Locks, Socket Gate, Subnet Diversity, Yield/Quota Ledger ---
const POOL_GATE_MAX = Math.max(16, Number(process.env.LTV_POOL_GATE || 56));
let POOL_GATE_NOW = 0;
let LAST_USER_TRAFFIC_AT = 0;
let INFLIGHT_USER_REQUESTS = 0;

function markUserTraffic(delta = 0) {
  LAST_USER_TRAFFIC_AT = Date.now();
  if (delta) INFLIGHT_USER_REQUESTS = Math.max(0, INFLIGHT_USER_REQUESTS + delta);
}

function isUserTrafficBusy() {
  return INFLIGHT_USER_REQUESTS > 0 || (Date.now() - LAST_USER_TRAFFIC_AT) < 3500;
}

async function acquireGateSlot(timeoutMs = 2500) {
  const t0 = Date.now();
  while (POOL_GATE_NOW >= POOL_GATE_MAX) {
    if (Date.now() - t0 > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 25));
  }
  POOL_GATE_NOW++;
  return true;
}

function releaseGateSlot() {
  if (POOL_GATE_NOW > 0) POOL_GATE_NOW--;
}

const NODE_BUSY = new Map(); // px -> active count
function nodeTake(px, maxConc = 4) {
  const cur = NODE_BUSY.get(px) || 0;
  if (cur >= maxConc) return false;
  NODE_BUSY.set(px, cur + 1);
  return true;
}
function nodeFree(px) {
  const cur = NODE_BUSY.get(px) || 0;
  if (cur <= 1) NODE_BUSY.delete(px);
  else NODE_BUSY.set(px, cur - 1);
}

const NODE_USED = new Map(); // px -> { n, ts }
const NODE_CAP = new Map();  // px -> learned EWMA calls/window
const NODE_WIN_MS = 90 * 1000;
const NODE_DEFAULT_CAP = 18;

function nodeCharge(px, n = 1) {
  const now = Date.now();
  const e = NODE_USED.get(px) || { n: 0, ts: now };
  if (now - e.ts > NODE_WIN_MS) { e.n = 0; e.ts = now; }
  e.n += n;
  NODE_USED.set(px, e);
}

function nodeQuotaLeft(px) {
  const e = NODE_USED.get(px);
  const cap = NODE_CAP.get(px) || NODE_DEFAULT_CAP;
  if (!e || Date.now() - e.ts > NODE_WIN_MS) return cap;
  return Math.max(0, cap - e.n);
}

function nodeBurnQuota(px) {
  const now = Date.now();
  const e = NODE_USED.get(px) || { n: 1, ts: now };
  const learned = Math.max(2, Math.min(NODE_DEFAULT_CAP, e.n || 2));
  const prev = NODE_CAP.get(px);
  NODE_CAP.set(px, prev ? Math.round(prev * 0.6 + learned * 0.4) : learned);
  NODE_USED.set(px, { n: NODE_DEFAULT_CAP, ts: now });
}

function normalizeProxyUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^relay\+https?:\/\//i.test(s)) return s;
  let norm = s.toLowerCase();
  // http:// and https:// forward proxies both connect via HTTP CONNECT; unify https:// -> http:// to avoid duplicate node slots
  if (norm.startsWith('https://')) norm = 'http://' + norm.slice(8);
  if (norm.startsWith('socks5://')) norm = 'socks5h://' + norm.slice(9);
  return norm;
}

function isRelayNodeUrl(pxUrl) {
  return /^relay\+https?:\/\//i.test(String(pxUrl || '')) ||
    (/^https?:\/\/[^/]*\/.*[?&]url=/i.test(String(pxUrl || '')) && !/:\d{2,5}$/.test(String(pxUrl || '')));
}

function sub24(px) {
  const m = String(px || '').match(/:\/\/(\d+\.\d+\.\d+)\.\d+/);
  return m ? m[1] : String(px || '');
}

function isLoopbackPx(px) {
  return /:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(String(px || ''));
}

const PX_TRIED = new Map(); // px -> { ts, ttl }
const PX_TRIED_DEAD_TTL = 10 * 60 * 1000;
const PX_TRIED_SLOW_TTL = 2 * 60 * 1000;

function wasRecentlyTried(px) {
  const hit = PX_TRIED.get(px);
  if (!hit) return false;
  if (Date.now() - hit.ts > hit.ttl) {
    PX_TRIED.delete(px);
    return false;
  }
  return true;
}

function markCandidateTried(px, slow = false) {
  if (PX_TRIED.size > 15000) {
    const now = Date.now();
    for (const [k, v] of PX_TRIED) {
      if (now - v.ts > v.ttl || PX_TRIED.size > 12000) PX_TRIED.delete(k);
    }
  }
  PX_TRIED.set(px, { ts: Date.now(), ttl: slow ? PX_TRIED_SLOW_TTL : PX_TRIED_DEAD_TTL });
}

function parseExternalNodes(rawList, loc = 'IN') {
  const out = [];
  for (const part of String(rawList || '').split(/[\s,;]+/)) {
    const s = part.trim();
    if (!s) continue;
    if (isRelayNodeUrl(s) || /^(?:https?|socks[45]h?):\/\/[^/]+:\d+/i.test(s)) {
      const px = normalizeProxyUrl(s);
      out.push({
        px,
        ip: 'relay',
        ms: 150,
        loc,
        ltvOk: true,
        jtvOk: true,
        jtvDashOk: true,
        slivOk: true,
        streamOk: true,
        akamaiOk: true,
        akamaiBlocked: false,
        external: true,
        ok: 5,
        att: 5,
        fail: 0,
        cd: 0,
        verifiedAt: Date.now(),
        lastOkAt: Date.now(),
      });
    }
  }
  return out;
}

function getExternalNodes(kind = 'in') {
  const raw = kind === 'in'
    ? (process.env.IN_PROXY_NODES || process.env.RELAY_NODES || '')
    : (process.env.GLOBAL_PROXY_NODES || process.env.PROXY_NODES || '');
  return parseExternalNodes(raw, kind === 'in' ? 'IN' : 'GLB');
}

function openTunnel(pxUrl, host, port, timeoutMs = 5500) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(pxUrl); } catch (e) { return reject(new Error('bad-proxy-url')); }
    const pxHost = u.hostname;
    const pxPort = Number(u.port) || 80;
    const proto = u.protocol.replace(':', '').toLowerCase();
    let done = false;
    let sock = null;
    const timer = setTimeout(() => fail(new Error('tunnel-timeout')), timeoutMs);

    function ok(s) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.removeListener('error', fail);
      resolve(s);
    }
    function fail(err) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (sock) { try { sock.destroy(); } catch (_) {} }
      reject(err);
    }

    sock = net.connect(pxPort, pxHost);
    sock.once('error', fail);
    sock.once('connect', () => {
      if (proto === 'http' || proto === 'https') {
        let auth = '';
        if (u.username || u.password) {
          const cred = decodeURIComponent(u.username || '') + ':' + decodeURIComponent(u.password || '');
          auth = 'Proxy-Authorization: Basic ' + Buffer.from(cred).toString('base64') + '\r\n';
        }
        sock.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${auth}\r\n`);
        let buf = '';
        const onData = (chunk) => {
          buf += chunk.toString('latin1');
          const idx = buf.indexOf('\r\n\r\n');
          if (idx >= 0) {
            sock.removeListener('data', onData);
            const line = buf.slice(0, buf.indexOf('\r\n'));
            if (/^HTTP\/1\.[01]\s+200\b/i.test(line)) ok(sock);
            else fail(new Error('CONNECT ' + line.trim()));
          } else if (buf.length > 4096) {
            sock.removeListener('data', onData);
            fail(new Error('CONNECT header overflow'));
          }
        };
        sock.on('data', onData);
      } else if (proto === 'socks5' || proto === 'socks5h') {
        const hasAuth = !!(u.username || u.password);
        sock.write(hasAuth ? Buffer.from([5, 2, 0, 2]) : Buffer.from([5, 1, 0]));
        let stage = 0;
        let buf = Buffer.alloc(0);
        const sendReq = () => {
          const hbuf = Buffer.from(host, 'utf8');
          const pbuf = Buffer.alloc(2);
          pbuf.writeUInt16BE(port, 0);
          sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, hbuf.length]), hbuf, pbuf]));
        };
        const onData = (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          if (stage === 0 && buf.length >= 2) {
            const meth = buf[1];
            buf = buf.slice(2);
            if (meth === 0) { stage = 2; sendReq(); }
            else if (meth === 2 && hasAuth) {
              stage = 1;
              const ub = Buffer.from(decodeURIComponent(u.username || ''));
              const pb = Buffer.from(decodeURIComponent(u.password || ''));
              sock.write(Buffer.concat([Buffer.from([1, ub.length]), ub, Buffer.from([pb.length]), pb]));
            } else {
              sock.removeListener('data', onData);
              fail(new Error('SOCKS5 auth unsupported: ' + meth));
            }
          } else if (stage === 1 && buf.length >= 2) {
            const st = buf[1];
            buf = buf.slice(2);
            if (st !== 0) {
              sock.removeListener('data', onData);
              return fail(new Error('SOCKS5 auth failed'));
            }
            stage = 2;
            sendReq();
          } else if (stage === 2 && buf.length >= 4) {
            const rep = buf[1];
            const atyp = buf[3];
            const need = atyp === 1 ? 10 : atyp === 4 ? 22 : (5 + (buf[4] || 0) + 2);
            if (buf.length < need) return;
            sock.removeListener('data', onData);
            if (rep === 0) ok(sock);
            else fail(new Error('SOCKS5 err ' + rep));
          }
        };
        sock.on('data', onData);
      } else if (proto === 'socks4' || proto === 'socks4a') {
        const sendSocks4 = (ipStr) => {
          const pbuf = Buffer.alloc(2);
          pbuf.writeUInt16BE(port, 0);
          let pkt;
          if (ipStr && net.isIPv4(ipStr)) {
            const ipBytes = Buffer.from(ipStr.split('.').map(Number));
            pkt = Buffer.concat([Buffer.from([4, 1]), pbuf, ipBytes, Buffer.from([0])]);
          } else {
            pkt = Buffer.concat([Buffer.from([4, 1]), pbuf, Buffer.from([0, 0, 0, 1, 0]), Buffer.from(host, 'utf8'), Buffer.from([0])]);
          }
          sock.write(pkt);
        };
        if (net.isIPv4(host)) sendSocks4(host);
        else dns.lookup(host, { family: 4 }, (err, addr) => { if (!done) sendSocks4(!err ? addr : null); });
        let buf = Buffer.alloc(0);
        const onData = (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          if (buf.length >= 8) {
            sock.removeListener('data', onData);
            if (buf[1] === 0x5a) ok(sock);
            else fail(new Error('SOCKS4 err ' + buf[1]));
          }
        };
        sock.on('data', onData);
      } else {
        fail(new Error('unsupported proxy proto: ' + proto));
      }
    });
  });
}

async function fetchOnceViaProxy(pxUrl, targetUrl, headers = {}, timeoutMs = 8000) {
  const u = new URL(targetUrl);
  const isTls = u.protocol === 'https:';
  const port = Number(u.port) || (isTls ? 443 : 80);
  const deadline = Date.now() + timeoutMs;
  const connectBudget = Math.max(1200, Math.min(timeoutMs, 3800));
  const rawSock = await openTunnel(pxUrl, u.hostname, port, connectBudget);
  const tlsBudget = Math.max(1200, Math.min(deadline - Date.now(), 3800));
  const sock = isTls ? await new Promise((resolve, reject) => {
    let done = false;
    let ts = null;
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      if (ts) { try { ts.destroy(); } catch (_) {} }
      reject(new Error('tls-timeout'));
    }, tlsBudget);
    const opts = { socket: rawSock, rejectUnauthorized: false };
    if (!net.isIP(u.hostname)) opts.servername = u.hostname;
    ts = tls.connect(opts, () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve(ts);
    });
    ts.once('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      try { rawSock.destroy(); } catch (_) {}
      reject(e);
    });
  }) : rawSock;

  const readBudget = Math.max(1500, deadline - Date.now());
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { if (req) req.destroy(); } catch (_) {}
      try { sock.destroy(); } catch (_) {}
      reject(new Error('req-timeout'));
    }, readBudget);
    if (hardTimer.unref) hardTimer.unref();

    const okResolve = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(val);
    };
    const failReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      try { sock.destroy(); } catch (_) {}
      reject(err);
    };

    req = http.request({
      createConnection: () => sock,
      host: u.hostname,
      port,
      method: 'GET',
      path: u.pathname + u.search,
      headers: Object.assign({ Host: u.host, Connection: 'close', 'User-Agent': UA, Accept: '*/*' }, headers),
    }, (res) => {
      const chunks = [];
      let total = 0;
      const expLen = Number(res.headers['content-length'] || 0) || 0;
      res.on('data', (c) => {
        total += c.length;
        if (total <= 12 * 1024 * 1024) chunks.push(c);
      });
      res.once('end', () => {
        if (expLen > 0 && total < expLen && total < 12 * 1024 * 1024) {
          return failReject(new Error(`truncated-body ${total}/${expLen}`));
        }
        okResolve({
          status: res.statusCode || 200,
          headers: res.headers || {},
          contentType: String(res.headers['content-type'] || ''),
          body: decodeHttpBody(Buffer.concat(chunks), res.headers),
          finalUrl: targetUrl,
        });
      });
      res.once('close', () => {
        if (settled) return;
        if (res.complete && (expLen <= 0 || total >= expLen || total >= 12 * 1024 * 1024)) {
          okResolve({
            status: res.statusCode || 200,
            headers: res.headers || {},
            contentType: String(res.headers['content-type'] || ''),
            body: decodeHttpBody(Buffer.concat(chunks), res.headers),
            finalUrl: targetUrl,
          });
        } else {
          failReject(new Error('premature-close'));
        }
      });
    });
    req.setTimeout(readBudget, () => {
      try { req.destroy(new Error('req-timeout')); } catch (_) {}
    });
    req.once('error', failReject);
    req.once('close', () => failReject(new Error('req-closed')));
    req.end();
  });
}

async function fetchViaRelayNode(relayUrl, targetUrl, headers = {}, timeoutMs = 8000) {
  let base = String(relayUrl || '').trim();
  if (/^relay\+/i.test(base)) base = base.slice(6);
  let reqUrl = base;
  if (base.includes('{url}')) {
    reqUrl = base.replace(/\{url\}/g, encodeURIComponent(targetUrl));
  } else {
    const u = new URL(base);
    u.searchParams.set('url', targetUrl);
    if (headers && Object.keys(headers).length) {
      u.searchParams.set('headers', JSON.stringify(headers));
    }
    reqUrl = u.toString();
  }
  const r = await directGetRaw(reqUrl, { 'User-Agent': UA, Accept: '*/*' }, timeoutMs);
  return {
    status: r.status || 200,
    headers: r.headers || {},
    contentType: String((r.headers && r.headers['content-type']) || ''),
    body: r.body,
    finalUrl: targetUrl,
  };
}

async function fetchViaProxy(pxUrl, targetUrl, headers = {}, timeoutMs = 8000, maxRedirects = 4) {
  if (isRelayNodeUrl(pxUrl)) {
    return fetchViaRelayNode(pxUrl, targetUrl, headers, timeoutMs);
  }
  let cur = targetUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const r = await fetchOnceViaProxy(pxUrl, cur, headers, timeoutMs);
    if (r.status >= 300 && r.status < 400 && r.headers && r.headers.location) {
      cur = new URL(r.headers.location, cur).toString();
      continue;
    }
    return r;
  }
  throw new Error('too-many-redirects');
}

async function probeProxyTunnel(pxUrl, timeoutMs = 2200) {
  if (isRelayNodeUrl(pxUrl)) return true;
  let sock = null;
  try {
    sock = await openTunnel(pxUrl, '1.1.1.1', 443, timeoutMs);
    return true;
  } catch (_) {
    return false;
  } finally {
    if (sock) { try { sock.destroy(); } catch (_) {} }
  }
}

function decodeHttpBody(rawBuf, headers) {
  const ce = String((headers && headers['content-encoding']) || '').toLowerCase();
  try {
    if (ce.includes('gzip')) return zlib.gunzipSync(rawBuf);
    if (ce.includes('deflate')) return zlib.inflateSync(rawBuf);
    if (ce.includes('br') && zlib.brotliDecompressSync) return zlib.brotliDecompressSync(rawBuf);
  } catch (_) {}
  return rawBuf;
}

function directGetRaw(targetUrl, headers = {}, timeoutMs = 4000, method = 'GET', redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(targetUrl); } catch (e) { return reject(e); }
    let settled = false;
    let req = null;
    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { if (req) req.destroy(); } catch (_) {}
      reject(new Error('direct-timeout'));
    }, timeoutMs);
    if (hardTimer.unref) hardTimer.unref();

    const okResolve = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(val);
    };
    const failReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      reject(err);
    };

    const mod = u.protocol === 'https:' ? https : http;
    const forceFreshSock = String((headers && (headers.Connection || headers.connection)) || '').toLowerCase() === 'close';
    const agent = forceFreshSock ? false : (u.protocol === 'https:' ? DIRECT_HTTPS_AGENT : DIRECT_HTTP_AGENT);
    req = mod.request(targetUrl, {
      method,
      agent,
      headers: Object.assign({ 'User-Agent': UA, Accept: '*/*' }, headers),
    }, (res) => {
      const chunks = [];
      let total = 0;
      const isRangeReq = !!(headers && (headers.Range || headers.range));
      const expLen = (!isRangeReq && method !== 'HEAD' && !res.headers['content-encoding'])
        ? (Number(res.headers['content-length'] || 0) || 0)
        : 0;
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, targetUrl).toString();
        settled = true;
        clearTimeout(hardTimer);
        return resolve(directGetRaw(nextUrl, headers, timeoutMs, method, redirectsLeft - 1));
      }
      res.on('data', (c) => {
        total += c.length;
        if (method !== 'HEAD' && total <= 24 * 1024 * 1024) chunks.push(c);
        if (isRangeReq && total >= 4096) {
          try { req.destroy(); } catch (_) {}
          okResolve({ status: res.statusCode || 200, headers: res.headers, body: Buffer.concat(chunks), finalUrl: targetUrl });
        }
      });
      res.once('end', () => {
        if (expLen > 0 && total < expLen && total < 24 * 1024 * 1024) {
          return failReject(new Error(`direct-truncated-body ${total}/${expLen}`));
        }
        okResolve({
          status: res.statusCode || 200,
          headers: res.headers || {},
          body: decodeHttpBody(Buffer.concat(chunks), res.headers),
          finalUrl: targetUrl,
        });
      });
      res.once('close', () => {
        if (settled) return;
        if (res.complete && (expLen <= 0 || total >= expLen || total >= 24 * 1024 * 1024)) {
          okResolve({
            status: res.statusCode || 200,
            headers: res.headers || {},
            body: decodeHttpBody(Buffer.concat(chunks), res.headers),
            finalUrl: targetUrl,
          });
        } else {
          failReject(new Error('direct-premature-close'));
        }
      });
    });
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(new Error('direct-timeout')); } catch (_) {}
    });
    req.once('error', failReject);
    req.once('close', () => failReject(new Error('direct-closed')));
    req.end();
  });
}

async function harvestText(url, timeoutMs = 8000) {
  const r = await directGetRaw(url, { 'User-Agent': UA }, timeoutMs);
  if (r.status >= 400) throw new Error('HTTP ' + r.status);
  return r.body.toString('utf8');
}

function isValidPublicProxy(px) {
  const m = String(px || '').match(/^(https?|socks[45]h?):\/\/(\d+\.\d+\.\d+\.\d+):(\d+)$/i);
  if (!m) return false;
  const ip = m[2];
  const port = Number(m[3]);
  if (port < 1 || port > 65535) return false;
  if (/^(?:0|10|127)\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip)) return false;
  return true;
}

function parseProxyLines(txt, defaultProto = 'http') {
  const out = [];
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s) continue;
    let cand = '';
    if (/^(https?|socks[45]h?):\/\/\d+\.\d+\.\d+\.\d+:\d+$/i.test(s)) {
      cand = s.toLowerCase().replace(/^socks5:\/\//, 'socks5h://');
    } else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) {
      cand = `${defaultProto}://${s}`.toLowerCase();
    }
    if (cand && isValidPublicProxy(cand)) out.push(cand);
  }
  return out;
}

async function harvestGlobalCandidates(limit = 600) {
  const bag = new Set();
  await Promise.all(GLOBAL_LISTS.map(async (item) => {
    const [kind, url] = Array.isArray(item) ? item : ['raw', item];
    try {
      const txt = await harvestText(url, 8000);
      if (kind === 'fpl' || url.includes('free-proxy-list.net')) {
        for (const m of txt.matchAll(/<tr><td[^>]*>(\d+\.\d+\.\d+\.\d+)(?:<\/td><td[^>]*>|<span[^>]*>:)(\d+)(?:<\/span>)?<\/td>(?:<td[^>]*>[^<]*<\/td>)?<td[^>]*>[A-Z]{2}<\/td>/gi)) {
          const p = 'http://' + m[1] + ':' + m[2];
          if (isValidPublicProxy(p)) bag.add(p);
        }
        for (const m of txt.matchAll(/\b(\d+\.\d+\.\d+\.\d+:\d+)\b/g)) {
          const p = 'http://' + m[1];
          if (isValidPublicProxy(p)) bag.add(p);
        }
      } else {
        const def = kind === 's5' ? 'socks5h' : kind === 's4' ? 'socks4' : 'http';
        for (const p of parseProxyLines(txt, def)) bag.add(p);
      }
    } catch (_) {}
  }));
  const arr = [...bag];
  // Shuffle for fresh sample every cycle
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, limit);
}

async function harvestInCandidates(limit = 2200) {
  const ordered = [];
  const seen = new Set();
  const add = (p) => {
    const norm = String(p || '').toLowerCase().replace(/^socks5:\/\//, 'socks5h://');
    if (isValidPublicProxy(norm) && !seen.has(norm)) { seen.add(norm); ordered.push(norm); }
  };
  const results = await Promise.all(IN_LISTS.map(async ([tag, url]) => {
    const items = [];
    try {
      const txt = await Promise.race([
        harvestText(url, 9500),
        new Promise((_, rej) => setTimeout(() => rej(new Error('harvest-timeout')), 10500).unref?.()),
      ]);
      if (tag === 'gn_in' || tag === 'gn_in_p2') {
        const j = JSON.parse(txt);
        for (const p of (j.data || [])) {
          const proto = (p.protocols && p.protocols[0]) || 'http';
          if (p.ip && p.port) items.push(`${proto}://${p.ip}:${p.port}`.toLowerCase().replace(/^socks5:\/\//, 'socks5h://'));
        }
      } else if (tag === 'pf_json' || tag === 'pf_in_json') {
        const arr = JSON.parse(txt);
        for (const p of (Array.isArray(arr) ? arr : [])) {
          const cc = (p && p.geolocation && p.geolocation.country) || p.country || '';
          if ((tag === 'pf_in_json' || String(cc).toUpperCase() === 'IN') && p && p.ip && p.port) {
            const proto = String(p.protocol || 'http').toLowerCase().replace(/^socks5$/, 'socks5h');
            items.push(`${proto}://${p.ip}:${p.port}`.toLowerCase());
          }
        }
      } else if (tag === 'vakhov_in') {
        const arr = JSON.parse(txt);
        for (const p of (Array.isArray(arr) ? arr : [])) {
          if (p && p.country_code === 'IN' && p.ip && p.port) {
            const proto = String(p.socks5) === '1' ? 'socks5h' : String(p.socks4) === '1' ? 'socks4' : 'http';
            items.push(`${proto}://${p.ip}:${p.port}`.toLowerCase());
          }
        }
      } else if (tag === 'spys_me') {
        for (const m of txt.matchAll(/^(\d+\.\d+\.\d+\.\d+:\d+)\s+IN-/gm)) items.push('http://' + m[1]);
      } else if (tag === 'sunny_http') {
        for (const m of txt.matchAll(/(\d+\.\d+\.\d+\.\d+:\d+).*?\bIN\b/gim)) items.push('http://' + m[1]);
      } else if (tag === 'fpl_in' || tag === 'ssl_in' || tag === 'socks_in') {
        const def = tag === 'socks_in' ? 'socks4' : 'http';
        for (const m of txt.matchAll(/<tr><td[^>]*>(\d+\.\d+\.\d+\.\d+)(?:<\/td><td[^>]*>|<span[^>]*>:)(\d+)(?:<\/span>)?<\/td>(?:<td[^>]*>[^<]*<\/td>)?<td[^>]*>IN<\/td>/gi)) {
          items.push(`${def}://${m[1]}:${m[2]}`);
        }
      } else if (tag.startsWith('hideip_')) {
        const def = tag.includes('_s5') ? 'socks5h' : tag.includes('_s4') ? 'socks4' : 'http';
        for (const m of txt.matchAll(/^(\d+\.\d+\.\d+\.\d+:\d+):India\b/gim)) items.push(`${def}://${m[1]}`);
      } else {
        const def = (tag.includes('s5') || tag.includes('_s5')) ? 'socks5h' : (tag.includes('s4') || tag.includes('_s4')) ? 'socks4' : 'http';
        for (const p of parseProxyLines(txt, def)) {
          items.push(p.replace(/^socks5:\/\//, 'socks5h://'));
        }
      }
    } catch (_) {}
    return { tag, items };
  }));
  // Prioritize freshest curated IN lists ahead of big proxifly JSON dumps
  const lowPri = new Set(['pf_in', 'pf_in_raw', 'pf_json', 'pf_in_json']);
  results.sort((a, b) => (lowPri.has(a.tag) ? 1 : 0) - (lowPri.has(b.tag) ? 1 : 0));
  for (const r of results) for (const p of r.items) add(p);
  return ordered.slice(0, limit);
}

async function verifyGlobalProxy(px) {
  const t0 = Date.now();
  try {
    const r = await fetchViaProxy(px, 'https://sxcce.dpdns.org/live/171469.m3u8', { 'User-Agent': UA }, 3500);
    const body = r.body.toString('utf8');
    if (r.status === 200 && body.includes('#EXTM3U') && /\.(ts|m3u8)\b/i.test(body)) {
      return { px, ms: Date.now() - t0, ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() };
    }
  } catch (_) {}
  return null;
}

function isCloudDatacenterIp(ip) {
  const s = String(ip || '').trim();
  if (!s) return false;
  return /^(?:3|13|15|20|34|35|52|54|65|139\.59|143\.110|157\.245|159\.89|164\.52|167\.71|172\.105|206\.189)\./.test(s) ||
    /^2400:6180:/i.test(s);
}

async function verifyInGeoStage(px) {
  const t0 = Date.now();
  try {
    const cf = await fetchViaProxy(px, 'https://www.cloudflare.com/cdn-cgi/trace', { 'User-Agent': UA }, 3200);
    const body = cf.body.toString('utf8');
    const loc = (body.match(/\bloc=([A-Z]{2})\b/) || [])[1] || '';
    const ip = (body.match(/\bip=([^\s]+)/) || [])[1] || '';
    if (loc === 'IN') {
      return { px, ip, ms: Date.now() - t0, akamaiBlocked: isCloudDatacenterIp(ip) };
    }
  } catch (_) {}
  return null;
}

async function getSampleJtvTargets() {
  const out = { hlsSeg: '', dashInit: '' };
  await Promise.all([
    (async () => {
      try {
        const mr = await directGetRaw('https://sxcce.dpdns.org/jtv/301036.m3u8', { 'User-Agent': JTV_UA }, 2200, 'GET');
        const subLine = mr.body.toString('utf8').split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#'));
        if (subLine) {
          const subAbs = new URL(subLine, mr.finalUrl || 'https://sxcce.dpdns.org/jtv/301036.m3u8').toString();
          const sr = await directGetRaw(subAbs, { 'User-Agent': JTV_UA }, 2200, 'GET');
          const segLine = sr.body.toString('utf8').split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#'));
          if (segLine) out.hlsSeg = new URL(segLine, sr.finalUrl || subAbs).toString();
        }
      } catch (_) {}
    })(),
    (async () => {
      try {
        const dr = await directGetRaw('https://sxcce.dpdns.org/jtv/sun/301998.mpd', { 'User-Agent': JTV_UA }, 2200, 'GET');
        const xml = dr.body.toString('utf8');
        const initM = xml.match(/initialization="([^"]+)"/i);
        const repM = xml.match(/<Representation\b[^>]*id="([^"]+)"/i);
        if (initM && repM) {
          const pathStr = initM[1].replace(/\$RepresentationID\$/g, repM[1]);
          out.dashInit = new URL(pathStr, dr.finalUrl || 'https://sxcce.dpdns.org/jtv/sun/301998.mpd').toString();
        }
      } catch (_) {}
    })(),
  ]);
  return out;
}

async function verifyInStreamStage(cand, sampleTargets = null) {
  const { px, ip, ms } = cand;
  let ltvOk = false;
  let jtvOk = false;
  let jtvDashOk = false;
  let slivOk = false;
  let streamOk = false;
  let streamMs = ms;
  const t = sampleTargets || {};
  const tasks = [
    (async () => {
      const t0 = Date.now();
      try {
        // Real 16KB TLS throughput proof (proves sustained streaming transfer without timing out good 1.5-3s ISP SOCKS proxies)
        const ir = await fetchViaProxy(px, 'https://speed.cloudflare.com/__down?bytes=16384', { 'User-Agent': UA }, 4500);
        if (ir.status === 200 && ir.body && ir.body.length >= 16384) {
          streamOk = true;
          streamMs = Math.round((ms + (Date.now() - t0)) / 2);
        }
      } catch (_) {}
    })(),
    (async () => {
      try {
        const sr = await fetchViaProxy(px, 'https://sliv.tgaadi.workers.dev/sethd.m3u8', { 'User-Agent': UA }, 3200);
        if (sr.status === 200 && sr.body && sr.body.toString('utf8').includes('#EXTM3U')) slivOk = true;
      } catch (_) {}
    })(),
  ];
  if (t.hlsSeg) {
    tasks.push((async () => {
      try {
        const sg = await fetchViaProxy(px, t.hlsSeg, { 'User-Agent': JTV_UA, Range: 'bytes=0-1023' }, 3200);
        if (sg.status === 200 || sg.status === 206) jtvOk = true;
      } catch (_) {}
    })());
  }
  if (t.dashInit) {
    tasks.push((async () => {
      try {
        const dg = await fetchViaProxy(px, t.dashInit, { 'User-Agent': JTV_UA }, 3200);
        if (dg.status === 200 && dg.body.length > 200) jtvDashOk = true;
      } catch (_) {}
    })());
  }
  await Promise.all(tasks);
  return { px, ip, ms: streamMs, loc: 'IN', ltvOk, jtvOk, jtvDashOk, slivOk, streamOk, akamaiBlocked: !!(cand.akamaiBlocked || isCloudDatacenterIp(ip)), ok: 1, fail: 0, cd: 0, verifiedAt: Date.now() };
}

async function verifyInProxy(px) {
  const geo = await verifyInGeoStage(px);
  if (!geo) return null;
  return verifyInStreamStage(geo);
}

async function runBatch(items, worker, concurrency = 20) {
  const out = [];
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, async () => {
    while (idx < items.length) {
      const item = items[idx++];
      const res = await worker(item);
      if (res) out.push(res);
    }
  }));
  return out;
}

function savePoolDisk() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify({
      savedAt: Date.now(),
      global: POOL.global.slice(0, 100),
      in: POOL.in.slice(0, 150),
    }));
  } catch (_) {}
}

function loadPoolDisk() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return false;
    const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    const age = Date.now() - (j.savedAt || 0);
    if (age > 48 * 3600 * 1000) return false;
    const resetCd = (x) => Object.assign({}, x, { cd: 0, fail: 0 });
    if (Array.isArray(j.global)) POOL.global = j.global.filter(x => x && x.px).map(resetCd);
    if (Array.isArray(j.in)) POOL.in = j.in.filter(x => x && x.px).map(resetCd);
    return POOL.global.length > 0 || POOL.in.length > 0;
  } catch (_) {
    return false;
  }
}

async function refreshGlobalPool() {
  if (POOL.stats.refreshingGlobal) return POOL.global;
  POOL.stats.refreshingGlobal = true;
  try {
    const cands = await harvestGlobalCandidates(POOL.global.length >= 20 ? 350 : 600);
    POOL.stats.globalHarvested = cands.length;
    POOL.stats.globalTested = cands.length;
    const verified = await runBatch(cands, verifyGlobalProxy, 22);
    // Keep only freshly verified proxies if we got enough, else retain young non-failing ones
    const byPx = new Map();
    if (verified.length < 15) {
      for (const x of POOL.global) {
        if (Date.now() - x.verifiedAt < 20 * 60 * 1000 && x.fail < 1) byPx.set(x.px, x);
      }
    }
    for (const v of verified) byPx.set(v.px, v);
    POOL.global = [...byPx.values()].sort((a, b) => a.ms - b.ms).slice(0, 100);
    POOL.stats.lastGlobalAt = Date.now();
    savePoolDisk();
    return POOL.global;
  } finally {
    POOL.stats.refreshingGlobal = false;
  }
}

let IN_REFRESH_IN_FLIGHT = null;

async function refreshInPool() {
  if (IN_REFRESH_IN_FLIGHT) return IN_REFRESH_IN_FLIGHT;
  POOL.stats.refreshingIn = true;
  IN_REFRESH_IN_FLIGHT = (async () => {
    try {
      const hasWarmPool = POOL.in.filter((x) => !x.cd || x.cd <= Date.now()).length >= 25;
      const [cands, sampleTargets] = await Promise.all([
        harvestInCandidates(hasWarmPool ? 900 : 1800),
        getSampleJtvTargets(),
      ]);
      POOL.stats.inHarvested = cands.length;
      POOL.stats.inTested = cands.length;
      // Stage 1: loc=IN check (moderate concurrency so active video streams never stall)
      const geoWinners = await runBatch(cands, async (px) => {
        const g = await verifyInGeoStage(px);
        if (g && !POOL.in.some(x => x.px === g.px)) {
          POOL.in.push({
            px: g.px,
            ip: g.ip,
            ms: g.ms,
            loc: 'IN',
            ltvOk: false,
            jtvOk: false,
            jtvDashOk: false,
            slivOk: false,
            streamOk: false,
            akamaiBlocked: !!g.akamaiBlocked,
            ok: 1,
            fail: 0,
            cd: 0,
            verifiedAt: Date.now(),
          });
        }
        return g;
      }, hasWarmPool ? 36 : 75);
      geoWinners.sort((a, b) => a.ms - b.ms);
      // Stage 2: Verify real 16KB TLS throughput, SonyLIV Workers & JioTV readiness on top candidates
      const verified = await runBatch(geoWinners.slice(0, hasWarmPool ? 120 : 180), (cand) => verifyInStreamStage(cand, sampleTargets), hasWarmPool ? 16 : 30);
      const byPx = new Map(
        POOL.in.filter(x => Date.now() - x.verifiedAt < 75 * 60 * 1000 && x.fail < ((x.streamOk || x.jtvOk || x.jtvDashOk || x.slivOk) ? 4 : 2)).map(x => [x.px, x])
      );
      for (const v of verified) {
        const prev = byPx.get(v.px);
        if (prev) {
          v.akamaiOk = !!(prev.akamaiOk && !v.akamaiBlocked);
          v.slivOk = !!(v.slivOk || prev.slivOk);
          v.jtvOk = !!(v.jtvOk || prev.jtvOk);
          v.jtvDashOk = !!(v.jtvDashOk || prev.jtvDashOk);
          v.streamOk = !!(v.streamOk || prev.streamOk);
          v.ok = Math.max(v.ok || 1, Math.min(20, prev.ok || 1));
        }
        byPx.set(v.px, v);
      }
      POOL.in = [...byPx.values()]
        .sort((a, b) =>
          ((b.streamOk ? 1 : 0) - (a.streamOk ? 1 : 0)) ||
          (((b.slivOk || b.akamaiOk) ? 1 : 0) - ((a.slivOk || a.akamaiOk) ? 1 : 0)) ||
          ((b.jtvDashOk ? 1 : 0) - (a.jtvDashOk ? 1 : 0)) ||
          ((b.jtvOk ? 1 : 0) - (a.jtvOk ? 1 : 0)) ||
          ((a.fail || 0) - (b.fail || 0)) ||
          (a.ms - b.ms)
        )
        .slice(0, 150);
      POOL.stats.lastInAt = Date.now();
      savePoolDisk();
      return POOL.in;
    } finally {
      POOL.stats.refreshingIn = false;
      IN_REFRESH_IN_FLIGHT = null;
    }
  })();
  return IN_REFRESH_IN_FLIGHT;
}

async function ensureInPool(waitIfEmpty = true) {
  const now = Date.now();
  const ready = POOL.in.filter(x => !x.cd || x.cd <= now);
  if (ready.length) {
    if ((ready.length < 25 || now - (POOL.stats.lastInAt || 0) > 4 * 60 * 1000) && !IN_REFRESH_IN_FLIGHT) {
      refreshInPool().catch(() => {});
    }
    return POOL.in;
  }
  if (waitIfEmpty) {
    await refreshInPool().catch(() => {});
  } else if (!IN_REFRESH_IN_FLIGHT) {
    refreshInPool().catch(() => {});
  }
  return POOL.in;
}

let rrGlobal = 0;
let rrIn = 0;
const TOKEN_CACHE = new Map(); // key -> { res, exp }
const TOKEN_INFLIGHT = new Map(); // key -> Promise
const IN_HLS_CACHE = new Map(); // key -> { res, exp }
const IN_HLS_INFLIGHT = new Map(); // key -> Promise
const HLS_SEG_WATCHER_REF = new Map(); // segKey -> { watcherKey, pollFn, intervalMs }
const HLS_NEXT_MAP = new Map(); // segKey -> [{ url, headers, opts }]
const STICKY_PX = new Map(); // targetUrl -> { px, kind, at }
const STICKY_PX_TTL_MS = 15 * 60 * 1000;

function getStickyPx(targetUrl) {
  const hit = STICKY_PX.get(targetUrl);
  if (!hit) return null;
  if (Date.now() - hit.at > STICKY_PX_TTL_MS) {
    STICKY_PX.delete(targetUrl);
    return null;
  }
  const list = hit.kind === 'in' ? POOL.in : POOL.global;
  const entry = list.find((x) => x.px === hit.px);
  if (entry && entry.cd && entry.cd > Date.now()) return null;
  return hit;
}

function setStickyPx(targetUrl, px, kind) {
  if (!targetUrl || !px || px === 'direct-fallback' || px === 'direct-external') return;
  if (STICKY_PX.size > 400) STICKY_PX.clear();
  STICKY_PX.set(targetUrl, { px, kind, at: Date.now() });
}

const HOST_PROXY_BLOCK = new Map(); // `${host}|${px}` -> expMs
const HOST_PROXY_BLOCK_TTL_MS = 10 * 60 * 1000;

function isHostPxBlocked(host, px) {
  if (!host || !px) return false;
  const k = `${host}|${px}`;
  const exp = HOST_PROXY_BLOCK.get(k);
  if (!exp) return false;
  if (Date.now() > exp) {
    HOST_PROXY_BLOCK.delete(k);
    return false;
  }
  return true;
}

function blockHostPx(host, px, ttlMs = HOST_PROXY_BLOCK_TTL_MS) {
  if (!host || !px) return;
  if (HOST_PROXY_BLOCK.size > 800) HOST_PROXY_BLOCK.clear();
  HOST_PROXY_BLOCK.set(`${host}|${px}`, Date.now() + ttlMs);
}

function pickProxies(kind = 'global', count = 3, requireJtvOk = false, exclude = null, targetHost = '') {
  const now = Date.now();
  const list = kind === 'in' ? POOL.in : POOL.global;
  const okHost = (px) => !targetHost || !isHostPxBlocked(targetHost, px);
  const isDashHost = /jiotvpllive/i.test(targetHost);
  const isAkamaiHost = /akamaized\.net/i.test(targetHost);
  const isSlivHost = /tgaadi\.workers\.dev|sonyliv|slivcdn\.com/i.test(targetHost);
  const hasCap = (x) => (isDashHost ? !!x.jtvDashOk : isSlivHost ? !!x.slivOk : !!x.jtvOk);

  let pool = list.filter(x => (!x.cd || x.cd <= now) && (!exclude || !exclude.has(x.px)) && okHost(x.px));
  if (isAkamaiHost || isSlivHost) {
    const nonBlk = pool.filter(x => !x.akamaiBlocked && !isCloudDatacenterIp(x.ip));
    if (nonBlk.length >= 2) pool = nonBlk;
  }
  if (!pool.length) {
    pool = list.filter(x => (!exclude || !exclude.has(x.px)) && okHost(x.px)).slice().sort((a, b) => (a.cd || 0) - (b.cd || 0));
  }
  if (!pool.length) {
    pool = list.filter(x => !exclude || !exclude.has(x.px)).slice().sort((a, b) => (a.cd || 0) - (b.cd || 0));
  }
  if (!pool.length) return [];

  pool = pool.slice().sort((a, b) => {
    const failDiff = (a.fail || 0) - (b.fail || 0);
    if (failDiff) return failDiff;
    if (isAkamaiHost || isSlivHost) {
      const akBlkDiff = (a.akamaiBlocked ? 1 : 0) - (b.akamaiBlocked ? 1 : 0);
      if (akBlkDiff) return akBlkDiff;
      const capDiff = ((isSlivHost ? b.slivOk : b.akamaiOk) ? 1 : 0) - ((isSlivHost ? a.slivOk : a.akamaiOk) ? 1 : 0);
      if (capDiff) return capDiff;
    }
    if (requireJtvOk || isDashHost || isSlivHost) {
      const capDiff = (hasCap(b) ? 1 : 0) - (hasCap(a) ? 1 : 0);
      if (capDiff) return capDiff;
      const anyJtvDiff = ((b.jtvDashOk || b.jtvOk || b.slivOk) ? 1 : 0) - ((a.jtvDashOk || a.jtvOk || a.slivOk) ? 1 : 0);
      if (anyJtvDiff) return anyJtvDiff;
    } else if (kind === 'in') {
      const stDiff = (b.streamOk ? 1 : 0) - (a.streamOk ? 1 : 0);
      if (stDiff) return stDiff;
    }
    const aScore = (a.ms || 9999) - Math.min(450, (a.ok || 0) * 45) - (a.streamOk ? 200 : 0);
    const bScore = (b.ms || 9999) - Math.min(450, (b.ok || 0) * 45) - (b.streamOk ? 200 : 0);
    return aScore - bScore;
  });

  // Always keep proven capability-matched proxies (jtvDashOk for DASH, jtvOk for HLS, slivOk for SonyLIV) at the front of the wave,
  // and fill remaining wave slots up to `count` with rotated active backups so a wave never stalls on 1-2 proxies.
  if (requireJtvOk || isDashHost || isSlivHost) {
    const capMatched = pool.filter(hasCap);
    const others = pool.filter(x => !hasCap(x));
    const out = [];
    if (capMatched.length <= count) {
      out.push(...capMatched);
    } else {
      const startCap = (kind === 'in' ? rrIn++ : rrGlobal++) % capMatched.length;
      for (let i = 0; i < count; i++) out.push(capMatched[(startCap + i) % capMatched.length]);
    }
    if (out.length < count && others.length) {
      const slice = others.slice(0, Math.min(others.length, Math.max((count - out.length) * 2, 6)));
      const startOth = (kind === 'in' ? rrIn++ : rrGlobal++) % slice.length;
      for (let i = 0; i < slice.length && out.length < count; i++) {
        out.push(slice[(startOth + i) % slice.length]);
      }
    }
    return out;
  }

  const topN = Math.min(pool.length, Math.max(count * 2, 6));
  const slice = pool.slice(0, topN);
  const start = (kind === 'in' ? rrIn++ : rrGlobal++) % slice.length;
  const out = [];
  for (let i = 0; i < Math.min(count, slice.length); i++) {
    out.push(slice[(start + i) % slice.length]);
  }
  return out;
}

function markProxy(kind, px, success, ms, errKind, targetHost = '') {
  const list = kind === 'in' ? POOL.in : POOL.global;
  const entry = list.find(x => x.px === px);
  if (!entry) return;
  if (success) {
    entry.ok = (entry.ok || 0) + 1;
    entry.fail = 0;
    entry.cd = 0;
    if (ms) entry.ms = Math.round((entry.ms + ms) / 2);
    if (/jiotvpllive/i.test(targetHost)) entry.jtvDashOk = true;
    else if (/jiotvbpkstb/i.test(targetHost)) entry.jtvOk = true;
    else if (/tgaadi\.workers\.dev/i.test(targetHost)) entry.slivOk = true;
    if (/akamaized\.net/i.test(targetHost)) {
      entry.akamaiOk = true;
      entry.akamaiBlocked = false;
    }
  } else if (errKind === 'origin-dead') {
    // Upstream origin returned 502/404 — proxy itself worked fine, do not penalize!
  } else if (errKind === 'rate-limit') {
    // Origin 429 on this exit IP: short 15s cooldown so rotation skips it briefly
    entry.cd = Date.now() + 15 * 1000;
  } else {
    entry.fail = (entry.fail || 0) + 1;
    if (entry.fail >= 2) {
      const baseCd = entry.fail === 2 ? 12 * 1000 : 18 * 1000 * Math.pow(2, Math.min(3, entry.fail - 3));
      const maxCd = (entry.jtvOk || entry.jtvDashOk || entry.streamOk) ? 30 * 1000 : 60 * 1000;
      entry.cd = Date.now() + Math.min(maxCd, baseCd);
    }
  }
}

function hedgeWave(kind, picks, targetUrl, hdrs, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let pending = picks.length;
    let originDeadHits = 0;
    const errs = [];
    picks.forEach((entry, idx) => {
      const fire = async () => {
        if (settled) return;
        const t0 = Date.now();
        try {
          const r = await fetchViaProxy(entry.px, targetUrl, hdrs, timeoutMs);
          const txt = r.body.toString('utf8');
          if (r.status < 400 && txt.includes('#EXTM3U')) {
            markProxy(kind, entry.px, true, Date.now() - t0);
            if (!settled) {
              settled = true;
              resolve({ txt, finalUrl: r.finalUrl || targetUrl, px: entry.px, ms: Date.now() - t0 });
            }
            return;
          }
          const snippet = txt.slice(0, 120).replace(/\s+/g, ' ').trim();
          const isSxcce502 = r.status === 502 && /sxcce\.dpdns\.org|502:\s*Bad gateway/i.test(txt);
          const isOriginDead = isSxcce502 || r.status === 404 || r.status === 410;
          const is429 = r.status === 429 || /too many channels/i.test(txt);
          if (isOriginDead) {
            markProxy(kind, entry.px, false, 0, 'origin-dead');
            originDeadHits++;
          } else if (is429) {
            markProxy(kind, entry.px, false, 0, 'rate-limit');
          } else {
            markProxy(kind, entry.px, false);
          }
          const e = new Error('HTTP ' + r.status + (snippet ? ' ' + snippet.slice(0, 60) : ''));
          e.originDead = isOriginDead;
          throw e;
        } catch (e) {
          if (!e.originDead && !String(e.message || '').startsWith('HTTP 429')) {
            if (!String(e.message || '').startsWith('HTTP ')) markProxy(kind, entry.px, false);
          }
          errs.push(entry.px + ': ' + (e && e.message));
          if (--pending === 0 && !settled) {
            settled = true;
            const err = new Error(errs.join('; '));
            err.originDead = originDeadHits >= 2;
            reject(err);
          }
        }
      };
      if (idx === 0) fire();
      else setTimeout(fire, idx * 100).unref?.();
    });
  });
}

let SXCCE_DIRECT_COOLDOWN_UNTIL = 0;

// Vidy-style 2-wave hedged proxy manifest/token fetch with direct-first fast path & sticky proxy fallback
async function fetchM3uViaHedge(targetUrl, opts = {}) {
  const isSxcceLive = /sxcce\.dpdns\.org\/live\//i.test(targetUrl);
  const isSxcce = /sxcce\.dpdns\.org/i.test(targetUrl);
  // sxcce.dpdns.org/live/* is rate-limited per IP (429), not geo-locked; spread across global+in pools,
  // and never block on an empty global pool when verified IN proxies are already ready.
  const useGlobalForSxcceLive = isSxcceLive && POOL.global.length >= 4;
  let kind = (opts.preferIn || (isSxcceLive && !useGlobalForSxcceLive)) ? 'in' : 'global';
  if (kind === 'global' && !POOL.global.length && POOL.in.length > 0) {
    kind = 'in';
  }
  const hdrs = Object.assign({
    'User-Agent': opts.ua || UA,
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
  }, opts.headers || {});
  if (opts.userProxy) {
    const t0 = Date.now();
    try {
      const r = await fetchViaProxy(opts.userProxy, targetUrl, hdrs, opts.timeoutMs || 9000);
      const txt = r.body.toString('utf8');
      if (r.status < 400 && txt.includes('#EXTM3U')) {
        return { txt, finalUrl: r.finalUrl || targetUrl, px: opts.userProxy, ms: Date.now() - t0 };
      }
      if ((r.status === 404 || r.status === 410) && !POOL.in.length) {
        throw new Error('user-proxy HTTP ' + r.status);
      }
    } catch (upErr) {
      if (!POOL.in.length) throw upErr;
    }
    // Single userProxy failed or stalled: seamlessly fail over to verified IN pool if available
    if (POOL.in.length > 0) {
      const fr = await fetchViaPoolKind('in', targetUrl, hdrs, opts.timeoutMs || 9000, {
        requireM3u: true,
        requireJtvOk: !!opts.preferIn && !isSxcceLive,
        hedgeCount: 4,
      });
      return { txt: fr.body.toString('utf8'), finalUrl: fr.finalUrl || targetUrl, px: fr.px, ms: fr.ms };
    }
    throw new Error('user-proxy failed');
  }

  // Try direct first for non-IN targets (~250-500ms vs 3-4s proxy hop).
  // For sxcce.dpdns.org, back off direct for 30s when upstream returns 429/403 rate-limit so proxies kick in immediately.
  const tHedge0 = Date.now();
  const canTryDirect = !opts.preferIn && (!isSxcce || Date.now() >= SXCCE_DIRECT_COOLDOWN_UNTIL);
  if (canTryDirect) {
    const t0 = Date.now();
    const directTimeout = isSxcce ? 3800 : 3200;
    const maxDirectAttempts = (isSxcce && !opts.noProxy && POOL.in.length > 0) ? 1 : 2;
    for (let attempt = 0; attempt < maxDirectAttempts; attempt++) {
      const reqHdrs = attempt === 0 ? hdrs : Object.assign({ Connection: 'close' }, hdrs);
      try {
        const dr = await directGetRaw(targetUrl, reqHdrs, directTimeout, 'GET');
        const dtxt = dr.body.toString('utf8');
        if (dr.status < 400 && dtxt.includes('#EXTM3U')) {
          return { txt: dtxt, finalUrl: dr.finalUrl || targetUrl, px: isSxcce ? 'direct' : 'direct-external', ms: Date.now() - t0 };
        }
        if (dr.status === 429 || dr.status === 403 || /too many channels/i.test(dtxt)) {
          if (isSxcce) SXCCE_DIRECT_COOLDOWN_UNTIL = Date.now() + 30000;
          if (opts.noProxy && attempt === 0 && dr.status === 429) continue;
          if (opts.noProxy) throw new Error('direct HTTP ' + dr.status);
          break;
        }
        if (dr.status === 404 || dr.status === 410) {
          const err = new Error('direct HTTP ' + dr.status);
          err.originDead = true;
          throw err;
        }
        if (dr.status >= 500) {
          if (attempt + 1 < maxDirectAttempts) continue;
          if (opts.noProxy) throw new Error('direct HTTP ' + dr.status);
          break;
        }
        if (opts.noProxy) {
          if (attempt + 1 < maxDirectAttempts) continue;
          throw new Error('direct HTTP ' + dr.status);
        }
      } catch (e) {
        if (e && e.originDead) throw e;
        if (attempt + 1 < maxDirectAttempts) continue;
        if (opts.noProxy) throw e;
      }
    }
  }
  if (opts.noProxy) throw new Error('direct-disabled-or-failed');

  // Reuse the same exit proxy for a given stream so tokens/sequence stay continuous without discontinuity jumps!
  const sticky = getStickyPx(targetUrl);
  if (sticky) {
    const t0 = Date.now();
    try {
      const sr = await fetchViaProxy(sticky.px, targetUrl, hdrs, Math.min(opts.timeoutMs || 2600, 2600));
      const stxt = sr.body.toString('utf8');
      if (sr.status < 400 && stxt.includes('#EXTM3U')) {
        markProxy(sticky.kind, sticky.px, true, Date.now() - t0);
        sticky.at = Date.now();
        return { txt: stxt, finalUrl: sr.finalUrl || targetUrl, px: sticky.px, ms: Date.now() - t0 };
      }
      if (sr.status === 429 || /too many channels/i.test(stxt)) {
        markProxy(sticky.kind, sticky.px, false, 0, 'rate-limit');
      }
    } catch (_) {}
    STICKY_PX.delete(targetUrl);
  }

  const requireJtv = !!opts.preferIn && !isSxcceLive;
  const waveSize = isSxcce ? 2 : 3;

  const tried = new Set();
  let wave1 = pickProxies(kind, waveSize, requireJtv, tried);
  if (!wave1.length) {
    if (kind === 'in') await refreshInPool();
    else await refreshGlobalPool();
    wave1 = pickProxies(kind, waveSize, requireJtv, tried);
  }
  if (!wave1.length && !opts.preferIn) {
    const t0 = Date.now();
    const dr = await directGetRaw(targetUrl, hdrs, 3000, 'GET');
    const dtxt = dr.body.toString('utf8');
    if (dr.status < 400 && dtxt.includes('#EXTM3U')) {
      return { txt: dtxt, finalUrl: dr.finalUrl || targetUrl, px: 'direct-fallback', ms: Date.now() - t0 };
    }
  }
  if (!wave1.length) throw new Error('no-verified-' + kind + '-proxy');
  wave1.forEach(x => tried.add(x.px));

  const altKind = kind === 'in' ? 'global' : 'in';
  const fallbackAltPool = async () => {
    if (Date.now() - tHedge0 >= 8500) return null;
    const altPool = altKind === 'in' ? POOL.in : POOL.global;
    if (!isSxcceLive || !altPool.length) return null;
    const gWave = pickProxies(altKind, 3, false);
    if (!gWave.length) return null;
    try {
      const r = await hedgeWave(altKind, gWave, targetUrl, hdrs, opts.timeoutMs || 2800);
      setStickyPx(targetUrl, r.px, altKind);
      return r;
    } catch (_) { return null; }
  };

  try {
    const r = await hedgeWave(kind, wave1, targetUrl, hdrs, opts.timeoutMs || 2800);
    setStickyPx(targetUrl, r.px, kind);
    return r;
  } catch (e1) {
    if (e1 && e1.originDead) throw e1;
    const wave2 = (Date.now() - tHedge0 < 8500) ? pickProxies(kind, waveSize, requireJtv, tried) : [];
    if (wave2.length) {
      try {
        const r = await hedgeWave(kind, wave2, targetUrl, hdrs, opts.timeoutMs || 2800);
        setStickyPx(targetUrl, r.px, kind);
        return r;
      } catch (e2) {
        const gRes = await fallbackAltPool();
        if (gRes) return gRes;
        if ((!opts.preferIn || isSxcceLive) && Date.now() - tHedge0 < 8500) {
          const t0 = Date.now();
          try {
            const dr = await directGetRaw(targetUrl, Object.assign({ Connection: 'close' }, hdrs), 2800, 'GET');
            const dtxt = dr.body.toString('utf8');
            if (dr.status < 400 && dtxt.includes('#EXTM3U')) {
              return { txt: dtxt, finalUrl: dr.finalUrl || targetUrl, px: 'direct-fallback', ms: Date.now() - t0 };
            }
          } catch (_) {}
        }
        throw new Error(e1.message + ' | ' + e2.message);
      }
    }
    const gRes = await fallbackAltPool();
    if (gRes) return gRes;
    if ((!opts.preferIn || isSxcceLive) && Date.now() - tHedge0 < 8500) {
      const t0 = Date.now();
      try {
        const dr = await directGetRaw(targetUrl, Object.assign({ Connection: 'close' }, hdrs), 2800, 'GET');
        const dtxt = dr.body.toString('utf8');
        if (dr.status < 400 && dtxt.includes('#EXTM3U')) {
          return { txt: dtxt, finalUrl: dr.finalUrl || targetUrl, px: 'direct-fallback', ms: Date.now() - t0 };
        }
      } catch (_) {}
    }
    throw e1;
  }
}

function extractPlaylistMeta(m3uTxt, baseUrl) {
  const lines = String(m3uTxt || '').split(/\r?\n/);
  const isMaster = /#EXT-X-STREAM-INF/i.test(m3uTxt);
  const subUrls = [];
  const audioSubUrls = [];
  const subInfos = [];
  const segUrls = [];
  const keyUrls = [];
  let targetDurSec = 4;
  const tdM = String(m3uTxt || '').match(/#EXT-X-TARGETDURATION:(\d+(?:\.\d+)?)/i);
  if (tdM) targetDurSec = Math.max(2, Math.min(12, Number(tdM[1]) || 4));

  let expectVariant = false;
  let curBw = 0;
  let curH = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t.startsWith('#')) {
      if (t.startsWith('#EXT-X-STREAM-INF')) {
        expectVariant = true;
        const bm = t.match(/BANDWIDTH=(\d+)/i);
        curBw = bm ? Number(bm[1]) || 0 : 0;
        const rm = t.match(/RESOLUTION=\d+x(\d+)/i);
        curH = rm ? Number(rm[1]) || 0 : 0;
      }
      const isAudioTag = /^#EXT-X-MEDIA:/i.test(t) && /TYPE=AUDIO/i.test(t);
      const isSubTag = /^#EXT-X-MEDIA:/i.test(t) && /TYPE=(?:AUDIO|SUBTITLES)/i.test(t);
      for (const m of t.matchAll(/URI="([^"]+)"/gi)) {
        try {
          const abs = new URL(m[1], baseUrl).toString();
          if (isAudioTag) {
            audioSubUrls.push(abs);
            subUrls.push(abs);
          } else if (isSubTag || /\.m3u8(?:\?|$)/i.test(abs)) {
            subUrls.push(abs);
          } else {
            keyUrls.push(abs);
          }
        } catch (_) {}
      }
      continue;
    }
    try {
      const abs = new URL(t, baseUrl).toString();
      if (expectVariant || /\.m3u8(?:\?|$)/i.test(abs)) {
        subUrls.push(abs);
        if (expectVariant) subInfos.push({ url: abs, bw: curBw, h: curH });
      } else {
        segUrls.push(abs);
      }
    } catch (_) {}
    expectVariant = false;
    curBw = 0;
    curH = 0;
  }
  subInfos.sort((a, b) => (b.h - a.h) || (b.bw - a.bw));
  const topSubUrl = (subInfos[0] && subInfos[0].url) || subUrls[subUrls.length - 1] || subUrls[0] || '';
  const topH = (subInfos[0] && subInfos[0].h) || 0;
  const secondInfo = subInfos.find((x, idx) => idx > 0 && x.url !== topSubUrl && (topH === 0 || x.h !== topH)) || subInfos.find((x) => x.url !== topSubUrl);
  const secondSubUrl = (secondInfo && secondInfo.url) || '';
  const audioSubUrl = audioSubUrls[0] || '';
  return { isMaster, subUrls, audioSubUrl, topSubUrl, secondSubUrl, segUrls, keyUrls, targetDurSec };
}

function hlsSegCacheKey(targetUrl, useIn = false, useGlobal = false) {
  const scope = useGlobal ? 'glb' : (useIn ? 'in' : 'dir');
  return `hls|${scope}|${targetUrl}`;
}

async function fetchCachedHlsSegment(targetUrl, headers = {}, opts = {}) {
  const useIn = !!opts.useIn;
  const useGlobal = !!opts.useGlobal;
  const isM3uUrl = /\.m3u8(?:\?|$)/i.test(targetUrl);
  const cKey = hlsSegCacheKey(targetUrl, useIn, useGlobal);
  const wRef = HLS_SEG_WATCHER_REF.get(cKey);
  if (wRef && wRef.pollFn) {
    segmentBuffer.touchWatcher(wRef.watcherKey, wRef.pollFn, wRef.intervalMs);
  }
  const doFetch = async () => {
    let resp;
    if (opts.userProxy) {
      try {
        resp = await fetchViaProxy(opts.userProxy, targetUrl, headers, Math.min(opts.timeoutMs || 10000, 6500));
      } catch (upErr) {
        if (!POOL.in.length) throw upErr;
        resp = null;
      }
      if ((!resp || isGeoHttpStatus(resp.status) || resp.status >= 500 || resp.status === 260 || !resp.body || !resp.body.length) && POOL.in.length > 0) {
        resp = await fetchSegmentWithFailover(targetUrl, headers, '', opts.timeoutMs || 9000, !!opts.requireJtvOk);
      }
    } else if (useGlobal) {
      resp = await fetchViaGlobalPool(targetUrl, headers, opts.timeoutMs || 13500, {
        preferredPx: opts.preferredPx || '',
        returnHttpOnFail: true,
        hedgeCount: 4,
      });
      if (!resp) throw new Error('global-seg-failed');
    } else if (useIn) {
      resp = await fetchSegmentWithFailover(targetUrl, headers, opts.preferredPx || '', opts.timeoutMs || 13500, !!opts.requireJtvOk);
      if (!resp) throw new Error('in-seg-failed');
    } else {
      // Allow up to 16-18s for large 8-11 MB 1080p50 .ts media segments (sxcce/s07s/c22s); keep sub-playlists fast (4.5s)
      const segTimeout = isM3uUrl ? 4500 : Math.max(12000, Math.min(opts.timeoutMs || 16000, 18000));
      const tSeg0 = Date.now();
      try {
        resp = await directGetRaw(targetUrl, headers, segTimeout, 'GET');
      } catch (e1) {
        const isSlowTimeout = /timeout/i.test(String((e1 && e1.message) || e1)) && (Date.now() - tSeg0 >= 9000);
        if (!isSlowTimeout) {
          resp = await directGetRaw(targetUrl, Object.assign({ Connection: 'close' }, headers), Math.min(segTimeout, 10000), 'GET');
        }
      }
      const isBadTextBody = (r) => {
        if (!r || !r.body || !r.body.length) return true;
        if (r.body.length < 512 && !isM3uUrl) {
          const rct = String((r.headers && r.headers['content-type']) || '').toLowerCase();
          if (/text\/|json|html/i.test(rct)) return true;
          const preview = r.body.toString('utf8');
          if (/^\s*(?:<!doctype|<html|\{|link\s*expired|expired|access\s*denied|forbidden|too\s*many)/i.test(preview)) return true;
        }
        return false;
      };
      if (resp && !isGeoHttpStatus(resp.status) && (resp.status >= 500 || resp.status === 260 || isBadTextBody(resp)) && (Date.now() - tSeg0 < 6000)) {
        try {
          const retry = await directGetRaw(targetUrl, Object.assign({ Connection: 'close' }, headers), Math.min(segTimeout, 8000), 'GET');
          if (retry && retry.status < 500 && retry.status !== 260 && !isBadTextBody(retry)) resp = retry;
        } catch (_) {}
      }
      const needPxFailover = !resp || isGeoHttpStatus(resp.status) || resp.status === 410 || resp.status === 429 || isBadTextBody(resp);
      if (needPxFailover && opts.preferredPx && (Date.now() - tSeg0 < 9500)) {
        try {
          const pr = await fetchViaProxy(opts.preferredPx, targetUrl, headers, Math.min(opts.timeoutMs || 10000, 8000));
          if (pr && pr.status < 400 && !isBadTextBody(pr)) resp = pr;
        } catch (_) {}
      }
      if ((!resp || isGeoHttpStatus(resp.status) || resp.status === 410 || resp.status === 429 || isBadTextBody(resp)) && POOL.in.length > 0 && (Date.now() - tSeg0 < 10500)) {
        resp = await fetchSegmentWithFailover(targetUrl, headers, opts.preferredPx || '', Math.min(opts.timeoutMs || 12000, 9000), !!opts.requireJtvOk);
      }
    }
    if (!resp || !resp.body || !resp.body.length || (resp.status && resp.status >= 400)) {
      throw new Error(`seg-http-${(resp && resp.status) || 502}`);
    }
    const ct = (resp.headers && resp.headers['content-type']) || resp.contentType || 'application/octet-stream';
    if (!isM3uUrl && resp.body.length < 512 && (/text\/|json|html/i.test(ct) || /^\s*(?:<!doctype|<html|\{|link\s*expired|expired|access\s*denied|forbidden|too\s*many)/i.test(resp.body.toString('utf8')))) {
      throw new Error('seg-invalid-text-body');
    }
    return {
      buf: resp.body,
      contentType: ct,
      status: resp.status || 200,
      px: resp.px || opts.userProxy || opts.preferredPx || '',
    };
  };
  if (isM3uUrl || opts.noCache) {
    return Object.assign(await doFetch(), { cacheHit: false });
  }
  const out = await segmentBuffer.getOrFetchSeg(cKey, doFetch);
  // Never leave a live #EXTM3U sub-playlist stuck in the segment cache
  if (out && out.buf && out.buf.slice(0, 7).toString('utf8') === '#EXTM3U') {
    segmentBuffer.deleteSeg(cKey);
  } else if (!isM3uUrl && !opts._isNextPrefetch) {
    const nextList = HLS_NEXT_MAP.get(cKey);
    if (Array.isArray(nextList) && nextList.length) {
      for (const nx of nextList) {
        const nk = hlsSegCacheKey(nx.url, !!(nx.opts && nx.opts.useIn), !!(nx.opts && nx.opts.useGlobal));
        segmentBuffer.prefetchSeg(nk, () => fetchCachedHlsSegment(nx.url, nx.headers, Object.assign({}, nx.opts, { _isNextPrefetch: true }))).catch(() => {});
      }
    }
  }
  return out;
}

async function prefetchHlsPlaylistMedia(meta, headers = {}, opts = {}, watcherInfo = null) {
  const useIn = !!opts.useIn;
  const useGlobal = !!opts.useGlobal;
  if (Array.isArray(meta.segUrls)) {
    if (HLS_NEXT_MAP.size > 4000) HLS_NEXT_MAP.clear();
    if (HLS_SEG_WATCHER_REF.size > 4000) HLS_SEG_WATCHER_REF.clear();
    for (let si = 0; si < meta.segUrls.length; si++) {
      const u = meta.segUrls[si];
      const cKey = hlsSegCacheKey(u, useIn, useGlobal);
      if (watcherInfo) HLS_SEG_WATCHER_REF.set(cKey, watcherInfo);
      if (si < meta.segUrls.length - 1) {
        const nxt = [];
        if (meta.segUrls[si + 1]) nxt.push({ url: meta.segUrls[si + 1], headers, opts });
        if (meta.segUrls[si + 2]) nxt.push({ url: meta.segUrls[si + 2], headers, opts });
        HLS_NEXT_MAP.set(cKey, nxt);
      }
    }
  }
  // Live-edge buffer: warm -3, -2, -1 (players typically start 3 segments behind live edge) + keys/init
  if (useIn && segmentBuffer.getStats().inflight >= 14) return;
  const segLimit = Math.max(1, Math.min(3, Number(opts.segLimit) || 3));
  const recent = meta.segUrls.slice(-3);
  const ordered = segLimit === 1
    ? [recent[Math.max(0, recent.length - 2)] || recent[recent.length - 1]].filter(Boolean)
    : (segLimit === 2 && recent.length >= 3)
      ? [recent[recent.length - 3], recent[recent.length - 2]]
      : (recent.length >= 3
        ? [recent[recent.length - 3], recent[recent.length - 2], recent[recent.length - 1]]
        : recent.slice().reverse());
  const targets = [...meta.keyUrls, ...ordered.filter(Boolean)];
  if (!targets.length) return;
  const items = targets.map((u) => {
    const cKey = hlsSegCacheKey(u, useIn, useGlobal);
    return {
      key: cKey,
      fetcher: async () => {
        const res = await fetchCachedHlsSegment(u, headers, Object.assign({}, opts, { _isNextPrefetch: true }));
        return res;
      },
    };
  });
  await segmentBuffer.prefetchBatch(items, 3);
}

// Probe 1 media segment directly from CDN (NO proxy) to check if token is direct-playable!
async function canDirectStreamSegment(segUrl, ua) {
  if (/^https?:\/\/(?:\d+\.[a-z0-9]{2,8}\.cc|\d+\.\d+\.\d+\.\d+(?::\d+)?)\/hlsr\//i.test(segUrl) || /aynaott\.com/i.test(segUrl)) {
    return true;
  }
  try {
    const r = await directGetRaw(segUrl, { 'User-Agent': ua || UA, Range: 'bytes=0-1023' }, 1800, 'GET');
    return r.status === 200 || r.status === 206;
  } catch (_) {
    return false;
  }
}

function snapMasterRung(h) {
  const n = Number(h) || 0;
  if (!n) return 0;
  if (n >= 2000) return 2160;
  if (n >= 1350) return 1440;
  if (n >= 900) return 1080;
  if (n >= 600) return 720;
  if (n >= 520) return 540;
  if (n >= 420) return 480;
  if (n >= 300) return 360;
  return n;
}

function normMasterMaxBw(h, multiVariant = true) {
  const n = Number(h) || 0;
  if (n >= 2000) return 3600000;
  if (n >= 1350) return 3000000;
  if (n >= 900) return 2400000;
  if (n >= 600) return multiVariant ? 1650000 : 2100000;
  if (n >= 520) return 1100000;
  if (n >= 420) return 800000;
  if (n >= 300) return 550000;
  if (n > 0) return 320000;
  return 2400000;
}

function optimizeMasterLines(m3uTxt, mapUriFn) {
  const lines = String(m3uTxt || '').split(/\r?\n/);
  const hasStreamInf = lines.some((l) => /^#EXT-X-STREAM-INF\b/i.test(l.trim()));
  if (!hasStreamInf) return null;

  const headerLines = [];
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) continue;
    if (/^#EXT-X-STREAM-INF\b/i.test(t)) {
      let uriLine = '';
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('#'))) {
        j++;
      }
      if (j < lines.length) {
        uriLine = lines[j].trim();
        i = j;
      }
      if (!uriLine) continue;
      const resM = t.match(/\bRESOLUTION=(\d+)x(\d+)/i);
      const bwM = t.match(/\bBANDWIDTH=(\d+)/i);
      const fpsM = t.match(/\bFRAME-RATE=([\d.]+)/i);
      const audM = t.match(/\bAUDIO="([^"]+)"/i);
      const codM = t.match(/\bCODECS="([^"]+)"/i);
      const h = resM ? Number(resM[2]) || 0 : 0;
      const bw = bwM ? Number(bwM[1]) || 0 : 0;
      const fps = fpsM ? Number(fpsM[1]) || 0 : 0;
      const audioGroup = audM ? audM[1] : '';
      const codecs = codM ? codM[1] : '';
      const isAudioOnly = !h && codecs && !/(?:avc|hev|hvc|vp9|av01)/i.test(codecs) && /(?:mp4a|ec-3|ac-3|opus)/i.test(codecs);
      variants.push({ infLine: t, uriLine, h, rungH: snapMasterRung(h), bw, fps, audioGroup, isAudioOnly });
    } else {
      const isMediaSub = /^#EXT-X-MEDIA:/i.test(t) && /TYPE=(?:AUDIO|SUBTITLES)/i.test(t);
      headerLines.push(line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${mapUriFn(uri, isMediaSub)}"`));
    }
  }

  if (!variants.length) return null;

  let pool = variants.filter((v) => !v.isAudioOnly);
  if (!pool.length) pool = variants;

  pool.sort((a, b) => (b.h - a.h) || (b.fps - a.fps) || (b.bw - a.bw));

  const deduped = [];
  const seenRung = new Set();
  for (const v of pool) {
    const k = v.rungH > 0 ? `${v.rungH}|${v.audioGroup}` : `bw:${v.bw}|${v.audioGroup}`;
    if (pool.length > 1 && seenRung.has(k)) continue;
    seenRung.add(k);
    deduped.push(v);
  }

  const multi = deduped.length > 1;
  const maxOrigBw = Math.max(...deduped.map((v) => v.bw || 0), 0);
  let prevBw = 0;

  const out = [...headerLines];
  for (let idx = 0; idx < deduped.length; idx++) {
    const v = deduped[idx];
    const ceil = v.h > 0 ? normMasterMaxBw(v.h, multi) : 2400000;
    let targetBw = v.bw > 0 ? Math.min(v.bw, ceil) : ceil;
    // Fix inverted bitrates (e.g. 720p had higher declared BANDWIDTH than 1080p)
    if (idx === 0 && v.h > 0 && v.bw > 0 && v.bw < maxOrigBw) {
      targetBw = Math.min(Math.max(v.bw, maxOrigBw, Math.round(ceil * 0.85)), ceil);
    }
    if (idx > 0 && targetBw >= prevBw) {
      targetBw = Math.max(150000, Math.min(ceil, Math.round(prevBw * 0.68)));
    }
    targetBw = Math.max(100000, targetBw);
    prevBw = targetBw;

    let inf = v.infLine;
    if (/\bBANDWIDTH=\d+/i.test(inf)) {
      inf = inf.replace(/\bBANDWIDTH=\d+/i, `BANDWIDTH=${targetBw}`);
    } else {
      inf = `${inf},BANDWIDTH=${targetBw}`;
    }
    if (/\bAVERAGE-BANDWIDTH=\d+/i.test(inf)) {
      inf = inf.replace(/\bAVERAGE-BANDWIDTH=\d+/i, `AVERAGE-BANDWIDTH=${Math.round(targetBw * 0.9)}`);
    }
    out.push(inf);
    out.push(mapUriFn(v.uriLine, true));
  }
  return out.join('\n') + '\n';
}

function rewriteTokenPlaylist(m3uTxt, baseUrl, opts = {}) {
  const { origin, subEndpoint, relaySegEndpoint, cacheSegEndpoint = '', px, userProxy, directOk, preferIn, hB64 = '', cacheExternalSubs = false } = opts;
  const mapUri = (uri, isSubPlaylist = false) => {
    const abs = new URL(uri, baseUrl).toString();
    if (isSubPlaylist || /\.m3u8(?:\?|$)/i.test(abs)) {
      // External non-sxcce variant sub-playlists (e.g. aynaott.com) play directly unless buffered sub-rewriting is requested
      if (!cacheExternalSubs && !preferIn && !userProxy && !/^https?:\/\/[^/]*sxcce\.dpdns\.org/i.test(abs)) {
        return abs;
      }
      const sp = new URLSearchParams({ u: abs });
      if (userProxy) sp.set('jtvpx', userProxy);
      if (preferIn) sp.set('in', '1');
      if (hB64) sp.set('h', hB64);
      return `${origin}${subEndpoint}?${sp.toString()}`;
    }
    if (directOk) {
      if (cacheSegEndpoint && origin) {
        const sp = new URLSearchParams({ u: abs });
        if (px) sp.set('px', px);
        if (hB64) sp.set('h', hB64);
        return `${origin}${cacheSegEndpoint}?${sp.toString()}`;
      }
      return abs;
    }
    const sp = new URLSearchParams({ u: abs });
    if (userProxy || px) sp.set('jtvpx', userProxy || px);
    if (hB64) sp.set('h', hB64);
    return `${origin}${relaySegEndpoint}?${sp.toString()}`;
  };

  const optMaster = optimizeMasterLines(m3uTxt, mapUri);
  if (optMaster !== null) return optMaster;

  const lines = String(m3uTxt || '').split(/\r?\n/);
  const out = [];
  let expectVariant = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { out.push(line); continue; }
    if (t.startsWith('#')) {
      if (t.startsWith('#EXT-X-STREAM-INF')) expectVariant = true;
      const isMediaSub = /^#EXT-X-MEDIA:/i.test(t) && /TYPE=(?:AUDIO|SUBTITLES)/i.test(t);
      out.push(line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${mapUri(uri, isMediaSub)}"`));
      continue;
    }
    out.push(mapUri(t, expectVariant));
    expectVariant = false;
  }
  return out.join('\n');
}

async function resolveTokenM3u8(targetUrl, opts = {}) {
  const hdrsObj = opts.headers && typeof opts.headers === 'object' ? opts.headers : {};
  const hB64 = opts.hB64 || (Object.keys(hdrsObj).length ? Buffer.from(JSON.stringify(hdrsObj), 'utf8').toString('base64url') : '');
  const cacheKey = targetUrl + '|' + (opts.userProxy || '') + '|' + (opts.preferIn ? '1' : '0') + '|' + (opts.origin || '') + '|' + (opts.cacheSegEndpoint || '') + '|' + hB64;
  const now = Date.now();
  const hit = TOKEN_CACHE.get(cacheKey);
  if (!opts.force && hit && hit.exp > now) {
    if (hit.res && hit.res.watcherInfo) {
      segmentBuffer.touchWatcher(hit.res.watcherInfo.watcherKey, hit.res.watcherInfo.pollFn, hit.res.watcherInfo.intervalMs);
    }
    return hit.res;
  }
  if (!opts.force && TOKEN_INFLIGHT.has(cacheKey)) return TOKEN_INFLIGHT.get(cacheKey);

  const task = (async () => {
    const fetched = await fetchM3uViaHedge(targetUrl, opts);
    const meta = extractPlaylistMeta(fetched.txt, fetched.finalUrl);
    const sampleAbs = meta.subUrls[0] || meta.segUrls[0] || '';
    const isVariant = meta.isMaster || (meta.subUrls.length > 0 && meta.segUrls.length === 0);

    // ClownTV (!preferIn) CDN segments are always direct-playable; only JioTV+ probes/relays segments
    let directOk = true;
    if (opts.preferIn && !isVariant && sampleAbs) {
      directOk = await canDirectStreamSegment(sampleAbs, opts.ua);
    }
    if (directOk) POOL.stats.tokenDirectOk++;
    else POOL.stats.tokenRelayFallback++;

    const usedPx = (fetched.px === 'direct' || fetched.px === 'direct-fallback' || fetched.px === 'direct-external') ? '' : fetched.px;
    const rewritten = rewriteTokenPlaylist(fetched.txt, fetched.finalUrl, {
      origin: opts.origin,
      subEndpoint: opts.subEndpoint || '/ltv-token/sub',
      relaySegEndpoint: opts.relaySegEndpoint || '/jtv-relay/seg',
      cacheSegEndpoint: opts.cacheSegEndpoint || '',
      px: usedPx,
      userProxy: opts.userProxy,
      directOk,
      preferIn: !!opts.preferIn,
      hB64,
      cacheExternalSubs: opts.cacheExternalSubs !== undefined ? !!opts.cacheExternalSubs : !!(opts.cacheSegEndpoint && !opts.preferIn),
    });

    let watcherInfo = null;
    const isSxcceLiveTarget = /sxcce\.dpdns\.org\/live\//i.test(targetUrl);
    if (opts.prefetch !== false) {
      if (isVariant && meta.subUrls.length) {
        // Pre-warm top resolution sub-playlist + default audio track (if present) immediately on initial open
        if (!opts.force) {
          const subToWarm = [...new Set([meta.topSubUrl || meta.subUrls[0], meta.audioSubUrl].filter(Boolean))];
          for (const su of subToWarm) {
            resolveTokenM3u8(su, Object.assign({}, opts, { force: false })).catch(() => {});
          }
        }
      } else if (meta.segUrls.length) {
        const segHdrs = Object.assign({ 'User-Agent': opts.ua || UA }, hdrsObj);
        const segFetchOpts = {
          useIn: !directOk,
          userProxy: !directOk ? (opts.userProxy || usedPx || '') : '',
          preferredPx: usedPx,
          requireJtvOk: !!opts.preferIn,
          timeoutMs: !directOk ? 13500 : 16000,
          segLimit: isSxcceLiveTarget ? 2 : 3,
        };
        if (!isSxcceLiveTarget) {
          const intervalMs = Math.max(1000, Math.min(2000, Math.round((meta.targetDurSec || 3) * 400)));
          const watcherKey = `tok|${cacheKey}`;
          const hadWatcher = segmentBuffer.hasWatcher(watcherKey);
          watcherInfo = {
            watcherKey,
            intervalMs,
            pollFn: async () => {
              const refreshed = await resolveTokenM3u8(targetUrl, Object.assign({}, opts, { force: true }));
              return refreshed;
            },
          };
          if (!opts.force) {
            segmentBuffer.touchWatcher(watcherKey, watcherInfo.pollFn, intervalMs);
          }
          const entrySegUrl = meta.segUrls[Math.max(0, meta.segUrls.length - 3)];
          const warmP = prefetchHlsPlaylistMedia(meta, segHdrs, segFetchOpts, watcherInfo).catch(() => {});
          if (!opts.force && !hadWatcher && entrySegUrl && !segmentBuffer.isCached(hlsSegCacheKey(entrySegUrl, !directOk))) {
            await Promise.race([warmP, new Promise((r) => setTimeout(r, 350))]);
          }
        } else {
          // On sxcce.dpdns.org/live/*, avoid persistent background playlist polling (prevents HTTP 429 IP channel-slot exhaustion)
          // and warm -3 and -2 segments while linking N+1/N+2 prefetch when the player reads segments.
          const entrySegUrl = meta.segUrls[Math.max(0, meta.segUrls.length - 3)] || meta.segUrls[0];
          const warmP = prefetchHlsPlaylistMedia(meta, segHdrs, segFetchOpts, null).catch(() => {});
          if (!opts.force && entrySegUrl && !segmentBuffer.isCached(hlsSegCacheKey(entrySegUrl, !directOk))) {
            await Promise.race([warmP, new Promise((r) => setTimeout(r, 300))]);
          }
        }
      }
    }

    const res = {
      m3u8: rewritten,
      mode: isVariant ? 'variant-sub' : (directOk ? 'proxy-token-direct' : 'proxy-relay'),
      px: fetched.px,
      ms: fetched.ms,
      directOk,
      watcherInfo,
    };
    if (TOKEN_CACHE.size > 200) TOKEN_CACHE.clear();
    TOKEN_CACHE.set(cacheKey, { res, exp: Date.now() + (isVariant ? 12000 : 250) });
    return res;
  })().finally(() => {
    TOKEN_INFLIGHT.delete(cacheKey);
  });

  if (!opts.force) TOKEN_INFLIGHT.set(cacheKey, task);
  return task;
}

function isGeoHttpStatus(status) {
  return status === 401 || status === 403 || status === 450 || status === 451 || status === 473 || status === 475;
}

async function fetchViaPoolKind(kind, targetUrl, headers = {}, timeoutMs = 4500, opts = {}) {
  const hdrs = Object.assign({ 'User-Agent': UA }, headers || {});
  if (kind === 'in') {
    await ensureInPool(opts.waitIfEmpty !== false);
  } else if (!POOL.global.length) {
    await refreshGlobalPool();
  }
  const poolArr = kind === 'in' ? POOL.in : POOL.global;
  if (!poolArr.length) {
    if (opts.returnHttpOnFail) return null;
    throw new Error(`no-verified-${kind}-proxy`);
  }

  let targetHost = '';
  let hostKey = '';
  try {
    targetHost = new URL(targetUrl).host;
    hostKey = `${kind}:host:${targetHost}`;
  } catch (_) {}
  const hostSticky = hostKey ? getStickyPx(hostKey) : null;
  const now = Date.now();
  const stickyCandidates = [hostSticky && hostSticky.px, opts.preferredPx]
    .filter((px, i, arr) => {
      if (!px || arr.indexOf(px) !== i) return false;
      if (targetHost && isHostPxBlocked(targetHost, px)) return false;
      const e = poolArr.find((x) => x.px === px);
      if (e && ((e.cd && e.cd > now) || (e.fail >= 2 && px !== (hostSticky && hostSticky.px)))) return false;
      return true;
    });
  const needJtvOk = !!(opts.requireJtvOk || (kind === 'in' && /jiotv|jio\.com|sxcce\.dpdns\.org\/jtv/i.test(targetUrl)));

  const deadline = Date.now() + timeoutMs;
  const isLargeSeg = !opts.requireM3u && timeoutMs >= 8000;
  const tried = new Set();
  const triedHostPorts = new Set();
  const pxHostPort = (pxUrl) => {
    try { const u = new URL(pxUrl); return `${u.hostname}:${u.port || ''}`; } catch (_) { return String(pxUrl || ''); }
  };

  const runWave = (picks, waveTimeoutMs = timeoutMs, staggerMs = 60) => new Promise((resolve) => {
    let settled = false;
    let pending = picks.length;
    let bestHttpErr = null;
    const errs = [];
    picks.forEach((entry, idx) => {
      const fire = async () => {
        if (settled) return;
        const t0 = Date.now();
        try {
          const r = await fetchViaProxy(entry.px, targetUrl, hdrs, waveTimeoutMs);
          const nonEmpty = !!(r.body && r.body.length);
          if (r.status < 400 && r.status !== 260 && nonEmpty && (!opts.requireM3u || r.body.toString('utf8').includes('#EXTM3U'))) {
            markProxy(kind, entry.px, true, Date.now() - t0, undefined, targetHost);
            if (hostKey) setStickyPx(hostKey, entry.px, kind);
            if (!settled) {
              settled = true;
              resolve({ ok: true, res: Object.assign({}, r, { px: entry.px, ms: Date.now() - t0 }) });
            }
            return;
          }
          if (isGeoHttpStatus(r.status)) {
            if (targetHost) blockHostPx(targetHost, entry.px, 30 * 60 * 1000);
            if (/akamaized\.net/i.test(targetHost)) entry.akamaiBlocked = true;
          } else if (!settled) {
            if (r.status === 429) markProxy(kind, entry.px, false, 0, 'rate-limit');
            else markProxy(kind, entry.px, false, 0, 'origin-dead');
          }
          if (!bestHttpErr || isGeoHttpStatus(r.status)) {
            bestHttpErr = Object.assign({}, r, { px: entry.px, ms: Date.now() - t0 });
          }
          errs.push(`${entry.px}: HTTP ${r.status}`);
        } catch (e) {
          if (!settled) markProxy(kind, entry.px, false);
          errs.push(`${entry.px}: ${e && e.message}`);
        }
        if (--pending === 0 && !settled) {
          settled = true;
          resolve({ ok: false, bestHttpErr, errs });
        }
      };
      if (idx === 0) fire();
      else setTimeout(fire, idx * staggerMs).unref?.();
    });
  });

  const needCount = Math.max(opts.hedgeCount || 4, 5);
  let wave1 = [];
  const pushUnique = (arr, entry) => {
    if (!entry || tried.has(entry.px)) return false;
    const hp = pxHostPort(entry.px);
    if (triedHostPorts.has(hp)) return false;
    tried.add(entry.px);
    triedHostPorts.add(hp);
    arr.push(entry);
    return true;
  };
  if (stickyCandidates[0]) {
    const stEntry = poolArr.find(x => x.px === stickyCandidates[0]);
    if (stEntry) pushUnique(wave1, stEntry);
  }
  if (wave1.length < needCount) {
    const rest = pickProxies(kind, Math.max(needCount * 2, 10), needJtvOk, tried, targetHost);
    for (const r of rest) {
      if (wave1.length >= needCount) break;
      pushUnique(wave1, r);
    }
    if (wave1.length < needCount) {
      for (const r of rest) {
        if (wave1.length >= needCount) break;
        if (!tried.has(r.px)) {
          tried.add(r.px);
          wave1.push(r);
        }
      }
    }
  }
  if (!wave1.length) {
    if (opts.returnHttpOnFail) return null;
    throw new Error(`no-active-${kind}-proxy`);
  }
  const rem1 = Math.max(2000, deadline - Date.now());
  const wave1Cap = isLargeSeg ? Math.min(7200, Math.max(4500, Math.round(rem1 * 0.55))) : 3500;
  let res1 = await runWave(wave1, Math.min(rem1, wave1Cap), isLargeSeg ? 75 : 65);
  if (res1.ok) return res1.res;

  // If wave 1 failed due to proxy tunnel issues OR geo/CDN-IP block (401/403/450/451/473/475), fire wave 2 if budget remains!
  const rem2 = deadline - Date.now();
  if (!opts.singleWave && rem2 >= 2000 && (!res1.bestHttpErr || isGeoHttpStatus(res1.bestHttpErr.status))) {
    const candidates2 = poolArr
      .filter((x) => !tried.has(x.px) && (!targetHost || !isHostPxBlocked(targetHost, x.px)))
      .slice()
      .sort((a, b) => (b.streamOk ? 1 : 0) - (a.streamOk ? 1 : 0) || (a.ms || 9999) - (b.ms || 9999));
    const wave2 = [];
    for (const c2 of candidates2) {
      if (wave2.length >= 12) break;
      pushUnique(wave2, c2);
    }
    if (wave2.length) {
      const res2 = await runWave(wave2, Math.min(rem2, isLargeSeg ? 7500 : 3800), isLargeSeg ? 45 : 35);
      if (res2.ok) return res2.res;
      if (res2.bestHttpErr) res1 = res2;
    }
  }

  if (opts.returnHttpOnFail) return res1.bestHttpErr || null;
  if (res1.bestHttpErr) {
    const err = new Error(res1.errs.join('; ') || `${kind}-pool-http-${res1.bestHttpErr.status}`);
    err.status = res1.bestHttpErr.status;
    throw err;
  }
  throw new Error(res1.errs.join('; ') || `${kind}-pool-failed`);
}

async function fetchViaInPool(targetUrl, headers = {}, timeoutMs = 4500, opts = {}) {
  return fetchViaPoolKind('in', targetUrl, headers, timeoutMs, opts);
}

async function fetchViaGlobalPool(targetUrl, headers = {}, timeoutMs = 4500, opts = {}) {
  return fetchViaPoolKind('global', targetUrl, headers, timeoutMs, opts);
}

const DIRECT_GEO_SEG_CACHE = new Map();
const DIRECT_GEO_SEG_TTL_MS = 5 * 60 * 1000;

function hasRestrictedSegHeaders(headers) {
  if (!headers || typeof headers !== 'object') return false;
  for (const k of Object.keys(headers)) {
    const low = String(k || '').toLowerCase();
    // Referer / Origin / User-Agent can be forwarded directly by Stremio via behaviorHints.proxyHeaders;
    // only Cookie / Authorization session secrets stay proxied on the server.
    if (low === 'authorization' || low === 'cookie') {
      return true;
    }
  }
  return false;
}

async function canDirectStreamGeoSegment(segUrl, headers = {}, origin = '', poolKind = 'in') {
  if (!segUrl || hasRestrictedSegHeaders(headers)) return false;
  if (/^https:\/\//i.test(String(origin || '')) && !/^https:\/\//i.test(segUrl)) return false;
  let hostAndPrefix = '';
  try {
    const u = new URL(segUrl);
    hostAndPrefix = `${u.host.toLowerCase()}|${u.pathname.split('/').slice(0, 3).join('/')}`;
  } catch (_) { return false; }
  if (!hostAndPrefix) return false;
  const hdrHash = headers && Object.keys(headers).length
    ? Buffer.from(JSON.stringify(headers), 'utf8').toString('base64url').slice(0, 24)
    : '';
  const cacheKey = `${poolKind}|${hostAndPrefix}|${hdrHash}`;
  const hit = DIRECT_GEO_SEG_CACHE.get(cacheKey);
  if (hit && hit.exp > Date.now()) return hit.ok;
  try {
    const reqHdrs = Object.assign({ 'User-Agent': UA }, headers || {}, { Range: 'bytes=0-1023' });
    const r = await directGetRaw(segUrl, reqHdrs, 1600, 'GET');
    const head = r && r.body ? r.body.subarray(0, 64).toString('utf8') : '';
    const ok = !!(r && (r.status === 200 || r.status === 206) && r.body && r.body.length >= 16 && !/^\s*(?:<!doctype|<html|<head|<script|<error|\{)/i.test(head));
    const ttl = (r && r.status > 0) ? DIRECT_GEO_SEG_TTL_MS : 30 * 1000;
    if (DIRECT_GEO_SEG_CACHE.size > 300) DIRECT_GEO_SEG_CACHE.clear();
    DIRECT_GEO_SEG_CACHE.set(cacheKey, { ok, exp: Date.now() + ttl });
    return ok;
  } catch (_) {
    if (DIRECT_GEO_SEG_CACHE.size > 300) DIRECT_GEO_SEG_CACHE.clear();
    DIRECT_GEO_SEG_CACHE.set(cacheKey, { ok: false, exp: Date.now() + 30 * 1000 });
    return false;
  }
}

function rewriteInGeoPlaylist(m3uTxt, baseUrl, opts = {}) {
  const { origin = '', hB64 = '', px = '', routePrefix = '/in-proxy', directSegments = false } = opts;
  const mapUri = (uri, isSubPlaylist = false, isKeyUri = false) => {
    const abs = new URL(uri, baseUrl).toString();
    const isSub = isSubPlaylist || /\.m3u8(?:\?|$)/i.test(abs);
    if (!isSub && !isKeyUri && directSegments && (!/^https:\/\//i.test(String(origin || '')) || /^https:\/\//i.test(abs))) {
      return abs;
    }
    const sp = new URLSearchParams({ u: abs });
    if (hB64) sp.set('h', hB64);
    if (px) sp.set('px', px);
    return `${origin}${routePrefix}${isSub ? '/hls' : '/seg'}?${sp.toString()}`;
  };

  const optMaster = optimizeMasterLines(m3uTxt, mapUri);
  if (optMaster !== null) return optMaster;

  const lines = String(m3uTxt || '').split(/\r?\n/);
  const out = [];
  let expectVariant = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { out.push(line); continue; }
    if (t.startsWith('#')) {
      if (t.startsWith('#EXT-X-STREAM-INF')) expectVariant = true;
      const isMediaSub = /^#EXT-X-MEDIA:/i.test(t) && /TYPE=(?:AUDIO|SUBTITLES)/i.test(t);
      const isKeyTag = /^#EXT-X-KEY:/i.test(t);
      out.push(line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${mapUri(uri, isMediaSub, isKeyTag)}"`));
      continue;
    }
    out.push(mapUri(t, expectVariant, false));
    expectVariant = false;
  }
  return out.join('\n');
}

async function resolveGeoHlsViaPoolKind(poolKind, targetUrl, headers = {}, opts = {}) {
  const isGlobal = poolKind === 'global';
  const routePrefix = isGlobal ? '/global-proxy' : '/in-proxy';
  const timeoutMs = opts.timeoutMs || 3800;
  const hB64 = opts.hB64 || (headers && Object.keys(headers).length ? Buffer.from(JSON.stringify(headers), 'utf8').toString('base64url') : '');
  const cacheKey = `${poolKind}|${targetUrl}|${hB64}|${opts.origin || ''}`;
  const now = Date.now();
  const hit = !opts.force && IN_HLS_CACHE.get(cacheKey);
  if (hit && hit.exp > now) {
    if (opts.prefetch !== false && hit.res && hit.res.watcherInfo) {
      segmentBuffer.touchWatcher(hit.res.watcherInfo.watcherKey, hit.res.watcherInfo.pollFn, hit.res.watcherInfo.intervalMs);
    }
    return hit.res;
  }
  if (!opts.force && IN_HLS_INFLIGHT.has(cacheKey)) return IN_HLS_INFLIGHT.get(cacheKey);

  const task = (async () => {
    try {
      let res = null;
      if (poolKind === 'in' && /^https?:\/\/[^/]*sxcce\.dpdns\.org\/jtv\//i.test(targetUrl)) {
        const dt0 = Date.now();
        try {
          const dr = await directGetRaw(targetUrl, Object.assign({ 'User-Agent': JTV_UA }, headers || {}), 2500, 'GET');
          if (dr && dr.status < 400 && dr.body && dr.body.toString('utf8').includes('#EXTM3U')) {
            const bestPx = opts.preferredPx || (pickProxies('in', 1, true)[0] || {}).px || '';
            res = Object.assign({}, dr, { px: bestPx, ms: Date.now() - dt0 });
          } else if (dr && (dr.status === 404 || dr.status === 410)) {
            return { ok: false, dead: true, status: dr.status, q: '' };
          }
        } catch (_) {}
      }
      if (!res) {
        res = await fetchViaPoolKind(poolKind, targetUrl, headers, timeoutMs, {
          preferredPx: opts.preferredPx || '',
          requireM3u: true,
          returnHttpOnFail: true,
          waitIfEmpty: opts.waitIfEmpty !== false,
          hedgeCount: opts.hedgeCount || 4,
          singleWave: !!opts.singleWave,
        });
      }
      if (!res) {
        return { ok: false, dead: false, maybeGeo: true, status: 0, q: '' };
      }
      if (res.status === 404 || res.status === 410 || res.status >= 500) {
        return { ok: false, dead: true, status: res.status, q: '' };
      }
      if (isGeoHttpStatus(res.status) || res.status >= 400) {
        return { ok: false, dead: false, maybeGeo: true, status: res.status, q: '' };
      }
      const txt = res.body.toString('utf8');
      if (!txt.includes('#EXTM3U')) {
        return { ok: false, dead: true, status: res.status, q: '' };
      }

      let q = '';
      const heights = [...txt.matchAll(/RESOLUTION=\d+x(\d+)/gi)].map((m) => Number(m[1])).filter(Boolean);
      if (heights.length) {
        const mx = Math.max(...heights);
        q = mx >= 2000 ? '2160' : mx >= 1350 ? '1440' : mx >= 900 ? '1080' : mx >= 600 ? '720' : mx >= 420 ? '480' : '360';
      } else if (/#EXT-X-STREAM-INF/i.test(txt)) {
        const namedQ = [...txt.matchAll(/NAME="[^"]*?\b(2160|1440|1080|720|540|480|360)p?\b[^"]*"/gi)].map((m) => Number(m[1])).filter(Boolean);
        if (namedQ.length) {
          const mx = Math.max(...namedQ);
          q = mx >= 2000 ? '2160' : mx >= 1350 ? '1440' : mx >= 900 ? '1080' : mx >= 600 ? '720' : mx >= 420 ? '480' : '360';
        } else {
          const bws = [...txt.matchAll(/(?:AVERAGE-)?BANDWIDTH=(\d+)/gi)].map((m) => Number(m[1])).filter(Boolean);
          if (bws.length) {
            const mx = Math.max(...bws);
            q = mx >= 2200000 ? '1080' : mx >= 900000 ? '720' : mx >= 450000 ? '480' : '360';
          }
        }
      }

      const meta = extractPlaylistMeta(txt, res.finalUrl || targetUrl);

      // Verify near-live-edge segment if media playlist directly contains #EXTINF
      const probeSegUrl = meta.segUrls.length >= 2 ? meta.segUrls[meta.segUrls.length - 2] : meta.segUrls[0];
      if (txt.includes('#EXTINF') && !opts.skipSegProbe && probeSegUrl) {
        try {
          const segRes = await fetchViaPoolKind(poolKind, probeSegUrl, Object.assign({ Range: 'bytes=0-63' }, headers || {}), 2500, {
            preferredPx: res.px,
            returnHttpOnFail: true,
            waitIfEmpty: false,
            hedgeCount: 2,
          });
          if (segRes && (segRes.status === 404 || segRes.status === 410 || segRes.status === 260 || segRes.status >= 500)) {
            return { ok: false, dead: true, status: segRes.status, q: '' };
          }
        } catch (_) {}
      }

      const directSegments = (!meta.isMaster && meta.segUrls.length > 0 && opts.origin && probeSegUrl)
        ? await canDirectStreamGeoSegment(probeSegUrl, headers, opts.origin, poolKind)
        : false;
      const m3u8 = opts.origin
        ? rewriteInGeoPlaylist(txt, res.finalUrl || targetUrl, { origin: opts.origin, hB64, px: res.px, routePrefix, directSegments })
        : txt;

      let watcherInfo = null;
      if (opts.prefetch !== false && opts.origin) {
        if (meta.isMaster && meta.subUrls.length) {
          // Warm highest-resolution variant + default audio track (if present) on master load
          if (!opts.force) {
            const geoSubs = [...new Set([meta.topSubUrl || meta.subUrls[0], meta.audioSubUrl].filter(Boolean))];
            for (const su of geoSubs) {
              resolveGeoHlsViaPoolKind(poolKind, su, headers, Object.assign({}, opts, { preferredPx: res.px, force: false, skipSegProbe: true, startWatcher: false })).catch(() => {});
            }
          }
        } else if (meta.segUrls.length && !directSegments) {
          const intervalMs = Math.max(1200, Math.min(2500, Math.round((meta.targetDurSec || 3) * 500)));
          const watcherKey = `${poolKind}-hls|${cacheKey}`;
          const hadWatcher = segmentBuffer.hasWatcher(watcherKey);
          watcherInfo = {
            watcherKey,
            intervalMs,
            pollFn: async () => {
              await resolveGeoHlsViaPoolKind(poolKind, targetUrl, headers, Object.assign({}, opts, { preferredPx: res.px, force: true, skipSegProbe: true }));
            },
          };
          if (!opts.force && opts.startWatcher !== false) {
            segmentBuffer.touchWatcher(watcherKey, watcherInfo.pollFn, intervalMs);
          }
          const entrySegUrl = meta.segUrls[Math.max(0, meta.segUrls.length - 3)];
          const warmP = prefetchHlsPlaylistMedia(meta, headers, {
            useIn: !isGlobal,
            useGlobal: isGlobal,
            preferredPx: res.px,
            timeoutMs: 13500,
          }, watcherInfo).catch(() => {});
          if (!opts.force && !hadWatcher && entrySegUrl && !segmentBuffer.isCached(hlsSegCacheKey(entrySegUrl, !isGlobal, isGlobal))) {
            await Promise.race([warmP, new Promise((r) => setTimeout(r, 900))]);
          }
        }
      }

      const out = {
        ok: true,
        dead: false,
        status: res.status,
        q,
        px: res.px,
        ms: res.ms,
        finalUrl: res.finalUrl || targetUrl,
        m3u8,
        directSegments,
        watcherInfo,
      };
      if (IN_HLS_CACHE.size > 200) IN_HLS_CACHE.clear();
      IN_HLS_CACHE.set(cacheKey, { res: out, exp: Date.now() + (meta.isMaster ? 60000 : 250) });
      return out;
    } catch (e) {
      return { ok: false, dead: false, maybeGeo: true, err: String((e && e.message) || e), q: '' };
    } finally {
      IN_HLS_INFLIGHT.delete(cacheKey);
    }
  })();

  if (!opts.force) IN_HLS_INFLIGHT.set(cacheKey, task);
  return task;
}

async function resolveGeoHlsViaInPool(targetUrl, headers = {}, opts = {}) {
  return resolveGeoHlsViaPoolKind('in', targetUrl, headers, opts);
}

async function resolveGeoHlsViaGlobalPool(targetUrl, headers = {}, opts = {}) {
  return resolveGeoHlsViaPoolKind('global', targetUrl, headers, opts);
}

async function fetchSegmentWithFailover(targetUrl, headers = {}, preferredPx = '', timeoutMs = 14000, requireJtvOk = false) {
  return fetchViaInPool(targetUrl, headers, timeoutMs, {
    preferredPx,
    requireJtvOk,
    returnHttpOnFail: true,
    waitIfEmpty: true,
    hedgeCount: 5,
  });
}

function getStatus() {
  const now = Date.now();
  const gActive = POOL.global.filter(x => !x.cd || x.cd <= now);
  const inActive = POOL.in.filter(x => !x.cd || x.cd <= now);
  return {
    global: {
      total: POOL.global.length,
      ready: gActive.length,
      harvested: POOL.stats.globalHarvested,
      tested: POOL.stats.globalTested,
      lastAt: POOL.stats.lastGlobalAt ? new Date(POOL.stats.lastGlobalAt).toISOString() : null,
      refreshing: POOL.stats.refreshingGlobal,
      top: gActive.slice(0, 10).map(x => ({ px: x.px, ms: x.ms, ok: x.ok, fail: x.fail })),
    },
    in: {
      total: POOL.in.length,
      ready: inActive.length,
      jtvReady: inActive.filter(x => x.jtvOk).length,
      jtvDashReady: inActive.filter(x => x.jtvDashOk).length,
      slivReady: inActive.filter(x => x.slivOk).length,
      ltvReady: inActive.filter(x => x.ltvOk).length,
      streamReady: inActive.filter(x => x.streamOk).length,
      harvested: POOL.stats.inHarvested,
      tested: POOL.stats.inTested,
      lastAt: POOL.stats.lastInAt ? new Date(POOL.stats.lastInAt).toISOString() : null,
      refreshing: POOL.stats.refreshingIn,
      proxies: inActive.slice(0, 35).map(x => ({ px: x.px, ip: x.ip, ms: x.ms, loc: x.loc, jtvOk: x.jtvOk, jtvDashOk: !!x.jtvDashOk, slivOk: !!x.slivOk, ltvOk: x.ltvOk, streamOk: x.streamOk, akamaiBlocked: !!x.akamaiBlocked, ok: x.ok, fail: x.fail })),
    },
    tokenStats: {
      directOk: POOL.stats.tokenDirectOk,
      relayFallback: POOL.stats.tokenRelayFallback,
      err: POOL.stats.tokenErr,
    },
  };
}

async function recheckCachedIn() {
  if (!POOL.in.length) return;
  const cached = POOL.in.slice(0, 80);
  const alive = await runBatch(cached, async (entry) => {
    const geo = await verifyInGeoStage(entry.px);
    if (!geo) return null;
    const ip = geo.ip || entry.ip;
    return Object.assign({}, entry, { ms: geo.ms, ip, akamaiBlocked: !!(geo.akamaiBlocked || isCloudDatacenterIp(ip)), cd: 0, fail: 0, verifiedAt: Date.now() });
  }, 20);
  if (alive.length) {
    POOL.in = alive.sort((a, b) => (b.streamOk ? 1 : 0) - (a.streamOk ? 1 : 0) || (a.ms - b.ms));
  }
}

function startDaemon() {
  loadPoolDisk();
  const boot = setTimeout(async () => {
    refreshGlobalPool().catch(() => {});
    await recheckCachedIn().catch(() => {});
    refreshInPool().catch(() => {});
  }, 150);
  if (boot.unref) boot.unref();
  const scheduleIn = () => {
    const readyIn = POOL.in.filter((x) => !x.cd || x.cd <= Date.now()).length;
    const wait = readyIn < 18 ? 2 * 60 * 1000 : 6 * 60 * 1000;
    const t = setTimeout(() => {
      refreshInPool().catch(() => {}).finally(scheduleIn);
    }, wait);
    if (t.unref) t.unref();
  };
  const scheduleGlb = () => {
    const readyG = POOL.global.filter((x) => !x.cd || x.cd <= Date.now()).length;
    const wait = readyG < 24 ? 2 * 60 * 1000 : 8 * 60 * 1000;
    const t = setTimeout(() => {
      refreshGlobalPool().catch(() => {}).finally(scheduleGlb);
    }, wait);
    if (t.unref) t.unref();
  };
  scheduleIn();
  scheduleGlb();
}

module.exports = {
  POOL,
  isGeoHttpStatus,
  isCloudDatacenterIp,
  getStickyPx,
  setStickyPx,
  pickProxies,
  blockHostPx,
  isHostPxBlocked,
  openTunnel,
  directGetRaw,
  fetchViaProxy,
  fetchViaInPool,
  fetchViaGlobalPool,
  fetchSegmentWithFailover,
  fetchCachedHlsSegment,
  fetchM3uViaHedge,
  resolveTokenM3u8,
  resolveGeoHlsViaInPool,
  resolveGeoHlsViaGlobalPool,
  rewriteTokenPlaylist,
  rewriteInGeoPlaylist,
  optimizeMasterLines,
  snapMasterRung,
  normMasterMaxBw,
  extractPlaylistMeta,
  prefetchHlsPlaylistMedia,
  canDirectStreamSegment,
  canDirectStreamGeoSegment,
  harvestInCandidates,
  refreshGlobalPool,
  refreshInPool,
  ensureInPool,
  loadPoolDisk,
  getStatus,
  startDaemon,
};
