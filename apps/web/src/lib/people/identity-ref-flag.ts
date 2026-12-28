/**
 * **LE DRAPEAU DES CAPACITÉS `identity-ref`** (#23274) — `VITE_IDENTITY_REF`,
 * figé à la construction. Absent ou `on` : le web annonce `identity-ref` sur
 * `GET /conversations`, `identity-ref-messages` sur `GET …/messages`,
 * `identity-ref-feed` et `identity-ref-comments` sur les listes de publications
 * et de commentaires (#26651) ; toutes les surfaces qui lisent ces pages les
 * reçoivent entières, `identity-ref-read.ts`. `off` : aucune n'est annoncée, la
 * passerelle sert tout entier comme avant — le retour arrière sans nouvelle
 * version du code.
 * `vite.config.ts` refuse toute autre valeur.
 */
export type IdentityRefEnv = { readonly [key: string]: unknown; readonly VITE_IDENTITY_REF?: string };

export const identityRefAnnounced = (env: IdentityRefEnv): boolean => env.VITE_IDENTITY_REF !== 'off';
