/**
 * **LES DÉPARTS DUS D'UN APPEL QUITTÉ** (#23536) — sortis de `engine.ts` pour le
 * garder sous son budget de lignes, sans changer un octet de comportement.
 *
 * **UN DÉPART DÛ N'EST PAYÉ QUE LORSQU'UNE RÉPONSE ARRIVE.**
 *
 * `settle` retire la dette de son registre AVANT l'émission, et `request` avale tout —
 * transport absent, rejet, délai : il rend `null` dans les trois cas. Un `call:end`
 * perdu était donc définitif. Et le cas où il se perd est celui qui a produit la
 * dette : une socket tombée rend `NO_ACK`, donc une dette, donc un départ émis sur la
 * socket qui vient de tomber — le fantôme restait ouvert pour la raison même qui
 * l'avait créé, et de l'espèce la plus chère (une participation qui n'a jamais battu
 * sort du relevé de `getStaleHeartbeats`, #23535).
 *
 * **N'importe quelle réponse paie la dette**, y compris un refus : `call:end` sur un
 * appel qu'on ne tient plus rend `NOT_A_PARTICIPANT`, ce qui PROUVE qu'il n'y a plus
 * rien à quitter. Seul le SILENCE la laisse — même asymétrie que le jeu de preuve des
 * refus de jointure : une réponse est une preuve, un silence n'en est pas une.
 *
 * La carte est BORNÉE (une entrée par appel, les plus anciennes évincées) : une dette
 * non payée est une anomalie de réseau, pas une file de travail, et la retenir sans
 * borne échangerait un fantôme contre une fuite de mémoire.
 */

/** Au plus huit dettes de départ retenues : une anomalie de réseau, pas une file de travail (#23536). */
const DEPARTS_DUS_MAX = 8;

export type EngineDepartures = {
  /** Retient la dette d'un départ et tente de la payer ; un seul vol par appel. `reason` voyage avec la dette (le refus dit `rejected`, #24468). */
  readonly pay: (callId: string, event: string, reason?: string) => Promise<void>;
  /** Les dettes restées impayées repartent à chaque authentification de la socket. */
  readonly replay: () => void;
};

export function createEngineDepartures(request: (event: string, payload: unknown) => Promise<unknown>): EngineDepartures {
  const dues = new Map<string, { readonly event: string; readonly reason?: string }>();
  const inFlight = new Set<string>();

  const pay = async (callId: string, event: string, reason?: string): Promise<void> => {
    dues.set(callId, reason === undefined ? { event } : { event, reason });
    while (dues.size > DEPARTS_DUS_MAX) {
      const oldest = dues.keys().next().value;
      if (oldest === undefined) break;
      dues.delete(oldest);
    }
    if (inFlight.has(callId)) return;
    inFlight.add(callId);
    try {
      if ((await request(event, reason === undefined ? { callId } : { callId, reason })) !== null) dues.delete(callId);
    } finally {
      inFlight.delete(callId);
    }
  };

  return {
    pay,
    replay: () => {
      for (const [callId, due] of [...dues]) void pay(callId, due.event, due.reason);
    },
  };
}
