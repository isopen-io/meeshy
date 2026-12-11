/**
 * LE RETRAIT DES PARTAGES DU RITUEL DU SANG (#14401, #14910) — site unique.
 *
 * Un partage consenti au rituel (titre écouté, position, historique, proximité)
 * se retire de deux façons : par son propriétaire, un à un
 * (`PUT /relations/:userId/settings`), ou d'office quand le lien tombe sous le
 * Sang (`POST /relations/:userId/level`) — le consentement a été donné à un Sang,
 * pas au cercle d'en dessous. Chaque partage ENCORE allumé passe à `false` ; un
 * partage déjà éteint garde sa date (audit #14535 constat 3). Aucune ligne n'est
 * créée, et les blocages de réception (Bring, talkie) ne sont pas des partages.
 *
 * La date de retrait (`*WithdrawnAt`) trace le GESTE du propriétaire. Chez l'AUTRE
 * — celui qui subit la baisse —, le partage s'éteint SANS date : son export la lui
 * servirait, et dater la baisse qu'on lui a tue (RG-07, audit #14910).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { relationLevelIfAtLeast, type RelationLevel } from '@meeshy/shared/types/relation';
import { niveauEffectif, type RelationLevelDb } from '../friendship';
import { bloodProximityRetractorOf } from '../bloodLocation/bloodProximityRetraction';
import {
  RELATION_RITUAL_SHARES,
  RELATION_RITUAL_SHARE_WITHDRAWN_AT,
  type RelationRitualShare,
} from '@meeshy/shared/types/relation-person-settings';

export type RitualSharesRow = Readonly<Record<RelationRitualShare, boolean>>;

const SHARES_SELECT = Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, true])) as Record<RelationRitualShare, true>;

/** `at` nul : le partage s'éteint sans date de retrait (ce n'est pas le geste du propriétaire). */
export const ritualShareWithdrawalOf = (
  current: Partial<RitualSharesRow> | null,
  shares: readonly RelationRitualShare[],
  at: Date | null,
): Record<string, boolean | Date> =>
  Object.fromEntries(
    shares
      .filter((share) => current?.[share] === true)
      .flatMap((share): Array<[string, boolean | Date]> =>
        at === null ? [[share, false]] : [[share, false], [RELATION_RITUAL_SHARE_WITHDRAWN_AT[share], at]]),
  );

type OwnerWithdrawal = {
  readonly ownerId: string;
  readonly otherId: string;
  readonly data: Record<string, boolean | Date>;
  /** La proximité de ce sens est encore allumée : ses alertes chez l'autre sont à effacer. */
  readonly cutsProximity: boolean;
};

async function ownerWithdrawal(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly ownerId: string; readonly otherId: string; readonly at: Date | null },
): Promise<OwnerWithdrawal> {
  const current = (await prisma.relationFeatureSetting.findUnique({
    where: { ownerId_otherId: { ownerId: params.ownerId, otherId: params.otherId } },
    select: SHARES_SELECT,
  })) as Partial<RitualSharesRow> | null;
  return {
    ownerId: params.ownerId,
    otherId: params.otherId,
    data: ritualShareWithdrawalOf(current, RELATION_RITUAL_SHARES, params.at),
    cutsProximity: current?.proximityShared === true,
  };
}

async function writeOwnerWithdrawal(prisma: Pick<PrismaClient, 'relationFeatureSetting'>, withdrawal: OwnerWithdrawal): Promise<void> {
  if (Object.keys(withdrawal.data).length === 0) return;
  await prisma.relationFeatureSetting.updateMany({ where: { ownerId: withdrawal.ownerId, otherId: withdrawal.otherId }, data: withdrawal.data });
}

export type RitualSharesWithdrawalDb = Pick<PrismaClient, 'relationFeatureSetting' | 'notification'>;

/**
 * Le lien est tombé sous le Sang par le geste de `actorId` : les partages du rituel
 * s'éteignent dans les DEUX sens — datés chez l'acteur, sans date chez l'autre.
 * `at` nul : la chute n'est le geste de personne (course du rituel), aucun côté n'est daté.
 *
 * Un sens dont la proximité est encore allumée efface d'abord, chez l'autre, les alertes
 * « un Sang s'approche » qu'il en tenait (#20542) : elles disaient où il se trouvait. L'effacement
 * passe AVANT l'écriture, pour qu'un échec laisse la proximité allumée et que le rejeu le solde.
 */
