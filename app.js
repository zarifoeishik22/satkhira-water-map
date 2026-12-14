(function () {
  "use strict";
  var CFG = window.WGM_CONFIG, FEATS = window.WGM_DATA.features;
  var TECH = ["RO", "RWH", "PSF", "OTH"], STAT = ["O", "N", "A", "C"];
  var TECH_NAME = { RO: "RO plant", RWH: "Rainwater harvesting", PSF: "Pond sand filter", OTH: "Other" };
  var STAT_NAME = { O: "Working", N: "Not working", A: "Abandoned", C: "Under construction" };
  var COL = { O: "#1f9d55", N: "#e8890c", A: "#d1342a", C: "#7d8a8f", X: "#44555b" };
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var NA = "N/A";

  var num = function (n) { return Number(n).toLocaleString("en"); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var val = function (v) { return v === null || v === undefined || v === "" ? NA : esc(v); };

  /* ---------- data ---------- */
  var lat0 = 0, lon0 = 0;
  FEATS.forEach(function (f) { lon0 += f.geometry.coordinates[0]; lat0 += f.geometry.coordinates[1]; });
  lon0 /= FEATS.length; lat0 /= FEATS.length;
  var kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  var ASSETS = FEATS.map(function (f) {
    var p = f.properties, c = f.geometry.coordinates;
    return { id: p.id, t: p.t, ty: p.ty, s: p.s, u: p.u, y: p.y, m: p.m, src: p.src, out: p.out, pop: p.pop, sup: p.sup, imp: p.imp, om: p.om, w: p.w,
             lon: c[0], lat: c[1], x: (c[0] - lon0) * kx, yy: (c[1] - lat0) * ky };
  });
  /* "kind" = what counts as the same type when looking for nearby facilities. "Other" is split by its Type line,
     so a reservoir is never compared with a piped supply. */
  var kindOf = function (a) { return a.t === "OTH" ? "OTH|" + (a.ty || "Other") : a.t; };
  var kindName = function (k) { return k.indexOf("OTH|") === 0 ? k.slice(4) : TECH_NAME[k]; };
  var techLabel = function (a) { return a.t === "OTH" ? "Other (" + (a.ty || "Other") + ")" : TECH_NAME[a.t]; };
  var KINDS = (function () {
    var seen = {}, out = [];
    ASSETS.forEach(function (a) { var k = kindOf(a); if (!seen[k]) { seen[k] = 1; out.push(k); } });
    return out.sort(function (p, q) { var i = TECH.indexOf(p.split("|")[0]), j = TECH.indexOf(q.split("|")[0]); return i - j || (p < q ? -1 : 1); });
  })();
  var xy = function (lat, lon) { return { x: (lon - lon0) * kx, yy: (lat - lat0) * ky }; };
  function dist(a, b) { var dx = a.x - b.x, dy = a.yy - b.yy; return Math.sqrt(dx * dx + dy * dy); }

  /* ---------- symbols: shape = technology, colour = status ---------- */
  function iconSVG(t, s, size) {
    var shape, attr = ' fill="' + COL[s] + '" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>';
    if (t === "RO") shape = '<circle cx="14" cy="14" r="11.5"' + attr;
    else if (t === "RWH") shape = '<rect x="3" y="3" width="22" height="22" rx="3"' + attr;
    else if (t === "PSF") shape = '<path d="M14 2.5 L26.5 24.5 H1.5 Z"' + attr;
    else shape = '<path d="M14 1.5 L26.5 14 L14 26.5 L1.5 14 Z"' + attr;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 28 28" aria-hidden="true">' + shape + "</svg>";
  }

  /* ---------- map ---------- */
  var map = L.map("map", { zoomSnap: 0.25, minZoom: 9, maxZoom: 19 });
  var base = {};
  Object.keys(CFG.basemaps).forEach(function (k) {
    var b = CFG.basemaps[k];
    base[k] = L.tileLayer(b.url, { maxZoom: b.maxZoom, maxNativeZoom: b.maxZoom, attribution: b.attribution });
  });
  var curBase = CFG.defaultBasemap; base[curBase].addTo(map);
  var bounds = L.latLngBounds(ASSETS.map(function (a) { return [a.lat, a.lon]; }));
  function fit() { map.fitBounds(bounds, { padding: [34, 34] }); }
  fit();

  var FitCtl = L.Control.extend({
    options: { position: "topleft" },
    onAdd: function () {
      var d = L.DomUtil.create("div", "leaflet-bar leaflet-control"), a = L.DomUtil.create("a", "wgm-fit", d);
      a.href = "#"; a.textContent = "Fit"; a.title = "Fit map to all facilities";
      a.setAttribute("role", "button"); a.setAttribute("aria-label", "Fit map to all facilities");
      L.DomEvent.on(a, "click", function (e) { L.DomEvent.stop(e); fit(); });
      L.DomEvent.disableClickPropagation(d);
      return d;
    }
  });
  new FitCtl().addTo(map);

  /* merged range layer: one canvas, circles unioned so overlaps do not stack */
  var Cov = L.Layer.extend({
    initialize: function (o) { this.o = o; this.pts = []; this.radii = []; },
    onAdd: function (m) {
      this._map = m;
      if (!m.getPane("cov")) { var p = m.createPane("cov"); p.style.zIndex = 450; p.style.pointerEvents = "none"; }
      this._c = L.DomUtil.create("canvas", "wgm-cov leaflet-zoom-hide");
      m.getPane("cov").appendChild(this._c);
      this._t = document.createElement("canvas");
      m.on("move zoom resize viewreset", this._sched, this);
      this._draw();
    },
    onRemove: function (m) { m.off("move zoom resize viewreset", this._sched, this); L.DomUtil.remove(this._c); },
    set: function (pts, radii) { this.pts = pts; this.radii = radii; if (this._map) this._draw(); },
    _sched: function () { var s = this; if (s._raf) return; s._raf = requestAnimationFrame(function () { s._raf = 0; s._draw(); }); },
    _draw: function () {
      var m = this._map, sz = m.getSize(), dpr = window.devicePixelRatio || 1, c = this._c, t = this._t, o = this.o;
      c.width = sz.x * dpr; c.height = sz.y * dpr; c.style.width = sz.x + "px"; c.style.height = sz.y + "px";
      L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
      var ctx = c.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, sz.x, sz.y);
      if (!this.pts.length) return;
      var mpp = 40075016.686 * Math.cos(lat0 * Math.PI / 180) / (256 * Math.pow(2, m.getZoom()));
      var P = this.pts.map(function (p) { return m.latLngToContainerPoint([p.lat, p.lon]); });
      t.width = sz.x * dpr; t.height = sz.y * dpr;
      var tc = t.getContext("2d"); tc.setTransform(dpr, 0, 0, dpr, 0, 0);
      function circles(r, col) { tc.fillStyle = col; tc.beginPath(); P.forEach(function (q) { tc.moveTo(q.x + r, q.y); tc.arc(q.x, q.y, r, 0, 6.2832); }); tc.fill(); }
      this.radii.forEach(function (R) {
        var r = R / mpp;
        tc.globalCompositeOperation = "source-over"; tc.clearRect(0, 0, sz.x, sz.y); circles(r, o.fill);
        ctx.globalAlpha = o.fa; ctx.drawImage(t, 0, 0, sz.x, sz.y);
        tc.clearRect(0, 0, sz.x, sz.y); circles(r + 1.25, o.edge);
        tc.globalCompositeOperation = "destination-out"; circles(Math.max(0, r - 1.25), "#000");
        ctx.globalAlpha = o.ea; ctx.drawImage(t, 0, 0, sz.x, sz.y);
      });
      ctx.globalAlpha = 1;
    }
  });
  function sizeClass() { map.getContainer().classList.toggle("wgm-small", map.getZoom() < 13); }
  map.on("zoomend", sizeClass); sizeClass();
  var surv = new Cov({ fill: "#8a969a", edge: "#5b6b70", fa: 0.1, ea: 0.7 });
  var cov = new Cov({ fill: "#2f6fb0", edge: "#1f4f86", fa: 0.3, ea: 0.9 }).addTo(map);
  var focus = L.layerGroup().addTo(map);

  /* ---------- state ---------- */
  var tech = new Set(TECH), stat = new Set(STAT);
  var markers = L.layerGroup().addTo(map), byId = {};
  var R = CFG.nearbyRadius || 800;      /* nearby circle and list (popup slider) */
  var RANGE = CFG.rangeRadius || 800;   /* range shading (panel slider); independent of R */
  var selA = null, pin = null, pinMarker = null, checking = false, checkTech = "RO";

  function nearList(o, t, excludeId) {
    return ASSETS.filter(function (a) { return kindOf(a) === t && a.id !== excludeId; })
      .map(function (a) { return { a: a, d: dist(o, a) }; })
      .sort(function (p, q) { return p.d - q.d; });
  }
  function origin() {
    if (selA) return { o: selA, t: kindOf(selA), ex: selA.id, ll: [selA.lat, selA.lon] };
    if (pin) return { o: xy(pin.lat, pin.lng), t: checkTech, ex: null, ll: [pin.lat, pin.lng] };
    return null;
  }
  function summaryHTML(f0) {
    var f = f0 || origin(); if (!f) return "";
    var all = nearList(f.o, f.t, f.ex), inR = all.filter(function (p) { return p.d <= R; });
    var w = inR.filter(function (p) { return p.a.s === "O"; }).length,
        n = inR.filter(function (p) { return p.a.s === "N"; }).length,
        b = inR.filter(function (p) { return p.a.s === "A"; }).length,
        c = inR.filter(function (p) { return p.a.s === "C"; }).length, parts = [];
    if (w) parts.push(num(w) + " working"); if (n) parts.push(num(n) + " not working"); if (b) parts.push(num(b) + " abandoned"); if (c) parts.push(num(c) + " under construction");
    var html = "<div>Same type (" + kindName(f.t) + ") within " + num(R) + " m</div><div class='lead'><b>" + (inR.length ? num(inR.length) + "</b> · " + parts.join(" · ") : "None found</b>") + "</div>";
    if (all.length) html += "<div style='color:var(--muted);font-size:12px'>Nearest of same type: " + num(Math.round(all[0].d)) + " m</div>";
    if (pin && !selA && !f0) {
      var near = Math.min.apply(null, ASSETS.map(function (a) { return dist(f.o, a); }));
      if (near > CFG.surveyRadius) html += '<div class="warn">No surveyed facility within ' + num(CFG.surveyRadius) + " m. This area may not be covered by the survey, so finding none here does not mean none exist.</div>";
    }
    return html;
  }
  function listHTML(f0) {
    var f = f0 || origin(); if (!f) return "";
    var inR = nearList(f.o, f.t, f.ex).filter(function (p) { return p.d <= R; }), max = 5;
    if (!inR.length) return "";
    return "<ul>" + inR.slice(0, max).map(function (p) {
      return "<li>" + iconSVG(p.a.t, p.a.s, 18) + "<span>" + STAT_NAME[p.a.s] + ", " + esc(p.a.u) + '</span><span class="d">' + num(Math.round(p.d)) + " m</span></li>";
    }).join("") + (inR.length > max ? '<li class="more">+ ' + num(inR.length - max) + " more</li>" : "") + "</ul>";
  }
  /* the popup grows or shrinks as the radius changes; re-measure it without rebuilding it (a rebuild would drop the slider mid-drag) */
  function relayout() {
    var pp = selA && byId[selA.id] ? byId[selA.id].getPopup() : (pinMarker ? pinMarker.getPopup() : null);
    if (pp && pp.isOpen() && pp._updateLayout) { pp._updateLayout(); pp._updatePosition(); }
  }
  function refreshReadouts() {
    var sh = summaryHTML(), lh = listHTML();
    document.querySelectorAll(".popSum").forEach(function (e) { e.innerHTML = sh; });
    document.querySelectorAll(".popList").forEach(function (e) { e.innerHTML = lh; });
    document.querySelectorAll(".popRv").forEach(function (e) { e.textContent = num(R) + " m"; });
    document.querySelectorAll("#popR").forEach(function (e) { if (+e.value !== R) e.value = R; });
    relayout();
  }
  function applyFocus() {
    focus.clearLayers();
    var f = origin(), ids = {};
    if (f) {
      if (R > 0) L.circle(f.ll, { radius: R, color: "#16262c", weight: 1.6, fillColor: "#16262c", fillOpacity: 0.04, interactive: false }).addTo(focus);
      nearList(f.o, f.t, f.ex).forEach(function (p) {
        if (p.d > R) return; ids[p.a.id] = 1;
        L.polyline([f.ll, [p.a.lat, p.a.lon]], { color: "#16262c", weight: 1.2, dashArray: "4 4", opacity: 0.6, interactive: false }).addTo(focus);
      });
      if (selA) ids[selA.id] = 1;
    }
    Object.keys(byId).forEach(function (id) {
      var el = byId[id].getElement(); if (!el) return;
      el.classList.toggle("wgm-near", !!(f && ids[id]));
      el.classList.toggle("wgm-dim", !!(f && !ids[id]));
    });
    refreshReadouts();
  }

  /* ---------- popup ---------- */
  function built(a) { return a.y ? (a.m ? MON[a.m - 1] + " " + a.y : String(a.y)) : NA; }
  function row(k, v) { return "<dt>" + k + "</dt><dd>" + v + "</dd>"; }
  function popupHTML(a) {
    var water = a.w === 1 ? "Flowing" : a.w === 0 ? "Not flowing" : NA;
    var F = { o: a, t: kindOf(a), ex: a.id };
    return '<div class="pop"><h3>' + TECH_NAME[a.t] + '</h3><span class="badge" style="background:' + COL[a.s] + '">' + STAT_NAME[a.s] + "</span><dl>" +
      (a.t === "OTH" ? row("Type", val(a.ty)) : "") +
      row("Union", val(a.u)) + row("Built", built(a)) + row("Water source", val(a.src)) +
      row("Output", a.out ? num(a.out) + " L/day" : NA) + row("Users", a.pop ? num(a.pop) : NA) +
      row("Supported by", val(a.sup)) + row("Implemented by", val(a.imp)) + row("O&amp;M", val(a.om)) +
      row("Water at visit", water) + "</dl>" +
      '<div class="sep"><div class="sum popSum">' + summaryHTML(F) + "</div>" + radHTML() + '<div class="popList">' + listHTML(F) + "</div></div>" +
      '<div class="id">ID: ' + esc(a.id) + "</div></div>";
  }
  function radHTML() {
    return '<div class="rad"><span>Nearby radius</span><b class="popRv">' + num(R) + ' m</b></div><input type="range" id="popR" min="0" max="1500" step="50" value="' + R + '" aria-label="Nearby radius in metres">';
  }
  /* listeners sit on the popup container, which survives content updates, and use event delegation */
  function wirePopup(e) {
    var el = e.popup.getElement(); if (!el) return;
    el.addEventListener("input", function (ev) { if (ev.target.id === "popR") setR(+ev.target.value); });
    el.addEventListener("change", function (ev) { if (ev.target.id === "popT") { checkTech = ev.target.value; applyFocus(); } });
    refreshReadouts();
  }
  function setR(v) { R = v; applyFocus(); }
  function setRange(v) { RANGE = v; updateCoverage(); }
  var POPOPT = function (w) { return { maxWidth: w, maxHeight: Math.round(window.innerHeight * 0.72), autoPanPadding: [20, 70] }; };

  function buildMarkers() {
    markers.clearLayers(); byId = {};
    ASSETS.forEach(function (a) {
      if (!tech.has(a.t) || !stat.has(a.s)) return;
      var m = L.marker([a.lat, a.lon], {
        icon: L.divIcon({ className: "wgm-pin", html: iconSVG(a.t, a.s, 28), iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] }),
        title: techLabel(a) + ", " + STAT_NAME[a.s], riseOnHover: true
      });
      m.bindPopup(function () { return popupHTML(a); }, POPOPT(310));
      m.on("click", function () { setChecking(false); });
      m.on("popupopen", function (e) { selA = a; if (pinMarker || pin) clearPin(); wirePopup(e); applyFocus(); });
      m.on("popupclose", function () { if (selA === a) { selA = null; applyFocus(); } });
      markers.addLayer(m); byId[a.id] = m;
    });
    var shown = ASSETS.filter(function (a) { return tech.has(a.t) && stat.has(a.s); });
    document.getElementById("summary").textContent = num(shown.length) + " shown · " + num(shown.filter(function (a) { return a.s === "O"; }).length) + " working";
    applyFocus();
  }

  /* ---------- check a location ---------- */
  var pinIcon = L.divIcon({ className: "wgm-pin", iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14],
    html: '<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="11" fill="#fff" stroke="#16262c" stroke-width="2"/><path d="M15 5v20M5 15h20" stroke="#16262c" stroke-width="2"/><circle cx="15" cy="15" r="3" fill="#16262c"/></svg>' });
  function pinHTML() {
    var opts = KINDS.map(function (k) { return '<option value="' + esc(k) + '"' + (k === checkTech ? " selected" : "") + ">" + esc(kindName(k)) + "</option>"; }).join("");
    return '<div class="pop"><select id="popT" aria-label="Technology to look for">' + opts + '</select><div class="sum popSum">' + summaryHTML() + "</div>" + radHTML() + '<div class="popList">' + listHTML() + "</div></div>";
  }
  function placePin(ll) {
    selA = null; map.closePopup(); pin = ll;
    if (!pinMarker) {
      pinMarker = L.marker(ll, { icon: pinIcon, draggable: true, zIndexOffset: 1000 }).addTo(map);
      pinMarker.bindPopup(function () { return pinHTML(); }, POPOPT(280));
      pinMarker.on("dragend", function () { pin = pinMarker.getLatLng(); applyFocus(); });
      pinMarker.on("popupopen", function (e) { wirePopup(e); });
    } else pinMarker.setLatLng(ll);
    updateSurvey(); applyFocus(); pinMarker.openPopup(); refreshReadouts();
  }
  function clearPin() { pin = null; if (pinMarker) { map.removeLayer(pinMarker); pinMarker = null; } updateSurvey(); applyFocus(); }
  function updateSurvey() {
    var on = checking || pin;
    if (on) { surv.set(ASSETS, [CFG.surveyRadius]); if (!map.hasLayer(surv)) surv.addTo(map); } else if (map.hasLayer(surv)) map.removeLayer(surv);
  }
  function setChecking(v) {
    checking = v;
    var b = document.getElementById("check"); b.setAttribute("aria-pressed", String(v)); b.textContent = v ? "Tap the map to place a circle" : "Siting Check";
    map.getContainer().classList.toggle("map-check", v);
    if (!v && pin && !pinMarker) clearPin();
    updateSurvey();
  }
  map.on("click", function (e) { if (checking) placePin(e.latlng); else if (pin) clearPin(); });
  document.getElementById("check").addEventListener("click", function () {
    if (checking) { setChecking(false); clearPin(); } else { selA = null; map.closePopup(); setChecking(true); }
  });

  /* ---------- range shading (its own radius, set by the panel slider) ---------- */
  function updateCoverage() {
    var layer = document.getElementById("layer").value, working = document.getElementById("working").checked;
    var cap = document.getElementById("cap");
    document.getElementById("rv").textContent = num(RANGE) + " m";
    if (layer === "off" || RANGE <= 0) { cov.set([], []); cap.innerHTML = ""; return; }
    var pts = ASSETS.filter(function (a) { return (layer === "all" || a.t === layer) && (!working || a.s === "O"); });
    cov.set(pts, [RANGE]);
    cap.innerHTML = '<span class="swatch"></span>Shaded: within ' + num(RANGE) + " m of a " + (working ? "working " : "") + (layer === "all" ? "water facility" : TECH_NAME[layer]) + ".";
  }

  /* ---------- area data: PWVA household survey, aggregated (no household points are published) ---------- */
  var AREAS = window.WGM_AREAS || null;
  var AREA_OPTS = [
    ["off", "Off"],
    ["pop", "Population"],
    ["w_sm", "Water on premises and available (%)"],
    ["w_low", "Water limited, unimproved or surface (%)"],
    ["crisis_y", "Water shortage last year (%)"],
    ["dis_ok", "Source usable during disasters (%)"],
    ["s_ro", "Main source: RO plant (%)"],
    ["s_rain", "Main source: rainwater (%)"],
    ["s_tw", "Main source: protected tube well (%)"],
    ["s_piped", "Main source: piped supply (%)"],
    ["s_pond", "Main source: pond or river (%)"],
    ["san_basic_plus", "Sanitation basic or better (%)"],
    ["san_open", "Open defecation (%)"],
    ["vhigh", "High vulnerability households (%)"]
  ];
  var RAMP = ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"];
  var SRC = [["s_ro", "RO plant"], ["s_rain", "Rainwater"], ["s_tw", "Protected tube well"], ["s_tw_unprot", "Unprotected tube well"], ["s_piped", "Piped supply"],
             ["s_psf", "Pond sand filter"], ["s_airp", "AIRP"], ["s_pond", "Pond or river"], ["s_other", "Other"]];
  var curArea = "off", breaks = [], hexLayer = null, unionLayer = null, unionLabels = L.layerGroup();
  function aval(p, k) {
    if (k === "w_low") return p.w_limited == null ? null : Math.round((p.w_limited + p.w_unimp + p.w_surface) * 10) / 10;
    return p[k] == null ? null : p[k];
  }
  var pct = function (v) { return v == null ? NA : (Math.round(v * 10) / 10) + "%"; };
  function quintiles(k) {
    var v = AREAS.hex.features.map(function (f) { return aval(f.properties, k); }).filter(function (x) { return x != null; }).sort(function (a, b) { return a - b; });
    var step = k === "pop" ? 50 : 1, out = [];
    [0.2, 0.4, 0.6, 0.8].forEach(function (q) {
      var b = Math.round(v[Math.floor(q * (v.length - 1))] / step) * step;
      if (!out.length || b > out[out.length - 1]) out.push(b);
    });
    return { b: out, min: v[0], max: v[v.length - 1] };
  }
  function cls(x) { var i = 0; while (i < breaks.length && x > breaks[i]) i++; return i; }
  function hexStyle(f) {
    var x = aval(f.properties, curArea);
    return { pane: "area", weight: 0.4, color: "#ffffff", opacity: 0.8, fillOpacity: x == null ? 0 : 0.62, fillColor: x == null ? "#000" : RAMP[cls(x) + (5 - breaks.length - 1)] };
  }
  function ladderHTML(p) {
    if (p.w_sm == null) return "";
    return "<div class='sub'>Drinking water (PWVA ladder)</div><dl>" + row("On premises, available", pct(p.w_sm)) + row("Basic", pct(p.w_basic)) +
      row("Limited", pct(p.w_limited)) + row("Unimproved", pct(p.w_unimp)) + row("Surface water", pct(p.w_surface)) + "</dl>";
  }
  function sourcesHTML(p) {
    var s = SRC.map(function (x) { return [x[1], p[x[0]]]; }).filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
    return "<div class='sub'>Main drinking-water source (top 3)</div><dl>" + s.map(function (x) { return row(x[0], pct(x[1])); }).join("") + "</dl>";
  }
  function restHTML(p) {
    return "<div class='sub'>Other figures</div><dl>" + row("Water shortage last year", pct(p.crisis_y)) + row("Source usable in disasters", pct(p.dis_ok)) +
      row("Stores water at home", pct(p.store_y)) + row("Sanitation basic or better", pct(p.san_basic_plus)) + row("Open defecation", pct(p.san_open)) +
      row("High vulnerability", pct(p.vhigh)) + "</dl>";
  }
  function hexHTML(p) {
    return '<div class="pop apop"><h3>Area about 500 m across</h3><dl>' + row("Households", num(p.hh)) + row("People", num(p.pop)) + "</dl>" +
      ladderHTML(p) + sourcesHTML(p) + restHTML(p) + '<div class="id">Source: PWVA household survey</div></div>';
  }
  function unionHTML(p) {
    var wr = Object.keys(p.wards).sort(function (a, b) { return a - b; }).map(function (k) {
      var w = p.wards[k];
      return "<tr><td>" + k + "</td><td>" + num(w.hh) + "</td><td>" + num(w.pop) + "</td><td>" + pct(w.w_sm) + "</td><td>" + pct(w.crisis_y) + "</td><td>" + pct(w.vhigh) + "</td></tr>";
    }).join("");
    return '<div class="pop apop"><h3>' + esc(p.name) + " union</h3><dl>" + row("Households", num(p.hh)) + row("People", num(p.pop)) +
      row("Persons with disability", num(p.dis)) + row("Water on premises, available", pct(p.w_sm)) + row("Water shortage last year", pct(p.crisis_y)) +
      row("High vulnerability", pct(p.vhigh)) + "</dl><div class='sub'>Wards</div>" +
      '<div class="wtab"><table><thead><tr><th>Ward</th><th>House&shy;holds</th><th>People</th><th>On prem.</th><th>Short&shy;age</th><th>High vuln.</th></tr></thead><tbody>' + wr + "</tbody></table></div>" +
      "<div class='tkey'>On prem.: water on premises and available. Shortage: water shortage last year. High vuln.: high vulnerability.</div>" +
      '<div class="id">Source: PWVA household survey</div></div>';
  }
  function areaClick(e, html, wide) {
    L.DomEvent.stopPropagation(e);
    if (checking) { placePin(e.latlng); return; }
    if (pin) clearPin();
    L.popup(POPOPT(Math.min(wide ? 380 : 320, window.innerWidth - 48))).setLatLng(e.latlng).setContent(html).openOn(map);
  }
  function legendHTML() {
    if (curArea === "off") return "";
    var q = quintiles(curArea), b = breaks, lo = [q.min].concat(b), hi = b.concat([q.max]), off = 5 - b.length - 1;
    var unit = curArea === "pop" ? "" : "%", fmt = function (x) { return curArea === "pop" ? num(Math.round(x)) : String(Math.round(x)); };
    return lo.map(function (v, i) { return '<div><span class="sw" style="background:' + RAMP[i + off] + '"></span>' + fmt(v) + "–" + fmt(hi[i]) + unit + "</div>"; }).join("") +
      (curArea === "pop" ? "<div class='lnote'>People per hexagon</div>" : "");
  }
  function updateArea() {
    if (!AREAS) return;
    curArea = document.getElementById("area").value;
    if (curArea === "off") { if (hexLayer && map.hasLayer(hexLayer)) map.removeLayer(hexLayer); }
    else {
      breaks = quintiles(curArea).b;
      if (!hexLayer) hexLayer = L.geoJSON(AREAS.hex, { style: hexStyle, onEachFeature: function (f, l) { l.on("click", function (e) { areaClick(e, hexHTML(f.properties)); }); } });
      hexLayer.setStyle(hexStyle); if (!map.hasLayer(hexLayer)) hexLayer.addTo(map);
    }
    var showU = document.getElementById("unions").checked;
    if (showU) { unionLayer.addTo(map); unionLabels.addTo(map); } else { map.removeLayer(unionLayer); map.removeLayer(unionLabels); }
    document.getElementById("alegend").innerHTML = legendHTML();
    document.getElementById("acap").innerHTML = (curArea !== "off" || showU ? "Household data: PWVA, GO4IMPact (WaterAid Bangladesh) with Union Parishads. Hexagons with fewer than 10 households are hidden. " : "") +
      (curArea === "w_sm" || curArea === "w_low" ? "Ladder follows the PWVA definition; water quality was not tested. " : "") +
      (showU ? "Union boundaries: LGED upazila map." : "");
  }
  if (AREAS) {
    if (!map.getPane("area")) { var ap = map.createPane("area"); ap.style.zIndex = 350; }
    if (!map.getPane("ubound")) { var up = map.createPane("ubound"); up.style.zIndex = 455; up.style.pointerEvents = "none"; }
    unionLayer = L.geoJSON(AREAS.unions, { pane: "ubound", interactive: false, style: { color: "#16262c", weight: 2, opacity: 0.85, fill: false, dashArray: "6 4" } });
    AREAS.unions.features.forEach(function (f) {
      var p = f.properties, m = L.marker([p.lab[1], p.lab[0]], { icon: L.divIcon({ className: "wgm-ulab", html: "<span>" + esc(p.name) + "</span>", iconSize: null }), keyboard: true, zIndexOffset: 900, title: p.name + " union: tap for wards" });
      m.on("click", function (e) { areaClick(e, unionHTML(p), true); });
      unionLabels.addLayer(m);
    });
    document.getElementById("area").innerHTML = AREA_OPTS.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + "</option>"; }).join("");
    ["area", "unions"].forEach(function (id) { document.getElementById(id).addEventListener("change", updateArea); });
    updateArea();
  } else document.getElementById("areasec").hidden = true;

  /* ---------- panel ---------- */
  function buildLists() {
    var tl = document.getElementById("techs"), sl = document.getElementById("stats");
    tl.innerHTML = ""; sl.innerHTML = "";
    TECH.forEach(function (k) {
      var n = ASSETS.filter(function (a) { return a.t === k; }).length; if (!n) return;
      var l = document.createElement("label");
      l.innerHTML = '<input type="checkbox" data-t="' + k + '"' + (tech.has(k) ? " checked" : "") + ">" + iconSVG(k, "X", 20) + "<span>" + TECH_NAME[k] + '</span><span class="n">' + num(n) + "</span>";
      tl.appendChild(l);
    });
    STAT.forEach(function (k) {
      var n = ASSETS.filter(function (a) { return a.s === k; }).length; if (!n) return;
      var l = document.createElement("div"); l.className = "lg";
      l.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="' + COL[k] + '" stroke="#fff" stroke-width="1.5"/></svg><span>' + STAT_NAME[k] + '</span><span class="n">' + num(n) + "</span>";
      sl.appendChild(l);
    });
  }
  document.getElementById("t_title").textContent = CFG.title;
  document.getElementById("t_area").textContent = CFG.area;
  document.getElementById("t_surveyed").textContent = CFG.surveyed;
  var corr = document.getElementById("corr");
  if (CFG.contact) { corr.hidden = false; corr.href = "mailto:" + CFG.contact; }

  var panel = document.getElementById("panel"), toggle = document.getElementById("toggle");
  function setToggleLabel() {
    var closed = panel.classList.contains("closed");
    toggle.textContent = closed ? "Filters" : "Hide";
    toggle.setAttribute("aria-expanded", String(!closed));
  }
  toggle.addEventListener("click", function () { panel.classList.toggle("closed"); setToggleLabel(); setTimeout(function () { map.invalidateSize(); }, 50); });
  if (window.matchMedia("(max-width:760px)").matches) { panel.classList.add("closed"); setToggleLabel(); setTimeout(function () { map.invalidateSize(); map.fitBounds(bounds, { padding: [24, 24] }); }, 50); }

  document.getElementById("techs").addEventListener("change", function (e) { var k = e.target.getAttribute("data-t"); if (!k) return; e.target.checked ? tech.add(k) : tech.delete(k); buildMarkers(); });
  ["layer", "working"].forEach(function (id) { document.getElementById(id).addEventListener("change", updateCoverage); });
  document.getElementById("range").addEventListener("input", function (e) { setRange(+e.target.value); });
  document.querySelectorAll('input[name="base"]').forEach(function (r) {
    r.addEventListener("change", function () { if (!r.checked) return; map.removeLayer(base[curBase]); curBase = r.value; base[curBase].addTo(map); });
  });
  document.getElementById("layer").value = "RO";
  document.getElementById("range").value = RANGE;
  buildLists(); buildMarkers(); updateCoverage();
})();
