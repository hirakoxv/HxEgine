// MV3 background worker: opens or focuses the visible dashboard window.
// Classic script so the same file works in Chromium service workers and Firefox backgrounds.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const dashboardUrl = () => api.runtime.getURL('src/dashboard.html');

  async function openDashboard() {
    const url = dashboardUrl();
    const tabs = await api.tabs.query({});
    const existing = tabs.find((tab) => tab.url === url);
    if (existing) {
      if (existing.windowId !== undefined) {
        await api.windows.update(existing.windowId, { focused: true });
      }
      if (existing.id !== undefined) {
        await api.tabs.update(existing.id, { active: true });
      }
      return existing.windowId;
    }
    const created = await api.windows.create({
      url,
      type: 'popup',
      width: 480,
      height: 900,
      focused: true,
    });
    return created.id;
  }

  api.action.onClicked.addListener(() => {
    openDashboard().catch((error) => console.error('HxEgine dashboard failed to open', error));
  });

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'openDashboard') return false;
    openDashboard()
      .then((windowId) => sendResponse({ ok: true, windowId }))
      .catch((error) => sendResponse({ ok: false, error: error?.message ?? String(error) }));
    return true;
  });
})();
