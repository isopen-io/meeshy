/**
 * LE DÉFI DE GROUPE (#21062, tranche 2 de #17380) — producteur UNIQUE de `GameGroupChallenge`.
 * La LOI (tirage commun au groupe, cible, choix permis ou refusé) vient de
 * `@meeshy/shared/utils/game/group-challenge` ; ce service l'applique contre la base.
 *
 *  - **la semaine du GROUPE** : le lundi UTC, la même pour tous ses membres, quel que soit leur fuseau — sans quoi
 *    deux membres ne verraient pas les mêmes défis le dimanche soir ;
 *  - **un groupe** : une conversation `group` ou `public`, d'au moins trois membres VIVANTS inscrits
 *    (`PARTICIPATION_VIVANTE` : un banni ne compte ni n'agit) ;
 *  - **un défi par conversation et par semaine** : la contrainte unique `(conversationId, weekKey)` tranche, jamais
 *    une relecture. Rejouer le même choix rend le même état ; un autre est refusé `already-chosen` ;
 *  - **la cible se fige au choix** : un membre qui entre ensuite ne la déplace pas ;
 *  - **rien ne nomme ni ne date personne** : la ligne ne garde pas qui a choisi, la réponse non plus ;
 *  - **le refus ne dit pas qu'une conversation existe** : inconnue, inactive, ou dont on n'est pas membre vivant,
 *    elle répond `not-member`.
 *
 * **Le compte des gestes** (#21145, tranche 3) : `recordGesture` ne reçoit que des gestes DÉJÀ admis par les gardes
 * contre l'entre-soi (un crédit d'engagement accepté, ou le signal de langue de `MessageGameSignals`, qui ne lit
 * jamais le clair d'une conversation chiffrée). Seul le signal du défi RETENU cette semaine compte, dans SA
 * conversation ; la part de chacun s'arrête à la part demandée — l'excédent n'est même pas écrit. L'avancée servie
 * est la somme plafonnée, ma part, la cible, fini ou non, et le signe de la loi (`groupChallengeOutcome`) : le même
 * pour chaque contributeur d'un défi fini, aucun pour qui n'a rien fait. Aucune notification ne part d'ici : le
 * plafond des notifications de jeu (#17368) n'est pas entamé.
 *
 * **L'avancée en direct** (#21222) : une part qui AVANCE prévient la room de sa conversation
 * (`group-challenge:progressed`, `{ conversationId, weekKey }`), pour que les membres qui ont les détails ouverts
 * relisent la semaine. Une invalidation pure : ni nom, ni part, ni heure — rien que le bloc servi ne dise déjà à un
 * membre. Un geste plafonné ne dit rien, et une panne du temps réel ne retient jamais le geste compté.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  GAME_GROUP_CHALLENGE_ERROR_CODES,
  type GroupChallengeOffer,
  type GroupChallengeProgressPayload,
  type GroupChallengeWeekResponse,
} from '@meeshy/shared/types/game-group-challenge';
import {
  GROUP_CHALLENGE_MAX_CONTRIBUTORS,
  GROUP_CHALLENGE_MIN_MEMBERS,
  GROUP_CHALLENGE_TEMPLATES,
  canChooseGroupChallenge,
  groupChallengeOutcome,
  groupChallengeProgress,
  groupChallengeProposals,
  groupChallengeTargets,
  type GroupChallengeRefusal,
} from '@meeshy/shared/utils/game/group-challenge';
import { leagueWeekKey } from '@meeshy/shared/utils/game/league';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { GameRefusal } from './GameRefusal';
import { dayKeyOf } from './gameClock';

/** Les types de conversation où plusieurs personnes se retrouvent ; un tête-à-tête, le salon global ou un pont externe n'en sont pas. */
const GROUP_CONVERSATION_TYPES: ReadonlySet<string> = new Set(['group', 'public']);

/** Au-delà, la cible ne bouge plus (`groupChallengeContributorsNeeded` plafonne à cinq) : compter plus est inutile. */
const MEMBERS_COUNTED = GROUP_CHALLENGE_MAX_CONTRIBUTORS * 2;

/** Les parts lues pour l'avancée : au-delà, la cible commune (cinq parts au plus) est atteinte depuis longtemps. */
const PARTS_READ = 500;

/** Les signaux qu'un défi de groupe peut attendre : les autres gestes n'ouvrent aucune lecture. */
export const GROUP_CHALLENGE_SIGNALS: ReadonlySet<string> = new Set(GROUP_CHALLENGE_TEMPLATES.map((template) => template.signal));

