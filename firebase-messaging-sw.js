/* Eunyo Archive 푸시 알림 서비스 워커 (firebase-messaging-sw.js) */
/* GitHub Pages 저장소 루트(./firebase-messaging-sw.js)에 index.html과 함께 배치하세요. */

// FCM도 표준 Push API로 수신합니다. SDK의 자동 알림과 중복 표시하지 않습니다.
const NEW_POST_NOTIFICATION = "Eunyo Archive 새 글 도착";
const PREFS_CACHE = "eunyo-push-prefs-v1";
const PREFS_URL = new URL("./__push_prefs__", self.registration.scope).href;
const UNREAD_CACHE = "eunyo-push-unread-v1";
const UNREAD_URL = new URL("./__unread_count__", self.registration.scope).href;

// popup: 팝업 알림 / showBadge: 앱 아이콘 배지 / silentMode: 무음
let pushPrefs = {
  popup: true,
  showBadge: true,
  silentMode: false
};

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function normalizePushPrefs(input = {}) {
  return {
    popup: input.popup !== false,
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

// ---- 안 읽은 알림 개수(앱 아이콘 배지용) ----
async function readUnread() {
  try {
    const response = await (await caches.open(UNREAD_CACHE)).match(UNREAD_URL);
    if (response) {
      const json = await response.json();
      return Math.max(0, Math.floor(Number(json.count) || 0));
    }
  } catch (_) {}
  return 0;
}

async function writeUnread(count) {
  try {
    const cache = await caches.open(UNREAD_CACHE);
    await cache.put(UNREAD_URL, new Response(JSON.stringify({ count }), {
      headers: { "Content-Type": "application/json" }
    }));
  } catch (_) {}
}

// 푸시가 연달아 와도 개수가 꼬이지 않도록 순서대로 처리합니다.
let unreadChain = Promise.resolve();

// 앱이 닫혀 있을 때 새 메시지가 오면 그 개수만큼 올립니다.
function addUnread(amount) {
  const next = unreadChain.then(async () => {
    const count = (await readUnread()) + amount;
    await writeUnread(count);
    return count;
  });
  unreadChain = next.catch(() => {});
  return next;
}

// 사이트가 열려 있을 때는 사이트가 계산한 실제 '안 읽은 메시지 수'로 맞춥니다.
function setUnread(count) {
  const next = unreadChain.then(async () => {
    await writeUnread(count);
    return count;
  });
  unreadChain = next.catch(() => {});
  return next;
}

async function applyAppBadge(unreadCount) {
  try {
    if (unreadCount > 0 && typeof self.navigator?.setAppBadge === "function") {
      await self.navigator.setAppBadge(unreadCount);
    } else if (unreadCount === 0 && typeof self.navigator?.clearAppBadge === "function") {
      await self.navigator.clearAppBadge();
    }
  } catch (_) {}
}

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
      if (!pushPrefs.showBadge) {
        await setUnread(0);
        await applyAppBadge(0);
      } else {
        await applyAppBadge(await readUnread());
      }
    });
    event.waitUntil(prefsUpdate);
    return;
  }

  // 사이트가 계산한 안 읽은 메시지 수로 맞춥니다. (쌓인 알림은 그대로 둡니다)
  if (data.type === "EUNYO_SET_UNREAD") {
    const count = Math.max(0, Math.floor(Number(data.count) || 0));
    event.waitUntil((async () => {
      await prefsUpdate;
      await setUnread(count);
      await applyAppBadge(pushPrefs.showBadge !== false ? count : 0);
    })());
  }
});

function resolveTargetUrl(rawData = {}) {
  let url = self.registration.scope;
  try {
    const candidate = new URL(rawData.url || "./", self.registration.scope);
    if (candidate.origin === self.location.origin) url = candidate.href;
  } catch (_) {}
  return url;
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
      const popup = pushPrefs.popup !== false;
      const showBadge = pushPrefs.showBadge !== false;

      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const appVisible = clientList.some((c) => c.visibilityState === "visible");

      const tag = `eunyo-archive-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const options = {
        body: typeof payloadData.body === "string" ? payloadData.body : "",
        tag,
        // 무음 설정이거나 팝업을 끈 경우엔 소리·진동 없음
        silent: !popup || pushPrefs.silentMode,
        requireInteraction: popup,
        data: { url: resolveTargetUrl(payloadData) }
      };
      if (popup && !pushPrefs.silentMode) options.vibrate = [200, 100, 200];

      // 브라우저 규칙상 푸시를 받으면 알림을 한 번은 띄워야 합니다.
      // 팝업을 꺼 둔 기기는 띄우자마자 닫아서 보이지 않게 합니다.
      await self.registration.showNotification(NEW_POST_NOTIFICATION, options);
      if (!popup) {
        try {
          const shown = await self.registration.getNotifications({ tag });
          shown.forEach((n) => n.close());
        } catch (_) {}
      }

      // 배지: 사이트를 보고 있는 중에는 사이트가 직접 계산하므로 올리지 않는다.
      // 앱 밖에 있을 때 받은 새 메시지만 개수만큼 더한다.
      if (!appVisible && showBadge) {
        const added = Math.max(1, Math.floor(Number(payloadData.count) || 1));
        const count = await addUnread(added);
        await applyAppBadge(count);
      }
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
