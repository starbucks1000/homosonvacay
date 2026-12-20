/* Keeps the app itself openable when the eSIM drops. Map tiles are left to the browser's own cache. */
var V = "tad-shell-v11";
var SHELL = ["./", "index.html", "app.js", "data.js", "extra.js", "manifest.webmanifest", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "icon-192.png", "icon-512.png", "icon-180.png"];
self.addEventListener("install", function (e) { e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith((function () {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 4000);
    return fetch(r, { signal: ctl.signal }).then(function (res) {
      clearTimeout(t);
      if (res.ok) { var copy = res.clone(); caches.open(V).then(function (c) { c.put(r, copy); }); }
      return res;
    }).catch(function () { clearTimeout(t); return caches.match(r, { ignoreSearch: true }).then(function (m) { return m || caches.match("index.html"); }); });
  })());
});
