import { beforeAll, describe, expect, test } from 'bun:test';

import { loadCommunitySettingsCatalog } from '@/lib/i18n-community-settings-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES as INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { noticeOfSave, noticeText } from './settings-notice';

/**
 * CE QUE L'ÉCRAN DES RÉGLAGES DIT APRÈS « ENREGISTRER » (#22208) — un geste
 * plus gros que le plafond (passer en privée fait entrer les occupants des
 * salons) dit le plafond SERVI, dans la langue du lecteur, et ne propose pas
 * de réessayer ; le budget épuisé dit qu'il faudra réessayer plus tard.
 */

beforeAll(async () => {
  await Promise.all(INTERFACE_LANGUAGES.map((language) => loadCommunitySettingsCatalog(language)));
});

describe('noticeOfSave', () => {
  test('un geste plus gros que le plafond se dit avec le plafond servi, formaté dans la langue, sans réessai', () => {
    const notice = noticeOfSave({ status: 'tooMany', limit: 1200 });
    expect(notice).toMatchObject({ key: 'community.settings.error.tooMany', tone: 'alert', field: null });
    if (notice === null) throw new Error('unreachable');
    expect(noticeText('fr', notice)).toBe(`Au plus ${new Intl.NumberFormat('fr').format(1200)} personnes peuvent entrer d’un coup dans une communauté.`);
    expect(noticeText('en', notice)).toBe('At most 1,200 people can join a community in one go.');
    expect(noticeText('fr', notice)).not.toContain('Réessayez');
  });

  test('chaque langue porte le plafond, jamais le jeton brut', () => {
    const notice = noticeOfSave({ status: 'tooMany', limit: 30 });
    if (notice === null) throw new Error('unreachable');
    for (const language of INTERFACE_LANGUAGES) {
      const text = noticeText(language, notice);
      expect(text).not.toContain('{limit}');
      expect(text).toMatch(/30|٣٠/);
    }
  });

  test('le budget épuisé se dit pour lui-même', () => {
    const notice = noticeOfSave({ status: 'throttled' });
    if (notice === null) throw new Error('unreachable');
    expect(notice).toMatchObject({ key: 'community.settings.error.throttled', tone: 'alert' });
    expect(noticeText('fr', notice)).toBe('Trop d’ajouts pour l’instant. Réessayez plus tard.');
  });

  test('les autres verdicts gardent leur texte', () => {
    const notice = noticeOfSave({ status: 'error' });
    if (notice === null) throw new Error('unreachable');
    expect(noticeText('fr', notice)).toBe('Échec. Réessayez.');
    expect(noticeOfSave({ status: 'unchanged' })).toBeNull();
  });
});
