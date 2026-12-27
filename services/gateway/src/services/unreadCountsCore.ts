/**
 * Le calcul de non-lu, UNE fois (#7199 / G2).
 *
 * `MessageReadStatusService.getUnreadCountsForParticipants` (une conversation,
 * plusieurs participants — alimente `conversation:unread-updated`, le push
 * temps réel sur CHAQUE `message:new`) et `.getUnreadCountsForUser` (un
 * utilisateur, plusieurs conversations — alimente la liste) répondaient à la
 * MÊME question — « combien de messages d'autrui, après mon plancher de
 * lecture, hors ce que j'ai masqué pour moi-même ? » — avec deux algorithmes
 * distincts : un `message.findMany` batché + recherche binaire en mémoire
 * ici, N `message.count()` filtrés côté base là. Le doc-comment historique de
 * `getUnreadCountsForParticipants` assumait la divergence : « Fixing one
 * alone would replace a wrong-but-stable badge with a badge that changes
 * value depending on which path last spoke. »
 *
 * Les deux plancher-mêlages (lecture, masquage) convergent déjà vers le MÊME
 * seuil — `exclusiveFloorMsFor` restitue le cutoff `applyPersonalHistoryHiding`
 * en `cutoff.getTime() - 1` comparé par `>` strict, exactement ce que
 * `createdAt: { gte: cutoff }` exprime côté base (voir son doc-comment). Ce
 * qui manquait n'était donc pas un correctif de VALEUR, mais l'unification :
 * les deux méthodes ci-dessus deviennent des orchestrateurs (résolution des
 * participants/conversations, chargement des curseurs et du masquage — qui
 * restent scopés différemment par appelant) autour de ce module.
 *
 * **Ce module n'est PAS le seul endroit du gateway qui compte des non-lus
 * depuis un plancher**, et l'écrire serait la leçon 261 rejouée (« une
 * énumération porte DEUX affirmations : ces sites appliquent la règle, ET ce
 * sont les sites où elle s'applique »). Restent dehors, sciemment, hors du
 * périmètre de #7199 :
 *
 *   - `MessageReadStatusService.getUnreadCount` — le TROISIÈME chemin vers le
 *     même badge (celui rendu au retour d'un marquage de lecture), que le
 *     doc-comment de `MessageReadStatusService.personalHiding.test.ts` nomme
 *     déjà comme tel. Il compte encore par `message.count` + `applyPersonal-
 *     HistoryHiding` ; ses bornes sont ÉQUIVALENTES à celles d'ici
 *     (`gte: cutoff` ≡ `gt: cutoff − 1 ms`, cf. `exclusiveFloorMsFor`), donc
 *     aucune divergence de VALEUR aujourd'hui — mais une règle ajoutée ici ne
 *     l'atteint pas ;
 *   - `ConversationBridgeService.buildBridgeData` / `buildBridgeDataForViewers`,
 *     qui REPRODUISENT le même filtre de lecture pour rendre une fenêtre de
 *     messages plutôt qu'un compte.
 *
 * Une règle nouvelle sur le non-lu se pose ici ET se relit sur ces deux sites.
 *
 * Extrait de `MessageReadStatusService.ts` (2683 lignes, hors budget des
 * 1200 lignes — CLAUDE.md : « un fichier déjà hors budget reste interdit
 * d'ajout : on extrait d'abord, on ajoute ensuite »).
 */

import type { PrismaClient } from "@meeshy/shared/prisma/client";
import { logger } from "../utils/logger";
import { exclusiveFloorMsFor, type PersonalHistoryHiding } from "./personalHistoryFilter";
import {
  CAPTURE_NOTICE_CANDIDATE_WHERE,
  isCaptureNoticeCandidate,
  uncountedCaptureNotices,
  withoutCaptureNotices,
} from "./messaging/captureNoticeVisibility";
import {
  unreadCountsBeyondWindow,
  unreadCountsMeasured,
  unreadCountsPartlyProven,
  unreadCountsUnproven,
  type MeasuredUnreadCounts,
} from "./unreadVerdict";

/**
 * Le plancher de comptage résolu d'un participant, prêt pour
 * `computeUnreadCounts` : la position de lecture (curseur, ou `joinedAt` à
 * défaut) et le cutoff de masquage personnel fusionnés en UNE borne
 * exclusive (`Math.max`, en millisecondes entières — voir
 * `exclusiveFloorMsFor`) ; les messages masqués individuellement ne se
 * fusionnent pas dans une borne (appartenance à un ensemble, pas un
 * intervalle) et voyagent à part.
 */
export interface UnreadFloor {
  readonly id: string;
  readonly floorMs: number | null;
  readonly hiddenMessageIds: ReadonlySet<string> | null;
}

