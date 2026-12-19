import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { withTextScaleStep } from '@meeshy/shared/types/message-text-scale';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { PostComment } from '@/lib/api/publication-comments';
import { COMMENT_QUICK_REACTIONS } from '@/lib/view/comment-reactions';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { COMMENT_REACTION_LOOK } from './comment-reaction-bar';
import { CommentRow, type CommentGestureHandlers } from './comment-row';
import { COMMENT_REACTION_GLYPHS } from './glyphs-comment-reactions';

/**
 * LA BARRE DES QUATRE RÉACTIONS D'UNE RANGÉE DE COMMENTAIRE (#24720, #24746)
 * et LA TAILLE DE SON TEXTE (#24745) — la rangée que partagent le détail d'une
 * publication, la feuille des stories et celle des Réels.
 *
 * Directive porteur du 2026-12-19 : des GLYPHES, jamais des emojis, et un
 * rebond quand on réagit. La valeur qui voyage reste l'emoji.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const comment = (overrides: Partial<PostComment> = {}): PostComment => ({
  id: 'c-react',
  content: 'Trop drôle',
  createdAt: '2026-12-19T11:58:00.000Z',
  author: { id: 'u1', displayName: 'Noa Berger', username: 'noa' },
  originalLanguage: 'fr',
  ...overrides,
});

const gestures = (journal: string[]): CommentGestureHandlers => ({
  viewerId: 'u-viewer',
  onLike: (id, on, parentId, emoji) => journal.push(`react:${id}:${emoji ?? 'none'}:${on ? 'on' : 'off'}${parentId === undefined ? '' : `:${parentId}`}`),
  onEdit: () => undefined,
  onDelete: () => undefined,
  failureOf: () => undefined,
  onRetryGesture: () => undefined,
  busyOf: () => false,
});

const render = async (value: PostComment, handlers: CommentGestureHandlers = gestures([])): Promise<HTMLDivElement> => {
  container ??= document.createElement('div');
  document.body.append(container);
  root ??= createRoot(container);
  await act(async () =>
    root?.render(
      <ul>
        <CommentRow comment={value} language="fr" preferredLanguages={['fr']} locale="fr-FR" now={new Date('2026-12-19T12:00:00.000Z')} gestures={handlers} />
      </ul>,
    ),
  );
  return container;
};

const chips = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[data-comment-reaction]')];
const chip = (host: HTMLElement, emoji: string) => host.querySelector<HTMLButtonElement>(`[data-comment-reaction="${emoji}"]`);

describe('la table emoji → glyphe', () => {
  test('chaque réaction a un glyphe du kit, contour et plein, et rien d’autre', () => {
    expect(Object.keys(COMMENT_REACTION_LOOK)).toEqual([...COMMENT_QUICK_REACTIONS]);
    expect(COMMENT_REACTION_LOOK['❤️']).toMatchObject({ outline: COMMENT_REACTION_GLYPHS.heart, filled: COMMENT_REACTION_GLYPHS.heartFill });
    expect(COMMENT_REACTION_LOOK['🤣']).toMatchObject({ outline: COMMENT_REACTION_GLYPHS.smiley, filled: COMMENT_REACTION_GLYPHS.smileyFill });
    expect(COMMENT_REACTION_LOOK['👍']).toMatchObject({ outline: COMMENT_REACTION_GLYPHS.thumbsUp, filled: COMMENT_REACTION_GLYPHS.thumbsUpFill });
    expect(COMMENT_REACTION_LOOK['👎']).toMatchObject({ outline: COMMENT_REACTION_GLYPHS.thumbsDown, filled: COMMENT_REACTION_GLYPHS.thumbsDownFill });
  });
});

describe('la barre des réactions', () => {
  test('quatre glyphes dans l’ordre ❤️ 🤣 👍 👎 — aucun emoji n’est peint', async () => {
    const host = await render(comment());
    expect(chips(host).map((button) => button.getAttribute('data-comment-reaction'))).toEqual(['❤️', '🤣', '👍', '👎']);
    chips(host).forEach((button) => expect(button.querySelector('svg')).not.toBeNull());
    const painted = chips(host).map((button) => button.textContent ?? '').join('');
    COMMENT_QUICK_REACTIONS.forEach((emoji) => expect(painted).not.toContain(emoji));
  });

  test('le compte de chaque emoji vient de `reactionSummary`, un compte nul ne s’écrit pas', async () => {
    const host = await render(comment({ likeCount: 5, reactionSummary: { '❤️': 2, '👎': 3 } }));
    expect(chips(host).map((button) => button.querySelector('[data-comment-reaction-count]')?.textContent ?? '')).toEqual(['2', '', '', '3']);
  });

  test('ma réaction s’annonce pressée et se peint pleine', async () => {
    const host = await render(comment({ likeCount: 1, reactionSummary: { '👍': 1 }, currentUserReactions: ['👍'], isLikedByMe: true }));
    expect(chip(host, '👍')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(host, '👍')?.hasAttribute('data-mine')).toBe(true);
    expect(chip(host, '❤️')?.getAttribute('aria-pressed')).toBe('false');
    expect(chip(host, '👍')?.querySelector('svg')?.innerHTML).toContain(COMMENT_REACTION_GLYPHS.thumbsUpFill.body.slice(0, 40));
  });

  test('chaque glyphe se nomme pour le lecteur d’écran — le compte reste du texte lu', async () => {
    const host = await render(comment({ likeCount: 4, reactionSummary: { '🤣': 4 } }));
    expect(chip(host, '❤️')?.querySelector('svg')?.getAttribute('aria-label')).toBe('J’aime');
    expect(chip(host, '🤣')?.querySelector('svg')?.getAttribute('aria-label')).toBe('Ça me fait rire');
    expect(chip(host, '👍')?.querySelector('svg')?.getAttribute('aria-label')).toBe('Pouce levé');
    expect(chip(host, '👎')?.querySelector('svg')?.getAttribute('aria-label')).toBe('Pouce baissé');
    expect(chip(host, '🤣')?.textContent).toContain('4');
  });

  test('toucher une réaction envoie SON emoji et la direction voulue', async () => {
    const journal: string[] = [];
    const host = await render(comment({ currentUserReactions: ['👎'], isLikedByMe: true, likeCount: 1, reactionSummary: { '👎': 1 } }), gestures(journal));
    await act(async () => chip(host, '🤣')?.click());
    await act(async () => chip(host, '👎')?.click());
    await act(async () => chip(host, '❤️')?.click());
    expect(journal).toEqual(['react:c-react:🤣:on', 'react:c-react:👎:off', 'react:c-react:❤️:on']);
  });

  test('le cœur garde son nom de geste « like » — le focus et les témoins existants le retrouvent', async () => {
    const host = await render(comment());
    expect(chip(host, '❤️')?.getAttribute('data-comment-gesture')).toBe('like');
  });
});

describe('le rebond', () => {
  test('ne joue pas à la première peinture, joue quand MA réaction bascule', async () => {
    const host = await render(comment());
    expect(chip(host, '🤣')?.querySelector('.comment-reaction-bounce')).toBeNull();
    await render(comment({ currentUserReactions: ['🤣'], isLikedByMe: true, likeCount: 1, reactionSummary: { '🤣': 1 } }));
    expect(chip(host, '🤣')?.querySelector('.comment-reaction-bounce')).not.toBeNull();
    expect(chip(host, '❤️')?.querySelector('.comment-reaction-bounce')).toBeNull();
  });

  test('n’anime que `transform`, et rien sous « Réduire les animations »', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/comment-reactions.css'), 'utf8');
    const firstAnimation = css.indexOf('animation:');
    expect(firstAnimation).toBeGreaterThan(-1);
    expect(css.slice(0, firstAnimation)).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(css.match(/animation:/g)?.length).toBe(1);
    const keyframes = css.slice(css.indexOf('@keyframes comment-reaction-bounce'));
    expect(keyframes.match(/^\s+([a-z-]+):/gm)?.map((line) => line.trim().replace(':', ''))).toEqual(['transform', 'transform', 'transform', 'transform']);
  });
});

describe('la taille du texte d’un commentaire (#24745)', () => {
  const textOf = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.text-body')].find((element) => element.textContent === 'Trop drôle');

  test('le plus grand palier rend 1,75 fois la taille de base — la moitié de l’écart d’un message', async () => {
    const host = await render(comment({ effectFlags: withTextScaleStep(0, 4) }));
    expect(textOf(host)?.style.fontSize).toBe('calc(var(--text-body) * 1.75)');
  });

  test('le plus petit palier rend 0,9', async () => {
    const host = await render(comment({ effectFlags: withTextScaleStep(0, -2) }));
    expect(textOf(host)?.style.fontSize).toBe('calc(var(--text-body) * 0.9)');
  });

  test('sans palier, aucune taille n’est posée — la classe du corps décide', async () => {
    const host = await render(comment({ effectFlags: 0 }));
    expect(textOf(host)?.style.fontSize).toBe('');
  });
});
