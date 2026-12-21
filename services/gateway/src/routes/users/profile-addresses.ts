import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import {
  ADDRESS_MAX_COUNT,
  isAddressCircle,
  lockedAddressCounts,
  servedAddresses,
  type AddressColumns,
  type LockedAddressCount,
  type ServedAddress,
} from '@meeshy/shared/utils/profile-addresses';
import { profileCirclesReachable } from '@meeshy/shared/utils/profile-circle-view';
import { readProfileCircleView } from '../../services/relations/profileCircleView';
import { leadsTo, ownedAddressLinks } from '../../services/profile-addresses/address-links';
import { profileViewerId } from './profile-block-gate';
import { ownerIsActive } from '../../services/profile-addresses/address-link-gate';

/** Les deux parts de la face « Ses adresses » qu'un appelant demande (`?fields=`). */
export type AddressParts = { readonly addresses: boolean; readonly lockedAddresses: boolean };

const ALL_PARTS: AddressParts = { addresses: true, lockedAddresses: true };

/**
 * Ce que la fiche chargée devient une fois ses ADRESSES décidées (#18863).
 *
 * Le propriétaire lit toutes ses adresses affichées (avec leur cercle) ; tout autre lecteur ne
 * reçoit que celles de son cercle, sans cercle, position ni clics. Aucune lecture de relation
 * quand aucune adresse n'en dépend (toutes publiques, ou lecteur sans compte). Une lecture qui
 * échoue lève : l'appelant ferme. Aucune adresse ⇒ le champ est ABSENT (ancien contrat intact).
 * Un lien de suivi ne se sert que s'il est encore celui du propriétaire, ouvert, et qu'il mène
 * à l'URL affichée : sinon l'adresse part DIRECTE, jamais vers un `/l/<jeton>` mort, repris par
 * un autre compte ou redirigé depuis « Mes liens » ailleurs que ce que le lecteur lit.
 *
 * `lockedAddresses` (#19274) : ce qui reste FERMÉ à ce lecteur se compte par cercle qui
 * l'ouvrirait (`lockedAddressCounts`, la même loi que les adresses servies) — ni titre, ni
 * URL, ni glyphe, ni jeton. Rien vers soi-même, rien vers un lecteur qui ne peut atteindre
 * aucun cercle (blocage, compte désactivé). Rien de fermé ⇒ le champ est ABSENT.
 */
export async function withServedAddresses<T extends { id: string }>(
  fastify: FastifyInstance,
  request: FastifyRequest,
  row: T,
  parts: AddressParts = ALL_PARTS,
): Promise<T & { addresses?: ServedAddress[]; lockedAddresses?: LockedAddressCount[] }> {
  return withServedAddressesFor(fastify, profileViewerId(request), row, parts);
}

/** La même décision pour un lecteur NOMMÉ, hors requête (#24912) ; `undefined` = un lecteur sans compte. */
export async function withServedAddressesFor<T extends { id: string }>(
  fastify: FastifyInstance,
  viewerId: string | undefined,
  row: T,
  parts: AddressParts = ALL_PARTS,
): Promise<T & { addresses?: ServedAddress[]; lockedAddresses?: LockedAddressCount[] }> {
  if (!parts.addresses && !parts.lockedAddresses) return row;
  const targetId = String(row.id);
  const rows = (await fastify.prisma.profileAddress.findMany({
    where: { userId: targetId, isShown: true },
    orderBy: { position: 'asc' },
    take: ADDRESS_MAX_COUNT,
  })) as AddressColumns[];
  if (rows.length === 0) return row;
  const isSelf = viewerId !== undefined && viewerId === targetId;
  if (!isSelf && !(await ownerIsActive(fastify.prisma, targetId))) return row;
  const needsRelation = !isSelf && viewerId !== undefined && rows.some((r) => isAddressCircle(r.circle) && r.circle !== 'PUBLIC');
  const view = needsRelation ? await readProfileCircleView(fastify.prisma, { viewerId, targetId }) : null;
  const viewerLevel: RelationLevel = view?.level ?? 'PUBLIC';
  const reachable = view !== null && profileCirclesReachable(view);
  const locked = parts.lockedAddresses ? lockedAddressCounts(rows, { isSelf, viewerLevel, reachable }) : [];
  const addresses = parts.addresses ? await linkedServedAddresses(fastify, targetId, rows, { isSelf, viewerLevel }) : [];
  return {
    ...row,
    ...(addresses.length === 0 ? {} : { addresses }),
    ...(locked.length === 0 ? {} : { lockedAddresses: locked }),
  };
}

async function linkedServedAddresses(
  fastify: FastifyInstance,
  targetId: string,
  rows: ReadonlyArray<AddressColumns>,
  reader: { readonly isSelf: boolean; readonly viewerLevel: RelationLevel },
): Promise<ServedAddress[]> {
  const links = await ownedAddressLinks(fastify.prisma, targetId, rows.map((r) => ({ id: r.id, trackingToken: r.trackingToken ?? null })));
  const linked = rows.map((r) => {
    const link = r.trackingToken ? links.get(r.trackingToken) : undefined;
    return leadsTo(link, r.url) && link.isOpen ? r : { ...r, trackingToken: null };
  });
  return servedAddresses(linked, reader);
}
