import type { EngineDepartures } from './engine-departures';

/**
 * **LES DÉPARTS DUS, CHARGÉS À LA DEMANDE** (#24776) — le registre des dettes
 * (`engine-departures.ts`) quitte le chunk du moteur d'appel pour le sien
 * (`budgets.json` › `call_departures`).
 *
 * Ses DEUX portes tolèrent l'attente par construction, et c'est ce qui le rend
 * éligible là où la reconnexion ne l'est pas : `pay` est une promesse qu'aucun
 * appelant n'attend (`void departures.pay(...)` après l'accusé d'une jointure),
 * et `replay` repart à chaque authentification de la socket. **Une dette n'est
 * payée que lorsqu'une réponse arrive** — quelques millisecondes de chargement
 * de chunk devant une dette qui attend la prochaine socket ne déplacent rien.
 *
 * Un chunk qui ne charge pas laisse la dette là où elle serait restée sans
 * réponse : la prochaine authentification la rejoue, et le chargement est
 * retenté. Jamais une promesse pendue sous un geste — rien ici n'est sous un
 * geste.
 */
export function lazyDepartures(
  request: (event: string, payload: unknown) => Promise<unknown>,
  load: () => Promise<{ readonly createEngineDepartures: (send: typeof request) => EngineDepartures }> = () => import('./engine-departures'),
): EngineDepartures {
  let ready: EngineDepartures | null = null;
  let loading: Promise<EngineDepartures> | null = null;
  const via = (use: (port: EngineDepartures) => void): Promise<void> =>
    ready === null
      ? (loading ??= load().then((module) => (ready = module.createEngineDepartures(request)))).then(use, () => void (loading = null))
      : Promise.resolve(use(ready));
  return {
    pay: (callId, event) => via((port) => void port.pay(callId, event)),
    replay: () => void via((port) => port.replay()),
  };
}
