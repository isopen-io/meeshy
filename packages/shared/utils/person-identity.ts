/**
 * LA VERSION D'IDENTITÉ D'UNE PERSONNE SERVIE (#23242, décision #23237 § 2).
 *
 * L'identité d'une personne, c'est ce qu'un avatar dessine : son pseudo, son nom
 * affiché, son avatar et son contour équipé. `identityVersion` en est une
 * empreinte courte (huit caractères hexadécimaux, FNV-1a 32 bits sur la forme
 * canonique en UTF-8), calculée au moment de servir à partir de ce qui part :
 * aucune colonne, aucun compteur à tenir, et changer l'un des quatre champs
 * change la version — un contour retiré compris.
 *
 * La version est celle de l'identité du COMPTE telle que la route d'identités la
 * sert. Une personne dont ce qui est servi diffère de son compte (nom ou avatar
 * local d'un participant) garde ses champs : `reducedToIdentityRef` ne la réduit
 * pas, parce que son empreinte ne correspond plus à sa version.
 *
 * Présence, rôle et identifiant n'entrent pas dans la version : ils sont servis
 * par lecteur, ou ne changent jamais.
 */
import type { PersonProfileDecor } from '../types/profile-decor';

/** La capacité qu'un client annonce par `X-Meeshy-Capabilities` pour recevoir des personnes réduites. */
export const IDENTITY_REF_CAPABILITY = 'identity-ref';

/** Les champs que la version couvre, et que la réduction retire. */
export const PERSON_IDENTITY_FIELDS = ['username', 'displayName', 'avatar', 'profileDecor'] as const;

export type PersonIdentity = {
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly profileDecor?: PersonProfileDecor | null;
};

export type IdentityVersioned = { readonly identityVersion?: string };

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const encoder = new TextEncoder();

const fnv1a32 = (text: string): string =>
  encoder
    .encode(text)
    .reduce((hash, byte) => Math.imul(hash ^ byte, FNV_PRIME) >>> 0, FNV_OFFSET)
    .toString(16)
    .padStart(8, '0');

const canonicalRing = (decor: PersonProfileDecor | null | undefined) => {
  const ring = decor?.avatarRing;
  return ring ? [ring.pack, ring.item, ring.origin, ring.contract ?? null] : null;
};

export function identityVersion(identity: PersonIdentity): string {
  return fnv1a32(
    JSON.stringify([
      identity.username ?? null,
      identity.displayName ?? null,
      identity.avatar ?? null,
      canonicalRing(identity.profileDecor),
    ]),
  );
}

const hasCompleteAccountIdentity = (person: object): boolean =>
  'username' in person && 'displayName' in person && 'avatar' in person;

/**
 * Pose `identityVersion` sur une personne servie dont l'identité de compte est
 * COMPLÈTE (pseudo, nom et avatar sélectionnés). Une identité partielle n'en
 * reçoit pas : sa version différerait de celle de la route d'identités, et un
 * client la redemanderait sans fin.
 */
export function withIdentityVersion<T extends PersonIdentity>(person: T): T & IdentityVersioned {
  return hasCompleteAccountIdentity(person) ? { ...person, identityVersion: identityVersion(person) } : person;
}

type WithoutIdentity<T> = Omit<T, (typeof PERSON_IDENTITY_FIELDS)[number]>;

/**
 * La personne telle qu'elle part vers un client qui annonce `identity-ref` :
 * sans pseudo, nom, avatar ni contour, mais avec sa version — SEULEMENT si ce qui
 * est servi est exactement l'identité de son compte (l'empreinte des champs servis
 * égale la version). Sinon elle part entière : la réduction ne perd jamais rien.
 */
export function reducedToIdentityRef<T extends PersonIdentity & IdentityVersioned>(person: T): T | WithoutIdentity<T> {
  if (!person.identityVersion || identityVersion(person) !== person.identityVersion) return person;
  const { username: _u, displayName: _d, avatar: _a, profileDecor: _p, ...rest } = person;
  return rest;
}
