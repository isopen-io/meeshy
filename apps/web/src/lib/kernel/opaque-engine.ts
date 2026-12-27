import * as opaque from '@serenity-kit/opaque';

import { decodeBase64Url, type Bytes } from './bytes';
import { KERNEL_OPAQUE_IDENTIFIERS, KERNEL_OPAQUE_STRETCHING, type KernelOpaque } from './kernel-opaque';

/** Le seul module qui nomme la bibliothèque : `opaque-worker.ts` et les témoins l'importent, jamais la page. */
const SETTINGS = { identifiers: KERNEL_OPAQUE_IDENTIFIERS, keyStretching: KERNEL_OPAQUE_STRETCHING } as const;

const EXPORT_KEY_SIZE = 64;

/** Réponse de crédential (192) et d'échange de clés (128), Ristretto255 et SHA-512 (RFC 9807 § 6.3, § 6.4). La bibliothèque ignore ce qui suit. */
const LOGIN_RESPONSE_SIZE = 320;

function exportKeyOf(text: string): Bytes {
  const key = decodeBase64Url(text);
  if (key === null || key.length !== EXPORT_KEY_SIZE) throw new Error('kernel opaque: export key');
  return key;
}

export const opaqueEngine: KernelOpaque = {
  async startRegistration(code) {
    await opaque.ready;
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: code });
    return { state: clientRegistrationState, request: registrationRequest };
  },
  async finishRegistration(code, state, response) {
    await opaque.ready;
    const done = opaque.client.finishRegistration({ password: code, clientRegistrationState: state, registrationResponse: response, ...SETTINGS });
    return { record: done.registrationRecord, exportKey: exportKeyOf(done.exportKey) };
  },
  async startLogin(code) {
    await opaque.ready;
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: code });
    return { state: clientLoginState, request: startLoginRequest };
  },
  async finishLogin(code, state, response) {
    if (decodeBase64Url(response)?.length !== LOGIN_RESPONSE_SIZE) throw new Error('kernel opaque: login response');
    await opaque.ready;
    const done = opaque.client.finishLogin({ password: code, clientLoginState: state, loginResponse: response, ...SETTINGS });
    return done === undefined ? null : { finishRequest: done.finishLoginRequest, exportKey: exportKeyOf(done.exportKey) };
  },
  close: () => undefined,
};
