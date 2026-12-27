import { beforeEach, describe, expect, test } from 'bun:test';

import { message, minutesAgo } from '@/lib/api/fixtures-base';
import type { Message, MessageTranslation } from '@/lib/api/types';

import { deviceTranslationWanted } from './device-translation-request';

/**
 * « TRADUIRE SUR L'APPAREIL » NE S'OFFRE QUE SI LA FILE TRADUIRAIT (#11372,
 * contre-vérification) — le verdict du menu et la file de l'appareil lisent
 * la MÊME loi (`deviceTranslationTarget`, sur ce que `offeredMessagesOf`
 * confie) : sans quoi le menu offre un geste que la file saute en silence, et
 * l'annonce « Traduction demandée » ment.
 *
 * Le prédicat Opus-MT qui dit ce que l'appareil sait traduire ne voyage plus
 * avec le chunk du fil (#24667) : il se charge à la demande, au repos.
 * `deviceTranslationWanted` vaut `false` tant qu'il n'est pas là — jamais un
 * « oui » prématuré — puis la loi d'avant, inchangée. `loadDeviceTranslationSupport`
 * et `resetDeviceTranslationSupportForTests` sont le chargeur et son témoin :
 * ils n'existent pas encore, c'est le comportement à livrer.
 */

const row = (overrides: Partial<Message> = {}): Message =>
  message({
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-other',
    content: 'See you tomorrow',
    originalLanguage: 'en',
    translations: [],
    createdAt: minutesAgo(5),
    ...overrides,
  });

const reader = (languages: readonly string[], conversationEncryptionMode: string | null = 'e2ee') => ({
  viewerId: 'u-viewer',
  languages,
  conversationEncryptionMode,
});

const translationTo = (targetLanguage: string): MessageTranslation => ({
  id: `t-${targetLanguage}`,
  messageId: 'm-1',
  sourceLanguage: 'en',
  targetLanguage,
  translatedContent: 'À demain',
  translationModel: 'basic',
  createdAt: minutesAgo(4),
});

type SupportImporter = () => Promise<{ readonly opusMtSupports: (source: string, target: string) => boolean }>;
type SupportLoader = (importer?: SupportImporter) => Promise<void>;

async function supportModule(): Promise<{ readonly loadDeviceTranslationSupport?: unknown; readonly resetDeviceTranslationSupportForTests?: unknown }> {
  return (await import('./device-translation-request')) as unknown as {
    readonly loadDeviceTranslationSupport?: unknown;
    readonly resetDeviceTranslationSupportForTests?: unknown;
  };
}

async function resetSupport(): Promise<void> {
  const mod = await supportModule();
  expect(typeof mod.resetDeviceTranslationSupportForTests).toBe('function');
  (mod.resetDeviceTranslationSupportForTests as () => void)();
}

async function loadSupport(importer?: SupportImporter): Promise<void> {
  const mod = await supportModule();
  expect(typeof mod.loadDeviceTranslationSupport).toBe('function');
  await (mod.loadDeviceTranslationSupport as SupportLoader)(importer);
}

describe('avant le chargement du prédicat Opus-MT (#24667)', () => {
  beforeEach(resetSupport);

  test('une paire que l’appareil sait traduire vaut « non » tant que le prédicat n’est pas là', () => {
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(false);
  });

  test('les paires directes et celles qui passent par l’anglais valent « non » avant chargement', () => {
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['es']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'de' }), reader(['fr']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['it']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'de' }), reader(['ar']))).toBe(false);
  });

  test('un simple appel ne charge pas le prédicat : après un tour de boucle, toujours « non »', async () => {
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(false);
  });
});

