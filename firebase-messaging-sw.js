/* Eunyo Archive 푸시 알림 서비스 워커 (firebase-messaging-sw.js) */
/* GitHub Pages 저장소 루트(./firebase-messaging-sw.js)에 index.html과 함께 배치하세요. */

importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

const DEFAULT_FB_CONFIG = {
  apiKey: "AIzaSyBaa3AYh9tjPz5FeZVu_18DcfjPfLANCjc",
  authDomain: "eunyo-archive.firebaseapp.com",
  projectId: "eunyo-archive",
  storageBucket: "eunyo-archive.firebasestorage.app",
  messagingSenderId: "1041451629569",
  appId: "1:1041451629569:web:07d97be8fd69ec8a35d400"
};

let pushPrefs = {
  displayMode: "preview", // "preview" | "name_only" | "hidden"
  showBadge: true,
  silentMode: false
};

try {
  if (firebase.apps.length === 0) {
    firebase.initializeApp(DEFAULT_FB_CONFIG);
  }
} catch (_) {}

self.addEventListener("message", (event) => {
  const data = event?.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "EUNYO_PUSH_PREFS" && data.prefs) {
    pushPrefs = {
      ...pushPrefs,
      ...data.prefs
    };
  }
});

function formatNotificationPayload(rawData = {}) {
  const sender = rawData.senderName || rawData.title || "상대";
  const threadName = rawData.threadTitle || rawData.channelTitle || "타래";
  const bodyText = rawData.body || rawData.text || "";
  const mode = rawData.displayMode || pushPrefs.displayMode || "preview";
  const silent = typeof rawData.silent === "boolean" ? rawData.silent : Boolean(pushPrefs.silentMode);
  const unreadCount = Number(rawData.unreadCount || 0);

  let title = `${sender} · ${threadName}`;
  let body = bodyText || "새 글이 도착했습니다.";

  if (mode === "name_only") {
    title = `${sender} · ${threadName}`;
    body = "새 글이 왔습니다";
  } else if (mode === "hidden") {
    title = "EUNYO ARCHIVE";
    body = "새 글이 도착했습니다";
  } else {
    body = bodyText ? `"${bodyText}"` : "새 글이 도착했습니다.";
  }

  return {
    title,
    body,
    silent,
    unreadCount,
    url: rawData.url || "./"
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
        ...(json.data || {}),
        ...(json.notification || {})
      };
    } catch (_) {
      payloadData = { body: event.data.text() };
    }
  }

  const formatted = formatNotificationPayload(payloadData);
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(formatted.title, {
        body: formatted.body,
        silent: formatted.silent,
        tag: payloadData.tag || "eunyo-archive-new-post",
        data: { url: formatted.url }
      }),
      applyAppBadge(formatted.unreadCount || 1)
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "./";
  event.waitUntil(
    (async () => {
      await applyAppBadge(0);
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        if ("focus" in client) {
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
