/**
 * LE DÉFI DE GROUPE (#21013, tranche 1 de #17380) — le Jeu se donne un but collectif.
 * `docs/product/jeu-attraction-fidelite-2026-11.md` § 6 (« Défi de groupe ») et § 12 (« But collectif »).
 *
 * Chaque semaine, un groupe se voit proposer trois défis, tirés de façon déterministe — graine = la conversation et
 * la semaine —, donc identiques pour tous ses membres. Un membre en choisit un ; il tient toute la semaine. Chacun y
 * contribue sous un plafond : l'excédent de l'un ne finit pas la part des autres, il faut que plusieurs jouent.
 *
 * Ce qui se sert ne nomme personne : le total, ma part et la cible — ni part d'autrui, ni classement, ni heure. Le défi
 * fini, chaque membre qui y a contribué reçoit le même signe ; manqué, il ne retire rien.
 *
 * Un défi qui exige de lire la langue d'un message ne se propose jamais à une conversation chiffrée de bout en bout :
 * le serveur n'y voit pas le clair. La loi est pure, sans horloge : la semaine est une clé `AAAA-MM-JJ`.
 */

import { seededRng, pickIndex } from './day-prng.js';
import { MISSION_SIGNALS, axisSignal, type MissionSignal } from './missions.js';

/** Un groupe a au moins trois membres actifs : la forme `group` des gardes contre l'entre-soi. */
export const GROUP_CHALLENGE_MIN_MEMBERS = 3;
export const GROUP_CHALLENGE_PROPOSALS = 3;
/** Il faut au moins deux membres pour finir un défi… */
export const GROUP_CHALLENGE_MIN_CONTRIBUTORS = 2;
/** … et jamais plus de cinq, pour qu'une grande communauté puisse le finir. */
export const GROUP_CHALLENGE_MAX_CONTRIBUTORS = 5;

export type GroupChallengeTemplate = {
  readonly key: string;
  readonly signal: MissionSignal;
  /** La part de CHACUN pour la semaine. */
  readonly partTarget: number;
  /** Le geste ne se compte qu'en lisant le clair du message. */
  readonly needsPlaintext: boolean;
};

export const GROUP_CHALLENGE_TEMPLATES: readonly GroupChallengeTemplate[] = [
  { key: 'group-messages', signal: axisSignal('content.text_message'), partTarget: 20, needsPlaintext: false },
  { key: 'group-voice', signal: axisSignal('content.audio_message'), partTarget: 3, needsPlaintext: false },
  { key: 'group-reactions', signal: axisSignal('tool.reaction'), partTarget: 10, needsPlaintext: false },
  { key: 'group-prism', signal: 'foreign-language-message', partTarget: 5, needsPlaintext: true },
];

const KNOWN_SIGNALS: ReadonlySet<MissionSignal> = new Set(MISSION_SIGNALS);
const catalog: readonly GroupChallengeTemplate[] = GROUP_CHALLENGE_TEMPLATES.filter((t) => KNOWN_SIGNALS.has(t.signal));

/** Les défis proposés au groupe cette semaine, dans l'ordre du tirage. */
export function groupChallengeProposals(params: {
  readonly conversationId: string;
  readonly weekKey: string;
  readonly encrypted: boolean;
}): readonly GroupChallengeTemplate[] {
  const pool = catalog.filter((t) => !(params.encrypted && t.needsPlaintext));
  const rng = seededRng({ userId: params.conversationId, dayKey: params.weekKey, salt: 'group-challenge' });
  const draw = (left: readonly GroupChallengeTemplate[], picked: readonly GroupChallengeTemplate[]): readonly GroupChallengeTemplate[] => {
    if (picked.length >= GROUP_CHALLENGE_PROPOSALS || left.length === 0) return picked;
    const index = pickIndex(rng, left.length);
    return draw([...left.slice(0, index), ...left.slice(index + 1)], [...picked, left[index] as GroupChallengeTemplate]);
  };
  return draw(pool, []);
}

const count = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);

/** Les membres qu'il faut pour finir : la moitié du groupe, entre deux et cinq. */
export const groupChallengeContributorsNeeded = (activeMembers: number): number =>
  Math.min(
    GROUP_CHALLENGE_MAX_CONTRIBUTORS,
    Math.max(GROUP_CHALLENGE_MIN_CONTRIBUTORS, Math.ceil(count(activeMembers) / 2)),
  );

/** La part de chacun et la cible commune ; `null` pour un défi inconnu. */
export function groupChallengeTargets(params: {
  readonly templateKey: string;
  readonly activeMembers: number;
}): { readonly partTarget: number; readonly commonTarget: number } | null {
  const template = catalog.find((t) => t.key === params.templateKey);
  if (template === undefined) return null;
  return {
    partTarget: template.partTarget,
    commonTarget: template.partTarget * groupChallengeContributorsNeeded(params.activeMembers),
  };
}

export type GroupChallengeRefusal = 'not-member' | 'not-a-group' | 'already-chosen' | 'not-offered';

export function canChooseGroupChallenge(params: {
  readonly isMember: boolean;
  readonly activeMembers: number;
  readonly alreadyChosen: boolean;
  readonly templateKey: string;
  /** Les clés proposées au groupe cette semaine (`groupChallengeProposals`). */
  readonly offered: readonly string[];
}): { readonly allowed: true } | { readonly allowed: false; readonly reason: GroupChallengeRefusal } {
  if (!params.isMember) return { allowed: false, reason: 'not-member' };
  if (count(params.activeMembers) < GROUP_CHALLENGE_MIN_MEMBERS) return { allowed: false, reason: 'not-a-group' };
  if (params.alreadyChosen) return { allowed: false, reason: 'already-chosen' };
  if (!params.offered.includes(params.templateKey)) return { allowed: false, reason: 'not-offered' };
  return { allowed: true };
}

/** Ce que l'avancée sert : rien qui nomme ou date un membre. */
export type GroupChallengeProgress = {
  readonly total: number;
  /** Ma part, plafonnée à ce qu'on demande à chacun. */
  readonly mine: number;
  readonly commonTarget: number;
  readonly done: boolean;
};

/**
 * `contributions` : la part brute de chaque membre, SANS identité — l'appelant ne transmet que des nombres.
 * Chacune est plafonnée à `partTarget` avant la somme.
 */
export function groupChallengeProgress(params: {
  readonly partTarget: number;
  readonly commonTarget: number;
  readonly contributions: readonly number[];
  readonly mine: number;
}): GroupChallengeProgress {
  const part = count(params.partTarget);
  const capped = (value: number): number => Math.min(count(value), part);
  const total = Math.min(
    params.contributions.reduce((sum, value) => sum + capped(value), 0),
    count(params.commonTarget),
  );
  return {
    total,
    mine: capped(params.mine),
    commonTarget: count(params.commonTarget),
    done: count(params.commonTarget) > 0 && total >= count(params.commonTarget),
  };
}

/** Le défi fini, le même signe pour chaque membre qui y a contribué ; rien sinon, et rien ne se retire. */
export const groupChallengeOutcome = (params: { readonly done: boolean; readonly mine: number }): { readonly sign: boolean } => ({
  sign: params.done && count(params.mine) > 0,
});
