import { readTranslated } from './automatic-translation.mjs';
import { waitForValueSettled } from './settle-value.mjs';

const LANGUAGES = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];
/** Les pièces que le critère nomme, et l'anneau du niveau qui partage leur rangée. */
const PIECES = ['rank', 'ring', 'flame', 'meeshes', 'missions', 'treasury', 'league'];

/**
 * LE BANDEAU DU JOUEUR RESTE ENTIER À 320 PX, DANS LES SEPT LANGUES (#18284).
 *
 * Le bandeau rogne ce qui dépasse (`overflow-hidden`, pour son filigrane) :
 * une pièce poussée dehors disparaît sans un mot, et aucun témoin de classes ne
 * le voit. On mesure donc les BOÎTES : chaque pièce tient dans le bandeau, et
 * le nom du rang ne se casse jamais au milieu d'un mot — chaque mot tient sur
 * une seule ligne.
 */
export async function checkPlayerBanner({ browser, base, check, capture }) {
  for (const language of LANGUAGES) {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, colorScheme: 'light', reducedMotion: 'reduce', locale: language });
    await readTranslated(context, { interfaceLanguage: language });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(`${base}/me`, { waitUntil: 'load' });
    await page.waitForSelector('[data-player-banner]');
    const measured = await waitForValueSettled(
      page,
      (pieces) => {
        const banner = document.querySelector('[data-player-banner]');
        if (banner === null) return null;
        const frame = banner.getBoundingClientRect();
        const outside = (box) => box.left < frame.left - 0.5 || box.right > frame.right + 0.5 || box.top < frame.top - 0.5 || box.bottom > frame.bottom + 0.5;
        const name = banner.querySelector('[data-player-banner-rank-name]');
        const text = name?.firstChild ?? null;
        const words = text === null ? [] : [...text.textContent.matchAll(/\S+/gu)];
        const boxesOf = (word) => {
          const range = document.createRange();
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          return [...range.getClientRects()];
        };
        return {
          absent: pieces.filter((piece) => banner.querySelector(`[data-player-banner-${piece}]`) === null),
          cut: pieces.filter((piece) => {
            const element = banner.querySelector(`[data-player-banner-${piece}]`);
            return element !== null && outside(element.getBoundingClientRect());
          }),
          name: name?.textContent ?? '',
          broken: words.filter((word) => new Set(boxesOf(word).map((box) => Math.round(box.top))).size > 1 || boxesOf(word).some(outside)).map((word) => word[0]),
          size: `${Math.round(frame.width)}×${Math.round(frame.height)}`,
        };
      },
      PIECES,
      { pret: (value) => value !== null && value.name !== '' },
    );
    const label = `bandeau du joueur ${language} 320x568`;
    check(measured !== undefined && measured.absent.length === 0, `${label} : chaque pièce est peinte — absentes : ${JSON.stringify(measured?.absent)}`);
    check(measured?.cut.length === 0, `${label} : chaque pièce tient entière dans le bandeau (${measured?.size}) — coupées : ${JSON.stringify(measured?.cut)}`);
    check(measured?.broken.length === 0, `${label} : le nom du rang se lit sans coupure — « ${measured?.name} », mots coupés : ${JSON.stringify(measured?.broken)}`);
    await capture(page, `bandeau-joueur-${language}-320x568`);
    await context.close();
  }
}
