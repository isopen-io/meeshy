import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DATE_RAIL, dateRailFraction, dateRailIndexAt, dateRailIsShown, dateRailSections, dateRailShown, dateRailStep } from './date-rail';

type Vectors = {
  readonly defilement: {
    readonly reperes_min: number;
    readonly poignee: readonly { readonly reperes: number; readonly montre: boolean }[];
    readonly sous_le_doigt: readonly { readonly y: number; readonly hauteur: number; readonly reperes: number; readonly indice: number | null }[];
    readonly curseur: readonly { readonly indice: number; readonly reperes: number; readonly fraction: number }[];
    readonly pas: readonly { readonly indice: number | null; readonly reperes: number; readonly sens: 'suivant' | 'precedent'; readonly resultat: number | null }[];
    readonly repere_montre: readonly { readonly tire: number | null; readonly courant: number | null; readonly reperes: number; readonly montre: number | null }[];
    readonly mesures: { readonly piste: number; readonly curseur_largeur: number; readonly curseur_hauteur: number; readonly zone: number; readonly ecart_sections: number };
    readonly sections_le_long: readonly { readonly sections: readonly (string | null)[]; readonly hauteur: number; readonly attendu: readonly { readonly libelle: string; readonly fraction: number }[] }[];
  };
};

const { defilement } = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K56-MeeshyAddPanel.vectors.json', import.meta.url)), 'utf8')) as Vectors;

describe('la poignée de défilement par date, sur les vecteurs communs K56 (#24418)', () => {
  test('les mesures sont celles du kit', () => {
    const { piste, curseur_largeur, curseur_hauteur, zone, ecart_sections } = defilement.mesures;
    expect(DATE_RAIL).toMatchObject({ minMarks: defilement.reperes_min, track: piste, thumbWidth: curseur_largeur, thumbHeight: curseur_hauteur, zone, sectionGap: ecart_sections });
  });

  test('moins de deux repères : pas de poignée', () => {
    expect(defilement.poignee.map(({ reperes }) => dateRailIsShown(reperes))).toEqual(defilement.poignee.map(({ montre }) => montre));
  });

  test('le repère sous le doigt', () => {
    expect(defilement.sous_le_doigt.map(({ y, hauteur, reperes }) => dateRailIndexAt(y, hauteur, reperes))).toEqual(defilement.sous_le_doigt.map(({ indice }) => indice));
  });

  test('la place du curseur', () => {
    expect(defilement.curseur.map(({ indice, reperes }) => dateRailFraction(indice, reperes))).toEqual(defilement.curseur.map(({ fraction }) => fraction));
  });

  test('un pas mène au repère voisin, et s’arrête aux bords', () => {
    expect(defilement.pas.map(({ indice, reperes, sens }) => dateRailStep(indice, reperes, sens === 'suivant' ? 'next' : 'previous'))).toEqual(defilement.pas.map(({ resultat }) => resultat));
  });

  test('tirée, elle montre le repère tiré ; sinon celui de la liste', () => {
    expect(defilement.repere_montre.map(({ tire, courant, reperes }) => dateRailShown({ dragged: tire, current: courant, count: reperes }))).toEqual(defilement.repere_montre.map(({ montre }) => montre));
  });

  test('les années le long de la piste ne se chevauchent pas', () => {
    for (const { sections, hauteur, attendu } of defilement.sections_le_long) {
      const placed = dateRailSections(sections, hauteur);
      expect(placed.map(({ label }) => label)).toEqual(attendu.map(({ libelle }) => libelle));
      placed.forEach(({ fraction }, index) => expect(fraction).toBeCloseTo(attendu[index]?.fraction ?? Number.NaN, 3));
    }
  });
});
