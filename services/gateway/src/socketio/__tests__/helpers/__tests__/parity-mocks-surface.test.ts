/**
 * La SURFACE des doubles du harnais de parité (#21025).
 *
 * ## Ce que ce cliquet garde
 *
 * Un double écrit comme un objet littéral est une ÉNUMÉRATION de méthodes, et
 * une énumération se périme : la production en appelle une de plus, le double
 * rend `undefined`, l'appel lève, et le `catch` best-effort de l'appelant avale
 * la levée. **Rien ne cesse de compiler, et aucun témoin ne rougit** — le
 * chemin cesse simplement d'être parcouru.
 *
 * Mesuré quatre fois dans ce dépôt, dont trois le 2026-11-29 :
 *
 * | ce qui manquait au double | ce que ça a produit |
 * |---|---|
 * | `api-schemas` partiel | 154 témoins verts sur des routes qui ne rendaient rien (cycle 91 bis) |
 * | `SERVER_EVENTS.COMMENT_UNLIKED` | un événement émis au nom `undefined`, témoin vert (cycle 104) |
 * | `getConversationReadStatuses` | l'unité partagée retombait sur l'agrégat : le harnais **désactivait un correctif** (#21006) |
 * | `shouldShowReadReceipts` | le drain n'émettait plus AUCUN accusé, `TypeError` avalé (#21025, celui-ci) |
 *
 * ## Pourquoi la garde compare à la VRAIE classe
 *
 * Parce que c'est la seule référence qui ne se périme pas. Un inventaire de
 * noms de méthodes écrit à la main aurait exactement le défaut qu'il garde.
 * Comparer la surface du double à `Class.prototype` rend la question
 * mécanique : **le double porte-t-il tout ce que la production peut appeler ?**
 *
 * Un double construit par `jest.requireActual` + surcharges ciblées y répond
 * par CONSTRUCTION, et c'est pourquoi la réparation est toujours « prolonger »
 * et jamais « ajouter la méthode manquante » : la seconde referme un trou et
 * laisse le mécanisme qui l'a creusé.
 *
 * ## Ce qu'il ne garde PAS, et il faut le dire
 *
 * - Il ne juge que le double qu'il NOMME. Les autres doubles de ce harnais
 *   restent des littéraux, et l'inventaire ci-dessous les porte avec ce que
 *   leur perte coûterait — il force la question, il ne la tranche pas.
 * - Il compare des NOMS, pas des signatures : un double dont une méthode prend
 *   d'autres arguments que la vraie reste vert ici (`strictFunctionTypes: false`
 *   la laisse passer au compilateur aussi — cf. le § « porte de TYPE » du
 *   `CLAUDE.md`).
 * - Et il ne dit rien de ce qu'une méthode RETOURNE : un double qui rend une
 *   forme fausse est la famille voisine (« un double se construit depuis la
 *   sortie réelle du collaborateur, capturée »).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import '../message-new-parity-mocks';

import { PrivacyPreferencesService } from '../../../../services/PrivacyPreferencesService';

/** Les méthodes PUBLIQUES d'une classe, par son prototype. */
function publicMethodsOf(prototype: object): readonly string[] {
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .filter((name) => !name.startsWith('_'))
    .sort();
}

function realSurface(): readonly string[] {
  const actual = jest.requireActual<
    typeof import('../../../../services/PrivacyPreferencesService')
  >('../../../../services/PrivacyPreferencesService');
  return publicMethodsOf(actual.PrivacyPreferencesService.prototype);
}

/**
 * Les doubles de ce harnais qui restent des OBJETS LITTÉRAUX, avec ce que leur
 * perte coûterait le jour où la production appellera une méthode de plus.
 *
 * Ce n'est pas une liste d'exemptions : c'est la dette, nommée. Quand l'un
 * d'eux est prolongé, sa ligne part.
 */
const DOUBLES_ENCORE_LITTERAUX: ReadonlyArray<{
  readonly service: string;
  readonly risque: string;
}> = [
  {
    service: 'StatusService',
    risque:
      'trois méthodes, toutes appelées par le gestionnaire au branchement. Une ' +
      'quatrième appelée depuis un chemin GARDÉ lèverait dans son `catch`, donc ' +
      'en silence.',
  },
  {
    service: 'MaintenanceService',
    risque:
      'cinq poseurs de rappels, appelés une fois à `initialize()`. Une levée y ' +
      'est VISIBLE (hors `catch`), donc la perte se verrait — le seul de cette ' +
      'liste dont le défaut serait bruyant.',
  },
];

describe('surface des doubles du harnais de parité (#21025)', () => {
  /**
   * La sonde de vivacité : une garde qui compare deux ensembles VIDES reste
   * verte sans rien prouver.
   */
  it('la vraie classe expose bien une surface à comparer', () => {
    const surface = realSurface();

    expect(surface.length).toBeGreaterThan(5);
    expect(surface).toContain('shouldShowReadReceipts');
    expect(surface).toContain('getPreferences');
  });

  /**
   * LE cliquet. Le double porte TOUT ce que la vraie classe expose — il est
   * construit depuis elle, donc l'égalité est une conséquence, pas une
   * coïncidence. Revenir à un objet littéral le fait rougir, et la réparation
   * est de prolonger.
   */
  it('le double de PrivacyPreferencesService porte toute la surface de la vraie classe', () => {
    const double = new PrivacyPreferencesService({} as never) as unknown as Record<string, unknown>;
    const attendu = realSurface();
    const servi = attendu.filter((name) => typeof double[name] === 'function');

    expect(servi).toEqual(attendu);
  });

  /**
   * La méthode qui a coûté le lot, nommée à part — un cliquet d'ensemble se lit
   * mal quand on cherche pourquoi il existe. Et le verdict `false` est la
   * DÉCISION du harnais, écrite sur sa surcharge : cette famille tait la remise
   * automatique, et elle le dit au lieu de le laisser déduire d'une clé absente.
   */
  it('`shouldShowReadReceipts` est appelable sur le double, et rend le verdict du harnais', async () => {
    const double = new PrivacyPreferencesService({} as never);

    await expect(double.shouldShowReadReceipts('u-1', false)).resolves.toBe(false);
  });

  /** L'inventaire de la dette ne se vide pas en silence : il se lit. */
  it('les doubles encore littéraux sont nommés avec leur risque', () => {
    expect(DOUBLES_ENCORE_LITTERAUX.length).toBeGreaterThan(0);
    for (const { service, risque } of DOUBLES_ENCORE_LITTERAUX) {
      expect(service).toMatch(/^[A-Z]/);
      expect(risque.length).toBeGreaterThan(40);
    }
  });
});