/**
 * Résout le plancher d'UN participant. `cursorFloor` est déjà réduit par
 * l'appelant à travers `readFloorOf` (`messaging/readFloor.ts`) : la position
 * CHRONOLOGIQUE du curseur, jamais l'horloge murale — un message sauté par une
 * lecture exacte-partielle reste compté, cf. design lecture-exacte §3. Ne pas
 * retaper la descente ici : c'est pour l'avoir retapée six fois que deux sites
 * ne l'avaient pas (#19299).
 */
export function unreadFloorFor(
  participant: { readonly id: string; readonly joinedAt: Date | null },
  cursorFloor: Date | null,
  hiding: PersonalHistoryHiding
): UnreadFloor {
  const readFloorMs = (cursorFloor ?? participant.joinedAt)?.getTime() ?? null;
  const cutoffMs = exclusiveFloorMsFor(hiding);
  const floorMs =
    cutoffMs === null ? readFloorMs : readFloorMs === null ? cutoffMs : Math.max(readFloorMs, cutoffMs);
  return {
    id: participant.id,
    floorMs,
    hiddenMessageIds: hiding.hiddenMessageIds.length > 0 ? new Set(hiding.hiddenMessageIds) : null,
  };
}

/** Les messages vivants d'une conversation, au-dessus d'un plancher exclusif. */
const windowAbove = (conversationId: string, floorMs: number | null) => ({
  conversationId,
  deletedAt: null,
  ...(floorMs !== null ? { createdAt: { gt: new Date(floorMs) } } : {}),
});

/** Au-delà, la fenêtre d'un lecteur seul se compte dans la base au lieu de voyager (#26457). */
const LONE_READER_PAGE = 200;

/** Les messages les plus récents qu'un groupe relit à chaque envoi, quel que soit le retard du dernier membre (#26466). */
export const UNREAD_WINDOW_ROWS = 1000;

/** Les lecteurs dont le plancher est sous une fenêtre PLEINE : des messages qu'elle n'a pas lus leur manquent. */
const floorsBeyond = (
  rows: ReadonlyArray<{ readonly createdAt: Date }>,
  floors: ReadonlyArray<UnreadFloor>
): ReadonlySet<string> => {
  if (floors.length === 1 || rows.length < UNREAD_WINDOW_ROWS) return new Set();
  const oldestMs = rows.reduce((min, row) => Math.min(min, row.createdAt.getTime()), Infinity);
  return new Set(floors.filter((f) => f.floorMs === null || f.floorMs < oldestMs).map((f) => f.id));
};

/**
 * Le même compte pour UN lecteur, sans ramener une ligne : ce qui n'est pas un avis de capture se compte dans la base,
 * les avis se classent un par un. Les deux lectures ne se recouvrent pas, donc un avis écrit entre elles ne compte
 * jamais pour quelqu'un à qui il n'est pas destiné. Ne vaut que sans message masqué un par un : la base juge une liste
 * d'exclusions ligne par ligne (mesuré : 1 000 exclusions, 2 s contre 0,4 s par les lignes).
 */
async function countLoneReader(
  prisma: PrismaClient,
  conversationId: string,
  floor: UnreadFloor
): Promise<MeasuredUnreadCounts> {
  const window = { ...windowAbove(conversationId, floor.floorMs), senderId: { not: floor.id } };
  const [ordinary, candidates] = await Promise.all([
    prisma.message.count({ where: withoutCaptureNotices(window) }),
    prisma.message.findMany({ where: { ...window, ...CAPTURE_NOTICE_CANDIDATE_WHERE }, select: { id: true } }),
  ]);
  const notices = await uncountedCaptureNotices(prisma, candidates.map((row) => row.id));
  const uncounted = notices.uncountedFor(floor.id);
  const counts = new Map([[floor.id, ordinary + candidates.filter((row) => !uncounted.has(row.id)).length]]);
  return notices.proven ? unreadCountsMeasured(counts) : unreadCountsUnproven(counts);
}