type ChallengeRow = {
  readonly id: string;
  readonly templateKey: string;
  readonly signal: string;
  readonly partTarget: number;
  readonly commonTarget: number;
};

type GroupFacts = {
  readonly weekKey: string;
  /** Les membres vivants inscrits, comptés jusqu'à `MEMBERS_COUNTED` ; zéro hors d'une conversation de groupe. */
  readonly activeMembers: number;
  readonly offers: readonly GroupChallengeOffer[];
  readonly chosen: ChallengeRow | null;
  readonly progress: GroupChallengeProgressPayload | null;
};

const refusal = (reason: GroupChallengeRefusal): GameRefusal => new GameRefusal(GAME_GROUP_CHALLENGE_ERROR_CODES.notAllowed, { reason });

const isP2002 = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

const log = enhancedLogger.child({ module: 'GroupChallengeService' });

const offerOf = (row: ChallengeRow): GroupChallengeOffer => ({ key: row.templateKey, partTarget: row.partTarget, commonTarget: row.commonTarget });

export class GroupChallengeService {
  constructor(
    private readonly prisma: PrismaClient,
    /** Le serveur temps réel, lu au moment d'émettre : l'avancée se propage aux membres (#21222). */
    private readonly deps: { readonly emitIO?: () => ServerEmitIO | null | undefined } = {},
  ) {}

  /** Le lundi UTC de la semaine : la même clé pour tous les membres du groupe. */
  weekOf(now: Date): string {
    return leagueWeekKey(dayKeyOf(now, 'UTC'));
  }

  async week(params: { readonly userId: string; readonly conversationId: string; readonly now?: Date }): Promise<GroupChallengeWeekResponse> {
    return this.served(await this.facts(params.userId, params.conversationId, params.now ?? new Date()));
  }

  async choose(params: {
    readonly userId: string;
    readonly conversationId: string;
    readonly templateKey: string;
    readonly now?: Date;
  }): Promise<GroupChallengeWeekResponse> {
    const facts = await this.facts(params.userId, params.conversationId, params.now ?? new Date());
    if (facts.chosen?.templateKey === params.templateKey) return this.served(facts);

    const verdict = canChooseGroupChallenge({
      isMember: true,
      activeMembers: facts.activeMembers,
      alreadyChosen: facts.chosen !== null,
      templateKey: params.templateKey,
      offered: facts.offers.map((offer) => offer.key),
    });
    if (verdict.allowed === false) throw refusal(verdict.reason);

    const targets = groupChallengeTargets({ templateKey: params.templateKey, activeMembers: facts.activeMembers });
    const template = GROUP_CHALLENGE_TEMPLATES.find((t) => t.key === params.templateKey);
    if (targets === null || template === undefined) throw refusal('not-offered');

    const fields = { templateKey: params.templateKey, ...targets };
    try {
      const created = await this.prisma.gameGroupChallenge.create({
        data: { conversationId: params.conversationId, weekKey: facts.weekKey, signal: template.signal, ...fields },
        select: { id: true },
      });
      const row: ChallengeRow = { id: created.id, signal: template.signal, ...fields };
      return this.served({ ...facts, chosen: row, progress: await this.progressOf(row, params.userId) });
    } catch (error) {
      if (!isP2002(error)) throw error;
      const winner = await this.chosenOf(params.conversationId, facts.weekKey);
      if (winner?.templateKey !== params.templateKey) throw refusal('already-chosen');
      return this.served({ ...facts, chosen: winner, progress: await this.progressOf(winner, params.userId) });
    }
  }

  /** Le signal qu'attend le défi retenu par ce groupe cette semaine ; `null` sans défi. */
  async awaitedSignal(conversationId: string, now: Date = new Date()): Promise<string | null> {
    return (await this.chosenOf(conversationId, this.weekOf(now)))?.signal ?? null;
  }

