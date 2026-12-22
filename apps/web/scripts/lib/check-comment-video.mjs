/**
 * LA VIDÉO D'UN COMMENTAIRE, AU NAVIGATEUR (#21662). La tuile du fil (`comment-media.tsx` › `VideoTile`) et son plein
 * écran ne se voient qu'ici : happy-dom ne calcule pas `color-mix`, et c'est exactement ce qui a laissé le disque de
 * lecture sans fond hors d'une conversation (`--accent` vide, corrigé en 5587c1943a avec un témoin unitaire seul).
 *
 * Pour chaque largeur (étroite et large) du schéma que l'hôte joue, le pas mesure ce que le lecteur VOIT :
 *  1. le disque de lecture se PEINT : son fond calculé a une opacité non nulle ;
 *  2. la vidéo se LIT sur place : un appui sur le disque fait avancer `currentTime` ;
 *  3. elle s'OUVRE en plein écran par sa commande, et la barre haute dit l'AUTEUR du commentaire, pas celui du post.
 *
 * La vidéo est la WebM de 7 s du corpus (`MEDIA_VIDEO_DATA_URI`, `fixtures-media-grid.ts`), lue dans sa source plutôt
 * que recopiée : une seule donnée, que Chromium décode sans codec propriétaire.
 */
import { readFileSync } from 'node:fs';

import { awaitCondition } from './await-fact.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;

const corpusVideo = () => {
  const source = readFileSync(`${ROOT}src/lib/api/fixtures-media-grid.ts`, 'utf8');
  const literal = /export const MEDIA_VIDEO_DATA_URI =\s*((?:'[^']*'\s*\+?\s*)+);/.exec(source)?.[1];
  if (literal === undefined) throw new Error('MEDIA_VIDEO_DATA_URI introuvable dans fixtures-media-grid.ts');
  return [...literal.matchAll(/'([^']*)'/g)].map((piece) => piece[1]).join('');
};

export const COMMENT_VIDEO_ID = 'cm-gate-video';
const MEDIA_ID = 'cm-gate-video-media';
const VIDEO_AUTHOR = { id: 'u-tariq', displayName: 'Tariq Belkacem', username: 'tariq' };

/** Le commentaire servi par la passerelle, une vidéo jointe (`PostComment.media`, forme `FeedMedia`). */
export const videoComment = () => ({
  id: COMMENT_VIDEO_ID,
  content: 'Le même couloir, vu depuis l’autre bout.',
  createdAt: '2026-09-19T08:50:00.000Z',
  author: VIDEO_AUTHOR,
  originalLanguage: 'fr',
  isLikedByMe: false,
  likeCount: 0,
  media: [{ id: MEDIA_ID, mimeType: 'video/webm', fileUrl: corpusVideo(), width: 160, height: 90, duration: 7_000, order: 0 }],
});

const WIDTHS = [
  { label: 'étroit', viewport: { width: 390, height: 844 } },
  { label: 'large', viewport: { width: 1280, height: 900 } },
];

const TILE = `[data-comment-video="${MEDIA_ID}"]`;

/** L'opacité d'une couleur calculée, quelle que soit sa forme (`rgb`, `rgba`, `color(srgb …)`). */
const alphaOf = (color) => {
  if (color === 'transparent' || color === '') return 0;
  const slash = /\/\s*([\d.]+)\s*\)$/.exec(color);
  if (slash !== null) return Number(slash[1]);
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(color);
  return rgba === null ? 1 : Number(rgba[1]);
};

/**
 * `routes` pose les routes de la passerelle sur la page (session, publication, fil qui inclut `videoComment()`) :
 * l'hôte les connaît, ce pas ne les redéfinit pas.
 */
export async function checkCommentVideo({ browser, base, scheme, check, session, postId, routes }) {
  for (const { label, viewport } of WIDTHS) {
    const say = (what) => `[${scheme}, ${label}] vidéo d'un commentaire : ${what}`;
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: scheme, locale: 'fr-FR', serviceWorkers: 'block' });
    await context.addInitScript((value) => {
      window.localStorage.setItem('meeshy.session', JSON.stringify(value));
    }, session);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await routes(page);
      await page.goto(`${base}/post/${postId}`, { waitUntil: 'load' });
      const tile = page.locator(TILE);
      await tile.waitFor();
      await tile.scrollIntoViewIfNeeded();

      const disc = tile.locator('[data-video-control="play-pause"]');
      const fill = await disc.evaluate((element) => getComputedStyle(element).backgroundColor);
      check(alphaOf(fill) > 0, say(`le disque de lecture se peint (fond calculé ${fill})`));

      await disc.click();
      const plays = await awaitCondition(page, (selector) => (document.querySelector(`${selector} video`)?.currentTime ?? 0) > 0, TILE, { timeoutMs: 8_000 });
      check(plays, say('un appui sur le disque lit la vidéo sur place (currentTime avance)'));

      await tile.locator('[data-video-control="expand"]').click();
      const opened = await awaitCondition(page, () => document.querySelector('[data-media-viewer] [data-viewer-top-bar]') !== null, null);
      const topBar = opened ? await page.locator('[data-media-viewer] [data-viewer-top-bar]').innerText() : '';
      check(opened, say('la commande plein écran ouvre la visionneuse'));
      check(topBar.includes(VIDEO_AUTHOR.displayName), say(`la barre haute dit l'auteur du commentaire (« ${topBar.replace(/\s+/g, ' ').trim()} »)`));

      await page.keyboard.press('Escape');
      const closed = await awaitCondition(page, () => document.querySelector('[data-media-viewer]') === null, null);
      check(closed, say('Échap referme la visionneuse'));
      check(errors.length === 0, say(`aucune erreur de page (${errors.join(' | ')})`));
    } finally {
      await context.close();
    }
  }
}
