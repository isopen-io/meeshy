import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { boundedParticipantRead } from './participantScanBound';
import {
  HISTORY_FLOOR_PARTICIPANT_SELECT,
  loadHistoryFloorsFor,
  mayHaveFloorAfter,
  type HistoryFloorJoin,
} from '../services/historyFloor';
import {
  LINKED_READER_SELECT,
  withoutDeadShareLinks,
  type ShareLinkBoundParticipant,
} from '../services/attachments/fileReaderAdmission';
import {
  scanActiveParticipants,
  scanLiveParticipants,
} from './conversationAudienceRooms';
import { enhancedLogger } from '../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'TranslationReaders' });

/**
 * QUI peut recevoir la traduction d'un message — la room entière, ses seuls
 * lecteurs autorisés, ou RIEN DE PROUVÉ.
 *
 * `message:translation` partait à toute la room de conversation, et la file hors
 * ligne à tous ses absents, sans regarder le plancher d'historique de personne.
 * Un invité entré par un lien sans historique recevait donc le TEXTE traduit des
 * messages écrits avant lui — dès qu'une traduction de l'un d'eux atterrissait
 * après son arrivée : rattrapage d'une langue nouvelle (#9709), traduction à la
 * demande, ou simple traduction en vol au moment où il entre.
 *
 * Le plancher d'un participant vaut `null`, sa date d'octroi
 * (`historyVisibleFrom`) ou son arrivée (`joinedAt`) — jamais autre chose. Seul
 * un participant arrivé, ou autorisé, APRÈS le message peut donc ne pas avoir le
 * droit de le lire : ce sont les seuls dont le plancher se lit. Le cas nominal —
 * un message neuf — ne coûte qu'une requête qui ne rend rien.
 *
 * FAIL-CLOSED : un plancher illisible exclut le participant ; une date de
 * message inconnue fait lire le plancher de tous, et exclut quiconque en a un.
 * Quand l'audience se restreint, un banni ou un invité au lien échu n'en est pas.
 */
export type TranslationReaders =
  | { readonly kind: 'room' }
  | {
      readonly kind: 'readers';
      /** Les rooms PERSONNELLES des lecteurs autorisés (`userId ?? id`). */
      readonly rooms: readonly string[];
      /** Les clés de file (`userId ?? id`) qui ne doivent RIEN recevoir. */
      readonly excludedQueueKeys: ReadonlySet<string>;
    }
  /**
   * La loi n'a rien prouvé — et c'est une RÉPONSE, pas une panne (#20050).
   *
   * Elle sort quand une des lectures bornées est TRONQUÉE. Les deux listes que
   * cette loi rend ne se dégradent pas dans le même sens : `rooms` tronquée
   * perd une remise, `excludedQueueKeys` tronquée **ouvre une porte** — c'est un
   * COMPLÉMENT (`actifs moins admis`), donc chaque ligne non vue est une
   * personne qu'on cesse d'exclure. Un lecteur sous plancher recevrait alors,
   * dans une file qui la garde 48 h, la traduction d'un message que quatre
   * portes lui refusent.
   *
   * Les appelants la traitent déjà : `deliverTextTranslation` se tait sur les
   * deux canaux, `MessageReadership` la porte depuis #17026, et aucun ne
   * confond « personne n'est bloqué » avec « je ne sais pas qui l'est ».
   */
  | { readonly kind: 'unknown' };

/** Ce que l'appelant peut dire d'une lecture — jamais son `where`, jamais son `take`. */
export type TranslationReadersOptions = {
  /**
   * Le plafond des trois lectures, paramétrable pour qu'un témoin puisse
   * l'ATTEINDRE sans fabriquer 50 001 lignes. La production ne le passe jamais.
   */
  readonly cap?: number;
  /**
   * Qui n'en reçoit rien, quel que soit son plancher, par clé de room
   * personnelle (`userId ?? participantId`) : ceux qui ont masqué ce message
   * (#26042), et ceux pour qui ce qu'il cite est échu (#26183).
   */
  readonly maskedReaders?: ReadonlySet<string>;
};

type ReaderRow = {
  readonly id: string;
  readonly userId: string | null;
};

const UNKNOWN = { kind: 'unknown' } as const;
const ROOM = { kind: 'room' } as const;

const queueKeyOf = (participant: ReaderRow): string => participant.userId ?? participant.id;

/** Les participants vivants dont le plancher cache un message, et `complete: false` quand on ne sait pas tous les nommer. */
export type ReadersBelowFloor = {
  readonly complete: boolean;
  readonly rows: ReadonlyArray<ReaderRow & HistoryFloorJoin>;
  /** Le lien d'entrée n'a pas pu être lu : `rows` porte alors TOUS les suspects, sous plancher ou non. */
  readonly floorsUnreadable: boolean;
};

/**
 * Qui a `messageCreatedAt` sous son plancher d'historique. Site UNIQUE du balayage par audience : le message diffusé
 * ({@link translationReaders}) et le message qu'il CITE (`loadSealedQuoteAudience`, #26215) posent la même question.
 *
 * `narrowedToFloors` : la base écarte aussi les arrivés tard à qui l'historique est ouvert ({@link mayHaveFloorAfter}).
 * Le verdict est le même ; seul le nombre de lignes lues change. Tronquée, `complete: false` et des `rows` partielles.
 */
