export {};

const statusElement = document.querySelector<HTMLElement>('#status');
const wegameButton = document.querySelector<HTMLButtonElement>('#wegame');
const webButton = document.querySelector<HTMLButtonElement>('#web');

if (statusElement) {
  chrome.runtime.sendMessage({
    namespace: 'mayhemdps-bridge-v1',
    type: 'CHECK_WEGAME_LOGIN',
    requestId: crypto.randomUUID(),
  }).then((result: { payload?: { loggedIn?: boolean } }) => {
    statusElement.textContent = result.payload?.loggedIn
      ? 'WeGame 已登录，可以开始同步。'
      : '请先登录 WeGame 后再同步。';
  }).catch(() => {
    statusElement.textContent = '无法检测 WeGame 登录状态。';
  });
}

wegameButton?.addEventListener('click', () => {
  void chrome.tabs.create({ url: 'https://www.wegame.com.cn' });
});

webButton?.addEventListener('click', () => {
  void chrome.tabs.create({ url: 'http://localhost:5173' });
});
