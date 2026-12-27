import type { KernelOpaqueRequest } from './kernel-opaque';
import { opaqueEngine } from './opaque-engine';
import { answerOpaque } from './opaque-port';

addEventListener('message', (event: MessageEvent<KernelOpaqueRequest>) => {
  void answerOpaque(opaqueEngine, event.data).then((reply) => postMessage(reply));
});
