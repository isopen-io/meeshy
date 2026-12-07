/**
 * #19401 — l'IDENTITÉ des personnes de « Mes cercles », en UNE lecture pour toute la liste.
 *
 * Le client lisait une fiche par personne (jusqu'à 500 lectures) et écrivait « Inconnu » au-delà. Ici,
 * un seul `findMany` sur les identifiants DÉJÀ servis par `listRelationLinks` — donc ni bloqué, ni
 * compte inutilisable, ni tiers hors de mes liens — avec un `select` fermé aux quatre champs publics.
 * La loi du compte utilisable s'y relit : un compte parti ENTRE les deux lectures ne prête pas son nom.
 * Le contour se résout au registre (`authorProfileDecor`) : la colonne brute ne part jamais.
 *
 * Une identité n'est jointe qu'à la DEMANDE (`?expand=identity`) : rien ne part qui n'ait été demandé.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { RelationLinkIdentity, RelationLinkView, RelationLinkWithIdentity } from '@meeshy/shared/types/relation';
import { AVATAR_RING_COLUMN, authorProfileDecor } from '../appearance/authorProfileDecor';
import { USABLE_ACCOUNT_WHERE } from './usableAccount';

export type RelationIdentitiesDb = Pick<PrismaClient, 'user'>;

export const RELATION_IDENTITY_SELECT = { id: true, username: true, displayName: true, avatar: true, ...AVATAR_RING_COLUMN } as const;

type IdentityRow = {
  readonly id: string;
  readonly username: string;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly equippedAvatarRing?: string | null;
};

const identityOf = (row: IdentityRow): RelationLinkIdentity => ({
  username: row.username,
  displayName: row.displayName ?? null,
  avatar: row.avatar ?? null,
  avatarRing: authorProfileDecor({ equippedAvatarRing: row.equippedAvatarRing }).profileDecor?.avatarRing ?? null,
});

/** Les liens, chacun avec son identité publique ; un lien dont le compte n'est plus lisible reste sans `identity`. */
export async function withRelationIdentities(
  prisma: RelationIdentitiesDb,
  links: readonly RelationLinkView[],
): Promise<RelationLinkWithIdentity[]> {
  if (links.length === 0) return [];
  const rows = (await prisma.user.findMany({
    where: { id: { in: links.map((link) => link.userId) }, ...USABLE_ACCOUNT_WHERE },
    select: RELATION_IDENTITY_SELECT,
  })) as readonly IdentityRow[];
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), identityOf(row)] as const));
  return links.map((link) => {
    const identity = byId.get(link.userId.toLowerCase());
    return identity === undefined ? link : { ...link, identity };
  });
}
