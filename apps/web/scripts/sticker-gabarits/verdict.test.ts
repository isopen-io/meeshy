import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { GABARIT_MAX_BYTES, gabaritVerdict, serializeGabaritIndex, withheld } from './verdict';

const bytes = (length: number) => new Uint8Array(length).fill(7);
const fair = { lang: 'fr', name: 'answer-yes.fr', bytes: bytes(1000), ratio: 0.01, solid: 0, lossy: [], refusal: null } as const;

describe('gabaritVerdict — un film faux, trop lourd ou hors format n’est pas écrit', () => {
  test('un film juste, léger et admis est gardé', () => {
    expect(gabaritVerdict(fair).film).toEqual(fair.bytes);
  });

  test('une pièce perdue (écart plein) refuse le film et dit ce qui a été perdu', () => {
    const verdict = gabaritVerdict({ ...fair, solid: 0.02, lossy: ['clip-path'] });
    expect(verdict.film).toBeNull();
    expect(verdict.cause).toContain('clip-path');
  });

  test('au-delà de 96 Ko, le film est refusé', () => {
    expect(gabaritVerdict({ ...fair, bytes: bytes(GABARIT_MAX_BYTES + 1) }).cause).toMatch(/au-delà de 96 Ko/);
    expect(gabaritVerdict({ ...fair, bytes: bytes(GABARIT_MAX_BYTES) }).film).not.toBeNull();
  });

  test('le refus du format ouvert passe tel quel', () => {
    expect(gabaritVerdict({ ...fair, refusal: 'expression interdite' }).cause).toBe('expression interdite');
  });
});

describe('serializeGabaritIndex — le même tournage donne le même index', () => {
  test('trié par gabarit et par langue, chaque film porte son empreinte et son poids', () => {
    const film = gabaritVerdict(fair);
    const en = gabaritVerdict({ ...fair, lang: 'en', name: 'answer-yes.en' });
    const text = serializeGabaritIndex([
      { id: 'joy.b', key: 'joy-b', family: 'joy', emoji: '😀', zones: [], problems: [], variants: [{ ...film, lang: '*', name: 'joy-b.any' }] },
      { id: 'answer.yes', key: 'answer-yes', family: 'answer', emoji: '✅', zones: [], problems: [], variants: [film, en] },
    ]);
    const parsed = JSON.parse(text) as { gabarits: { id: string; variants: { lang: string; sha256: string; bytes: number }[] }[] };
    expect(parsed.gabarits.map((g) => g.id)).toEqual(['answer.yes', 'joy.b']);
    expect(parsed.gabarits[0]?.variants.map((v) => v.lang)).toEqual(['en', 'fr']);
    expect(parsed.gabarits[0]?.variants[0]?.sha256).toBe(createHash('sha256').update(fair.bytes).digest('hex'));
    expect(parsed.gabarits[0]?.variants[0]?.bytes).toBe(1000);
  });

  test('un film refusé garde sa cause, jamais d’empreinte', () => {
    const refused = gabaritVerdict({ ...fair, solid: 1 });
    const text = serializeGabaritIndex([{ id: 'joy.a', key: 'joy-a', family: 'joy', emoji: '😀', zones: [], problems: [], variants: [refused] }]);
    expect(text).toContain('"film": null');
    expect(text).not.toContain('sha256');
  });
});

describe('withheld — un gabarit à problème ne publie rien', () => {
  test('ses films juste tournés sont retenus, la cause dite ; sans problème, rien ne change', () => {
    const film = gabaritVerdict(fair);
    const entry = { id: 'time.calendarDay', key: 'time.calendarDay', family: 'time', emoji: '📅', zones: [], problems: ['valeur témoin gravée dans le PDF : « septembre »'], variants: [film] };
    expect(withheld(entry).variants[0]?.film).toBeNull();
    expect(withheld(entry).variants[0]?.cause).toMatch(/aucun film publié/);
    const clean = { ...entry, problems: [] };
    expect(withheld(clean)).toBe(clean);
  });
});
