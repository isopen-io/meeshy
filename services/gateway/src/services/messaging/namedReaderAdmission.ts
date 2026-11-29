/**
 * **CE QU'UNE SORTIE VERS DES LECTEURS *NOMMÉS* A LE DROIT DE SERVIR** — les
 * DEUX lois, composées une fois (#20897).
 *
 * Une diffusion de room se garde par son audience : `loadAdmittedAudience`
 * compose les adresses ET leur complément, et `except()` retire les rooms
 * personnelles des exclus de la même émission. Un canal qui adresse une
 * personne par son NOM n'a pas d'audience à composer — il a une liste de
 * `User.id` qui lui vient du texte — donc rien ne le fait passer par cette
 * porte, et c'est par là que trois canaux de CONTENU sont restés dehors :
 *
 * | canal | ce qui part |
 * |---|---|
 * | `mention:created` (`socketio/emitMentionCreated.ts`) | le texte APRÈS édition, vers `user:<id>` |
 * | la notification de mention (`messageMentions.ts`) | une bannière d'écran verrouillé + un e-mail |
 * | l'éventail PUSH d'un message neuf (`messageNotificationFanOut.ts`) | la bannière de tout membre |
 *
 * ─── Les DEUX lois, et pourquoi une seule était interrogée ───────────────────
 *
 * Les quatre sites de `mention:created` passaient `messageReadership` — la loi
 * du **PLANCHER D'HISTORIQUE** (`socketio/editedAudience.ts`) — et elle est
 * juste. Mais elle rend `{ kind: 'room' }` dès que personne n'est sous
 * plancher, ce qui est le cas NOMINAL, et ce verdict n'a jamais regardé le
 * **LIEN D'ENTRÉE** : `translationReaders` n'appelle
 * `withoutExpiredShareLinks` que sur sa branche `readers`.
 *
 * `blockedReaderKeys({ kind: 'room' })` rend donc l'ensemble VIDE, et un
 * mentionné dont le lien est MORT recevait le texte intégral — par la room
 * personnelle, qui est la seule qui lui reste.
 *
 * > **Deux lois gardent le même contenu, et la plus permissive décidait
 * > seule.** Le témoin qui gelait ce défaut s'appelait « sur `room`, tout le
 * > monde est servi — le verdict nominal ne restreint rien » : une affirmation
 * > EXACTE sur la loi du plancher, et c'est pourquoi personne n'a eu de raison
 * > de l'ouvrir. C'est la forme de #20906 (`withoutExpiredShareLinks`, « sans
 * > les liens ÉCHUS ») rejouée un cran plus haut — non plus un NOM qui figeait
 * > une étroitesse, mais un VERDICT.
 *
 * ─── Ce que ce site N'AJOUTE PAS ────────────────────────────────────────────
 *
 * - **Aucune troisième loi.** Il interroge `withoutExpiredShareLinks`, la porte
 *   que cinq autres sites partagent, et jamais une copie — c'est la copie qui
 *   produirait le quatrième écart que #20897 craint.
 * - **Aucune décision de POPULATION.** Qui perd son accès à quelle mort d'un
 *   lien est tranché par #20896/#20909 et vit DANS la loi (échéance pour tout
 *   porteur ; fermeture, ligne disparue et révocation différée pour les
 *   porteurs sans compte). Ce site ne fait que la poser là où elle manquait.
 * - **Aucune décision de MENTIONNABILITÉ.** #20897 posait la question du
 *   placement — « un utilisateur non admis est-il *mentionnable* ? », auprès de
 *   `validateMentionPermissions`. La réponse est NON, et pour une raison de
 *   DURÉE DE VIE : la ligne de mention est un fait social daté (« Alice a nommé
 *   Bob »), le lien meurt APRÈS elle, et une garde posée à la création
 *   laisserait partir le contenu d'une mention créée pendant que le lien vivait.
 *   Gater la mentionnabilité ferait de plus REFUSER à l'auteur le nom d'un
 *   membre à part entière, sur un état qu'il ne voit pas. **La porte est sur la
 *   REMISE DU CONTENU, comme sur le chemin d'édition.**
 *
 * ─── Le coût, et pourquoi il est proportionnel aux NOMMÉS ───────────────────
 *
 * La lecture est CIBLÉE (`userId ∈ les nommés`), jamais une audience : un
 * message nomme au plus `MAX_MENTIONS_PER_MESSAGE` personnes, et la plupart
 * n'en nomme aucune. Faire descendre la loi du lien dans `translationReaders`
 * aurait fermé les trois canaux d'un coup — et coûté un balayage de
 * participants à CHAQUE remise de traduction, sur le chemin le plus chaud du
 * dépôt, pour une population qui n'est pas celle qu'on garde ici. Cette
 * descente est un lot à part, qui se mesure (#20921).
 *
 * Zéro requête quand rien n'est nommé, ou quand le plancher a déjà tout écarté ;
 * **zéro requête de LIEN** quand aucun nommé n'est entré par un lien
 * (court-circuit de la loi sur l'ensemble de liens vide).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import {
  LINKED_READER_SELECT,
  withoutExpiredShareLinks,
  type ShareLinkBoundParticipant,
} from '../attachments/fileReaderAdmission';
import { blockedReaderKeys, type MessageReadership } from '../../socketio/editedAudience';

/**
 * Le verdict, à DEUX états, et `'unknown'` n'est pas un ensemble vide.
 *
 * C'est la leçon `[]`-vs-`undefined` du cycle 116, que le doc-comment de
 * `emitMentionCreated` porte déjà pour la loi du plancher : un `ReadonlySet`
 * ne peut pas dire « je ne sais pas ». Rendre un ensemble vide sur une lecture
 * tombée transformerait une IGNORANCE en AFFIRMATION (« personne n'est
 * écarté »), et ferait partir le texte vers TOUS les nommés exactement quand la
 * garde ne conclut pas — fail-OUVERT du côté où un secret est en jeu.
 */