describe('deviceTranslationWanted — la loi de la file, prédicat chargé (#24667)', () => {
  beforeEach(async () => {
    await resetSupport();
    await loadSupport();
  });

  test('une langue étrangère, que l’appareil sait traduire vers le rang 1 : vrai', () => {
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(true);
  });

  test('une langue d’origine INCONNUE : faux — la file ne traduit pas une source qu’on ignore', () => {
    expect(deviceTranslationWanted(Object.assign(row(), { originalLanguage: null }), reader(['fr']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: '' }), reader(['fr']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: '  ' }), reader(['fr']))).toBe(false);
  });

  test('un message déjà dans la langue du rang 1 : faux', () => {
    expect(deviceTranslationWanted(row({ content: 'À demain', originalLanguage: 'fr' }), reader(['fr', 'en']))).toBe(false);
    expect(deviceTranslationWanted(row({ content: 'À demain', originalLanguage: 'fr-FR' }), reader(['fr']))).toBe(false);
  });

  test('le rang 1 déjà servi par une traduction : faux — rien de plus haut à calculer', () => {
    expect(deviceTranslationWanted(row({ translations: [translationTo('fr')] }), reader(['fr']))).toBe(false);
  });

  test('une paire que l’appareil ne sait pas traduire est sautée, comme la file la saute', () => {
    expect(deviceTranslationWanted(row(), reader(['ln']))).toBe(false);
    expect(deviceTranslationWanted(row(), reader(['ln', 'fr']))).toBe(true);
  });

  test('les paires directes Opus-MT sont offertes, dans les deux sens', () => {
    for (const pair of ['fr>es', 'es>fr', 'fr>de', 'de>fr', 'es>de', 'de>es', 'it>fr', 'es>it', 'it>es'] as const) {
      const [source = '', target = ''] = pair.split('>');
      expect(deviceTranslationWanted(row({ originalLanguage: source }), reader([target]))).toBe(true);
    }
  });

  test('les paires sans modèle direct passent par l’anglais et restent offertes', () => {
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['it']))).toBe(true);
    expect(deviceTranslationWanted(row({ originalLanguage: 'de' }), reader(['ar']))).toBe(true);
    expect(deviceTranslationWanted(row({ originalLanguage: 'pt' }), reader(['ar']))).toBe(true);
    expect(deviceTranslationWanted(row({ originalLanguage: 'ar' }), reader(['fr']))).toBe(true);
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['pt']))).toBe(true);
  });

  test('une langue hors des sept Opus-MT n’est jamais offerte, dans aucun sens', () => {
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['sw']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'ff' }), reader(['en']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'en' }), reader(['ewo']))).toBe(false);
    expect(deviceTranslationWanted(row({ originalLanguage: 'fr' }), reader(['fr']))).toBe(false);
  });

  test('le mien, un message vide ou chiffré sans clair ici : faux', () => {
    expect(deviceTranslationWanted(row({ senderId: 'u-viewer' }), reader(['fr']))).toBe(false);
    expect(deviceTranslationWanted(row({ content: '   ' }), reader(['fr']))).toBe(false);
    expect(deviceTranslationWanted(row({ isEncrypted: true, encryptionMode: 'e2ee' }), reader(['fr']))).toBe(false);
  });

  test('sans Prisme, rien à servir : faux', () => {
    expect(deviceTranslationWanted(row(), reader([]))).toBe(false);
  });
});

describe('le chargeur du prédicat Opus-MT (#24667)', () => {
  beforeEach(resetSupport);

  test('un import() en échec ne rejette pas, laisse « non », et le chargement suivant retente', async () => {
    let calls = 0;
    await loadSupport(() => {
      calls += 1;
      return Promise.reject(new Error('chunk absent'));
    });
    expect(calls).toBe(1);
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(false);
    await loadSupport();
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(true);
  });

  test('chargé une fois, le prédicat est gardé : un second chargement ne recharge pas le chunk', async () => {
    let calls = 0;
    const counting: SupportImporter = async () => {
      calls += 1;
      return import('@/lib/device-translation/opus-mt-routes');
    };
    await loadSupport(counting);
    await loadSupport(counting);
    expect(calls).toBe(1);
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(true);
    await loadSupport(() => Promise.reject(new Error('chunk absent')));
    expect(deviceTranslationWanted(row(), reader(['fr']))).toBe(true);
  });
});
