import { describe, expect, test } from 'bun:test';

import { GROUP_CHALLENGE_REFUSALS } from '@meeshy/shared/types/game-group-challenge';
import { GROUP_CHALLENGE_TEMPLATES } from '@meeshy/shared/utils/game/group-challenge';

import type { GroupChallengeWeek } from '@/lib/api/game-group-challenge';

import {
  KNOWN_REFUSALS,
  NAMED_TEMPLATES,
  groupChallengeProgressView,
  groupChallengeView,
  mayAskGroupChallenge,
  refusalKeyOf,
  templateNameKeyOf,
  withChosen,
} from './group-challenge';

/**
 * CE QUE LA SECTION « DÉFI DU GROUPE » MONTRE (#21069) — la loi d'affichage, pure : rien hors d'un groupe ni
 * sous « Jeu masqué », trois défis à choisir tant que le groupe n'a pas choisi, puis celui qu'il a choisi.
 */

const offer = (key: string, partTarget: number, commonTarget: number) => ({ key, partTarget, commonTarget });

const week = (overrides: Partial<GroupChallengeWeek> = {}): GroupChallengeWeek => ({
  weekKey: '2026-11-30',
  eligible: true,
  proposals: [offer('group-messages', 20, 60), offer('group-voice', 3, 9), offer('group-reactions', 10, 30)],
  chosen: null,
  progress: null,
  ...overrides,
});

const progress = (total: number, mine: number, commonTarget: number, done = false, sign = false) => ({ total, mine, commonTarget, done, sign });

describe('la section ne se demande qu’à un membre inscrit d’un groupe, jeu visible', () => {
  test('un groupe et une conversation publique demandent leur semaine', () => {
    expect(mayAskGroupChallenge({ type: 'group', signedIn: true, gameHidden: false })).toBe(true);
    expect(mayAskGroupChallenge({ type: 'public', signedIn: true, gameHidden: false })).toBe(true);
  });

  test('un tête-à-tête, une diffusion ou le salon global ne demandent rien', () => {
    expect(mayAskGroupChallenge({ type: 'direct', signedIn: true, gameHidden: false })).toBe(false);
    expect(mayAskGroupChallenge({ type: 'broadcast', signedIn: true, gameHidden: false })).toBe(false);
    expect(mayAskGroupChallenge({ type: 'global', signedIn: true, gameHidden: false })).toBe(false);
  });

  test('« Jeu masqué » et un visiteur sans compte ne demandent rien', () => {
    expect(mayAskGroupChallenge({ type: 'group', signedIn: true, gameHidden: true })).toBe(false);
    expect(mayAskGroupChallenge({ type: 'group', signedIn: false, gameHidden: false })).toBe(false);
  });
});

describe('ce que la section montre de la semaine servie', () => {
  test('rien tant que la semaine n’est pas lue', () => {
    expect(groupChallengeView(undefined)).toEqual({ kind: 'none' });
  });

  test('rien pour un groupe de moins de trois membres', () => {
    expect(groupChallengeView(week({ eligible: false, proposals: [] }))).toEqual({ kind: 'none' });
  });

  test('les défis proposés tant que le groupe n’a pas choisi', () => {
    expect(groupChallengeView(week())).toEqual({ kind: 'choose', proposals: week().proposals });
  });

  test('le défi choisi, une fois choisi, à la place des propositions', () => {
    expect(groupChallengeView(week({ chosen: offer('group-voice', 3, 9) }))).toEqual({
      kind: 'chosen',
      chosen: offer('group-voice', 3, 9),
      progress: null,
    });
  });

  test('un défi choisi reste montré même si le groupe a perdu un membre depuis', () => {
    expect(groupChallengeView(week({ eligible: false, proposals: [], chosen: offer('group-voice', 3, 9) })).kind).toBe('chosen');
  });

  test('rien quand aucune proposition n’a pu se lire', () => {
    expect(groupChallengeView(week({ proposals: [] }))).toEqual({ kind: 'none' });
  });
});

