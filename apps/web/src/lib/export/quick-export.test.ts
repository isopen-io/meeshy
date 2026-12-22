import { describe, expect, test } from 'bun:test';

import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from './message-card-format';
import { withQuickExport } from './quick-export';

const storageWith = (value: string | null) => () => ({ getItem: (key: string) => (key === MESSAGE_CARD_FORMAT_KEY ? value : null) });

describe('« Imager rapide » n’existe qu’avec un format par défaut (#21836, #25596) — `MessageCardExportMenu.hasDefaultFormat`', () => {
  test('avec un format par défaut, la demande part en mode rapide', async () => {
    expect(await withQuickExport({ key: 'c1' }, storageWith(JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT)))).toEqual({ key: 'c1', quick: true });
  });

  test('sans format par défaut, la demande ouvre l’atelier comme le toucher', async () => {
    expect(await withQuickExport({ key: 'c1' }, storageWith(null))).toEqual({ key: 'c1' });
  });

  test('un format illisible vaut absence de format', async () => {
    expect(await withQuickExport({ key: 'c1' }, storageWith('{pas du json'))).toEqual({ key: 'c1' });
  });
});
