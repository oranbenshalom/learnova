/* LEARNOVA service worker: opens the site without internet, and shows push messages about new summaries.
   The data itself is cached by Firestore, not here. */
importScripts("firebase-config.js");
importScripts("https://www.gstatic.com/firebasejs/11.0.2/firebase-app-compat.js",
              "https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging-compat.js");

const CACHE = "learnova-shell-v1";
const FILES = ["./", "index.html", "firebase-shim.js", "firebase-config.js", "manifest.webmanifest",
               "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// network first, so changes reach the phone at once; the cache only when offline.
// Only our own files and the Firebase library; Firestore and sign-in requests are left alone.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const ours = url.origin === self.location.origin || url.hostname === "www.gstatic.com";
  if (e.request.method !== "GET" || !ours) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// messages with a "notification" part are shown by Firebase itself; this opens the right page on tap
if (self.LEARNOVA_FIREBASE && self.LEARNOVA_FIREBASE.vapidKey) {
  firebase.initializeApp(self.LEARNOVA_FIREBASE);
  firebase.messaging();
}
self.addEventListener("notificationclick", e => {
  const link = (e.notification.data && (e.notification.data.link ||
               (e.notification.data.FCM_MSG && e.notification.data.FCM_MSG.data && e.notification.data.FCM_MSG.data.link))) || "./";
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) { if ("focus" in c) { c.navigate(link); return c.focus(); } }
    return clients.openWindow(link);
  }));
});
