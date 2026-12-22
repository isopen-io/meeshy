import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

/**
 * **LES BOUTONS DU STUDIO ET DU COMPOSEUR PASSENT PAR LA CHARTE** (#25792,
 * critère 3 de #8936) — `docs/product/charte-visuelle-web.md` § 3 : une action
 * libellée est un `MeeshyButton` (ou `btn-primary` quand elle est un lien), une
 * action ronde à glyphe seul est un `btn-icon`. Chaque ligne nomme le bouton
 * par le texte qu'il porte (clé de catalogue ou attribut de sonde) et la
 * primitive qui le dessine ; l'élément qui contient cette ancre doit l'être.
 */

type Primitive = 'MeeshyButton' | 'btn-icon' | 'btn-primary';

const ROWS: readonly (readonly [file: string, anchor: string, primitive: Primitive])[] = [
  ['routes/story-compose-footer.tsx', 'data-story-retouch-done', 'MeeshyButton'],
  ['routes/story-compose-parts.tsx', "'story.studio.refusal.login'", 'btn-primary'],
  ['routes/story-compose-parts.tsx', "'story.studio.upload.retry'", 'MeeshyButton'],
  ['routes/story-compose-parts.tsx', '<Glyph name="x" size={16} />', 'btn-icon'],
  ['routes/story-compose-chrome.tsx', 'data-story-tool-close', 'MeeshyButton'],
  ['routes/story-compose-pending.tsx', "'story.studio.unsent.discard'", 'MeeshyButton'],
  ['components/composer-audio-trim.tsx', "'story.studio.audioEdit.reset'", 'MeeshyButton'],
  ['components/composer-audio-trim.tsx', "'common.close'", 'MeeshyButton'],
  ['components/composer-catalogue-stickers.tsx', "'stickerPacks.catalogue.retry'", 'MeeshyButton'],
  ['components/composer-catalogue-stickers.tsx', "'stickerPacks.catalogue.more'", 'MeeshyButton'],
  ['components/composer-gif-panel.tsx', "'composer.gif.retry'", 'MeeshyButton'],
  ['components/composer-gif-panel.tsx', "'composer.gif.more'", 'MeeshyButton'],
  ['components/composer-pack-stickers.tsx', "'stickerPacks.cancel'", 'MeeshyButton'],
  ['components/composer-pack-stickers.tsx', "'stickerPacks.send'", 'MeeshyButton'],
  ['components/composer-sticker-shop.tsx', "'stickerPacks.submit.open'", 'MeeshyButton'],
  ['components/composer-tray.tsx', "'common.retry'", 'MeeshyButton'],
  ['components/composer-tray.tsx', "'composer.notice.dismiss'", 'btn-icon'],
  ['components/composer-tray.tsx', "'composer.location.remove'", 'btn-icon'],
  ['components/composer-reply-band.tsx', "'composer.reply.cancel'", 'btn-icon'],
  ['components/composer-emoji-rail.tsx', "'composer.quickEmoji.more'", 'btn-icon'],
];

const SRC = fileURLToPath(new URL('..', import.meta.url));

const OPENERS = /<(MeeshyButton|button|Link)(?=[\s>])/g;

/** L'élément ouvert le plus proche AVANT l'ancre : son nom et sa balise ouvrante. */
const hostOf = (text: string, anchor: string): { readonly tag: string; readonly opening: string } | null => {
  const at = text.indexOf(anchor);
  if (at < 0) return null;
  const before = [...text.slice(0, at).matchAll(OPENERS)].at(-1);
  if (before === undefined || before.index === undefined) return null;
  const close = text.indexOf('>', at) < 0 ? text.length : text.indexOf('>', at);
  return { tag: before[1] ?? '', opening: text.slice(before.index, Math.max(close, at)) };
};

const drawnBy = (host: { readonly tag: string; readonly opening: string }): Primitive | null => {
  if (host.tag === 'MeeshyButton') return 'MeeshyButton';
  if (/\bbtn-icon\b/.test(host.opening)) return 'btn-icon';
  if (/\bbtn-primary\b/.test(host.opening)) return 'btn-primary';
  return null;
};

describe('chaque bouton du studio et du composeur est dessiné par sa primitive (#25792)', () => {
  for (const [file, anchor, primitive] of ROWS) {
    test(`${file} — ${anchor} → ${primitive}`, () => {
      const text = readFileSync(`${SRC}${file}`, 'utf8');
      const host = hostOf(text, anchor);
      expect(host).not.toBeNull();
      expect(host === null ? null : drawnBy(host)).toBe(primitive);
    });
  }
});
