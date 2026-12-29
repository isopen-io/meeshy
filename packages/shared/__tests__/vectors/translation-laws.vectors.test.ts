import { describe, expect, it } from 'vitest';

import type { TranslationRequest, TranslationStage } from '../../types/translation-request.js';
import { TRANSLATION_FAILURE_CODES, TranslationRequestSchema } from '../../types/translation-request.js';
import { rememberComposeLanguage, resolveComposeLanguage, type ComposeLanguageInput } from '../../utils/compose-language-memory.js';
import { composeLanguageQuestion } from '../../utils/compose-language-question.js';
import {
  resolveTranslationDisplay,
  trackLanguageForDisplay,
  translationAction,
  translationDisplayMode,
  type TranslationActionInput,
} from '../../utils/translation-display.js';
import { resolveTranslationEngine, translationPrivacyNote, type TranslationEngineInput } from '../../utils/translation-engine.js';
import {
  TRANSLATION_REQUEST_MAX_SILENCE_MS,
  expireSilentTranslationRequest,
  isTranslationFailureFinal,
  reconcileTranslationRequest,
  translationAnnouncement,
  translationRequestKey,
  translationRequestState,
} from '../../utils/translation-request.js';
import { resolveTranslationSheet, type TranslationSheetInput } from '../../utils/translation-sheet.js';
import { runVectors } from './harness.js';

type DisplayVector = TranslationActionInput & { readonly trackLanguages: readonly string[] };

runVectors('translation-display', (input: DisplayVector) => {
  const display = resolveTranslationDisplay(input);
  return { display, action: translationAction(input), track: trackLanguageForDisplay(display, input.trackLanguages) };
});
runVectors('translation-engine', (input: TranslationEngineInput) => resolveTranslationEngine(input));
runVectors('translation-request-state', (stages: readonly TranslationStage[]) => translationRequestState(stages));
runVectors('translation-announcement', (input: Parameters<typeof translationAnnouncement>[0]) => translationAnnouncement(input));
runVectors('compose-language-question', (input: Parameters<typeof composeLanguageQuestion>[0]) => composeLanguageQuestion(input));
runVectors('compose-language-memory', (input: ComposeLanguageInput & { readonly text: string }) => {
  const resolved = resolveComposeLanguage(input);
  return { ...resolved, remembered: rememberComposeLanguage({ text: input.text, sent: resolved.language, remembered: input.remembered }) };
});
runVectors('translation-sheet', (input: TranslationSheetInput) => resolveTranslationSheet(input));

const request = (overrides: Partial<TranslationRequest> = {}): TranslationRequest => ({
  target: { kind: 'message', id: 'm1' },
  sourceLanguage: 'es',
  targetLanguage: 'fr',
  contentVersion: 'original',
  engine: 'meeshy',
  stages: [{ kind: 'text', state: 'running' }],
  state: 'running',
  failure: null,
  requestedAt: '2026-12-24T10:00:00.000Z',
  updatedAt: '2026-12-24T10:00:00.000Z',
  ...overrides,
});

describe('la demande', () => {
  it('a une clé par contenu, version et langue, quelle que soit la région', () => {
    expect(translationRequestKey(request({ targetLanguage: 'fr-CA' }))).toBe(translationRequestKey(request()));
    expect(translationRequestKey(request({ contentVersion: '2026-12-24T11:00:00.000Z' }))).not.toBe(translationRequestKey(request()));
    expect(translationRequestKey(request({ target: { kind: 'message', id: 'm1', part: 'p' } }))).not.toBe(translationRequestKey(request()));
  });

  it('refuse tout champ qui porterait un texte', () => {
    expect(TranslationRequestSchema.safeParse(request()).success).toBe(true);
    expect(TranslationRequestSchema.safeParse({ ...request(), text: 'Hola' }).success).toBe(false);
  });

  it('ne reste jamais « en cours » sans nouvelle', () => {
    const start = Date.parse(request().updatedAt);
    expect(expireSilentTranslationRequest(request(), start + TRANSLATION_REQUEST_MAX_SILENCE_MS)).toEqual(request());
    const expired = expireSilentTranslationRequest(request(), start + TRANSLATION_REQUEST_MAX_SILENCE_MS + 1);
    expect(expired).toMatchObject({ state: 'failed', failure: 'timeout', stages: [{ kind: 'text', state: 'failed', failure: 'timeout' }] });
  });

  it('garde le texte arrivé quand seule la voix se tait', () => {
    const silent = request({ stages: [{ kind: 'text', state: 'ready' }, { kind: 'voice', state: 'running' }] });
    expect(expireSilentTranslationRequest(silent, Date.parse('2026-12-24T12:00:00.000Z')).state).toBe('partial');
  });

  it('un état conclu ne redevient en cours que par une demande plus récente', () => {
    const done = request({ state: 'ready', stages: [{ kind: 'text', state: 'ready' }], updatedAt: '2026-12-24T10:01:00.000Z' });
    const late = request({ updatedAt: '2026-12-24T10:02:00.000Z' });
    expect(reconcileTranslationRequest(done, late)).toBe(done);
    const retry = request({ requestedAt: '2026-12-24T10:03:00.000Z', updatedAt: '2026-12-24T10:03:00.000Z' });
    expect(reconcileTranslationRequest(done, retry)).toBe(retry);
  });

  it('n’a que trois refus définitifs, les autres se retentent', () => {
    expect(TRANSLATION_FAILURE_CODES.filter(isTranslationFailureFinal)).toEqual(['unsupported-pair', 'not-allowed', 'content-gone']);
  });

  it('le résultat d’un ancien texte cède à la version servie', () => {
    const old = request({ state: 'ready', updatedAt: '2026-12-24T12:00:00.000Z' });
    const served = request({ contentVersion: '2026-12-24T11:00:00.000Z' });
    expect(reconcileTranslationRequest(old, served)).toBe(served);
    expect(reconcileTranslationRequest(old, null)).toBe(old);
  });
});

describe('le mode avant le contenu', () => {
  it('sans réglage, laisse la main aux règles du serveur', () => {
    expect(translationDisplayMode({})).toEqual({ mode: 'rules', reason: 'server' });
  });
});

it('la note de confidentialité nomme un seul moteur', () => {
  expect([translationPrivacyNote('device'), translationPrivacyNote('meeshy'), translationPrivacyNote(null)]).toEqual([
    'on-device',
    'meeshy-server',
    null,
  ]);
});
