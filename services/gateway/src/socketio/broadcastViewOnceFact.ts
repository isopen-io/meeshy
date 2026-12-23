import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MessageMutationManager } from './broadcastMessageMutation';
import type { QueuedPayloadFor } from './queuedEventContract';
import type { ServerEmitTarget } from './serverEmit';
import { conversationAudienceRooms, filterLiveAudience, loadLiveAudience } from './conversationAudienceRooms';
import { enqueueViewOnceOpenedMark } from './enqueuePersonalMessageMark';

type ViewOnceFact =
  | { eventType: 'consumed'; payload: QueuedPayloadFor<'consumed'> }
  | { eventType: 'view-once-purged'; payload: QueuedPayloadFor<'view-once-purged'> };

export type ViewOnceFactParams = ViewOnceFact & {
  prisma: Pick<PrismaClient, 'participant' | 'message' | 'userMessageDeletion'>;
  manager: Pick<MessageMutationManager, 'getIO' | 'enqueueOfflineMessageMutation'> | null | undefined;
  conversationId: string;
  messageId: string;
  onError?: (error: unknown) => void;
};

function emitFact(target: ServerEmitTarget | undefined, fact: ViewOnceFact): void {
  if (!target) return;
  switch (fact.eventType) {
    case 'consumed':
      target.emit(SERVER_EVENTS.MESSAGE_CONSUMED, fact.payload);
      return;
    case 'view-once-purged':
      target.emit(SERVER_EVENTS.MESSAGE_VIEW_ONCE_PURGED, fact.payload);
      return;
  }
}

/**
 * L'ouverture telle que la reçoit quiconque n'est PAS l'ouvreur : l'état du
 * compteur, sans personne. `userId` reste une chaîne — les décodeurs des trois
 * clients l'exigent — mais vide : aucun ne s'y reconnaît, aucun n'y lit un nom.
 */
function withoutOpener(payload: QueuedPayloadFor<'consumed'>): QueuedPayloadFor<'consumed'> {
  const { participantId: _participantId, ...counts } = payload;
  return { ...counts, userId: '' };
}

function queuedFact(fact: ViewOnceFact, messageId: string): ViewOnceFact & { dedupKey?: string } {
  switch (fact.eventType) {
    case 'consumed':
      return {
        eventType: 'consumed',
        payload: withoutOpener(fact.payload),
        dedupKey: `consumed:${messageId}:${fact.payload.viewOnceCount}`,
      };
    case 'view-once-purged':
      return { eventType: 'view-once-purged', payload: fact.payload };
  }
}

/**
 * Un fait de vue unique (#18556) — une ouverture, ou la purge du contenu — part
 * vers la room de conversation ET les rooms personnelles des participants
 * vivants, puis vers la file hors ligne de chaque absent. Ne lève jamais.
 *
 * QUI a ouvert ne part que chez l'ouvreur : ses autres appareils doivent
 * apprendre qu'il a ouvert, et c'est le seul usage que les trois clients font
 * de cette identité. Tous les autres — room de conversation, rooms
 * personnelles, file différée qui persiste 48 h — reçoivent le compteur seul :
 * une ouverture nominative est un accusé de lecture, et elle partait sans la
 * garde `showReadReceipts` ni l'exclusion des comptes bloqués. Ce qui n'est pas
 * émis n'a pas de garde à tenir.
 *
 * **ET LE FAIT NOMINATIF ENTRE DANS LA FILE DE L'OUVREUR** (#20306). Les deux
 * enfilages de ce module servent deux audiences, par deux portes, avec deux
 * charges :
 *
 * | audience | porte | charge | comment l'audience est décidée |
 * |---|---|---|---|
 * | les PARTICIPANTS absents | `enqueueOfflineMessageMutation` | anonymisée | `connectedUsers.has(queueKey)` |
 * | les autres APPAREILS de l'ouvreur | `enqueueViewOnceOpenedMark` | nominative | inconditionnel |
 *
 * La première ne POUVAIT pas servir la seconde, et c'est structurel : sa clé de
 * file est le COMPTE, et l'appareil qui vient d'ouvrir en fournit une — le
 * prédicat répondait donc toujours « joignable » pour l'ouvreur, en mesurant la
 * présence de l'ÉMETTEUR. Sa tablette éteinte n'apprenait rien, et la bulle y
 * annonçait encore « non ouverte » jusqu'à une relecture complète du fil.
 *
 * **Le web n'en était pas seulement privé : son drain était un no-op GARANTI.**
 * `applyMessageConsumed` sort sur `data.userId !== viewerId`, parce que la vue
 * unique se consomme PAR PERSONNE (#7578) et que lire le compteur GLOBAL comme
 * « ouvert par moi » est exactement le défaut que #7578 a retiré. L'entrée
 * anonymisée est donc inerte sur le web PAR DÉCISION, non par oubli — iOS et
 * Android y lisent bien `viewOnceCount`. C'est le fait nominatif, et lui seul,
 * qui scelle la rangée (`sealViewOnceIn`) ; il fallait l'écrire, pas rendre
 * l'autre lisible.
 *
 * **ET CE QUE L'APPAREIL ABSENT GARDAIT N'EST PAS UN BADGE PÉRIMÉ.**
 * `sealViewOnce` ne pose pas seulement `consumedByMe` : il vide `content`,
 * `translations` et `attachments`, et le cache de fil web est PERSISTÉ sur
 * disque (`persisted-shapes`, forme `conversations/:id/messages`, #18923).
 * L'appareil qui n'apprenait pas l'ouverture gardait donc le TEXTE et les URL
 * d'une vue unique déjà consommée, jusqu'à ce qu'il rouvre ce fil et que la
 * revalidation lui rende cette page — fenêtre bornée, et dimension SÉCURITÉ.
 *
 * C'est ce qui sépare cette famille de sa quasi-jumelle
 * `message:countdown-started`, dont le relais s'en remet DÉLIBÉRÉMENT au pull
 * (« l'échéance est durable, l'annonce ne l'est pas ») : là-bas le pull corrige
 * une DATE, ici le pull est ce qui ÉVINCE un contenu. Ne pas transposer ce lot
 * au décompte par rote.
 */
