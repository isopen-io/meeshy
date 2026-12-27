import { describe, expect, test } from 'bun:test';

import type { FeedbackPill } from '../view/feedback-pill';

import { createTranslationAnnouncer, type TranslationAnnouncerPorts } from './announcer';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

const entry = (over: { readonly id?: string; readonly state?: 'ready' | 'partial' | 'failed'; readonly failure?: 'timeout' | 'content-gone' } = {}): TranslationEntry => ({
  request: {
    target: { kind: 'message', id: over.id ?? 'm1' },
    sourceLanguage: 'fr',
    targetLanguage: 'en',
    contentVersion: 'v1',
    engine: 'meeshy',
    stages: [{ kind: 'text', state: 'ready' }],
    state: over.state ?? 'ready',
    failure: over.failure ?? null,
    requestedAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:05.000Z',
  },
  place: { kind: 'message', conversationId: 'c1', messageId: over.id ?? 'm1' },
  isAnnounced: true,
  isUnsent: false,
});

const setup = (over: Partial<TranslationAnnouncerPorts> = {}) => {
  const shown: FeedbackPill[] = [];
  const scheduled: (() => void)[] = [];
  const opened: string[] = [];
  const announce = createTranslationAnnouncer({
    isVisible: () => false,
    isProtected: () => false,
    say: (key) => (key.includes('.many') ? `${key} {count}` : `${key} {language}`),
    languageName: () => 'anglais',
    formatCount: String,
    openContent: () => () => void opened.push('content'),
    openSheet: () => () => void opened.push('sheet'),
    show: (pill) => void shown.push(pill),
    schedule: (run) => void scheduled.push(run),
    ...over,
  });
  return { announce, shown, opened, flush: () => scheduled.splice(0).forEach((run) => run()) };
};

describe('La pilule d’une traduction terminée (#26314)', () => {
  test('prête : verte, elle nomme la langue et ouvre le contenu', () => {
    const { announce, shown, opened, flush } = setup();
    announce(entry());
    flush();
    shown[0]?.action?.run();
    expect(shown[0]).toMatchObject({ kind: 'success', message: 'translation_sheet.pill.ready anglais' });
    expect(opened).toEqual(['content']);
  });

  test('échouée : rouge, elle ouvre la feuille', () => {
    const { announce, shown, opened, flush } = setup();
    announce(entry({ state: 'failed', failure: 'timeout' }));
    flush();
    shown[0]?.action?.run();
    expect(shown[0]?.kind).toBe('error');
    expect(opened).toEqual(['sheet']);
  });

  test('en partie : orange', () => {
    const { announce, shown, flush } = setup();
    announce(entry({ state: 'partial', failure: 'timeout' }));
    flush();
    expect(shown[0]?.kind).toBe('warning');
  });

  const silent: Readonly<Record<string, { readonly ports?: Partial<TranslationAnnouncerPorts>; readonly done: TranslationEntry }>> = {
    'le contenu est sous les yeux': { ports: { isVisible: () => true }, done: entry() },
    'le contenu s’est fermé': { ports: { isProtected: () => true }, done: entry() },
    'le contenu a disparu': { done: entry({ state: 'failed', failure: 'content-gone' }) },
  };
  Object.entries(silent).forEach(([reason, { ports = {}, done }]) =>
    test(`muette quand ${reason}`, () => {
      const { announce, shown, flush } = setup(ports);
      announce(done);
      flush();
      expect(shown).toEqual([]);
    }),
  );

  test('plusieurs à la fois font une seule pilule', () => {
    const { announce, shown, flush } = setup();
    announce(entry({ id: 'a' }));
    announce(entry({ id: 'b' }));
    announce(entry({ id: 'c' }));
    flush();
    expect(shown.map((pill) => pill.message)).toEqual(['translation_sheet.pill.manyReady 3']);
  });

  test('sans endroit connu, elle annonce sans promettre de geste', () => {
    const { announce, shown, flush } = setup({ openContent: () => null });
    announce(entry());
    flush();
    expect(shown[0]?.action).toBeUndefined();
  });
});
