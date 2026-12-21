import { describe, expect, test } from 'bun:test';

import { createCallPreviewConsentStore, INITIAL_PREVIEW_CONSENT } from './call-preview-consent';

const memoryStorage = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('le consentement de l’aperçu, par (compte, correspondant)', () => {
  test('un contact jamais appelé : micro coupé, caméra activée', () => {
    expect(createCallPreviewConsentStore(memoryStorage()).consent('me', 'peer')).toEqual({ sendsAudio: false, sendsVideo: true });
  });

  test('le choix est relu, y compris par un nouveau magasin sur le même stockage', () => {
    const storage = memoryStorage();
    createCallPreviewConsentStore(storage).remember({ sendsAudio: true, sendsVideo: false }, 'me', 'peer');
    expect(createCallPreviewConsentStore(storage).consent('me', 'peer')).toEqual({ sendsAudio: true, sendsVideo: false });
  });

  test('un autre compte, ou un autre correspondant, retrouve le défaut', () => {
    const store = createCallPreviewConsentStore(memoryStorage());
    store.remember({ sendsAudio: true, sendsVideo: false }, 'me', 'peer');
    expect(store.consent('other', 'peer')).toEqual(INITIAL_PREVIEW_CONSENT);
    expect(store.consent('me', 'someone')).toEqual(INITIAL_PREVIEW_CONSENT);
  });

  test('un stockage corrompu rend le défaut, un stockage absent garde la session', () => {
    const storage = memoryStorage();
    storage.setItem('meeshy.call.previewConsents', '{nope');
    expect(createCallPreviewConsentStore(storage).consent('me', 'peer')).toEqual(INITIAL_PREVIEW_CONSENT);
    const bare = createCallPreviewConsentStore(null);
    bare.remember({ sendsAudio: true, sendsVideo: true }, 'me', 'peer');
    expect(bare.consent('me', 'peer')).toEqual({ sendsAudio: true, sendsVideo: true });
  });
});
