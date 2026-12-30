import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { authorPostsQueryKey } from '@/lib/api/author-posts';
import type { FeedPost } from '@/lib/api/feed-pages';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { vitrineFactsOf } from '@/lib/profile/vitrine-facts';
import { kitMount } from '@/test-support/kit-mount';

import { ProfileFacts, ProfilePublicationsGrid, ProfileVoiceSection } from './profile-vitrine-parts';

const { mount, act } = kitMount();

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadVoiceRightsCatalog('fr')]);
});

afterEach(() => appQueryClient.clear());

const NOW = new Date('2026-12-30T12:00:00.000Z');
const SAMPLE = 'https://static.test/voice.webm';

describe('les puces', () => {
  test('les langues dans leur ordre servi et sans doublon, puis la ville, puis l’heure chez la personne', () => {
    const facts = vitrineFactsOf({ language: 'fr', now: NOW, languages: ['fr', null, 'en', 'fr'], city: 'Dakar', timezone: 'Europe/Paris' });
    expect(facts.map(({ kind }) => kind)).toEqual(['language', 'language', 'city', 'time']);
    expect(facts[0]?.text).toBe('Français');
    expect(facts[2]?.text).toBe('Dakar');
    expect(facts[3]?.text).toContain('13:00');
  });

  test('un fuseau que le moteur ne connaît pas ne fait pas de puce', () => {
    expect(vitrineFactsOf({ language: 'fr', now: NOW, timezone: 'Nulle/Part' })).toEqual([]);
  });

  test('une langue se montre par son drapeau et se dit par son nom ; sans drapeau, son code', () => {
    const facts = [...mount(<ProfileFacts language="fr" languages={['fr', 'zz']} />).querySelectorAll('[data-vitrine-fact="language"]')];
    const shown = facts.map((fact) => fact.querySelector('[data-kit-badge-content]')?.textContent);
    expect(shown).toEqual(['🇫🇷', 'ZZ']);
    expect(facts[0]?.querySelector('.sr-only')?.textContent).toBe('Français');
  });

  test('rien de servi : aucune liste vide', () => {
    expect(mount(<ProfileFacts language="fr" />).innerHTML).toBe('');
  });
});

describe('la voix', () => {
  test('sans échantillon servi, la section est absente — même si la voix est dite publique', () => {
    expect(mount(<ProfileVoiceSection language="fr" ownerId="u" own accent="#6366F1" voicePublic />).innerHTML).toBe('');
  });

  test('chez moi, un échantillon privé se joue et se dit « Privée »', () => {
    const root = mount(<ProfileVoiceSection language="fr" ownerId="u" own accent="#6366F1" voicePublic={false} voiceSampleUrl={SAMPLE} voiceSampleDurationMs={4200} />);
    expect(root.querySelector('[data-vitrine-voice="private"]')).not.toBeNull();
    expect(root.textContent).toContain('Privée');
    expect(root.querySelector('audio')?.getAttribute('src')).toBe(SAMPLE);
  });

  test('chez un autre, l’échantillon servi se joue sans dire son réglage', () => {
    const root = mount(<ProfileVoiceSection language="fr" ownerId="u" accent="#6366F1" voicePublic voiceSampleUrl={SAMPLE} />);
    expect(root.querySelector('[data-compact-audio]')).not.toBeNull();
    expect(root.textContent).not.toContain('Publique');
  });
});

const post = (id: string, extra: Partial<FeedPost> = {}): FeedPost => ({ id, type: 'POST', createdAt: NOW.toISOString(), content: `Texte ${id}`, author: { id: 'u', username: 'ada' }, ...extra }) as FeedPost;

const hold = (posts: readonly FeedPost[]) =>
  appQueryClient.setQueryData(authorPostsQueryKey('u'), { pages: [{ posts, pagination: { hasMore: false, nextCursor: null } }], pageParams: [undefined] });

describe('la grille des publications', () => {
  test('six au plus, les plus récentes d’abord, et « Tout voir » mène à la liste', () => {
    hold(Array.from({ length: 8 }, (_, index) => post(`p-${index}`)));
    const calls: string[] = [];
    const root = mount(<ProfilePublicationsGrid language="fr" authorId="u" onAll={() => calls.push('all')} />);
    const tiles = [...root.querySelectorAll('[data-kit-media-tile]')];
    expect(tiles.length).toBe(6);
    expect(tiles[0]?.getAttribute('aria-label')).toBe('Texte p-0');
    act(() => root.querySelector<HTMLButtonElement>('[data-vitrine-publications-all]')?.click());
    expect(calls).toEqual(['all']);
  });

  test('aucune publication : aucune section', () => {
    hold([]);
    expect(mount(<ProfilePublicationsGrid language="fr" authorId="u" onAll={() => undefined} />).innerHTML).toBe('');
  });
});