export async function withdrawRitualSharesBetween(
  prisma: RitualSharesWithdrawalDb,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date | null },
): Promise<void> {
  const withdrawals = await Promise.all([
    ownerWithdrawal(prisma, { ownerId: params.actorId, otherId: params.otherId, at: params.at }),
    ownerWithdrawal(prisma, { ownerId: params.otherId, otherId: params.actorId, at: null }),
  ]);
  const retract = bloodProximityRetractorOf(prisma);
  for (const withdrawal of withdrawals.filter((candidate) => candidate.cutsProximity)) {
    await retract({ kind: 'at', ownerId: withdrawal.ownerId, readerId: withdrawal.otherId });
  }
  await Promise.all(withdrawals.map((withdrawal) => writeOwnerWithdrawal(prisma, withdrawal)));
}

const BUNDLE_FORGOTTEN = { bloodBundleAcceptedAt: null, bloodBundleVersion: null } as const;

/**
 * La baisse sous Sang EFFACE l'accord au palier des DEUX côtés (#20362, analyse de conformité
 * #20364, C8) : remonter au Sang redemande l'accord, au rituel.
 */
export async function forgetBloodBundleBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string },
): Promise<void> {
  await prisma.relationFeatureSetting.updateMany({
    where: { OR: [{ ownerId: params.actorId, otherId: params.otherId }, { ownerId: params.otherId, otherId: params.actorId }], bloodBundleAcceptedAt: { not: null } },
    data: BUNDLE_FORGOTTEN,
  });
}

const SHARES_OFF_DATA = Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, false])) as Record<RelationRitualShare, false>;

/**
 * Un compte part (désactivation, suppression) : tout partage du rituel qu'il avait consenti
 * ou qu'on lui avait consenti s'éteint (#14924), sans date — ce n'est le geste de personne.
 * Aucune ligne n'est créée ; une réactivation ne rallume rien.
 *
 * Les alertes « un Sang s'approche » qui le nomment, chez chacun de ses Sangs, et celles de sa
 * cloche s'effacent d'abord (#20688), dans le même ordre que `withdrawRitualSharesBetween` : un
 * effacement en panne lève et laisse les partages allumés, que le retour du compte rejoue.
 */
export async function withdrawRitualSharesOfUser(
  prisma: RitualSharesWithdrawalDb,
  params: { readonly userId: string },
): Promise<void> {
  await bloodProximityRetractorOf(prisma)({ kind: 'everywhere', ownerId: params.userId });
  const pairs = { OR: [{ ownerId: params.userId }, { otherId: params.userId }] };
  await prisma.relationFeatureSetting.updateMany({ where: pairs, data: { ...SHARES_OFF_DATA, ...BUNDLE_FORGOTTEN } });
  await prisma.relationFeatureSetting.updateMany({ where: { ...pairs, batteryShared: true }, data: { batteryShared: null } });
  await prisma.relationFeatureSetting.updateMany({ where: { ...pairs, sleepShared: true }, data: { sleepShared: null } });
  await prisma.relationFeatureSetting.updateMany({ where: { ...pairs, motionShared: true }, data: { motionShared: null } });
  await prisma.relationFeatureSetting.updateMany({ where: { ...pairs, unwellShared: true }, data: { unwellShared: null } });
  await prisma.relationFeatureSetting.updateMany({ where: { ...pairs, activityShared: true }, data: { activityShared: null } });
}

/**
 * L'accord de BATTERIE donné à un Proche (#14147) s'éteint quand le lien tombe sous Proche :
 * la colonne tri-état revient au DÉFAUT du niveau (`null`), si bien qu'une remontée au Proche
 * ne la rouvre pas sans un nouvel accord — et qu'un Sang retrouve le défaut que le porteur a
 * voulu. Un refus (`false`) n'est pas touché. Daté chez l'acteur, sans date chez l'autre (RG-07).
 */
export async function withdrawBatteryConsentBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date },
): Promise<void> {
  await Promise.all([
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, batteryShared: true },
      data: { batteryShared: null, batteryWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, batteryShared: true },
      data: { batteryShared: null },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, sleepShared: true },
      data: { sleepShared: null, sleepWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, sleepShared: true },
      data: { sleepShared: null },
    }),
  ]);
}

