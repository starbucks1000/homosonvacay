(function () {
  "use strict";
  var C = window.CITIES, V = window.VENUES, G = window.GONE, S = window.SOURCES, HT = window.HOTELS || [];

  var TAGS = {
    bar: ["Bars", "#ff6fb5"], club: ["Clubs", "#b07cff"], show: ["Shows", "#ff8fd0"], gogo: ["Go-go", "#ff9f43"],
    sauna: ["Saunas", "#35e0c2"], dark: ["Dark / cruise", "#ff4d4d"], spa: ["Spa / massage", "#6ec3ff"], resort: ["Resort", "#ffd166"]
  };
  (window.EXTRA ? V.forEach(function (v) { var x = window.EXTRA[v.id]; if (x) Object.keys(x).forEach(function (k) { v[k] = x[k]; }); }) : 0);
  var CROWD = { west: ["Tourist / Western-heavy", "west"], mix: ["Mixed Thai + international", "mix"], thai: ["Mostly Thai / Asian", "thai"], na: ["Crowd mix not documented", "na"] };
  var HEAT = ["Social", "Flirty", "Cruisy", "Full-on"];
  var STATUS = { v: ["Confirmed by guides", "ok"], u: ["Unconfirmed", "warn"], d: ["Sources disagree", "warn2"] };
  var PREC = { approx: "Pin is a street-level guess (about 200 m). If it looks wrong, use Open in Maps, or pin it yourself when you are there.", area: "Pin shows the neighbourhood only.", user: "Pin was set by you from your GPS." };

  function $(s) { return document.querySelector(s); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- saved state (stays on this device) ---------- */
  var store = { fav: {}, been: {}, notes: {}, pins: {}, no: {}, day: false };
  try { var raw = localStorage.getItem("tad.v1"); if (raw) { var o = JSON.parse(raw); store.fav = o.fav || {}; store.been = o.been || {}; store.notes = o.notes || {}; store.pins = o.pins || {}; store.no = o.no || {}; store.day = !!o.day; } } catch (e) {}
  function save() { try { localStorage.setItem("tad.v1", JSON.stringify(store)); } catch (e) {} }

  /* user-set pins override my guessed coordinates; keep the originals so they can be reset */
  var orig = {};
  V.forEach(function (v) { orig[v.id] = { lat: v.lat, lon: v.lon, prec: v.prec }; applyPin(v); });
  function applyPin(v) {
    var p = store.pins[v.id], o = orig[v.id];
    if (p && typeof p.lat === "number" && typeof p.lon === "number") { v.lat = p.lat; v.lon = p.lon; v.prec = "user"; }
    else { v.lat = o.lat; v.lon = o.lon; v.prec = o.prec; }
  }

  HT.forEach(function (h) { orig[h.id] = { lat: h.lat, lon: h.lon, prec: h.prec }; applyPin(h); });
  function hotelOf(city) { return HT.find(function (h) { return h.city === city; }); }

  var st = { city: "bkk", tags: new Set(), minInt: 0, crowd: "any", mine: false, showNo: false, sort: "spicy", sel: null };
  var geo = { watch: null, pos: null, follow: false, first: true, lastList: null };

  /* ---------- map ---------- */
  var map = L.map("map", { zoomControl: false, minZoom: 4, maxZoom: 19, worldCopyJump: false, zoomSnap: 0.5 }).setView([13.73, 100.53], 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  }).addTo(map);
  var pinLayer = L.layerGroup().addTo(map), meLayer = L.layerGroup().addTo(map);
  var meMarker = null, meCircle = null;

  function setDay(on) {
    store.day = on; $("#map").classList.toggle("day", on);
    $("#tiles").textContent = on ? "Night map" : "Day map"; save();
  }
  setDay(store.day);

  function mppToZoom(lat, mpp) { return Math.log(156543.03392 * Math.cos(lat * Math.PI / 180) / mpp) / Math.LN2; }
  function hav(a, b, c, d) {
    var R = 6371000, t = Math.PI / 180, dl = (c - a) * t, dn = (d - b) * t;
    var x = Math.pow(Math.sin(dl / 2), 2) + Math.cos(a * t) * Math.cos(c * t) * Math.pow(Math.sin(dn / 2), 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function fmtD(m) { return m < 1000 ? (Math.max(10, Math.round(m / 10) * 10)) + " m" : (m / 1000).toFixed(m < 10000 ? 1 : 0) + " km"; }
  function distTo(v) { return (geo.pos && v.lat != null) ? hav(geo.pos.lat, geo.pos.lng, v.lat, v.lon) : null; }

  /* ---------- views ---------- */
  document.querySelectorAll("nav.views button").forEach(function (b) {
    b.onclick = function () {
      document.querySelectorAll("nav.views button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      ["venues", "safe", "gone"].forEach(function (v) { $("#v-" + v).hidden = (v !== b.dataset.view); });
      closeSheet();
      if (b.dataset.view === "venues") { map.invalidateSize(); renderPins(); }
      window.scrollTo(0, 0);
    };
  });

  /* ---------- data helpers ---------- */
  function cityVenues() { return V.filter(function (v) { return v.city === st.city; }); }
  function visible() {
    var list = cityVenues().filter(function (v) {
      if (st.tags.size && !v.tags.some(function (t) { return st.tags.has(t); })) return false;
      if (v.int < st.minInt) return false;
      if (st.crowd === "tf" && !(v.crowd === "west" || v.crowd === "mix")) return false;
      if (st.crowd === "thai" && v.crowd !== "thai") return false;
      if (st.mine && !(store.fav[v.id] || store.been[v.id])) return false;
      if (!!store.no[v.id] !== st.showNo) return false;
      return true;
    });
    list.sort(function (a, b) {
      if (st.sort === "az") return a.name.localeCompare(b.name);
      if (st.sort === "near" && geo.pos) {
        var da = distTo(a), db = distTo(b);
        if (da == null && db == null) return a.name.localeCompare(b.name);
        if (da == null) return 1; if (db == null) return -1;
        return da - db;
      }
      return (b.int - a.int) || a.name.localeCompare(b.name);
    });
    return list;
  }
  function pinned(list) { return list.filter(function (v) { return v.lat != null; }); }

  /* ---------- filters UI ---------- */
  function buildCityTabs() {
    var h = "";
    Object.keys(C).forEach(function (k) {
      var n = V.filter(function (v) { return v.city === k; }).length;
      h += '<button data-c="' + k + '" aria-pressed="' + (k === st.city) + '">' + esc(C[k].name) + "<small>" + n + " venues</small></button>";
    });
    $("#cityTabs").innerHTML = h;
    document.querySelectorAll("#cityTabs button").forEach(function (b) {
      b.onclick = function () { switchCity(b.dataset.c); };
    });
    $("#verdict").innerHTML = "<b>The honest verdict:</b> " + esc(C[st.city].verdict);
  }
  function goPreset(i) { var p = C[st.city].presets[i]; geo.follow = false; syncLocBtn(); map.setView([p.lat, p.lon], Math.floor(mppToZoom(p.lat, p.mpp) * 2) / 2, { animate: false }); renderPins(); }
  function switchCity(k) { st.city = k; st.sel = null; closeSheet(); buildCityTabs(); buildPresets(); renderList(); map.invalidateSize(); goPreset(0); }
  function buildTagChips() {
    var h = "";
    Object.keys(TAGS).forEach(function (k) { h += '<button class="chip" data-t="' + k + '" style="--c:' + TAGS[k][1] + '" aria-pressed="' + st.tags.has(k) + '">' + TAGS[k][0] + "</button>"; });
    $("#tagChips").innerHTML = h;
    document.querySelectorAll("#tagChips .chip").forEach(function (b) {
      b.onclick = function () { var t = b.dataset.t; if (st.tags.has(t)) st.tags.delete(t); else st.tags.add(t); b.setAttribute("aria-pressed", st.tags.has(t)); refresh(true); };
    });
    var lg = "";
    Object.keys(TAGS).forEach(function (k) { lg += '<span><i style="background:' + TAGS[k][1] + '"></i>' + TAGS[k][0] + "</span>"; });
    $("#legend").innerHTML = lg;
  }
  $("#minInt").onchange = function (e) { st.minInt = +e.target.value; refresh(true); };
  $("#crowd").onchange = function (e) { st.crowd = e.target.value; refresh(true); };
  $("#sort").onchange = function (e) {
    st.sort = e.target.value;
    if (st.sort === "near" && !geo.pos) { stat("Sorting by distance needs your location. Finding you now."); locate(); }
    refresh(false);
  };
  function noCount() { return cityVenues().filter(function (v) { return store.no[v.id]; }).length; }
  function syncNoBtn() { var b = $("#noBtn"), n = noCount(); b.textContent = "Crossed off" + (n ? " (" + n + ")" : ""); b.setAttribute("aria-pressed", st.showNo); }
  $("#noBtn").onclick = function () { st.showNo = !st.showNo; refresh(true); };
  $("#mineBtn").onclick = function (e) { st.mine = !st.mine; e.currentTarget.setAttribute("aria-pressed", st.mine); refresh(true); };

  function buildPresets() {
    var h = "";
    C[st.city].presets.forEach(function (p, i) { h += '<button data-p="' + i + '">' + esc(p.label) + "</button>"; });
    $("#presets").innerHTML = h;
    document.querySelectorAll("#presets button").forEach(function (b) {
      b.onclick = function () { goPreset(+b.dataset.p); };
    });
  }

  /* ---------- list ---------- */
  function primary(v) { return TAGS[v.tags[0]][1]; }
  function renderList() {
    var list = visible(), pins = pinned(list).length; syncNoBtn();
    $("#count").textContent = list.length + " venue" + (list.length === 1 ? "" : "s") + " in " + C[st.city].name;
    $("#nopin").textContent = list.length - pins > 0 ? (list.length - pins) + " without a pin" : "";
    if (!list.length) { $("#list").innerHTML = '<div class="empty">' + (st.showNo ? "Nothing crossed off yet. Open a venue and tap Cross it off." : "Nothing matches those filters.") + '</div>'; return; }
    $("#list").innerHTML = list.map(function (v) {
      var st_ = STATUS[v.status], d = distTo(v);
      return '<button class="card' + (store.no[v.id] ? " no" : "") + '" data-id="' + v.id + '"><span class="pd" style="background:' + primary(v) + '"></span><span class="m"><b>' + esc(v.name) +
        '</b><div class="sub">' + esc(v.area) + "</div>" +
        v.tags.map(function (t) { return '<span class="tg">' + TAGS[t][0] + "</span>"; }).join("") +
        '<span class="tg heat">' + HEAT[v.int] + '</span><span class="tg crowd ' + (CROWD[v.crowd] || CROWD.na)[1] + '">' + (CROWD[v.crowd] || CROWD.na)[0] + '</span><span class="tg ' + st_[1] + '">' + st_[0] + "</span></span>" +
        '<span class="rt">' + (d != null ? '<span class="d">' + fmtD(d) + "</span>" : "") + (store.fav[v.id] ? '<span class="star">&#9733;</span>' : "") + "</span></button>";
    }).join("");
    document.querySelectorAll("#list .card").forEach(function (b) { b.onclick = function () { select(b.dataset.id, true); }; });
    geo.lastList = geo.pos ? { lat: geo.pos.lat, lng: geo.pos.lng } : null;
  }

  /* ---------- pins on the real map ---------- */
  var raf = 0;
  function renderPins() { if (raf) return; raf = requestAnimationFrame(function () { raf = 0; paintPins(); }); }

  function pinIcon(v, isSel) {
    var cls = "pin" + (isSel ? " sel" : "") + (store.fav[v.id] ? " fav" : "") + (store.no[v.id] ? " no" : ""), col = primary(v);
    return L.divIcon({ className: cls, html: '<i style="background:' + col + '"></i>' + (v.prec === "area" ? '<u style="border-color:' + col + '"></u>' : ""), iconSize: [28, 28], iconAnchor: [14, 14] });
  }

  function paintPins() {
    pinLayer.clearLayers();
    var z = map.getZoom(), size = map.getSize(), cl = [];
    var items = pinned(visible()).map(function (v) { var p = map.latLngToContainerPoint([v.lat, v.lon]); return { v: v, x: p.x, y: p.y }; })
      .filter(function (it) { return it.x > -40 && it.y > -40 && it.x < size.x + 40 && it.y < size.y + 40; });

    if (z >= 16) items.forEach(function (it) { cl.push({ x: it.x, y: it.y, items: [it] }); });
    else items.forEach(function (it) {
      var c = cl.find(function (k) { return Math.hypot(k.x - it.x, k.y - it.y) < 20; });
      if (c) { c.items.push(it); var n = c.items.length; c.x = (c.x * (n - 1) + it.x) / n; c.y = (c.y * (n - 1) + it.y) / n; }
      else cl.push({ x: it.x, y: it.y, items: [it] });
    });

    var singles = [];
    cl.forEach(function (c) {
      if (c.items.length > 1) {
        var ll = map.containerPointToLatLng([c.x, c.y]), members = c.items.map(function (i) { return [i.v.lat, i.v.lon]; });
        var m = L.marker(ll, { icon: L.divIcon({ className: "cl", html: "<b>" + c.items.length + "</b>", iconSize: [36, 36], iconAnchor: [18, 18] }), title: c.items.length + " venues. Tap to zoom in.", alt: c.items.length + " venues" });
        m.on("click", function () { map.fitBounds(L.latLngBounds(members), { padding: [70, 70], maxZoom: 18 }); });
        pinLayer.addLayer(m);
      } else singles.push(c);
    });

    /* uncertainty ring for the selected pin so a wrong guess is obvious */
    singles.forEach(function (c) {
      var v = c.items[0].v;
      if (v.id === st.sel) {
        var r = v.prec === "area" ? 500 : (v.prec === "user" ? 15 : 150);
        L.circle([v.lat, v.lon], { radius: r, color: primary(v), weight: 1.5, dashArray: "5 5", fillColor: primary(v), fillOpacity: .1, interactive: false }).addTo(pinLayer);
      }
    });
    singles.forEach(function (c) {
      var v = c.items[0].v, mk = L.marker([v.lat, v.lon], { icon: pinIcon(v, v.id === st.sel), title: v.name, alt: v.name, riseOnHover: true, zIndexOffset: v.id === st.sel ? 800 : v.int * 10 });
      mk.on("click", function () { select(v.id, false); });
      pinLayer.addLayer(mk);
    });

    /* labels, greedy so they never stack */
    var placed = [];
    singles.sort(function (a, b) { return ((b.items[0].v.id === st.sel) - (a.items[0].v.id === st.sel)) || (b.items[0].v.int - a.items[0].v.int); });
    singles.forEach(function (c) {
      var v = c.items[0].v, isSel = v.id === st.sel;
      if (!isSel && z < 15) return;
      var nm = v.name.length > 24 ? v.name.slice(0, 23) + "\u2026" : v.name, w = nm.length * 6.6 + 8, x0 = c.x + 17, y0 = c.y - 8;
      var clash = placed.some(function (q) { return x0 < q[0] + q[2] && x0 + w > q[0] && y0 < q[1] + q[3] && y0 + 16 > q[1]; }) ||
        singles.some(function (o) { return o !== c && x0 < o.x + 10 && x0 + w > o.x - 10 && y0 < o.y + 10 && y0 + 16 > o.y - 10; });
      if (clash && !isSel) return;
      placed.push([x0, y0, w, 16]);
      pinLayer.addLayer(L.marker([v.lat, v.lon], { icon: L.divIcon({ className: "lab", html: esc(nm), iconSize: null, iconAnchor: [-17, 9] }), interactive: false, keyboard: false, zIndexOffset: -100 }));
    });

    /* where we are staying: always on, never filtered or clustered */
    HT.filter(function (h) { return h.city === st.city; }).forEach(function (h) {
      var sel = st.sel === h.id;
      if (sel) L.circle([h.lat, h.lon], { radius: h.prec === "area" ? 500 : (h.prec === "user" ? 15 : 150), color: "#ffffff", weight: 1.5, dashArray: "5 5", fillColor: "#3d9bff", fillOpacity: .1, interactive: false }).addTo(pinLayer);
      var mk = L.marker([h.lat, h.lon], { icon: L.divIcon({ className: "hotel" + (sel ? " sel" : ""), html: "<i>H</i><span>" + esc(h.short) + "</span>", iconSize: [30, 30], iconAnchor: [15, 15] }), title: h.name, alt: h.name, zIndexOffset: 1200 });
      mk.on("click", function () { select(h.id, false); });
      pinLayer.addLayer(mk);
    });
  }
  map.on("moveend zoomend", renderPins);
  map.on("dragstart", function () { if (geo.follow) { geo.follow = false; syncLocBtn(); } });

  function fit() {
    var list = pinned(visible());
    if (!list.length) list = pinned(cityVenues());
    if (!list.length) return;
    geo.follow = false; syncLocBtn();
    map.fitBounds(L.latLngBounds(list.map(function (v) { return [v.lat, v.lon]; })), { padding: [36, 36], maxZoom: 16, animate: false });
    renderPins();
  }
  $("#zin").onclick = function () { map.zoomIn(); };
  $("#zout").onclick = function () { map.zoomOut(); };
  $("#zfit").onclick = fit;
  $("#tiles").onclick = function () { setDay(!store.day); };

  /* ---------- where am I ---------- */
  function stat(t) { $("#locStat").textContent = t; }
  function syncLocBtn() { var b = $("#locate"); b.setAttribute("aria-pressed", geo.pos ? (geo.follow ? "true" : "mixed") : "false"); }

  function nearestCity(lat, lon) {
    var best = null, bd = 80000;
    Object.keys(C).forEach(function (k) { var p = C[k].presets[0], d = hav(lat, lon, p.lat, p.lon); if (d < bd) { bd = d; best = k; } });
    return best;
  }

  function locate() {
    if (!navigator.geolocation) { stat("This browser cannot give a location."); return; }
    if (geo.watch != null) {
      if (geo.pos) { geo.follow = true; syncLocBtn(); map.setView([geo.pos.lat, geo.pos.lng], Math.max(map.getZoom(), 16)); }
      return;
    }
    stat("Finding you. Allow location when your phone asks. GPS works without data, but the map tiles need your eSIM.");
    geo.watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 25000 });
  }
  function onPos(p) {
    var c = p.coords; geo.pos = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
    var ll = [c.latitude, c.longitude];
    if (!meMarker) {
      meCircle = L.circle(ll, { radius: Math.min(c.accuracy, 1500), color: "#4da3ff", weight: 1, fillColor: "#4da3ff", fillOpacity: .12, interactive: false }).addTo(meLayer);
      meMarker = L.marker(ll, { icon: L.divIcon({ className: "me", html: "<i></i>", iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, keyboard: false, zIndexOffset: 1000, alt: "You are here" }).addTo(meLayer);
    } else { meMarker.setLatLng(ll); meCircle.setLatLng(ll); meCircle.setRadius(Math.min(c.accuracy, 1500)); }
    stat("You are here, give or take " + Math.round(c.accuracy) + " m. Distances are straight-line.");
    if (geo.first) {
      geo.first = false;
      var k = nearestCity(c.latitude, c.longitude);
      if (k && k !== st.city) { switchCity(k); }
      geo.follow = true; map.setView(ll, 16);
    } else if (geo.follow) map.panTo(ll, { animate: true });
    syncLocBtn();
    if (!geo.lastList || hav(geo.lastList.lat, geo.lastList.lng, c.latitude, c.longitude) > 15) renderList();
    if (!$("#sheet").hidden && st.sel) refreshSheetDist();
  }
  function onErr(e) {
    if (e.code === 1) {
      if (geo.watch != null) navigator.geolocation.clearWatch(geo.watch); geo.watch = null;
      stat("Location is blocked for this site. On iPhone: Settings > Privacy & Security > Location Services > Safari Websites > While Using the App, then reload. If the guide is on your Home Screen, allow it there too.");
    } else if (e.code === 2) stat("No location fix yet. Step outside or near a window and wait a few seconds.");
    else stat("Still looking for a fix. Keep the page open.");
  }
  $("#locate").onclick = locate;

  /* ---------- selection and sheet ---------- */
  function select(id, centre) {
    st.sel = id;
    var hh = HT.find(function (x) { return x.id === id; });
    if (hh) { if (centre) map.setView([hh.lat, hh.lon], Math.max(map.getZoom(), 16), { animate: false }); openHotel(hh); renderPins(); return; }
    var v = V.find(function (x) { return x.id === id; });
    if (centre && v && v.lat != null) { geo.follow = false; syncLocBtn(); map.setView([v.lat, v.lon], Math.max(map.getZoom(), 16), { animate: false }); }
    openSheet(v); renderPins();
  }
  /* keep the sheet (and its Close bar) inside what Safari actually shows, not the taller layout viewport */
  function fitSheet() {
    var vv = window.visualViewport, sh = $("#sheet");
    if (!vv || !sh || sh.hidden) return;
    sh.style.maxHeight = Math.max(260, Math.round(vv.height - 30)) + "px";
    sh.style.bottom = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + "px";
  }
  if (window.visualViewport) { window.visualViewport.addEventListener("resize", fitSheet); window.visualViewport.addEventListener("scroll", fitSheet); }
  function closeSheet() { $("#sheet").hidden = true; $("#scrim").hidden = true; if (st.sel) { st.sel = null; renderPins(); } }
  $("#scrim").onclick = closeSheet;
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });

  function q(v) { return encodeURIComponent(v.name + " " + v.area + " " + C[v.city].name + " Thailand"); }
  function gUrl(v) { return v.prec === "user" ? "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + v.lat + "," + v.lon : "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + q(v); }
  function aUrl(v) { return v.prec === "user" ? "https://maps.apple.com/?dirflg=w&daddr=" + v.lat + "," + v.lon : "https://maps.apple.com/?dirflg=w&daddr=" + q(v); }
  function ul(a) { return "<ul>" + a.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>"; }
  function distHtml(v) {
    var d = distTo(v);
    return d != null ? "<b>" + fmtD(d) + "</b> straight-line from you" : (v.lat == null ? "No pin yet. Use Pin it here when you find it." : "Tap the locate button to see how far it is.");
  }
  function hotelRow(v) {
    var h = hotelOf(v.city);
    if (!h || v.lat == null) return "";
    var d = hav(h.lat, h.lon, v.lat, v.lon);
    return "<dt>From " + esc(h.short) + "</dt><dd><b>" + fmtD(d) + "</b> straight-line" + (h.prec === "user" && v.prec === "user" ? "" : ", roughly (pins are approximate)") + "</dd>";
  }
  function openHotel(h) {
    var gq = h.prec === "user" ? h.lat + "," + h.lon : encodeURIComponent(h.name.replace(/ \(.*\)$/, "") + " " + C[h.city].name + " Thailand");
    var d = distTo(h);
    var hs = '<div class="sbar"><span>Thailand <b>After Dark</b></span><button class="x" id="sx" aria-label="Close">&times;</button></div><h2>' + esc(h.name) + '</h2><div class="meta">' + esc(h.addr) + " &middot; " + esc(C[h.city].name) + "</div>" +
      '<div class="actions top"><a class="btn hot" href="https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=' + gq + '" target="_blank" rel="noopener">Walk there (Google)</a><a class="btn" href="https://maps.apple.com/?dirflg=w&daddr=' + gq + '" target="_blank" rel="noopener">Apple Maps</a></div>' +
      '<dl class="facts"><dt>Distance</dt><dd>' + (d != null ? "<b>" + fmtD(d) + "</b> straight-line from you" : "Tap the locate button to see how far it is.") + "</dd><dt>Map</dt><dd>" + esc(h.prec === "user" ? PREC.user : "Pin is approximate (hotel listings give an address, not an exact point). Use Walk there for the real route, or pin it yourself when you arrive.") + "</dd></dl>" +
      '<div class="actions"><button class="btn" id="bPin">Pin it where I am standing</button>' + (store.pins[h.id] ? '<button class="btn" id="bUnpin">Reset pin</button>' : "") + "</div>";
    var sh = $("#sheet"); sh.innerHTML = hs; sh.hidden = false; $("#scrim").hidden = false; sh.scrollTop = 0; fitSheet();
    $("#sx").onclick = closeSheet;
    $("#bPin").onclick = function () {
      if (!geo.pos) { stat("Turn on your location first (the locate button), then pin it."); locate(); alert("Turn on location first, then tap this again when you are at the hotel."); return; }
      var a = Math.round(geo.pos.acc);
      if (a > 60 && !confirm("Your GPS is only accurate to about " + a + " m right now. Pin it anyway?")) return;
      store.pins[h.id] = { lat: geo.pos.lat, lon: geo.pos.lng }; applyPin(h); save(); renderList(); renderPins(); openHotel(h);
    };
    if ($("#bUnpin")) $("#bUnpin").onclick = function () { delete store.pins[h.id]; applyPin(h); save(); renderList(); renderPins(); openHotel(h); };
  }
  function refreshSheetDist() { var el = $("#dDist"); var v = V.find(function (x) { return x.id === st.sel; }); if (el && v) el.innerHTML = distHtml(v); }

  function openSheet(v) {
    var s = STATUS[v.status], pin = v.lat == null ? "No pin: location not confirmed." : PREC[v.prec];
    var h = '<div class="sbar"><span>Thailand <b>After Dark</b></span><button class="x" id="sx" aria-label="Close">&times;</button></div>' +
      "<h2>" + esc(v.name) + '</h2><div class="meta">' + esc(v.area) + " &middot; " + esc(C[v.city].name) + "</div>" +
      "<div>" + v.tags.map(function (t) { return '<span class="tg">' + TAGS[t][0] + "</span>"; }).join("") +
      '<span class="tg heat">' + HEAT[v.int] + '</span><span class="tg ' + s[1] + '">' + s[0] + "</span></div>" +
      '<p class="lede">' + esc(v.t) + "</p>" +
      '<div class="actions top"><a class="btn hot" href="' + gUrl(v) + '" target="_blank" rel="noopener">Walk there (Google)</a><a class="btn" href="' + aUrl(v) + '" target="_blank" rel="noopener">Apple Maps</a></div>' +
      "<h3>What really goes on</h3><p>" + esc(v.what) + "</p>" +
      (v.raw ? '<h3>The raw details</h3><p>' + esc(v.raw) + '</p><p class="fine">This describes how this kind of venue normally works. It is not an eyewitness report, and tonight\'s crowd will vary.</p>' : "") +
      '<div class="gbu"><section style="--c:#4be38a"><h4>The good</h4>' + ul(v.good) + '</section><section style="--c:#ffb84d"><h4>The bad</h4>' + ul(v.bad) + '</section><section style="--c:#ff5a5f"><h4>The ugly</h4>' + ul(v.ugly) + "</section></div>" +
      "<h3>What the reviews say</h3><p>" + esc(v.rev) + (v.rate ? " <b>" + esc(v.rate) + "</b>" : "") + "</p>" +
      '<dl class="facts"><dt>Distance</dt><dd id="dDist">' + distHtml(v) + "</dd>" + hotelRow(v) + "<dt>Hours</dt><dd>" + esc(v.hrs) + "</dd><dt>Cost</dt><dd>" + esc(v.cost) + "</dd><dt>Crowd</dt><dd><b>" + esc((CROWD[v.crowd] || CROWD.na)[0]) + "</b><br>" + esc(v.cn || "") + "</dd><dt>Map</dt><dd>" + esc(pin) + "</dd>" +
      (v.tips && v.tips.length ? "<dt>Tips</dt><dd>" + v.tips.map(esc).join(" &middot; ") + "</dd>" : "") + "</dl>" +
      '<div class="src">Sources: ' + v.src.map(esc).join(", ") + ". Check the venue's own page before you go.</div>" +
      '<div class="actions"><button class="btn" id="bFav" aria-pressed="' + !!store.fav[v.id] + '">&#9733; Save</button><button class="btn" id="bBeen" aria-pressed="' + !!store.been[v.id] + '">&#10003; Been</button>' +
      (v.lat != null ? '<button class="btn" id="bMap">Show on map</button>' : "") + "</div>" +
      '<div class="actions"><button class="btn" id="bNo">' + (store.no[v.id] ? "&#8617; Bring it back" : "&#10005; Cross it off, not for us") + "</button></div>" +
      '<div class="actions"><button class="btn" id="bPin">Pin it where I am standing</button>' + (store.pins[v.id] ? '<button class="btn" id="bUnpin">Reset pin</button>' : "") + "</div>" +
      '<p class="fine">My pins are guesses. If one is off, stand at the door and tap Pin it. It is saved on this phone only.</p>' +
      '<h3>Your notes</h3><textarea id="note" placeholder="What it was really like, door fees, who to avoid, best night...">' + esc(store.notes[v.id] || "") + "</textarea>";
    var sh = $("#sheet"); sh.innerHTML = h; sh.hidden = false; $("#scrim").hidden = false; sh.scrollTop = 0; fitSheet();
    $("#sx").onclick = closeSheet;
    $("#bFav").onclick = function (e) { store.fav[v.id] = !store.fav[v.id]; e.currentTarget.setAttribute("aria-pressed", !!store.fav[v.id]); save(); renderList(); renderPins(); };
    $("#bNo").onclick = function () {
      if (store.no[v.id]) delete store.no[v.id]; else store.no[v.id] = 1;
      save(); closeSheet(); renderList(); renderPins();
    };
    $("#bBeen").onclick = function (e) { store.been[v.id] = !store.been[v.id]; e.currentTarget.setAttribute("aria-pressed", !!store.been[v.id]); save(); };
    if ($("#bMap")) $("#bMap").onclick = function () { $("#sheet").hidden = true; $("#scrim").hidden = true; map.setView([v.lat, v.lon], Math.max(map.getZoom(), 17)); document.querySelector(".mapwrap").scrollIntoView({ behavior: "smooth", block: "center" }); renderPins(); };
    $("#bPin").onclick = function () {
      if (!geo.pos) { stat("Turn on your location first (the locate button), then pin it."); locate(); alert("Turn on location first, then tap this again when you are at the venue."); return; }
      var a = Math.round(geo.pos.acc);
      if (a > 60 && !confirm("Your GPS is only accurate to about " + a + " m right now. Pin it anyway?")) return;
      store.pins[v.id] = { lat: geo.pos.lat, lon: geo.pos.lng }; applyPin(v); save(); renderList(); renderPins(); openSheet(v);
    };
    if ($("#bUnpin")) $("#bUnpin").onclick = function () { delete store.pins[v.id]; applyPin(v); save(); renderList(); renderPins(); openSheet(v); };
    $("#note").oninput = function (e) { store.notes[v.id] = e.target.value; save(); };
  }

  /* ---------- closed + sources ---------- */
  $("#goneList").innerHTML = G.map(function (g) { return '<div class="gone"><b>' + esc(g.name) + "</b> <small>" + esc(g.city) + "</small><div>" + esc(g.note) + "</div></div>"; }).join("");
  $("#srcList").innerHTML = S.map(function (s) { return '<a href="' + esc(s[1]) + '" target="_blank" rel="noopener">' + esc(s[0]) + "</a>"; }).join("");

  /* ---------- boot ---------- */
  function refresh(refit) { renderList(); if (refit) { map.invalidateSize(); fit(); } else renderPins(); }
  buildCityTabs(); buildTagChips(); buildPresets();
  window.addEventListener("resize", function () { map.invalidateSize(); });
  renderList(); goPreset(0);
  setTimeout(function () { map.invalidateSize(); goPreset(0); }, 150);

  /* test hook, harmless in normal use */
  window.__tad = { map: map, st: st, geo: geo };

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }
})();
