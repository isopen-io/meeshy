/**
 * LA VERSION D'IDENTITÉ D'UNE PERSONNE SERVIE (#23242, décision #23237 § 2).
 *
 * L'identité d'une personne, c'est ce qu'un avatar dessine : son pseudo, son nom
 * affiché, son avatar et son contour équipé. `identityVersion` en est une
 * empreinte courte (seize caractères hexadécimaux : les 64 premiers bits du SHA-256 de la forme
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

/**
 * Une capacité PAR SURFACE (#23294) : un client l'annonce quand les décodeurs de CETTE surface hydratent une personne
 * réduite (par `userId` quand il est présent, sinon par `id`). `identity-ref` ne couvre que `GET /conversations` : un
 * client qui l'annonce ne reçoit pas pour autant des messages ou un fil réduits.
 */
export const IDENTITY_REF_SURFACE_CAPABILITIES = {
  messages: 'identity-ref-messages',
  feed: 'identity-ref-feed',
  comments: 'identity-ref-comments',
} as const;

export type IdentityRefSurface = keyof typeof IDENTITY_REF_SURFACE_CAPABILITIES;

/** Les champs que la version couvre, et que la réduction retire. */
export const PERSON_IDENTITY_FIELDS = ['username', 'displayName', 'avatar', 'profileDecor'] as const;

export type PersonIdentity = {
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly profileDecor?: PersonProfileDecor | null;
};

export type IdentityVersioned = { readonly identityVersion?: string };

const encoder = new TextEncoder();

const SHA256_K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

const word = (words: Uint32Array, index: number): number => words[index] ?? 0;

// SHA-256 synchrone (FIPS 180-4) : la version se calcule dans un `map` de sérialisation, sans `await`, et le module
// reste importable par un navigateur (aucun `node:crypto`).
function sha256Hex(bytes: Uint8Array): string {
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor((bytes.length * 8) / 0x100000000));
  view.setUint32(paddedLength - 4, (bytes.length * 8) >>> 0);
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(word(w, i - 15), 7) ^ rotr(word(w, i - 15), 18) ^ (word(w, i - 15) >>> 3);
      const s1 = rotr(word(w, i - 2), 17) ^ rotr(word(w, i - 2), 19) ^ (word(w, i - 2) >>> 10);
      w[i] = (word(w, i - 16) + s0 + word(w, i - 7) + s1) >>> 0;
    }
    let a = word(h, 0), b = word(h, 1), c = word(h, 2), d = word(h, 3);
    let e = word(h, 4), f = word(h, 5), g = word(h, 6), hh = word(h, 7);
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + word(SHA256_K, i) + word(w, i)) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [hh, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, hh].forEach((value, i) => { h[i] = (word(h, i) + value) >>> 0; });
  }
  return Array.from(h, (word) => word.toString(16).padStart(8, '0')).join('');
}

/** 64 bits : une collision ne se fabrique pas hors ligne en changeant son nom affiché (audit #23242). */
const IDENTITY_VERSION_HEX_LENGTH = 16;

const canonicalRing = (decor: PersonProfileDecor | null | undefined) => {
  const ring = decor?.avatarRing;
  return ring ? [ring.pack, ring.item, ring.origin, ring.contract ?? null] : null;
};

export function identityVersion(identity: PersonIdentity): string {
  return sha256Hex(encoder.encode(
    JSON.stringify([
      identity.username ?? null,
      identity.displayName ?? null,
      identity.avatar ?? null,
      canonicalRing(identity.profileDecor),
    ]),
  )).slice(0, IDENTITY_VERSION_HEX_LENGTH);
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
