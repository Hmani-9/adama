/* عمارة العدامة: عامل الخلفية للإشعارات بس (ما يخزّن الصفحة، عشان التحديثات توصل على طول) */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "عمارة العدامة", {
    body: d.body || "عندك تنبيهات جديدة",
    icon: "icon.png",
    badge: "icon.png",
    lang: "ar",
    dir: "rtl",
    tag: d.tag || "adama-daily",
    data: { url: d.url || "./#/alerts" }
  }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || "./#/alerts", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf(self.registration.scope) === 0 && "focus" in list[i]) { list[i].navigate(url).catch(function () {}); return list[i].focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