/**
 * ONE `message.findMany` pour tous les `floors` d'UNE conversation +
 * comptage par recherche binaire en mémoire.
 *
 * La borne inférieure de la requête est le plancher le PLUS ANCIEN parmi
 * `floors` (un plancher `null` — jamais lu, pas de `joinedAt` — la fait
 * sauter entièrement) : un seul aller-retour base sert tous les appelants,
 * chacun recomptant ensuite sur son propre plancher en mémoire. À plusieurs, la
 * lecture s'arrête aux `UNREAD_WINDOW_ROWS` messages les plus récents, et le
 * verdict nomme les lecteurs qui sont plus loin (`beyondWindow`). Un lecteur SEUL
 * n'en lit qu'une page : pleine, sa fenêtre se compte dans la base
 * (`countLoneReader`).
 *
 * Un avis de capture (#9630) ne compte que pour l'auteur du message qu'il
 * nomme : pour tout autre plancher, il rejoint les messages masqués
 * (`uncountedCaptureNotices`), et ce plancher passe par le compte linéaire.
 *
 * Réduction (jamais `Math.min(...spread)`) : `floors` porte une entrée par
 * participant/conversation appelant, et une conversation publique à l'échelle
 * 100k+ peut dépasser le plafond d'argument-spread de V8 (~131k) — `reduce`
 * est O(n) sans coût de pile par argument, valable pour toute taille de
 * groupe.
 *
 * Renvoie `{ counts, complete }` (#20825). Le repli d'AFFICHAGE est inchangé —
 * une carte à zéro, mêmes clés, sur tout échec base : un badge à 0 est faux,
 * un écran qui explose est pire. Ce qui change est qu'il ne se fait plus passer
 * pour une mesure : `complete: false` DIT que rien n'a été prouvé, et les
 * émetteurs de `conversation:unread-updated` — que les deux clients recopient
 * autoritairement — s'en servent pour se TAIRE au lieu de pousser « tu n'as
 * rien de non lu, et tu n'as aucun pont ».
 */
