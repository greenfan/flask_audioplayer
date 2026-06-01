const MP3_CACHE = "mp3-offline-v1";

const streamIdFromPath = (pathname) => {
  const match = pathname.match(/^\/api\/stream\/(\d+)$/);
  return match ? Number(match[1]) : null;
};

const buildCacheUrl = (id, origin) => `${origin}/api/stream/${id}?offline_cache=1`;

const postToClients = async (payload) => {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
  clients.forEach((client) => client.postMessage(payload));
};

const readRange = (header, total) => {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header || "");
  if (!match) return null;
  const rawStart = match[1];
  const rawEnd = match[2];
  let start;
  let end;
  if (rawStart === "" && rawEnd === "") return null;
  if (rawStart === "") {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, total - suffixLength);
    end = total - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === "" ? total - 1 : Number(rawEnd);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0) return null;
  if (start >= total) return null;
  end = Math.min(end, total - 1);
  return { start, end };
};

const createPartialResponse = async (cachedResponse, rangeHeader) => {
  const blob = await cachedResponse.blob();
  const parsed = readRange(rangeHeader, blob.size);
  if (!parsed) return cachedResponse;
  const { start, end } = parsed;
  const partialBlob = blob.slice(start, end + 1);
  const headers = new Headers(cachedResponse.headers);
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);
  headers.set("Content-Length", String(end - start + 1));
  headers.set("Accept-Ranges", "bytes");
  return new Response(partialBlob, {
    status: 206,
    statusText: "Partial Content",
    headers,
  });
};

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const trackId = streamIdFromPath(url.pathname);
  if (trackId == null) return;

  event.respondWith((async () => {
    const cache = await caches.open(MP3_CACHE);
    const cacheKey = buildCacheUrl(trackId, self.location.origin);
    const rangeHeader = request.headers.get("range");

    try {
      const networkResponse = await fetch(request);
      const shouldPersist = networkResponse.ok && networkResponse.status === 200 && !rangeHeader;
      if (shouldPersist) {
        await cache.put(cacheKey, networkResponse.clone());
        await postToClients({ type: "offline-cache-saved", trackId });
      }
      return networkResponse;
    } catch (err) {
      const cached = await cache.match(cacheKey);
      if (!cached) {
        await postToClients({
          type: "offline-cache-miss",
          trackId,
          reason: err instanceof Error ? err.message : "network failed",
        });
        throw err;
      }
      await postToClients({ type: "offline-cache-hit", trackId });
      if (rangeHeader) {
        return createPartialResponse(cached, rangeHeader);
      }
      return cached;
    }
  })());
});
