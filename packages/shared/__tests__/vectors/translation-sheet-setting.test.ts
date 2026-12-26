import { describe, expect, it } from 'vitest';

import type { TranslationEngineDecision } from '../../utils/translation-engine.js';
import {
  resolveTranslationSheet,
  type TranslationSheetInput,
  type TranslationSheetSetting,
  type TranslationSheetSettingContext,
} from '../../utils/translation-sheet.js';
import { loadVectors } from './harness.js';

type Hosted = TranslationSheetInput & { readonly setting: TranslationSheetSettingContext };

const hosted = loadVectors<TranslationSheetInput>('translation-sheet')
  .map((vector) => vector.input)
  .filter((input): input is Hosted => input.setting != null);

const rowOf = (input: TranslationSheetInput): TranslationSheetSetting | null => resolveTranslationSheet(input).setting;

const shown = hosted.flatMap((input) => {
  const row = rowOf(input);
  return row === null ? [] : [{ input, row }];
});

const ENGINES: readonly TranslationEngineDecision[] = [
  { use: 'available' },
  { use: 'device', asksDownload: false, keepsResult: false },
  { use: 'device', asksDownload: true, keepsResult: true },
  { use: 'meeshy' },
  { use: 'none', reason: 'deleted' },
  { use: 'none', reason: 'protected' },
  { use: 'none', reason: 'encrypted' },
  { use: 'none', reason: 'offline' },
];

const toggled = (context: TranslationSheetSettingContext, row: TranslationSheetSetting): TranslationSheetSettingContext =>
  context.scope === 'conversation' ? { ...context, conversationDisplay: row.writes } : { ...context, accountDisplay: row.writes };

describe('la rangée de réglage de la feuille (#26428)', () => {
  it('se prouve sur assez de cas pour ne jamais être verte à vide', () => {
    expect(hosted.length).toBeGreaterThanOrEqual(30);
    expect(shown.length).toBeGreaterThanOrEqual(20);
  });

  it('n’a que six formes, dont aucune n’écrit l’état qu’elle montre déjà', () => {
    expect([...new Set(shown.map(({ row }) => `${row.scope} ${row.isOn ? 'allumée' : 'éteinte'} écrit ${row.writes}`))].sort()).toEqual([
      'account allumée écrit original',
      'account éteinte écrit translated',
      'conversation allumée écrit inherit',
      'conversation allumée écrit original',
      'conversation éteinte écrit inherit',
      'conversation éteinte écrit translated',
    ]);
  });

  it('ne change rien d’autre à la feuille', () => {
    hosted.forEach((input) => {
      expect({ ...resolveTranslationSheet(input), setting: null }).toEqual(resolveTranslationSheet({ ...input, setting: null }));
    });
  });

  it('a la portée que l’hôte déclare', () => {
    shown.forEach(({ input, row }) => expect(row.scope).toBe(input.setting.scope));
  });

  it('écrit ce qui donne l’état inverse', () => {
    shown.forEach(({ input, row }) => {
      const after = rowOf({ ...input, setting: toggled(input.setting, row) });
      expect(after?.isOn ?? false).toBe(!row.isOn);
    });
  });

  it('n’écrit une valeur propre à la conversation que si hériter ne suffit pas', () => {
    shown.forEach(({ input, row }) => {
      if (input.setting.scope !== 'conversation' || row.writes === 'inherit') return;
      const inherited = rowOf({ ...input, engine: { use: 'meeshy' }, setting: { ...input.setting, conversationDisplay: 'inherit' } });
      expect(inherited?.isOn).toBe(row.isOn);
    });
  });

  it('ne dépend du moteur que pour retirer la rangée ÉTEINTE d’une conversation chiffrée sans appareil capable', () => {
    hosted.forEach((input) => {
      const reference = rowOf({ ...input, engine: { use: 'meeshy' } });
      ENGINES.forEach((engine) => {
        const isMute = engine.use === 'none' && engine.reason === 'encrypted' && reference?.scope === 'conversation' && !reference.isOn;
        expect(rowOf({ ...input, engine })).toEqual(isMute ? null : reference);
      });
    });
  });
});
