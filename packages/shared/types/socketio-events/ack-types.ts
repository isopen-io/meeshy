import type { ClientToServerEvents } from './event-maps.js';

/**
 * Le type de l'accusé de réception d'un événement client, LU SUR LE CONTRAT.
 *
 * Un handler de la passerelle qui écrit `callback?: (r: SocketIOResponse<X>) =>
 * void` de sa main REDÉCLARE ce que cette interface déclare déjà, et les deux
 * peuvent alors diverger sans que rien ne l'empêche — c'est précisément ce qui
 * s'est produit sur les trois familles de réactions, où les handlers portaient
 * `SocketIOResponse<unknown>` pendant que le contrat promettait une charge
 * précise. `unknown` accepte tout : aucune des deux moitiés du fil ne vérifiait
 * l'autre, et le désaccord a coûté trois incidents de décodage à l'iOS.
 *
 * `AckOf<'reaction:add'>` n'est pas une COPIE du contrat, c'est une LECTURE :
 * il n'existe plus qu'une seule déclaration, et changer la charge d'un accusé
 * fait rougir tous ses `callback(...)` au lieu de les laisser passer.
 *
 * Le `NonNullable` retire l'optionalité du paramètre (`callback?`) sans toucher
 * à la charge ; l'appel reste facultatif côté handler, c'est sa SIGNATURE qui
 * cesse de l'être.
 */
export type AckOf<E extends keyof ClientToServerEvents> =
  NonNullable<Parameters<ClientToServerEvents[E]>[1]>;

/**
 * La RÉPONSE que cet accusé transporte — `Parameters<AckOf<E>>[0]`.
 *
 * Les handlers construisent souvent la réponse dans une variable locale avant
 * de l'acquitter (`const successResponse: … = { … }; callback(successResponse)`).
 * Annotée `SocketIOResponse<unknown>`, cette locale rouvrait la porte que la
 * signature venait de fermer : elle accepte n'importe quelle charge, et le
 * `callback(successResponse)` qui suit ne compare plus rien au contrat.
 * `AckResponseOf<E>` la referme au même endroit et depuis la même source.
 */
export type AckResponseOf<E extends keyof ClientToServerEvents> =
  Parameters<AckOf<E>>[0];