/**
 * L'accord STOCKÉ du mode de déplacement (#18742) a été donné à un Sang (ou à un collègue de l'équipe) :
 * il s'éteint quand le lien tombe sous le Sang — la colonne revient au défaut (`null`), si bien qu'une
 * remontée ne le rouvre pas sans un nouveau geste (le pacte du Sang ne l'ouvre pas). Un refus (`false`)
 * n'est pas touché. Daté chez l'acteur, sans date chez l'autre (RG-07).
 */
export async function withdrawMotionConsentBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date },
): Promise<void> {
  await Promise.all([
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, motionShared: true },
      data: { motionShared: null, motionWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, motionShared: true },
      data: { motionShared: null },
    }),
  ]);
}

/**
 * L'accord STOCKÉ « je ne me sens pas bien » (#18749) s'éteint quand le lien tombe sous le Sang ou qu'un
 * blocage le coupe : la colonne revient au défaut (`null`) — au Sang, le malaise est servi par défaut ; ailleurs,
 * rien ne le rouvre sans un nouveau geste (un collègue de l'équipe compris, G2). Une exclusion (`false`) n'est
 * pas touchée. Daté chez l'acteur, sans date chez l'autre (RG-07).
 */
export async function withdrawUnwellConsentBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date },
): Promise<void> {
  await Promise.all([
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, unwellShared: true },
      data: { unwellShared: null, unwellWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, unwellShared: true },
      data: { unwellShared: null },
    }),
  ]);
}

/**
 * L'accord STOCKÉ des pas du jour (#18750) s'éteint quand le lien tombe sous le Sang ou qu'un blocage le
 * coupe, comme celui du malaise : la colonne revient au défaut (`null`) — au Sang, les pas sont servis par
 * défaut ; ailleurs, rien ne les rouvre sans un nouveau geste (G2). Une exclusion (`false`) n'est pas touchée.
 * Daté chez l'acteur, sans date chez l'autre (RG-07).
 */
export async function withdrawActivityConsentBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date },
): Promise<void> {
  await Promise.all([
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, activityShared: true },
      data: { activityShared: null, activityWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, activityShared: true },
      data: { activityShared: null },
    }),
  ]);
}

/**
 * Le lien est tombé sous Proche (#13934, #16686) : l'accord de la CATÉGORIE d'écoute
 * s'éteint dans les deux sens — il a été donné à un Proche, pas au cercle d'en dessous,
 * et une remontée ultérieure ne le rallume pas sans un nouvel accord. Daté chez
 * l'acteur, sans date chez l'autre (RG-07) ; aucune ligne créée.
 */
export async function withdrawListeningCategoryBetween(
  prisma: Pick<PrismaClient, 'relationFeatureSetting'>,
  params: { readonly actorId: string; readonly otherId: string; readonly at: Date },
): Promise<void> {
  await Promise.all([
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.actorId, otherId: params.otherId, listeningCategoryShared: true },
      data: { listeningCategoryShared: null, listeningCategoryWithdrawnAt: params.at },
    }),
    prisma.relationFeatureSetting.updateMany({
      where: { ownerId: params.otherId, otherId: params.actorId, listeningCategoryShared: true },
      data: { listeningCategoryShared: null },
    }),
  ]);
}

/**
 * Le lien vient de tomber, par le geste de `actorId`, au niveau effectif `level` — baisse
 * (`POST /relations/:userId/level`) ou rupture d'une demande acceptée : site UNIQUE de ce qui
 * ne tient plus. Sous le Sang, les partages du rituel s'éteignent ; sous Proche, la catégorie
 * d'écoute et l'accord de batterie aussi. Rejouable sans condition : un retrait échoué se solde au rejeu.
 */
export async function withdrawSharesAfterDrop(
  prisma: RitualSharesWithdrawalDb,
  params: { readonly actorId: string; readonly otherId: string; readonly level: RelationLevel; readonly at: Date },
): Promise<void> {
  if (params.level === 'BLOOD') return;
  const pair = { actorId: params.actorId, otherId: params.otherId, at: params.at };
  await withdrawRitualSharesBetween(prisma, pair);
  await withdrawMotionConsentBetween(prisma, pair);
  await withdrawUnwellConsentBetween(prisma, pair);
  await withdrawActivityConsentBetween(prisma, pair);
  await forgetBloodBundleBetween(prisma, pair);
  if (params.level === 'CLOSE') return;
  await withdrawListeningCategoryBetween(prisma, pair);
  await withdrawBatteryConsentBetween(prisma, pair);
}

