(() => {
  const DB_NAME = "stealth-offline-cache";
  const DB_VERSION = 1;
  const STORE = "tracks";
  const SW_CACHE = "mp3-offline-v1";
  const blobUrls = new Map();
  const inflight = new Map();

  const nowIso = () => new Date().toISOString();

  const streamUrl = (trackId, offline = true) =>
    new URL(`/api/stream/${trackId}${offline ? "?offline_cache=1" : ""}`, location.origin).href;

  const openDb = () => new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("indexeddb unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "trackId" });
        store.createIndex("status", "status", { unique: false });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("db open failed"));
  });

  const withStore = async (mode, fn) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let result;
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("transaction failed"));
      };
      Promise.resolve(fn(store))
        .then((value) => { result = value; })
        .catch((err) => {
          tx.abort();
          reject(err);
        });
    });
  };

  const get = (trackId) => withStore("readonly", (store) => new Promise((resolve, reject) => {
    const req = store.get(trackId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error("get failed"));
  }));

  const put = (entry) => withStore("readwrite", (store) => new Promise((resolve, reject) => {
    const req = store.put(entry);
    req.onsuccess = () => resolve(entry);
    req.onerror = () => reject(req.error || new Error("put failed"));
  }));

  const upsertStatus = async (trackId, next) => {
    const prev = await get(trackId);
    const merged = {
      trackId,
      status: "unknown",
      storage: prev?.storage || "idb",
      cacheKey: streamUrl(trackId, true),
      attempts: 0,
      updatedAt: nowIso(),
      createdAt: prev?.createdAt || nowIso(),
      ...prev,
      ...next,
      trackId,
      updatedAt: nowIso(),
    };
    return put(merged);
  };

  const hasSwCache = () => "caches" in window && window.isSecureContext;

  const hasIdbCache = () => "indexedDB" in window;

  const hasActiveSw = () => "serviceWorker" in navigator && !!navigator.serviceWorker.controller;

  const isSwCached = async (trackId) => {
    if (!hasSwCache()) return false;
    try {
      const cache = await caches.open(SW_CACHE);
      const keys = [
        streamUrl(trackId, true),
        streamUrl(trackId, false),
      ];
      for (const key of keys) {
        if (await cache.match(key)) return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  };

  const hasBlob = async (trackId) => {
    const entry = await get(trackId);
    return !!(entry && entry.blob instanceof Blob && entry.blob.size > 0);
  };

  const isCached = async (trackId) => {
    if (await isSwCached(trackId)) return true;
    return hasBlob(trackId);
  };

  const revokeBlobUrl = (trackId) => {
    const url = blobUrls.get(trackId);
    if (!url) return;
    URL.revokeObjectURL(url);
    blobUrls.delete(trackId);
  };

  const getBlobUrl = async (trackId) => {
    if (blobUrls.has(trackId)) return blobUrls.get(trackId);
    const entry = await get(trackId);
    if (!entry?.blob || !(entry.blob instanceof Blob) || entry.blob.size === 0) return null;
    const url = URL.createObjectURL(entry.blob);
    blobUrls.set(trackId, url);
    return url;
  };

  const saveBlob = async (trackId, blob, sizeBytes = null) => {
    const prev = await get(trackId);
    revokeBlobUrl(trackId);
    await put({
      trackId,
      status: "cached",
      storage: "idb",
      blob,
      sizeBytes: sizeBytes ?? blob.size,
      lastError: null,
      cachedAt: nowIso(),
      updatedAt: nowIso(),
      createdAt: prev?.createdAt || nowIso(),
      attempts: prev?.attempts || 1,
      cacheKey: streamUrl(trackId, true),
    });
  };

  const saveToCacheApi = async (trackId, blob, contentType) => {
    if (!hasSwCache()) return false;
    try {
      const cache = await caches.open(SW_CACHE);
      const response = new Response(blob, {
        headers: { "Content-Type": contentType || "audio/mpeg" },
      });
      await cache.put(streamUrl(trackId, true), response);
      return isSwCached(trackId);
    } catch (_) {
      return false;
    }
  };

  const dumpUrl = (trackId) =>
    new URL(`/api/offline-cache/dump/${trackId}`, location.origin).href;

  const listAllTrackIds = async () => {
    const ids = new Set();
    if (hasIdbCache()) {
      try {
        await withStore("readonly", (store) => new Promise((resolve, reject) => {
          const req = store.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) {
              resolve();
              return;
            }
            if (cursor.value?.trackId != null) ids.add(cursor.value.trackId);
            cursor.continue();
          };
          req.onerror = () => reject(req.error || new Error("cursor failed"));
        }));
      } catch (_) { /* ignore */ }
    }
    if (hasSwCache()) {
      try {
        const cache = await caches.open(SW_CACHE);
        const keys = await cache.keys();
        keys.forEach((req) => {
          const match = req.url.match(/\/api\/stream\/(\d+)/);
          if (match) ids.add(Number(match[1]));
        });
      } catch (_) { /* ignore */ }
    }
    return [...ids].sort((a, b) => a - b);
  };

  const getTrackBlob = async (trackId) => {
    const entry = await get(trackId);
    if (entry?.blob instanceof Blob && entry.blob.size > 0) {
      return { blob: entry.blob, storage: entry.storage || "idb" };
    }
    if (!hasSwCache()) return null;
    try {
      const cache = await caches.open(SW_CACHE);
      const keys = [streamUrl(trackId, true), streamUrl(trackId, false)];
      for (const key of keys) {
        const hit = await cache.match(key);
        if (hit) {
          const blob = await hit.blob();
          if (blob.size > 0) return { blob, storage: "sw" };
        }
      }
    } catch (_) { /* ignore */ }
    return null;
  };

  const dumpAllToServer = async (onProgress) => {
    const trackIds = await listAllTrackIds();
    if (!trackIds.length) {
      return { uploaded: 0, skipped: 0, failed: 0, trackIds: [] };
    }

    let uploaded = 0;
    let skipped = 0;
    let failed = 0;
    const manifest = [];

    for (let i = 0; i < trackIds.length; i++) {
      const trackId = trackIds[i];
      onProgress?.({ phase: "track", trackId, index: i + 1, total: trackIds.length });

      const hit = await getTrackBlob(trackId);
      if (!hit) {
        skipped += 1;
        continue;
      }

      try {
        const res = await fetch(dumpUrl(trackId), {
          method: "POST",
          headers: {
            "Content-Type": hit.blob.type || "audio/mpeg",
            "X-Cache-Source": hit.storage || "browser",
          },
          body: hit.blob,
        });
        if (!res.ok) throw new Error(`upload status ${res.status}`);
        uploaded += 1;
        const meta = await get(trackId).catch(() => null);
        manifest.push({
          track_id: trackId,
          bytes: hit.blob.size,
          storage: hit.storage,
          cached_at: meta?.cachedAt || null,
        });
      } catch (_) {
        failed += 1;
      }
    }

    onProgress?.({ phase: "manifest" });
    try {
      await fetch("/api/offline-cache/manifest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client: navigator.userAgent,
          tracks: manifest,
        }),
      });
    } catch (_) { /* manifest is best-effort */ }

    return { uploaded, skipped, failed, trackIds };
  };

  const prefetchTrack = async (trackId) => {
    if (inflight.has(trackId)) return inflight.get(trackId);

    const job = (async () => {
      const res = await fetch(streamUrl(trackId, false), {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`prefetch status ${res.status}`);

      const blob = await res.blob();
      if (!blob.size) throw new Error("empty audio blob");

      const contentType = res.headers.get("Content-Type") || "audio/mpeg";
      const cacheSaved = await saveToCacheApi(trackId, blob, contentType);
      if (cacheSaved) {
        return { storage: "sw", size: blob.size };
      }

      if (!hasIdbCache()) {
        throw new Error("browser blocked storage (try normal browsing window)");
      }

      try {
        await saveBlob(trackId, blob, blob.size);
        return { storage: "idb", size: blob.size };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "indexeddb write failed";
        throw new Error(`${msg} — private windows often block offline cache`);
      }
    })();

    inflight.set(trackId, job);
    try {
      return await job;
    } finally {
      inflight.delete(trackId);
    }
  };

  window.OfflineCacheMeta = {
    hasSwCache,
    hasIdbCache,
    hasActiveSw,
    requestPersistentStorage: async () => {
      if (!navigator.storage || !navigator.storage.persist) return false;
      try {
        return await navigator.storage.persist();
      } catch (_) {
        return false;
      }
    },
    get,
    isCached,
    isSwCached,
    hasBlob,
    getBlobUrl,
    revokeBlobUrl,
    saveBlob,
    prefetchTrack,
    listAllTrackIds,
    getTrackBlob,
    dumpAllToServer,
    markDownloading: async (trackId) => {
      const prev = await get(trackId);
      return upsertStatus(trackId, {
        status: "downloading",
        storage: hasActiveSw() ? "sw" : "idb",
        attempts: prev?.attempts ? prev.attempts + 1 : 1,
        lastError: null,
      });
    },
    markCached: async (trackId, sizeBytes = null, storage = "idb") => upsertStatus(trackId, {
      status: "cached",
      storage,
      sizeBytes,
      lastError: null,
      cachedAt: nowIso(),
    }),
    markFailed: async (trackId, reason) => upsertStatus(trackId, {
      status: "failed",
      lastError: reason || "cache failed",
    }),
  };
})();
