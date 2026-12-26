/**
 * `allowedCountries` est de nouveau une loi d'admission — AVEC son résolveur (#19503).
 *
 * #4167 avait retiré le champ de `admitLinkEntry()` faute de base GeoIP, et
 * #4354 avait gardé son absence. La base locale est en place (#9609) : le
 * champ revient donc dans la loi, lu sur l'IP attestée, et une base absente
 * refuse (fail-closed) au lieu d'admettre en silence.
 *
 * Cette garde ferme le retour en arrière symétrique : quelqu'un retire le
 * contrôle de la loi en gardant le champ à la création, et l'écran redevient
 * crédible pendant que rien n'est filtré.
 *
 * ## Ce qu'elle mesure, et ce qu'elle ne mesure pas
 *
 * Elle vérifie la PRÉSENCE du nom et du refus dans `linkAdmission.ts` hors
 * commentaires — les commentaires ont le droit de porter l'histoire de la
 * décision. Elle ne vérifie pas le comportement : ce sont les témoins
 * d'`admitLinkEntry` qui le font, sur les deux identités.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const LOI = join(__dirname, '../../services/conversations/linkAdmission.ts');

function sansCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

describe('Le filtre par pays est appliqué, avec son résolveur (#19503)', () => {
  const source = readFileSync(LOI, 'utf8');
  const code = sansCommentaires(source);

  it('lit bien la loi d\'admission — sinon la présence ne prouverait rien', () => {
    expect(code).toContain('allowedIpRanges');
  });

  it('`allowedCountries` apparaît dans le code de la loi d\'admission', () => {
    expect(code).toContain('allowedCountries');
  });

  it('le refus hors liste porte le code COUNTRY_NOT_ALLOWED', () => {
    expect(code).toContain('COUNTRY_NOT_ALLOWED');
  });

  it('le pays est lu par le résolveur GeoIP local, jamais deviné', () => {
    expect(code).toMatch(/lookupGeoIp|GeoIPService/);
  });
});
