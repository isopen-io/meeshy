/**
 * #21416 — le nom PERSONNEL qu'un compte donne à un autre.
 *
 * Le double est un MONDE qui évalue les `where` (une ligne se retrouve par sa
 * paire, l'unicité se heurte) : un `mockResolvedValue` rendrait verts des
 * témoins dont la clause ne nomme personne.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { aliasOf, aliasesOf, cleanAlias, seedAliasesAtReconciliation, setAlias, CONTACT_ALIAS_MAX } from '../../../../services/friendship/contactAlias';

const MOI = '507f1f77bcf86cd799439011';
const JEAN = '507f1f77bcf86cd799439022';
const LEA = '507f1f77bcf86cd799439033';

type Ligne = { ownerId: string; targetUserId: string; name: string | null; source: string };
type Fiche = { ownerId: string; matchedUserId: string | null; displayName: string | null; updatedAt: number };

const dans = (filtre: unknown, valeur: string): boolean =>
  typeof filtre === 'string' ? filtre === valeur : ((filtre as { in?: string[] })?.in ?? []).includes(valeur);

function monde(depart: { lignes?: Ligne[]; fiches?: Fiche[] } = {}) {
  const lignes: Ligne[] = [...(depart.lignes ?? [])];
  const fiches: Fiche[] = [...(depart.fiches ?? [])];
  const trouve = (ownerId: string, targetUserId: string) => lignes.find((l) => l.ownerId === ownerId && l.targetUserId === targetUserId);
  const prisma = {
    contactAlias: {
      findMany: async (args: any) => lignes.filter((l) => dans(args.where.ownerId, l.ownerId) && dans(args.where.targetUserId, l.targetUserId)),
      create: async (args: any) => {
        if (trouve(args.data.ownerId, args.data.targetUserId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        lignes.push({ ...args.data });
        return args.data;
      },
      upsert: async (args: any) => {
        const { ownerId, targetUserId } = args.where.ownerId_targetUserId;
        const existante = trouve(ownerId, targetUserId);
        if (existante) Object.assign(existante, args.update);
        else lignes.push({ ...args.create });
        return trouve(ownerId, targetUserId);
      },
    },
    userContact: {
      findMany: async (args: any) => fiches
        .filter((f) => f.ownerId === args.where.ownerId && f.matchedUserId !== null && dans(args.where.matchedUserId, f.matchedUserId))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    },
  };
  return { prisma: prisma as never, lignes };
}

describe('#21416 — la réconciliation pose le nom du carnet, une fois', () => {
  it('écrit le nom du carnet, nettoyé, avec sa source', async () => {
    const { prisma, lignes } = monde();

    const ecrites = await seedAliasesAtReconciliation(prisma, [{ ownerId: MOI, targetUserId: JEAN, name: '  Tonton   Jean ' }]);

    expect(ecrites).toEqual([{ ownerId: MOI, targetUserId: JEAN }]);
    expect(lignes).toEqual([{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton Jean', source: 'address-book' }]);
  });

  it("ne réécrit pas une paire déjà nommée : une synchronisation ultérieure ne change pas le nom", async () => {
    const { prisma, lignes } = monde({ lignes: [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton Jean', source: 'address-book' }] });

    const ecrites = await seedAliasesAtReconciliation(prisma, [{ ownerId: MOI, targetUserId: JEAN, name: 'Jean Dupont (travail)' }]);

    expect(ecrites).toEqual([]);
    expect(lignes[0].name).toBe('Tonton Jean');
  });

  it('ne repose pas un nom VIDÉ à la main', async () => {
    const { prisma, lignes } = monde({ lignes: [{ ownerId: MOI, targetUserId: JEAN, name: null, source: 'manual' }] });

    await seedAliasesAtReconciliation(prisma, [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton Jean' }]);

    expect(lignes).toEqual([{ ownerId: MOI, targetUserId: JEAN, name: null, source: 'manual' }]);
  });

  it("écarte une fiche sans nom, soi-même, et ne garde qu'une ligne pour deux fiches du même compte", async () => {
    const { prisma, lignes } = monde();

    const ecrites = await seedAliasesAtReconciliation(prisma, [
      { ownerId: MOI, targetUserId: JEAN, name: '   ' },
      { ownerId: MOI, targetUserId: MOI, name: 'Moi' },
      { ownerId: MOI, targetUserId: LEA, name: 'Léa perso' },
      { ownerId: MOI, targetUserId: LEA, name: 'Léa pro' },
    ]);

    expect(ecrites).toHaveLength(1);
    expect(lignes.map((l) => l.targetUserId)).toEqual([LEA]);
  });

  it("ne confond pas les paires : le nom que MOI donne à Jean ne nomme pas Jean pour Léa", async () => {
    const { prisma, lignes } = monde({ lignes: [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton', source: 'address-book' }] });

    await seedAliasesAtReconciliation(prisma, [{ ownerId: LEA, targetUserId: JEAN, name: 'M. Dupont' }]);

    expect(lignes).toHaveLength(2);
    expect(lignes[1]).toMatchObject({ ownerId: LEA, targetUserId: JEAN, name: 'M. Dupont' });
  });
});

describe('#21416 — le nom servi à son propriétaire', () => {
  it('sert la ligne, et elle seule, à son propriétaire', async () => {
    const { prisma } = monde({ lignes: [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton', source: 'manual' }] });

    expect(await aliasOf(prisma, MOI, JEAN)).toBe('Tonton');
    expect(await aliasOf(prisma, LEA, JEAN)).toBeNull();
    expect(await aliasOf(prisma, JEAN, MOI)).toBeNull();
  });

  it('une ligne VIDÉE ne retombe pas sur le carnet : on affichera le nom de profil', async () => {
    const { prisma } = monde({
      lignes: [{ ownerId: MOI, targetUserId: JEAN, name: null, source: 'manual' }],
      fiches: [{ ownerId: MOI, matchedUserId: JEAN, displayName: 'Tonton Jean', updatedAt: 1 }],
    });

    expect(await aliasOf(prisma, MOI, JEAN)).toBeNull();
  });

  it("sans ligne, le nom du carnet d'aujourd'hui sert de repli — la fiche la plus récente qui en porte un", async () => {
    const { prisma, lignes } = monde({
      fiches: [
        { ownerId: MOI, matchedUserId: JEAN, displayName: 'Vieux nom', updatedAt: 1 },
        { ownerId: MOI, matchedUserId: JEAN, displayName: '  ', updatedAt: 3 },
        { ownerId: MOI, matchedUserId: JEAN, displayName: 'Jean récent', updatedAt: 2 },
      ],
    });

    expect(await aliasOf(prisma, MOI, JEAN)).toBe('Jean récent');
    expect(lignes).toHaveLength(0);
  });

  it('résout plusieurs comptes en une passe, ligne et repli mêlés', async () => {
    const { prisma } = monde({
      lignes: [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton', source: 'manual' }],
      fiches: [{ ownerId: MOI, matchedUserId: LEA, displayName: 'Léa boulangerie', updatedAt: 1 }],
    });

    const noms = await aliasesOf(prisma, MOI, [JEAN, LEA, MOI, 'ffffffffffffffffffffffff']);

    expect([...noms]).toEqual(expect.arrayContaining([[JEAN, 'Tonton'], [LEA, 'Léa boulangerie']]));
    expect(noms.size).toBe(2);
  });
});

describe('#21416 — le propriétaire change ou vide le nom', () => {
  it('changer écrit le nom nettoyé, en source manuelle', async () => {
    const { prisma, lignes } = monde({ lignes: [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton', source: 'address-book' }] });

    expect(await setAlias(prisma, { ownerId: MOI, targetUserId: JEAN, name: ' Jeannot ' })).toBe('Jeannot');
    expect(lignes).toEqual([{ ownerId: MOI, targetUserId: JEAN, name: 'Jeannot', source: 'manual' }]);
  });

  it('vider garde une ligne VIDE : le nom ne revient ni du carnet, ni de la prochaine réconciliation', async () => {
    const { prisma, lignes } = monde({ fiches: [{ ownerId: MOI, matchedUserId: JEAN, displayName: 'Tonton Jean', updatedAt: 1 }] });

    expect(await setAlias(prisma, { ownerId: MOI, targetUserId: JEAN, name: '   ' })).toBeNull();
    await seedAliasesAtReconciliation(prisma, [{ ownerId: MOI, targetUserId: JEAN, name: 'Tonton Jean' }]);

    expect(lignes).toEqual([{ ownerId: MOI, targetUserId: JEAN, name: null, source: 'manual' }]);
    expect(await aliasOf(prisma, MOI, JEAN)).toBeNull();
  });

  it('borne la longueur', () => {
    expect(cleanAlias('x'.repeat(300))).toHaveLength(CONTACT_ALIAS_MAX);
  });
});
