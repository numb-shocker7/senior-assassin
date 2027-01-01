/* Senior Assassin — game board
   Vanilla JS, no build step. All data stays in this browser. */
(function () {
  'use strict';

  var STORE_KEY = 'senior-assassin:board:v1';
  var VERDICT_STATES = ['sure', 'likely', 'unlikely', 'impossible'];
  var DEFAULT_VIEW = { lat: 30.1000, lng: 31.3300, zoom: 11 };

  var TILES = {
    dark: {
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      label: 'Dark',
      className: 'tiles-dark'
    },
    standard: {
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      label: 'Street',
      className: ''
    }
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var uid = function () { return Math.random().toString(36).slice(2, 9); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var pad = function (n) { return String(n).padStart(2, '0'); };

  /* ---------------- state ---------------- */

  function blankState() {
    return {
      game: { name: 'Senior Assassin', roundEnd: '', startDate: '', endDate: '', rules: '', scoring: '' },
      players: [],
      zones: [],
      kills: [],
      threats: [],
      hunts: [],
      playerNotes: {},
      verdicts: {},
      thinking: { meId: '' },
      gems: { balance: 0 },
      perks: [],
      sync: { url: '', lastAt: '', status: '' },
      view: { lat: DEFAULT_VIEW.lat, lng: DEFAULT_VIEW.lng, zoom: DEFAULT_VIEW.zoom, layer: 'dark' }
    };
  }

  var memoryStore = null;

  /* every route that builds a board - loading, importing, the example board, clearing -
     goes through this, so no board can be missing a field a tab expects */
  function normalizeState(raw) {
    var base = blankState();
    var s = (raw && typeof raw === 'object') ? raw : {};
    ['players', 'zones', 'kills', 'threats', 'perks', 'hunts'].forEach(function (k) {
      if (!Array.isArray(s[k])) s[k] = base[k];
    });
    s.hunts = s.hunts.filter(function (h) { return h && typeof h === 'object'; }).map(function (h) {
      return {
        id: h.id || uid(), hunter: String(h.hunter || ''), target: String(h.target || ''),
        source: String(h.source || 'me'), trust: String(h.trust || 'likely'), intel: String(h.intel || '')
      };
    }).filter(function (h) { return h.hunter && h.target && h.hunter !== h.target; });
    s.playerNotes = (s.playerNotes && typeof s.playerNotes === 'object' && !Array.isArray(s.playerNotes)) ? s.playerNotes : {};
    Object.keys(s.playerNotes).forEach(function (k) {
      if (typeof s.playerNotes[k] !== 'string') delete s.playerNotes[k];
    });
    s.verdicts = (s.verdicts && typeof s.verdicts === 'object' && !Array.isArray(s.verdicts)) ? s.verdicts : {};
    Object.keys(s.verdicts).forEach(function (sub) {
      var dirs = s.verdicts[sub];
      if (!dirs || typeof dirs !== 'object' || Array.isArray(dirs)) { delete s.verdicts[sub]; return; }
      Object.keys(dirs).forEach(function (dir) {
        var cands = dirs[dir];
        if (!cands || typeof cands !== 'object' || Array.isArray(cands)) { delete dirs[dir]; return; }
        Object.keys(cands).forEach(function (cid) {
          if (VERDICT_STATES.indexOf(cands[cid]) < 0) delete cands[cid];
        });
        if (!Object.keys(cands).length) delete dirs[dir];
      });
      if (!Object.keys(dirs).length) delete s.verdicts[sub];
    });
    s.thinking = Object.assign(base.thinking, s.thinking || {});
    if (typeof s.thinking.meId !== 'string') s.thinking.meId = '';
    s.game = Object.assign(base.game, s.game || {});
    s.gems = Object.assign(base.gems, s.gems || {});
    s.sync = Object.assign(base.sync, s.sync || {});
    s.view = Object.assign(base.view, s.view || {});
    return s;
  }

  function load() {
    var raw = null;
    try { raw = window.localStorage.getItem(STORE_KEY); }
    catch (e) { raw = memoryStore; }
    if (!raw) return blankState();
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return blankState(); }
    return normalizeState(parsed);
  }

  var state = load();

  function persist() {
    var raw = JSON.stringify(state);
    try { window.localStorage.setItem(STORE_KEY, raw); }
    catch (e) { memoryStore = raw; }
  }

  function save() {
    persist();
    scheduleSync();
  }

  /* ---------------- optional sync (off unless a URL is set) ---------------- */

  var syncTimer = null;

  function syncNote(text, cls) {
    var el = $('#sync-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'hint' + (cls ? ' ' + cls : '');
  }

  function syncConfigured() {
    return !!(state.sync && state.sync.url);
  }

  function scheduleSync() {
    if (!syncConfigured()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(doSync, 1200);
  }

  function doSync() {
    var url = state.sync.url;
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      syncNote('Sync URL has to start with http:// or https://', 'warn');
      return;
    }
    syncNote('Sending…');
    var body = JSON.stringify(state);
    var key = storedKey();
    fetch(key ? withKey(url, key) : url, {
      method: 'POST',
      // text/plain keeps this a simple cross-origin request. A JSON content type
      // triggers a preflight that plain web-app endpoints (Google Apps Script,
      // for one) do not answer, which would block the send.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: body
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }).then(function (text) {
      var answer = null;
      try { answer = JSON.parse(String(text || '')); } catch (e) { answer = null; }
      if (answer && (answer.ok === false || answer.error || answer.authorized === false)) {
        state.sync.status = 'refused';
        persist();
        syncNote('The sheet refused that save (' + (answer.error ? String(answer.error) : 'the key was not accepted') +
          '). Nothing was written there, so check the key.', 'warn');
        return;
      }
      state.sync.status = 'ok';
      state.sync.lastAt = new Date().toISOString();
      persist();
      syncNote('Sent to your endpoint at ' + new Date().toLocaleTimeString(), 'ok');
    }).catch(function (err) {
      state.sync.status = 'error';
      syncNote('Could not send: ' + err.message, 'warn');
    });
  }

  /* ---------------- the lock: the sheet holds the board, the key opens it ---------------- */

  var KEY_STORE = 'senior-assassin:key:v1';
  var KEY_PARAM = 'key';           /* the sheet reads the key from this query parameter */

  function storedKey() {
    try { return window.localStorage.getItem(KEY_STORE) || ''; } catch (e) { return lockMemoryKey; }
  }
  function setStoredKey(k) {
    lockMemoryKey = k || '';
    try { if (k) window.localStorage.setItem(KEY_STORE, k); else window.localStorage.removeItem(KEY_STORE); } catch (e) {}
  }
  var lockMemoryKey = '';

  function withKey(url, key) {
    var u = String(url || '');
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + KEY_PARAM + '=' + encodeURIComponent(key);
  }

  function lockMsg(text, cls) {
    var el = $('#lock-msg');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
    el.className = 'lock-msg' + (cls ? ' ' + cls : '');
  }

  function showLock(text, cls, offerLocal) {
    var el = $('#lock');
    if (!el) return;
    document.body.classList.add('is-locked');
    el.hidden = false;
    var urlEl = $('#lock-url');
    if (!urlEl.value) urlEl.value = (state.sync && state.sync.url) || '';
    $('#lock-key').value = '';
    $('#lock-forget').hidden = !storedKey();
    var hasLocal = !!(state.players.length || state.zones.length);
    var noEndpoint = !((state.sync && state.sync.url) || urlEl.value);
    $('#lock-local').hidden = !(hasLocal && (offerLocal || noEndpoint));
    lockMsg(text || '', cls || '');
    $('#lock-go').disabled = false;
    setTimeout(function () { $('#lock-key').focus(); }, 60);
  }

  /* locking on purpose also drops the remembered key, so opening the app asks again */
  function lockNow() {
    setStoredKey('');
    showLock('', '', false);
  }

  function hideLock() {
    document.body.classList.remove('is-locked');
    var el = $('#lock');
    if (el) el.hidden = true;
  }

  /* GET the sheet with the key. It answers with the board, refuses the key, or says it has no board yet. */
  function loadFromSheet(url, key) {
    return fetch(withKey(url, key) + '&_=' + Date.now(), { method: 'GET', cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function (text) {
        var raw = String(text || '').trim();
        var data = null;
        try { data = JSON.parse(raw); } catch (e) { data = null; }
        if (data && typeof data === 'object') {
          if (data.ok === false || data.error || data.authorized === false || data.denied) {
            var err = new Error(data.error ? String(data.error) : 'wrong key');
            err.wrongKey = true;
            throw err;
          }
          if (Array.isArray(data.players)) return { board: data, empty: false };
          throw new Error('the endpoint sent something that is not a board');
        }
        if (/no board posted yet/i.test(raw)) return { board: null, empty: true };
        if (/^ready$/i.test(raw)) {
          var err2 = new Error('the sheet wanted a key');
          err2.wrongKey = true;
          throw err2;
        }
        throw new Error('the endpoint did not send a board');
      });
  }

  /* a loaded answer becomes the board on this device. An empty sheet keeps what is here
     and sends it up, so a first unlock can never wipe a board he already has. */
  function applyLoaded(result, url) {
    var hadLocal = !!(state.players.length || state.zones.length);
    if (result.empty && hadLocal) {
      state.sync = Object.assign({}, state.sync, { url: url, status: 'ok', lastAt: new Date().toISOString() });
      persist(); renderAll(); hideLock();
      scheduleSync();
      syncNote('The sheet had no board yet, so the copy on this device was sent up.', 'ok');
      toast('Unlocked — this device\u2019s board was sent to the sheet');
      return;
    }
    state = result.empty ? normalizeState(blankState()) : normalizeState(result.board);
    state.sync = Object.assign({}, state.sync, { url: url, status: 'ok', lastAt: new Date().toISOString() });
    persist(); renderAll();
    if (typeof state.view.lat === 'number' && map) map.setView([state.view.lat, state.view.lng], state.view.zoom || 11);
    hideLock();
    if (result.empty) {
      syncNote('The sheet has no board yet. Everything you add from now on is saved there.', 'ok');
      toast('Unlocked — the sheet is empty, so this is a fresh board');
    } else {
      syncNote('Loaded from the sheet at ' + new Date().toLocaleTimeString(), 'ok');
      toast('Board loaded from the sheet');
    }
  }

  function unlock() {
    var url = ($('#lock-url').value || '').trim();
    var key = $('#lock-key').value;
    if (!/^https?:\/\//i.test(url)) { lockMsg('Enter the sheet endpoint first.', 'is-bad'); return; }
    if (!key) { lockMsg('Enter your key.', 'is-bad'); return; }
    lockMsg('Unlocking…', '');
    $('#lock-go').disabled = true;
    loadFromSheet(url, key).then(function (result) {
      setStoredKey(key);
      applyLoaded(result, url);
      $('#lock-go').disabled = false;
    }).catch(function (err) {
      $('#lock-go').disabled = false;
      if (err && err.wrongKey) {
        setStoredKey('');
        lockMsg('Wrong password. The sheet refused it, so no board was loaded.', 'is-bad');
        $('#lock-local').hidden = true;
      } else {
        lockMsg('Could not load the board: ' + (err && err.message ? err.message : 'the endpoint did not answer') +
          '. You can try again, or open the copy saved on this device.', 'is-bad');
        $('#lock-local').hidden = !(state.players.length || state.zones.length);
      }
      $('#lock-forget').hidden = !storedKey();
      $('#lock-key').select();
    });
  }

  function useLocalCopy() {
    var url = ($('#lock-url').value || '').trim();
    if (url && (!state.sync || !state.sync.url)) {
      state.sync = Object.assign({}, state.sync, { url: url });
      persist();
    }
    hideLock();
    toast('Showing the copy saved on this device — it may be out of date');
  }

  function forgetDevice() {
    setStoredKey('');
    $('#lock-forget').hidden = true;
    lockMsg('Key forgotten on this device. The board and the endpoint stay.', '');
    $('#lock-key').value = '';
    $('#lock-key').focus();
  }

  /* ---------------- helpers ---------------- */

  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2200);
  }

  function playersAlive() { return state.players.filter(function (p) { return p.status === 'alive'; }); }
  function initials(name) {
    var n = String(name || '?').trim();
    return n ? n[0].toUpperCase() : '?';
  }
  function findPlayer(id) {
    return state.players.filter(function (p) { return p.id === id; })[0] || null;
  }
  function findZone(id) {
    return state.zones.filter(function (z) { return z.id === id; })[0] || null;
  }
  function threatRank(t) { return t === 'high' ? 0 : t === 'medium' ? 1 : 2; }

  /* ---------------- map ---------------- */

  var map = null;
  var tileLayer = null;
  var playerLayer = null;
  var zoneLayer = null;
  var markers = {};
  var placing = null;
  var selected = null;      // { kind, id }
  var editorDirty = false;

  function initMap() {
    map = L.map('map', {
      center: [state.view.lat, state.view.lng],
      zoom: state.view.zoom,
      zoomControl: false,
      worldCopyJump: true,
      attributionControl: true
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    setTileLayer(state.view.layer || 'dark');
    playerLayer = L.layerGroup().addTo(map);
    zoneLayer = L.layerGroup().addTo(map);

    map.on('click', function (e) {
      if (!placing) return;
      var kind = placing;
      stopPlacing();
      if (kind === 'player') {
        var p = {
          id: uid(), name: 'New player', status: 'alive', threat: 'medium',
          location: '', times: '', notes: '', lat: e.latlng.lat, lng: e.latlng.lng
        };
        state.players.push(p);
        save(); renderAll();
        openEditor('player', p.id);
        $('#ed-name').focus();
        $('#ed-name').select();
      } else {
        var z = { id: uid(), name: 'New safe zone', notes: '', lat: e.latlng.lat, lng: e.latlng.lng };
        state.zones.push(z);
        save(); renderAll();
        openEditor('zone', z.id);
        $('#ed-name').focus();
        $('#ed-name').select();
      }
    });

    map.on('moveend', function () {
      var c = map.getCenter();
      state.view.lat = +c.lat.toFixed(5);
      state.view.lng = +c.lng.toFixed(5);
      state.view.zoom = map.getZoom();
      save();
    });
  }

  function setTileLayer(name) {
    if (tileLayer) map.removeLayer(tileLayer);
    var cfg = TILES[name] || TILES.dark;
    tileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attr,
      maxZoom: 19,
      className: cfg.className || '',
      detectRetina: true
    }).addTo(map);
    $('#btn-layer').textContent = cfg.label;
    state.view.layer = name;
  }

  function pinIcon(p) {
    var cls = 'pin ' + (p.status === 'out' ? 'pin-out' : (p.threat === 'high' ? 'pin-high' : 'pin-alive'));
    return L.divIcon({
      className: 'pin-wrap',
      html: '<div class="' + cls + '">' + esc(initials(p.name)) + '</div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      popupAnchor: [0, -14]
    });
  }

  function zoneRadius(z) {
    var r = Number(z.radius);
    return isFinite(r) && r >= 10 ? r : 120;
  }

  function zoneIcon() {
    return L.divIcon({
      className: 'pin-wrap',
      html: '<div class="pin pin-zone">⌂</div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });
  }

  function renderMarkers() {
    if (!map) return;
    playerLayer.clearLayers();
    zoneLayer.clearLayers();
    markers = {};

    state.zones.forEach(function (z) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') return;
      var circle = L.circle([z.lat, z.lng], {
        radius: zoneRadius(z), color: '#34d399', weight: 1, opacity: 0.55,
        fillColor: '#34d399', fillOpacity: 0.08, dashArray: '4 5'
      }).addTo(zoneLayer);
      var m = L.marker([z.lat, z.lng], { icon: zoneIcon(), draggable: true, title: z.name }).addTo(zoneLayer);
      m.on('click', function (ev) { L.DomEvent.stop(ev); selectZone(z.id); });
      m.on('dragend', function (ev) {
        var ll = ev.target.getLatLng();
        z.lat = ll.lat; z.lng = ll.lng; save(); renderMarkers();
        toast('Safe zone moved');
      });
      m.bindTooltip(esc(z.name), { direction: 'top', offset: [0, -14] });
      markers['zone:' + z.id] = m;
      circle._saZoneId = z.id;
    });

    state.players.forEach(function (p) {
      if (typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
      var m = L.marker([p.lat, p.lng], { icon: pinIcon(p), draggable: true, title: p.name }).addTo(playerLayer);
      m.on('click', function (ev) { L.DomEvent.stop(ev); selectPlayer(p.id); });
      m.on('dragend', function (ev) {
        var ll = ev.target.getLatLng();
        p.lat = ll.lat; p.lng = ll.lng; save(); renderMarkers();
        if (selected && selected.kind === 'player' && selected.id === p.id) fillEditor();
        toast(p.name + ' moved');
      });
      m.bindTooltip(esc(p.name), { direction: 'top', offset: [0, -14] });
      markers['player:' + p.id] = m;
    });

    var anyPins = state.players.some(function (p) { return typeof p.lat === 'number'; }) ||
      state.zones.some(function (z) { return typeof z.lat === 'number'; });
    $('#map-empty').hidden = anyPins;
  }

  function fitAll() {
    var pts = [];
    state.players.forEach(function (p) { if (typeof p.lat === 'number') pts.push([p.lat, p.lng]); });
    state.zones.forEach(function (z) { if (typeof z.lat === 'number') pts.push([z.lat, z.lng]); });
    if (!pts.length) { toast('No pins yet'); return; }
    if (pts.length === 1) { map.setView(pts[0], 15); return; }
    map.fitBounds(L.latLngBounds(pts).pad(0.22));
  }

  function startPlacing(kind) {
    placing = kind;
    document.body.classList.add('placing');
    var b = $('#place-banner');
    b.textContent = kind === 'player'
      ? 'Click the map to drop the player pin · Esc to cancel'
      : 'Click the map to drop the safe-zone pin · Esc to cancel';
    b.hidden = false;
    closeEditor();
  }
  function stopPlacing() {
    placing = null;
    document.body.classList.remove('placing');
    $('#place-banner').hidden = true;
  }

  /* ---------------- rendering ---------------- */

  function renderAll() {
    renderHeader();
    renderPlayers();
    renderKills();
    renderThreats();
    renderZones();
    renderLoadout();
    renderThinking();
    renderSetup();
    renderMarkers();
  }

  function renderHeader() {
    $('#game-name').textContent = state.game.name || 'Senior Assassin';
    $('#gems-chip').textContent = String(state.gems.balance || 0);
    $('#alive-chip').textContent = String(playersAlive().length);
    document.title = (state.game.name || 'Senior Assassin') + ' — Game Board';
    tickCountdown();
  }

  /* ---- countdown ---- */
  function tickCountdown() {
    var el = $('#countdown');
    var chip = $('#chip-round');
    chip.classList.remove('is-urgent', 'is-over');
    if (!state.game.roundEnd) { el.textContent = 'Set round end'; return; }
    var end = new Date(state.game.roundEnd);
    if (isNaN(end.getTime())) { el.textContent = 'Set round end'; return; }
    var ms = end.getTime() - Date.now();
    if (ms <= 0) {
      el.textContent = 'Round over';
      chip.classList.add('is-over');
      return;
    }
    var s = Math.floor(ms / 1000);
    var d = Math.floor(s / 86400); s -= d * 86400;
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    el.textContent = (d > 0 ? d + 'd ' : '') + pad(h) + ':' + pad(m) + ':' + pad(s);
    if (ms < 3600 * 1000) chip.classList.add('is-urgent');
  }
  setInterval(tickCountdown, 1000);

  /* ---- players ---- */
  var playerFilter = 'all';
  var playerSearch = '';

  function renderPlayers() {
    var list = $('#player-list');
    var rows = state.players.slice().sort(function (a, b) {
      if ((a.status === 'out') !== (b.status === 'out')) return a.status === 'out' ? 1 : -1;
      var t = threatRank(a.threat) - threatRank(b.threat);
      if (t) return t;
      return String(a.name).localeCompare(String(b.name));
    });

    rows = rows.filter(function (p) {
      if (playerFilter === 'alive' && p.status !== 'alive') return false;
      if (playerFilter === 'out' && p.status !== 'out') return false;
      if (playerFilter === 'high' && p.threat !== 'high') return false;
      if (playerSearch) {
        var hay = (p.name + ' ' + (p.location || '') + ' ' + (p.notes || '')).toLowerCase();
        if (hay.indexOf(playerSearch) === -1) return false;
      }
      return true;
    });

    if (!rows.length) {
      list.innerHTML = '<li class="empty">' +
        (state.players.length ? 'Nothing matches that filter.' :
          'No players yet.<br>Hit <strong>+ Pin a player</strong>, then click the map where they were last seen.') +
        '</li>';
      return;
    }

    list.innerHTML = rows.map(function (p) {
      var sel = selected && selected.kind === 'player' && selected.id === p.id ? ' is-selected' : '';
      var statusPill = p.status === 'alive'
        ? '<span class="pill alive">In play</span>'
        : '<span class="pill out">Out</span>';
      var threatPill = p.status === 'alive'
        ? '<span class="pill ' + p.threat + '">' + p.threat + '</span>' : '';
      var sub = [p.location, p.times].filter(Boolean).join(' · ') || 'No location noted';
      return '<li class="item' + sel + '" data-player="' + p.id + '" tabindex="0">' +
        '<div class="avatar ' + (p.status === 'out' ? 'out' : 'alive') + '">' + esc(initials(p.name)) + '</div>' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(p.name) + '</span>' + statusPill + threatPill + '</div>' +
        '<div class="item-sub">' + esc(sub) + '</div>' +
        (p.notes ? '<div class="item-note">' + esc(p.notes) + '</div>' : '') +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-player="' + p.id + '" title="Delete" aria-label="Delete ' + esc(p.name) + '">✕</button></div>' +
        '</li>';
    }).join('');
  }

  /* ---- kills ---- */
  function renderKills() {
    var bySel = $('#kill-by');
    var tSel = $('#kill-target');
    var opts = state.players.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); })
      .map(function (p) { return '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>'; }).join('');
    var prevBy = bySel.value, prevT = tSel.value;
    bySel.innerHTML = '<option value="You">You</option>' + opts;
    tSel.innerHTML = '<option value="">— pick a player —</option>' + opts;
    if (prevBy) bySel.value = prevBy;
    if (prevT) tSel.value = prevT;

    var list = $('#kill-list');
    if (!state.kills.length) {
      list.innerHTML = '<li class="empty">No kills logged yet. Every confirmed kill takes a name off the board.</li>';
      return;
    }
    var kills = state.kills.slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    list.innerHTML = kills.map(function (k) {
      return '<li class="item">' +
        '<div class="avatar ' + (k.confirmed ? 'alive' : 'out') + '">' + (k.confirmed ? '✓' : '?') + '</div>' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(k.by) + '</span> <span style="color:#5c6b7d">→</span> <span>' + esc(k.target) + '</span> ' +
        '<span class="pill ' + (k.confirmed ? 'alive' : 'out') + '">' + (k.confirmed ? 'Confirmed' : 'Claimed') + '</span></div>' +
        '<div class="item-sub">' + esc([k.date, k.place, k.method].filter(Boolean).join(' · ') || 'No details') + '</div>' +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-kill="' + k.id + '" title="Delete" aria-label="Delete kill">✕</button></div>' +
        '</li>';
    }).join('');
  }

  /* ---- threats ---- */
  function renderThreats() {
    var list = $('#threat-list');
    if (!state.threats.length) {
      list.innerHTML = '<li class="empty">Nobody logged as hunting you. Add names as you hear them.</li>';
      return;
    }
    var rows = state.threats.slice().sort(function (a, b) { return threatRank(a.severity) - threatRank(b.severity); });
    list.innerHTML = rows.map(function (t) {
      return '<li class="item">' +
        '<div class="avatar out">' + esc(initials(t.name)) + '</div>' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(t.name) + '</span><span class="pill ' + t.severity + '">' + t.severity + '</span></div>' +
        '<div class="item-sub">' + esc(t.seen || 'Last seen unknown') + '</div>' +
        (t.notes ? '<div class="item-note">' + esc(t.notes) + '</div>' : '') +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-threat="' + t.id + '" title="Delete" aria-label="Delete threat">✕</button></div>' +
        '</li>';
    }).join('');
  }

  /* ---- zones ---- */
  function renderZones() {
    var list = $('#zone-list');
    if (!state.zones.length) {
      list.innerHTML = '<li class="empty">No safe zones pinned.<br>Hit <strong>+ Pin a zone</strong>, then click the map.</li>';
      return;
    }
    list.innerHTML = state.zones.map(function (z) {
      return '<li class="item" data-zone="' + z.id + '" tabindex="0">' +
        '<div class="avatar zone">⌂</div>' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(z.name) + '</span><span class="pill zone">Safe</span></div>' +
        '<div class="item-sub">' + (typeof z.lat === 'number' ? 'Pinned on map · ' + zoneRadius(z) + ' m radius' : 'No pin yet') + '</div>' +
        (z.notes ? '<div class="item-note">' + esc(z.notes) + '</div>' : '') +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-zone="' + z.id + '" title="Delete" aria-label="Delete zone">✕</button></div>' +
        '</li>';
    }).join('');
  }

  /* ---- loadout ---- */
  function renderLoadout() {
    $('#gem-balance').textContent = String(state.gems.balance || 0);
    var list = $('#perk-list');
    if (!state.perks.length) {
      list.innerHTML = '<li class="empty">No perks yet. Add what you own and what it cost.</li>';
      return;
    }
    var order = { active: 0, available: 1, used: 2 };
    var rows = state.perks.slice().sort(function (a, b) { return (order[a.status] || 0) - (order[b.status] || 0); });
    list.innerHTML = rows.map(function (p) {
      var label = p.status === 'active' ? 'Active' : p.status === 'used' ? 'Used up' : 'Not started';
      return '<li class="item">' +
        '<div class="avatar ' + (p.status === 'active' ? 'zone' : 'out') + '">◆</div>' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(p.name) + '</span><span class="pill ' + p.status + '">' + label + '</span></div>' +
        '<div class="item-sub">' + (p.cost ? p.cost + ' gems' : 'No cost set') + '</div>' +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-perk="' + p.id + '" title="Delete" aria-label="Delete perk">✕</button></div>' +
        '</li>';
    }).join('');
  }

  /* ---- setup ---- */
  function renderSetup() {
    $('#setup-name').value = state.game.name || '';
    $('#setup-end').value = state.game.roundEnd || '';
    $('#setup-start').value = state.game.startDate || '';
    $('#setup-finish').value = state.game.endDate || '';
    $('#setup-rules').value = state.game.rules || '';
    $('#setup-scoring').value = state.game.scoring || '';
    $('#setup-sync').value = (state.sync && state.sync.url) || '';
    if (syncConfigured()) {
      syncNote(state.sync.status === 'error'
        ? 'Last send failed — check the URL'
        : state.sync.status === 'refused'
          ? 'The sheet refused the last save — check the key'
          : 'On — changes are posted to your endpoint', (state.sync.status === 'error' || state.sync.status === 'refused') ? 'warn' : 'ok');
    } else {
      syncNote('Local only — nothing leaves this device.');
    }
  }

  /* ---------------- editor ---------------- */

  function openEditor(kind, id) {
    selected = { kind: kind, id: id };
    editorDirty = false;
    var isPlayer = kind === 'player';
    $('#editor-title').textContent = isPlayer ? 'Player' : 'Safe zone';
    $('#ed-player-fields').style.display = isPlayer ? '' : 'none';
    $('#ed-location-wrap').style.display = isPlayer ? '' : 'none';
    $('#ed-times-wrap').style.display = isPlayer ? '' : 'none';
    $('#ed-radius-wrap').style.display = isPlayer ? 'none' : '';
    fillEditor();
    $('#editor').hidden = false;
    renderPlayers(); renderZones();
  }

  function fillEditor() {
    if (!selected) return;
    var isPlayer = selected.kind === 'player';
    var item = isPlayer ? findPlayer(selected.id) : findZone(selected.id);
    if (!item) { closeEditor(); return; }
    $('#ed-name').value = item.name || '';
    if (isPlayer) {
      $('#ed-status').value = item.status || 'alive';
      $('#ed-threat').value = item.threat || 'medium';
      $('#ed-location').value = item.location || '';
      $('#ed-times').value = item.times || '';
    } else {
      $('#ed-radius').value = zoneRadius(item);
    }
    $('#ed-notes').value = item.notes || '';
    $('#ed-coords').textContent = (typeof item.lat === 'number')
      ? item.lat.toFixed(5) + ', ' + item.lng.toFixed(5) + ' · drag the pin to move it'
      : 'No coordinates';
  }

  function closeEditor() {
    selected = null;
    $('#editor').hidden = true;
    renderPlayers(); renderZones();
  }

  function selectPlayer(id) {
    var p = findPlayer(id);
    if (!p) return;
    if (typeof p.lat === 'number') map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 14), { duration: 0.6 });
    openEditor('player', id);
  }
  function selectZone(id) {
    var z = findZone(id);
    if (!z) return;
    if (typeof z.lat === 'number') map.flyTo([z.lat, z.lng], Math.max(map.getZoom(), 14), { duration: 0.6 });
    openEditor('zone', id);
  }

  /* ---- thinking: who hunts whom, candidates, notes, the chain, the web ---- */

  function playerOptions() {
    return state.players.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); })
      .map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.status === 'out' ? ' (out)' : '') + '</option>';
      }).join('');
  }

  function pname(id) { var p = findPlayer(id); return p ? p.name : '—'; }
  function meId() { return (state.thinking && state.thinking.meId) || ''; }
  function huntsFrom(id) { return state.hunts.filter(function (h) { return h.hunter === id; }); }
  function huntsTo(id) { return state.hunts.filter(function (h) { return h.target === id; }); }
  function noteFor(id) { return (state.playerNotes && state.playerNotes[id]) || ''; }
  var TRUST_RANK = { sure: 0, likely: 1, guess: 2, unlikely: 3, impossible: 4 };
  var WEAK_TRUST = { unlikely: 1, impossible: 1, guess: 1 };   /* anything off the old scale draws nothing */
  function trustLabel(t) {
    return t === 'sure' ? 'sure' : t === 'unlikely' ? 'unlikely' : t === 'impossible' ? 'impossible'
      : t === 'guess' ? 'unlikely' : 'likely';
  }
  function byName(a, b) { return pname(a).localeCompare(pname(b)); }

  function sortHunts(list, key) {
    return list.slice().sort(function (a, b) {
      var d = (TRUST_RANK[a.trust] == null ? 1 : TRUST_RANK[a.trust]) - (TRUST_RANK[b.trust] == null ? 1 : TRUST_RANK[b.trust]);
      return d !== 0 ? d : pname(a[key]).localeCompare(pname(b[key]));
    });
  }

  function addEdge(hunter, target, trust, source, intel) {
    var have = state.hunts.filter(function (h) { return h.hunter === hunter && h.target === target; })[0];
    if (have) {
      if (trust) have.trust = trust;
      if (source) have.source = source;
      if (intel) have.intel = intel;
      return have;
    }
    var e = { id: uid(), hunter: hunter, target: target, source: source || 'me', trust: trust || 'likely', intel: intel || '' };
    state.hunts.push(e);
    return e;
  }

  /* ---------------- inheritance: a killer takes over the target of the player they eliminate ----------------
     The game rule: whoever eliminates a player inherits that player's target, and it chains down the
     line. Everything in this tab that draws or reasons about the web reads these resolved targets,
     never the raw assignment rows, so an eliminated player's name is never left standing as a target. */

  function killStamp(k) { return String((k && k.date) || ''); }

  function playerByName(name) {
    var n = String(name == null ? '' : name).trim();
    if (!n) return null;
    var hit = state.players.filter(function (p) { return String(p.name).trim() === n; })[0];
    if (hit) return hit;
    if (/^you$/i.test(n)) return findPlayer(meId());
    return null;
  }

  /* every confirmed kill, oldest first, so a point in the round is a number of kills in.
     A kill with no date sits at the end: it happened, the day just was not recorded. */
  function killTimeline() {
    var ok = state.kills.filter(function (k) { return k && k.confirmed && k.by && k.target; })
      .map(function (k, i) { return { k: k, i: i }; });
    var dated = ok.filter(function (x) { return killStamp(x.k); })
      .sort(function (a, b) {
        var d = killStamp(a.k).localeCompare(killStamp(b.k));
        return d !== 0 ? d : a.i - b.i;
      });
    var undated = ok.filter(function (x) { return !killStamp(x.k); });
    return dated.concat(undated).map(function (x) { return x.k; });
  }

  /* the target a player was handed directly, best evidence first */
  function ownHunt(id) {
    var best = null;
    huntsFrom(id).forEach(function (h) {
      if (h.trust === 'impossible') return;
      var rank = TRUST_RANK[h.trust] == null ? 1 : TRUST_RANK[h.trust];
      if (!best || rank < best.rank) best = { id: h.target, trust: h.trust || 'likely', rank: rank, source: h.source || 'me' };
    });
    return best;
  }

  /* Resolved target for every player. byId[id] is { id, trust, inherited, viaVictim, hops }.
     id is '' when nothing is known, so a caller can tell "no target" from a name. A chain that
     loops back on itself, or a victim with no target recorded, stops the walk instead of blanking.
     Pass upto as a number to resolve the board as it stood after that many eliminations. */
  function resolveTargets(extraKill, upto) {
    var res = { byId: {}, latest: {} };
    var timeline = killTimeline();
    if (typeof upto === 'number') timeline = timeline.slice(0, Math.max(0, upto));
    var kills = timeline.slice().reverse();          /* newest first: the latest kill wins */
    if (extraKill) kills.unshift(extraKill);
    kills.forEach(function (k) {
      var killer = playerByName(k.by);
      if (!killer || res.latest[killer.id]) return;
      var victim = playerByName(k.target);
      res.latest[killer.id] = { kill: k, victimId: victim ? victim.id : '', victimName: String(k.target) };
    });
    var memo = {}, busy = {};
    function resolve(id) {
      if (Object.prototype.hasOwnProperty.call(memo, id)) return memo[id];
      if (busy[id]) return null;                 /* a cycle: stop here, never loop */
      busy[id] = 1;
      var out = null;
      var lk = res.latest[id];
      if (lk && lk.victimId && lk.victimId !== id) {
        var got = resolve(lk.victimId);
        if (got && got.id && got.id !== id) {
          out = {
            id: got.id, trust: got.trust, inherited: true,
            viaVictim: lk.victimId, viaKill: lk.kill, hops: (got.hops || 0) + 1,
            source: got.source || 'me'
          };
        }
      }
      if (!out) {
        var own = ownHunt(id);
        out = own
          ? { id: own.id, trust: own.trust, inherited: false, viaVictim: '', viaKill: null, hops: 0, source: own.source || 'me' }
          : { id: '', trust: 'likely', inherited: false, viaVictim: '', viaKill: null, hops: 0, source: 'me' };
      }
      busy[id] = 0;
      memo[id] = out;
      return out;
    }
    state.players.forEach(function (p) { res.byId[p.id] = resolve(p.id); });
    return res;
  }

  function isAlive(id) { var p = findPlayer(id); return !!p && p.status === 'alive'; }

  /* the lines the web draws: a living player points at their resolved target. An eliminated
     player stays on the graph as a node but draws nothing out of it. */
  function liveEdges(res, gone) {
    res = res || resolveTargets();
    var out = [];
    state.players.forEach(function (p) {
      var isOut = gone ? !!gone[p.id] : p.status !== 'alive';
      if (isOut) return;
      var t = res.byId[p.id];
      if (!t || !t.id || t.id === p.id || !findPlayer(t.id)) return;
      if (WEAK_TRUST[t.trust]) return;
      out.push({ hunter: p.id, target: t.id, trust: t.trust || 'likely', inherited: !!t.inherited, viaVictim: t.viaVictim });
    });
    return out;
  }

  /* who is pointed at me, walking those lines backwards: anyone hunting me now, anyone who would
     inherit me after one elimination, and so on. */
  function riskSummary(res, gone) {
    res = res || resolveTargets();
    var me = meId();
    var found = { now: [], one: [], two: [], deep: [] };
    if (!me) return found;
    var huntersOf = {};
    liveEdges(res, gone).forEach(function (e) {
      (huntersOf[e.target] = huntersOf[e.target] || []).push(e);
    });
    var seen = {}; seen[me] = 1;
    var frontier = [me];
    for (var hop = 1; hop <= 4 && frontier.length; hop++) {
      var bucket = hop === 1 ? 'now' : hop === 2 ? 'one' : hop === 3 ? 'two' : 'deep';
      var next = [];
      frontier.forEach(function (id) {
        (huntersOf[id] || []).slice().sort(function (a, b) {
          var d = (TRUST_RANK[a.trust] == null ? 1 : TRUST_RANK[a.trust]) - (TRUST_RANK[b.trust] == null ? 1 : TRUST_RANK[b.trust]);
          return d !== 0 ? d : pname(a.hunter).localeCompare(pname(b.hunter));
        }).forEach(function (e) {
          if (seen[e.hunter]) return;
          seen[e.hunter] = 1;
          found[bucket].push({ id: e.hunter, trust: e.trust, hops: hop, inherited: e.inherited });
          next.push(e.hunter);
        });
      });
      frontier = next;
    }
    return found;
  }

  /* every player a chain can reach from a starting player, following the resolved lines */
  function reachFrom(startId, maxDepth, res) {
    var edges = liveEdges(res);
    var lit = {}, seen = {}, frontier = [startId], d = 0;
    lit[startId] = 1; seen[startId] = 1;
    while (frontier.length && d < maxDepth) {
      d++;
      var next = [];
      frontier.forEach(function (id) {
        edges.forEach(function (e) {
          if (e.hunter !== id || seen[e.target]) return;
          seen[e.target] = 1; lit[e.target] = 1; next.push(e.target);
        });
      });
      frontier = next;
    }
    return lit;
  }

  function renderWeb() {
    var svg = $('#web');
    if (!svg) return;
    var wrapEl = svg.parentNode;
    var full = document.body.classList.contains('thinking-full');
    var W = 660, H = 660;
    if (full && wrapEl) {
      W = Math.max(380, Math.round(wrapEl.clientWidth) - 12);
      H = Math.max(200, Math.round(wrapEl.clientHeight) - 12);
    }
    var C = W / 2, CY = H / 2;
    var RX = W / 2 - 118, RY = H / 2 - 84;
    if (!full) { RY = RX; }
    else {
      if (RY < RX * 0.5) RY = Math.min(RX * 0.5, H / 2 - 34);
      if (RY > H / 2 - 34) RY = H / 2 - 34;
    }
    if (RX > W / 2 - 30) RX = W / 2 - 30;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var focusId = ($('#web-focus') && $('#web-focus').value) || '';
    var me = meId();
    var list = state.players.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var n = list.length;
    var pos = {};
    list.forEach(function (p, i) {
      var a = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
      pos[p.id] = { x: C + RX * Math.cos(a), y: CY + RY * Math.sin(a), a: a };
    });
    var connected = {};
    /* while the history panel is open the web shows the board as it stood at the chosen
       elimination, using the same resolver capped at that kill */
    var histOpen = $('#think-history') && !$('#think-history').hidden;
    var cap = (histOpen && typeof histPick === 'number') ? histPick : null;
    var res = resolveTargets(null, cap === null ? undefined : cap);
    var gone = cap === null ? null : outAt(cap);
    var edges = liveEdges(res, gone);
    edges.forEach(function (e) { connected[e.hunter] = 1; connected[e.target] = 1; });

    var lit = focusId ? reachFrom(focusId, 12, res) : null;
    var isLit = function (id) { return !focusId || lit[id]; };
    /* when the gap panel is focused on a player, only their own two lines stay bright */
    var spot = gapFocus ? ((($('#gap-player') || {}).value) || '') : '';
    /* his slice of the hunting graph: up through whoever hunts him and their hunters,
       down through his target and that target's target. Lines off it are removed, not dimmed. */
    var spotNear = {};
    if (spot) {
      spotNear[spot] = 1;
      var grew = true, guard = 0;
      while (grew && guard++ < 300) {
        grew = false;
        edges.forEach(function (e) {
          if (spotNear[e.target] && !spotNear[e.hunter]) { spotNear[e.hunter] = 1; grew = true; }
          if (spotNear[e.hunter] && !spotNear[e.target]) { spotNear[e.target] = 1; grew = true; }
        });
      }
    }

    var out = [];
    out.push('<defs>' +
      '<marker id="arw-sure" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#34d399"/></marker>' +
      '<marker id="arw-likely" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#f59e0b"/></marker>' +
      '<marker id="arw-inherit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#38bdf8"/></marker>' +
      '<marker id="arw-red" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#ff4d5a"/></marker>' +
      '</defs>');

    /* only living players draw a line, and it goes to their resolved target */
    edges.forEach(function (e) {
      var a = pos[e.hunter], b = pos[e.target];
      if (!a || !b || e.hunter === e.target) return;
      var sure = e.trust === 'sure';
      var col = e.inherited ? '#38bdf8' : sure ? '#34d399' : '#f59e0b';
      if (spot && !(spotNear[e.hunter] && spotNear[e.target])) return;
      var op = isLit(e.hunter) && isLit(e.target) ? 0.95 : 0.14;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      var bend = 0.18;
      var qx = mx + (C - mx) * bend, qy = my + (CY - my) * bend;
      /* end short of the target circle, otherwise the arrowhead sits under it */
      var vx = b.x - a.x, vy = b.y - a.y, vlen = Math.sqrt(vx * vx + vy * vy) || 1;
      var rEnd = (e.target === me ? 15 : 12) + 5;
      var ex = b.x - (vx / vlen) * rEnd, ey = b.y - (vy / vlen) * rEnd;
      out.push('<path class="web-edge' + (e.inherited ? ' is-inherited' : '') + '" d="M' + a.x.toFixed(1) + ',' + a.y.toFixed(1) +
        ' Q' + qx.toFixed(1) + ',' + qy.toFixed(1) + ' ' + ex.toFixed(1) + ',' + ey.toFixed(1) + '"' +
        ' fill="none" stroke="' + col + '" stroke-width="' + (sure ? 2.2 : 1.7) + '"' +
        ' stroke-opacity="' + op + '"' + (e.trust === 'guess' ? ' stroke-dasharray="5 4"' : '') +
        ' marker-end="url(#' + (e.inherited ? 'arw-inherit' : sure ? 'arw-sure' : 'arw-likely') + ')"/>');
    });

    /* picked player only: red lines to the names that were ruled out, so the elimination is visible.
       Never in the default view. */
    if (spot) {
      var gs = gapData(res, spot);
      var myT = res.byId[spot] || { id: '' };
      var spec = [];
      if (myT.id) {
        gs.noHunter.forEach(function (p) {
          if (p.id !== myT.id && p.id !== spot) spec.push({ from: spot, to: p.id });
        });
      }
      var knownH = {};
      (gs.knownOf[spot] || []).forEach(function (h) { knownH[h.id] = 1; });
      gs.noTarget.forEach(function (p) {
        if (!knownH[p.id] && p.id !== spot) spec.push({ from: p.id, to: spot });
      });
      spec.forEach(function (e) {
        var a = pos[e.from], b = pos[e.to];
        if (!a || !b || e.from === e.to) return;
        var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        var qx = mx + (C - mx) * 0.18, qy = my + (CY - my) * 0.18;
        var vx = b.x - a.x, vy = b.y - a.y, vlen = Math.sqrt(vx * vx + vy * vy) || 1;
        var rEnd = (e.to === me ? 15 : 12) + 4;
        var ex = b.x - (vx / vlen) * rEnd, ey = b.y - (vy / vlen) * rEnd;
        out.push('<path class="web-edge is-ruled" d="M' + a.x.toFixed(1) + ',' + a.y.toFixed(1) +
          ' Q' + qx.toFixed(1) + ',' + qy.toFixed(1) + ' ' + ex.toFixed(1) + ',' + ey.toFixed(1) + '"' +
          ' fill="none" stroke="#ff4d5a" stroke-width="1.3" stroke-opacity="0.45"' +
          ' stroke-dasharray="3 4"/>');
      });
    }

    list.forEach(function (p) {
      var q = pos[p.id];
      var isMe = p.id === me;
      var out2 = gone ? !!gone[p.id] : p.status === 'out';
      var fill = isMe ? '#3a2f10' : out2 ? '#3a1a1f' : '#1c2734';
      var stroke = isMe ? '#fbbf24' : out2 ? '#ff4d5a' : '#7f93aa';
      var op = isLit(p.id) ? 1 : 0.2;
      if (spot) op = spotNear[p.id] ? 1 : 0.16;
      var r = isMe ? 15 : 12;
      var eff = res.byId[p.id] || { id: '' };
      var huntText = '';
      if (out2) huntText = ' · eliminated, no line out';
      else if (eff.id) {
        huntText = ' · hunting ' + pname(eff.id) + (eff.inherited
          ? ' (inherited after eliminating ' + pname(eff.viaVictim) + ')'
          : (eff.trust === 'sure' ? '' : ' (' + trustLabel(eff.trust) + ')'));
      }
      out.push('<g class="web-node' + (isMe ? ' is-me' : '') + '" data-player="' + esc(p.id) + '" opacity="' + op + '">' +
        '<title>' + esc(p.name) + (out2 ? ' — eliminated' : ' — in play') + (isMe ? ' (you)' : '') + esc(huntText) +
        (noteFor(p.id) ? ' · note: ' + esc(noteFor(p.id)) : '') + '</title>' +
        '<circle cx="' + q.x.toFixed(1) + '" cy="' + q.y.toFixed(1) + '" r="' + r + '" fill="' + fill +
        '" stroke="' + stroke + '" stroke-width="' + (isMe ? 2.6 : 1.4) + '"/>' +
        '<text x="' + q.x.toFixed(1) + '" y="' + (q.y + 3.2).toFixed(1) + '" text-anchor="middle" ' +
        'font-size="9" font-weight="700" fill="' + (out2 ? '#ffb3b9' : isMe ? '#fde68a' : '#c7d3e0') + '">' +
        esc(initials(p.name)) + '</text></g>');

      if (connected[p.id] || isMe || (focusId && lit[p.id])) {
        var ca = Math.cos(q.a), sa = Math.sin(q.a);
        var nm = p.name.length > 16 ? p.name.slice(0, 15) + '…' : p.name;
        var anchor, lx, ly;
        if (Math.abs(ca) >= 0.5) {
          anchor = ca > 0 ? 'start' : 'end';
          lx = q.x + (ca > 0 ? 15 : -15);
          ly = q.y + 3.5;
        } else {
          anchor = 'middle';
          lx = q.x;
          ly = q.y + (sa > 0 ? 26 : -16);
        }
        out.push('<text class="web-label" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '"' +
          ' text-anchor="' + anchor + '"' +
          ' opacity="' + op + '" fill="' + (isMe ? '#fbbf24' : out2 ? '#ff9aa2' : '#9fb0c4') + '">' +
          esc(nm) + '</text>');
      }
    });
    var links = edges.length;
    var inh = edges.filter(function (e) { return e.inherited; }).length;
    var risk = meId() ? riskSummary(res, gone) : null;
    var when = '';
    if (cap !== null) {
      var hs = histSteps()[cap] || null;
      when = 'as of ' + (hs && hs.date ? hs.date : 'that point') + ' · ';
    }
    var cap1 = links ? when + links + (links === 1 ? ' line' : ' lines') + (inh ? ' · ' + inh + ' inherited' : '') : when + 'no links';
    var cap2 = risk && risk.now.length ? risk.now.length + ' pointed at you' : (meId() ? 'nobody pointed at you' : 'pick who you are');
    out.push('<text x="' + C + '" y="' + (CY - 6) + '" text-anchor="middle" fill="#5b6b7f" font-size="13" font-weight="600">' + esc(cap1) + '</text>');
    out.push('<text x="' + C + '" y="' + (CY + 14) + '" text-anchor="middle" fill="' + (risk && risk.now.length ? '#ff8d96' : '#4b5a6b') + '" font-size="12">' + esc(cap2) + '</text>');
    svg.innerHTML = out.join('');
    if (n === 0) svg.innerHTML = '<text x="' + C + '" y="' + CY + '" text-anchor="middle" fill="#64748b" font-size="13">Add players to see the web</text>';
  }

  function edgeRow(h, otherId) {
    var src = (!h.source || h.source === 'me') ? 'from the game' : 'told by ' + esc(pname(h.source));
    return '<li class="item" data-hunt="' + h.id + '" tabindex="0">' +
      '<div class="item-body">' +
      '<div class="item-title"><span>' + esc(pname(otherId)) + '</span>' +
      '<button class="pill trust-cycle ' + esc(h.trust || 'likely') + '" type="button" data-hunt-trust="' + h.id +
      '" title="Click to change how sure you are">' + esc(trustLabel(h.trust)) + '</button></div>' +
      '<div class="item-sub">' + src + (h.intel ? ' · ' + esc(h.intel) : '') + '</div>' +
      '</div>' +
      '<div class="item-actions"><button class="item-delete" data-del-hunt="' + h.id + '" title="Remove" aria-label="Remove">✕</button></div>' +
      '</li>';
  }

  function emptyRow(text) {
    return '<li class="item list-empty"><div class="item-body"><div class="item-sub">' + esc(text) + '</div></div></li>';
  }

  function renderThinking() {
    var meSel = $('#thinking-me');
    if (!meSel) return;
    var keep = { hunter: $('#hunt-hunter').value, target: $('#hunt-target').value, source: $('#hunt-source').value };
    var opts = playerOptions();
    $('#hunt-hunter').innerHTML = opts;
    $('#hunt-target').innerHTML = opts;
    $('#hunt-source').innerHTML = '<option value="me">From the game itself</option>' + opts;
    meSel.innerHTML = '<option value="">— pick yourself —</option>' + opts;
    if (keep.hunter) $('#hunt-hunter').value = keep.hunter;
    if (keep.target) $('#hunt-target').value = keep.target;
    $('#hunt-source').value = keep.source || 'me';
    meSel.value = meId();

    var res = resolveTargets();
    var rows = sortHunts(state.hunts, 'hunter');
    $('#hunt-list').innerHTML = rows.length ? rows.map(function (h) {
      var src = (!h.source || h.source === 'me') ? 'From the game' : 'Told by ' + esc(pname(h.source));
      var eff = res.byId[h.hunter] || null;
      var note = '';
      if (eff && eff.inherited && eff.viaVictim) {
        note = eff.id === h.target
          ? '<div class="item-sub think-note">Inherited: now hunting ' + esc(pname(eff.id)) +
            ' after eliminating ' + esc(pname(eff.viaVictim)) + '.</div>'
          : '<div class="item-sub think-note">Not their target any more: they inherited ' +
            esc(pname(eff.id)) + ' from ' + esc(pname(eff.viaVictim)) + '.</div>';
      }
      return '<li class="item" data-hunt="' + h.id + '" tabindex="0">' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(pname(h.hunter)) + ' → ' + esc(pname(h.target)) + '</span>' +
        (eff && eff.inherited && eff.id === h.target ? '<span class="pill inherit">inherited</span>' : '') +
        '<span class="pill ' + esc(h.trust || 'likely') + '">' + esc(trustLabel(h.trust)) + '</span></div>' +
        '<div class="item-sub">' + src + (h.intel ? ' · ' + esc(h.intel) : '') + '</div>' +
        note +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-hunt="' + h.id + '" title="Delete" aria-label="Delete assignment">✕</button></div>' +
        '</li>';
    }).join('') : emptyRow('No assignments yet. Pick a hunter and their target above.');

    var fSel = $('#web-focus');
    if (fSel) {
      var fv = fSel.value;
      fSel.innerHTML = '<option value="">Everyone</option>' + playerOptions();
      fSel.value = fv;
    }
    renderWeb();

    var box = $('#risk-box');
    if (!meId()) {
      box.innerHTML = '<div class="think-line">Pick who you are and this reads out who is pointed at you.</div>';
    } else {
      var r = riskSummary(res);
      var names = function (arr) {
        return arr.map(function (x) {
          return esc(pname(x.id)) + ' <span class="pill ' + esc(x.trust) + '">' + esc(trustLabel(x.trust)) + '</span>';
        }).join(', ');
      };
      var html = '';
      if (r.now.length) html += '<div class="think-line is-danger"><b>Pointed at you now:</b> ' + names(r.now) + '</div>';
      if (r.one.length) html += '<div class="think-line"><b>Pointed at you after one elimination:</b> ' + names(r.one) + '</div>';
      if (r.two.length) html += '<div class="think-line"><b>After two eliminations:</b> ' + names(r.two) + '</div>';
      if (r.deep.length) html += '<div class="think-line"><b>Further down the chain:</b> ' + names(r.deep) + '</div>';
      if (!html) html = '<div class="think-line">Nobody is pointed at you, and no chain reaches you within two eliminations.</div>';
      box.innerHTML = html;
    }

    renderPlayerPanel(res);
    renderGaps(res);

    var k = $('#pred-killer').value, v = $('#pred-victim').value;
    $('#pred-killer').innerHTML = opts;
    $('#pred-victim').innerHTML = opts;
    if (k) $('#pred-killer').value = k;
    if (v) $('#pred-victim').value = v;

    if ($('#think-history') && !$('#think-history').hidden) renderHistory();
  }

  /* one player at a time: their note, their possible targets, their possible hunters */
  function renderPlayerPanel(res) {
    var sel = $('#pp-player');
    if (!sel) return;
    res = res || resolveTargets();
    var want = gapInit ? sel.value : (sel.value || meId() || (state.players[0] && state.players[0].id) || '');
    gapInit = true;
    sel.innerHTML = '<option value="">— everyone —</option>' + state.players.slice().sort(byName).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.status === 'out' ? ' (out)' : '') +
        (p.id === meId() ? ' — you' : '') + '</option>';
    }).join('');
    sel.value = (want === '' || findPlayer(want)) ? want : '';
    var id = sel.value;

    /* nobody picked: nothing to look up, and the web stays whole */
    if (!id) {
      var hHead0 = $('#gap-hunter-head'), tHead0 = $('#gap-target-head');
      if (hHead0) hHead0.textContent = 'Who could be hunting them';
      if (tHead0) tHead0.textContent = 'Who they could be hunting';
      [['#gap-hunter-known', '#gap-hunters', '#gap-hunters-ruled', '#gap-hunter-count', '#gap-hunter-ruled-head'],
       ['#gap-target-known', '#gap-targets', '#gap-targets-ruled', '#gap-target-count', '#gap-target-ruled-head']].forEach(function (ids) {
        ids.forEach(function (sel2) {
          var el = $(sel2);
          if (!el) return;
          if (el.tagName === 'UL') el.innerHTML = '';
          else if (sel2.indexOf('count') >= 0) el.textContent = '';
          else if (sel2.indexOf('ruled-head') >= 0) el.hidden = true;
          else el.innerHTML = '';
        });
      });
      var note0 = $('#gap-note');
      if (note0) note0.textContent = 'Pick a player from the list to see who could be hunting them, and who they could be hunting.';
      return;
    }

    var others = state.players.filter(function (p) { return p.id !== id; }).sort(byName)
      .map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.status === 'out' ? ' (out)' : '') + '</option>'; })
      .join('');
    var pick = '<option value="">— pick a player —</option>' + others;
    var tAdd = $('#pp-target-add'), hAdd = $('#pp-hunter-add');
    if (tAdd) { var tv = tAdd.value; tAdd.innerHTML = pick; if (tv) tAdd.value = tv; }
    if (hAdd) { var hv = hAdd.value; hAdd.innerHTML = pick; if (hv) hAdd.value = hv; }

    var noteEl = $('#pp-note');
    if (noteEl) {
      noteEl.disabled = !id;
      if (document.activeElement !== noteEl) noteEl.value = id ? noteFor(id) : '';
    }

    var tg = id ? sortHunts(huntsFrom(id), 'target') : [];
    var hu = id ? sortHunts(huntsTo(id), 'hunter') : [];
    var effEl = $('#pp-effective');
    if (effEl) {
      var eff = id ? (res.byId[id] || null) : null;
      if (!id) effEl.innerHTML = '';
      else if (!isAlive(id)) effEl.innerHTML = '<span class="think-note">Eliminated, so nothing comes out of them: their target passed to whoever took them out.</span>';
      else if (eff && eff.id) {
        effEl.innerHTML = 'Hunting now: <b>' + esc(pname(eff.id)) + '</b> ' + (eff.inherited
          ? '<span class="pill inherit">inherited</span> <span class="think-note">after eliminating ' +
            esc(pname(eff.viaVictim)) + (eff.hops > 1 ? ', ' + eff.hops + ' eliminations down the chain' : '') + '</span>'
          : '<span class="think-note">as assigned</span>');
      } else {
        effEl.innerHTML = '<span class="think-note">No target known for them.</span>';
      }
    }
    var tl = $('#pp-targets'), hl = $('#pp-hunters');
    if (tl) tl.innerHTML = !id ? emptyRow('Pick a player first.')
      : tg.length ? tg.map(function (h) { return edgeRow(h, h.target); }).join('')
      : emptyRow('No possible targets yet.');
    if (hl) hl.innerHTML = !id ? emptyRow('Pick a player first.')
      : hu.length ? hu.map(function (h) { return edgeRow(h, h.hunter); }).join('')
      : emptyRow('No possible hunters yet.');
    var tc = $('#pp-target-count'), hc = $('#pp-hunter-count');
    if (tc) tc.textContent = tg.length ? tg.length + (tg.length === 1 ? ' candidate' : ' candidates') : '';
    if (hc) hc.textContent = hu.length ? hu.length + (hu.length === 1 ? ' candidate' : ' candidates') : '';
  }

  /* ---------------- the gaps: who could be hunting whom ----------------
     Every living player has one target in the game, so a name that is not recorded yet is a gap.
     Who could be hunting X: the living players whose own target is still unknown.
     Who could X be hunting: the living players whose hunter is still unknown.
     Anything the board already knows is stated as fact above each list, never guessed at. */

  function gapData(res, id) {
    res = res || resolveTargets();
    var living = state.players.filter(function (p) { return p.status === 'alive'; });
    var knownOf = {};
    living.forEach(function (p) {
      var t = res.byId[p.id];
      if (t && t.id && t.id !== p.id) {
        (knownOf[t.id] = knownOf[t.id] || []).push({ id: p.id, trust: t.trust, inherited: t.inherited, viaVictim: t.viaVictim, source: t.source });
      }
    });
    var hasTarget = function (p) { var t = res.byId[p.id]; return !!(t && t.id); };
    var hasHunter = function (p) { return !!(knownOf[p.id] && knownOf[p.id].length); };
    return {
      res: res,
      living: living,
      knownOf: knownOf,
      noTarget: living.filter(function (p) { return p.id !== id && !hasTarget(p); }).sort(byName),
      noHunter: living.filter(function (p) { return p.id !== id && !hasHunter(p); }).sort(byName),
      unaccountedTargets: living.filter(function (p) { return !hasTarget(p); }).length,
      unaccountedHunters: living.filter(function (p) { return !hasHunter(p); }).length
    };
  }

  /* a distance in km between two pinned players, or null when either has no pin */
  function distanceKm(a, b) {
    if (typeof a.lat !== 'number' || typeof b.lat !== 'number') return null;
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad, dLng = (b.lng - a.lng) * toRad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function sharesWord(a, b) {
    var words = function (t) {
      return String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 3; });
    };
    var w = words(a);
    return words(b).some(function (x) { return w.indexOf(x) >= 0; });
  }

  /* How likely a name is, from signals already on the board: threat level, whether they have
     taken anyone out, how close they are pinned to the player, and how few unknowns are left.
     No invented percentages; when nothing separates the names it says so. */
  function candidateScore(p, x, poolSize) {
    var score = 0, why = [];
    if (p.threat === 'high') { score += 2; why.push('high threat'); }
    else if (p.threat === 'medium') { score += 1; why.push('medium threat'); }
    var kills = state.kills.filter(function (k) { return k && k.confirmed && playerByName(k.by) === p; }).length;
    if (kills) { score += 2; why.push('has taken ' + (kills === 1 ? 'someone' : kills + ' people') + ' out'); }
    var d = x ? distanceKm(p, x) : null;
    if (d !== null) {
      if (d <= 1) { score += 2; why.push('pinned close, ' + (d < 0.1 ? 'same spot' : d.toFixed(1) + ' km')); }
      else if (d <= 3) { score += 1; why.push(d.toFixed(1) + ' km away'); }
    } else if (x && p.location && x.location && sharesWord(p.location, x.location)) {
      score += 1; why.push('same area on the board');
    }
    if (poolSize <= 2) { score += 2; why.push('only ' + poolSize + ' unknowns left'); }
    else if (poolSize <= 4) { score += 1; why.push('only ' + poolSize + ' unknowns left'); }
    return { score: score, why: why, label: score >= 4 ? 'likely' : score >= 2 ? 'possible' : 'unlikely' };
  }

  /* the confidence on a recorded link, said as likely / possible / unlikely */
  function trustToLabel(trust) {
    return trust === 'sure' ? 'sure' : trust === 'unlikely' ? 'unlikely' : trust === 'impossible' ? 'impossible'
      : trust === 'guess' ? 'unlikely' : 'likely';
  }
  function sourceNote(src) { return (!src || src === 'me') ? 'from the game itself' : 'told by ' + pname(src); }

  /* his own four-state verdict on a name, saved with the board so it syncs like everything else */
  function getVerdict(subject, dir, candidate) {
    var d = state.verdicts && state.verdicts[subject] && state.verdicts[subject][dir];
    var got = d && d[candidate];
    return VERDICT_STATES.indexOf(got) >= 0 ? got : '';
  }

  function setVerdict(subject, dir, candidate, value) {
    state.verdicts = state.verdicts || {};
    var s = state.verdicts[subject] = state.verdicts[subject] || {};
    var d = s[dir] = s[dir] || {};
    if (VERDICT_STATES.indexOf(value) >= 0) d[candidate] = value; else delete d[candidate];
    if (!Object.keys(d).length) delete s[dir];
    if (!Object.keys(s).length) delete state.verdicts[subject];
  }

  var GAP_ORDER = { sure: 0, likely: 1, '': 2, unlikely: 3, impossible: 4 };
  var gapShowRuled = false;
  var gapFocus = false;
  var gapInit = false;

  function gapState(subject, dir, candidate, derived) {
    return getVerdict(subject, dir, candidate) || derived || '';
  }

  function verdictSelect(subject, dir, candidate, derived) {
    var manual = getVerdict(subject, dir, candidate);
    var opts = ['', 'sure', 'likely', 'unlikely', 'impossible'].map(function (v) {
      var label = v || (derived ? 'unrated (' + derived + ')' : 'unrated');
      return '<option value="' + v + '"' + (v === manual ? ' selected' : '') + '>' + label + '</option>';
    }).join('');
    return '<div class="item-sub gap-verdict"><label>State <select data-gap-verdict="' +
      esc(subject + '>' + dir + '>' + candidate) + '">' + opts + '</select></label></div>';
  }

  var STATE_WORD = { sure: 'sure', likely: 'uncertain', unlikely: 'unlikely', impossible: 'impossible', '': 'unrated' };

  function gapRow(e, subject, dir) {
    var eff = e.eff;
    var word = STATE_WORD[eff] || 'unrated';
    return '<li class="item gap-row v-' + (eff || 'none') + (eff === 'unlikely' || eff === 'impossible' ? ' is-ruled' : '') + '">' +
      '<div class="item-body">' +
      '<div class="item-title"><span class="gap-name s-' + esc(eff || 'none') + '">' + esc(e.p.name) + '</span>' +
      '<span class="pill ' + esc(eff || 'unrated') + '">' + esc(word) + '</span>' +
      (e.p.id === meId() ? '<span class="pill you">you</span>' : '') + '</div>' +
      '<div class="item-sub">' + esc(e.note) + '</div>' +
      (e.rank && e.rank.why.length ? '<div class="item-sub gap-why">' + esc(e.rank.why.join(', ')) + '</div>' : '') +
      verdictSelect(subject, dir, e.p.id, e.derived) +
      '</div></li>';
  }

  /* the four states decide the answer: one sure name is the answer, more than one is a conflict.
     Main area: sure (as the answer) then likely ("uncertain") then unrated.
     Separate ruled-out area: unlikely ("unlikely") then impossible ("impossible"). */
  function paintSide(o) {
    var list = o.entries.map(function (e) {
      return Object.assign({}, e, { eff: gapState(o.subject, o.dir, e.p.id, e.derived || '') });
    });
    var order = { sure: 0, likely: 1, '': 2, unlikely: 3, impossible: 4 };
    list.sort(function (a, b) {
      var d = order[a.eff] - order[b.eff];
      if (d !== 0) return d;
      var sa = a.rank ? a.rank.score : -1, sb = b.rank ? b.rank.score : -1;
      if (sb !== sa) return sb - sa;
      return pname(a.p.id).localeCompare(pname(b.p.id));
    });
    var sures = list.filter(function (e) { return e.eff === 'sure'; });
    var likely = list.filter(function (e) { return e.eff === 'likely'; });
    var unrated = list.filter(function (e) { return !e.eff; });
    var unlikely = list.filter(function (e) { return e.eff === 'unlikely'; });
    var impossible = list.filter(function (e) { return e.eff === 'impossible'; });

    if (o.headEl) {
      o.headEl.innerHTML = o.headText + (sures.length
        ? (sures.length > 1 ? ' <span class="pill impossible">conflict</span>' : ' <span class="pill sure">sure</span>')
        : ' <span class="pill guess">not known</span>');
    }
    if (o.countEl) {
      o.countEl.textContent = sures.length
        ? (sures.length === 1 ? '1 name' : sures.length + ' names, conflicting')
        : (likely.length + unrated.length) + (likely.length + unrated.length === 1 ? ' candidate' : ' candidates');
    }

    if (o.knownEl) {
      o.knownEl.innerHTML = sures.length
        ? sures.map(function (e) {
            return '<div class="think-line gap-known-line is-likely">' + o.answer(e) + ' <span class="pill sure">sure</span>' +
              ' <span class="think-note">' + esc(e.note.replace(/^Recorded: /, '')) + '</span>' +
              verdictSelect(o.subject, o.dir, e.p.id, e.derived) + '</div>';
          }).join('') + (sures.length > 1
            ? '<div class="think-line think-note">More than one name is marked sure, and only one of them can be true. Change one of them.</div>'
            : '')
        : '<div class="think-line think-note">' + esc(o.emptyKnown) + '</div>';
    }

    if (o.listEl) {
      var main = likely.concat(unrated);
      o.listEl.innerHTML = main.length
        ? main.map(function (e) { return gapRow(e, o.subject, o.dir); }).join('')
        : emptyRow(o.emptyMain);
    }
    if (o.ruledEl) {
      var ruled = unlikely.concat(impossible);
      o.ruledEl.innerHTML = ruled.map(function (e) { return gapRow(e, o.subject, o.dir); }).join('');
      if (o.ruledHeadEl) o.ruledHeadEl.hidden = !ruled.length;
    }
    return { sures: sures.length, open: likely.length + unrated.length, ruled: unlikely.length + impossible.length };
  }

  function renderGaps(res) {
    var sel = $('#gap-player');
    if (!sel) return;
    res = res || resolveTargets();
    var want = gapInit ? sel.value : (sel.value || meId() || (state.players[0] && state.players[0].id) || '');
    gapInit = true;
    sel.innerHTML = '<option value="">— everyone —</option>' + state.players.slice().sort(byName).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.status === 'out' ? ' (out)' : '') +
        (p.id === meId() ? ' — you' : '') + '</option>';
    }).join('');
    sel.value = (want === '' || findPlayer(want)) ? want : '';
    var id = sel.value;

    /* nobody picked: nothing to look up, and the web stays whole */
    if (!id) {
      var hHead0 = $('#gap-hunter-head'), tHead0 = $('#gap-target-head');
      if (hHead0) hHead0.textContent = 'Who could be hunting them';
      if (tHead0) tHead0.textContent = 'Who they could be hunting';
      [['#gap-hunter-known', '#gap-hunters', '#gap-hunters-ruled', '#gap-hunter-count', '#gap-hunter-ruled-head'],
       ['#gap-target-known', '#gap-targets', '#gap-targets-ruled', '#gap-target-count', '#gap-target-ruled-head']].forEach(function (ids) {
        ids.forEach(function (sel2) {
          var el = $(sel2);
          if (!el) return;
          if (el.tagName === 'UL') el.innerHTML = '';
          else if (sel2.indexOf('count') >= 0) el.textContent = '';
          else if (sel2.indexOf('ruled-head') >= 0) el.hidden = true;
          else el.innerHTML = '';
        });
      });
      var note0 = $('#gap-note');
      if (note0) note0.textContent = 'Pick a player from the list to see who could be hunting them, and who they could be hunting.';
      return;
    }
    var me = meId();
    var x = findPlayer(id);
    var g = gapData(res, id);
    var isMe = !!id && id === me;
    var name = x ? x.name : 'them';
    var them = isMe ? 'you' : name;
    var hHead = $('#gap-hunter-head'), tHead = $('#gap-target-head');
    var hk = $('#gap-hunter-known'), tk = $('#gap-target-known');
    var hl = $('#gap-hunters'), tl = $('#gap-targets');
    var hcEl = $('#gap-hunter-count'), tcEl = $('#gap-target-count');

    /* ---- hunter side ---- */
    var hEntries = [];
    var hSeen = {};
    (g.knownOf[id] || []).forEach(function (k) {
      var p = findPlayer(k.id);
      if (!p || hSeen[p.id]) return;
      hSeen[p.id] = 1;
      hEntries.push({
        p: p, rank: null, derived: trustToLabel(k.trust),
        note: 'Recorded: ' + sourceNote(k.source) + (k.inherited ? ', inherited after eliminating ' + pname(k.viaVictim) : '')
      });
    });
    var blocked = function (from, to) {
      return huntsFrom(from).some(function (h) { return h.target === to && h.trust === 'impossible'; });
    };
    g.noTarget.forEach(function (p) {
      if (hSeen[p.id] || blocked(p.id, id)) return;
      hSeen[p.id] = 1;
      var rank = candidateScore(p, x, g.noTarget.length);
      hEntries.push({ p: p, rank: rank, derived: rank.score >= 4 ? 'likely' : '', note: 'No target recorded for them.' });
    });
    var H = paintSide({
      subject: id, dir: 'hunter', entries: hEntries, them: them, name: name, isMe: isMe,
      headText: 'Who is hunting ' + esc(them),
      headEl: hHead, countEl: hcEl, knownEl: hk, listEl: hl,
      ruledEl: $('#gap-hunters-ruled'), ruledHeadEl: $('#gap-hunter-ruled-head'),
      emptyKnown: 'No name is marked sure yet. Likely and unrated names sit below.',
      emptyMain: 'Nobody is left in this pool: everyone else is ruled out.',
      answer: function (e) {
        return '<b class="gap-name s-sure">' + esc(e.p.id === me ? 'You' : e.p.name) + '</b> ' +
          (e.p.id === me ? 'are' : 'is') + ' hunting ' + esc(them);
      }
    });

    var tNow = g.res.byId[id] || { id: '' };
    var tEntries = [];
    var tSeen = {};
    if (tNow.id && findPlayer(tNow.id)) {
      tSeen[tNow.id] = 1;
      tEntries.push({
        p: findPlayer(tNow.id), rank: null, derived: trustToLabel(tNow.trust),
        note: 'Recorded: ' + sourceNote(tNow.source) + (tNow.inherited ? ', inherited after eliminating ' + pname(tNow.viaVictim) : '')
      });
    }
    g.noHunter.forEach(function (p) {
      if (tSeen[p.id] || blocked(id, p.id)) return;
      tSeen[p.id] = 1;
      var rank = candidateScore(p, x, g.noHunter.length);
      tEntries.push({ p: p, rank: rank, derived: rank.score >= 4 ? 'likely' : '', note: 'Nobody is recorded as hunting them.' });
    });

    var T = paintSide({
      subject: id, dir: 'target', entries: tEntries, them: them, name: name, isMe: isMe,
      headText: 'Who ' + (isMe ? 'you are' : esc(name) + ' is') + ' hunting',
      headEl: tHead, countEl: tcEl, knownEl: tk, listEl: tl,
      ruledEl: $('#gap-targets-ruled'), ruledHeadEl: $('#gap-target-ruled-head'),
      emptyKnown: 'No name is marked sure yet. Likely and unrated names sit below.',
      emptyMain: 'Nobody is left in this pool: everyone else is ruled out.',
      answer: function (e) {
        return '<b class="gap-name s-sure">' + esc(isMe ? 'You' : name) + '</b> ' + (isMe ? 'are' : 'is') +
          ' hunting <b class="gap-name s-sure">' + esc(e.p.id === me ? 'you' : e.p.name) + '</b>';
      }
    });

    var noteEl = $('#gap-note');
    if (noteEl) {
      var bits = [];
      if (x && x.status !== 'alive') bits.push(esc(name) + ' is out of the round, so nobody is hunting them now.');
      if (g.living.length) {
        bits.push(g.unaccountedTargets + ' of ' + g.living.length + ' living players still have no target recorded, and ' +
          g.unaccountedHunters + ' of ' + g.living.length + ' have no known hunter.');
      } else {
        bits.push('No living players on the board yet.');
      }
      bits.push('States are saved with the board and sync like everything else. A sure name is the answer; impossible names stay out of the pool.');
      var ruledTotal = H.ruled + T.ruled;

      noteEl.innerHTML = bits.join(' ');
    }
  }

  function runPrediction() {
    var killer = $('#pred-killer').value, victim = $('#pred-victim').value;
    var out = $('#pred-out');
    var step = function (cls, text) {
      return '<li class="item list-log-item ' + cls + '"><div class="item-body"><div class="item-sub think-step">' + text + '</div></div></li>';
    };
    var plain = function (cls, text) { return step(cls, esc(text)); };
    if (!killer || !victim) { out.innerHTML = plain('', 'Pick who is eliminating whom.'); return; }
    if (killer === victim) { out.innerHTML = plain('', 'A player cannot eliminate themselves.'); return; }
    var me = meId();
    var before = resolveTargets();
    /* the what-if runs on the same resolver as the web: add the kill, read the board back */
    var simKill = { id: 'what-if', by: pname(killer), target: pname(victim), date: '9999-12-31', confirmed: true, place: '', method: '' };
    var after = resolveTargets(simKill);
    var was = before.byId[victim] || { id: '' };
    var nowT = after.byId[killer] || { id: '' };
    var html = plain('is-start', pname(killer) + ' eliminates ' + pname(victim) + '.');

    if (!was.id) {
      html += plain('', pname(victim) + ' has no target recorded, so ' + pname(killer) + ' inherits nothing' +
        (nowT.id ? ' and keeps ' + pname(nowT.id) + '.' : '.'));
    } else if (nowT.inherited && nowT.viaVictim === victim) {
      html += plain('', pname(killer) + ' takes over ' + pname(victim) + "'s target: " + pname(nowT.id) +
        ' (' + trustLabel(nowT.trust) + ').');
    } else {
      html += plain('', 'The chain closes on itself: ' + pname(killer) + ' would keep ' +
        (nowT.id ? pname(nowT.id) : 'no target') + '.');
    }

    /* the chain that target opens up, one elimination at a time */
    var seen = {}; seen[killer] = 1; seen[victim] = 1;
    var cur = nowT.id, d = 0;
    while (cur && !seen[cur] && d < 3) {
      seen[cur] = 1;
      var row = after.byId[cur] || { id: '' };
      var hasMe = me && cur === me;
      html += step(hasMe ? 'is-danger' : '', (d === 0
        ? pname(killer) + ' is now hunting'
        : 'If that one goes out in turn, their killer takes over') + ': ' + esc(pname(cur)) +
        ' <span class="pill ' + esc(row.trust || 'likely') + '">' + esc(trustLabel(row.trust || 'likely')) + '</span>.' +
        (hasMe ? ' That is you.' : ''));
      cur = row.id && !seen[row.id] ? row.id : '';
      d++;
    }

    if (me) {
      var rb = riskSummary(before), ra = riskSummary(after);
      var names = function (arr) { return arr.map(function (x) { return pname(x.id); }).join(', '); };
      var has = function (arr, id) { return arr.some(function (x) { return x.id === id; }); };
      var gained = ra.now.filter(function (x) { return !has(rb.now, x.id); });
      var lost = rb.now.filter(function (x) { return !has(ra.now, x.id); });
      if (!ra.now.length) html += plain('', 'After that kill, nobody is pointed at you.');
      else html += plain(gained.length ? 'is-danger' : '', 'After that kill, pointed at you: ' + names(ra.now) + '.');
      if (gained.length) html += plain('is-danger', 'New after this kill: ' + names(gained) + '.');
      if (lost.length) html += plain('', 'No longer pointed at you: ' + names(lost) + '.');
    }
    out.innerHTML = html;
  }

  /* ---------------- history: who had who, and when ----------------
     Rebuilt from the kill dates and the assignments already on the board, so nothing extra has to
     be logged and nothing extra has to be stored in the sheet. */

  var histPick = null;            /* null = now, otherwise how many eliminations in */

  function histSteps() {
    var steps = [{ n: 0, label: 'Start — before any elimination', date: '', kill: null }];
    killTimeline().forEach(function (k, i) {
      steps.push({
        n: i + 1,
        label: (killStamp(k) || 'date not recorded') + ' · ' + String(k.by) + ' eliminated ' + String(k.target),
        date: killStamp(k),
        kill: k
      });
    });
    return steps;
  }

  /* the players a point in the round has already taken out */
  function outAt(n) {
    var gone = {};
    killTimeline().slice(0, n).forEach(function (k) {
      var v = playerByName(k.target);
      if (v) gone[v.id] = k;
    });
    return gone;
  }

  function renderHistory() {
    var box = $('#think-history');
    if (!box) return;
    var steps = histSteps();
    var total = steps.length - 1;
    if (histPick === null || histPick > total) histPick = total;
    if (histPick < 0) histPick = 0;
    var step = steps[histPick];

    var sel = $('#hist-step');
    if (sel) {
      sel.innerHTML = steps.map(function (s, i) {
        return '<option value="' + i + '">' + esc(s.label) + '</option>';
      }).join('');
      sel.value = String(histPick);
    }
    var range = $('#hist-range');
    if (range) { range.max = String(total); range.value = String(histPick); }
    var dateEl = $('#hist-date');
    if (dateEl) dateEl.value = step.date || '';
    var posEl = $('#hist-pos');
    if (posEl) posEl.textContent = histPick + ' of ' + total + (total === 1 ? ' elimination' : ' eliminations');

    var res = resolveTargets(null, histPick);
    var prev = histPick > 0 ? resolveTargets(null, histPick - 1) : null;
    var gone = outAt(histPick);

    var lines = [];
    if (!histPick) {
      lines.push('Nothing has happened yet: every target below is the one they were handed at the start.');
    } else {
      var k = step.kill;
      var victim = playerByName(k.target);
      var killer = playerByName(k.by);
      lines.push('<b>' + esc(String(k.by)) + '</b> eliminated <b>' + esc(String(k.target)) + '</b>' +
        (killStamp(k) ? ' on ' + esc(killStamp(k)) : '') + '.');
      if (!victim) lines.push('They are not on the board, so nobody inherited from them here.');
      else if (!killer) lines.push('The eliminator is not on the board, so nothing was passed on here.');
      else {
        var got = res.byId[killer.id];
        var had = prev.byId[killer.id];
        if (got && got.id && got.inherited) {
          lines.push(esc(pname(killer.id)) + ' picked up <b>' + esc(pname(got.id)) + '</b>' +
            (had && had.id && had.id !== got.id ? ', replacing ' + esc(pname(had.id)) : '') + '.');
        } else {
          lines.push(esc(pname(killer.id)) + ' inherited nothing: ' + esc(String(k.target)) + ' had no target recorded.');
        }
      }
      var moved = state.players.filter(function (p) {
        var a = prev.byId[p.id] || { id: '' }, b = res.byId[p.id] || { id: '' };
        return a.id !== b.id;
      });
      lines.push(moved.length
        ? 'Targets that moved: ' + moved.map(function (p) {
            var b = res.byId[p.id];
            return esc(p.name) + ' → ' + (b && b.id ? esc(pname(b.id)) : 'nobody');
          }).join(', ') + '.'
        : 'No other target moved at this one.');
    }
    var sum = $('#hist-summary');
    if (sum) sum.innerHTML = lines.map(function (t) { return '<div class="think-line">' + t + '</div>'; }).join('');

    var rows = state.players.slice().sort(byName).map(function (p) {
      var t = res.byId[p.id] || { id: '' };
      var wasT = prev ? (prev.byId[p.id] || { id: '' }) : null;
      var out = !!gone[p.id] || (histPick === total && p.status === 'out');
      var movedNow = wasT && wasT.id !== t.id;
      var sub;
      if (!t.id) sub = out ? 'Out of the round, and no target of theirs was ever recorded.' : 'No target known.';
      else sub = (out ? 'Was hunting ' : 'Hunting ') + '<b>' + esc(pname(t.id)) + '</b>' +
        (t.inherited ? ' <span class="pill inherit">inherited</span> <span class="think-note">from eliminating ' +
          esc(pname(t.viaVictim)) + '</span>' : '');
      return '<li class="item hist-row' + (movedNow ? ' is-changed' : '') + '">' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(p.name) + (p.id === meId() ? ' (you)' : '') + '</span>' +
        '<span class="pill ' + (out ? 'out' : 'zone') + '">' + (out ? 'out' : 'in play') + '</span></div>' +
        '<div class="item-sub">' + sub + '</div>' +
        '</div></li>';
    });
    var listEl = $('#hist-rows');
    if (listEl) listEl.innerHTML = rows.length ? rows.join('') : emptyRow('No players on the board yet.');

    var noteEl = $('#hist-note');
    if (noteEl) noteEl.textContent = total
      ? 'Rebuilt from the kill dates. Only eliminations carry a date, so an earlier point rolls back who was out and who inherited; the assignments themselves are the ones on the board now.'
      : 'No confirmed kills yet, so every point in the round looks the same.';

    renderWeb();   /* the web follows the step while this panel is open */
  }

  function setThinkingFull(on) {
    document.body.classList.toggle('thinking-full', on);
    var b = $('#btn-think-full');
    if (b) {
      b.textContent = on ? 'Back to the map' : 'Full screen';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    renderWeb();
  }

  function wireThinking() {
    if (!$('#thinking-me')) return;
    $('#thinking-me').addEventListener('change', function (e) {
      state.thinking = state.thinking || {};
      state.thinking.meId = e.target.value;
      var g = $('#gap-player');
      if (g) g.value = e.target.value;
      save(); renderThinking();
    });

    $('#hunt-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var hunter = $('#hunt-hunter').value, target = $('#hunt-target').value;
      if (!hunter || !target) { toast('Pick a hunter and a target'); return; }
      if (hunter === target) { toast('A player cannot hunt themselves'); return; }
      var had = state.hunts.some(function (h) { return h.hunter === hunter && h.target === target; });
      addEdge(hunter, target, $('#hunt-trust').value || 'likely', $('#hunt-source').value || 'me', $('#hunt-intel').value.trim());
      $('#hunt-intel').value = '';
      save(); renderThinking();
      toast(had ? 'Assignment updated' : 'Assignment added');
    });

    /* one handler for the assignment list and both candidate lists */
    function bindList(el) {
      if (!el) return;
      el.addEventListener('click', function (e) {
        var cyc = e.target.closest('[data-hunt-trust]');
        if (cyc) {
          var edge = state.hunts.filter(function (h) { return h.id === cyc.getAttribute('data-hunt-trust'); })[0];
          if (edge) {
            var order = ['sure', 'likely', 'unlikely', 'impossible'];
            var i = order.indexOf(edge.trust || 'likely');
            edge.trust = order[(i + 1) % 3];
            save(); renderThinking();
          }
          return;
        }
        var del = e.target.closest('[data-del-hunt]');
        if (del) {
          state.hunts = state.hunts.filter(function (h) { return h.id !== del.getAttribute('data-del-hunt'); });
          save(); renderThinking(); return;
        }
      });
    }
    bindList($('#hunt-list'));
    bindList($('#pp-targets'));
    bindList($('#pp-hunters'));

    $('#hunt-list').addEventListener('click', function (e) {
      if (e.target.closest('[data-hunt-trust]') || e.target.closest('[data-del-hunt]')) return;
      var row = e.target.closest('[data-hunt]');
      if (!row) return;
      var h = state.hunts.filter(function (x) { return x.id === row.getAttribute('data-hunt'); })[0];
      if (!h) return;
      $('#hunt-hunter').value = h.hunter;
      $('#hunt-target').value = h.target;
      $('#hunt-source').value = h.source || 'me';
      $('#hunt-trust').value = h.trust || 'likely';
      $('#hunt-intel').value = h.intel || '';
      $('#hunt-intel').focus();
    });

    $('#pp-player').addEventListener('change', function () { renderPlayerPanel(); });
    $('#pp-note').addEventListener('input', function (e) {
      var id = $('#pp-player').value;
      if (!id) return;
      state.playerNotes = state.playerNotes || {};
      var v = e.target.value;
      if (v.trim()) state.playerNotes[id] = v; else delete state.playerNotes[id];
      save();
    });
    $('#pp-target-btn').addEventListener('click', function () {
      var id = $('#pp-player').value, t = $('#pp-target-add').value;
      if (!id) { toast('Pick a player first'); return; }
      if (!t) { toast('Pick who they might be hunting'); return; }
      addEdge(id, t, $('#pp-target-trust').value || 'likely', 'me', '');
      $('#pp-target-add').value = '';
      save(); renderThinking(); toast('Candidate target added');
    });
    $('#pp-hunter-btn').addEventListener('click', function () {
      var id = $('#pp-player').value, h = $('#pp-hunter-add').value;
      if (!id) { toast('Pick a player first'); return; }
      if (!h) { toast('Pick who might be hunting them'); return; }
      addEdge(h, id, $('#pp-hunter-trust').value || 'likely', 'me', '');
      $('#pp-hunter-add').value = '';
      save(); renderThinking(); toast('Candidate hunter added');
    });

    $('#btn-think-full').addEventListener('click', function () {
      setThinkingFull(!document.body.classList.contains('thinking-full'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('thinking-full')) setThinkingFull(false);
    });

    $('#pred-run').addEventListener('click', runPrediction);
    $('#web-focus').addEventListener('change', renderWeb);

    /* clicking a node selects that player for the gap lookup and the player panel */
    if ($('#web')) $('#web').addEventListener('click', function (e) {
      var node = e.target.closest ? e.target.closest('.web-node') : null;
      if (!node) return;
      var id = node.getAttribute('data-player');
      if (!id || !findPlayer(id)) return;
      if ($('#gap-player')) $('#gap-player').value = id;
      if ($('#pp-player')) $('#pp-player').value = id;
      gapFocus = true;
      if ($('#gap-focus')) $('#gap-focus').checked = true;
      renderThinking();
    });
    if ($('#gap-player')) $('#gap-player').addEventListener('change', function (e) {
      if (!e.target.value) {
        gapFocus = false;
        if ($('#gap-focus')) $('#gap-focus').checked = false;
      }
      renderGaps(); renderWeb();
    });
    if ($('#gap-focus')) $('#gap-focus').addEventListener('change', function (e) {
      gapFocus = !!e.target.checked;
      renderWeb();
    });

    /* his four-state verdict on any name: saved with the board, so it syncs */
    function onVerdict(e) {
      var el = e.target.closest ? e.target.closest('[data-gap-verdict]') : null;
      if (!el) return;
      var parts = String(el.getAttribute('data-gap-verdict')).split('>');
      if (parts.length !== 3) return;
      setVerdict(parts[0], parts[1], parts[2], el.value);
      save();
      renderGaps();
    }
    ['#gap-hunters', '#gap-targets'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('change', onVerdict);
    });
    document.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('#gap-ruled-btn') : null;
      if (!b) return;
      gapShowRuled = !gapShowRuled;
      renderGaps();
    });

    /* history: open it, then scrub it by elimination or by date */
    var histBtn = $('#btn-history');
    if (histBtn) histBtn.addEventListener('click', function () {
      var box = $('#think-history');
      box.hidden = !box.hidden;
      histBtn.setAttribute('aria-pressed', box.hidden ? 'false' : 'true');
      histBtn.textContent = box.hidden ? 'History' : 'Hide history';
      if (!box.hidden) renderHistory(); else renderWeb();
    });
    if ($('#btn-history-close')) $('#btn-history-close').addEventListener('click', function () {
      $('#think-history').hidden = true;
      histBtn.setAttribute('aria-pressed', 'false');
      histBtn.textContent = 'History';
      renderWeb();
    });
    if ($('#hist-step')) {
      var setPick = function (v) { histPick = Math.max(0, parseInt(v, 10) || 0); renderHistory(); };
      $('#hist-step').addEventListener('change', function (e) { setPick(e.target.value); });
      $('#hist-range').addEventListener('input', function (e) { setPick(e.target.value); });
      $('#hist-prev').addEventListener('click', function () {
        var t = histSteps().length - 1;
        setPick((histPick === null ? t : histPick) - 1);
      });
      $('#hist-next').addEventListener('click', function () {
        var t = histSteps().length - 1;
        setPick((histPick === null ? t : histPick) + 1);
      });
      $('#hist-date').addEventListener('change', function (e) {
        var v = e.target.value;
        if (!v) return;
        var pick = 0;
        histSteps().forEach(function (s, i) { if (s.date && s.date <= v) pick = i; });
        setPick(pick);
      });
    }
  }

  /* ---------------- summary ---------------- */

  function buildSummary() {
    var L2 = [];
    var g = state.game;
    L2.push('SENIOR ASSASSIN — ' + (g.name || 'game board'));
    if (g.roundEnd) {
      var end = new Date(g.roundEnd);
      var ms = end.getTime() - Date.now();
      var cd = ms > 0
        ? Math.floor(ms / 86400000) + 'd ' + pad(Math.floor(ms / 3600000) % 24) + 'h ' + pad(Math.floor(ms / 60000) % 60) + 'm left'
        : 'round over';
      L2.push('Round ends: ' + end.toLocaleString() + ' (' + cd + ')');
    }
    var alive = playersAlive();
    var out = state.players.filter(function (p) { return p.status === 'out'; });
    L2.push('Players: ' + state.players.length + ' total · ' + alive.length + ' in play · ' + out.length + ' eliminated');
    L2.push('Gems: ' + (state.gems.balance || 0));
    var active = state.perks.filter(function (p) { return p.status === 'active'; });
    if (state.perks.length) {
      L2.push('Perks: ' + state.perks.map(function (p) {
        return p.name + ' (' + p.status + (p.cost ? ', ' + p.cost + ' gems' : '') + ')';
      }).join(', '));
      L2.push('Active perks: ' + (active.length ? active.map(function (p) { return p.name; }).join(', ') : 'none'));
    } else {
      L2.push('Perks: none logged');
    }
    L2.push('');
    L2.push('IN PLAY:');
    if (!alive.length) L2.push('  (none logged)');
    alive.forEach(function (p) {
      var bits = [p.threat + ' threat'];
      if (p.location) bits.push('at ' + p.location);
      if (p.times) bits.push('out ' + p.times);
      L2.push('  - ' + p.name + ' — ' + bits.join(', ') + (p.notes ? '. ' + p.notes : ''));
    });
    L2.push('');
    L2.push('ELIMINATED:');
    if (!out.length) L2.push('  (none)');
    out.forEach(function (p) { L2.push('  - ' + p.name); });
    L2.push('');
    L2.push('HUNTING ME:');
    if (!state.threats.length) L2.push('  (nobody logged)');
    state.threats.forEach(function (t) {
      L2.push('  - ' + t.name + ' (' + t.severity + ')' + (t.seen ? ', last seen ' + t.seen : '') + (t.notes ? '. ' + t.notes : ''));
    });
    L2.push('');
    L2.push('RECENT KILLS:');
    if (!state.kills.length) L2.push('  (none logged)');
    state.kills.slice().sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); })
      .slice(0, 8).forEach(function (k) {
        L2.push('  - ' + k.by + ' → ' + k.target + (k.date ? ' on ' + k.date : '') +
          (k.place ? ' at ' + k.place : '') + (k.method ? ', ' + k.method : '') +
          (k.confirmed ? ' [confirmed]' : ' [claimed]'));
      });
    if (state.zones.length) {
      L2.push('');
      L2.push('MY SAFE ZONES: ' + state.zones.map(function (z) { return z.name; }).join(', '));
    }
    if (state.hunts.length) {
      L2.push('');
      L2.push('TARGET ASSIGNMENTS:');
      state.hunts.slice().sort(function (a, b) { return pname(a.hunter).localeCompare(pname(b.hunter)); }).forEach(function (h) {
        var src = (!h.source || h.source === 'me') ? 'from the game' : 'told by ' + pname(h.source);
        L2.push('  - ' + pname(h.hunter) + ' → ' + pname(h.target) + ' (' + src + ', ' + (h.trust || 'likely') + ')' + (h.intel ? '. ' + h.intel : ''));
      });
      L2.push('');
      L2.push('CANDIDATES BY PLAYER:');
      var resS = resolveTargets();
      var withEdges = state.players.filter(function (p) { return huntsFrom(p.id).length || huntsTo(p.id).length; })
        .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      if (!withEdges.length) L2.push('  (none)');
      withEdges.forEach(function (p) {
        var eff = resS.byId[p.id] || { id: '' };
        var tg = sortHunts(huntsFrom(p.id), 'target').map(function (h) { return pname(h.target) + ' (' + (h.trust || 'likely') + ')'; });
        var hu = sortHunts(huntsTo(p.id), 'hunter').map(function (h) { return pname(h.hunter) + ' (' + (h.trust || 'likely') + ')'; });
        L2.push('  - ' + p.name + (p.status === 'out' ? ' (out)' : '') + ' — hunting ' +
          (eff.id ? pname(eff.id) + (eff.inherited ? ' (inherited after eliminating ' + pname(eff.viaVictim) + ')' : '') : 'nobody known') +
          ' · candidates: ' + (tg.length ? tg.join(', ') : 'none') +
          ' · hunters: ' + (hu.length ? hu.join(', ') : 'none'));
      });
      if (meId()) {
        var r = riskSummary();
        var nm = function (arr) { return arr.map(function (x) { return pname(x.id) + ' (' + (x.trust || 'likely') + ')'; }).join(', '); };
        L2.push('POINTED AT ME: ' + (r.now.length ? nm(r.now) : 'nobody'));
        if (r.one.length) L2.push('AFTER ONE ELIMINATION: ' + nm(r.one));
        if (r.two.length) L2.push('AFTER TWO ELIMINATIONS: ' + nm(r.two));
      }
    }
    var noted = state.players.filter(function (p) { return noteFor(p.id); })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    if (noted.length) {
      L2.push('');
      L2.push('MY NOTES ON PLAYERS:');
      noted.forEach(function (p) { L2.push('  - ' + p.name + ': ' + noteFor(p.id).replace(/\s+/g, ' ')); });
    }
    if (g.rules) { L2.push(''); L2.push('RULES: ' + g.rules); }
    return L2.join('\n');
  }

  function showSummary() {
    var text = buildSummary();
    var modal = $('#summary-modal');
    var box = $('#summary-text');
    box.value = text;
    modal.hidden = false;
    var done = function () { toast('Summary copied'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { box.focus(); box.select(); });
    } else {
      box.focus(); box.select();
    }
  }

  /* ---------------- export / import ---------------- */

  function exportJson() {
    var copy = JSON.parse(JSON.stringify(state));
    if (copy.sync) copy.sync.url = '';   // never put the endpoint in a file that could be shared
    var blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    var d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = 'senior-assassin-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('Exported');
  }

  function importJson(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(String(reader.result)); }
      catch (e) { toast('That file is not valid JSON'); return; }
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.players)) {
        toast('That file is not a game board export'); return;
      }
      if (!window.confirm('Replace everything on this board with the file? This cannot be undone.')) return;
      state = normalizeState(parsed);
      save(); renderAll();
      if (typeof state.view.lat === 'number') map.setView([state.view.lat, state.view.lng], state.view.zoom || 11);
      setTileLayer(state.view.layer || 'dark');
      toast('Board imported');
    };
    reader.readAsText(file);
  }

  /* ---------------- demo data ---------------- */

  function loadDemo() {
    var end = new Date(Date.now() + 3 * 86400000 + 4 * 3600000);
    var local = new Date(end.getTime() - end.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    var alex = { id: uid(), name: 'Alex', status: 'alive', threat: 'high', location: 'Same free period as me', times: '7:20\u20137:45 before school', notes: 'Walks the same route as me. Fast.', lat: 30.1042, lng: 31.3285 };
    var sam = { id: uid(), name: 'Sam', status: 'alive', threat: 'medium', location: 'Bus stop by the bakery', times: '2:30 after school', notes: 'Travels in a group of three.', lat: 30.0931, lng: 31.3412 };
    var jordan = { id: uid(), name: 'Jordan', status: 'alive', threat: 'low', location: 'Sports club side entrance', times: 'Weekends only', notes: 'Rarely out alone.', lat: 30.1155, lng: 31.3152 };
    var riley = { id: uid(), name: 'Riley', status: 'out', threat: 'low', location: 'School car park', times: '', notes: 'Eliminated by me on day 2.', lat: 30.0876, lng: 31.3299 };
    var notes = {};
    notes[sam.id] = 'Never alone before school. The bus stop is the only gap.';
    state = normalizeState({
      game: {
        name: 'Senior Assassin', roundEnd: local,
        startDate: '', endDate: '',
        rules: 'No hits on school grounds. Safe zone at home before 7am.',
        scoring: '10 gems per confirmed kill.'
      },
      players: [alex, sam, jordan, riley],
      zones: [
        { id: uid(), name: 'Home', notes: 'Safe until 7am and after 5pm.', lat: 30.0995, lng: 31.3205 },
        { id: uid(), name: 'Library', notes: 'Staff on the door, no hits inside.', lat: 30.1068, lng: 31.3350 }
      ],
      kills: [
        { id: uid(), by: 'You', target: 'Riley', date: new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10), place: 'School car park', method: 'Water blaster at the gate', confirmed: true },
        { id: uid(), by: 'Alex', target: 'Casey', date: new Date(Date.now() - 86400000).toISOString().slice(0, 10), place: 'Main street', method: 'Ambush', confirmed: false }
      ],
      threats: [
        { id: uid(), name: 'Sam', severity: 'high', seen: 'Outside the gym, Tuesday', notes: 'Knows my route home.' },
        { id: uid(), name: 'Two-person team', severity: 'medium', seen: 'Car park', notes: 'One distracts, one tags.' }
      ],
      hunts: [
        { id: uid(), hunter: alex.id, target: jordan.id, source: 'me', trust: 'likely', intel: 'He asked which gate I leave by, so I asked him back.' },
        { id: uid(), hunter: jordan.id, target: sam.id, source: 'me', trust: 'sure', intel: 'Saw the two of them together after practice.' },
        { id: uid(), hunter: sam.id, target: alex.id, source: 'me', trust: 'guess', intel: 'Someone said Sam has me. Not confirmed.' }
      ],
      playerNotes: notes,
      thinking: { meId: alex.id },
      gems: { balance: 25 },
      perks: [
        { id: uid(), name: 'Shield', cost: 10, status: 'active' },
        { id: uid(), name: 'Decoy', cost: 5, status: 'available' }
      ],
      view: { lat: 30.1015, lng: 31.3300, zoom: 13, layer: 'dark' }
    });
    save(); renderAll();
    map.setView([state.view.lat, state.view.lng], state.view.zoom);
    setTileLayer(state.view.layer);
    toast('Example board loaded');
  }

  /* ---------------- wiring ---------------- */

  function wire() {
    // tabs
    $$('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        $$('.tab').forEach(function (t) { t.classList.remove('is-active'); t.setAttribute('aria-selected', 'false'); });
        tab.classList.add('is-active');
        tab.setAttribute('aria-selected', 'true');
        $$('.panel').forEach(function (p) { p.classList.remove('is-active'); p.hidden = true; });
        var panel = $('#panel-' + tab.dataset.tab);
        panel.classList.add('is-active');
        panel.hidden = false;
        document.body.classList.toggle('is-thinking', tab.dataset.tab === 'thinking');
        if (tab.dataset.tab !== 'thinking' && document.body.classList.contains('thinking-full')) setThinkingFull(false);
        var scroller = $('.sidebar-body');
        if (scroller) scroller.scrollTop = 0;
      });
    });

    // add-pin buttons
    $$('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () { startPlacing(b.dataset.add); });
    });

    $('#btn-fit').addEventListener('click', fitAll);
    $('#btn-layer').addEventListener('click', function () {
      setTileLayer(state.view.layer === 'dark' ? 'standard' : 'dark');
      save();
    });

    // player filters
    $('#player-search').addEventListener('input', function (e) {
      playerSearch = e.target.value.trim().toLowerCase();
      renderPlayers();
    });
    $$('#player-filter .seg').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#player-filter .seg').forEach(function (x) { x.classList.remove('is-active'); });
        b.classList.add('is-active');
        playerFilter = b.dataset.filter;
        renderPlayers();
      });
    });

    // list interactions (delegated)
    $('#player-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-player]');
      if (del) {
        e.stopPropagation();
        var id = del.dataset.delPlayer;
        var p = findPlayer(id);
        if (p && window.confirm('Delete ' + p.name + '?')) {
          state.players = state.players.filter(function (x) { return x.id !== id; });
          if (selected && selected.id === id) closeEditor();
          save(); renderAll(); toast('Player deleted');
        }
        return;
      }
      var row = e.target.closest('[data-player]');
      if (row) selectPlayer(row.dataset.player);
    });
    $('#player-list').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        var row = e.target.closest('[data-player]');
        if (row) { e.preventDefault(); selectPlayer(row.dataset.player); }
      }
    });

    $('#zone-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-zone]');
      if (del) {
        e.stopPropagation();
        var id = del.dataset.delZone;
        if (window.confirm('Delete this safe zone?')) {
          state.zones = state.zones.filter(function (x) { return x.id !== id; });
          if (selected && selected.id === id) closeEditor();
          save(); renderAll(); toast('Safe zone deleted');
        }
        return;
      }
      var row = e.target.closest('[data-zone]');
      if (row) selectZone(row.dataset.zone);
    });

    $('#threat-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-threat]');
      if (!del) return;
      state.threats = state.threats.filter(function (x) { return x.id !== del.dataset.delThreat; });
      save(); renderThreats(); toast('Threat removed');
    });

    $('#kill-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-kill]');
      if (!del) return;
      state.kills = state.kills.filter(function (x) { return x.id !== del.dataset.delKill; });
      save(); renderKills(); toast('Kill removed');
    });

    $('#perk-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-perk]');
      if (!del) return;
      state.perks = state.perks.filter(function (x) { return x.id !== del.dataset.delPerk; });
      save(); renderLoadout(); toast('Perk removed');
    });

    // editor
    $('#editor-form').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!selected) return;
      var isPlayer = selected.kind === 'player';
      var item = isPlayer ? findPlayer(selected.id) : findZone(selected.id);
      if (!item) { closeEditor(); return; }
      var name = $('#ed-name').value.trim();
      if (!name) { $('#ed-name').focus(); return; }
      item.name = name;
      if (isPlayer) {
        item.status = $('#ed-status').value;
        item.threat = $('#ed-threat').value;
        item.location = $('#ed-location').value.trim();
        item.times = $('#ed-times').value.trim();
      } else {
        var rad = parseInt($('#ed-radius').value, 10);
        item.radius = (isFinite(rad) && rad >= 10) ? rad : 120;
      }
      item.notes = $('#ed-notes').value.trim();
      save(); renderAll(); fillEditor();
      toast('Saved');
    });
    $('#ed-delete').addEventListener('click', function () {
      if (!selected) return;
      var isPlayer = selected.kind === 'player';
      var item = isPlayer ? findPlayer(selected.id) : findZone(selected.id);
      if (!item) return;
      if (!window.confirm('Delete ' + (item.name || 'this pin') + '?')) return;
      if (isPlayer) state.players = state.players.filter(function (x) { return x.id !== item.id; });
      else state.zones = state.zones.filter(function (x) { return x.id !== item.id; });
      save(); closeEditor(); renderAll(); toast('Deleted');
    });
    $('#editor-close').addEventListener('click', closeEditor);

    // kills form
    $('#kill-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var by = $('#kill-by').value;
      var target = $('#kill-target').value;
      if (!target) { toast('Pick a target'); return; }
      var confirmed = $('#kill-confirmed').checked;
      state.kills.push({
        id: uid(), by: by, target: target,
        date: $('#kill-date').value,
        place: $('#kill-place').value.trim(),
        method: $('#kill-method').value.trim(),
        confirmed: confirmed
      });
      if (confirmed) {
        var p = state.players.filter(function (x) { return x.name === target; })[0];
        if (p) p.status = 'out';
      }
      $('#kill-place').value = ''; $('#kill-method').value = ''; $('#kill-target').value = '';
      save(); renderAll(); toast(confirmed ? target + ' is out' : 'Kill logged as claimed');
    });

    // threat form
    $('#threat-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('#threat-name').value.trim();
      if (!name) return;
      state.threats.push({
        id: uid(), name: name, severity: $('#threat-severity').value,
        seen: $('#threat-seen').value.trim(), notes: $('#threat-notes').value.trim()
      });
      $('#threat-name').value = ''; $('#threat-seen').value = ''; $('#threat-notes').value = '';
      save(); renderThreats(); toast('Threat added');
    });

    // gems
    $('#gem-plus').addEventListener('click', function () {
      state.gems.balance = Math.max(0, (state.gems.balance || 0) + 1); save(); renderHeader(); renderLoadout();
    });
    $('#gem-minus').addEventListener('click', function () {
      state.gems.balance = Math.max(0, (state.gems.balance || 0) - 1); save(); renderHeader(); renderLoadout();
    });
    $('#gem-set').addEventListener('change', function (e) {
      var v = parseInt(e.target.value, 10);
      if (!isNaN(v) && v >= 0) { state.gems.balance = v; save(); renderHeader(); renderLoadout(); }
      e.target.value = '';
    });

    // perks
    $('#perk-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('#perk-name').value.trim();
      if (!name) return;
      var cost = parseInt($('#perk-cost').value, 10);
      state.perks.push({ id: uid(), name: name, cost: isNaN(cost) ? 0 : cost, status: $('#perk-status').value });
      $('#perk-name').value = ''; $('#perk-cost').value = '';
      save(); renderLoadout(); toast('Perk added');
    });

    // setup
    var setupKeys = { 'setup-name': 'name', 'setup-end': 'roundEnd', 'setup-start': 'startDate', 'setup-finish': 'endDate', 'setup-rules': 'rules', 'setup-scoring': 'scoring' };
    Object.keys(setupKeys).forEach(function (id) {
      $('#' + id).addEventListener('input', function (e) {
        state.game[setupKeys[id]] = e.target.value;
        save();
        if (id === 'setup-name') $('#game-name').textContent = e.target.value || 'Senior Assassin';
        if (id === 'setup-end') tickCountdown();
      });
    });

    // The sync URL lives in state.sync, not in game, so it needs its own handler.
    $('#setup-sync').addEventListener('input', function (e) {
      state.sync.url = e.target.value.trim();
      persist();
      if (!state.sync.url) {
        state.sync.status = '';
        persist();
        syncNote('Local only \u2014 nothing leaves this device.');
        return;
      }
      syncNote('On \u2014 changes are posted to your endpoint', 'ok');
      scheduleSync();
    });

    $('#btn-lock').addEventListener('click', lockNow);
    $('#btn-lock-now').addEventListener('click', lockNow);
    $('#btn-forget').addEventListener('click', function () { setStoredKey(''); toast('Key forgotten on this device'); });
    $('#lock-go').addEventListener('click', unlock);
    $('#lock-key').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); unlock(); } });
    $('#lock-url').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('#lock-key').focus(); } });
    $('#lock-local').addEventListener('click', useLocalCopy);
    $('#lock-forget').addEventListener('click', forgetDevice);

    $('#btn-demo').addEventListener('click', function () {      if (state.players.length && !window.confirm('Replace the current board with example data?')) return;
      loadDemo();
    });
    $('#btn-reset').addEventListener('click', function () {
      if (!window.confirm('Clear everything on this board? Export first if you want a backup.')) return;
      state = normalizeState(blankState());
      save(); renderAll();
      map.setView([DEFAULT_VIEW.lat, DEFAULT_VIEW.lng], DEFAULT_VIEW.zoom);
      setTileLayer('dark');
      toast('Board cleared');
    });

    // summary + export/import
    $('#btn-copy').addEventListener('click', showSummary);
    $('#summary-close').addEventListener('click', function () { $('#summary-modal').hidden = true; });
    $('#summary-copy').addEventListener('click', function () {
      var box = $('#summary-text');
      box.focus(); box.select();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(box.value);
      toast('Copied');
    });
    $('#btn-export').addEventListener('click', exportJson);
    $('#btn-import').addEventListener('click', function () { $('#import-file').click(); });
    $('#import-file').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) importJson(e.target.files[0]);
      e.target.value = '';
    });

    wireThinking();

    // keyboard
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('#summary-modal').hidden) { $('#summary-modal').hidden = true; return; }
        if (placing) { stopPlacing(); return; }
        if (!$('#editor').hidden) { closeEditor(); return; }
      }
      var typing = /input|textarea|select/i.test((e.target.tagName || ''));
      if (!typing && !e.metaKey && !e.ctrlKey) {
        if (e.key === 'n') { e.preventDefault(); startPlacing('player'); }
        if (e.key === 'z') { e.preventDefault(); startPlacing('zone'); }
        if (e.key === 'f') { e.preventDefault(); fitAll(); }
      }
    });
  }

  /* ---------------- boot ---------------- */

  function boot() {
    initMap();
    wire();
    renderAll();
    var savedKey = storedKey();
    if (savedKey && state.sync && state.sync.url) {
      showLock('Unlocking…', '');
      $('#lock-key').value = savedKey;
      var bootUrl = state.sync.url;
      loadFromSheet(bootUrl, savedKey).then(function (result) {
        applyLoaded(result, bootUrl);
      }).catch(function (err) {
        $('#lock-key').value = '';
        if (err && err.wrongKey) {
          setStoredKey('');
          showLock('Wrong password. The sheet refused it, so no board was loaded.', 'is-bad');
        } else {
          showLock('Could not load the board: ' + (err && err.message ? err.message : 'the endpoint did not answer') +
            '. You can try again, or open the copy saved on this device.', 'is-bad', true);
        }
      });
    } else {
      showLock('');
    }
    if (typeof state.view.lat === 'number') map.setView([state.view.lat, state.view.lng], state.view.zoom || 11);
    if (!state.players.length && !state.zones.length) $('#map-empty').hidden = false;
    // keyboard hints in tooltips
    $('[data-add="player"]').title = 'Drop a player pin (n)';
    $('[data-add="zone"]').title = 'Drop a safe-zone pin (z)';
    $('#btn-fit').title = 'Fit all pins (f)';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