export type NamedReaderVerdict =
  | { readonly kind: 'withheld'; readonly keys: ReadonlySet<string> }
  | { readonly kind: 'unknown' };

const UNKNOWN = { kind: 'unknown' } as const;

/** Ce que la porte du lien exige d'une ligne, plus la clé qui NOMME le lecteur. */
const NAMED_READER_SELECT = { userId: true, ...LINKED_READER_SELECT } as const;

type NamedReaderRow = ShareLinkBoundParticipant & { readonly userId: string | null };

export type NamedReaderAdmissionPrisma = Pick<PrismaClient, 'participant' | 'conversationShareLink'>;

/**
 * Les lecteurs NOMMÉS à qui ce message ne doit RIEN servir — plancher
 * d'historique ET lien d'entrée.
 *
 * `readership` est REQUIS, et ce n'est pas une rigueur de forme : rendre la
 * lecture du plancher optionnelle ici donnerait à l'omission le sens de
 * « aucun plancher ne s'applique », c'est-à-dire exactement la confusion que
 * `'unknown'` existe pour empêcher. Les quatre appelants le résolvent déjà,
 * et deux d'entre eux le PARTAGENT avec `message:edited` — le résoudre une
 * seconde fois ici serait deux lectures pour une question, et deux occasions
 * de n'en garder qu'une.
 */
export async function namedReadersWithheld(params: {
  readonly prisma: NamedReaderAdmissionPrisma;
  readonly conversationId: string;
  /** Les lecteurs nommés, en `User.id` — l'espace de `mentionedUserId`. */
  readonly userIds: readonly string[];
  readonly readership: MessageReadership;
  readonly now?: Date;
  /** La panne NOMMÉE chez l'appelant, qui a le contexte pour la journaliser. */
  readonly onError?: (error: unknown) => void;
}): Promise<NamedReaderVerdict> {
  const { prisma, conversationId, userIds, readership, onError } = params;
  if (readership.kind === 'unknown') return UNKNOWN;

  const floor = blockedReaderKeys(readership);
  // Ce que le plancher écarte déjà n'a pas besoin d'être lu : la question du
  // lien ne se pose que des lecteurs qui, sans elle, SERAIENT servis.
  const toJudge = [...new Set(userIds.filter((userId) => !floor.has(userId)))];
  if (toJudge.length === 0) return { kind: 'withheld', keys: floor };

  let rows: readonly NamedReaderRow[];
  try {
    rows = await prisma.participant.findMany({
      // La clause ne porte PAS `PARTICIPATION_VIVANTE`, et c'est un choix de
      // POLARITÉ : une ligne bannie ou inactive rendue ici est JUGÉE sur son
      // lien, donc peut-être écartée de plus ; filtrée par la clause, elle
      // serait « sans ligne », donc « sans lien », donc ADMISE. Une porte de
      // confidentialité échoue en montrant moins. L'appartenance vivante est
      // gardée par ses propres lois chez les trois appelants.
      where: { conversationId, userId: { in: toJudge } },
      select: NAMED_READER_SELECT,
    });
  } catch (error) {
    // Fail-CLOSED, et c'est l'arbitrage que ce canal prend déjà sur
    // `readership.kind === 'unknown'` : une bannière appauvrie se rattrape, un
    // secret poussé sur un écran verrouillé, non.
    onError?.(error);
    return UNKNOWN;
  }

  const admitted = await withoutExpiredShareLinks(prisma, rows, params.now ?? new Date());
  const admittedUserIds = new Set(
    admitted.map((row) => row.userId).filter((userId): userId is string => userId !== null),
  );
  const keys = new Set(floor);
  for (const row of rows) {
    // Un nommé SANS ligne de participation n'apparaît pas ici : il n'est entré
    // par aucun lien, donc aucune mort de lien ne le vise. Ce que son absence
    // de ligne lui ouvre par ailleurs est la portée `directory` de
    // `validateMentionPermissions`, bornée par les trois appelants (#20100 bis).
    if (row.userId !== null && !admittedUserIds.has(row.userId)) keys.add(row.userId);
  }
  return { kind: 'withheld', keys };
}
