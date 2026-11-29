import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { conversationAudienceRooms, loadAdmittedAudience } from './conversationAudienceRooms';
import { blockedReaderKeys, messageReadership, type MessageReadership } from './editedAudience';
import type { EditAudiencePrisma } from './editedAudience';

/**
 * **La room de conversation, MOINS les lecteurs sous plancher** — pour les
 * émissions directes qui portent le texte d'un message sans passer par la
 * diffusion chaînée.
 *
 * ─── Pourquoi un module, et pas deux `if` sur place ──────────────────────────
 *
 * `message:attachment-updated` a reçu le plancher en #17025. Deux canaux
 * FRÈRES, **dans la même fonction et sept lignes plus haut**, partaient nus
 * (#18623) :
 *
 * | site | ce qui partait |
 * |---|---|
 * | `transcription:ready` | `transcription.text`, `segments`, `speakerAnalysis` |
 * | `audio-translation:*` | le texte traduit, `segments`, et l'URL de la piste TTS |
 *
 * L'invité entré par un lien qui refuse l'historique est dans
 * `conversation:<id>` dès le handshake (`join-user-conversations.ts`, sous
 * `PARTICIPATION_VIVANTE` seul) : il recevait donc le texte intégral **une
 * milliseconde avant** la garde du site voisin.
 *
 * **La règle qui doit être retapée à chaque site est celle qu'un site finira
 * par ne pas avoir** — c'est déjà pourquoi `editedAudience` existe. Ce module
 * est la même raison, pour la forme « room directe ».
 *
 * ─── La note qui tenait ces deux canaux en room NUE, et pourquoi elle est partie
 *
 * Elle disait (jusqu'à #20857) :
 *
 * > « `emitToConversationParticipants` ne convient PAS ici : il chaîne la room
 * > de conversation AVEC la room personnelle de chaque participant, ce qui
 * > ÉLARGIRAIT l'audience de ces deux événements. On veut l'audience
 * > d'aujourd'hui, moins les exclus — jamais plus. »
 *
 * Elle répondait à « élargir fuirait-il ? » et **jamais** à « la portée étroite
 * perd-elle un lecteur AUTORISÉ ? » — la forme exacte de note-qui-scelle-la-
 * question que #20824 a dénoncée, laissée intacte deux fichiers plus loin.
 *
 * **Et sa prémisse était fausse dans l'autre sens aussi.** « L'audience
 * d'aujourd'hui » n'est pas l'audience AUTORISÉE : c'est l'audience qui se
 * trouve être dans la room — laquelle contient précisément l'invité que la
 * porte des LIENS refuse. `blockedReaderKeys` est VIDE sur le verdict
 * `{kind:'room'}` (c'est ce que le verdict affirme), donc cette porte n'était
 * jamais interrogée ici.
 *
 * Ces deux canaux étaient donc à la fois trop ÉTROITS et trop LARGES, et c'est
 * ce qui l'a rendu difficile à voir : **chaque moitié rassure sur l'autre** —
 * la présence d'un `except` fait lire le site comme gardé, et la portée étroite
 * le fait lire comme prudent.
 *
 * ─── Ce que la forme rend désormais : DEUX moitiés (#20855) ──────────────────
 *
 * `rooms` — la room du fil SUIVIE des rooms personnelles des participants
 * ADMIS (`loadAdmittedAudience` : vivants, et lien d'entrée non échu), comme
 * `emitAttachmentUpdated`, la jumelle DÉCLARÉE de ces deux canaux, le fait
 * depuis #20855.
 *
 * `exceptRooms` — ce qui doit sortir de la diffusion ENTIÈRE, et il en faut
 * toujours : la room du fil est TOUJOURS amorcée, donc retirer quelqu'un de
 * l'adresse ne suffit pas à l'empêcher de recevoir par là. L'ensemble est
 * l'UNION du lectorat (plancher d'historique) et des NON-ADMIS (lien échu),
 * faite ICI et non aux deux sites.
 *
 * `except` retire une socket de la diffusion ENTIÈRE (et non d'une chaîne) :
 * un lecteur sous plancher, ou au lien échu, assis dans `conversation:<id>`
 * en sort.
 *
 * ─── Le troisième état, et il n'est pas décoratif ────────────────────────────
 *
 * `'unknown'` — la loi n'a pas conclu — se tait, comme sur les chemins
 * d'édition et d'enrichissement. On ne sait NI qui est bloqué, NI qui est
 * autorisé ; diffuser à la room servirait le texte à un lecteur peut-être sans
 * droit. Ce qui se perd est une transcription que la relecture du fil sert de
 * toute façon, le message restant en base.
 */
