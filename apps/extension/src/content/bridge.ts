(() => {
  const namespace = 'mayhemdps-bridge-v1';

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.data?.namespace !== namespace || event.data.direction !== 'to-extension') return;
    chrome.runtime.sendMessage(event.data).catch(() => undefined);
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.namespace !== namespace) return;
    window.postMessage({ ...message, direction: 'to-page' }, location.origin);
  });

  window.postMessage({ namespace, direction: 'to-page', type: 'EXTENSION_READY' }, location.origin);
})();
