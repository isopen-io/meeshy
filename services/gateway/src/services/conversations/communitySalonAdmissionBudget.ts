import type { FastifyInstance } from 'fastify';
import {
  isAmong,
  spendCommunityAdditionByActor,
  spendCommunityAdditionByActorUndoable,
  spendCommunityAdditionOfTargetsUndoable,
  type CommunityAdditionVerdict,
  type UndoableCommunityAddition,
} from '../../utils/community-addition-budget';
import { entriesWrittenBefore } from '../community-member-entry';
import type { CommunityAdmission } from './communityMembershipSync';

const ALLOWED: CommunityAdditionVerdict = { allowed: true, retryAfter: 0 };
const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;
/** Un débit ne se rend qu'UNE fois : un second appel rendrait les débits d'autres gestes, sur des seaux partagés. */
const once = (give: (entered: readonly string[]) => Promise<void>): UndoableCommunityAddition['rendre'] => {
  let given: Promise<void> | null = null;
  return (entered = []) => (given ??= give(entered));
};
const missingFrom = (targets: readonly string[], entered: readonly string[]): number =>
  targets.filter((targetId) => !isAmong(entered, targetId)).length;
const settled = (verdict: CommunityAdditionVerdict): UndoableCommunityAddition => ({ verdict, rendre: NOTHING_TO_GIVE_BACK });

/**
 * Le budget des ajouts sans accord (#19812) appliqué à la création d'un salon
 * dans une communauté (#20464). Un plan refusé pour autorisation n'arrive pas
 * ici (le refus d'accès passe AVANT le budget) ; un plan refusé pour un compte
 * non ajoutable paie ses tentatives sur le seau de l'acteur ; un plan admis paie
 * ses entrants INVITÉS — jamais l'appelant qui revient, jamais un membre déjà
 * actif — puis débite le seau de chacun, sans entamer celui des cibles quand
 * l'acteur est déjà refusé. Refusé par une cible, le geste ne coûte à l'acteur
 * qu'une unité, comme tout geste refusé.
 *
 * Le débit accepté se REND quand l'écriture n'a pas lieu (#20740). Une tentative vers un compte non ajoutable
 * ne se rend jamais : c'est elle que le seau de l'acteur doit compter, sans
 * quoi la porte redeviendrait un sondage gratuit des comptes ajoutables.
 */
export async function spendCommunitySalonAdmissionUndoable(
  fastify: FastifyInstance,
  actorId: string,
  admission: CommunityAdmission
): Promise<UndoableCommunityAddition> {
  if (admission.kind === 'refused') {
    if (admission.reason !== 'not-addable' || admission.attempted === 0) return settled(ALLOWED);
    return settled(await spendCommunityAdditionByActor(fastify, actorId, admission.attempted));
  }
  const invited = [...admission.creations, ...admission.reactivations]
    .filter((entrant) => entrant.via === 'invited')
    .map((entrant) => entrant.userId);
  return spendCommunityEntrantsUndoable(fastify, actorId, invited);
}

/**
 * Le verdict d'un geste groupé qui SÉPARE ses cibles saturées au lieu de s'y
 * arrêter (#20705), et dont le débit accepté se REND si l'écriture n'a pas
 * lieu — sans quoi un 500 rejoué remplirait la paire (créateur, occupant) et
 * l'essai suivant ferait SORTIR des personnes qui devaient entrer.
 */
export type SparingCommunityAdditionVerdict = CommunityAdditionVerdict & {
  readonly saturated: readonly string[];
  rendre: UndoableCommunityAddition['rendre'];
};

/**
 * Le prix des entrants pour la BASCULE en privée (#20705) : une cible dont
 * le seau du jour est plein n'arrête plus le geste — elle n'entre pas, et le
 * créateur ne la paie pas. Sans quoi quatre comptes tiers (3 par paire)
 * saturaient le seau d'UN occupant et bloquaient 24 h la bascule de toute la
 * communauté, sans que le créateur puisse savoir qui est en cause (le dire lui
 * apprendrait que d'autres ajoutent cette personne). Le seau de l'ACTEUR, lui,
 * refuse encore tout : c'est le sien. Un geste dont toutes les cibles sont
 * saturées coûte une unité, comme tout geste qui n'ajoute personne.
 */
