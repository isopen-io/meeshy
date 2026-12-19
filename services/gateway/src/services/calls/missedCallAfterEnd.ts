import { CallStatus } from '@meeshy/shared/prisma/client';

import { logger } from '../../utils/logger';
import { fireAndForget } from './fireAndForget';

/**
 * « UNE FIN D'APPEL CLASSÉE `missed` PRÉVIENT LES NON-RÉPONDANTS » — la
 * décision, une seule fois, pour TOUS les transports (#23583).
 *
 * ## Ce qu'elle remplace
 *
 * Sept exemplaires de la même phrase : six recopies dans `CallEventsHandler`
 * (disconnect-grace, nettoyage forcé, force-end orphelin, `call:leave`,
 * `call:force-leave`, `call:end`) et une dans `CallService`, posée par #23568
 * pour les écrivains terminaux NON-socket. Les six socket portaient **trois
 * orthographes de garde** — `'missed'`, `CallStatus.missed`, et un
 * `(x.status as string) === 'missed'` — plus, chacun, sa propre promesse
 * détachée et son propre message de journal.
 *
 * > C'est le défaut que #23568 venait de corriger, un transport à la fois : une
 * > règle qu'il faut retaper à chaque site est une règle qu'un site finira par
 * > ne pas avoir. #23568 avait retiré ce soin aux ROUTES ; ce lot le retire aux
 * > sept.
 *
 * ## Ce que ce module ne décide PAS : le PRODUCTEUR
 *
 * Il reçoit `notify`, et l'écart entre les deux producteurs du dépôt est
 * DÉLIBÉRÉ, pas une dette :
 *
 * | transport | producteur | pourquoi |
 * |---|---|---|
 * | socket | `handleMissedCall` | il ÉCRIT `missed` (`markCallAsMissed`) puis notifie |
 * | non-socket (REST, grâce du dernier survivant) | `createMissedCallNotifications` | l'écriture terminale `missed` a DÉJÀ eu lieu : rejouer `markCallAsMissed` y serait redondant |
 *
 * Le dédoublonnage est tenu par CONSTRUCTION ailleurs —
 * `CallEventsHandler.missedCallNotifiedAt` (TTL 10 min, par `callId`) — parce
 * que `handleMissedCall` est atteignable depuis sept chemins terminaux. Ce
 * module n'en porte aucune copie, et n'en a pas besoin.
 *
 * ## Le site qui N'EST PAS de cette famille, et pourquoi c'est dit ici
 *
 * Le délai de sonnerie (`CallEventsHandler`, ~ligne 555) appelle
 * `handleMissedCall` **sans garde de statut**, et il a raison : il n'observe
 * pas une fin classée `missed`, il EST la transition qui la classe. Le faire
 * passer par ce module supposerait le statut déjà écrit, ce qui est faux de ce
 * chemin-là — et le rendrait muet. Une énumération de sites porte deux
 * affirmations (leçon 261) ; celle-ci dit laquelle de ses voisines n'en est
 * pas.
 */
export type MissedCallNotifier = (callId: string) => Promise<void> | void;

export type MissedCallNoticeHost = {
  /** `null` ⇒ aucun producteur câblé : rien ne part, et ce n'est pas une erreur. */
  readonly notify: MissedCallNotifier | null;
  /** Ce que le journal nomme quand le producteur tombe — le chemin, pas l'appel. */
  readonly label: string;
};

export type EndedCallNotice = {
  readonly callId: string;
  readonly status: CallStatus | string | null | undefined;
};

/**
 * La DÉCISION, pure et seule : seul `missed` prévient.
 *
 * Elle accepte la CHAÎNE autant que l'enum, parce que les sites qui
 * l'interrogent lisent un statut venu de Prisma (enum) ou d'une ligne
 * resérialisée (chaîne) — et qu'un `as string` au site d'appel est précisément
 * ce que ce module existe pour retirer.
 */
export const endNeedsMissedCallNotice = (status: CallStatus | string | null | undefined): boolean =>
  status === CallStatus.missed;

/**
 * Le chemin ATTENDU. **Ne rejette JAMAIS** : l'appelant a déjà commis son
 * écriture terminale, et un producteur en panne ne doit pas la défaire. Son
 * échec se lit dans le journal.
 */
export async function notifyMissedCallAfterEnd(host: MissedCallNoticeHost, call: EndedCallNotice): Promise<void> {
  if (!endNeedsMissedCallNotice(call.status)) return;
  const notify = host.notify;
  if (!notify) return;

  try {
    await notify(call.callId);
  } catch (error) {
    // Même arbitrage que `fireAndForget`, dont ceci est la forme attendue : on
    // journalise et on rend la main. Les deux formes partagent le libellé pour
    // qu'un même chemin se cherche sous un même mot.
    logger.warn(`${host.label} missed-call notice failed`, { callId: call.callId, error });
  }
}

/**
 * Le chemin DÉTACHÉ, pour un écrivain qui ne doit pas attendre la
 * notification — le `.catch` qu'exige une promesse détachée est porté par
 * `fireAndForget` (leçon 230), jamais par le site d'appel.
 */
export function notifyMissedCallAfterEndDetached(host: MissedCallNoticeHost, call: EndedCallNotice): void {
  if (!endNeedsMissedCallNotice(call.status)) return;
  const notify = host.notify;
  if (!notify) return;

  fireAndForget(() => notify(call.callId), `${host.label} missed-call notice`, call.callId);
}