export async function broadcastViewOnceFact(params: ViewOnceFactParams): Promise<void> {
  const { prisma, manager, conversationId, messageId, onError } = params;
  const fact: ViewOnceFact =
    params.eventType === 'consumed'
      ? { eventType: 'consumed', payload: params.payload }
      : { eventType: 'view-once-purged', payload: params.payload };

  // L'OUVREUR D'ABORD, ET AVANT LE REFUS SUR `manager` — la porte des marques
  // personnelles résout sa file par le REGISTRE, elle n'a aucun besoin du
  // transport vivant. Posée après le `return` ci-dessous, elle aurait fait
  // dépendre le seul recours DURABLE de la disponibilité de l'ANNONCE : un
  // manager absent (démarrage, arrêt, Socket.IO non monté) privait l'appareil
  // éteint de l'entrée qui existe précisément pour lui. C'est l'inverse de
  // l'arbitrage que ce chemin tient partout ailleurs — « l'échéance est
  // durable, l'annonce ne l'est pas ».
  if (fact.eventType === 'consumed') {
    try {
      await enqueueViewOnceOpenedMark({ userId: fact.payload.userId, state: fact.payload });
    } catch (error) {
      onError?.(error);
    }
  }

  if (!manager) return;

  // #20007 — le plafond TRONQUE au lieu de JETER : au-delà de 2 000 vivants, un
  // fait de vue unique n'est plus perdu pour qui est resté sur la liste.
  const audience = await loadLiveAudience(prisma, conversationId, { about: fact.payload.messageId, onError });
  try {
    const io = manager.getIO();
    if (fact.eventType === 'consumed') {
      const openerKey = fact.payload.userId;
      const others = filterLiveAudience(audience, (participant) => (participant.userId ?? participant.id) !== openerKey);
      emitFact(io?.to(conversationAudienceRooms(conversationId, others)), {
        eventType: 'consumed',
        payload: withoutOpener(fact.payload),
      });
      emitFact(io?.to(ROOMS.user(openerKey)), fact);
    } else {
      emitFact(io?.to(conversationAudienceRooms(conversationId, audience)), fact);
    }
  } catch (error) {
    onError?.(error);
  }

  try {
    void Promise.resolve(
      manager.enqueueOfflineMessageMutation({
        conversationId,
        actorUserId: null,
        messageId,
        // #23892 — les trois adresses de l'émission ci-dessus sont des rooms
        // personnelles ou en portent (`conversationAudienceRooms`,
        // `ROOMS.user(openerKey)`) : un pair connecté hors du salon est servi en
        // direct.
        liveAudience: 'participant-rooms',
        ...queuedFact(fact, messageId),
      }),
    ).catch((error: unknown) => onError?.(error));
  } catch (error) {
    onError?.(error);
  }
}