export async function readersBelowFloor(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  conversationId: string,
  messageCreatedAt: Date | null,
  options: { readonly cap?: number; readonly scanLabel: string; readonly narrowedToFloors?: boolean },
): Promise<ReadersBelowFloor> {
  // Sans date de message, il n'y a RIEN à rétrécir : la loi lit alors le
  // plancher de TOUS les participants et exclut quiconque en a un (fail-closed).
  // `null` plutôt qu'un objet vide — un `AND: [{}]` ne dit rien et se lit comme
  // une clause.
  const late: Record<string, unknown> | null = options.narrowedToFloors
    ? mayHaveFloorAfter(messageCreatedAt)
    : messageCreatedAt
    ? { OR: [{ joinedAt: { gt: messageCreatedAt } }, { historyVisibleFrom: { gt: messageCreatedAt } }] }
    : null;
  // La clause de cette lecture est celle de la porte de LECTURE des fichiers
  // (`ADMITTED_FILE_READER_WHERE`), qui EST `PARTICIPATION_VIVANTE` — une
  // affectation directe, gardée par un témoin de ce lot : le jour où les deux
  // divergent, ce site doit être relu, pas suivre en silence.
  const { rows: suspects, complete } = await boundedParticipantRead(
    (scanOptions) =>
      scanLiveParticipants<ReaderRow & HistoryFloorJoin>(
        prisma,
        conversationId,
        { id: true, userId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
        { ...scanOptions, ...(late === null ? {} : { narrowing: [late] }) },
      ),
    options.scanLabel,
    options.cap,
  );
  if (!complete || suspects.length === 0) return { complete, rows: suspects, floorsUnreadable: false };

  const floors = await loadHistoryFloorsFor(prisma, suspects).catch((error: unknown) => {
    logger.warn('history floors unreadable — every late reader counted below the floor', { conversationId, error });
    return null;
  });
  if (floors === null) return { complete, rows: suspects, floorsUnreadable: true };
  return {
    complete,
    floorsUnreadable: false,
    rows: suspects.filter((_, index) => {
      const floor = floors[index] ?? null;
      return floor !== null && (messageCreatedAt === null || messageCreatedAt < floor);
    }),
  };
}

export async function translationReaders(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  conversationId: string,
  messageCreatedAt: Date | null,
  now: Date = new Date(),
  options?: TranslationReadersOptions,
): Promise<TranslationReaders> {
  const cap = options?.cap;
  const masked = options?.maskedReaders;
  const nobodyMasked = masked === undefined || masked.size === 0;
  const { rows: blocked, complete } = await readersBelowFloor(prisma, conversationId, messageCreatedAt, {
    scanLabel: 'translation-readers-suspects',
    ...(cap === undefined ? {} : { cap }),
  });
  // Une lecture des suspects tronquée fait disparaître des BLOQUÉS : zéro
  // suspect vu vaut « personne n'est sous plancher », donc la room ENTIÈRE
  // servie. C'est la seule des trois dont la troncature élargit l'audience.
  if (!complete) {
    logger.warn('history floor suspects scan truncated — translation withheld on both channels', { conversationId });
    return UNKNOWN;
  }
  if (blocked.length === 0 && nobodyMasked) return ROOM;

  // Les lecteurs restants passent la porte de LECTURE de la passerelle — actif,
  // jamais banni (absent ou nul), lien d'entrée non échu — celle que jugent déjà
  // la route des fichiers et leur remise temps réel (`fileReaderAdmission`).
  const blockedIds = new Set(blocked.map((participant) => participant.id));
  const [activeScan, admittedScan] = await Promise.all([
    boundedParticipantRead(
      (scanOptions) =>
        scanActiveParticipants<ReaderRow>(prisma, conversationId, { id: true, userId: true }, scanOptions),
      'translation-readers-active',
      cap,
    ),
    boundedParticipantRead(
      (scanOptions) =>
        scanLiveParticipants<ReaderRow & ShareLinkBoundParticipant>(
          prisma,
          conversationId,
          { id: true, userId: true, ...LINKED_READER_SELECT },
          scanOptions,
        ),
      'translation-readers-admitted',
      cap,
    ),
  ]);
  // L'EXCLUSION est un complément : `actifs moins admis`. Une lecture des
  // ACTIFS tronquée SOUS-exclut — elle n'appauvrit pas une diffusion, elle
  // ouvre un accès durable. Et une lecture des ADMIS tronquée ne peut pas
  // arriver SEULE : les actifs sont un SUR-ENSEMBLE des admis sous le même
  // plafond, donc si les admis débordent, les actifs débordent aussi. Le
  // verdict est donc commun, et il n'y a pas de branche à écrire pour un cas
  // inatteignable.
  if (!activeScan.complete || !admittedScan.complete) {
    logger.warn('reader scan truncated — exclusion set would be incomplete, translation withheld', {
      conversationId,
      activeComplete: activeScan.complete,
      admittedComplete: admittedScan.complete,
    });
    return UNKNOWN;
  }

  const admitted = await withoutDeadShareLinks(prisma, admittedScan.rows, now);
  const allowed: readonly ReaderRow[] = admitted.filter(
    (participant) => !blockedIds.has(participant.id) && !masked?.has(queueKeyOf(participant)),
  );
  const allowedIds = new Set(allowed.map((participant) => participant.id));

  return {
    kind: 'readers',
    rooms: [...new Set(allowed.map((participant) => ROOMS.user(queueKeyOf(participant))))],
    excludedQueueKeys: new Set(
      activeScan.rows.filter((participant) => !allowedIds.has(participant.id)).map(queueKeyOf),
    ),
  };
}
