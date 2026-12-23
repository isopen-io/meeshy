/**
 * La sélection du jour des suggestions d'amis (#21314), sans base : qui est
 * éligible, avec quelles raisons, dans quel ordre.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import {
  NO_SIGNAL,
  keepStillEligible,
  selectDailySuggestions,
  type DailyCandidate,
  type DailyViewer,
  type SuggestionSignals,
} from '../../../../services/friendSuggestions/dailySelection';

const DAY = '2026-12-02';

const viewer = (overrides: Partial<DailyViewer> = {}): DailyViewer => ({
  id: 'viewer',
  languages: ['fr', 'en'],
  ageClass: 'adult',
  ...overrides,
});

const candidate = (id: string, signals: Partial<SuggestionSignals>, overrides: Partial<DailyCandidate> = {}): DailyCandidate => ({
  id,
  username: id,
  displayName: null,
  avatar: null,
  languages: ['pt'],
  ageClass: 'adult',
  active: true,
  signals: { ...NO_SIGNAL, ...signals },
  ...overrides,
});

const select = (candidates: readonly DailyCandidate[], overrides: Partial<Parameters<typeof selectDailySuggestions>[0]> = {}) =>
  selectDailySuggestions({ viewer: viewer(), candidates, excludedIds: new Set(), day: DAY, quota: 10, ...overrides });

describe('selectDailySuggestions — les raisons', () => {
  it('porte TOUTES les raisons d’une personne, de la plus forte à la plus faible', () => {
    const [served] = select([
      candidate(
        'ada',
        {
          inViewerContacts: true,
          hasViewerInContacts: true,
          mutualFriendCount: 3,
          friendContactCount: 2,
          sharedCommunityCount: 2,
          sharedCommunityName: 'Lisbonne',
        },
        { languages: ['en', 'pt'] },
      ),
    ]);

    expect(served?.reasons).toEqual([
      { kind: 'in-your-contacts' },
      { kind: 'has-you-in-contacts' },
      { kind: 'mutual-friends', count: 3 },
      { kind: 'in-a-friends-contacts', count: 2 },
      { kind: 'shared-community', count: 2, communityName: 'Lisbonne' },
      { kind: 'shared-language', languages: ['en'] },
    ]);
  });

  it('sert le profil sans aucun champ de présence, le nom d’usage à défaut de nom affiché', () => {
    const [served] = select([candidate('ada', { inViewerContacts: true }, { avatar: 'https://cdn/a.png' })]);

    expect(served).toEqual({
      id: 'ada',
      username: 'ada',
      displayName: 'ada',
      avatarUrl: 'https://cdn/a.png',
      reasons: [{ kind: 'in-your-contacts' }],
      languages: ['pt'],
      countryCode: null,
      bannerUrl: null,
      accentColor: null,
      profileDecor: { avatarRing: null, banner: null, bannerFrame: null },
      suggestedOn: '2026-12-02',
    });
  });

  it('écarte une personne du salon global qui ne partage aucune langue : elle n’a aucune raison', () => {
    const served = select([
      candidate('sans-langue', { fromGlobalRoom: true }, { languages: ['pt'] }),
      candidate('meme-langue', { fromGlobalRoom: true }, { languages: ['fr'] }),
    ]);

    expect(served.map((s) => s.id)).toEqual(['meme-langue']);
    expect(served[0]?.reasons).toEqual([{ kind: 'shared-language', languages: ['fr'] }]);
  });
});

describe('selectDailySuggestions — le classement', () => {
  it('range par force de raisons : carnet, puis carnet inverse, amis communs, carnet d’un ami, communauté', () => {
    const served = select([
      candidate('communaute', { sharedCommunityCount: 1 }),
      candidate('carnet-ami', { friendContactCount: 1 }),
      candidate('amis-communs', { mutualFriendCount: 1 }),
      candidate('carnet-inverse', { hasViewerInContacts: true }),
      candidate('carnet', { inViewerContacts: true }),
    ]);

    expect(served.map((s) => s.id)).toEqual(['carnet', 'carnet-inverse', 'amis-communs', 'carnet-ami', 'communaute']);
  });

  it('à raison égale, plus d’amis communs passe devant', () => {
    const served = select([candidate('deux', { mutualFriendCount: 2 }), candidate('cinq', { mutualFriendCount: 5 })]);

    expect(served.map((s) => s.id)).toEqual(['cinq', 'deux']);
  });

  it('départage les égalités de la même façon quel que soit l’ordre d’arrivée des candidats', () => {
    const tied = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => candidate(id, { sharedCommunityCount: 1 }));

    const forward = select(tied).map((s) => s.id);
    const backward = select([...tied].reverse()).map((s) => s.id);

    expect(backward).toEqual(forward);
  });

  it('le départage dépend du jour et du lecteur, jamais de l’ordre des candidats', () => {
    const tied = Array.from({ length: 12 }, (_, index) => candidate(`c${index}`, { sharedCommunityCount: 1 }));
    const orders = new Set([
      select(tied).map((s) => s.id).join(),
      select(tied, { day: '2026-12-03' }).map((s) => s.id).join(),
      select(tied, { viewer: viewer({ id: 'autre' }) }).map((s) => s.id).join(),
    ]);

    expect(orders.size).toBe(3);
  });

  it('borne la sélection au quota du jour', () => {
    const many = Array.from({ length: 12 }, (_, index) => candidate(`c${index}`, { mutualFriendCount: 1 }));

    expect(select(many, { quota: 4 })).toHaveLength(4);
  });
});

describe('selectDailySuggestions — les filtres fail-closed', () => {
  it('écarte soi, un compte inactif et toute personne exclue', () => {
    const served = select(
      [
        candidate('viewer', { inViewerContacts: true }),
        candidate('inactif', { inViewerContacts: true }, { active: false }),
        candidate('exclu', { inViewerContacts: true }),
        candidate('garde', { inViewerContacts: true }),
      ],
      { excludedIds: new Set(['exclu']) },
    );

    expect(served.map((s) => s.id)).toEqual(['garde']);
  });

  it('ne croise pas les classes d’âge sans lien réel : une communauté ou une langue ne suffisent pas', () => {
    const served = select(
      [
        candidate('communaute', { sharedCommunityCount: 2 }, { ageClass: 'adult' }),
        candidate('salon-global', { fromGlobalRoom: true }, { ageClass: 'unknown', languages: ['fr'] }),
        candidate('meme-classe', { sharedCommunityCount: 1 }, { ageClass: 'minor' }),
      ],
      { viewer: viewer({ ageClass: 'minor' }) },
    );

    expect(served.map((s) => s.id)).toEqual(['meme-classe']);
  });

  it.each([
    ['dans le carnet du lecteur', { inViewerContacts: true }],
    ['un ami commun', { mutualFriendCount: 1 }],
    ['dans le carnet d’un ami', { friendContactCount: 1 }],
    ['a le lecteur dans son carnet', { hasViewerInContacts: true }],
    ['proche d’un proche d’un proche', { closeCircleChain: true }],
  ] as const)('croise les classes d’âge sur un lien réel : %s', (_label, signals) => {
    const served = select([candidate('adulte', { ...signals }, { ageClass: 'adult' })], {
      viewer: viewer({ ageClass: 'minor' }),
    });

    expect(served.map((s) => s.id)).toEqual(['adulte']);
  });
});

describe('selectDailySuggestions — la chaîne de Proches', () => {
  it('dit la raison et la range sous le carnet d’un ami, au-dessus d’une communauté', () => {
    const served = select([
      candidate('communaute', { sharedCommunityCount: 5 }),
      candidate('chaine', { closeCircleChain: true }),
      candidate('carnet-ami', { friendContactCount: 1 }),
    ]);

    expect(served.map((s) => s.id)).toEqual(['carnet-ami', 'chaine', 'communaute']);
    expect(served[1]!.reasons).toContainEqual({ kind: 'close-circle-chain' });
  });
});

describe('selectDailySuggestions — les personnes prises au hasard', () => {
  const linked = ['a', 'b', 'c', 'd'].map((id) => candidate(id, { mutualFriendCount: 2 }));
  const random = ['r1', 'r2', 'r3'].map((id) => candidate(id, {}, { languages: ['fr'] }));
  const randomIds = new Set(['r1', 'r2', 'r3']);

  it('leur réserve leurs places en fin de liste, dans le quota', () => {
    const served = select([...linked, ...random], { quota: 4, randomIds, randomSlots: 2 });

    expect(served).toHaveLength(4);
    expect(served.slice(0, 2).every((s) => !randomIds.has(s.id))).toBe(true);
    expect(served.slice(2).every((s) => randomIds.has(s.id))).toBe(true);
  });

  it('sans place réservée, une personne sans lien ne passe pas devant une personne liée', () => {
    const served = select([...linked, ...random], { quota: 4, randomIds, randomSlots: 0 });

    expect(served.map((s) => s.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('garde toujours une place à une personne liée', () => {
    const served = select([...linked, ...random], { quota: 2, randomIds, randomSlots: 2 });

    expect(served.filter((s) => randomIds.has(s.id))).toHaveLength(1);
  });

  it('ne croise jamais les classes d’âge par le hasard', () => {
    const served = select([candidate('adulte', {}, { languages: ['fr'], ageClass: 'adult' })], {
      viewer: viewer({ ageClass: 'minor' }),
      randomIds: new Set(['adulte']),
      randomSlots: 2,
    });

    expect(served).toEqual([]);
  });
});

describe('keepStillEligible — la relecture du journal', () => {
  const entry = (id: string, overrides: Partial<DailyCandidate> = {}) => ({
    candidate: candidate(id, {}, overrides),
    reasons: [{ kind: 'shared-community' as const, count: 1, communityName: null }],
    day: DAY,
  });

  it('garde l’ordre et les raisons journalisés', () => {
    const served = keepStillEligible({ viewer: viewer(), journal: [entry('b'), entry('a')], excludedIds: new Set() });

    expect(served.map((s) => s.id)).toEqual(['b', 'a']);
    expect(served[0]?.reasons).toEqual([{ kind: 'shared-community', count: 1, communityName: null }]);
  });

  it('retire qui est devenu inéligible depuis : exclu, désactivé, passé dans une autre classe d’âge', () => {
    const served = keepStillEligible({
      viewer: viewer(),
      journal: [entry('exclu'), entry('inactif', { active: false }), entry('mineur', { ageClass: 'minor' }), entry('garde')],
      excludedIds: new Set(['exclu']),
    });

    expect(served.map((s) => s.id)).toEqual(['garde']);
  });
});

describe('selectDailySuggestions — les personnes déjà proposées', () => {
  it('passent APRÈS toute personne jamais proposée, même plus faiblement liée', () => {
    const served = select(
      [candidate('seen', { inViewerContacts: true }), candidate('fresh', { sharedCommunityCount: 1 })],
      { deferredIds: new Set(['seen']) },
    );
    expect(served.map((suggestion) => suggestion.id)).toEqual(['fresh', 'seen']);
  });

  it('ne reviennent que pour compléter le quota du jour', () => {
    const served = select(
      [candidate('seen', { inViewerContacts: true }), candidate('fresh', { sharedCommunityCount: 1 })],
      { deferredIds: new Set(['seen']), quota: 1 },
    );
    expect(served.map((suggestion) => suggestion.id)).toEqual(['fresh']);
  });
});
