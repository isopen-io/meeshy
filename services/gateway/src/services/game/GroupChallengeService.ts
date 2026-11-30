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
 * Le compte des gestes et le signe viennent à la tranche suivante.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  GAME_GROUP_CHALLENGE_ERROR_CODES,
  type GroupChallengeOffer,
  type GroupChallengeWeekResponse,
} from '@meeshy/shared/types/game-group-challenge';
import {
  GROUP_CHALLENGE_MAX_CONTRIBUTORS,
  GROUP_CHALLENGE_MIN_MEMBERS,
  GROUP_CHALLENGE_TEMPLATES,
  canChooseGroupChallenge,
  groupChallengeProposals,
  groupChallengeTargets,
  type GroupChallengeRefusal,
} from '@meeshy/shared/utils/game/group-challenge';
import { leagueWeekKey } from '@meeshy/shared/utils/game/league';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { GameRefusal } from './GameRefusal';
import { dayKeyOf } from './gameClock';

/** Les types de conversation où plusieurs personnes se retrouvent ; un tête-à-tête, le salon global ou un pont externe n'en sont pas. */
const GROUP_CONVERSATION_TYPES: ReadonlySet<string> = new Set(['group', 'public']);

/** Au-delà, la cible ne bouge plus (`groupChallengeContributorsNeeded` plafonne à cinq) : compter plus est inutile. */
const MEMBERS_COUNTED = GROUP_CHALLENGE_MAX_CONTRIBUTORS * 2;

type ChallengeRow = {
  readonly templateKey: string;
  readonly partTarget: number;
  readonly commonTarget: number;
};

type GroupFacts = {
  readonly weekKey: string;
  /** Les membres vivants inscrits, comptés jusqu'à `MEMBERS_COUNTED` ; zéro hors d'une conversation de groupe. */
  readonly activeMembers: number;
  readonly offers: readonly GroupChallengeOffer[];
  readonly chosen: ChallengeRow | null;
};

const refusal = (reason: GroupChallengeRefusal): GameRefusal => new GameRefusal(GAME_GROUP_CHALLENGE_ERROR_CODES.notAllowed, { reason });

const isP2002 = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

const offerOf = (row: ChallengeRow): GroupChallengeOffer => ({ key: row.templateKey, partTarget: row.partTarget, commonTarget: row.commonTarget });

export class GroupChallengeService {
  constructor(private readonly prisma: PrismaClient) {}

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

    const row: ChallengeRow = { templateKey: params.templateKey, ...targets };
    try {
      await this.prisma.gameGroupChallenge.create({
        data: { conversationId: params.conversationId, weekKey: facts.weekKey, signal: template.signal, ...row },
        select: { id: true },
      });
    } catch (error) {
      if (!isP2002(error)) throw error;
      const winner = await this.chosenOf(params.conversationId, facts.weekKey);
      if (winner?.templateKey !== params.templateKey) throw refusal('already-chosen');
      return this.served({ ...facts, chosen: winner });
    }
    return this.served({ ...facts, chosen: row });
  }

  private served(facts: GroupFacts): GroupChallengeWeekResponse {
    const eligible = facts.activeMembers >= GROUP_CHALLENGE_MIN_MEMBERS;
    return {
      weekKey: facts.weekKey,
      eligible,
      proposals: eligible ? [...facts.offers] : [],
      chosen: facts.chosen === null ? null : offerOf(facts.chosen),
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
    return { weekKey, activeMembers, offers, chosen };
  }

  private async chosenOf(conversationId: string, weekKey: string): Promise<ChallengeRow | null> {
    return (await this.prisma.gameGroupChallenge.findUnique({
      where: { conversationId_weekKey: { conversationId, weekKey } },
      select: { templateKey: true, partTarget: true, commonTarget: true },
    })) as ChallengeRow | null;
  }
}
