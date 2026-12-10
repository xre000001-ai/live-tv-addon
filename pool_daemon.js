'use strict';

// Independent background multi-node proxy scanner & trainer (Vidy-style architecture).
// Runs out-of-process with a singleton PID guard and RSS memory cap so heavy candidate
// probing never blocks the main addon event loop, while union-merging verified nodes
// into proxy_pool_cache.json for the server to hot-load.

const fs = require('fs');
const path = require('path');

const PID_FILE = path.join(__dirname, '.pool_daemon.pid');

(function enforceSingleton() {
  try {
    const prevPid = Number(String(fs.readFileSync(PID_FILE, 'utf8')).trim());
    if (prevPid > 1 && prevPid !== process.pid) {
      try {
        process.kill(prevPid, 0);
        process.exit(0);
      } catch (_) {}
    }
  } catch (_) {}
  try { fs.writeFileSync(PID_FILE, String(process.pid)); } catch (_) {}
  const cleanup = () => {
    try {
      if (Number(String(fs.readFileSync(PID_FILE, 'utf8')).trim()) === process.pid) {
        fs.unlinkSync(PID_FILE);
      }
    } catch (_) {}
  };
  process.on('exit', cleanup);
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    try {
      process.on(sig, () => {
        cleanup();
        process.exit(0);
      });
    } catch (_) {}
  }
})();

const DAEMON_RSS_CAP_MB = Number(process.env.LTV_DAEMON_CAP_MB || 150);
const rssGuard = setInterval(() => {
  try {
    const rssMb = Math.round(process.memoryUsage().rss / 1048576);
    if (rssMb > DAEMON_RSS_CAP_MB) {
      process.exit(0);
    }
  } catch (_) {}
}, 30000);
if (rssGuard.unref) rssGuard.unref();

const proxyPool = require('./proxy_pool');

const CYCLE_MS = Math.max(45000, Number(process.env.LTV_DAEMON_CYCLE_MS || 180000));
const IN_LIMIT = Math.max(200, Number(process.env.LTV_DAEMON_IN_LIMIT || 1200));
const GLB_LIMIT = Math.max(150, Number(process.env.LTV_DAEMON_GLB_LIMIT || 500));

async function runCycle() {
  const t0 = Date.now();
  proxyPool.loadPoolDisk();
  try {
    await proxyPool.refreshInPool({ candidateLimit: IN_LIMIT, fromDaemon: true });
  } catch (_) {}
  try {
    await proxyPool.refreshGlobalPool({ candidateLimit: GLB_LIMIT, fromDaemon: true });
  } catch (_) {}
  return Date.now() - t0;
}

if (require.main === module) {
  (async () => {
    for (;;) {
      const tookMs = await runCycle().catch(() => 0);
      const waitMs = Math.max(15000, CYCLE_MS - tookMs);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  })();
}

module.exports = { runCycle };
