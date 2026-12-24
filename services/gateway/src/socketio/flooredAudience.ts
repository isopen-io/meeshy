import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { attachmentSideContentSelect, MESSAGE_ATTACHMENT_ORDER } from '../services/attachments/attachmentIncludes';
import { MESSAGE_SIDE_PROTECTION_SELECT, mediaSideContentMayTravel, sideContentAccess } from '../services/attachments/mediaSideContent';
import { openedPieceReaders } from '../services/attachments/protectedPieceOpening';
import { blockedReaderKeys, messageTextReadership, type MessageReadership } from './editedAudience';
import type { EditAudiencePrisma } from './editedAudience';
import type { QuoteCascadePrisma } from '../services/messaging/quoteCascade';
import { readershipAudienceRooms } from './readershipAudienceRooms';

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
 * **La composition n'est pas écrite ici : elle est DÉLÉGUÉE à
 * `readershipAudienceRooms`**, le site unique que #20824 a posé et que #20846 a
 * généralisé — « un quatrième transport reçoit la règle, pas sa recette ». La
 * première rédaction de #20857 en recopiait les cinq lignes, et l'audit
 * adversarial a mesuré ce que cette copie a coûté : **la décision
 * `protectedMessage` de #20846 vit chez l'appelant du site unique, donc elle
 * était INVISIBLE depuis la copie** — c'est mécaniquement ce qui a produit la
 * fuite du § suivant. Une loi recopiée perd les décisions de ses voisins.
 *
 * `rooms` — la room du fil SUIVIE des rooms personnelles des participants
 * ADMIS (vivants, et lien d'entrée non échu), comme `emitAttachmentUpdated`,
 * la jumelle DÉCLARÉE de ces deux canaux, le fait depuis #20855.
 *
 * `exceptRooms` — ce qui doit sortir de la diffusion ENTIÈRE, et il en faut
 * toujours : la room du fil est TOUJOURS amorcée, donc retirer quelqu'un de
 * l'adresse ne suffit pas à l'empêcher de recevoir par là. L'ensemble est
 * l'UNION du lectorat (plancher d'historique) et des NON-ADMIS (lien échu).
 *
 * `except` retire une socket de la diffusion ENTIÈRE (et non d'une chaîne) :
 * un lecteur sous plancher, ou au lien échu, assis dans `conversation:<id>`
 * en sort.
 *
 * ─── UN MESSAGE PROTÉGÉ N'ÉLARGIT PAS (audit adversarial de #20857) ──────────
 *
 * La première rédaction de ce lot affirmait « le lot n'aggrave pas #20892 ».
 * **Mesuré FAUX.** Pour un vocal à VUE UNIQUE, l'adresse passait de
 * `["conversation:<id>"]` à `["conversation:<id>", "user:…", "user:…"]` : la
 * transcription Whisper **entière**, ses segments, son analyse de locuteur et
 * l'URL **nue** de la piste TTS atteignaient des rooms personnelles qui ne les
 * recevaient pas avant.
 *
 * Et la jumelle déclarée, SEPT LIGNES PLUS BAS dans la même fonction, tait
 * exactement ce texte pour exactement ces destinataires : elle sérialise par
 * `servedSideContent`, dont `mediaSideContentMayTravel` est la porte UNIQUE du
 * contenu latéral (#19978) et rend `transcription: null` sous masque,
 * chiffrement, échéance ou suppression.
 *
 * Ce site ne REMPLACE pas cette porte — router le texte par elle changerait ce
 * que reçoit la population DÉJÀ servie (celle restée dans la room), ce qui est
 * l'arbitrage de **#20892** et pas celui d'un lot d'audience. Il fait ce que
 * #20846 a fait : **la surface NEUVE reste fermée**, et la protection se lit
 * sur la même colonne que la jumelle (`MESSAGE_SIDE_PROTECTION_SELECT`), chez
 * l'appelant qui lit déjà la ligne `Message`.
 *
 * ─── UNE LECTURE INCOMPLÈTE SE TAIT (audit adversarial de #20857) ────────────
 *
 * `complete === false` ⇒ `'unknown'`. Les deux moitiés ne se dégradent pas dans
 * le même sens : une `rooms` tronquée perd une remise, un `exceptRooms` tronqué
 * **ouvre une porte**, puisque c'est un COMPLÉMENT. La première rédaction ne
 * consultait pas `complete` du tout, et son doc-comment affirmait pourtant la
 * fermeture de la porte des liens **sans condition** — un piège armé pour le
 * prochain lecteur, et le mode de panne que `translationReaders` nomme et ferme
 * pour son propre complément.
 *
 * Ce que se taire coûte est écrit au § suivant, et c'est le même arbitrage que
 * la doctrine de ce module retient déjà pour `'unknown'`.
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

/** La protection du message PORTEUR, telle que la jumelle la lit. */
export const FLOORED_PROTECTION_SELECT = MESSAGE_SIDE_PROTECTION_SELECT;

/**
 * La PIÈCE et le message qui la PORTE, jugés chacun pour ce qu'il est (#21818) :
 * `isEncrypted: true` est la forme normale d'un message `server` qui a une
 * légende, et ferme une pièce dans tous les modes. Lire l'un pour l'autre
 * taisait le vocal légendé.
 */
export type FlooredProtection = {
  readonly piece: Parameters<typeof mediaSideContentMayTravel>[0];
  readonly carrier: NonNullable<Parameters<typeof mediaSideContentMayTravel>[1]>;
};

/**
 * La conversation du message ET la protection de sa pièce et de son porteur, en
 * UNE lecture.
 *
 * Les deux canaux frères écrivaient ce bloc à l'identique, à la phrase de
 * journal près — et le module qui les sert proclame dans son en-tête que « la
 * règle qui doit être retapée à chaque site est celle qu'un site finira par ne
 * pas avoir ». Il vit donc ici, d'autant que l'ajout des colonnes de protection
 * (#20857) consommait la marge du gel de taille de `MeeshySocketIOManager.ts`,
 * un fichier que le dépôt interdit de grossir.
 *
 * **`protection: undefined` quand la lecture n'a rien prouvé** — ligne absente,
 * pièce qui n'est pas de ce message, ou requête tombée — et `flooredAudience` traite `undefined` comme PROTÉGÉ.
 * Une lecture tombée n'ouvre donc aucune surface.
 */
export async function flooredMessageContext(
  prisma: Pick<EditAudiencePrisma, 'message'>,
  source: { readonly messageId: string; readonly attachmentId: string },
  onError?: (error: unknown) => void,
): Promise<{ readonly conversationId: string | null; readonly protection?: FlooredProtection }> {
  try {
    const msg = await prisma.message.findUnique({
      where: { id: source.messageId },
      select: {
        conversationId: true,
        ...FLOORED_PROTECTION_SELECT,
        attachments: { where: { id: source.attachmentId }, select: attachmentSideContentSelect, orderBy: MESSAGE_ATTACHMENT_ORDER, take: 1 },
      },
    });
    const piece = msg?.attachments?.[0];
    return { conversationId: msg?.conversationId ?? null, ...(msg && piece ? { protection: { piece, carrier: msg } } : {}) };
  } catch (error) {
    onError?.(error);
    return { conversationId: null };
  }
}

export async function flooredAudience(
  prisma: EditAudiencePrisma & QuoteCascadePrisma,
  conversationId: string,
  messageId: string,
  onError?: (error: unknown) => void,
  options?: {
    /**
     * La protection de la pièce et du message PORTEUR, lue par l'appelant
     * (`flooredMessageContext`).
     *
     * **`undefined` vaut PROTÉGÉ**, et c'est délibéré : un appelant qui ne la
     * passe pas n'élargit pas. Une garde dont l'absence de paramètre désactive
     * la garde est un demi-correctif (règle du cycle 123 bis) — ici l'absence
     * FERME.
     */
    readonly protection?: FlooredProtection | null;
    /** L'horloge de l'échéance des liens. La production ne la passe jamais. */
    readonly now?: Date;
  },
): Promise<FlooredAudience> {
  const readership: MessageReadership = await messageTextReadership(prisma, conversationId, messageId, onError);
  if (readership.kind === 'unknown') return { kind: 'unknown' };

  const protection = options?.protection;
  // `undefined` ⇒ protégé ⇒ pas d'élargissement. `mediaSideContentMayTravel`
  // est la porte de la jumelle, pas une seconde écriture de la règle.
  const mayWiden = protection !== undefined && protection !== null
    && mediaSideContentMayTravel(protection.piece, protection.carrier);

  const audience = await readershipAudienceRooms({
    prisma,
    conversationId,
    // Un message protégé n'élargit pas : l'adresse rendue est alors INERTE (la
    // room du fil), et AUCUNE lecture d'audience n'est payée.
    roomBranchServes: mayWiden,
    readerBlocked: blockedReaderKeys(readership),
    ...(options?.now ? { now: options.now } : {}),
    onError: (error) => onError?.(error),
  });

  // Une lecture INCOMPLÈTE se tait : un `blocked` tronqué est un COMPLÉMENT
  // tronqué, donc une porte ouverte — jamais une remise appauvrie.
  if (!audience.complete) return { kind: 'unknown' };

  return {
    kind: 'ok',
    rooms: audience.rooms,
    exceptRooms: [...audience.blocked].map((key) => ROOMS.user(key)),
  };
}

/**
 * L'audience du TEXTE d'une pièce (sa transcription, ses pistes traduites) — #21818.
 *
 * Ordinaire : `flooredAudience`. Protégée : les rooms personnelles des seuls
 * lecteurs qui l'ont ouverte (`openedPieceReaders`), jamais la room du fil. Une
 * pièce que la passerelle ne lit pas, une protection non lue, aucun lecteur ou
 * une lecture en échec : rien ne part.
 */
export async function pieceTextAudience(
  prisma: EditAudiencePrisma & QuoteCascadePrisma & Parameters<typeof openedPieceReaders>[0],
  conversationId: string,
  source: { readonly messageId: string; readonly attachmentId: string },
  onError?: (error: unknown) => void,
  options?: { readonly protection?: FlooredProtection | null },
): Promise<FlooredAudience> {
  const protection = options?.protection;
  const access = protection ? sideContentAccess(protection.piece, protection.carrier) : 'closed';
  if (access === 'closed') return { kind: 'unknown' };
  const audience = await flooredAudience(prisma, conversationId, source.messageId, onError, options);
  if (access === 'open' || audience.kind === 'unknown') return audience;
  try {
    const readers = await openedPieceReaders(prisma, source.attachmentId);
    if (readers.length === 0) return { kind: 'unknown' };
    return { kind: 'ok', rooms: readers.map((reader) => ROOMS.user(reader.userId ?? reader.id)), exceptRooms: audience.exceptRooms };
  } catch (error) {
    onError?.(error);
    return { kind: 'unknown' };
  }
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
/**
 * La CIBLE prête à émettre — adresse et amputation en UN appel (#20857).
 *
 * Les deux sites écrivaient le même bloc de cinq lignes de commentaire et la
 * même expression de trois lignes, dans un module dont l'en-tête proclame que
 * « la règle qui doit être retapée à chaque site est celle qu'un site finira
 * par ne pas avoir ». Ils consommaient en prime 14 des 68 lignes de marge du
 * gel de taille de `MeeshySocketIOManager.ts`, sans qu'aucun cliquet le voie.
 *
 * `null` ⇒ ne rien émettre, pour l'une des DEUX raisons que l'appelant n'a pas
 * à distinguer : la loi n'a pas conclu, ou la cible ne sait pas exclure alors
 * qu'il faut exclure. Les deux se journalisent pareil chez l'appelant.
 */
export function flooredTarget<T extends object>(
  to: (rooms: string | string[]) => T,
  audience: FlooredAudience,
): T | null {
  if (audience.kind === 'unknown') return null;
  const rooms = audience.rooms;
  return targetWithout(to(typeof rooms === 'string' ? rooms : [...rooms]), audience.exceptRooms);
}

export function targetWithout<T extends object>(target: T, exceptRooms: readonly string[]): T | null {
  if (exceptRooms.length === 0) return target;
  if (!canExcept(target)) return null;
  return exceptRooms.reduce<T>((acc, room) => (canExcept(acc) ? acc.except(room) : acc), target);
}
