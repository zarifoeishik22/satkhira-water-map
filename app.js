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
  var POPOPT = function (w) { return { maxWidth: w, maxHeight: Math.round(window.innerHeight * 0.72), autoPanPaddingTopLeft: [20, 70], autoPanPaddingBottomRight: [window.innerWidth > 760 ? 262 : 20, 20] }; };

  /* on phones the floating key would sit on top of an open popup, so hide it while a popup is open */
  map.on("popupopen", function () { document.body.classList.add("popup-open"); });
  map.on("popupclose", function () { document.body.classList.remove("popup-open"); });

  function buildMarkers() {
    markers.clearLayers(); byId = {};
    ASSETS.forEach(function (a) {
      if (!tech.has(a.t) || !stat.has(a.s)) return;
      var m = L.marker([a.lat, a.lon], {
        icon: L.divIcon({ className: "wgm-pin", html: iconSVG(a.t, a.s, 20), iconSize: [20, 20], iconAnchor: [10, 10], popupAnchor: [0, -10] }),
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
  /* Colour rule: red/orange = more of a problem (darker = more). Blue = neutral composition or population. */
  var RED = ["#fed976", "#fd8d3c", "#f03b20", "#bd0026", "#67001f"], BLUE = ["#deebf7", "#9ecae1", "#6baed6", "#3182bd", "#08519c"];
  var CUT_PCT = [0, 10, 25, 50, 75], CUT_VM = [1, 5, 15, 40, 100], CUT_VH = [1, 2, 5, 10, 25], CUT_POP = [1, 100, 300, 700, 1500];
  /* PWVA vulnerability: score = impact score (0-4) minus capacity score (0-4), Guideline Tables 3-4; colours and narratives from Annex 2 */
  var VCOL = { "-4": "#00a135", "-3": "#46b748", "-2": "#82c341", "-1": "#c0d22f", "0": "#ffbd00", "1": "#f9a718", "2": "#f36f1f", "3": "#ee3a23", "4": "#e20512" };
  var LVL = ["Very Low", "Low", "Moderate", "High", "Very High"];
  var vclass = function (s) { return s <= -3 ? 0 : s <= -1 ? 1 : s === 0 ? 2 : s <= 2 ? 3 : 4; };
  var sgn = function (s) { return s > 0 ? "+" + s : s < 0 ? "\u2212" + (-s) : "0"; };
  var NARR = {"04": "On average, no significant impacts; income, assets, water, sanitation, health, and education services remain intact. Household capacity is very strong, ensuring reliable and sustained service provision.", "03": "On average, no major impacts observed. Income and assets remain stable. Capacity is high, though minor limitations exist.", "02": "On average, no significant impacts observed. Income and water services remain stable. Capacity is moderate and requires long-term strengthening.", "01": "On average, no major impacts observed, but gaps exist in basic water and sanitation services. Capacity is low, posing future risks.", "00": "On average, no immediate impacts, but severe deficiencies in health, water, sanitation, and education exist. Capacity is extremely low and fragile.", "14": "Minor impacts observed, but income and assets remain stable. Capacity is very strong, ensuring reliable water and sanitation services.", "13": "Minor impacts with slight losses in income and assets. Capacity remains high, though with some limitations.", "12": "Minor impacts with partial disruption in water and sanitation services. Capacity is moderate and needs strengthening.", "11": "Minor impacts, but gaps exist in basic water, sanitation, and electricity services. Capacity is low and insufficient for future shocks.", "10": "Minor impacts, but serious deficiencies in health, education, and sanitation services. Capacity is extremely low and highly vulnerable.", "24": "Moderate impacts observed, but losses in income and assets are limited. Capacity is very strong, ensuring reliable water and health services.", "23": "Moderate impacts with partial disruption in water and sanitation services. Capacity is high and supports recovery over time.", "22": "Moderate impacts with noticeable gaps in basic water and sanitation services. Capacity is moderate and requires improvement.", "21": "Moderate impacts affecting income and basic services. Capacity is low, indicating a vulnerable situation.", "20": "Moderate impacts with severe deficiencies in health, education, and sanitation services. Capacity is extremely low, leading to prolonged vulnerability.", "34": "High impacts observed, but recovery is supported by strong assets and health systems. Capacity is very strong, ensuring long-term resilience.", "33": "High impacts with major disruption in water and sanitation systems. Capacity remains high and supports recovery.", "32": "High impacts causing significant losses to assets and basic services. Capacity is moderate and limited in response.", "31": "High impacts with clear gaps in health and sanitation services. Capacity is low and vulnerability is high.", "30": "High impacts with complete absence of basic services (water, sanitation, education). Capacity is extremely low, indicating severe crisis.", "44": "Extreme impacts faced, but recovery is supported by strong sanitation, education, and service systems. Capacity is very strong and resilient.", "43": "Extreme impacts with major losses to assets and basic services. Capacity is high, though recovery remains challenging.", "42": "Severe disruption to daily life and services. Capacity is moderate and limits recovery.", "41": "Extreme impacts with absence of basic water, sanitation, and health services. Capacity is low, limiting recovery potential.", "40": "Extreme impacts fully disrupt daily life. Basic services are absent. Capacity is extremely low, making recovery nearly impossible."};
  var VGROUPS = [[4, [4, 3], "+3 to +4"], [3, [2, 1], "+1 to +2"], [2, [0], "0"], [1, [-1, -2], "\u22121 to \u22122"], [0, [-3, -4], "\u22123 to \u22124"]];
  /* Drinking water status: ladder step names as in PWVA (Guideline C-2.1). Water quality was not tested. */
  var LAD = [
    { k: "w_sm", name: "On premises (PWVA)", col: "#1f6db3", mean: "improved source in the yard, household says available when needed; water quality not tested" },
    { k: "w_basic", name: "Basic", col: "#5ab4e5", mean: "improved source, collection round trip 30 minutes or less" },
    { k: "w_limited", name: "Limited", col: "#ffe45c", mean: "improved source, round trip more than 30 minutes" },
    { k: "w_unimp", name: "Unimproved", col: "#f6b03c", mean: "unprotected well or tube well" },
    { k: "w_surface", name: "Surface water", col: "#e2742c", mean: "river or pond water, untreated" }
  ];
  var LADI = {}; LAD.forEach(function (l, i) { LADI[l.k] = i; });
  var modal = function (p) { if (p.w_sm == null) return null; var b = 0; LAD.forEach(function (l, i) { if ((p[l.k] || 0) > (p[LAD[b].k] || 0)) b = i; }); return b; };
  var share = function (a, b) { return b ? 100 * a / b : null; };
  var inv = function (v) { return v == null ? null : Math.max(0, 100 - v); };
  var pct = function (v) { return v == null ? NA : v > 0 && v < 0.05 ? "<0.1%" : (Math.round(v * 10) / 10) + "%"; };
  function P(k, label, f, note) { return { k: k, label: label, kind: "pct", cut: CUT_PCT, ramp: RED, f: f, note: note }; }
  function S(k, label, key) { return { k: k, label: label, kind: "pct", cut: CUT_PCT, ramp: BLUE, f: function (p) { return p[key]; }, note: "Share of households using this as their main drinking-water source. Blue is a neutral scale." }; }
  var CCOL = ["#00a135", "#82c341", "#ffbd00", "#f36f1f", "#e20512"];
  var CNOTE = ["impact well below capacity", "impact below capacity", "impact equal to capacity", "impact above capacity", "impact well above capacity"];
  function mix(hex, t) { var n = parseInt(hex.slice(1), 16), f = function (c) { return Math.round(255 - (255 - c) * t); }; return "rgb(" + f(n >> 16) + "," + f(n >> 8 & 255) + "," + f(n & 255) + ")"; }
  function shade(hex, t) { var n = parseInt(hex.slice(1), 16); return "rgb(" + Math.round((n >> 16) * t) + "," + Math.round((n >> 8 & 255) * t) + "," + Math.round((n & 255) * t) + ")"; }
  function vshare(p, c) { if (!p.vk) return null; var t = p.vk.reduce(function (a, b) { return a + b; }, 0); return share(p.vk[c], t); }
  function C(c, label) {
    return { k: "c" + c, g: c === 4 ? "Vulnerability (PWVA)" : undefined, label: label, kind: "pct", cut: c >= 3 ? [0, 2, 5, 10, 25] : CUT_PCT, ramp: [mix(CCOL[c], 0.3), mix(CCOL[c], 0.55), mix(CCOL[c], 0.8), CCOL[c], shade(CCOL[c], 0.62)],
      f: function (p) { return vshare(p, c); },
      note: "Share of households whose PWVA score is " + label.replace(/^[^(]*\(|\)$/g, "") + " (" + LVL[c] + ": " + CNOTE[c] + ").",
      tot: function (t) { var n = t.vk[c], all = t.vk.reduce(function (a, b) { return a + b; }, 0); return "Whole upazila: " + num(n) + " of " + num(all) + " households (" + pct(share(n, all)) + ")"; } };
  }
  var AREA_OPTS = [
    { k: "off", g: "", label: "Off (facilities only)" },
    { k: "vul", g: "", label: "PWVA vulnerability (%)", kind: "vcl", f: function (p) { if (!p.vk) return null; var b = 0; p.vk.forEach(function (n, i) { if (n > p.vk[b]) b = i; }); return b; },
      note: "Colour shows the cluster most households in the hexagon are in. Union labels show that cluster's share of households.",
      tot: function (t) { var all = t.vk.reduce(function (a, b) { return a + b; }, 0); return "Whole upazila: " + [4, 3, 2, 1, 0].map(function (c) { return LVL[c] + " " + pct(share(t.vk[c], all)); }).join(" \u00b7 "); } },
    { k: "pop", g: "", label: "People (number)", kind: "n", cut: CUT_POP, ramp: BLUE, f: function (p) { return p.pop; }, note: "People in surveyed households. Blue is a neutral scale.",
      tot: function (t) { return num(t.pop) + " people in " + num(t.hh) + " households"; } },
    (function () { var o = P("san_bad", "Without basic sanitation (%)", function (p) { return inv(p.san_basic_plus); }, "PWVA sanitation ladder: everything below basic."); o.g = ""; return o; })(),
    { k: "w_lad", g: "Water", label: "Drinking water status (%)", kind: "lad", f: modal,
      note: "Colour shows the step most households in the hexagon are on. Union labels show that step's share of households.",
      tot: function (t) { return "Whole upazila: " + LAD.map(function (l) { return l.name + " " + pct(t[l.k]); }).join(" \u00b7 "); } },
    P("crisis_y", "Water shortage last year (%)", function (p) { return p.crisis_y; }, "Households reporting a water shortage in the last year."),
    P("dis_bad", "Water source not usable in disasters (%)", function (p) { return inv(p.dis_ok); }, "Households whose main source cannot be used during a disaster."),
    S("s_ro", "Main source: RO plant (%)", "s_ro"), S("s_rain", "Main source: rainwater (%)", "s_rain"), S("s_tw", "Main source: protected tube well (%)", "s_tw"),
    S("s_piped", "Main source: piped supply (%)", "s_piped"), S("s_pond", "Main source: pond or river (%)", "s_pond")
  ];
  var GROUPS = { s_ro: "Main drinking-water source" };
  var OPT = {}; AREA_OPTS.forEach(function (o) { OPT[o.k] = o; });
  var SRC = [["s_ro", "RO plant"], ["s_rain", "Rainwater"], ["s_tw", "Protected tube well"], ["s_tw_unprot", "Unprotected tube well"], ["s_piped", "Piped supply"],
             ["s_psf", "Pond sand filter"], ["s_airp", "AIRP"], ["s_pond", "Pond or river"], ["s_other", "Other"]];
  var curOpt = OPT.off, hexLayer = null, unionLayer = null, unionLabels = L.layerGroup(), ulab = [];
  function catCol(o, x) { return x == null ? null : o.kind === "vs" ? VCOL[String(x)] : o.kind === "vcl" ? CCOL[x] : LAD[x].col; }
  function cls(o, x) {
    if (x == null || x <= 0) return -1;
    var i = 0; for (var j = 0; j < o.cut.length; j++) if (x >= o.cut[j]) i = j;
    return i;
  }
  function classLabels(o) {
    var c = o.cut, out = [];
    for (var i = 0; i < c.length; i++) {
      var lo = c[i], hi = c[i + 1];
      if (o.kind === "pct") out.push(i === 0 ? "Under " + hi + "%" : i === c.length - 1 ? lo + "% or more" : lo + "–" + (hi - 1) + "%");
      else out.push(i === c.length - 1 ? num(lo) + " or more" : (hi - 1 === lo ? num(lo) : num(lo) + "–" + num(hi - 1)));
    }
    return out;
  }
  function fmtVal(o, x) { return x == null ? NA : o.kind === "vs" ? sgn(x) : o.kind === "lad" ? LAD[x].name : o.kind === "vcl" ? LVL[x] : o.kind === "pct" ? (x > 0 && x < 0.05 ? "<0.1%" : (x > 0 && x < 10 ? (Math.round(x * 10) / 10) : Math.round(x)) + "%") : num(Math.round(x)); }
  function hexStyle(f) {
    var o = curOpt, x = o.f ? o.f(f.properties) : null;
    if (o.kind === "vs" || o.kind === "lad" || o.kind === "vcl") {
      var c = catCol(o, x);
      return c ? { pane: "area", weight: 0.6, color: "#ffffff", opacity: 0.7, fillOpacity: 0.78, fillColor: c } : { pane: "area", weight: 0.5, color: "#6b7b81", opacity: 0.3, fillOpacity: 0, fillColor: "#000" };
    }
    var i = cls(o, x);
    if (i < 0) return { pane: "area", weight: 0.5, color: "#6b7b81", opacity: 0.3, fillOpacity: 0, fillColor: "#000" };
    return { pane: "area", weight: 0.6, color: "#ffffff", opacity: 0.7, fillOpacity: 0.78, fillColor: o.ramp[i] };
  }
  function ladderHTML(p) {
    if (p.w_sm == null) return "";
    var bar = '<div class="lbar">' + LAD.map(function (l) { return p[l.k] > 0 ? '<i style="width:' + p[l.k] + "%;background:" + l.col + '"></i>' : ""; }).join("") + "</div>";
    return "<div class='sub'>Drinking water status</div>" + bar + "<dl>" + LAD.map(function (l) {
      return row('<span class="dot" style="background:' + l.col + '"></span>' + l.name, pct(p[l.k]));
    }).join("") + "</dl>" + (p.w_smsh != null && p.w_smn ? "<div class='tkey'>Of the " + num(p.w_smn) + " households with water on premises, " + pct(p.w_smsh) + " had a water shortage last year.</div>" : "");
  }
  function sourcesHTML(p) {
    var s = SRC.map(function (x) { return [x[1], p[x[0]]]; }).filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
    return "<div class='sub'>Main drinking-water source (top 3)</div><dl>" + s.map(function (x) { return row(x[0], pct(x[1])); }).join("") + "</dl>";
  }
  function restHTML(p) {
    return "<div class='sub'>Other figures</div><dl>" + row("Water shortage last year", pct(p.crisis_y)) + row("Source usable in disasters", pct(p.dis_ok)) +
      row("Stores water at home", pct(p.store_y)) + row("Sanitation basic or better", pct(p.san_basic_plus)) + "</dl>";
  }
  function ink(c) { var r, g, b; if (c[0] === "#") { var n = parseInt(c.slice(1), 16); r = n >> 16; g = n >> 8 & 255; b = n & 255; } else { var m = c.match(/\d+/g); r = +m[0]; g = +m[1]; b = +m[2]; } return 0.299 * r + 0.587 * g + 0.114 * b < 150 ? "#fff" : "#1b1b1b"; }
  function vchip(s) { var c = VCOL[String(s)]; return '<span class="vchip" style="background:' + c + ";color:" + ink(c) + '">' + sgn(s) + "</span>"; }
  function vulnHTML(p) {
    if (p.vs == null) return "";
    var k = p.vk || [], tot = k.reduce(function (a, b) { return a + b; }, 0);
    return "<div class='sub'>PWVA vulnerability</div><div class='vhead'>" + vchip(p.vs) + "<b>" + LVL[vclass(p.vs)] + " vulnerability</b></div>" +
      "<div class='vic'>Impact " + LVL[p.vi] + " (" + p.vi + ") \u2212 capacity " + LVL[p.vc] + " (" + p.vc + ")</div>" +
      "<p class='narr'>" + esc(NARR["" + p.vi + p.vc]) + "</p>" +
      "<dl>" + [4, 3, 2, 1, 0].map(function (c) { return row('<span class="dot" style="background:' + CCOL[c] + '"></span>' + LVL[c], (tot ? pct(share(k[c] || 0, tot)) : NA) + " (" + num(k[c] || 0) + ")"); }).join("") + "</dl>";
  }
  function hexHTML(p) {
    return '<div class="pop apop"><h3>Area about 500 m across</h3><dl>' + row("Households", num(p.hh)) + row("People", num(p.pop)) + "</dl>" + vulnHTML(p) +
      ladderHTML(p) + sourcesHTML(p) + restHTML(p) + '<div class="id">Source: PWVA household survey</div></div>';
  }
  function unionHTML(p) {
    var wr = Object.keys(p.wards).sort(function (a, b) { return a - b; }).map(function (k) {
      var w = p.wards[k];
      return "<tr><td>" + k + "</td><td>" + num(w.hh) + "</td><td>" + vchip(w.vs) + "</td><td>" + num(w.vm) + "</td><td>" + pct(w.w_sm) + "</td><td>" + pct(w.crisis_y) + "</td></tr>";
    }).join("");
    return '<div class="pop apop"><h3>' + esc(p.name) + " union</h3><dl>" + row("Households", num(p.hh)) + row("People", num(p.pop)) +
      row("Persons with disability", num(p.dis)) + row("Water shortage last year", pct(p.crisis_y)) + "</dl>" + vulnHTML(p) + ladderHTML(p) +
      "<div class='sub'>Wards</div>" +
      '<div class="wtab"><table><thead><tr><th>Ward</th><th>House&shy;holds</th><th>Score</th><th>Mod.+</th><th>On prem.</th><th>Short&shy;age</th></tr></thead><tbody>' + wr + "</tbody></table></div>" +
      "<div class='tkey'>Score: PWVA vulnerability score of the ward. Mod.+: households at moderate, high or very high vulnerability. On prem.: improved drinking-water source on premises (PWVA). Shortage: water shortage last year.</div>" +
      '<div class="id">Source: PWVA household survey</div></div>';
  }
  function areaClick(e, html, wide) {
    L.DomEvent.stopPropagation(e);
    if (checking) { placePin(e.latlng); return; }
    if (pin) clearPin();
    L.popup(POPOPT(Math.min(wide ? 400 : 320, window.innerWidth - 72))).setLatLng(e.latlng).setContent(html).openOn(map);
  }
  function legendHTML() {
    var o = curOpt; if (o.k === "off") return "";
    var t = AREAS.total;
    if (o.kind === "vs" || o.kind === "lad" || o.kind === "vcl") {
      var crow = o.kind === "vcl" ? [[4, "+3 to +4", "impact well above capacity"], [3, "+1 to +2", "impact above capacity"], [2, "0", "impact equal to capacity"], [1, "\u22121 to \u22122", "impact below capacity"], [0, "\u22123 to \u22124", "impact well below capacity"]].map(function (r) {
        return '<div class="lr"><span class="sw" style="background:' + CCOL[r[0]] + '"></span><span><b>' + LVL[r[0]] + "</b> (" + r[1] + "): " + r[2] + "</span></div>";
      }).join("") : o.kind === "vs" ? VGROUPS.map(function (g) {
        return '<div class="lr">' + g[1].map(function (v) { return '<span class="sw" style="background:' + VCOL[String(v)] + '"></span>'; }).join("") + "<span><b>" + LVL[g[0]] + "</b> (" + g[2] + ")</span></div>";
      }).join("") : LAD.map(function (l) { return '<div class="lr"><span class="sw" style="background:' + l.col + '"></span><span><b>' + l.name + "</b> (" + l.mean + ")</span></div>"; }).join("");
      var ctop = o.kind === "vs" ? AREAS.unions.features.map(function (f) { return f.properties; }).sort(function (a, b) { return b.vs - a.vs || b.vm / b.hh - a.vm / a.hh; })
        .slice(0, 3).map(function (p) { return esc(p.name) + " <b>" + sgn(p.vs) + "</b>"; }).join(" \u00b7 ") : "";
      return '<div class="lnote">' + esc(o.note) + '</div><div class="lrows">' + crow + "</div>" + '<div class="ltot">' + o.tot(t) + "</div>" +
        (ctop ? '<div class="ltop">Highest scores: ' + ctop + "</div>" : "");
    }
    var labs = classLabels(o);
    var rows = labs.map(function (s, i) { return '<div class="lr"><span class="sw" style="background:' + o.ramp[i] + '"></span>' + s + "</div>"; }).join("") +
      '<div class="lr"><span class="sw none"></span>None</div>';
    var top = AREAS.unions.features.map(function (f) { return [f.properties.name, o.f(f.properties)]; }).filter(function (x) { return x[1] != null; })
      .sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3).map(function (x) { return esc(x[0]) + " <b>" + fmtVal(o, x[1]) + "</b>"; }).join(" · ");
    var total = o.tot ? o.tot(t) : (o.kind === "pct" ? "Whole upazila: " + pct(o.f(t)) : "");
    return '<div class="lnote">' + esc(o.note) + "</div>" + (o.kind === "n" ? '<div class="lnote">Per hexagon, about 500 m across.</div>' : "") + '<div class="lrows">' + rows + "</div>" +
      (total ? '<div class="ltot">' + total + "</div>" : "") + '<div class="ltop">Highest unions: ' + top + "</div>";
  }
  function labelIcon(p) {
    var o = curOpt, v = o.f && o.k !== "off" ? o.f(p) : null;
    var cat = o.kind === "vs" || o.kind === "lad" || o.kind === "vcl";
    var cc = cat && v != null ? catCol(o, v) : null;
    var txt = v == null ? "" : o.kind === "lad" ? Math.round(p[LAD[v].k]) + "%" : o.kind === "vcl" ? Math.round(vshare(p, v)) + "%" : fmtVal(o, v);
    if (!cat && v != null && o.ramp) { var ci = cls(o, v); if (ci >= 0) cc = o.ramp[ci]; }
    var st = cc ? ' class="cat" style="background:' + cc + ";color:" + ink(cc) + '"' : "";
    return L.divIcon({ className: "wgm-ulab", html: "<span>" + esc(p.name) + (v != null ? " <b" + st + ">" + txt + "</b>" : "") + "</span>", iconSize: null });
  }
  function updateArea() {
    if (!AREAS) return;
    curOpt = OPT[document.getElementById("area").value];
    if (curOpt.k === "off") { if (hexLayer && map.hasLayer(hexLayer)) map.removeLayer(hexLayer); }
    else {
      if (!hexLayer) hexLayer = L.geoJSON(AREAS.hex, { style: hexStyle, onEachFeature: function (f, l) { l.on("click", function (e) { areaClick(e, hexHTML(f.properties)); }); } });
      hexLayer.setStyle(hexStyle); if (!map.hasLayer(hexLayer)) hexLayer.addTo(map);
    }
    var showU = document.getElementById("unions").checked;
    var showL = document.getElementById("ulabels").checked;
    if (showU) unionLayer.addTo(map); else map.removeLayer(unionLayer);
    if (showU && showL) unionLabels.addTo(map); else map.removeLayer(unionLabels);
    ulab.forEach(function (x) { x.m.setIcon(labelIcon(x.p)); });
    document.getElementById("fc_area").hidden = curOpt.k === "off";
    document.getElementById("atitle").textContent = curOpt.label;
    document.getElementById("alegend").innerHTML = legendHTML();
    document.getElementById("acap").innerHTML = (curOpt.k !== "off" || showU ? "Household data: PWVA, GO4IMPact (WaterAid Bangladesh) with Union Parishads. Hexagons with fewer than 10 households are hidden. " : "") +
      (showU || (document.getElementById("settle") && document.getElementById("settle").checked) ? "Based on LGED's Upazila Map, Assasuni (Local Government Engineering Department)." : "");
  }
  if (AREAS) {
    if (!map.getPane("area")) { var ap = map.createPane("area"); ap.style.zIndex = 350; }
    if (!map.getPane("ubound")) { var up = map.createPane("ubound"); up.style.zIndex = 455; up.style.pointerEvents = "none"; }
    unionLayer = L.layerGroup([
      L.geoJSON(AREAS.unions, { pane: "ubound", interactive: false, style: { color: "#ffffff", weight: 4.5, opacity: 0.75, fill: false } }),
      L.geoJSON(AREAS.unions, { pane: "ubound", interactive: false, style: { color: "#16262c", weight: 2, opacity: 0.9, fill: false, dashArray: "6 4" } })
    ]);
    AREAS.unions.features.forEach(function (f) {
      var p = f.properties, m = L.marker([p.lab[1], p.lab[0]], { icon: labelIcon(p), keyboard: true, zIndexOffset: 900, title: p.name + " union: tap for wards" });
      m.on("click", function (e) { areaClick(e, unionHTML(p), true); });
      unionLabels.addLayer(m); ulab.push({ m: m, p: p });
    });
    var sel = document.getElementById("area"), html = "", grp = null;
    AREA_OPTS.forEach(function (o) {
      var g = o.g != null && o.g !== undefined ? o.g : GROUPS[o.k];
      if (g !== undefined && g !== grp) { if (grp) html += "</optgroup>"; grp = g; if (g) html += '<optgroup label="' + g + '">'; }
      html += '<option value="' + o.k + '">' + o.label + "</option>";
    });
    sel.innerHTML = html + (grp ? "</optgroup>" : "");
    sel.value = "vul";
    ["area", "unions", "ulabels", "settle"].forEach(function (id) { document.getElementById(id).addEventListener("change", updateArea); });
    updateArea();
  } else { document.getElementById("areasec").hidden = true; document.getElementById("fc_area").hidden = true; }


  /* ---------- settlements (from the LGED upazila map) ---------- */
  var settleLayer = null;
  if (window.WGM_SETTLE) {
    if (!map.getPane("settle")) { var sp = map.createPane("settle"); sp.style.zIndex = 360; sp.style.pointerEvents = "none"; }
    var SD = window.WGM_SETTLE, su = SD.u, rings = [];
    SD.p.forEach(function (poly) {
      rings.push(poly.map(function (r) {
        var x = 0, y = 0, out = [];
        for (var i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; out.push([y * su, x * su]); }
        return out;
      }));
    });
    settleLayer = L.polygon(rings, { pane: "settle", interactive: false, stroke: true, color: "#d9825f", weight: 1, opacity: 0.85, fillColor: "#f9b9a0", fillOpacity: 0.2, smoothFactor: 1 });
    var stl = document.getElementById("settle");
    var setSettle = function () { stl.checked ? settleLayer.addTo(map) : map.removeLayer(settleLayer); };
    stl.addEventListener("change", setSettle); setSettle();
  } else { var sw = document.getElementById("settlewrap"); if (sw) sw.hidden = true; }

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
      var l = document.createElement("label");
      l.innerHTML = '<input type="checkbox" data-s="' + k + '"' + (stat.has(k) ? " checked" : "") + '><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="' + COL[k] + '" stroke="#fff" stroke-width="1.5"/></svg><span>' + STAT_NAME[k] + '</span><span class="n">' + num(n) + "</span>";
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

  document.querySelectorAll(".fhead").forEach(function (b) {
    b.addEventListener("click", function () { var c = b.parentNode.classList.toggle("collapsed"); b.setAttribute("aria-expanded", String(!c)); });
  });
  document.getElementById("techs").addEventListener("change", function (e) { var k = e.target.getAttribute("data-t"); if (!k) return; e.target.checked ? tech.add(k) : tech.delete(k); buildMarkers(); });
  document.getElementById("stats").addEventListener("change", function (e) { var k = e.target.getAttribute("data-s"); if (!k) return; e.target.checked ? stat.add(k) : stat.delete(k); buildMarkers(); });
  ["layer", "working"].forEach(function (id) { document.getElementById(id).addEventListener("change", updateCoverage); });
  document.getElementById("range").addEventListener("input", function (e) { setRange(+e.target.value); });
  document.querySelectorAll('input[name="base"]').forEach(function (r) {
    r.addEventListener("change", function () { if (!r.checked) return; map.removeLayer(base[curBase]); curBase = r.value; base[curBase].addTo(map); });
  });
  document.getElementById("layer").value = "off";
  document.getElementById("range").value = RANGE;
  buildLists(); buildMarkers(); updateCoverage();
})();
