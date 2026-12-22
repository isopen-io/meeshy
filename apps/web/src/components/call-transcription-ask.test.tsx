import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { CallPlaque } from '@/lib/calls/call-plaque';
import { askTranscription, callTranscriptionAskStore } from '@/lib/calls/call-transcription-ask';
import { TRANSCRIPTION_PERMISSION_PLAQUE_ID } from '@/lib/calls/call-transcription-permission';
import { loadCallControlsCatalog, translateCallControls } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallControlFeedback } from './call-control-overlays';

/** #24380 — la demande de transcrire MA voix se pose dans la plaque, dans la langue du lecteur, en sept langues. */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];

beforeAll(async () => {
  await Promise.all(LANGUAGES.map((language) => loadCallControlsCatalog(language)));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => callTranscriptionAskStore.setState({ ask: null }));

const mount = (language: InterfaceLanguage, live: boolean) => {
  const posted: Array<{ readonly plaque: CallPlaque; readonly answer?: ((accepted: boolean) => void) | undefined }> = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<CallControlFeedback language={language} nameOf={() => null} live={live} post={(plaque, answer) => void posted.push({ plaque, answer })} />));
  return { posted, done: () => { act(() => root.unmount()); host.remove(); } };
};

describe('la demande de transcrire ma voix passe par la plaque (#24380)', () => {
  test('dans chaque langue : le texte du pair, « Transcrire » et « Pas maintenant »', () => {
    for (const language of LANGUAGES) {
      const view = mount(language, true);
      act(() => askTranscription(() => undefined));
      const plaque = view.posted[0]?.plaque;
      expect(plaque?.id).toBe(TRANSCRIPTION_PERMISSION_PLAQUE_ID);
      expect(plaque?.text).toBe(translateCallControls(language, 'callControls.transcription.permission.peer'));
      expect(plaque?.symbol).toBe('captions.bubble');
      expect(plaque?.what).toEqual({ kind: 'request', accept: translateCallControls(language, 'callControls.transcription.permission.accept'), decline: translateCallControls(language, 'callControls.transcription.permission.decline') });
      view.done();
    }
  });

  test('la réponse du lecteur remonte au contrôleur, une fois, et la demande est consommée', () => {
    const view = mount('fr', true);
    const answers: boolean[] = [];
    act(() => askTranscription((accepted) => void answers.push(accepted)));
    view.posted[0]?.answer?.(true);
    expect(answers).toEqual([true]);
    expect(callTranscriptionAskStore.getState().ask).toBeNull();
    expect(view.posted).toHaveLength(1);
    view.done();
  });

  test('hors d’un appel en cours, rien n’est posé', () => {
    const view = mount('fr', false);
    act(() => askTranscription(() => undefined));
    expect(view.posted).toHaveLength(0);
    view.done();
  });
});
