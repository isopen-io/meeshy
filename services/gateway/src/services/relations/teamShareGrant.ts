/**
 * L'ACCORD HORS RITUEL entre deux comptes de l'équipe (#16642, décision porteur 2026-11-08).
 *
 * Le titre écouté et la position exigent un consentement de l'émetteur, que le rituel du
 * Sang (`bloodRitual.ts`) recueille — et qui exige un vrai lien. Entre deux comptes de
 * l'équipe (ANALYST et au-dessus, décision porteur du 2026-11-10), la loi ouvre ces outils sans lien (#16623) mais
 * « ouvert, si consenti » n'avait aucun chemin pour consentir. Ce module dit si
 * `PUT /relations/:userId/settings` peut ENREGISTRER l'accord de `ownerId` à `otherId`.
 *
 * Deux conditions, toutes deux requises, aucune lue ailleurs :
 * - les DEUX comptes sont des comptes UTILISABLES de l'équipe (`isUsableTeamAccount`) :
 *   sans cela, un utilisateur ordinaire, même au Sang, accorderait
 *   hors rituel ce que le rituel seul recueille ;
 * - la loi (`pairAccessAmong`, `consentOf` accordé) ouvre CHAQUE feature demandée au lecteur
 *   `otherId` face à `ownerId` : blocage, bouclier des mineurs et fermeture de l'équipe sont
 *   jugés par elle, jamais par une comparaison écrite ici.
 *
 * Aucun lien n'est créé. Une lecture qui échoue LÈVE : l'appelant ferme.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { RelationRitualShare } from '@meeshy/shared/types/relation-person-settings';
import { pairAccessAmong, type PairAccessDb } from './pairAccess';
import { withdrawSharesTheLinkDoesNotOpen, type SharesBeyondLinkDb } from './ritualShareWithdrawal';
import {
  nowPlayingDirectionKey,
  refreshNowPlayingBetween,
  type NowPlayingReaderAccess,
  type NowPlayingRelayDeps,
} from '../nowPlaying/nowPlayingRelay';
import { reconcileBatteryOfAccount, type BatteryRelayDeps } from '../battery/batteryRelay';
import { sharedFormerEmitters, type FormerEmitters } from '../battery/batteryAccess';
import { reconcilePhoneReachabilityOfAccount, type PhoneReachabilityRelayDeps } from '../phoneReachability/phoneReachabilityRelay';
import { reconcileInactivityOfAccount, type InactivityRelayDeps } from '../inactivityCheck/inactivityRelay';
import { reconcilePhoneCallOfAccount, type PhoneCallRelayDeps } from '../phoneCall/phoneCallRelay';
import { reconcileLocalTimeOfAccount, type LocalTimeRelayDeps } from '../localTime/localTimeRelay';
import { reconcileSleepOfAccount, type SleepRelayDeps } from '../sleep/sleepRelay';
import { reconcileMotionOfAccount, type MotionRelayDeps } from '../motion/motionRelay';
import { reconcileBloodDistancesOfAccount, type BloodDistanceDeps } from '../bloodDistance/bloodDistanceRelay';
import { reconcileUnwellOfAccount, type UnwellRelayDeps } from '../unwell/unwellRelay';
import { reconcileCallAvailabilityOfAccount, type CallAvailabilityRelayDeps } from '../callAvailability/callAvailabilityRelay';
import { reconcileActivityOfAccount, type ActivityRelayDeps } from '../activity/activityRelay';
import { reconcileFallOfAccount, type FallRelayDeps } from '../fallDetection/fallRelay';
import { RITUAL_SHARE_FEATURE } from './relationConsent';
import { ACCOUNT_STATE_SELECT, isUsableTeamAccount } from './usableAccount';

export type TeamShareGrantDb = PairAccessDb & Pick<PrismaClient, 'user'>;

const bothUsableTeamAccounts = async (prisma: Pick<PrismaClient, 'user'>, ids: readonly [string, string]): Promise<boolean> => {
  const accounts = await Promise.all(
    ids.map((id) => prisma.user.findUnique({ where: { id }, select: { role: true, ...ACCOUNT_STATE_SELECT } })),
  );
  return accounts.every(isUsableTeamAccount);
};

export async function teamMayGrantShares(
  prisma: TeamShareGrantDb,
  params: { readonly ownerId: string; readonly otherId: string; readonly shares: readonly RelationRitualShare[]; readonly now?: Date },
): Promise<boolean> {
  if (params.shares.length === 0) return true;
  if (!(await bothUsableTeamAccounts(prisma, [params.ownerId, params.otherId]))) return false;
  const features = [...new Set(params.shares.map((share) => RITUAL_SHARE_FEATURE[share]))];
  const verdicts = await Promise.all(
    features.map((feature) =>
      pairAccessAmong(prisma, {
        feature,
        subjectId: params.ownerId,
        otherIds: [params.otherId],
        subjectIs: 'target',
        now: params.now,
        consentOf: () => 'granted',
      }),
    ),
  );
  return verdicts.every((among) => among.get(params.otherId)?.allowed === true);
}

/**
 * La FIN de l'accord hors rituel (#16814) : `userId` a cessé d'être un compte utilisable de
 * l'équipe (rôle retiré, compte désactivé ou supprimé). Ce que lui et ses ex-collègues s'étaient
 * accordé hors rituel s'éteint dans les DEUX sens, daté chez chaque émetteur comme un retrait :
 * sans cela, la loi refusait bien aujourd'hui, mais un lien Sang créé plus tard rendait lisible
 * ce que le rituel n'avait jamais recueilli. Ce que le LIEN réel ouvre survit : les partages du
 * rituel au Sang, la catégorie d'écoute dès Proche. Un compte qui reste de l'équipe ne perd rien.
 * Avec `nowPlaying`, l'écoute qu'un lecteur voyait par cet accord s'efface chez lui tout de suite
 * (`now-playing:cleared`), au lieu d'y rester jusqu'à son expiration (15 min) — revue du 2026-11-13.
 * Avec `battery`, la batterie qu'un ex-collègue voyait — ou que ce compte voyait d'un ex-collègue
 * — s'efface de même (`battery:cleared`), et ses notifications de batterie se retirent (#14147).
 * Avec `phoneReachability`, l'injoignabilité du téléphone suit le même chemin (`phone:reachable`, #18737) ;
 * les deux réconciliations sont isolées : l'échec de l'une ne prive pas l'autre, et l'appel lève ensuite.
 * Une lecture qui échoue LÈVE : l'appelant journalise, et la loi continue de refuser.
 * Après une sortie de compte, ces cinq réconciliations repassent DÉLIBÉRÉMENT (#21019, audit) : la sortie a pu
 * se replier sous un verrou d'émetteur resté pris sans lever, ou croiser une reprise qui a lu l'audience avant
 * son verrou ; la seconde passe, plus tard et verrou libéré, efface ce qui s'est rangé entre-temps.
 */
