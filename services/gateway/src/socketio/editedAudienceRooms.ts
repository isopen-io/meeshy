import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { conversationAudienceRooms, loadAdmittedAudience } from './conversationAudienceRooms';

/**
 * L'ADRESSE de la branche de ROOM d'une édition — composée UNE fois (#20824).
 *
 * `message:edited` partait à `ROOMS.conversation(id)` seule. Depuis #20711 un
 * lecteur qui regarde la LISTE sans avoir ouvert le fil n'est plus dans cette
 * room : sa ligne d'aperçu gardait le texte d'avant l'édition jusqu'à une
 * relecture REST, et la file hors ligne ne le rattrape pas (elle saute les
 * comptes connectés). **Nommer une room n'est plus l'atteindre.**
 *
 * Élargir ne fuit pas : `readership` exclut par NOM DE ROOM, donc la room
 * personnelle d'un lecteur bloqué ou sous plancher sort de la MÊME diffusion —
 * `apply()` de l'adaptateur teste `except` pour CHAQUE room de l'union, et le
 * redis-adapter publie `rooms` ET `except`, si bien que la propriété tient en
 * multi-nœuds.
 *
 * ─── Sauf pour UNE porte, que `readership` n'interroge pas (#20855) ─────────
 *
 * Son verdict `kind: 'room'` rend un ensemble d'exclusions VIDE : la porte des
 * LIENS n'est consultée que sur sa branche par lecteur. Un invité dont le lien
 * vient d'échoir est encore vivant au sens de `PARTICIPATION_VIVANTE`, donc il
 * entrait dans cette audience — et l'édition porte du TEXTE.
 *
 * Il n'y avait aucune exposition avant ce site : les TROIS consommateurs de
 * `kind: 'room'` (`deliverTextTranslation`, `shared-translations`, et
 * `messageReadership` d'avant #20824) émettaient vers `conversation:<id>`
 * SEULE, que l'invité quitte en sortant de l'écran. C'est en adressant les
 * rooms PERSONNELLES que la question est devenue la nôtre — donc c'est ici
 * qu'elle se répond, et `loadAdmittedAudience` le fait pour tout composeur
 * d'audience porteuse de texte.
 *
 * ─── Pourquoi un module, et pas trois blocs ─────────────────────────────────
 *
 * Les TROIS transports d'édition (`broadcastMessageMutation`, le chemin socket
 * de `MessageHandler`, `deliverCallSummaryEdit`) composaient chacun leur
 * audience, par quinze lignes identiques à la raison près — « une règle retapée
 * à chaque site est une règle qu'un site finira par ne pas avoir », ce que le
 * dépôt a déjà payé sur le plancher de lecture (#19299, SIX copies, deux
 * fausses). Un quatrième transport reçoit désormais la règle, pas sa recette.
 *
 * ─── Ce que la LAZINESS garantit, et pourquoi elle vit ICI ──────────────────
 *
 * La lecture d'audience ne se paie QUE si la branche de room va servir. Quand
 * un plan par lecteur gouverne (`perReaderPlan !== null` — le message porte une
 * pièce dont la lecture se décide lecteur par lecteur), `audienceRooms` n'est
 * JAMAIS lu par l'émetteur : la lecture serait une dépense pure, et c'est
 * précisément sur ces messages que le plan coûte déjà le plus. Mesuré par
 * l'audit adversarial de #20824, qui a trouvé les trois sites la payant pour
 * rien. Posée dans le module, la garde ne peut plus être oubliée par un site.
 */
/**
 * Ce que la composition d'audience rend : l'ADRESSE, et les clés qu'il faut
 * EXCLURE (#20855, audit adversarial).
 *
 * Les deux voyagent ensemble parce qu'elles sortent d'une seule lecture et
 * qu'elles ferment deux sorties différentes de la même charge : l'adresse dit
 * où ça part, le complément dit qui doit en sortir — de la room de conversation
 * (par `except`) comme de la file hors ligne (par clé, son entrée vivant 48 h).
 * Rendre l'adresse seule laissait l'invité au lien échu recevoir le texte dès
 * qu'il avait le fil OUVERT, c'est-à-dire dans le cas le plus probable.
 */
export type EditedAudience = {
  readonly rooms: string | readonly string[];
  /**
   * Les lecteurs à TAIRE : ceux du LECTORAT (bloqués, sous plancher) **plus**
   * les NON ADMIS (lien d'entrée échu).
   *
   * L'union est faite ICI et non aux trois sites, pour la raison qui a déjà
   * valu à ce module d'exister : la composition était recopiée trois fois, et
   * une règle retapée à chaque site est une règle qu'un site finira par ne pas
   * avoir. Les deux consommateurs de cette valeur en héritent sans la composer
   * — `blocked` de `emitEditedToReaders` (qui en fait un `except`) et
   * `excludedQueueKeys` de la file.
   */
  readonly blocked: ReadonlySet<string>;
};

export async function editedAudienceRooms(params: {
  readonly prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>;
  readonly conversationId: string;
  /**
   * Le plan par lecteur de CETTE édition. Non nul ⇒ la branche de room ne
   * servira pas, et l'adresse rendue est INERTE (la room de conversation, pour
   * que le type reste total sans jamais mentir sur ce qui a été lu).
   */
  readonly perReaderPlan: unknown | null;
  readonly onError: (error: unknown) => void;
  /** L'horloge de l'échéance des liens. La production ne la passe jamais. */
  readonly now?: Date;
  /** Les lecteurs que le LECTORAT tait déjà (`blockedReaderKeys`). */
  readonly readerBlocked: ReadonlySet<string>;
}): Promise<EditedAudience> {
  const { prisma, conversationId, perReaderPlan, readerBlocked, onError } = params;
  // Inerte, et SANS exclusion neuve : la branche par lecteur n'adresse aucune
  // room commune, donc il n'y a rien à retirer d'une diffusion qui n'a pas lieu
  // — chaque cible y est jugée une par une par le plan.
  if (perReaderPlan !== null) {
    return { rooms: ROOMS.conversation(conversationId), blocked: readerBlocked };
  }
  const audience = await loadAdmittedAudience(prisma, conversationId, params.now ?? new Date(), { onError });
  return {
    rooms: conversationAudienceRooms(conversationId, audience),
    blocked:
      audience.excludedKeys.size === 0
        ? readerBlocked
        : new Set([...readerBlocked, ...audience.excludedKeys]),
  };
}
