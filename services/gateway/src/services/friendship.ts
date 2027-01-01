import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  compareRelationLevel,
  minRelationLevel,
  parseRelationLevel,
  relationPairKey,
  RELATION_LEVELS,
  type RelationLevel,
} from '@meeshy/shared/types/relation';
import { friendshipBackfillProjection, isChosenLink, type UserRelationRow } from './relations/userRelationWriter';

/**
 * LE SITE UNIQUE DU NIVEAU EFFECTIF entre deux comptes (#13927, cercles).
 *
 * « Ces deux comptes sont-ils amis ? » s'écrivait six fois dans le gateway
 * (feed, temps réel social, duo, retour d'un contact, arrivée d'un contact,
 * découvrabilité du profil) : six copies d'une même question divergent en
 * silence — celle qui bouge ne fait rougir aucune des cinq autres. La question
 * est désormais « quel est leur NIVEAU ? », et l'amitié n'en est qu'une
 * PROJECTION (`niveau >= FRIEND`). Une garde de source (`relation-access-
 * single-site-guard.test.ts`) interdit d'en réécrire la lecture ailleurs.
 *
 * ## D'où vient le niveau
 *
 * 1. la ligne `UserRelation` de la paire : le MINIMUM des deux accords (RG-01 :
 *    aucun accès à sens unique), toute valeur illisible lue PUBLIC ;
 * 2. une `FriendRequest` ACCEPTÉE entre les deux se lit comme le RATTRAPAGE la
 *    laissera (`friendshipBackfillProjection`, `relations/userRelationWriter.ts`) :
 *    sans ligne, ou sur une ligne née plus bas sans baisse postérieure à
 *    l'acceptation (Connaissance née avant le rattrapage, écriture du lien
 *    ratée après une amitié renouée), elle vaut `FRIEND` au moins. Une baisse
 *    gravée À la date de l'acceptation ou APRÈS l'emporte (RG-07) : une vieille
 *    demande ne la relève pas. Le niveau lu avant le rattrapage est donc celui
 *    qu'il laissera — aucun ami perdu ni gagné entre le déploiement et le
 *    rattrapage (spec § 2) ; une seconde règle de réconciliation, ici, aurait
 *    divergé de celle de l'écrivain ;
 * 3. sinon `PUBLIC`.
 *
 * Le niveau rendu est celui des ACCORDS. Le relèvement à COMMUNITY (une
 * communauté en commun) et le blocage appartiennent à la loi
 * (`resolveRelationAccess`) : ils ne se lisent pas ici.
 */
export type RelationLevelDb = Pick<PrismaClient, 'friendRequest' | 'userRelation'>;

const MIN_FRIEND: RelationLevel = 'FRIEND';
const FRIEND_AND_ABOVE: readonly RelationLevel[] = ['FRIEND', 'CLOSE', 'BLOOD'];
const CLOSE_AND_ABOVE: readonly RelationLevel[] = ['CLOSE', 'BLOOD'];

const LINK_SELECT = {
  id: true,
  userLowId: true,
  userHighId: true,
  grantedByLow: true,
  grantedByHigh: true,
  transitions: true,
} as const;

const ACCEPTANCE_SELECT = { senderId: true, receiverId: true, respondedAt: true, updatedAt: true } as const;

type Acceptance = {
  readonly senderId: string;
  readonly receiverId: string;
  readonly respondedAt?: Date | null;
  readonly updatedAt?: Date | null;
};

/** `undefined` : aucune demande acceptée ; `null` : acceptée, sans date lisible. */
type AcceptedAt = Date | null | undefined;

const grantedMinimum = (row: Pick<UserRelationRow, 'grantedByLow' | 'grantedByHigh'>): RelationLevel =>
  minRelationLevel(parseRelationLevel(row.grantedByLow), parseRelationLevel(row.grantedByHigh));

const isFriendLevel = (level: RelationLevel): boolean => compareRelationLevel(level, MIN_FRIEND) >= 0;

const otherSide = (row: { userLowId: string; userHighId: string }, subject: string): string =>
  row.userLowId === subject ? row.userHighId : row.userLowId;

const otherParty = (request: Pick<Acceptance, 'senderId' | 'receiverId'>, subject: string): string =>
  request.senderId === subject ? request.receiverId : request.senderId;

/** La date d'acceptation, comme le rattrapage la lit (`respondedAt`, à défaut `updatedAt`). */
const acceptedAtOf = (request: Acceptance): Date | null => request.respondedAt ?? request.updatedAt ?? null;

