/**
 * LA LIGNE DE LISTE POUR UN CLIENT QUI GARDE LES PERSONNES (#23242, étape C).
 *
 * Un client qui annonce `identity-ref` (`X-Meeshy-Capabilities`) a un cache de
 * personnes et une route d'identités par lot (`GET /users/identities`). Une
 * personne dont ce qui est servi EST l'identité de son compte lui arrive réduite
 * à `{ id, identityVersion }` : pseudo, nom, avatar et contour retirés, présence,
 * rôle et identifiants gardés. La réduction ne perd jamais rien — une personne
 * dont le nom ou l'avatar servi diffère de son compte part entière
 * (`reducedToIdentityRef` compare l'empreinte servie à la version).
 *
 * Au niveau du PARTICIPANT, le contour est celui de son compte (il se retrouve
 * par la version) ; son nom et son avatar locaux ne se retirent que s'ils sont
 * ceux du compte. Contrat de lecture : un `displayName` ou un `avatar` ABSENT au
 * niveau participant vaut celui du compte ; `null` reste `null`.
 *
 * Un lecteur qui ne pourrait plus résoudre ce qu'on lui réduit (budget de
 * `GET /users/identities` épuisé ou presque, par compte ou par adresse, budget
 * évincé, Redis muet) reçoit la page ENTIÈRE (#23289).
 *
 * Sans la capacité, cette fonction n'est pas appelée : la charge est celle
 * d'avant, version additive mise à part.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { identityVersion, reducedToIdentityRef } from '@meeshy/shared/utils/person-identity';
import type { PersonProfileDecor } from '@meeshy/shared/types/profile-decor';
import { accountsBlockingViewer, type BlockersPrisma } from '../../utils/accounts-blocking-viewer';
import { announcesCapability, CLIENT_CAPABILITIES } from '../../utils/client-capabilities';
import { IDENTITY_LOOKUP_BUDGET, identityLookupRemaining } from '../../utils/identity-lookup-budget';
import { logWarn } from '../../utils/logger';

type ServedAccount = {
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly identityVersion?: string;
};

type ServedParticipant = {
  readonly userId?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly profileDecor?: PersonProfileDecor;
  readonly user?: ServedAccount | null;
};

const accountIsReducible = (participant: ServedParticipant, account: ServedAccount): boolean =>
  !!account.identityVersion
  && identityVersion({ ...account, profileDecor: participant.profileDecor }) === account.identityVersion;

export function participantWithIdentityRef<P extends ServedParticipant>(participant: P, keepWhole: ReadonlySet<string> = new Set()): P {
  const account = participant.user;
  if (!account || (participant.userId && keepWhole.has(participant.userId)) || !accountIsReducible(participant, account)) return participant;
  const { username: _u, displayName: accountName, avatar: accountAvatar, ...accountRef } = account;
  const { profileDecor: _p, displayName, avatar, ...rest } = participant;
  return {
    ...rest,
    ...(displayName === accountName ? {} : { displayName }),
    ...(avatar === accountAvatar ? {} : { avatar }),
    user: accountRef,
  } as P;
}

type ListRow = {
  readonly participants?: readonly ServedParticipant[];
  readonly lastMessage?: {
    readonly sender?: (ServedAccount & { readonly userId?: string | null; readonly profileDecor?: PersonProfileDecor }) | null;
  } | null;
};

/** Les comptes nommés par une ligne de liste — ceux dont il faut savoir s'ils ont bloqué le lecteur. */
export function listRowAccountIds(row: ListRow): readonly string[] {
  return [
    ...(row.participants ?? []).map((participant) => participant.userId),
    row.lastMessage?.sender?.userId,
  ].filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * `keepWhole` : les comptes qui ont bloqué le lecteur. `GET /users/identities` les tait ; les réduire ici retirerait
 * pour toujours au lecteur ce que la liste lui servait déjà (audit #23242, constat 1). Ils partent entiers.
 */
export function listRowWithIdentityRefs<R extends ListRow>(row: R, keepWhole: ReadonlySet<string> = new Set()): R {
  const sender = row.lastMessage?.sender;
  const senderKeptWhole = !!sender?.userId && keepWhole.has(sender.userId);
  return {
    ...row,
    ...(row.participants ? { participants: row.participants.map((participant) => participantWithIdentityRef(participant, keepWhole)) } : {}),
    ...(row.lastMessage && sender && !senderKeptWhole ? { lastMessage: { ...row.lastMessage, sender: reducedToIdentityRef(sender) } } : {}),
  };
}

/**
 * Le lecteur peut-il résoudre ce que la page réduirait ? Il lui faut, dans le budget de `GET /users/identities`, les
 * personnes de la page plus une page pleine de réserve (#23289). Sinon la page part entière : un budget épuisé coûte
 * des octets, jamais un nom.
 */
export function mayReducePage(rows: readonly ListRow[], remainingLookups: number): boolean {
  const people = new Set(rows.flatMap(listRowAccountIds)).size;
  return remainingLookups >= people + IDENTITY_LOOKUP_BUDGET.listReserve;
}

/**
 * La page réduite pour un client `identity-ref` : une lecture du budget (#23289), une lecture du blocage pour toute
 * la page, puis la réduction. `remainingLookups` vaut `null` quand le budget n'a pas pu être lu : rien n'est réduit.
 */
export async function withIdentityRefs<R extends ListRow>(
  prisma: BlockersPrisma,
  viewerId: string,
  rows: readonly R[],
  remainingLookups: number | null
): Promise<R[]> {
  if (remainingLookups === null || !mayReducePage(rows, remainingLookups)) return [...rows];
  const keepWhole = await accountsBlockingViewer(prisma, viewerId, rows.flatMap(listRowAccountIds));
  return rows.map((row) => listRowWithIdentityRefs(row, keepWhole));
}

/**
 * Les lignes telles que CE client les lit : réduites s'il annonce `identity-ref`, entières sinon, et entières aussi si le
 * budget d'identités est épuisé ou illisible (#23289). La réponse doit porter `Vary: X-Meeshy-Capabilities`.
 */
export async function rowsForClient<R extends ListRow>(
  fastify: FastifyInstance,
  prisma: BlockersPrisma,
  request: Pick<FastifyRequest, 'headers' | 'ip'>,
  { viewerId, rows }: { readonly viewerId: string; readonly rows: readonly R[] },
): Promise<readonly R[]> {
  if (!announcesCapability(request.headers, CLIENT_CAPABILITIES.identityRef)) return rows;
  const remaining = await identityLookupRemaining(fastify, { viewerId, ip: request.ip }).catch((error: unknown) => {
    logWarn(fastify.log, '[conversations] Identity lookup budget unreadable: serving the page whole (#23289)', error);
    return null;
  });
  return withIdentityRefs(prisma, viewerId, rows, remaining);
}