export async function measureUnreadCounts(
  prisma: PrismaClient,
  conversationId: string,
  floors: ReadonlyArray<UnreadFloor>
): Promise<MeasuredUnreadCounts> {
  if (floors.length === 0) return unreadCountsMeasured(new Map());

  try {
    const hasUnboundedFloor = floors.some((f) => f.floorMs === null);
    const minFloorMs = hasUnboundedFloor
      ? null
      : floors.reduce(
          (min, f) => ((f.floorMs as number) < min ? (f.floorMs as number) : min),
          Infinity
        );

    const lone = floors.length === 1 && floors[0].hiddenMessageIds === null ? floors[0] : null;

    // `id`, `messageSource`, `messageType` et `expiresAt` : de quoi reconnaître
    // un avis de capture (#9630) — il ne compte que pour l'auteur du message
    // qu'il nomme. Quatre scalaires de plus sur la même lecture ; seule une
    // fenêtre qui CONTIENT un avis paie les deux lectures de classement.
    const rows = (await prisma.message.findMany({
      where: windowAbove(conversationId, minFloorMs),
      select: { id: true, createdAt: true, senderId: true, messageSource: true, messageType: true, expiresAt: true },
      orderBy: { createdAt: floors.length > 1 ? "desc" : "asc" },
      take: floors.length > 1 ? UNREAD_WINDOW_ROWS : lone ? LONE_READER_PAGE : undefined,
    })) as Array<{
      id?: string;
      createdAt: Date;
      senderId: string;
      messageSource?: string | null;
      messageType?: string | null;
      expiresAt?: Date | null;
    }>;
    if (lone && rows.length === LONE_READER_PAGE) return await countLoneReader(prisma, conversationId, lone);

    const candidates = rows.filter(isCaptureNoticeCandidate);
    const candidateIds = candidates.map((r) => r.id as string);
    const notices = await uncountedCaptureNotices(prisma, candidateIds);
    const floorsToCount: ReadonlyArray<UnreadFloor> =
      candidateIds.length === 0
        ? floors
        : floors.map((f) => {
            const uncounted = notices.uncountedFor(f.id);
            if (uncounted.size === 0) return f;
            return { ...f, hiddenMessageIds: new Set([...(f.hiddenMessageIds ?? []), ...uncounted]) };
          });

    // Tous les horodatages candidats (ascendant) + des paquets par expéditeur,
    // pour soustraire les messages PROPRES de chaque participant. `countAbove`
    // suppose un ordre ascendant et tourne sur `allTimestamps` ET chaque
    // paquet — les deux doivent donc être triés, même si la base rend déjà
    // l'ordre de l'index : un filet défensif qui garde le compte juste quel
    // que soit l'ordre de retour des lignes.
    const allTimestamps = rows.map((r) => r.createdAt.getTime()).sort((a, b) => a - b);
    const bySender = new Map<string, number[]>();
    for (const r of rows) {
      const bucket = bySender.get(r.senderId);
      if (bucket) bucket.push(r.createdAt.getTime());
      else bySender.set(r.senderId, [r.createdAt.getTime()]);
    }
    for (const bucket of bySender.values()) bucket.sort((a, b) => a - b);

    // countAbove(ts, F) = nombre d'horodatages strictement > F. Recherche
    // binaire par borne supérieure sur un tableau ascendant. `>` strict reflète
    // `createdAt: { gt: floor }` (un message exactement au plancher n'est pas
    // compté). Un plancher `null` compte le tableau entier.
    const countAbove = (sorted: number[], floorMs: number | null): number => {
      if (floorMs === null) return sorted.length;
      let lo = 0;
      let hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid] > floorMs) hi = mid;
        else lo = mid + 1;
      }
      return sorted.length - lo;
    };

    // Un participant qui a masqué des messages individuellement ne peut pas
    // être compté par une borne — l'appartenance à un ensemble n'est pas un
    // intervalle — donc il retombe sur un passage linéaire sur les mêmes
    // lignes. `r.id` est toujours chargé (il sert aussi à reconnaître les
    // avis de capture).
    const countExcludingHidden = (f: UnreadFloor, hidden: ReadonlySet<string>): number =>
      rows.filter(
        (r) =>
          r.senderId !== f.id &&
          (f.floorMs === null || r.createdAt.getTime() > f.floorMs) &&
          !hidden.has(r.id as string)
      ).length;

    // unread(f) = (tous les messages après le plancher de f) − (les messages
    // PROPRES de f après son plancher). `allTimestamps` et chaque paquet sont
    // triés ascendant ci-dessus, la même recherche binaire est donc valide
    // sur l'un comme sur l'autre.
    const counts = new Map(
      floorsToCount.map((f): [string, number] => {
        if (f.hiddenMessageIds !== null) return [f.id, countExcludingHidden(f, f.hiddenMessageIds)];
        const own = bySender.get(f.id) ?? [];
        return [f.id, countAbove(allTimestamps, f.floorMs) - countAbove(own, f.floorMs)];
      })
    );

    // La TROISIÈME lecture du verdict (#20939) : sans elle, un `unreadCount`
    // amputé de tous les candidats sortait CERTIFIÉ, et un zéro certifié vaut
    // `bridge: null`, donc l'effacement du pont chez les deux clients. Les
    // comptes voyagent quand même — le repli d'affichage que `unreadVerdict.ts`
    // promet aux lectures REST, qui jettent le verdict.
    const beyond = floorsBeyond(rows, floors);
    if (notices.proven) return unreadCountsBeyondWindow(unreadCountsMeasured(counts), beyond);

    // Le grain est PAR PLANCHER, et il est exact — pas « tous », qui était le
    // premier jet (audit de #20939, F2). Un candidat ne peut changer le compte
    // de `f` que s'il est AU-DESSUS de son plancher et n'est pas de SA main :
    // les deux chemins de comptage écartent déjà ses propres messages et tout
    // ce qui est au niveau ou sous le plancher, donc un candidat hors de cette
    // zone laisse son compte identique à ce qu'une lecture réussie aurait
    // rendu. Taire ce plancher-là retirerait une pastille pour rien — et
    // depuis #20873 `emitUnreadCountsToRecipients` tait PAR DESTINATAIRE, donc
    // un grain trop large retire vraiment des pastilles au lieu d'être
    // cosmétique. Coût nul : `candidates` est déjà en mémoire.
    //
    // `unreadCountsPartlyProven` tient l'invariant si l'ensemble est vide : un
    // candidat sous tous les planchers rend le verdict COMPLET, ce qui est la
    // vérité.
    const touchedBy = (f: UnreadFloor): boolean =>
      candidates.some(
        (c) =>
          c.senderId !== f.id &&
          (f.floorMs === null || c.createdAt.getTime() > f.floorMs)
      );
    const proven = unreadCountsPartlyProven(counts, new Set(floorsToCount.filter(touchedBy).map((f) => f.id)));
    return unreadCountsBeyondWindow(proven, beyond);
  } catch (error) {
    logger.error("[unreadCountsCore] Error computing unread counts", error);
    return unreadCountsUnproven(new Map(floors.map((f) => [f.id, 0])));
  }
}

/**
 * La PROJECTION d'affichage de `measureUnreadCounts` — la carte seule, verdict
 * jeté.
 *
 * Ce n'est pas une jumelle : une ligne, dérivée mécaniquement de la loi, au
 * site unique. Elle existe pour les lecteurs qui n'ont rien à DIRE d'une
 * ignorance — une réponse REST qui rend un nombre, un témoin de parité — et
 * **jamais pour un émetteur de `conversation:unread-updated`** : celui-là
 * recopie un champ autoritatif, donc il doit voir `complete`.
 */
export async function computeUnreadCounts(
  prisma: PrismaClient,
  conversationId: string,
  floors: ReadonlyArray<UnreadFloor>
): Promise<Map<string, number>> {
  return new Map((await measureUnreadCounts(prisma, conversationId, floors)).counts);
}