/** La PLUS RÉCENTE des acceptations d'une paire (sans unique de paire, il peut y en avoir plusieurs). */
const latestAcceptance = (current: AcceptedAt, next: Date | null): Date | null => {
  if (!current) return next;
  if (!next) return current;
  return next.getTime() > current.getTime() ? next : current;
};

/** La ligne telle que le rattrapage la laissera (la ligne lue si aucune demande acceptée). */
function servedRow(row: UserRelationRow | null, a: string, b: string, acceptedAt: AcceptedAt): UserRelationRow | null {
  if (acceptedAt === undefined) return row;
  return friendshipBackfillProjection(row, relationPairKey(a, b), acceptedAt);
}

/** Le niveau servi : celui de la ligne telle que le rattrapage la laissera. */
function servedLevel(row: UserRelationRow | null, a: string, b: string, acceptedAt: AcceptedAt): RelationLevel {
  const served = servedRow(row, a, b, acceptedAt);
  return served ? grantedMinimum(served) : 'PUBLIC';
}

const needsAcceptance = (row: UserRelationRow | null | undefined): boolean => !row || !isFriendLevel(grantedMinimum(row));

/** La demande ACCEPTÉE la plus récente entre deux comptes, dans un sens comme dans l'autre. `pending` et `rejected` ne valent rien. */
async function acceptationEntre(prisma: Pick<PrismaClient, 'friendRequest'>, a: string, b: string): Promise<AcceptedAt> {
  const ligne = await prisma.friendRequest.findFirst({
    where: {
      status: 'accepted',
      OR: [
        { senderId: a, receiverId: b },
        { senderId: b, receiverId: a },
      ],
    },
    select: ACCEPTANCE_SELECT,
    orderBy: { updatedAt: 'desc' },
  });

  return ligne ? acceptedAtOf(ligne) : undefined;
}

export async function niveauEffectif(prisma: RelationLevelDb, a: string, b: string): Promise<RelationLevel> {
  if (!a || !b || a === b) return 'PUBLIC';

  const ligne: UserRelationRow | null = await prisma.userRelation.findUnique({
    where: { userLowId_userHighId: relationPairKey(a, b) },
    select: LINK_SELECT,
  });
  if (ligne && isFriendLevel(grantedMinimum(ligne))) return grantedMinimum(ligne);

  return servedLevel(ligne, a, b, await acceptationEntre(prisma, a, b));
}

/**
 * La paire a-t-elle été liée au SANG depuis `since` (#14110, MIN-04, audit M3) ?
 * Lu sur la LIGNE enregistrée, jamais sur un verdict d'accès : la loi rend
 * `allowed: false` dès qu'il y a blocage, et bloquer puis signaler est le geste
 * naturel. Une baisse posée depuis `since` (transition partant du Sang) compte
 * encore : la baisse juste avant de signaler n'efface pas ce qui qualifie le
 * signalement. Aucun accès n'en dépend : la réponse ORDONNE la file, elle ne
 * garde rien.
 */
export async function lienSangDepuis(prisma: Pick<PrismaClient, 'userRelation'>, a: string, b: string, since: Date): Promise<boolean> {
  if (!a || !b || a === b) return false;
  const ligne: UserRelationRow | null = await prisma.userRelation.findUnique({
    where: { userLowId_userHighId: relationPairKey(a, b) },
    select: LINK_SELECT,
  });
  if (!ligne) return false;
  if (grantedMinimum(ligne) === 'BLOOD') return true;
  return (ligne.transitions ?? []).some((t) => t.from === 'BLOOD' && t.at instanceof Date && t.at.getTime() >= since.getTime());
}

/**
 * {@link niveauEffectif}, lu de façon UNIFORME : la ligne et la demande acceptée
 * sont lues ensemble, quel que soit le lien. Pour une porte dont le LECTEUR
 * choisit la cible (`GET /relations/:userId`) : le nombre de lectures ne dit
 * rien du lien, et un bloqué ne se distingue pas d'un inconnu par le temps.
 * Même loi (`servedLevel` rend le minimum d'une ligne déjà ≥ Ami), une lecture
 * de plus pour un ami — en parallèle, donc sans attente de plus.
 */
export async function niveauEffectifUniforme(prisma: RelationLevelDb, a: string, b: string): Promise<RelationLevel> {
  if (!a || !b || a === b) return 'PUBLIC';

  const [ligne, acceptee]: [UserRelationRow | null, AcceptedAt] = await Promise.all([
    prisma.userRelation.findUnique({ where: { userLowId_userHighId: relationPairKey(a, b) }, select: LINK_SELECT }),
    acceptationEntre(prisma, a, b),
  ]);

  return servedLevel(ligne, a, b, acceptee);
}