  /**
   * Un geste DÉJÀ ADMIS (crédit d'engagement accepté, ou signal de langue établi par le serveur) : il avance la part
   * de son auteur si c'est le signal du défi retenu dans cette conversation cette semaine, jusqu'à la part demandée.
   */
  async recordGesture(params: {
    readonly userId: string;
    readonly conversationId: string;
    readonly signal: string;
    readonly now?: Date;
  }): Promise<void> {
    if (!GROUP_CHALLENGE_SIGNALS.has(params.signal)) return;
    const challenge = await this.chosenOf(params.conversationId, this.weekOf(params.now ?? new Date()));
    if (challenge === null || challenge.signal !== params.signal) return;

    const where = { challengeId_userId: { challengeId: challenge.id, userId: params.userId } };
    const part = await this.prisma.gameGroupChallengePart.findUnique({ where, select: { count: true } });
    if ((part?.count ?? 0) >= challenge.partTarget) return;
    try {
      await this.prisma.gameGroupChallengePart.upsert({
        where,
        create: { challengeId: challenge.id, userId: params.userId, count: 1 },
        update: { count: { increment: 1 } },
        select: { id: true },
      });
    } catch (error) {
      // Deux premiers gestes concurrents : la contrainte unique tranche, le perdant incrémente la ligne du gagnant.
      if (!isP2002(error)) throw error;
      await this.prisma.gameGroupChallengePart.update({ where, data: { count: { increment: 1 } }, select: { id: true } });
    }
    this.announceProgress(params.conversationId, this.weekOf(params.now ?? new Date()));
  }

  /** La room de la conversation relit la semaine ; le geste est déjà compté, une panne ici ne le retient pas. */
  private announceProgress(conversationId: string, weekKey: string): void {
    try {
      this.deps.emitIO?.()?.to(ROOMS.conversation(conversationId)).emit(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED, { conversationId, weekKey });
    } catch (error) {
      log.warn('group challenge progress not announced', { conversationId, error });
    }
  }

  private served(facts: GroupFacts): GroupChallengeWeekResponse {
    const eligible = facts.activeMembers >= GROUP_CHALLENGE_MIN_MEMBERS;
    return {
      weekKey: facts.weekKey,
      eligible,
      proposals: eligible ? [...facts.offers] : [],
      chosen: facts.chosen === null ? null : offerOf(facts.chosen),
      progress: facts.progress,
    };
  }

  private async facts(userId: string, conversationId: string, now: Date): Promise<GroupFacts> {
    const weekKey = this.weekOf(now);
    const [conversation, membership] = await Promise.all([
      this.prisma.conversation.findFirst({ where: { id: conversationId, isActive: true }, select: { id: true, type: true, encryptionMode: true } }),
      this.prisma.participant.findFirst({ where: { conversationId, userId, ...PARTICIPATION_VIVANTE }, select: { id: true } }),
    ]);
    if (conversation === null || membership === null) throw refusal('not-member');

    const isGroup = GROUP_CONVERSATION_TYPES.has(conversation.type);
    const [activeMembers, chosen] = await Promise.all([
      isGroup
        ? this.prisma.participant.count({ where: { conversationId, userId: { not: null }, ...PARTICIPATION_VIVANTE }, take: MEMBERS_COUNTED })
        : Promise.resolve(0),
      this.chosenOf(conversationId, weekKey),
    ]);
    const offers = groupChallengeProposals({ conversationId, weekKey, encrypted: conversation.encryptionMode === 'e2ee' }).flatMap(
      (template): GroupChallengeOffer[] => {
        const targets = groupChallengeTargets({ templateKey: template.key, activeMembers });
        return targets === null ? [] : [{ key: template.key, ...targets }];
      },
    );
    return { weekKey, activeMembers, offers, chosen, progress: chosen === null ? null : await this.progressOf(chosen, userId) };
  }

  /** La somme des parts, sans identité : seuls des nombres quittent la lecture ; `mine` est la part de l'appelant. */
  private async progressOf(challenge: ChallengeRow, userId: string): Promise<GroupChallengeProgressPayload> {
    const parts = await this.prisma.gameGroupChallengePart.findMany({
      where: { challengeId: challenge.id },
      select: { userId: true, count: true },
      take: PARTS_READ,
    });
    const mine = parts.find((part) => part.userId === userId)?.count ?? 0;
    const progress = groupChallengeProgress({
      partTarget: challenge.partTarget,
      commonTarget: challenge.commonTarget,
      contributions: parts.map((part) => part.count),
      mine,
    });
    return { ...progress, sign: groupChallengeOutcome({ done: progress.done, mine: progress.mine }).sign };
  }

  private async chosenOf(conversationId: string, weekKey: string): Promise<ChallengeRow | null> {
    return (await this.prisma.gameGroupChallenge.findUnique({
      where: { conversationId_weekKey: { conversationId, weekKey } },
      select: { id: true, templateKey: true, signal: true, partTarget: true, commonTarget: true },
    })) as ChallengeRow | null;
  }
}
