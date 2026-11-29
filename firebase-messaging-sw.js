/* Eunyo Archive 푸시 알림 서비스 워커 (firebase-messaging-sw.js) */
/* GitHub Pages 저장소 루트(./firebase-messaging-sw.js)에 index.html과 함께 배치하세요. */

// FCM도 표준 Push API로 수신합니다. SDK의 자동 알림과 중복 표시하지 않습니다.
const NEW_POST_NOTIFICATION = "Eunyo Archive 새 글 도착";
const PREFS_CACHE = "eunyo-push-prefs-v1";
const PREFS_URL = new URL("./__push_prefs__", self.registration.scope).href;

let pushPrefs = {
  displayMode: "popup", // "popup" | "topbar"
  showBadge: true,
  silentMode: false
};

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function normalizePushPrefs(input = {}) {
  return {
    displayMode: input.displayMode === "topbar" ? "topbar" : "popup",
    showBadge: input.showBadge !== false,
    silentMode: Boolean(input.silentMode)
  };
}

// 서비스 워커가 종료됐다 다시 시작돼도 기기의 설정을 유지합니다.
let prefsUpdate = (async () => {
  try {
    const response = await (await caches.open(PREFS_CACHE)).match(PREFS_URL);
    if (response) pushPrefs = normalizePushPrefs(await response.json());
  } catch (_) {}
})();

self.addEventListener("message", (event) => {
  const data = event?.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "EUNYO_PUSH_PREFS" && data.prefs) {
    prefsUpdate = prefsUpdate.then(async () => {
      pushPrefs = normalizePushPrefs(data.prefs);
      try {
        const cache = await caches.open(PREFS_CACHE);
        await cache.put(PREFS_URL, new Response(JSON.stringify(pushPrefs), {
          headers: { "Content-Type": "application/json" }
        }));
      } catch (_) {}
    });
    event.waitUntil(prefsUpdate);
  }
});

function formatNotificationPayload(rawData = {}) {
  const count = Number(rawData.unreadCount);
  let url = self.registration.scope;
  try {
    const candidate = new URL(rawData.url || "./", self.registration.scope);
    if (candidate.origin === self.location.origin) url = candidate.href;
  } catch (_) {}
  return {
    title: NEW_POST_NOTIFICATION,
    body: typeof rawData.body === "string" ? rawData.body : "",
    silent: pushPrefs.silentMode,
    renotify: pushPrefs.displayMode === "popup",
    requireInteraction: pushPrefs.displayMode === "popup",
    unreadCount: Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 1,
    url
  };
}

async function applyAppBadge(unreadCount) {
  const showBadge = pushPrefs.showBadge !== false;
  try {
    if (showBadge && unreadCount > 0 && typeof self.navigator?.setAppBadge === "function") {
      await self.navigator.setAppBadge(unreadCount);
    } else if ((!showBadge || unreadCount === 0) && typeof self.navigator?.clearAppBadge === "function") {
      await self.navigator.clearAppBadge();
    }
  } catch (_) {}
}

self.addEventListener("push", (event) => {
  let payloadData = {};
  if (event.data) {
    try {
      const json = event.data.json();
      payloadData = {
        ...json,
        ...(json.data || {}),
        ...(json.notification || {})
      };
    } catch (_) {
      payloadData = { body: event.data.text() };
    }
  }

  event.waitUntil(
    (async () => {
      await prefsUpdate;
      const formatted = formatNotificationPayload(payloadData);
      await Promise.all([
        self.registration.showNotification(formatted.title, {
          body: formatted.body,
          silent: formatted.silent,
          renotify: formatted.renotify,
          requireInteraction: formatted.requireInteraction,
          tag: "eunyo-archive-" + Date.now(),
          data: { url: formatted.url }
        }),
        applyAppBadge(formatted.unreadCount)
      ]);
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let targetUrl = self.registration.scope;
  try {
    const candidate = new URL(event.notification?.data?.url || "./", self.registration.scope);
    if (candidate.origin === self.location.origin) targetUrl = candidate.href;
  } catch (_) {}
  event.waitUntil(
    (async () => {
      await prefsUpdate;
      await applyAppBadge(0);
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        if (client.url.startsWith(self.registration.scope) && "focus" in client) {
          await client.focus();
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