/**
 * Un lien CHOISI unit-il la paire (#14682) ? Une Connaissance acceptée ou au-dessus, lue comme partout ailleurs :
 * une amitié acceptée que le rattrapage n'a pas encore gravée en ligne EST un lien choisi. Une Connaissance née
 * toute seule n'en est pas un.
 */
export async function lienChoisi(prisma: RelationLevelDb, pair: { readonly userLowId: string; readonly userHighId: string }): Promise<boolean> {
  const ligne: UserRelationRow | null = await prisma.userRelation.findUnique({ where: { userLowId_userHighId: pair } });
  return isChosenLink(ligne) || isFriendLevel(await niveauEffectif(prisma, pair.userLowId, pair.userHighId));
}

/** Ce que chacun des deux côtés accorde à l'autre, dans le sens du LECTEUR. */
export type AccordsEntre = { readonly byViewer: RelationLevel; readonly byTarget: RelationLevel };

/**
 * Les DEUX accords d'une paire — {@link niveauEffectifUniforme} en garde le
 * minimum, la fiche par cercle (#18861) dit lequel manque pour monter. Même
 * lecture (la ligne et la demande acceptée, ensemble), même projection du
 * rattrapage : aucune seconde règle de réconciliation.
 */
export async function accordsEntre(prisma: RelationLevelDb, viewerId: string, targetId: string): Promise<AccordsEntre> {
  const none: AccordsEntre = { byViewer: 'PUBLIC', byTarget: 'PUBLIC' };
  if (!viewerId || !targetId || viewerId === targetId) return none;

  const [ligne, acceptee]: [UserRelationRow | null, AcceptedAt] = await Promise.all([
    prisma.userRelation.findUnique({ where: { userLowId_userHighId: relationPairKey(viewerId, targetId) }, select: LINK_SELECT }),
    acceptationEntre(prisma, viewerId, targetId),
  ]);
  const served = servedRow(ligne, viewerId, targetId, acceptee);
  if (!served) return none;

  const low = parseRelationLevel(served.grantedByLow);
  const high = parseRelationLevel(served.grantedByHigh);
  return served.userLowId === viewerId ? { byViewer: low, byTarget: high } : { byViewer: high, byTarget: low };
}

/** Au-delà, la base ne reçoit plus la liste : Prisma traduit `in` en une disjonction, dont le coût dépasse le linéaire. */
const LISTE_ENVOYEE_MAX = 50;

/** Relire un lien du sujet coûte environ dix fois moins qu'envoyer un candidat (mesuré, #26459). */
const LIENS_LUS_PAR_CANDIDAT = 10;

/**
 * Les lignes qui relient le sujet à l'un des `autres`, et elles seules. Liste longue : on lit les
 * liens du SUJET, et on trie ici. S'il en a plus que `LIENS_LUS_PAR_CANDIDAT` par candidat, la
 * requête précise redevient la moins chère — et la lecture coupée ne sert à rien d'autre.
 */
async function lireParmi<T>(
  autres: ReadonlyArray<string>,
  lecture: {
    readonly precise: () => Promise<T[]>;
    readonly duSujet: (take: number) => Promise<T[]>;
    readonly autreDe: (ligne: T) => string;
  }
): Promise<T[]> {
  if (autres.length <= LISTE_ENVOYEE_MAX) return lecture.precise();
  const plafond = autres.length * LIENS_LUS_PAR_CANDIDAT;
  const liens = await lecture.duSujet(plafond);
  if (liens.length >= plafond) return lecture.precise();
  const voulus = new Set(autres);
  return liens.filter((ligne) => voulus.has(lecture.autreDe(ligne)));
}

