/**
 * **LE DRAPEAU DE LA CAPACITÉ `identity-ref`** (#23274) — `VITE_IDENTITY_REF`,
 * figé à la construction. Absent ou `on` : le web annonce la capacité sur
 * `GET /conversations` (toutes les surfaces qui lisent la liste la reçoivent
 * entière, `identity-ref-read.ts`). `off` : la capacité n'est jamais annoncée,
 * la passerelle sert la liste entière comme avant — le retour arrière sans
 * nouvelle version du code. `vite.config.ts` refuse toute autre valeur.
 */
export type IdentityRefEnv = { readonly [key: string]: unknown; readonly VITE_IDENTITY_REF?: string };

export const identityRefAnnounced = (env: IdentityRefEnv): boolean => env.VITE_IDENTITY_REF !== 'off';
