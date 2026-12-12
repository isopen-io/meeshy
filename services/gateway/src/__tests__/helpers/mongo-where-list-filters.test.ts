/**
 * LES FILTRES DE LISTE DU DOUBLE PARTAGÉ, ET CE QU'UNE LISTE ABSENTE EN FAIT
 * (#22268).
 *
 * `helpers/mongo-where.ts` porte les sémantiques MESURÉES de Prisma sur
 * MongoDB, et c'est à ce titre que plus de cent suites lui confient leurs
 * gardes. Deux de ses réponses sur les listes scalaires étaient FAUSSES, et le
 * sens de l'erreur est celui qui compte : toutes deux rendaient un témoin VERT
 * là où la base, elle, refusait ou n'appariait pas.
 *
 * 1. `isEmpty` sur une liste ABSENTE rendait `false` en silence. En vrai,
 *    Prisma traduit `isEmpty` en `$size` sous un `$expr`, `$size` exige un
 *    tableau, et MongoDB REFUSE la lecture entière :
 *    `P2010 … The argument to $size must be an array, but was of type: null`.
 *    Mesuré en production le 2026-12-06 sur le journal des appels, où 796 des
 *    1 214 `CallSession` n'ont pas la clé `invitedUserIds` : le lecteur
 *    recevait une erreur au lieu de son journal, et aucun témoin ne pouvait le
 *    voir.
 *
 * 2. `equals` comparait deux tableaux par RÉFÉRENCE, donc rendait `false`
 *    jusque pour `[]` contre `equals: []`. MongoDB compare élément par élément
 *    et DANS L'ORDRE. Sans cette fidélité, la seule forme typée qui demande
 *    « cette liste a-t-elle un élément ? » sans jamais appeler `$size` —
 *    `NOT: { champ: { equals: [] } }` — se serait attestée à l'envers.
 *
 * > **Une primitive de test est du CODE DE PRODUCTION pour les témoins qui la
 * > consomment** (`mongo-where-include.test.ts`). Un double qui répond FAUX est
 * > pire qu'un double qui REFUSE : le refus arrête le témoin, la fausse réponse
 * > le certifie.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { matchesMongoWhere } from './mongo-where';

const ABSENTE = { id: 'a' };
const VIDE = { id: 'b', tags: [] as string[] };
const PLEINE = { id: 'c', tags: ['x'] };

describe('isEmpty sur une liste scalaire (#22268)', () => {
  it('refuse la lecture quand la clé est ABSENTE — comme MongoDB, qui ne sait pas prendre la taille de rien', () => {
    expect(() => matchesMongoWhere(ABSENTE, { tags: { isEmpty: false } })).toThrow(/isEmpty.*ABSENTE/);
    expect(() => matchesMongoWhere(ABSENTE, { tags: { isEmpty: true } })).toThrow(/isEmpty.*ABSENTE/);
  });

  it('répond, et ne refuse pas, quand la clé est présente', () => {
    expect(matchesMongoWhere(VIDE, { tags: { isEmpty: true } })).toBe(true);
    expect(matchesMongoWhere(VIDE, { tags: { isEmpty: false } })).toBe(false);
    expect(matchesMongoWhere(PLEINE, { tags: { isEmpty: false } })).toBe(true);
    expect(matchesMongoWhere(PLEINE, { tags: { isEmpty: true } })).toBe(false);
  });

  it('refuse même sous un OR dont la branche précédente ne tranche pas — le filtre part à la base entier', () => {
    expect(() =>
      matchesMongoWhere(ABSENTE, { OR: [{ id: 'z' }, { tags: { isEmpty: false } }] })
    ).toThrow(/isEmpty.*ABSENTE/);
  });
});

describe('equals sur une liste scalaire (#22268)', () => {
  it('apparie la liste VIDE contre equals: [], et jamais la liste absente', () => {
    expect(matchesMongoWhere(VIDE, { tags: { equals: [] } })).toBe(true);
    expect(matchesMongoWhere(ABSENTE, { tags: { equals: [] } })).toBe(false);
    expect(matchesMongoWhere(PLEINE, { tags: { equals: [] } })).toBe(false);
  });

  it('compare élément par élément et DANS L’ORDRE — `$eq` sur un tableau est exact, pas une inclusion', () => {
    expect(matchesMongoWhere({ tags: ['x', 'y'] }, { tags: { equals: ['x', 'y'] } })).toBe(true);
    expect(matchesMongoWhere({ tags: ['y', 'x'] }, { tags: { equals: ['x', 'y'] } })).toBe(false);
    expect(matchesMongoWhere({ tags: ['x'] }, { tags: { equals: ['x', 'y'] } })).toBe(false);
  });

  it('NOT: { equals: [] } vaut « clé PRÉSENTE et liste non vide » — la question posée sans jamais demander de taille', () => {
    expect(matchesMongoWhere(PLEINE, { NOT: { tags: { equals: [] } } })).toBe(true);
    expect(matchesMongoWhere(VIDE, { NOT: { tags: { equals: [] } } })).toBe(false);
    expect(matchesMongoWhere(ABSENTE, { NOT: { tags: { equals: [] } } })).toBe(false);
  });
});