async function lignesParmi(
  prisma: Pick<PrismaClient, 'userRelation'>,
  sujet: string,
  autres: ReadonlyArray<string>
): Promise<ReadonlyMap<string, UserRelationRow>> {
  if (autres.length === 0) return new Map();
  const lignes = await lireParmi<UserRelationRow>(autres, {
    precise: () => prisma.userRelation.findMany({
      where: {
        OR: [
          { userLowId: sujet, userHighId: { in: [...autres] } },
          { userHighId: sujet, userLowId: { in: [...autres] } },
        ],
      },
      select: LINK_SELECT,
    }),
    duSujet: (take) => prisma.userRelation.findMany({
      where: { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
      select: LINK_SELECT,
      take,
    }),
    autreDe: (ligne) => otherSide(ligne, sujet),
  });

  return new Map(lignes.map((ligne) => [otherSide(ligne, sujet), ligne]));
}

/** Les demandes ACCEPTÉES entre `sujet` et l'un des `autres`, dans un sens comme dans l'autre. */
async function demandesAccepteesParmi(
  prisma: Pick<PrismaClient, 'friendRequest'>,
  sujet: string,
  autres: ReadonlyArray<string>
): Promise<Acceptance[]> {
  if (autres.length === 0) return [];
  return lireParmi<Acceptance>(autres, {
    precise: () => prisma.friendRequest.findMany({
      where: {
        status: 'accepted',
        OR: [
          { senderId: sujet, receiverId: { in: [...autres] } },
          { senderId: { in: [...autres] }, receiverId: sujet },
        ],
      },
      select: ACCEPTANCE_SELECT,
    }),
    duSujet: (take) => prisma.friendRequest.findMany({
      where: { status: 'accepted', OR: [{ senderId: sujet }, { receiverId: sujet }] },
      select: ACCEPTANCE_SELECT,
      // L'ordre de l'index : sans lui, la base lit toutes les demandes avant d'appliquer `take`.
      orderBy: { createdAt: 'desc' },
      take,
    }),
    autreDe: (demande) => otherParty(demande, sujet),
  });
}

const acceptationsParAutre = (sujet: string, demandes: ReadonlyArray<Acceptance>): ReadonlyMap<string, Date | null> =>
  demandes.reduce((parAutre, demande) => {
    const autre = otherParty(demande, sujet);
    return parAutre.set(autre, latestAcceptance(parAutre.get(autre), acceptedAtOf(demande)));
  }, new Map<string, Date | null>());

/**
 * Le niveau de `sujet` avec CHACUN des `candidats` — la même loi que
 * {@link niveauEffectif}, en deux requêtes au plus pour un éventail. Une entrée
 * par candidat distinct (soi écarté), `PUBLIC` à défaut de lien.
 */
export async function niveauxParmi(
  prisma: RelationLevelDb,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<ReadonlyMap<string, RelationLevel>> {
  const autres = [...new Set(candidats)].filter((id) => id && id !== sujet);
  if (!sujet || autres.length === 0) return new Map();

  const lues = await lignesParmi(prisma, sujet, autres);
  const demandes = await demandesAccepteesParmi(prisma, sujet, autres.filter((id) => needsAcceptance(lues.get(id))));
  const acceptations = acceptationsParAutre(sujet, demandes);

  return new Map(autres.map((id) => [id, servedLevel(lues.get(id) ?? null, sujet, id, acceptations.get(id))]));
}

/**
 * Ceux des `candidats` que `sujet` connaît déjà : un lien effectif d'au moins Connaissance (#26118). Les suggestions
 * d'amis ne les proposent plus.
 */
export async function dejaLiesParmi(
  prisma: RelationLevelDb,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<string[]> {
  const niveaux = await niveauxParmi(prisma, sujet, candidats);
  return [...niveaux].filter(([, niveau]) => compareRelationLevel(niveau, 'ACQUAINTANCE') >= 0).map(([id]) => id);
}

/** La PLUS ANCIENNE des acceptations d'une paire : la date depuis laquelle on est amis. */
const earliestAcceptance = (current: Date | undefined, next: Date | null): Date | undefined => {
  if (!next) return current;
  if (!current) return next;
  return next.getTime() < current.getTime() ? next : current;
};

/**
 * DEPUIS QUAND `sujet` est ami avec chacun des `candidats` (#22743, `friendsSince` de la liste d'amis) : la date de
 * la plus ancienne demande ACCEPTÉE qui relie encore la paire, lue comme le rattrapage la lit (`respondedAt`, à
 * défaut `updatedAt`). UNE requête pour l'éventail, jamais une par ami. Un candidat sans demande acceptée, ou sans
 * date lisible, est absent de la carte.
 */
export async function amisDepuisParmi(
  prisma: Pick<PrismaClient, 'friendRequest'>,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<ReadonlyMap<string, Date>> {
  const autres = [...new Set(candidats)].filter((id) => id && id !== sujet);
  if (!sujet || autres.length === 0) return new Map();

  const demandes = await demandesAccepteesParmi(prisma, sujet, autres);

  return demandes.reduce((parAutre, demande) => {
    const autre = otherParty(demande, sujet);
    const depuis = earliestAcceptance(parAutre.get(autre), acceptedAtOf(demande));
    return depuis ? parAutre.set(autre, depuis) : parAutre;
  }, new Map<string, Date>());
}

/**
 * Ce que `sujet` ACCORDE à chacun des `autres` — le sens du lecteur de
 * {@link accordsEntre}, pour un éventail (« En commun », #19200 : le cercle que
 * le lecteur donne à un ami en commun, jamais celui que la cible lui donne).
 * Même lecture et même projection du rattrapage ; `PUBLIC` à défaut de lien.
 */
export async function accordsDonnesParmi(
  prisma: RelationLevelDb,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<ReadonlyMap<string, RelationLevel>> {
  const autres = [...new Set(candidats)].filter((id) => id && id !== sujet);
  if (!sujet || autres.length === 0) return new Map();

  const [lues, demandes] = await Promise.all([lignesParmi(prisma, sujet, autres), demandesAccepteesParmi(prisma, sujet, autres)]);
  const acceptations = acceptationsParAutre(sujet, demandes);

  return new Map(
    autres.map((id) => {
      const served = servedRow(lues.get(id) ?? null, sujet, id, acceptations.get(id));
      if (!served) return [id, 'PUBLIC' as RelationLevel] as const;
      return [id, parseRelationLevel(served.userLowId === sujet ? served.grantedByLow : served.grantedByHigh)] as const;
    })
  );
}

/**
 * Deux comptes sont-ils AMIS — un lien d'au moins `FRIEND` ? Projection de
 * {@link niveauEffectif}, signature conservée pour ses appelants historiques.
 */
export async function amitieAcceptee(prisma: RelationLevelDb, a: string, b: string): Promise<boolean> {
  return isFriendLevel(await niveauEffectif(prisma, a, b));
}

/**
 * Lesquels, parmi `candidats`, sont AMIS de `sujet` — projection de
 * {@link niveauxParmi} (la sonnerie d'un appel de groupe, #8073).
 */
export async function amisAcceptesParmi(
  prisma: RelationLevelDb,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<Set<string>> {
  const niveaux = await niveauxParmi(prisma, sujet, candidats);
  return new Set([...niveaux].filter(([, niveau]) => isFriendLevel(niveau)).map(([id]) => id));
}

type DatedFriend = { readonly id: string; readonly at: number };

const timeOf = (value: unknown): number => (value instanceof Date ? value.getTime() : 0);

const newestFirst = (a: DatedFriend, b: DatedFriend): number => b.at - a.at;

const lastSeenPerId = (friends: ReadonlyArray<DatedFriend>): DatedFriend[] =>
  [...friends.reduce((byId, f) => byId.set(f.id, Math.max(byId.get(f.id) ?? 0, f.at)), new Map<string, number>())].map(
    ([id, at]) => ({ id, at })
  );

/**
 * TOUS les comptes liés à `sujet` par un lien d'au moins `FRIEND`, les plus
 * récemment touchés d'abord, bornés à `limit` quand l'éventail est borné (le
 * retour d'un contact). Lignes `UserRelation` d'abord ; les demandes acceptées
 * n'y ajoutent que les paires SANS ligne, ou dont la ligne est au moins `FRIEND`.
 * Le blocage n'est PAS lu ici : il appartient à l'appelant (loi d'accès).
 */
export async function amisAcceptes(
  prisma: RelationLevelDb,
  sujet: string,
  options: { readonly limit?: number } = {}
): Promise<string[]> {
  if (!sujet) return [];

  const [lignes, demandes] = await Promise.all([
    prisma.userRelation.findMany({
      where: {
        AND: [
          { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
          { grantedByLow: { in: [...FRIEND_AND_ABOVE] } },
          { grantedByHigh: { in: [...FRIEND_AND_ABOVE] } },
        ],
      },
      select: { userLowId: true, userHighId: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: options.limit,
    }),
    prisma.friendRequest.findMany({
      where: { status: 'accepted', OR: [{ senderId: sujet }, { receiverId: sujet }] },
      select: ACCEPTANCE_SELECT,
      orderBy: { updatedAt: 'desc' },
      take: options.limit,
    }),
  ]);

  const viaLignes: DatedFriend[] = lignes.map((l) => ({ id: otherSide(l, sujet), at: timeOf(l.updatedAt) }));
  const dejaAmis = new Set(viaLignes.map((f) => f.id));
  const viaDemandes: DatedFriend[] = demandes
    .map((d) => ({ id: otherParty(d, sujet), at: timeOf(d.updatedAt) }))
    .filter((f) => f.id && f.id !== sujet && !dejaAmis.has(f.id));

  const candidats = [...new Set(viaDemandes.map((f) => f.id))];
  const lues = await lignesParmi(prisma, sujet, candidats);
  const acceptations = acceptationsParAutre(sujet, demandes);
  const recuperes = viaDemandes.filter((f) =>
    isFriendLevel(servedLevel(lues.get(f.id) ?? null, sujet, f.id, acceptations.get(f.id)))
  );

  const tous = lastSeenPerId([...viaLignes, ...recuperes]).sort(newestFirst);
  return tous.slice(0, options.limit).map((f) => f.id);
}

/**
 * Les comptes à qui la présence de `sujet` a pu être montrée, ou l'inverse : un accord d'au moins
 * `FRIEND` d'un côté, aujourd'hui ou dans l'historique du lien, ou une demande acceptée. Ce sont des
 * CANDIDATS, jamais une audience : la loi juge chaque paire ensuite.
 */
export async function amisPresentsOuPasses(prisma: RelationLevelDb, sujet: string): Promise<string[]> {
  if (!sujet) return [];
  const [lignes, demandes] = await Promise.all([
    prisma.userRelation.findMany({
      where: { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
      select: LINK_SELECT,
    }),
    prisma.friendRequest.findMany({
      where: { status: 'accepted', OR: [{ senderId: sujet }, { receiverId: sujet }] },
      select: ACCEPTANCE_SELECT,
    }),
  ]);
  const amiUnJour = (ligne: (typeof lignes)[number]): boolean =>
    [ligne.grantedByLow, ligne.grantedByHigh, ...ligne.transitions.flatMap((passage) => [passage.from, passage.to])]
      .some((niveau) => isFriendLevel(parseRelationLevel(niveau)));
  const ids = [
    ...lignes.filter(amiUnJour).map((ligne) => otherSide(ligne, sujet)),
    ...demandes.map((demande) => otherParty(demande, sujet)),
  ];
  return [...new Set(ids)].filter((id) => id && id !== sujet);
}

/** Un compte lié à `sujet`, et le NIVEAU EFFECTIF de ce lien. */
export type CompteLie = { readonly id: string; readonly niveau: RelationLevel };

const COMPTES_LIES_PLAFOND = 500;

/**
 * TOUS les comptes liés à `sujet` par un lien au-dessus de `PUBLIC` — la connaissance
 * comprise —, du plus PROCHE au plus lointain (`BLOOD` → `COMMUNITY`), et à niveau
 * égal les plus récemment touchés d'abord. Lignes `UserRelation` de tout niveau, et
 * demandes acceptées sans ligne ; chaque niveau passe par {@link niveauxParmi}, la
 * même loi que partout (#14052, la mention). Borné à `limit` par source. Le blocage
 * appartient à l'appelant.
 */
export async function comptesLies(
  prisma: RelationLevelDb,
  sujet: string,
  options: { readonly limit?: number } = {}
): Promise<CompteLie[]> {
  if (!sujet) return [];
  const take = options.limit ?? COMPTES_LIES_PLAFOND;

  const [lignes, demandes] = await Promise.all([
    prisma.userRelation.findMany({
      where: { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
      select: { userLowId: true, userHighId: true },
      orderBy: { updatedAt: 'desc' },
      take,
    }),
    prisma.friendRequest.findMany({
      where: { status: 'accepted', OR: [{ senderId: sujet }, { receiverId: sujet }] },
      select: { senderId: true, receiverId: true },
      orderBy: { updatedAt: 'desc' },
      take,
    }),
  ]);

  const ordre = [
    ...new Set([...lignes.map((l) => otherSide(l, sujet)), ...demandes.map((d) => otherParty(d, sujet))]),
  ].filter((id) => id && id !== sujet);
  const niveaux = await niveauxParmi(prisma, sujet, ordre);

  return ordre
    .map((id, rang) => ({ id, niveau: niveaux.get(id) ?? 'PUBLIC', rang }))
    .filter((lien) => lien.niveau !== 'PUBLIC')
    .sort((a, b) => compareRelationLevel(b.niveau, a.niveau) || a.rang - b.rang)
    .map(({ id, niveau }) => ({ id, niveau }));
}

/**
 * Range `ids` du lien le plus PROCHE au plus lointain selon `niveaux`, sans défaire
 * l'ordre d'entrée à niveau égal (un id absent vaut `PUBLIC`). Le tri des niveaux
 * reste ici, au site de la loi (garde `relation-access-single-site-guard`).
 */
export function plusProchesDabord(ids: ReadonlyArray<string>, niveaux: ReadonlyMap<string, RelationLevel>): string[] {
  return ids
    .map((id, rang) => ({ id, rang, niveau: niveaux.get(id) ?? 'PUBLIC' }))
    .sort((a, b) => compareRelationLevel(b.niveau, a.niveau) || a.rang - b.rang)
    .map(({ id }) => id);
}

/** Les niveaux de `plancher` au Sang, du plus haut au plus bas : l'ordre dans lequel une lecture bornée descend. */
const cransDepuisLeSang = (plancher: RelationLevel): readonly RelationLevel[] =>
  RELATION_LEVELS.filter((niveau) => compareRelationLevel(niveau, plancher) >= 0).reverse();

/** Les lignes de `sujet` dont les DEUX accords atteignent `cran`. */
const lignesAuMoins = (sujet: string, cran: RelationLevel) => {
  const admis = RELATION_LEVELS.filter((niveau) => compareRelationLevel(niveau, cran) >= 0);
  return {
    AND: [
      { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
      { grantedByLow: { in: [...admis] } },
      { grantedByHigh: { in: [...admis] } },
    ],
  };
};

/**
 * Les LIGNES de `sujet`, pour qui les sert (« Mes cercles », #26659) : toutes, en une lecture, tant qu'elles tiennent
 * dans `limit`. Au-delà, cette lecture a coupé au hasard : on relit alors cran par cran, du Sang à la Connaissance,
 * chacun borné à `limit`, les plus récemment touchées d'abord. Une foule de Connaissances n'évince donc ni un Sang ni
 * un Proche — la règle de {@link comptesAuMoins}, qui rend des comptes et non des lignes. Relue, la liste va du plus
 * proche au plus lointain et peut dépasser `limit` (une borne par cran) : l'appelant la rogne.
 *
 * `coupee` dit s'il reste des liens VIVANTS au-delà de `limit` (#26686) : chaque lecture demande une ligne de plus que
 * la borne. Une liste qui tient juste n'est pas coupée, et des liens quittés ne la font pas dire coupée.
 */
export async function lignesPlusProchesDabord(
  prisma: Pick<PrismaClient, 'userRelation'>,
  sujet: string,
  options: { readonly limit: number }
): Promise<{ readonly lignes: UserRelationRow[]; readonly coupee: boolean }> {
  if (!sujet) return { lignes: [], coupee: false };
  const select = { ...LINK_SELECT, levelSince: true } as const;
  const take = options.limit + 1;
  const toutes: UserRelationRow[] = await prisma.userRelation.findMany({
    where: { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
    select,
    take,
  });
  if (toutes.length <= options.limit) return { lignes: toutes, coupee: false };

  const parCran: UserRelationRow[][] = await Promise.all(
    cransDepuisLeSang('ACQUAINTANCE').map((cran) =>
      prisma.userRelation.findMany({
        where: lignesAuMoins(sujet, cran),
        select,
        orderBy: { updatedAt: 'desc' },
        take,
      })
    )
  );
  const lignes = [...new Map(parCran.flat().map((ligne) => [otherSide(ligne, sujet), ligne] as const)).values()].sort((a, b) =>
    compareRelationLevel(grantedMinimum(b), grantedMinimum(a))
  );
  return { lignes, coupee: lignes.length > options.limit };
}

/** Ceux des `candidats` qu'AUCUNE ligne `UserRelation` ne relie à `sujet` : les amis que le rattrapage n'a pas encore écrits. */
export async function sansLigneParmi(
  prisma: Pick<PrismaClient, 'userRelation'>,
  sujet: string,
  candidats: ReadonlyArray<string>
): Promise<string[]> {
  const lues = await lignesParmi(prisma, sujet, candidats);
  return candidats.filter((id) => !lues.has(id));
}

/**
 * Les comptes liés à `sujet` par un niveau effectif d'AU MOINS `plancher`, du plus
 * proche au plus lointain — l'énumérateur des éventails d'entourage (#13929).
 *
 * La lecture DESCEND les niveaux (Sang, puis Proche, puis Ami, puis Connaissance)
 * et s'arrête dès qu'un cran remplit la borne : chaque requête ne rend que les
 * lignes dont les DEUX accords atteignent le cran lu, et les crans déjà lus sont
 * gardés. Une foule de Connaissances récentes n'évince donc jamais un Sang ancien.
 * Les demandes acceptées ne sont lues que si le plancher est au plus `FRIEND`
 * (une demande acceptée ne vaut jamais plus). Chaque niveau repasse par
 * {@link niveauxParmi}, la même loi que partout. `PUBLIC` et `COMMUNITY` ne
 * s'énumèrent pas ici (aucune ligne ne les porte) : la communauté appartient à
 * l'appelant, le blocage aussi. L'appelant borne le résultat.
 */
export async function comptesAuMoins(
  prisma: RelationLevelDb,
  sujet: string,
  plancher: RelationLevel,
  options: { readonly limit: number }
): Promise<CompteLie[]> {
  if (!sujet || compareRelationLevel(plancher, 'ACQUAINTANCE') < 0) return [];

  const lus = new Set<string>();
  for (const cran of cransDepuisLeSang(plancher)) {
    const lignes = await prisma.userRelation.findMany({
      where: lignesAuMoins(sujet, cran),
      select: { userLowId: true, userHighId: true },
      orderBy: { updatedAt: 'desc' },
      take: options.limit,
    });
    lignes.forEach((ligne) => lus.add(otherSide(ligne, sujet)));
    if (lus.size >= options.limit) break;
  }

  const amis =
    lus.size < options.limit && compareRelationLevel(plancher, MIN_FRIEND) <= 0
      ? await amisAcceptes(prisma, sujet, { limit: options.limit })
      : [];
  const ordre = [...new Set([...lus, ...amis])].filter((id) => id && id !== sujet);
  const niveaux = await niveauxParmi(prisma, sujet, ordre);

  return plusProchesDabord(ordre, niveaux)
    .map((id) => ({ id, niveau: niveaux.get(id) ?? 'PUBLIC' }))
    .filter((lien) => compareRelationLevel(lien.niveau, plancher) >= 0);
}

/** Taille d'une page de {@link liensStockesAuMoins} : une lecture bornée, répétée jusqu'au dernier lien. */
export const LIENS_STOCKES_PAGE = 500;

/**
 * TOUS les comptes dont la ligne `UserRelation` avec `sujet` porte, des DEUX côtés, un accord
 * d'au moins `plancher` — sans borne, lus page après page dans l'ordre des identifiants de
 * ligne (#20923). C'est un SUR-ENSEMBLE des liens effectifs de ce niveau : une demande acceptée
 * ne vaut jamais plus que `FRIEND`, et rien ne relève un niveau au-dessus du minimum des deux
 * accords. Il sert les volets qui doivent SOLDER chaque compte qui a pu être servi (une sortie
 * de compte), jamais une audience : la loi juge chaque paire ensuite. Une page qui échoue LÈVE ;
 * une base qui n'avance pas arrête la lecture.
 */
export async function liensStockesAuMoins(
  prisma: Pick<PrismaClient, 'userRelation'>,
  sujet: string,
  plancher: RelationLevel
): Promise<readonly string[]> {
  if (!sujet) return [];
  const admis = RELATION_LEVELS.filter((niveau) => compareRelationLevel(niveau, plancher) >= 0);
  const depuis = async (apres: string | null, lus: readonly string[]): Promise<readonly string[]> => {
    const lignes = await prisma.userRelation.findMany({
      where: {
        AND: [
          { OR: [{ userLowId: sujet }, { userHighId: sujet }] },
          { grantedByLow: { in: [...admis] } },
          { grantedByHigh: { in: [...admis] } },
          ...(apres === null ? [] : [{ id: { gt: apres } }]),
        ],
      },
      select: { id: true, userLowId: true, userHighId: true },
      orderBy: { id: 'asc' },
      take: LIENS_STOCKES_PAGE,
    });
    const ids = [...lus, ...lignes.map((ligne) => otherSide(ligne, sujet))];
    const derniere = lignes.at(-1);
    const avance = derniere !== undefined && (apres === null || derniere.id > apres);
    return lignes.length < LIENS_STOCKES_PAGE || !avance ? ids : depuis(derniere.id, ids);
  };
  return [...new Set(await depuis(null, []))].filter((id) => id && id !== sujet);
}

/**
 * Par compte, combien des `amis` donnés lui sont liés par une ligne `UserRelation`
 * d'au moins `FRIEND` des DEUX côtés — les amis en commun des suggestions (#21314).
 * UNE lecture bornée à `limit` lignes pour tout le lot. Seuls les liens STOCKÉS
 * comptent : un ami d'avant les cercles, sans ligne, n'est pas compté (le compte
 * sert à proposer, jamais à ouvrir un accès).
 */
export async function amisEnCommunParCompte(
  prisma: Pick<PrismaClient, 'userRelation'>,
  amis: ReadonlyArray<string>,
  options: { readonly limit: number; readonly prochesSeulement?: boolean }
): Promise<Map<string, number>> {
  if (amis.length === 0) return new Map();
  const lot = new Set(amis);
  const niveaux = options.prochesSeulement ? CLOSE_AND_ABOVE : FRIEND_AND_ABOVE;
  const lignes = await prisma.userRelation.findMany({
    where: {
      AND: [
        { OR: [{ userLowId: { in: [...lot] } }, { userHighId: { in: [...lot] } }] },
        { grantedByLow: { in: [...niveaux] } },
        { grantedByHigh: { in: [...niveaux] } },
      ],
    },
    select: { userLowId: true, userHighId: true },
    take: options.limit,
  });
  const lies = lignes.flatMap((ligne) => [
    ...(lot.has(ligne.userLowId) ? [ligne.userHighId] : []),
    ...(lot.has(ligne.userHighId) ? [ligne.userLowId] : []),
  ]);
  return lies.reduce((parCompte, id) => parCompte.set(id, (parCompte.get(id) ?? 0) + 1), new Map<string, number>());
}
