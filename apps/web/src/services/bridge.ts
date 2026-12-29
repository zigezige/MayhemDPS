import type { BridgeClientMessage, BridgeExtensionMessage } from '@mayhemdps/shared';

const namespace = 'mayhemdps-bridge-v1';
type BridgeListener = (message: BridgeExtensionMessage) => void;
const listeners = new Set<BridgeListener>();

export function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  return randomUuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

window.addEventListener('message', (event: MessageEvent<BridgeExtensionMessage>) => {
  if (event.source !== window || event.data?.namespace !== namespace || event.data.direction !== 'to-page') return;
  for (const listener of listeners) listener(event.data);
});

export function subscribeBridge(listener: BridgeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function send(
  type: BridgeClientMessage['type'],
  payload?: Record<string, unknown>,
): string {
  const requestId = createRequestId();
  window.postMessage({ namespace, direction: 'to-extension', type, requestId, payload }, location.origin);
  return requestId;
}

export function pingExtension(): Promise<boolean> {
  return new Promise((resolve) => {
    const requestId = send('PING');
    const timeout = window.setTimeout(() => {
      unsubscribe();
      resolve(false);
    }, 900);
    const unsubscribe = subscribeBridge((message) => {
      if (message.type !== 'PONG' || message.requestId !== requestId) return;
      window.clearTimeout(timeout);
      unsubscribe();
      resolve(true);
    });
  });
}