describe('l’avancée du défi choisi (#21154)', () => {
  test('le défi choisi porte l’avancée servie : le groupe, ma part et leurs cibles', () => {
    const view = groupChallengeView(week({ chosen: offer('group-voice', 3, 9), progress: progress(4, 2, 9) }));
    expect(view.kind === 'chosen' && view.progress).toEqual({
      total: 4,
      commonTarget: 9,
      mine: 2,
      partTarget: 3,
      ratio: 4 / 9,
      done: false,
      sign: false,
    });
  });

  test('une passerelle d’avant l’avancée : le défi choisi se montre sans avancée', () => {
    const view = groupChallengeView(week({ chosen: offer('group-voice', 3, 9), progress: null }));
    expect(view.kind === 'chosen' && view.progress).toBeNull();
  });

  test('la barre ne dépasse jamais le plein, et une cible nulle ne divise pas par zéro', () => {
    expect(groupChallengeProgressView(progress(12, 3, 9, true, true), 3).ratio).toBe(1);
    expect(groupChallengeProgressView(progress(0, 0, 0), 3).ratio).toBe(0);
    expect(groupChallengeProgressView(progress(0, 0, 0, true), 3).ratio).toBe(1);
  });

  test('fini : le signe ne va qu’à qui a contribué', () => {
    expect(groupChallengeProgressView(progress(9, 2, 9, true, true), 3)).toMatchObject({ done: true, sign: true });
    expect(groupChallengeProgressView(progress(9, 0, 9, true, false), 3)).toMatchObject({ done: true, sign: false });
  });

  test('un signe servi sur un défi pas fini ne se montre pas', () => {
    expect(groupChallengeProgressView(progress(4, 2, 9, false, true), 3).sign).toBe(false);
  });
});

describe('le choix optimiste', () => {
  test('pose le défi touché comme choisi, avec les cibles servies', () => {
    expect(withChosen(week(), 'group-voice').chosen).toEqual(offer('group-voice', 3, 9));
  });

  test('un défi tout juste choisi part de zéro : rien ne compte avant le choix', () => {
    expect(withChosen(week(), 'group-voice').progress).toEqual(progress(0, 0, 9));
  });

  test('un défi absent des propositions ne s’invente pas', () => {
    expect(withChosen(week(), 'group-prism').chosen).toBeNull();
    expect(withChosen(week(), 'group-prism').progress).toBeNull();
  });
});

describe('les mots', () => {
  test('chaque raison de refus a sa phrase, une raison inconnue la phrase générale', () => {
    expect(refusalKeyOf('already-chosen')).toBe('groupChallenge.refusal.already-chosen');
    expect(refusalKeyOf('not-a-group')).toBe('groupChallenge.refusal.not-a-group');
    expect(refusalKeyOf('not-member')).toBe('groupChallenge.refusal.not-member');
    expect(refusalKeyOf('not-offered')).toBe('groupChallenge.refusal.not-offered');
    expect(refusalKeyOf('demain')).toBe('groupChallenge.refusal.generic');
    expect(refusalKeyOf(undefined)).toBe('groupChallenge.refusal.generic');
  });

  test('un défi qu’un serveur plus récent servirait garde un nom', () => {
    expect(templateNameKeyOf('group-voice')).toBe('groupChallenge.template.group-voice');
    expect(templateNameKeyOf('group-photos')).toBe('groupChallenge.template.unknown');
  });
});

describe('les listes recopiées suivent leurs sources partagées', () => {
  test('les raisons de refus sont celles du contrat', () => {
    expect([...KNOWN_REFUSALS].sort()).toEqual([...GROUP_CHALLENGE_REFUSALS].sort());
  });

  test('les défis nommés sont ceux de la loi', () => {
    expect([...NAMED_TEMPLATES].sort()).toEqual(GROUP_CHALLENGE_TEMPLATES.map((t) => t.key).sort());
  });
});