export type TeamShareRevocationDb = SharesBeyondLinkDb & Pick<PrismaClient, 'user'>;

export async function revokeTeamSharesOf(
  prisma: TeamShareRevocationDb,
  params: { readonly userId: string; readonly now: Date; readonly nowPlaying?: NowPlayingRelayDeps; readonly battery?: BatteryRelayDeps; readonly phoneReachability?: PhoneReachabilityRelayDeps; readonly inactivity?: InactivityRelayDeps; readonly phoneCall?: PhoneCallRelayDeps; readonly fall?: FallRelayDeps; readonly localTime?: LocalTimeRelayDeps; readonly sleep?: SleepRelayDeps; readonly motion?: MotionRelayDeps; readonly bloodDistance?: BloodDistanceDeps; readonly unwell?: UnwellRelayDeps; readonly activity?: ActivityRelayDeps; readonly callAvailability?: CallAvailabilityRelayDeps; readonly formerEmitters?: FormerEmitters },
): Promise<void> {
  const account = await prisma.user.findUnique({ where: { id: params.userId }, select: { role: true, ...ACCOUNT_STATE_SELECT } });
  if (isUsableTeamAccount(account)) return;
  const cuts = await withdrawSharesTheLinkDoesNotOpen(prisma, { userId: params.userId, at: params.now });
  // #20973 — une seule énumération des émetteurs possibles, partagée par les cinq réconciliations.
  const shared = { formerEmitters: params.formerEmitters ?? sharedFormerEmitters(prisma, params.userId) };
  const reconciled = await Promise.allSettled([
    params.battery ? reconcileBatteryOfAccount(params.battery, params.userId, shared) : Promise.resolve(),
    params.phoneReachability ? reconcilePhoneReachabilityOfAccount(params.phoneReachability, params.userId, shared) : Promise.resolve(),
    params.inactivity ? reconcileInactivityOfAccount(params.inactivity, params.userId, shared) : Promise.resolve(),
    params.phoneCall ? reconcilePhoneCallOfAccount(params.phoneCall, params.userId, shared) : Promise.resolve(),
    params.fall ? reconcileFallOfAccount(params.fall, params.userId, shared) : Promise.resolve(),
    params.localTime ? reconcileLocalTimeOfAccount(params.localTime, params.userId) : Promise.resolve(),
    params.sleep ? reconcileSleepOfAccount(params.sleep, params.userId) : Promise.resolve(),
    params.motion ? reconcileMotionOfAccount(params.motion, params.userId) : Promise.resolve(),
    params.bloodDistance ? reconcileBloodDistancesOfAccount(params.bloodDistance, params.userId) : Promise.resolve(),
    params.unwell ? reconcileUnwellOfAccount(params.unwell, params.userId, shared) : Promise.resolve(),
    params.activity ? reconcileActivityOfAccount(params.activity, params.userId, shared) : Promise.resolve(),
    params.callAvailability ? reconcileCallAvailabilityOfAccount(params.callAvailability, params.userId) : Promise.resolve(),
  ]);
  const failure = reconciled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  const nowPlaying = params.nowPlaying;
  if (nowPlaying) {
    const before = new Map<string, NowPlayingReaderAccess>(cuts.map((cut) => [nowPlayingDirectionKey(cut.emitterId, cut.readerId), cut.listening]));
    const pairs = [...new Map(cuts.map((cut) => [[cut.emitterId, cut.readerId].sort().join(':'), cut])).values()];
    for (const cut of pairs) {
      await refreshNowPlayingBetween(nowPlaying, { userA: cut.emitterId, userB: cut.readerId, before });
    }
  }
  if (failure) throw failure.reason;
}
