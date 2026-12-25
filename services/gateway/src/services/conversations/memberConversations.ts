/**
 * LES CONVERSATIONS D'UNE PERSONNE, lues depuis SES participations.
 *
 * Un filtre de relation (`participants: { some: … }`) se compile, sur MongoDB,
 * en une jointure faite pour CHAQUE conversation active de la plateforme, avec
 * tous ses membres, avant le moindre tri : le coût suit la plateforme, pas la
 * personne. `Participant` a un index sur `userId`. On lit donc d'abord les
 * participations, puis les conversations par leur identifiant.
 *
 * L'équivalence est exacte : « il existe une participation qui répond à W » et
 * « l'identifiant est parmi les participations qui répondent à W » disent la
 * même chose. Une condition par `some` devient donc UNE lecture ici, et deux
 * conditions se croisent par leurs identifiants.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

const NO_DOCUMENT = '0'.repeat(24);

/**
 * « Parmi ces identifiants », liste vide comprise. Prisma traduit `in: []` en une
 * condition toujours fausse, que MongoDB évalue sur la collection ENTIÈRE : un
 * lecteur sans conversation coûtait un parcours de toutes celles des autres. Un
 * identifiant qu'aucun document ne porte rend la même réponse par l'index.
 */
export const idAmong = (ids: readonly string[]): { in: string[] } => ({ in: ids.length > 0 ? [...ids] : [NO_DOCUMENT] });

/**
 * Prisma traduit `in` en une suite d'égalités, que MongoDB planifie puis évalue
 * une à une pour chaque document : le coût croît comme le CARRÉ de la liste
 * (mesuré : 1,6 s de processeur pour mille identifiants, 0,2 s en dix fois cent).
 */
const IDS_PER_READ = 100;

/** Ces identifiants en parts, une lecture chacune. Aucun identifiant, aucune part. */
export const idParts = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / IDS_PER_READ) }, (_, part) => ids.slice(part * IDS_PER_READ, (part + 1) * IDS_PER_READ));

type ParticipantReader = Pick<PrismaClient, 'participant'>;

/** Le rang tenu dans chaque conversation où une participation répond à `where`. */
export async function rolesByConversation(prisma: ParticipantReader, where: Prisma.ParticipantWhereInput): Promise<ReadonlyMap<string, string>> {
  const rows = await prisma.participant.findMany({ where, select: { conversationId: true, role: true } });
  return new Map(rows.map((row) => [row.conversationId, row.role]));
}

/** Les conversations où une participation répond à `where`, chacune une fois. */
export async function conversationIdsWith(prisma: ParticipantReader, where: Prisma.ParticipantWhereInput): Promise<string[]> {
  return [...(await rolesByConversation(prisma, where)).keys()];
}
