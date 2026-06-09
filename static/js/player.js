(() => {
  const audio = document.getElementById("audio");
  const playBtn = document.getElementById("play");
  const prevBtn = document.getElementById("prev");
  const nextBtn = document.getElementById("next");
  const seek = document.getElementById("seek");
  const volume = document.getElementById("volume");
  const titleEl = document.getElementById("title");
  const metaEl = document.getElementById("meta");
  const cacheStatusEl = document.getElementById("cache-status");
  const showCacheBtn = document.getElementById("show-cache-btn");
  const elapsedEl = document.getElementById("elapsed");
  const durationEl = document.getElementById("duration");
  const listEl = document.getElementById("list");
  const searchInput = document.getElementById("search");
  const searchBtn = document.getElementById("search-btn");
  const statsEl = document.getElementById("stats");
  const pagePrev = document.getElementById("page-prev");
  const pageNext = document.getElementById("page-next");
  const pageInfo = document.getElementById("page-info");
  const crumbEl = document.getElementById("crumb");
  const navTabs = document.querySelectorAll(".nav-tab");
  const defaultCountEl = document.getElementById("default-count");
  const addDefaultBtn = document.getElementById("add-default");
  const addMenuBtn = document.getElementById("add-menu-btn");
  const playlistMenu = document.getElementById("playlist-menu");
  const trackPlaylistMenu = document.createElement("ul");
  trackPlaylistMenu.id = "track-playlist-menu";
  trackPlaylistMenu.className = "playlist-menu playlist-menu-floating hidden";
  trackPlaylistMenu.setAttribute("role", "menu");
  trackPlaylistMenu.setAttribute("aria-label", "Playlists");
  document.body.appendChild(trackPlaylistMenu);
  let trackMenuAnchor = null;
  const vizCanvas = document.getElementById("viz");
  const vizModeSelect = document.getElementById("viz-mode");
  let storedViz = sessionStorage.getItem("vizMode") || "radial";
  let webVizStyle = storedViz;

  let currentId = null;
  let playlistTotal = 0;
  const pageSize = 100;
  let listOffset = 0;
  let listTotal = 0;
  let view = "genres";
  let drill = null;
  let userPaused = false;
  let wakeLock = null;
  let keepAliveOsc = null;
  let currentTrackMeta = null;
  let cacheSeeded = false;
  let activeBlobUrl = null;
  let cachedCatalog = [];

  const offlineMeta = window.OfflineCacheMeta || null;
  const hasSwController = () => offlineMeta?.hasActiveSw?.() || false;
  const offlineCacheMode = () => {
    if (!offlineMeta) return null;
    if (offlineMeta.hasIdbCache?.()) return "idb";
    if (offlineMeta.hasSwCache?.()) return "sw";
    return null;
  };
  const offlineCacheBlockReason = () => {
    if (!offlineMeta) return "cache script missing";
    if (offlineCacheMode()) return null;
    return "no browser storage";
  };
  const supportsOfflineCache = () => !!offlineCacheMode();

  const revokeActiveBlobUrl = () => {
    if (!activeBlobUrl) return;
    URL.revokeObjectURL(activeBlobUrl);
    activeBlobUrl = null;
  };

  const tryLocalPlayback = async (trackId) => {
    if (!offlineMeta || trackId == null) return false;
    const localUrl = await offlineMeta.ensurePlayableUrl(trackId);
    if (!localUrl) return false;
    revokeActiveBlobUrl();
    activeBlobUrl = localUrl;
    audio.src = localUrl;
    try {
      await audio.play();
      setCacheStatus("available (local)");
      return true;
    } catch (_) {
      return false;
    }
  };

  const resolvePlaybackSrc = async (trackId) => {
    const offlineLibrary = isCachedPlaylistView();

    if (offlineMeta) {
      const preferLocal = offlineLibrary
        || !navigator.onLine
        || (await offlineMeta.isCached(trackId));
      if (preferLocal) {
        const localUrl = await offlineMeta.ensurePlayableUrl(trackId);
        if (localUrl) return { src: localUrl, local: true };
      }
      if (offlineLibrary || !navigator.onLine) {
        return null;
      }
    } else if (offlineLibrary || !navigator.onLine) {
      return null;
    }

    return { src: `/api/stream/${trackId}`, local: false };
  };

  const setCacheStatus = (text) => {
    if (!cacheStatusEl) return;
    cacheStatusEl.textContent = `offline cache: ${text}`;
  };

  const fmt = (s) => {
    if (!isFinite(s) || s < 0) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const escapeHtml = (s) => {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  };

  const persistCacheTrackMeta = (trackId, t) => {
    if (!offlineMeta?.attachTrackMeta || trackId == null || !t) return;
    offlineMeta.attachTrackMeta(trackId, {
      title: t.title || "",
      creator: t.creator || "",
      album: t.album || "",
      genre: t.genre || "",
    }).catch(() => {});
  };

  const setNowPlaying = (t) => {
    currentTrackMeta = t;
    if (t?.id != null) persistCacheTrackMeta(t.id, t);
    titleEl.textContent = t.title || "—";
    metaEl.textContent = [t.creator, t.album, t.genre].filter(Boolean).join(" · ") || t.path || "—";
    document.querySelectorAll(".browse-list li.track-row").forEach((li) => {
      li.classList.toggle("active", Number(li.dataset.id) === t.id);
    });
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "—",
        artist: t.creator || "",
        album: t.album || "",
      });
    }
  };

  const requestWakeLock = async () => {
    if (!("wakeLock" in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (_) { /* unsupported or denied */ }
  };

  const releaseWakeLock = async () => {
    if (!wakeLock) return;
    try { await wakeLock.release(); } catch (_) { /* ignore */ }
    wakeLock = null;
  };

  const startKeepAlive = () => {
    initAudioGraph();
    if (!audioCtx || keepAliveOsc) return;
    keepAliveOsc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.0001;
    keepAliveOsc.connect(gain);
    gain.connect(audioCtx.destination);
    keepAliveOsc.start();
  };

  const stopKeepAlive = () => {
    if (!keepAliveOsc) return;
    try { keepAliveOsc.stop(); } catch (_) { /* already stopped */ }
    keepAliveOsc.disconnect();
    keepAliveOsc = null;
  };

  const isCachedPlaylistView = () => view === "cached";

  const cachedPlaybackIds = () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) return cachedCatalog.map((t) => t.id);
    return cachedCatalog
      .filter((t) => {
        const hay = `${t.title} ${t.creator} ${t.album} ${t.genre} ${t.id}`.toLowerCase();
        return hay.includes(q);
      })
      .map((t) => t.id);
  };

  const playNextInList = async (ids) => {
    if (currentId == null || !ids.length) return;
    const idx = ids.indexOf(currentId);
    if (idx >= 0 && idx < ids.length - 1) {
      await loadTrack(ids[idx + 1]);
      return;
    }
    playBtn.textContent = "▶";
  };

  const playNextGlobal = async () => {
    if (currentId == null) return;
    if (isCachedPlaylistView()) {
      await playNextInList(cachedPlaybackIds());
      return;
    }
    let nextId = currentId + 1;
    while (nextId < playlistTotal) {
      const res = await fetch(`/api/track/${nextId}`);
      if (res.ok) {
        const t = await res.json();
        if (t.exists) {
          await loadTrack(nextId);
          return;
        }
      }
      nextId += 1;
    }
    playBtn.textContent = "▶";
  };

  const refreshCachedCatalog = async () => {
    if (!offlineMeta?.listPlayableTracks) {
      cachedCatalog = [];
      return;
    }
    const playable = await offlineMeta.listPlayableTracks();
    const items = [];
    for (const row of playable) {
      let title = row.title;
      let creator = row.creator;
      let album = row.album;
      let genre = row.genre;
      if (!title && navigator.onLine && view !== "cached") {
        try {
          const res = await fetch(`/api/track/${row.trackId}`);
          if (res.ok) {
            const t = await res.json();
            title = t.title || title;
            creator = t.creator || creator;
            album = t.album || album;
            genre = t.genre || genre;
            persistCacheTrackMeta(row.trackId, t);
          }
        } catch (_) { /* offline */ }
      }
      items.push({
        id: row.trackId,
        title: title || `Track ${row.trackId}`,
        creator: creator || "",
        album: album || "",
        genre: genre || "",
        exists: true,
      });
    }
    cachedCatalog = items;
  };

  const trackMetaFromCache = async (id) => {
    const hit = cachedCatalog.find((c) => c.id === id);
    const meta = await offlineMeta?.get(id).catch(() => null);
    return {
      id,
      title: hit?.title || meta?.title || `Track ${id}`,
      creator: hit?.creator || meta?.creator || "",
      album: hit?.album || meta?.album || "",
      genre: hit?.genre || meta?.genre || "",
      exists: true,
      path: "",
    };
  };

  const loadTrack = async (id, autoplay = true) => {
    let t = null;

    if (isCachedPlaylistView()) {
      t = await trackMetaFromCache(id);
      if (!offlineMeta || !(await offlineMeta.isCached(id))) {
        metaEl.textContent = "not in offline cache";
        setCacheStatus("missing from cache");
        return;
      }
    } else {
      try {
        const res = await fetch(`/api/track/${id}`);
        if (res.ok) t = await res.json();
      } catch (_) { /* offline */ }

      if (!t && offlineMeta) {
        t = await trackMetaFromCache(id);
      }

      if (!t) return;
      if (!t.exists && !(await offlineMeta?.isCached?.(id))) {
        metaEl.textContent = "file missing on server";
        return;
      }
    }

    currentId = id;
    setNowPlaying(t);
    updatePlaylistButtons();

    revokeActiveBlobUrl();
    const playback = await resolvePlaybackSrc(id);
    if (!playback?.src) {
      metaEl.textContent = `${[t.creator, t.album, t.genre].filter(Boolean).join(" · ") || t.title} · cache unreadable`;
      setCacheStatus("offline playback failed");
      playBtn.textContent = "▶";
      return;
    }

    if (playback.local) {
      audio.removeAttribute("crossorigin");
    } else {
      audio.setAttribute("crossorigin", "anonymous");
    }

    audio.src = playback.src;
    if (playback.local) activeBlobUrl = playback.src;

    if (isCachedPlaylistView()) {
      setCacheStatus("available (local)");
    } else {
      seedTrackOfflineCache(id);
    }

    if (autoplay) {
      try { await audio.play(); } catch (_) { /* gesture */ }
    }
    playBtn.textContent = audio.paused ? "▶" : "❚❚";
  };

  const seedTrackOfflineCache = async (trackId) => {
    if (!supportsOfflineCache() || trackId == null) return;
    if (isCachedPlaylistView()) return;
    if (!navigator.onLine) {
      const alreadyCached = await offlineMeta.isCached(trackId);
      if (alreadyCached && trackId === currentId) setCacheStatus("available (local)");
      return;
    }
    try {
      const alreadyCached = await offlineMeta.isCached(trackId);
      if (alreadyCached) {
        const meta = await offlineMeta.get(trackId).catch(() => null);
        const storage = meta?.storage || (await offlineMeta.isSwCached(trackId) ? "sw" : "idb");
        await offlineMeta.markCached(trackId, meta?.sizeBytes || null, storage);
        if (trackId === currentId) {
          setCacheStatus(storage === "idb" ? "available (temp)" : "available");
        }
        if (isCachedPlaylistView()) refreshCachedCatalog().then(() => loadBrowse());
        return;
      }

      await offlineMeta.markDownloading(trackId);
      if (trackId === currentId) setCacheStatus("caching...");

      const result = await offlineMeta.prefetchTrack(trackId);
      await offlineMeta.markCached(trackId, result.size, result.storage);
      if (currentTrackMeta && trackId === currentId) {
        persistCacheTrackMeta(trackId, currentTrackMeta);
      }

      if (trackId === currentId) {
        setCacheStatus(result.storage === "idb" ? "available (temp)" : "available");
      }
      if (isCachedPlaylistView()) refreshCachedCatalog().then(() => loadBrowse());
    } catch (err) {
      const reason = err instanceof Error ? err.message : "prefetch failed";
      await offlineMeta.markFailed(trackId, reason);
      if (trackId === currentId) setCacheStatus(`failed (${reason})`);
    }
  };

  const updateCrumb = () => {
    if (!drill) {
      crumbEl.classList.add("hidden");
      crumbEl.innerHTML = "";
      return;
    }
    const label = drill.type === "genre" ? "Genres" : "Artists";
    crumbEl.classList.remove("hidden");
    crumbEl.innerHTML = `<button type="button" id="crumb-back">← ${label}</button> · ${escapeHtml(drill.name)}`;
    document.getElementById("crumb-back").addEventListener("click", () => {
      drill = null;
      listOffset = 0;
      updateCrumb();
      loadBrowse();
    });
  };

  const setView = (v) => {
    view = v;
    drill = null;
    listOffset = 0;
    navTabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.view === v));
    updateCrumb();
    loadBrowse();
  };

  const showCachedPlaylist = async () => {
    if (!supportsOfflineCache()) {
      setCacheStatus("cache unavailable");
      return;
    }
    pageInfo.textContent = "loading cache…";
    await refreshCachedCatalog();
    statsEl.textContent = `${cachedCatalog.length} cached (offline library)`;
    setView("cached");
  };

  const renderGroups = (items, label) => {
    const q = searchInput.value.trim().toLowerCase();
    const filtered = q
      ? items.filter((g) => g.name.toLowerCase().includes(q))
      : items;
    listEl.innerHTML = "";
    filtered.forEach((g) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="label">${escapeHtml(g.name)}</span><span class="count">${g.count}</span>`;
      li.addEventListener("click", () => {
        drill = { type: view === "artists" ? "artist" : "genre", name: g.name };
        listOffset = 0;
        updateCrumb();
        loadBrowse();
      });
      listEl.appendChild(li);
    });
    pagePrev.disabled = pageNext.disabled = true;
    pageInfo.textContent = q ? `${label} · ${filtered.length} match` : `${label} · ${filtered.length}`;
  };

  const refreshDefaultCount = async () => {
    try {
      const res = await fetch("/api/playlists/DEFAULT");
      if (!res.ok) return;
      const data = await res.json();
      if (defaultCountEl) defaultCountEl.textContent = `(${data.count})`;
    } catch (_) { /* ignore */ }
  };

  const isDefaultPlaylistView = () => view === "default";

  const isPlayerPlaylistBtn = (btn) => btn === addDefaultBtn || btn === addMenuBtn;

  const flashButtonOk = (btn, okText, restoreText) => {
    btn.textContent = okText;
    btn.classList.add("added");
    setTimeout(() => {
      btn.textContent = restoreText;
      btn.classList.remove("added");
      btn.disabled = isPlayerPlaylistBtn(btn) ? currentId == null : false;
    }, 900);
  };

  const updatePlaylistButtons = () => {
    const hasTrack = currentId != null;
    if (addDefaultBtn) addDefaultBtn.disabled = !hasTrack;
    if (addMenuBtn) addMenuBtn.disabled = !hasTrack;
  };

  const addToPlaylist = async (name, trackId, btn, restoreText) => {
    if (trackId == null || !btn) return false;
    btn.disabled = true;
    try {
      const res = await fetch(`/api/playlists/${encodeURIComponent(name)}/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track_id: trackId }),
      });
      if (!res.ok) {
        btn.disabled = isPlayerPlaylistBtn(btn) ? currentId == null : false;
        return false;
      }
      flashButtonOk(btn, "✓", restoreText);
      if (name === "DEFAULT") refreshDefaultCount();
      return true;
    } catch (_) {
      btn.disabled = isPlayerPlaylistBtn(btn) ? currentId == null : false;
      return false;
    }
  };

  const addToDefault = async (trackId, btn) => {
    await addToPlaylist("DEFAULT", trackId, btn, "+");
  };

  const closePlayerPlaylistMenu = () => {
    if (!playlistMenu || !addMenuBtn) return;
    playlistMenu.classList.add("hidden");
    addMenuBtn.setAttribute("aria-expanded", "false");
  };

  const closeTrackPlaylistMenu = () => {
    trackPlaylistMenu.classList.add("hidden");
    if (trackMenuAnchor) {
      trackMenuAnchor.setAttribute("aria-expanded", "false");
      trackMenuAnchor = null;
    }
  };

  const closeAllPlaylistMenus = () => {
    closePlayerPlaylistMenu();
    closeTrackPlaylistMenu();
  };

  const positionFloatingMenu = (menuEl, anchorEl) => {
    const r = anchorEl.getBoundingClientRect();
    menuEl.style.top = `${r.bottom + 4}px`;
    menuEl.style.left = `${Math.max(8, r.right - menuEl.offsetWidth)}px`;
  };

  const fillPlaylistMenu = async (menuEl, trackId, triggerBtn) => {
    menuEl.innerHTML = '<li class="playlist-menu-muted" role="none">loading…</li>';
    try {
      const res = await fetch("/api/playlists");
      if (!res.ok) throw new Error("load failed");
      const data = await res.json();
      const playlists = (data.playlists || []).filter((pl) => pl.name !== "DEFAULT");

      menuEl.innerHTML = "";
      if (!playlists.length) {
        const empty = document.createElement("li");
        empty.className = "playlist-menu-muted";
        empty.textContent = "no saved playlists";
        menuEl.appendChild(empty);
      } else {
        playlists.forEach((pl) => {
          const li = document.createElement("li");
          li.role = "menuitem";
          li.textContent = `${pl.name} (${pl.count})`;
          li.addEventListener("click", async (e) => {
            e.stopPropagation();
            closeAllPlaylistMenus();
            const ok = await addToPlaylist(pl.name, trackId, triggerBtn, "++");
            if (!ok && isPlayerPlaylistBtn(triggerBtn)) triggerBtn.disabled = currentId == null;
          });
          menuEl.appendChild(li);
        });
      }

      const createLi = document.createElement("li");
      createLi.className = "playlist-menu-create";
      createLi.role = "menuitem";
      createLi.textContent = "Create new playlist…";
      createLi.addEventListener("click", async (e) => {
        e.stopPropagation();
        closeAllPlaylistMenus();
        const raw = prompt("Playlist name (letters, numbers, _ -):");
        if (!raw || !raw.trim()) return;
        try {
          const res = await fetch("/api/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: raw.trim() }),
          });
          if (!res.ok) return;
          const created = await res.json();
          await addToPlaylist(created.name, trackId, triggerBtn, "++");
        } catch (_) { /* ignore */ }
      });
      menuEl.appendChild(createLi);
    } catch (_) {
      menuEl.innerHTML = '<li class="playlist-menu-muted" role="none">load error</li>';
    }
  };

  const openPlayerPlaylistMenu = async () => {
    if (!playlistMenu || currentId == null) return;
    closeTrackPlaylistMenu();
    playlistMenu.classList.remove("hidden");
    addMenuBtn.setAttribute("aria-expanded", "true");
    await fillPlaylistMenu(playlistMenu, currentId, addMenuBtn);
  };

  const openTrackPlaylistMenu = async (anchorBtn, trackId) => {
    if (!trackPlaylistMenu || trackId == null) return;
    if (!trackPlaylistMenu.classList.contains("hidden") && trackMenuAnchor === anchorBtn) {
      closeTrackPlaylistMenu();
      return;
    }
    closePlayerPlaylistMenu();
    trackMenuAnchor = anchorBtn;
    trackPlaylistMenu.classList.remove("hidden");
    anchorBtn.setAttribute("aria-expanded", "true");
    positionFloatingMenu(trackPlaylistMenu, anchorBtn);
    await fillPlaylistMenu(trackPlaylistMenu, trackId, anchorBtn);
    positionFloatingMenu(trackPlaylistMenu, anchorBtn);
  };

  const togglePlayerPlaylistMenu = () => {
    if (!playlistMenu) return;
    if (playlistMenu.classList.contains("hidden")) openPlayerPlaylistMenu();
    else closePlayerPlaylistMenu();
  };

  const removeFromDefault = async (trackId, btn) => {
    btn.disabled = true;
    try {
      const res = await fetch("/api/playlists/DEFAULT/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track_id: trackId }),
      });
      if (!res.ok) return;
      btn.textContent = "✓";
      btn.classList.add("added");
      setTimeout(() => {
        btn.textContent = "-";
        btn.classList.remove("added");
        btn.disabled = false;
      }, 900);
      refreshDefaultCount();
      if (isDefaultPlaylistView()) loadBrowse();
    } catch (_) {
      btn.disabled = false;
    }
  };

  const renderTracks = (items, totalLabel) => {
    closeTrackPlaylistMenu();
    listEl.innerHTML = "";
    items.forEach((t) => {
      const li = document.createElement("li");
      li.className = "track-row";
      li.dataset.id = t.id;
      if (!t.exists) li.classList.add("missing");
      const sub = [t.creator, t.genre].filter(Boolean).join(" · ");
      const main = document.createElement("div");
      main.className = "track-main";
      main.innerHTML = `<span class="idx">${String(t.id).padStart(5, "0")}</span><span class="label">${escapeHtml(t.title)}${sub ? " — " + escapeHtml(sub) : ""}</span>`;
      main.addEventListener("click", () => loadTrack(t.id));
      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "track-add-btn";
      if (isDefaultPlaylistView()) {
        actionBtn.title = "Remove from DEFAULT";
        actionBtn.textContent = "-";
        actionBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeFromDefault(t.id, actionBtn);
        });
      } else {
        actionBtn.title = "Add to DEFAULT";
        actionBtn.textContent = "+";
        actionBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          addToDefault(t.id, actionBtn);
        });
      }
      const menuBtn = document.createElement("button");
      menuBtn.type = "button";
      menuBtn.className = "track-add-btn track-menu-btn";
      menuBtn.title = "Add to another playlist";
      menuBtn.textContent = "++";
      menuBtn.setAttribute("aria-haspopup", "true");
      menuBtn.setAttribute("aria-expanded", "false");
      menuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openTrackPlaylistMenu(menuBtn, t.id);
      });

      const actions = document.createElement("div");
      actions.className = "track-actions";
      actions.appendChild(actionBtn);
      actions.appendChild(menuBtn);
      li.appendChild(main);
      li.appendChild(actions);
      listEl.appendChild(li);
    });
    pageInfo.textContent = totalLabel;
    pagePrev.disabled = listOffset <= 0;
    pageNext.disabled = listOffset + pageSize >= listTotal;
  };

  const buildTrackUrl = () => {
    const q = searchInput.value.trim();
    const params = new URLSearchParams({
      offset: String(listOffset),
      limit: String(pageSize),
    });
    if (q) params.set("q", q);

    if (drill) {
      if (drill.type === "genre") params.set("genre", drill.name);
      else params.set("artist", drill.name);
      return `/api/browse/tracks?${params}`;
    }
    if (q || view === "all") return `/api/playlist?${params}`;
    return null;
  };

  const loadBrowse = async () => {
    const q = searchInput.value.trim();

    try {
      await loadBrowseInner(q);
    } catch (_) {
      if (view === "cached") {
        if (!cachedCatalog.length) await refreshCachedCatalog();
        if (cachedCatalog.length) {
          await loadBrowseInner(q);
          return;
        }
      }
      showServerUnreachable();
    }
  };

  const loadBrowseInner = async (q) => {
    if (view === "cached") {
      if (!supportsOfflineCache()) {
        pageInfo.textContent = "offline cache unavailable";
        listEl.innerHTML = "";
        return;
      }
      if (!cachedCatalog.length) {
        pageInfo.textContent = "loading cache…";
        await refreshCachedCatalog();
      }
      let filtered = cachedCatalog;
      if (q) {
        const ql = q.toLowerCase();
        filtered = cachedCatalog.filter((t) => {
          const hay = `${t.title} ${t.creator} ${t.album} ${t.genre} ${t.id}`.toLowerCase();
          return hay.includes(ql);
        });
      }
      listTotal = filtered.length;
      if (!listTotal) {
        listEl.innerHTML = '<li class="empty-msg" style="padding:16px;text-align:center">no cached tracks yet — play songs online first</li>';
        pageInfo.textContent = q ? "CACHE · search · 0" : "CACHE · 0 tracks";
        pagePrev.disabled = pageNext.disabled = true;
        return;
      }
      const chunk = filtered.slice(listOffset, listOffset + pageSize);
      const label = q
        ? `CACHE · search · ${listTotal} · ${listOffset + 1}–${listOffset + chunk.length}`
        : `CACHE · ${listOffset + 1}–${listOffset + chunk.length} / ${listTotal}`;
      statsEl.textContent = `${cachedCatalog.length} cached (offline library)`;
      renderTracks(chunk, label);
      return;
    }

    if (view === "default") {
      const params = new URLSearchParams({
        offset: String(listOffset),
        limit: String(pageSize),
      });
      if (q) params.set("q", q);
      const res = await fetch(`/api/playlists/DEFAULT?${params}`);
      if (!res.ok) {
        pageInfo.textContent = "load error";
        return;
      }
      const data = await res.json();
      listTotal = data.total;
      const label = q
        ? `DEFAULT · search · ${data.total} hits · ${listOffset + 1}–${listOffset + data.items.length}`
        : `DEFAULT · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      renderTracks(data.items, label);
      return;
    }

    if (drill || view === "all" || q) {
      const url = buildTrackUrl();
      if (!url) return;
      const res = await fetch(url);
      if (!res.ok) {
        pageInfo.textContent = "load error";
        return;
      }
      const data = await res.json();
      listTotal = data.total;
      let label;
      if (q) {
        label = `search · ${data.total} hits · ${listOffset + 1}–${listOffset + data.items.length}`;
      } else if (drill) {
        label = `${drill.name} · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      } else {
        label = `all · ${listOffset + 1}–${listOffset + data.items.length} / ${data.total}`;
      }
      renderTracks(data.items, label);
      return;
    }

    const endpoint = view === "artists" ? "/api/browse/artists" : "/api/browse/genres";
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error("browse failed");
    const data = await res.json();
    renderGroups(data.items, view === "artists" ? "artists" : "genres");
  };

  const showServerUnreachable = () => {
    statsEl.textContent = "server unreachable";
    pageInfo.textContent = "offline — use cached library";
    listEl.innerHTML = `<li class="empty-msg" style="padding:16px;text-align:center"><a href="/offline" style="color:var(--accent)">open offline player</a> · cached tracks only</li>`;
    pagePrev.disabled = pageNext.disabled = true;
  };

  const fetchStats = async () => {
    try {
      const res = await fetch("/api/stats");
      if (!res.ok) throw new Error("stats failed");
      const s = await res.json();
      playlistTotal = s.total;
      statsEl.textContent = `${s.existing}/${s.total} tracks`;
    } catch (_) {
      showServerUnreachable();
    }
  };

  playBtn.addEventListener("click", async () => {
    if (!audio.src && currentId != null && isCachedPlaylistView()) {
      await loadTrack(currentId);
      return;
    }
    if (!audio.src) return;
    if (audio.paused) {
      userPaused = false;
      try {
        await audio.play();
      } catch (_) {
        if (currentId != null) await tryLocalPlayback(currentId);
      }
    } else {
      userPaused = true;
      audio.pause();
    }
  });

  audio.addEventListener("play", () => {
    playBtn.textContent = "❚❚";
    initAudioGraph();
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    startKeepAlive();
    requestWakeLock();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
  });

  audio.addEventListener("pause", () => {
    if (document.hidden && !userPaused && audio.src && !audio.ended) {
      audio.play().catch(() => { /* iOS may block */ });
      return;
    }
    playBtn.textContent = "▶";
    stopKeepAlive();
    releaseWakeLock();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
  });

  prevBtn.addEventListener("click", async () => {
    if (currentId == null) return;
    if (isCachedPlaylistView()) {
      const ids = cachedPlaybackIds();
      const idx = ids.indexOf(currentId);
      if (audio.currentTime > 3) {
        audio.currentTime = 0;
        return;
      }
      if (idx > 0) {
        await loadTrack(ids[idx - 1]);
        return;
      }
      if (ids.length) await loadTrack(ids[ids.length - 1]);
      return;
    }
    loadTrack(Math.max(0, currentId - 1));
  });

  nextBtn.addEventListener("click", async () => {
    if (currentId == null) return;
    playNextGlobal();
  });

  audio.addEventListener("ended", () => {
    if (currentId == null) return;
    playNextGlobal();
  });

  volume.addEventListener("input", () => {
    audio.volume = volume.value / 100;
  });
  audio.volume = volume.value / 100;

  seek.addEventListener("input", () => {
    if (!audio.duration) return;
    audio.currentTime = (seek.value / 1000) * audio.duration;
  });

  audio.addEventListener("timeupdate", () => {
    if (!audio.duration) return;
    seek.value = Math.floor((audio.currentTime / audio.duration) * 1000);
    seek.dataset.durationSec = String(audio.duration);
    elapsedEl.textContent = fmt(audio.currentTime);
    durationEl.textContent = fmt(audio.duration);
  });

  audio.addEventListener("loadedmetadata", () => {
    durationEl.textContent = fmt(audio.duration);
    seek.dataset.durationSec = String(audio.duration);
  });

  audio.addEventListener("error", async () => {
    if (!audio.src || currentId == null) return;
    const recovered = await tryLocalPlayback(currentId);
    if (recovered) return;
    const cached = supportsOfflineCache() ? await offlineMeta.isCached(currentId) : false;
    if (!navigator.onLine || !cached) {
      setCacheStatus(cached ? "available (local)" : "offline not cached");
      if (!cached && currentTrackMeta) {
        metaEl.textContent = `${[currentTrackMeta.creator, currentTrackMeta.album, currentTrackMeta.genre].filter(Boolean).join(" · ") || currentTrackMeta.path || "—"} · offline unavailable`;
      }
    }
  });

  const runSearch = () => {
    listOffset = 0;
    loadBrowse();
  };

  searchBtn.addEventListener("click", runSearch);
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });

  pagePrev.addEventListener("click", () => {
    listOffset = Math.max(0, listOffset - pageSize);
    loadBrowse();
  });
  pageNext.addEventListener("click", () => {
    listOffset += pageSize;
    loadBrowse();
  });

  navTabs.forEach((tab) => {
    tab.addEventListener("click", () => setView(tab.dataset.view));
  });

  if (addDefaultBtn) {
    addDefaultBtn.addEventListener("click", () => {
      if (currentId == null) return;
      addToDefault(currentId, addDefaultBtn);
    });
  }

  if (addMenuBtn) {
    addMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (currentId == null) return;
      togglePlayerPlaylistMenu();
    });
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest(".playlist-menu-wrap")) return;
    if (e.target.closest(".track-menu-btn") || e.target.closest("#track-playlist-menu")) return;
    closeAllPlaylistMenus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllPlaylistMenus();
  });

  if (vizModeSelect) {
    if (window.VizRegistry) VizRegistry.populateSelect(vizModeSelect);
    vizModeSelect.value = webVizStyle;
    vizModeSelect.addEventListener("change", () => {
      if (webVizStyle === "burning-ship") window.BurningShipViz?.onDeactivate?.();
      if (webVizStyle === "rndmind") window.RndMindViz?.onDeactivate?.();
      webVizStyle = vizModeSelect.value;
      sessionStorage.setItem("vizMode", webVizStyle);
      applyAnalyserTuning();
    });
  }

  let audioCtx, analyser, source, vizAnim;
  const vizCtx = vizCanvas.getContext("2d");
  const VIZ_HEIGHT = 280;
  let vizLogicalW = 640;
  let vizLogicalH = VIZ_HEIGHT;

  const resizeViz = () => {
    const rect = vizCanvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    vizLogicalW = Math.floor(rect.width) || 640;
    vizLogicalH = VIZ_HEIGHT;
    vizCanvas.width = Math.max(1, Math.floor(vizLogicalW * dpr));
    vizCanvas.height = Math.max(1, Math.floor(vizLogicalH * dpr));
    vizCanvas.style.width = `${vizLogicalW}px`;
    vizCanvas.style.height = `${vizLogicalH}px`;
    vizCtx.setTransform(1, 0, 0, 1, 0, 0);
    vizCtx.scale(dpr, dpr);
    vizCtx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in vizCtx) vizCtx.imageSmoothingQuality = "high";
  };
  window.addEventListener("resize", resizeViz);
  resizeViz();

  const applyAnalyserTuning = () => {
    if (!analyser) return;
    const reactive = webVizStyle === "burning-ship"
      || webVizStyle === "rndmind"
      || webVizStyle === "fractal-zoom";
    if (webVizStyle === "rndmind") {
      analyser.smoothingTimeConstant = 0.22;
    } else {
      analyser.smoothingTimeConstant = reactive ? 0.36 : 0.78;
    }
  };

  const initAudioGraph = () => {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    source = audioCtx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
    applyAnalyserTuning();
  };

  // --- Visualizer: palette & color helpers ---

  const VIZ_COLOR = {
    blue: { r: 42, g: 107, b: 255 },
    green: { r: 42, g: 212, b: 122 },
    white: { r: 245, g: 248, b: 255 },
  };

  const lerp = (a, b, t) => a + (b - a) * t;

  const lerpRgb = (c0, c1, t) => ({
    r: Math.round(lerp(c0.r, c1.r, t)),
    g: Math.round(lerp(c0.g, c1.g, t)),
    b: Math.round(lerp(c0.b, c1.b, t)),
  });

  // --- Visualizer: geometry & spectrum sampling ---

  const diamondEdgeRadius = (angle, rx, ry) => {
    const c = Math.abs(Math.cos(angle));
    const s = Math.abs(Math.sin(angle));
    const denom = c / rx + s / ry;
    return denom > 0 ? 1 / denom : Math.min(rx, ry);
  };

  // One pass per frame: peak, bass, and overall level for tilt / compression.
  const analyzeSpectrum = (buf) => {
    const n = buf.length;
    let peak = 0;
    let sum = 0;
    let bassSum = 0;
    let bassN = 0;

    const bassEnd = Math.max(2, Math.floor(n * 0.18));

    for (let k = 0; k < n; k++) {
      const v = buf[k];
      sum += v;
      if (v > peak) peak = v;
      if (k < bassEnd) {
        bassSum += v;
        bassN++;
      }
    }

    return {
      peak,
      energy: sum / (n * 255),
      bass: bassN ? bassSum / (bassN * 255) : 0,
    };
  };

  // Map bar index → log-spaced FFT bin; boost and compress so treble lights up.
  const spectrumAtBar = (buf, i, bars, spec) => {
    const t = i / Math.max(1, bars - 1);
    const last = buf.length - 1;

    // Slightly <1 spreads more bars across upper bins (was pow(t, 1.28) → bass-heavy).
    const binT = Math.pow(t, 0.82);
    const idx = Math.min(last, Math.floor(binT * last));

    // Wider neighborhood in treble — single weak bins rarely trigger alone.
    const wing = t > 0.45 ? 3 : t > 0.2 ? 2 : 1;
    let raw = 0;

    for (let d = -wing; d <= wing; d++) {
      const k = Math.min(last, Math.max(0, idx + d));
      if (buf[k] > raw) raw = buf[k];
    }

    let v = raw / 255;

    // Tilt: highs gain more when the frame is bass-heavy.
    const trebleGain = 1 + t * t * 2.1 + spec.bass * t * 0.65;
    v *= trebleGain;

    // Soft-knee vs frame peak so one loud bass bin does not mute the ring.
    const norm = Math.max(spec.peak / 255, 0.12);
    v = Math.pow(v / norm, 0.68);

    // Gentle floor from overall energy keeps the ring alive on quiet passages.
    return Math.min(1, v * 0.94 + spec.energy * 0.08);
  };


  // --- Visualizer: radial fan (shared by radial + diamond-radial) ---

  // Whole display rotated 90° CCW (subtract π/2 from bar angles; 0° = left).
  const RADIAL_ANGLE_OFFSET = -Math.PI;

  const drawRadialFan = (ctx, w, h, buf, opts) => {
    const cx = w / 2;
    const cy = h / 2;
    const baseR = Math.min(w * 0.5, h * 0.92);

    const bars = opts.bars || 120;
    const inner = 2;
    const wrap = opts.wrapFactor || 1;
    const step = (Math.PI * 2 * wrap) / bars;
    const gap = opts.gap != null ? opts.gap : 0.1;

    const spec = analyzeSpectrum(buf);
    const energy = spec.energy;

    const bassWidth =
      opts.dynamicBassWidth != null ? opts.dynamicBassWidth : 0.28;

    for (let i = 0; i < bars; i++) {
      const v = spectrumAtBar(buf, i, bars, spec);
      const angle = i * step + RADIAL_ANGLE_OFFSET;

      const maxR = opts.maxRadiusAt
        ? opts.maxRadiusAt(angle, baseR, energy)
        : baseR;

      const lenScale =
        opts.barLengthScale != null ? opts.barLengthScale : 0.9 + energy * 0.1;

      const outer = inner + v * (maxR - inner) * lenScale;
      const a0 = angle - step / 2;

      // Widen wedges when bass is active; low-index bars expand a bit more when hot.
      const t = i / Math.max(1, bars - 1);
      const lowHot = t < 0.35 ? v * 0.22 : 0;
      const spread = (1 - gap) * (1 + spec.bass * bassWidth + lowHot);

      const a1 = a0 + step * spread;
      const tipAngle = (a0 + a1) / 2;

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * inner, cy + Math.sin(a0) * inner);
      ctx.arc(cx, cy, outer, a0, a1);
      ctx.arc(cx, cy, inner, a1, a0, true);
      ctx.closePath();

      if (opts.colorAt) {
        const c = opts.colorAt(i, bars, v, energy);

        if (opts.sleekTips && c && typeof c === "object") {
          const tipX = cx + Math.cos(tipAngle) * outer;
          const tipY = cy + Math.sin(tipAngle) * outer;
          const g = ctx.createRadialGradient(cx, cy, inner, tipX, tipY, outer);

          g.addColorStop(0, `rgba(${c.r},${c.g},${c.b},${c.a * 0.5})`);
          g.addColorStop(0.7, `rgba(${c.r},${c.g},${c.b},${c.a * 0.9})`);
          g.addColorStop(
            1,
            `rgba(${Math.min(255, c.r + 32)},${Math.min(255, c.g + 28)},${Math.min(255, c.b + 24)},${Math.min(1, c.a * 1.08)})`
          );
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle =
            typeof c === "string" ? c : `rgba(${c.r},${c.g},${c.b},${c.a})`;
        }
      } else {
        const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
        const a = 0.4 + v * 0.55;

        g.addColorStop(0, `rgba(26, 61, 52, ${a * 0.45})`);
        g.addColorStop(0.55, `rgba(42, 95, 82, ${a * 0.75})`);
        g.addColorStop(1, `rgba(61, 143, 122, ${Math.min(1, a)})`);
        ctx.fillStyle = g;
      }

      ctx.fill();

      if (opts.sleekTips && outer > inner + 1) {
        const c = opts.colorAt(i, bars, v, energy);
        const tipA = typeof c === "object" ? c.a : 0.55 + v * 0.35;
        const tr = typeof c === "object" ? Math.min(255, c.r + 40) : 220;
        const tg = typeof c === "object" ? Math.min(255, c.g + 36) : 248;
        const tb = typeof c === "object" ? Math.min(255, c.b + 32) : 255;

        ctx.beginPath();
        ctx.arc(cx, cy, outer, a0, a1);
        ctx.strokeStyle = `rgba(${tr},${tg},${tb},${tipA * 0.72})`;
        ctx.lineWidth = 1.25;
        ctx.lineCap = "round";
        ctx.stroke();

        const tx = cx + Math.cos(tipAngle) * outer;
        const ty = cy + Math.sin(tipAngle) * outer;

        ctx.beginPath();
        ctx.arc(tx, ty, 1.15, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${tr},${tg},${tb},${Math.min(1, tipA * 0.95)})`;
        ctx.fill();
      }
    }
  };


  const drawRadial = (ctx, w, h, buf) => {
    drawRadialFan(ctx, w, h, buf, { bars: 120 });
  };


  // Ghost mirror: same radial draw flipped over the canvas vertical center (y-axis).
  const VIZ_MIRROR_ALPHA = 0.42;
  // Vertical duplicate of the main + y-mirror pair (flip across horizontal midline).
  const VIZ_VERTICAL_MIRROR_ALPHA = 0.36;

  const drawRadialMirrorOverlay = (ctx, w, h, buf, drawFn) => {
    ctx.save();
    ctx.translate(w / 2, 0);
    ctx.scale(-1, 1);
    ctx.translate(-w / 2, 0);
    ctx.globalAlpha = VIZ_MIRROR_ALPHA;
    drawFn(ctx, w, h, buf);
    ctx.restore();
  };

  // Primary radial draw plus its horizontal y-axis mirror overlay.
  const drawRadialUnit = (ctx, w, h, buf, drawFn) => {
    drawFn(ctx, w, h, buf);
    drawRadialMirrorOverlay(ctx, w, h, buf, drawFn);
  };

  const drawRadialVerticalMirrorOverlay = (ctx, w, h, buf, drawFn) => {
    ctx.save();
    ctx.translate(0, h / 2);
    ctx.scale(1, -1);
    ctx.translate(0, -h / 2);
    ctx.globalAlpha = VIZ_VERTICAL_MIRROR_ALPHA;
    drawRadialUnit(ctx, w, h, buf, drawFn);
    ctx.restore();
  };


  // Diamond outline, full wrap, animated blue/green/white hues.

  const drawDiamondRadial = (ctx, w, h, buf) => {
    const rx = w * 0.46;
    const ry = h * 0.9;
    const t = performance.now() * 0.00032;

    // Slow sin pulse for white highlight mix (not bar release decay).
    const huePulse = (Math.sin(t) + 1) * 0.5;

    drawRadialFan(ctx, w, h, buf, {
      bars: 144,
      wrapFactor: 1.1,
      gap: 0,
      barLengthScale: 1,
      dynamicBassWidth: 0.32,
      sleekTips: true,

      maxRadiusAt(angle, _baseR, energy) {
        const edge = diamondEdgeRadius(angle, rx, ry);
        return edge * (0.98 + energy * 0.02);
      },

      colorAt(i, bars, v) {
        const hueT = (i / bars + t * 0.04) % 1;

        const vibrant = lerpRgb(
          lerpRgb(VIZ_COLOR.blue, VIZ_COLOR.green, hueT),
          VIZ_COLOR.white,
          huePulse * (0.35 + v * 0.45)
        );

        const a = 0.42 + v * 0.58;
        return { r: vibrant.r, g: vibrant.g, b: vibrant.b, a };
      },
    });
  };


  // --- Visualizer: waveform & bar modes ---

  const drawWaveform = (ctx, analyser, w, h) => {
    ctx.beginPath();
    ctx.strokeStyle = "#3d8f7a";
    ctx.lineWidth = 1;
    const wave = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(wave);
    for (let i = 0; i < w; i++) {
      const v = wave[Math.floor((i / w) * wave.length)] / 255;
      const y = h / 2 + (v - 0.5) * h * 0.8;
      if (i === 0) ctx.moveTo(i, y);
      else ctx.lineTo(i, y);
    }
    ctx.stroke();
  };

  const drawBarModes = (ctx, w, h, buf, mode) => {
    const bars = 64;
    const step = Math.floor(buf.length / bars);
    const gap = 1;
    const bw = (w - bars * gap) / bars;

    for (let i = 0; i < bars; i++) {
      const v = buf[i * step] / 255;
      const bh = Math.max(2, v * h * 0.92);
      const x = i * (bw + gap);

      if (mode === "mirror-bars") {
        ctx.fillStyle = "#3d8f7a";
        ctx.fillRect(x, h / 2 - bh / 2, bw, bh / 2);
        ctx.fillRect(x, h / 2, bw, bh / 2);
      } else if (mode === "peak-meters") {
        ctx.fillStyle = v > 0.6 ? "#5fbf9f" : "#2a5f52";
        ctx.fillRect(x, h - bh, bw, 3);
      } else {
        const g = ctx.createLinearGradient(0, h, 0, h - bh);
        g.addColorStop(0, "#1a3d34");
        g.addColorStop(1, "#3d8f7a");
        ctx.fillStyle = g;
        ctx.fillRect(x, h - bh, bw, bh);
      }
    }
  };


  const drawViz = () => {
    const w = vizLogicalW;
    const h = vizLogicalH;

    vizCtx.fillStyle = "#08090a";
    vizCtx.fillRect(0, 0, w, h);

    if (!analyser && webVizStyle !== "burning-ship") {
      vizAnim = requestAnimationFrame(drawViz);
      return;
    }

    const buf = analyser
      ? new Uint8Array(analyser.frequencyBinCount)
      : new Uint8Array(0);
    if (analyser) analyser.getByteFrequencyData(buf);

    if (webVizStyle === "radial") {
      drawRadialUnit(vizCtx, w, h, buf, drawRadial);
      drawRadialVerticalMirrorOverlay(vizCtx, w, h, buf, drawRadial);
    } else if (webVizStyle === "diamond-radial") {
      drawRadialUnit(vizCtx, w, h, buf, drawDiamondRadial);
      drawRadialVerticalMirrorOverlay(vizCtx, w, h, buf, drawDiamondRadial);
    } else if (webVizStyle === "waveform") {
      drawWaveform(vizCtx, analyser, w, h);
    } else if (webVizStyle === "burning-ship" && window.BurningShipViz) {
      window.BurningShipViz.setAudio?.(audio);
      window.BurningShipViz.draw(vizCtx, analyser, w, h);
    } else if (webVizStyle === "rndmind" && window.RndMindViz) {
      window.RndMindViz.draw(vizCtx, analyser, w, h);
    } else if (webVizStyle === "fractal-zoom" && window.FractalZoomViz) {
      window.FractalZoomViz.draw(vizCtx, analyser, w, h);
    } else {
      drawBarModes(vizCtx, w, h, buf, webVizStyle);
    }

    vizAnim = requestAnimationFrame(drawViz);
  };

  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", () => {
      userPaused = false;
      if (audio.src) audio.play().catch(() => {});
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      userPaused = true;
      audio.pause();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => prevBtn.click());
    navigator.mediaSession.setActionHandler("nexttrack", () => nextBtn.click());
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden || userPaused || !audio.src) return;
    if (audio.paused && !audio.ended) audio.play().catch(() => {});
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", async (event) => {
      const data = event.data || {};
      if (typeof data !== "object") return;
      if (data.trackId == null || data.trackId !== currentId) return;
      if (data.type === "offline-cache-saved" || data.type === "offline-cache-hit") {
        await offlineMeta?.markCached(currentId, null, "sw");
        setCacheStatus("available");
        if (isCachedPlaylistView()) refreshCachedCatalog().then(() => loadBrowse());
      } else if (data.type === "offline-cache-miss") {
        setCacheStatus(navigator.onLine ? "not cached" : "offline not cached");
      }
    });
    navigator.serviceWorker.ready.then(() => {
      if (currentId != null && !isCachedPlaylistView()) seedTrackOfflineCache(currentId);
    }).catch(() => {});
  }

  if (showCacheBtn) {
    showCacheBtn.addEventListener("click", () => {
      showCachedPlaylist();
    });
  }

  drawViz();
  const cacheMode = offlineCacheMode();
  if (cacheMode) {
    setCacheStatus(cacheMode === "idb" ? "temp storage" : "cache ready");
    if (!cacheSeeded) {
      cacheSeeded = true;
      offlineMeta.requestPersistentStorage().catch(() => {});
    }
  } else {
    setCacheStatus(`unavailable (${offlineCacheBlockReason()})`);
  }
  fetchStats();
  refreshDefaultCount();
  updatePlaylistButtons();
  setView("genres");
})();
