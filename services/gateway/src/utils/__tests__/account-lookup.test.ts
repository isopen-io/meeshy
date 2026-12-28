/**
 * Un nom ou une adresse cherchés sans tenir compte de la casse se lisent par leur index : la condition devient
 * `id in`, et tout le reste de la requête part tel quel.
 */
import { withIndexedAccount } from '../account-lookup';

const AWA = 'a'.repeat(24);
const BOB = 'b'.repeat(24);
const NOBODY = '0'.repeat(24);
const caseless = (equals: string) => ({ equals, mode: 'insensitive' });

/** Le serveur, réduit à ce que la recherche lui demande : l'égalité sans casse sur un champ. */
const accounts = (rows: ReadonlyArray<{ readonly id: string; readonly username?: string; readonly email?: string }>) => {
  const commands: Array<Record<string, any>> = [];
  const sameText = (left: string, right: string) => left.replace(/\u200b/g, '').toLowerCase() === right.replace(/\u200b/g, '').toLowerCase();
  return {
    commands,
    $runCommandRaw: async (command: Record<string, unknown>) => {
      commands.push(command);
      const [[field, { $in: values }]] = Object.entries(command.filter as Record<'username' | 'email', { readonly $in: readonly string[] }>) as Array<['username' | 'email', { $in: string[] }]>;
      const found = rows.filter((row) => row[field] !== undefined && values.some((value) => sameText(value, row[field]!)));
      return { cursor: { firstBatch: found.map((row) => ({ _id: { $oid: row.id }, [field]: row[field] })) } };
    },
  };
};
const world = () => accounts([{ id: AWA, username: 'Awa', email: 'awa@x.fr' }, { id: BOB, username: 'bob', email: 'bob@x.fr' }]);

describe('withIndexedAccount', () => {
  it('remplace l’égalité sans casse par les identifiants trouvés, lus par l’index insensible à la casse', async () => {
    const db = world();

    expect(await withIndexedAccount(db, { where: { username: caseless('AWA'), isActive: true }, select: { id: true } }))
      .toEqual({ where: { id: { in: [AWA] }, isActive: true }, select: { id: true } });
    expect(db.commands).toEqual([expect.objectContaining({ find: 'User', filter: { username: { $in: ['AWA'] } }, collation: { locale: 'en', strength: 2 } })]);
  });

  it('atteint chaque branche de `OR` et de `AND`, et lit une liste de pseudos d’un coup', async () => {
    const db = world();

    expect(await withIndexedAccount(db, { where: { OR: [{ username: caseless('awa') }, { email: caseless('BOB@x.fr') }, { phoneNumber: '+33' }] } }))
      .toEqual({ where: { OR: [{ id: { in: [AWA] } }, { id: { in: [BOB] } }, { phoneNumber: '+33' }] } });
    expect(await withIndexedAccount(world(), { where: { AND: { username: { in: ['AWA', 'BOB'], mode: 'insensitive' } } } }))
      .toEqual({ where: { AND: { id: { in: [AWA, BOB] } } } });
  });

  it('garde un filtre déjà posé sur l’identifiant', async () => {
    expect(await withIndexedAccount(world(), { where: { email: caseless('AWA@x.fr'), id: { not: BOB } } }))
      .toEqual({ where: { id: { not: BOB }, AND: [{ id: { in: [AWA] } }] } });
    expect(await withIndexedAccount(world(), { where: { username: caseless('awa'), email: caseless('awa@x.fr') } }))
      .toEqual({ where: { AND: [{ id: { in: [AWA] } }, { id: { in: [AWA] } }] } });
  });

  it('cherche un identifiant que personne ne porte plutôt qu’une liste vide, qui ferait tout lire', async () => {
    expect(await withIndexedAccount(world(), { where: { username: caseless('personne') } })).toEqual({ where: { id: { in: [NOBODY] } } });
  });

  it('écarte un compte que l’index confond à un caractère invisible près', async () => {
    expect(await withIndexedAccount(world(), { where: { username: caseless('aw\u200ba') } })).toEqual({ where: { id: { in: [NOBODY] } } });
  });

  it.each([
    ['une égalité exacte', { username: 'awa' }],
    ['une recherche partielle', { username: { contains: 'aw', mode: 'insensitive' } }],
    ['une négation', { NOT: [{ username: caseless('awa') }] }],
    ['une valeur vide', { username: caseless('') }],
    ['une égalité combinée à une autre condition', { username: { equals: 'awa', not: 'bob', mode: 'insensitive' } }],
    ['plus de 500 pseudos', { username: { in: Array.from({ length: 501 }, (_, i) => `u${i}`), mode: 'insensitive' } }],
  ])('laisse telle quelle %s', async (_case, where) => {
    const db = world();
    const args = { where };

    expect(await withIndexedAccount(db, args)).toBe(args);
    expect(db.commands).toEqual([]);
  });
});
