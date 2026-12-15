/* Senior Assassin — game board
   Vanilla JS, no build step. All data stays in this browser. */
(function () {
  'use strict';

  var STORE_KEY = 'senior-assassin:board:v1';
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
      thinking: { meId: '' },
      gems: { balance: 0 },
      perks: [],
      sync: { url: '', lastAt: '', status: '' },
      view: { lat: DEFAULT_VIEW.lat, lng: DEFAULT_VIEW.lng, zoom: DEFAULT_VIEW.zoom, layer: 'dark' }
    };
  }

  var memoryStore = null;

  function load() {
    var raw = null;
    try { raw = window.localStorage.getItem(STORE_KEY); }
    catch (e) { raw = memoryStore; }
    if (!raw) return blankState();
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return blankState(); }
    var base = blankState();
    ['players', 'zones', 'kills', 'threats', 'perks', 'hunts'].forEach(function (k) {
      if (!Array.isArray(parsed[k])) parsed[k] = base[k];
    });
    parsed.hunts = parsed.hunts.filter(function (h) { return h && typeof h === 'object'; }).map(function (h) {
      return {
        id: h.id || uid(), hunter: String(h.hunter || ''), target: String(h.target || ''),
        source: String(h.source || 'me'), trust: String(h.trust || 'likely'), intel: String(h.intel || '')
      };
    });
    parsed.thinking = Object.assign(base.thinking, parsed.thinking || {});
    parsed.game = Object.assign(base.game, parsed.game || {});
    parsed.gems = Object.assign(base.gems, parsed.gems || {});
    parsed.sync = Object.assign(base.sync, parsed.sync || {});
    parsed.view = Object.assign(base.view, parsed.view || {});
    return parsed;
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
    fetch(url, {
      method: 'POST',
      // text/plain keeps this a simple cross-origin request. A JSON content type
      // triggers a preflight that plain web-app endpoints (Google Apps Script,
      // for one) do not answer, which would block the send.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: body
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.sync.status = 'ok';
      state.sync.lastAt = new Date().toISOString();
      persist();
      syncNote('Sent to your endpoint at ' + new Date().toLocaleTimeString(), 'ok');
    }).catch(function (err) {
      state.sync.status = 'error';
      syncNote('Could not send: ' + err.message, 'warn');
    });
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
        : 'On — changes are posted to your endpoint', state.sync.status === 'error' ? 'warn' : 'ok');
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

  /* ---- thinking: assignments, inheritance chain, who is pointed at me ---- */

  function playerOptions() {
    return state.players.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); })
      .map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.status === 'out' ? ' (out)' : '') + '</option>';
      }).join('');
  }

  function pname(id) { var p = findPlayer(id); return p ? p.name : '—'; }
  function huntFor(hunterId) {
    return state.hunts.filter(function (h) { return h.hunter === hunterId; })[0] || null;
  }
  function targetOf(id) { var h = huntFor(id); return h ? h.target : ''; }
  function meId() { return (state.thinking && state.thinking.meId) || ''; }

  function chainFrom(startId) {
    var out = [], seen = {}, cur = startId, d = 0;
    seen[startId] = 1;
    while (d < 12) {
      var t = targetOf(cur);
      if (!t || seen[t]) break;
      seen[t] = 1; d++;
      out.push({ id: t, d: d });
      cur = t;
    }
    return out;
  }

  function riskSummary() {
    var me = meId();
    var res = { now: [], one: [], two: [], deep: [] };
    if (!me) return res;
    state.players.forEach(function (p) {
      if (p.id === me) return;
      var chain = chainFrom(p.id);
      for (var i = 0; i < chain.length; i++) {
        if (chain[i].id === me) {
          var bucket = chain[i].d === 1 ? 'now' : chain[i].d === 2 ? 'one' : chain[i].d === 3 ? 'two' : 'deep';
          res[bucket].push({ p: p, hops: chain[i].d });
          break;
        }
      }
    });
    return res;
  }

  function renderWeb() {
    var svg = $('#web');
    if (!svg) return;
    var W = 660, C = W / 2, R = 196;
    var focusId = ($('#web-focus') && $('#web-focus').value) || '';
    var me = meId();
    var list = state.players.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var n = list.length;
    var pos = {};
    list.forEach(function (p, i) {
      var a = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
      pos[p.id] = { x: C + R * Math.cos(a), y: C + R * Math.sin(a), a: a };
    });
    var connected = {};
    state.hunts.forEach(function (h) { connected[h.hunter] = 1; connected[h.target] = 1; });

    var lit = {};
    if (focusId) {
      lit[focusId] = 1;
      var cur = focusId, guard = 0;
      while (guard++ < 12) {
        var t = targetOf(cur);
        if (!t || lit[t]) break;
        lit[t] = 1; cur = t;
      }
    }
    var isLit = function (id) { return !focusId || lit[id]; };

    var out = [];
    out.push('<defs>' +
      '<marker id="arw-sure" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#34d399"/></marker>' +
      '<marker id="arw-likely" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#f59e0b"/></marker>' +
      '</defs>');

    state.hunts.forEach(function (h) {
      var a = pos[h.hunter], b = pos[h.target];
      if (!a || !b) return;
      var sure = h.trust === 'sure';
      var col = sure ? '#34d399' : '#f59e0b';
      var op = isLit(h.hunter) && isLit(h.target) ? 0.95 : 0.14;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      var bend = 0.18;
      var qx = mx + (C - mx) * bend, qy = my + (C - my) * bend;
      out.push('<path class="web-edge" d="M' + a.x.toFixed(1) + ',' + a.y.toFixed(1) +
        ' Q' + qx.toFixed(1) + ',' + qy.toFixed(1) + ' ' + b.x.toFixed(1) + ',' + b.y.toFixed(1) + '"' +
        ' fill="none" stroke="' + col + '" stroke-width="' + (sure ? 2.2 : 1.7) + '"' +
        ' stroke-opacity="' + op + '"' + (h.trust === 'guess' ? ' stroke-dasharray="5 4"' : '') +
        ' marker-end="url(#arw-' + (sure ? 'sure' : 'likely') + ')"/>');
    });

    list.forEach(function (p) {
      var q = pos[p.id];
      var isMe = p.id === me;
      var out2 = p.status === 'out';
      var fill = isMe ? '#3a2f10' : out2 ? '#3a1a1f' : '#1c2734';
      var stroke = isMe ? '#fbbf24' : out2 ? '#ff4d5a' : '#7f93aa';
      var op = isLit(p.id) ? 1 : 0.2;
      var r = isMe ? 15 : 12;
      out.push('<g class="web-node' + (isMe ? ' is-me' : '') + '" opacity="' + op + '">' +
        '<title>' + esc(p.name) + (out2 ? ' — eliminated' : ' — in play') + (isMe ? ' (you)' : '') +
        (huntFor(p.id) ? ' · hunting ' + esc(pname(targetOf(p.id))) : '') + '</title>' +
        '<circle cx="' + q.x.toFixed(1) + '" cy="' + q.y.toFixed(1) + '" r="' + r + '" fill="' + fill +
        '" stroke="' + stroke + '" stroke-width="' + (isMe ? 2.6 : 1.4) + '"/>' +
        '<text x="' + q.x.toFixed(1) + '" y="' + (q.y + 3.2).toFixed(1) + '" text-anchor="middle" ' +
        'font-size="9" font-weight="700" fill="' + (out2 ? '#ffb3b9' : isMe ? '#fde68a' : '#c7d3e0') + '">' +
        esc(initials(p.name)) + '</text></g>');

      if (connected[p.id] || isMe || (focusId && lit[p.id])) {
        var right = Math.cos(q.a) >= 0;
        var lx = C + (R + 20) * Math.cos(q.a), ly = C + (R + 20) * Math.sin(q.a);
        var rot = q.a * 180 / Math.PI + (right ? 0 : 180);
        var nm = p.name.length > 17 ? p.name.slice(0, 16) + '…' : p.name;
        out.push('<text class="web-label" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '"' +
          ' transform="rotate(' + rot.toFixed(1) + ' ' + lx.toFixed(1) + ' ' + ly.toFixed(1) + ')"' +
          ' text-anchor="' + (right ? 'start' : 'end') + '" dominant-baseline="middle"' +
          ' opacity="' + op + '" fill="' + (isMe ? '#fbbf24' : out2 ? '#ff9aa2' : '#9fb0c4') + '">' +
          esc(nm) + '</text>');
      }
    });
    var hunts = state.hunts.length;
    var risk = meId() ? riskSummary() : null;
    var cap1 = hunts ? hunts + (hunts === 1 ? ' assignment' : ' assignments') : 'no assignments yet';
    var cap2 = risk && risk.now.length ? risk.now.length + ' pointed at you' : (meId() ? 'nobody pointed at you' : 'pick who you are');
    out.push('<text x="' + C + '" y="' + (C - 6) + '" text-anchor="middle" fill="#5b6b7f" font-size="13" font-weight="600">' + esc(cap1) + '</text>');
    out.push('<text x="' + C + '" y="' + (C + 14) + '" text-anchor="middle" fill="' + (risk && risk.now.length ? '#ff8d96' : '#4b5a6b') + '" font-size="12">' + esc(cap2) + '</text>');
    svg.innerHTML = out.join('');
    if (n === 0) svg.innerHTML = '<text x="330" y="330" text-anchor="middle" fill="#64748b" font-size="13">Add players to see the web</text>';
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

    var rows = state.hunts.slice().sort(function (a, b) { return pname(a.hunter).localeCompare(pname(b.hunter)); });
    $('#hunt-list').innerHTML = rows.length ? rows.map(function (h) {
      var src = (!h.source || h.source === 'me') ? 'From the game' : 'Told by ' + esc(pname(h.source));
      return '<li class="item" data-hunt="' + h.id + '" tabindex="0">' +
        '<div class="item-body">' +
        '<div class="item-title"><span>' + esc(pname(h.hunter)) + ' → ' + esc(pname(h.target)) + '</span>' +
        '<span class="pill ' + esc(h.trust || 'likely') + '">' + esc(h.trust || 'likely') + '</span></div>' +
        '<div class="item-sub">' + src + (h.intel ? ' · ' + esc(h.intel) : '') + '</div>' +
        '</div>' +
        '<div class="item-actions"><button class="item-delete" data-del-hunt="' + h.id + '" title="Delete" aria-label="Delete assignment">✕</button></div>' +
        '</li>';
    }).join('') : '<li class="item list-empty"><div class="item-body"><div class="item-sub">No assignments yet. Pick a hunter and their target above.</div></div></li>';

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
      var r = riskSummary();
      var names = function (arr) { return arr.map(function (x) { return esc(x.p.name); }).join(', '); };
      var html = '';
      if (r.now.length) html += '<div class="think-line is-danger"><b>Pointed at you now:</b> ' + names(r.now) + '</div>';
      if (r.one.length) html += '<div class="think-line"><b>Pointed at you after one elimination:</b> ' + names(r.one) + '</div>';
      if (r.two.length) html += '<div class="think-line"><b>After two eliminations:</b> ' + names(r.two) + '</div>';
      if (r.deep.length) html += '<div class="think-line"><b>Further down the chain:</b> ' + names(r.deep) + '</div>';
      if (!html) html = '<div class="think-line">Nobody is pointed at you, and no chain reaches you within two eliminations.</div>';
      box.innerHTML = html;
    }

    var k = $('#pred-killer').value, v = $('#pred-victim').value;
    $('#pred-killer').innerHTML = opts;
    $('#pred-victim').innerHTML = opts;
    if (k) $('#pred-killer').value = k;
    if (v) $('#pred-victim').value = v;
  }

  function runPrediction() {
    var killer = $('#pred-killer').value, victim = $('#pred-victim').value;
    var out = $('#pred-out');
    var step = function (cls, text) {
      return '<li class="item list-log-item ' + cls + '"><div class="item-body"><div class="item-sub think-step">' + esc(text) + '</div></div></li>';
    };
    if (!killer || !victim) { out.innerHTML = step('', 'Pick who is eliminating whom.'); return; }
    if (killer === victim) { out.innerHTML = step('', 'A player cannot eliminate themselves.'); return; }
    var me = meId();
    var html = step('is-start', pname(killer) + ' eliminates ' + pname(victim) + '.');
    var victimTarget = targetOf(victim);
    if (!victimTarget) {
      html += step('', pname(victim) + ' has no target recorded, so ' + pname(killer) + ' inherits nothing and keeps their own target.');
      out.innerHTML = html; return;
    }
    var cur = killer, next = victimTarget, seen = {}, n = 0, hits = false;
    while (next && n < 8) {
      n++;
      seen[next] = 1;
      if (next === killer) {
        if (killer === me) hits = true;
        html += step(killer === me ? 'is-danger' : '', 'The chain loops back to ' + pname(killer) + (killer === me ? ', who is you.' : ', who started it, so it goes round from there.'));
        break;
      }
      var isMe = next === me;
      if (isMe) hits = true;
      html += step(isMe ? 'is-danger' : '', pname(killer) + ' inherits ' + pname(next) + ' as their target.' + (isMe ? ' That is you.' : ''));
      if (isMe) break;
      var nn = targetOf(next);
      if (!nn) { html += step('', pname(next) + ' has no target recorded, so the chain stops there.'); break; }
      if (seen[nn]) { html += step('', 'It loops back to ' + pname(nn) + ', so it would go round from there.'); break; }
      next = nn;
    }
    if (!hits) html += step('', 'Followed all the way through, the chain never points at you.');
    out.innerHTML = html;
  }

  function wireThinking() {
    if (!$('#thinking-me')) return;
    $('#thinking-me').addEventListener('change', function (e) {
      state.thinking = state.thinking || {};
      state.thinking.meId = e.target.value;
      save(); renderThinking();
    });
    $('#hunt-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var hunter = $('#hunt-hunter').value, target = $('#hunt-target').value;
      if (!hunter || !target) { toast('Pick a hunter and a target'); return; }
      if (hunter === target) { toast('A player cannot hunt themselves'); return; }
      var existing = huntFor(hunter);
      var payload = {
        target: target, source: $('#hunt-source').value || 'me',
        trust: $('#hunt-trust').value || 'likely', intel: $('#hunt-intel').value.trim()
      };
      if (existing) {
        Object.assign(existing, payload);
        toast('Assignment updated');
      } else {
        state.hunts.push(Object.assign({ id: uid(), hunter: hunter }, payload));
        toast('Assignment added');
      }
      $('#hunt-intel').value = '';
      save(); renderThinking();
    });
    $('#hunt-list').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-hunt]');
      if (del) {
        state.hunts = state.hunts.filter(function (h) { return h.id !== del.getAttribute('data-del-hunt'); });
        save(); renderThinking(); return;
      }
      var row = e.target.closest('[data-hunt]');
      if (row) {
        var h = huntFor(row.getAttribute('data-hunt')) ||
          state.hunts.filter(function (x) { return x.id === row.getAttribute('data-hunt'); })[0];
        if (h) {
          $('#hunt-hunter').value = h.hunter;
          $('#hunt-target').value = h.target;
          $('#hunt-source').value = h.source || 'me';
          $('#hunt-trust').value = h.trust || 'likely';
          $('#hunt-intel').value = h.intel || '';
          $('#hunt-intel').focus();
        }
      }
    });
    $('#pred-run').addEventListener('click', runPrediction);
    $('#web-focus').addEventListener('change', renderWeb);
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
      if (meId()) {
        var r = riskSummary();
        var nm = function (arr) { return arr.map(function (x) { return x.p.name; }).join(', '); };
        L2.push('POINTED AT ME: ' + (r.now.length ? nm(r.now) : 'nobody'));
        if (r.one.length) L2.push('AFTER ONE ELIMINATION: ' + nm(r.one));
        if (r.two.length) L2.push('AFTER TWO ELIMINATIONS: ' + nm(r.two));
      }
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
      state = Object.assign(blankState(), parsed);
      if (!Array.isArray(state.hunts)) state.hunts = [];
      state.thinking = Object.assign({ meId: '' }, state.thinking || {});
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
    state = {
      game: {
        name: 'Senior Assassin', roundEnd: local,
        startDate: '', endDate: '',
        rules: 'No hits on school grounds. Safe zone at home before 7am.',
        scoring: '10 gems per confirmed kill.'
      },
      players: [
        { id: uid(), name: 'Alex', status: 'alive', threat: 'high', location: 'Same free period as me', times: '7:20–7:45 before school', notes: 'Walks the same route as me. Fast.', lat: 30.1042, lng: 31.3285 },
        { id: uid(), name: 'Sam', status: 'alive', threat: 'medium', location: 'Bus stop by the bakery', times: '2:30 after school', notes: 'Travels in a group of three.', lat: 30.0931, lng: 31.3412 },
        { id: uid(), name: 'Jordan', status: 'alive', threat: 'low', location: 'Sports club side entrance', times: 'Weekends only', notes: 'Rarely out alone.', lat: 30.1155, lng: 31.3152 },
        { id: uid(), name: 'Riley', status: 'out', threat: 'low', location: 'School car park', times: '', notes: 'Eliminated by me on day 2.', lat: 30.0876, lng: 31.3299 }
      ],
      zones: [
        { id: uid(), name: 'Home', notes: 'Safe until 7am and after 5pm.', lat: 30.0995, lng: 31.3205 },
        { id: uid(), name: 'Library', notes: 'Staff on the door, no hits inside.', lat: 30.1068, lng: 31.3350 }
      ],
      kills: [
        { id: uid(), by: 'You', target: 'Riley', date: new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10), place: 'School car park', method: 'Water blaster at the gate', confirmed: true },
        { id: uid(), by: 'Alex', target: 'Casey', date: new Date(Date.now() - 86400000).toISOString().slice(0, 10), place: 'Main street', method: 'Ambush', confirmed: false }
      ],
      threats: [
        { id: uid(), name: 'Alex', severity: 'high', seen: 'Outside the gym, Tuesday', notes: 'Knows my route home.' },
        { id: uid(), name: 'Two-person team', severity: 'medium', seen: 'Car park', notes: 'One distracts, one tags.' }
      ],
      gems: { balance: 25 },
      perks: [
        { id: uid(), name: 'Shield', cost: 10, status: 'active' },
        { id: uid(), name: 'Decoy', cost: 5, status: 'available' }
      ],
      view: { lat: 30.1015, lng: 31.3300, zoom: 13, layer: 'dark' }
    };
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

    $('#btn-demo').addEventListener('click', function () {      if (state.players.length && !window.confirm('Replace the current board with example data?')) return;
      loadDemo();
    });
    $('#btn-reset').addEventListener('click', function () {
      if (!window.confirm('Clear everything on this board? Export first if you want a backup.')) return;
      state = blankState();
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