export async function spendCommunityEntrantsSparingSaturated(
  fastify: FastifyInstance,
  actorId: string,
  invited: readonly string[]
): Promise<SparingCommunityAdditionVerdict> {
  if (invited.length === 0) return { ...ALLOWED, saturated: [], rendre: NOTHING_TO_GIVE_BACK };
  const byActor = await spendCommunityAdditionByActorUndoable(fastify, actorId, invited.length);
  if (!byActor.verdict.allowed) return { ...byActor.verdict, saturated: [], rendre: NOTHING_TO_GIVE_BACK };
  const debits = await Promise.all(
    invited.map((targetId) => spendCommunityAdditionOfTargetsUndoable(fastify, [targetId], actorId))
  );
  const saturated = invited.filter((_, index) => !debits[index].verdict.allowed);
  const accepted = invited.length - saturated.length;
  const unpaid = accepted === 0 ? saturated.length - 1 : saturated.length;
  if (unpaid > 0) await byActor.rendre(unpaid);
  return {
    ...ALLOWED,
    saturated,
    rendre: once(async (entered) => {
      const missing = missingFrom(invited.filter((targetId) => !saturated.includes(targetId)), entered);
      if (missing === 0) return;
      await Promise.all([...debits.map((debit) => debit.rendre(entered)), byActor.rendre(missing)]);
    }),
  };
}

/**
 * Le prix de `invited` personnes qu'un même geste fait entrer sans leur accord :
 * l'acteur paie leur nombre, puis chacune débite son seau ; refusé par une
 * cible, le geste ne coûte à l'acteur qu'une unité. Partagé par la création
 * d'un salon et son rattachement (#20464) ; la bascule en privée a sa variante
 * (`spendCommunityEntrantsSparingSaturated`, #20705).
 */
async function spendCommunityEntrantsUndoable(
  fastify: FastifyInstance,
  actorId: string,
  invited: readonly string[]
): Promise<UndoableCommunityAddition> {
  if (invited.length === 0) return settled(ALLOWED);
  const byActor = await spendCommunityAdditionByActorUndoable(fastify, actorId, invited.length);
  if (!byActor.verdict.allowed) return settled(byActor.verdict);
  const ofTargets = await spendCommunityAdditionOfTargetsUndoable(fastify, invited, actorId);
  if (!ofTargets.verdict.allowed) {
    await byActor.rendre(invited.length - 1);
    return settled(ofTargets.verdict);
  }
  return {
    verdict: ofTargets.verdict,
    rendre: once(async (entered) => {
      const missing = missingFrom(invited, entered);
      if (missing > 0) await Promise.all([ofTargets.rendre(entered), byActor.rendre(missing)]);
    }),
  };
}

/**
 * Le budget d'admission d'un salon, lié à UN serveur — ce que reçoit
 * `admitConversationMember` (`CommunityAdmissionBudget`).
 */
export type BoundCommunityAdmissionBudget = (actorId: string, admission: CommunityAdmission) => Promise<UndoableCommunityAddition>;

export function communityAdmissionBudgetOf(fastify: FastifyInstance): BoundCommunityAdmissionBudget {
  return (actorId, admission) => spendCommunitySalonAdmissionUndoable(fastify, actorId, admission);
}

let budgetHost: FastifyInstance | null = null;

/**
 * Le serveur dont les seaux paient les entrées qui n'arrivent PAS par une route
 * Fastify — l'invitation dans un appel (#20740), servie par le transport
 * socket. Posé une fois au montage de Socket.IO (`MeeshySocketIOHandler`) :
 * c'est le MÊME serveur que les routes, donc les MÊMES seaux (même clé
 * mémoire, même Redis), et passer de l'appel à la route ne rouvre aucun quota.
 */
export function setCommunityAdmissionBudgetHost(fastify: FastifyInstance | null): void {
  budgetHost = fastify;
}

/** `null` tant qu'aucun serveur n'est posé — un transport monté sans Fastify (tests). */
export function hostedCommunityAdmissionBudget(): BoundCommunityAdmissionBudget | null {
  const host = budgetHost;
  return host ? communityAdmissionBudgetOf(host) : null;
}

/**
 * L'écriture qu'un débit a payée : si elle lève, le débit de qui n'est PAS
 * entré se REND avant que l'erreur remonte (#20740, #20705). Un rendu qui échoue à son tour
 * n'efface pas l'erreur d'origine.
 */
export async function givenBackOnFailure<T>(spend: UndoableCommunityAddition | null, write: PromiseLike<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    await spend?.rendre(entriesWrittenBefore(error)).catch(() => undefined);
    throw error;
  }
}