export type FlooredAudience =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'ok';
      /** L'ADRESSE : la room du fil, suivie des rooms personnelles des ADMIS. */
      readonly rooms: string | readonly string[];
      /** Ce qui sort de la diffusion ENTIÈRE : plancher ∪ non-admis. */
      readonly exceptRooms: readonly string[];
    };

export async function flooredAudience(
  prisma: EditAudiencePrisma,
  conversationId: string,
  messageId: string,
  onError?: (error: unknown) => void,
  /** L'horloge de l'échéance des liens. La production ne la passe jamais. */
  now?: Date,
): Promise<FlooredAudience> {
  const readership: MessageReadership = await messageReadership(prisma, conversationId, messageId, onError);
  if (readership.kind === 'unknown') return { kind: 'unknown' };

  // La lecture d'audience ne LÈVE pas : tombée ou tronquée, elle rend
  // `{ targets: [], complete: false }`, et `conversationAudienceRooms` SEMENCE
  // toujours la room du fil. Le repli est donc exactement l'adresse d'avant
  // #20857 — **jamais moins**. C'est la propriété qui rend ce lot incapable de
  // faire perdre une remise, et un témoin l'exerce (il faut faire tomber la
  // SECONDE lecture : la première est celle de la loi, qui répond `unknown`
  // avant d'arriver ici).
  const audience = await loadAdmittedAudience(prisma, conversationId, {
    ...(now ? { now } : {}),
    scanLabel: 'floored-audience',
    onError,
  });

  // L'UNION, faite ICI : le plancher d'historique (ce que la loi tait) et les
  // NON-ADMIS (ce que la porte des liens refuse). La seconde moitié n'était
  // interrogée par aucun des deux canaux, `blockedReaderKeys` étant vide sur le
  // verdict `{kind:'room'}`.
  const excluded = new Set([...blockedReaderKeys(readership), ...audience.excludedKeys]);
  return {
    kind: 'ok',
    rooms: conversationAudienceRooms(conversationId, audience),
    exceptRooms: [...excluded].map((key) => ROOMS.user(key)),
  };
}

/** Ce qu'une cible de diffusion doit savoir faire pour qu'on puisse en RETIRER quelqu'un. */
export type ExcludingTarget<T> = T & { except(room: string): T };

const canExcept = <T extends object>(target: T): target is ExcludingTarget<T> =>
  typeof (target as { except?: unknown }).except === 'function';

/**
 * La cible d'émission, amputée des rooms exclues.
 *
 * **`null` quand la cible ne sait pas exclure alors qu'il y a quelqu'un à
 * exclure** : la porte échoue en montrant MOINS, jamais plus — la même
 * discipline que `emitEditedToReaders`. Sans exclusion à faire, la cible
 * traverse intacte, donc aucun appelant ne paie pour un cas qui ne le concerne
 * pas.
 */
export function targetWithout<T extends object>(target: T, exceptRooms: readonly string[]): T | null {
  if (exceptRooms.length === 0) return target;
  if (!canExcept(target)) return null;
  return exceptRooms.reduce<T>((acc, room) => (canExcept(acc) ? acc.except(room) : acc), target);
}
