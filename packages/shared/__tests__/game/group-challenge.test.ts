/**
 * Le défi de groupe (#21013, tranche 1 de #17380) : un groupe choisit, parmi trois défis proposés pour la semaine,
 * un but commun ; chacun y contribue sous un plafond, l'avancée ne nomme personne, et tous ceux qui ont contribué
 * reçoivent le même signe.
 */

import { describe, it, expect } from 'vitest';
import {
  GROUP_CHALLENGE_MIN_MEMBERS,
  GROUP_CHALLENGE_PROPOSALS,
  GROUP_CHALLENGE_TEMPLATES,
  canChooseGroupChallenge,
  groupChallengeContributorsNeeded,
  groupChallengeOutcome,
  groupChallengeProgress,
  groupChallengeProposals,
  groupChallengeTargets,
} from '../../utils/game/group-challenge';
import { MISSION_SIGNALS } from '../../utils/game/missions';

const WEEK = '2026-11-23';

describe('les défis proposés', () => {
  it('trois défis distincts sont proposés chaque semaine', () => {
    const proposals = groupChallengeProposals({ conversationId: 'c1', weekKey: WEEK, encrypted: false });
    expect(GROUP_CHALLENGE_PROPOSALS).toBe(3);
    expect(proposals).toHaveLength(3);
    expect(new Set(proposals.map((p) => p.key)).size).toBe(3);
  });

  it('le tirage est le même pour tous les membres du groupe, la semaine donnée', () => {
    const a = groupChallengeProposals({ conversationId: 'c1', weekKey: WEEK, encrypted: false });
    const b = groupChallengeProposals({ conversationId: 'c1', weekKey: WEEK, encrypted: false });
    expect(a.map((p) => p.key)).toEqual(b.map((p) => p.key));
  });

  it('le tirage change d’une semaine ou d’un groupe à l’autre, sur un échantillon', () => {
    const draws = new Set(
      ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].flatMap((conversationId) =>
        ['2026-11-23', '2026-11-30', '2026-12-07'].map((weekKey) =>
          groupChallengeProposals({ conversationId, weekKey, encrypted: false }).map((p) => p.key).join(','),
        ),
      ),
    );
    expect(draws.size).toBeGreaterThan(1);
  });

  it('chaque défi est un geste que la passerelle compte déjà', () => {
    const known = new Set(MISSION_SIGNALS);
    GROUP_CHALLENGE_TEMPLATES.forEach((template) => expect(known.has(template.signal)).toBe(true));
  });

  it('une conversation chiffrée ne se voit jamais proposer un défi qui exige de lire la langue du message', () => {
    ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].forEach((conversationId) => {
      const proposals = groupChallengeProposals({ conversationId, weekKey: WEEK, encrypted: true });
      expect(proposals.some((p) => p.needsPlaintext)).toBe(false);
      expect(proposals.length).toBeGreaterThan(0);
    });
  });
});

describe('qui peut choisir', () => {
  const base = { isMember: true, activeMembers: 3, alreadyChosen: false, templateKey: 'group-messages', offered: ['group-messages'] };

  it('un membre choisit un défi proposé dans un groupe de trois membres actifs ou plus', () => {
    expect(GROUP_CHALLENGE_MIN_MEMBERS).toBe(3);
    expect(canChooseGroupChallenge(base)).toEqual({ allowed: true });
  });

  it('une conversation à deux n’est pas un groupe', () => {
    expect(canChooseGroupChallenge({ ...base, activeMembers: 2 })).toEqual({ allowed: false, reason: 'not-a-group' });
  });

  it('quelqu’un qui n’est pas membre ne choisit pas', () => {
    expect(canChooseGroupChallenge({ ...base, isMember: false })).toEqual({ allowed: false, reason: 'not-member' });
  });

  it('le défi choisi tient toute la semaine', () => {
    expect(canChooseGroupChallenge({ ...base, alreadyChosen: true })).toEqual({ allowed: false, reason: 'already-chosen' });
  });

  it('on ne choisit qu’un défi proposé cette semaine', () => {
    expect(canChooseGroupChallenge({ ...base, templateKey: 'group-voice' })).toEqual({ allowed: false, reason: 'not-offered' });
  });
});

describe('la cible', () => {
  it('il faut au moins deux membres pour finir, la moitié du groupe au-delà, et cinq au plus', () => {
    expect(groupChallengeContributorsNeeded(3)).toBe(2);
    expect(groupChallengeContributorsNeeded(4)).toBe(2);
    expect(groupChallengeContributorsNeeded(5)).toBe(3);
    expect(groupChallengeContributorsNeeded(10)).toBe(5);
    expect(groupChallengeContributorsNeeded(5000)).toBe(5);
  });

  it('la cible commune est la part de chacun fois les membres qu’il faut', () => {
    const template = GROUP_CHALLENGE_TEMPLATES.find((t) => t.key === 'group-messages');
    expect(template).toBeDefined();
    const targets = groupChallengeTargets({ templateKey: 'group-messages', activeMembers: 10 });
    expect(targets).toEqual({ partTarget: template?.partTarget, commonTarget: (template?.partTarget ?? 0) * 5 });
  });

  it('un défi inconnu n’a pas de cible', () => {
    expect(groupChallengeTargets({ templateKey: 'inconnu', activeMembers: 4 })).toBeNull();
  });
});

describe('l’avancée', () => {
  it('rend le total, ma part et la cible, sans nommer personne', () => {
    const progress = groupChallengeProgress({ partTarget: 10, commonTarget: 20, contributions: [4, 3, 0], mine: 4 });
    expect(progress).toEqual({ total: 7, mine: 4, commonTarget: 20, done: false });
    expect(Object.keys(progress).sort()).toEqual(['commonTarget', 'done', 'mine', 'total']);
  });

  it('l’excédent d’un membre ne finit pas la part des autres', () => {
    const progress = groupChallengeProgress({ partTarget: 10, commonTarget: 20, contributions: [40, 0, 0], mine: 0 });
    expect(progress.total).toBe(10);
    expect(progress.done).toBe(false);
  });

  it('le défi est fini quand le total atteint la cible', () => {
    const progress = groupChallengeProgress({ partTarget: 10, commonTarget: 20, contributions: [10, 12, 1], mine: 12 });
    expect(progress).toEqual({ total: 20, mine: 10, commonTarget: 20, done: true });
  });

  it('une contribution invalide compte zéro', () => {
    const progress = groupChallengeProgress({
      partTarget: 10,
      commonTarget: 20,
      contributions: [Number.NaN, -3, 2.7],
      mine: Number.POSITIVE_INFINITY,
    });
    expect(progress.total).toBe(2);
    expect(progress.mine).toBe(0);
  });
});

describe('le signe', () => {
  it('le défi fini, chaque membre qui y a contribué reçoit le même signe', () => {
    expect(groupChallengeOutcome({ done: true, mine: 1 })).toEqual({ sign: true });
    expect(groupChallengeOutcome({ done: true, mine: 9 })).toEqual({ sign: true });
  });

  it('un membre qui n’a rien fait ne le reçoit pas', () => {
    expect(groupChallengeOutcome({ done: true, mine: 0 })).toEqual({ sign: false });
  });

  it('un défi manqué ne retire rien et ne donne rien', () => {
    expect(groupChallengeOutcome({ done: false, mine: 9 })).toEqual({ sign: false });
  });
});
