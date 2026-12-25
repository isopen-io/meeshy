import type { ZmqTranslationClient } from '../../ZmqTranslationClient';

/** Pour les suites qui remplacent les sockets : le traducteur y répond aux pings, comme en vrai. */
export const keepTranslatorAlive = (client: ZmqTranslationClient): void => {
  setInterval(() => client['pulse'].heard(), 15_000).unref?.();
};
