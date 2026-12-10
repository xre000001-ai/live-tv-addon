'use strict';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 260;
const SEG_TTL_MS = 100 * 1000;
const WATCHER_IDLE_MS = 25 * 1000;
const MAX_WATCHERS = 10;

const SEG_CACHE = new Map(); // key -> { buf, contentType, status, size, at, px }
const SEG_INFLIGHT = new Map(); // key -> Promise
let totalBytes = 0;

const WATCHERS = new Map(); // key -> { timer, lastAt, running, intervalMs, pollFn }

function evictExpired() {
  const now = Date.now();
  for (const [k, v] of SEG_CACHE) {
    if (now - v.at > SEG_TTL_MS) {
      totalBytes = Math.max(0, totalBytes - v.size);
      SEG_CACHE.delete(k);
    }
  }
}

function evictOverflow(neededBytes = 0) {
  evictExpired();
  while ((SEG_CACHE.size >= MAX_ENTRIES || totalBytes + neededBytes > MAX_BYTES) && SEG_CACHE.size > 0) {
    const oldestKey = SEG_CACHE.keys().next().value;
    if (!oldestKey) break;
    const old = SEG_CACHE.get(oldestKey);
    if (old) totalBytes = Math.max(0, totalBytes - old.size);
    SEG_CACHE.delete(oldestKey);
  }
}

function deleteSeg(key) {
  const hit = SEG_CACHE.get(key);
  if (!hit) return false;
  totalBytes = Math.max(0, totalBytes - hit.size);
  SEG_CACHE.delete(key);
  return true;
}

function getSeg(key) {
  const hit = SEG_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > SEG_TTL_MS) {
    totalBytes = Math.max(0, totalBytes - hit.size);
    SEG_CACHE.delete(key);
    return null;
  }
  // Refresh LRU order
  SEG_CACHE.delete(key);
  SEG_CACHE.set(key, hit);
  return hit;
}

function setSeg(key, val) {
  if (!val || !val.buf || !val.buf.length || (val.status && val.status >= 400)) return val;
  const size = val.buf.length;
  if (size > 24 * 1024 * 1024) return val; // never let one huge file blow cache
  const prev = SEG_CACHE.get(key);
  if (prev) {
    totalBytes = Math.max(0, totalBytes - prev.size);
    SEG_CACHE.delete(key);
  }
  evictOverflow(size);
  const entry = {
    buf: val.buf,
    contentType: val.contentType || 'application/octet-stream',
    status: val.status || 200,
    px: val.px || '',
    size,
    at: Date.now(),
  };
  SEG_CACHE.set(key, entry);
  totalBytes += size;
  return entry;
}

async function getOrFetchSeg(key, fetcher) {
  const hit = getSeg(key);
  if (hit) return Object.assign({}, hit, { cacheHit: true });
  if (SEG_INFLIGHT.has(key)) return SEG_INFLIGHT.get(key);

  const p = (async () => {
    const res = await fetcher();
    if (res && res.buf && res.buf.length && (!res.status || res.status < 400)) {
      setSeg(key, res);
    }
    return Object.assign({}, res, { cacheHit: false });
  })().finally(() => {
    SEG_INFLIGHT.delete(key);
  });

  SEG_INFLIGHT.set(key, p);
  return p;
}

function prefetchSeg(key, fetcher) {
  if (getSeg(key) || SEG_INFLIGHT.has(key)) return Promise.resolve(null);
  return getOrFetchSeg(key, fetcher).catch(() => null);
}

async function prefetchBatch(items, concurrency = 4) {
  if (!Array.isArray(items) || !items.length) return;
  const todo = items.filter((it) => it && it.key && it.fetcher && !getSeg(it.key) && !SEG_INFLIGHT.has(it.key));
  if (!todo.length) return;
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (idx < todo.length) {
      const item = todo[idx++];
      try {
        await prefetchSeg(item.key, item.fetcher);
      } catch (_) {}
    }
  });
  await Promise.all(workers);
}

function stopWatcher(key) {
  const w = WATCHERS.get(key);
  if (!w) return;
  if (w.timer) clearInterval(w.timer);
  WATCHERS.delete(key);
}

function touchWatcher(key, pollFn, intervalMs = 2500) {
  if (!key || typeof pollFn !== 'function') return;
  const existing = WATCHERS.get(key);
  if (existing) {
    existing.lastAt = Date.now();
    existing.pollFn = pollFn;
    return;
  }

  if (WATCHERS.size >= MAX_WATCHERS) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [k, w] of WATCHERS) {
      if (w.lastAt < oldestAt) {
        oldestAt = w.lastAt;
        oldestKey = k;
      }
    }
    if (oldestKey) stopWatcher(oldestKey);
  }

  const clampedMs = Math.max(1000, Math.min(4000, Number(intervalMs) || 1500));
  const state = {
    lastAt: Date.now(),
    running: false,
    intervalMs: clampedMs,
    pollFn,
    timer: null,
  };
  state.timer = setInterval(async () => {
    if (Date.now() - state.lastAt > WATCHER_IDLE_MS) {
      stopWatcher(key);
      return;
    }
    if (state.running) return;
    state.running = true;
    try {
      await state.pollFn();
    } catch (_) {
    } finally {
      state.running = false;
    }
  }, clampedMs);
  if (state.timer.unref) state.timer.unref();
  WATCHERS.set(key, state);
}

function stopAllWatchers() {
  for (const key of [...WATCHERS.keys()]) stopWatcher(key);
}

function trimToBytes(targetBytes = 20 * 1024 * 1024) {
  evictExpired();
  while (totalBytes > targetBytes && SEG_CACHE.size > 0) {
    const oldestKey = SEG_CACHE.keys().next().value;
    if (!oldestKey) break;
    const old = SEG_CACHE.get(oldestKey);
    if (old) totalBytes = Math.max(0, totalBytes - old.size);
    SEG_CACHE.delete(oldestKey);
  }
  return totalBytes;
}

function clearCache() {
  stopAllWatchers();
  SEG_CACHE.clear();
  SEG_INFLIGHT.clear();
  totalBytes = 0;
}

function isCached(key) {
  return !!getSeg(key);
}

function hasWatcher(key) {
  return WATCHERS.has(key);
}

function getStats() {
  evictExpired();
  return {
    entries: SEG_CACHE.size,
    inflight: SEG_INFLIGHT.size,
    bytes: totalBytes,
    mb: Math.round((totalBytes / (1024 * 1024)) * 10) / 10,
    rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
    watchers: WATCHERS.size,
  };
}

module.exports = {
  getSeg,
  deleteSeg,
  isCached,
  setSeg,
  getOrFetchSeg,
  prefetchSeg,
  prefetchBatch,
  touchWatcher,
  stopWatcher,
  stopAllWatchers,
  trimToBytes,
  clearCache,
  hasWatcher,
  getStats,
};