/** Un sens dont l'accord d'écoute vient de s'éteindre : ce que le lecteur voyait avant, pour l'effacer chez lui. */
export type ListeningCut = { readonly emitterId: string; readonly readerId: string; readonly listening: 'title' | 'category' };

export type SharesBeyondLinkDb = RelationLevelDb & Pick<PrismaClient, 'relationFeatureSetting' | 'notification'>;

const SHARE_ROW_SELECT = {
  ownerId: true,
  otherId: true,
  listeningCategoryShared: true,
  batteryShared: true,
  sleepShared: true,
  motionShared: true,
  unwellShared: true,
  activityShared: true,
  ...Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, true])),
} as const;

type ShareRow = {
  readonly ownerId: string;
  readonly otherId: string;
  readonly listeningCategoryShared: boolean | null;
  readonly batteryShared?: boolean | null;
  readonly sleepShared?: boolean | null;
  readonly motionShared?: boolean | null;
  readonly unwellShared?: boolean | null;
  readonly activityShared?: boolean | null;
} & Partial<RitualSharesRow>;

const revocationOf = (row: ShareRow, level: RelationLevel, now: Date): Record<string, boolean | Date | null> => ({
  ...(level === 'BLOOD' ? {} : ritualShareWithdrawalOf(row, RELATION_RITUAL_SHARES, now)),
  ...(relationLevelIfAtLeast(level, 'CLOSE') === null && row.listeningCategoryShared === true
    ? { listeningCategoryShared: false, listeningCategoryWithdrawnAt: now }
    : {}),
  ...(relationLevelIfAtLeast(level, 'CLOSE') === null && row.batteryShared === true
    ? { batteryShared: null, batteryWithdrawnAt: now }
    : {}),
  ...(relationLevelIfAtLeast(level, 'CLOSE') === null && row.sleepShared === true
    ? { sleepShared: null, sleepWithdrawnAt: now }
    : {}),
  ...(level !== 'BLOOD' && row.motionShared === true
    ? { motionShared: null, motionWithdrawnAt: now }
    : {}),
  ...(level !== 'BLOOD' && row.unwellShared === true
    ? { unwellShared: null, unwellWithdrawnAt: now }
    : {}),
  ...(level !== 'BLOOD' && row.activityShared === true
    ? { activityShared: null, activityWithdrawnAt: now }
    : {}),
});

/**
 * Les partages de `userId`, dans les DEUX sens, que le LIEN réel n'ouvre pas (#16814) :
 * ceux du rituel hors Sang, la catégorie d'écoute et l'accord de batterie sous Proche. Ils s'éteignent datés chez
 * chaque émetteur — c'est la fin d'un accord donné hors rituel entre collègues de l'équipe,
 * que seul l'appelant (`revokeTeamSharesOf`) sait reconnaître. Aucune ligne n'est créée. Rend
 * les sens dont l'écoute s'est éteinte, pour que l'appelant l'efface chez le lecteur.
 */
export async function withdrawSharesTheLinkDoesNotOpen(
  prisma: SharesBeyondLinkDb,
  params: { readonly userId: string; readonly at: Date },
): Promise<readonly ListeningCut[]> {
  const rows = (await prisma.relationFeatureSetting.findMany({
    where: { OR: [{ ownerId: params.userId }, { otherId: params.userId }] },
    select: SHARE_ROW_SELECT,
  })) as unknown as readonly ShareRow[];
  const cuts = await Promise.all(
    rows.map(async (row): Promise<ListeningCut | null> => {
      const data = revocationOf(row, await niveauEffectif(prisma, row.ownerId, row.otherId), params.at);
      if (Object.keys(data).length === 0) return null;
      // #20697 — la proximité qui s'éteint retire, chez l'autre, les alertes qui nommaient l'émetteur : avant
      // l'écriture (le rejeu solde une panne) et après (une alerte insérée entre les deux est rattrapée).
      const retract = () => bloodProximityRetractorOf(prisma)({ kind: 'at', ownerId: row.ownerId, readerId: row.otherId });
      if (data.proximityShared === false) await retract();
      await prisma.relationFeatureSetting.updateMany({ where: { ownerId: row.ownerId, otherId: row.otherId }, data });
      if (data.proximityShared === false) await retract();
      const listening = 'listeningTitleShared' in data ? 'title' : 'listeningCategoryShared' in data ? 'category' : null;
      return listening === null ? null : { emitterId: row.ownerId, readerId: row.otherId, listening };
    }),
  );
  return cuts.filter((cut): cut is ListeningCut => cut !== null);
}
