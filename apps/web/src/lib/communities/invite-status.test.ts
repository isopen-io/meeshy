import { beforeAll, describe, expect, test } from 'bun:test';

import type { InviteOutcome } from '@/lib/api/community-invite';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { handInviteStatus, inviteStatusOf, subscribeInviteStatus, takeInviteStatus } from './invite-status';

const done = (counts: Partial<Omit<Extract<InviteOutcome, { status: 'done' }>, 'status'>>): InviteOutcome => ({
  status: 'done',
  invited: 0,
  already: 0,
  refused: 0,
  failed: 0,
  throttled: 0,
  ...counts,
});

beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadCommunityMembershipCatalog(language)));
});

describe('ce qu’une invitation a donné — le budget d’ajouts (#20657)', () => {
  test('personne n’entre parce que le budget est plein : « réessayez plus tard », jamais « l’invitation a échoué »', () => {
    expect(inviteStatusOf('fr', done({ throttled: 3 }))).toBe('Trop d’ajouts pour l’instant. Réessayez plus tard.');
  });

  test('le budget l’emporte sur une panne voisine : réessayer tout de suite ne servirait à rien', () => {
    expect(inviteStatusOf('fr', done({ throttled: 1, failed: 1 }))).toBe('Trop d’ajouts pour l’instant. Réessayez plus tard.');
  });

  test('certains sont entrés avant que le budget soit plein : le nombre, puis la raison', () => {
    expect(inviteStatusOf('fr', done({ invited: 2, throttled: 4 }))).toBe(
      '2 personnes ont rejoint la communauté. Trop d’ajouts pour l’instant. Réessayez plus tard.',
    );
  });

  test('la phrase ne dit pas QUI est saturé (l’acteur ou la personne ajoutée)', () => {
    const phrase = inviteStatusOf('fr', done({ throttled: 1 }));
    expect(phrase).not.toMatch(/elle|cette personne|vous avez/i);
  });

  test('les sept langues ont leur phrase, distincte de l’échec générique', () => {
    SUPPORTED_INTERFACE_LANGUAGES.forEach((language) => {
      const throttled = inviteStatusOf(language, done({ throttled: 1 }));
      expect(throttled.length).toBeGreaterThan(0);
      expect(throttled).not.toBe(inviteStatusOf(language, done({ failed: 1 })));
    });
  });

  test('sans budget plein, rien ne change — le témoin miroir', () => {
    expect(inviteStatusOf('fr', done({ failed: 1 }))).toBe('L’invitation a échoué. Réessayez.');
    expect(inviteStatusOf('fr', done({ invited: 1, refused: 1 }))).toBe(
      '1 personne a rejoint la communauté. Certaines personnes n’ont pas pu être ajoutées.',
    );
  });
});

describe('la phrase remise au détail (#18318 N5)', () => {
  test('un détail déjà monté l’entend aussitôt, et elle ne se redit pas à son prochain montage', () => {
    const heard: string[] = [];
    const stop = subscribeInviteStatus('c-live', (status) => heard.push(status));
    handInviteStatus('c-live', '1 personne a rejoint la communauté.');
    stop();
    expect(heard).toEqual(['1 personne a rejoint la communauté.']);
    expect(takeInviteStatus('c-live')).toBeNull();
  });

  test('sans détail monté, elle attend le suivant, une seule fois', () => {
    handInviteStatus('c-later', 'dite plus tard');
    expect(takeInviteStatus('c-later')).toBe('dite plus tard');
    expect(takeInviteStatus('c-later')).toBeNull();
  });

  test('remise entre le rendu du détail et son écoute, elle lui parvient quand même, une seule fois', () => {
    handInviteStatus('c-gap', 'arrivée dans l’intervalle');
    const heard: string[] = [];
    const stop = subscribeInviteStatus('c-gap', (status) => heard.push(status));
    stop();
    expect(heard).toEqual(['arrivée dans l’intervalle']);
    expect(takeInviteStatus('c-gap')).toBeNull();
  });

  test('un détail quitté ne l’entend plus : elle attend le prochain', () => {
    const heard: string[] = [];
    subscribeInviteStatus('c-gone', (status) => heard.push(status))();
    handInviteStatus('c-gone', 'après le départ');
    expect(heard).toEqual([]);
    expect(takeInviteStatus('c-gone')).toBe('après le départ');
  });

  test('l’écoute d’une communauté n’entend pas celle d’une autre', () => {
    const heard: string[] = [];
    const stop = subscribeInviteStatus('c-a', (status) => heard.push(status));
    handInviteStatus('c-b', 'pour B');
    stop();
    expect(heard).toEqual([]);
    expect(takeInviteStatus('c-b')).toBe('pour B');
  });
});
