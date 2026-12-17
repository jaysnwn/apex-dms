// DMS service worker: keeps the salesman app usable with weak or no network.
// - App code (/_next/static) and icons are cached on first use.
// - Salesman app pages (/m/...) and "Today's route" are network-first, falling
//   back to the last copy seen on this phone when offline or after 6 seconds
//   on a weak signal. Data (catalogue, outlets, route)
//   is also kept in the page's local storage, and orders/visits/payments made
//   offline are queued and sent later.
const STATIC = "dms-static-v3";
const PAGES = "dms-pages-v3";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC && k !== PAGES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

// How long a page may take before the copy saved on this phone is shown instead.
const SLOW_MS = 6000;

const OFFLINE_PAGES = ["/m", "/m/order", "/m/route", "/m/outlets", "/m/orders", "/m/expenses", "/m/more", "/routes/today"];

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (req.mode === "navigate" && OFFLINE_PAGES.includes(url.pathname)) {
    const key = url.pathname;
    const offline = () =>
      caches.open(PAGES)
        .then((c) => c.match(key))
        .then((r) => r || caches.open(PAGES).then((c) => c.match("/m")))
        .then((r) => r || new Response("You are offline and this page has not been opened on this phone yet.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }));
    const network = fetch(req).then((res) => {
      if (res.ok && !res.redirected) {
        const copy = res.clone();
        caches.open(PAGES).then((c) => c.put(key, copy));
      }
      return res;
    });
    // On a weak signal the network can hang for a long time before failing.
    // After SLOW_MS show the copy last seen on this phone (if there is one);
    // the network answer still updates that copy for next time.
    const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS))
      .then(() => caches.open(PAGES).then((c) => c.match(key)))
      .then((hit) => hit || network);
    event.respondWith(Promise.race([network, slow]).catch(offline));
    event.waitUntil(network.catch(() => null));
  }
});

// ---------------------------------------------------------------------------
// Phone notifications (Web Push): targets hit, expense approved, collection
// verified, order invoiced... The server sends {title, body, url, tone, badge}.
// The icon beside a notification is the app's own: CONQRETE's on its address.
const APP_ICON = self.location.hostname === "dms.conqrete.co.in" ? "/icons/conqrete-192.png" : "/icons/apex-192.png";

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: "DMS", body: event.data ? event.data.text() : "" };
  }
  const title = d.title || "DMS";
  const celebrate = d.tone === "celebrate";
  const options = {
    body: d.body || "",
    icon: APP_ICON,
    badge: "/icons/badge-96.png",
    tag: d.id || undefined,
    renotify: false,
    data: { url: d.url || "/m", id: d.id || null },
    vibrate: celebrate ? [120, 60, 120, 60, 240] : d.tone === "danger" ? [300, 100, 300] : [150],
    requireInteraction: d.tone === "danger",
  };
  const badge = typeof d.badge === "number" && self.navigator && "setAppBadge" in self.navigator
    ? (d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => {})
    : Promise.resolve();
  // The app is open and in front: it shows the news itself (a pop-up inside the
  // app), so the phone does not ring twice for the same thing.
  const show = self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const front = list.find((c) => c.visibilityState === "visible" && c.focused);
    if (front) {
      front.postMessage({ type: "dms-push", id: d.id || null });
      return null;
    }
    return self.registration.showNotification(title, options);
  });
  event.waitUntil(Promise.all([show, badge]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/m", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          c.navigate(target).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
