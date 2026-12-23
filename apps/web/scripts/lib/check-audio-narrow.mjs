/**
 * LE PLEIN ÉCRAN AUDIO TIENT SUR UN ÉCRAN DE 360 PX (#21668) — à 360 × 740 (le S8), la
 * colonne d'actions du chrome bas réservait ~305 px SOUS la scène : la page audio n'avait
 * plus que 380 px, la puce « Traduire » était coupée à mi-hauteur au-dessus d'un vide noir,
 * et rien ne disait que la page défilait.
 *
 * Au repos (lecture en pause, page en haut), chaque contrôle de la page audio est ENTIER
 * dans la scène, et aucun n'est recouvert par le chrome bas (colonne d'actions, ligne
 * d'informations). Mesuré en pixels, de gauche à droite ET de droite à gauche : un
 * recouvrement ne se voit dans aucune classe.
 *
 * `expect` et `setScheme` sont REMIS par l'hôte, jamais redéfinis.
 */
import { waitForRowSettled } from './check-media.mjs';
import { waitForValueSettled } from './settle-value.mjs';

const VOICE_MESSAGE_ID = 'media-17';
const VOICE_ATTACHMENT_ID = 'media-17-a1';
const NARROW = { width: 360, height: 740 };

const mountedRow = (page, id) => page.evaluate((mid) => document.querySelector(`[data-message="${mid}"]`) !== null, id);

/* Le virtualiseur peut démonter la rangée une seconde fois pendant qu'il mesure ses voisines
   (`check-audio-fullscreen.mjs`, `scrollUntilMounted`) : montée PUIS posée PUIS revue. */
const reach = async (page, id) => {
  const scroller = page.locator('main#contenu');
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    if (await mountedRow(page, id)) {
      await waitForRowSettled(page, id);
      if (await mountedRow(page, id)) return true;
    }
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(100);
  }
  return false;
};

const measureIn = (aid) => {
  const audioPage = document.querySelector(`[data-media-viewer] [data-viewer-audio="${aid}"]`);
  if (audioPage === null) return null;
  const stage = audioPage.getBoundingClientRect();
  const chrome = [...document.querySelectorAll('[data-media-viewer] [data-viewer-rail-slot], [data-media-viewer] [data-viewer-info-slot]')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const controls = [...audioPage.querySelectorAll('button, [role="slider"], a[href]')].map((el) => ({
    name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName,
    rect: el.getBoundingClientRect(),
  }));
  const inside = (r) => r.top >= stage.top - 0.5 && r.bottom <= stage.bottom + 0.5 && r.left >= stage.left - 0.5 && r.right <= stage.right + 0.5;
  const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const cut = controls.filter((c) => !inside(c.rect)).map((c) => `${c.name} [${Math.round(c.rect.top)}-${Math.round(c.rect.bottom)} / scène ${Math.round(stage.top)}-${Math.round(stage.bottom)}]`);
  const covered = controls.filter((c) => chrome.some((r) => overlaps(c.rect, r))).map((c) => c.name);
  return { dir: document.documentElement.dir, count: controls.length, cut, covered, scrolls: audioPage.scrollHeight > audioPage.clientHeight + 1 };
};

export async function checkAudioFullscreenNarrow({ browser, BASE, expect, setScheme, scheme, locale }) {
  const label = `[plein écran audio 360 px/${locale}/${scheme}]`;
  const context = await browser.newContext({ viewport: NARROW, locale });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  await page.waitForSelector('[data-message]');
  expect(await reach(page, VOICE_MESSAGE_ID), `${label} le vocal ${VOICE_MESSAGE_ID} est atteint`);
  await page.locator(`[data-attachment="${VOICE_ATTACHMENT_ID}"] [data-voice-expand]`).click();
  const audioPage = page.locator(`[data-media-viewer] [data-viewer-audio="${VOICE_ATTACHMENT_ID}"]`);
  await audioPage.waitFor({ state: 'visible', timeout: 8000 });
  await page.evaluate((aid) => {
    const audio = document.querySelector(`[data-media-viewer] [data-viewer-audio="${aid}"] audio`);
    audio?.pause();
  }, VOICE_ATTACHMENT_ID);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-media-viewer] [data-viewer-top-bar]')).opacity === '1', null, { timeout: 4000 }).catch(() => {});
  /* La géométrie se lit une fois POSÉE (deux relevés égaux), jamais après un délai fixe (`fixed-delay-ratchet.test.ts`). */
  const seen = await waitForValueSettled(page, measureIn, VOICE_ATTACHMENT_ID);
  expect(seen !== null && seen.count >= 4, `${label} la page audio porte ses contrôles (${seen?.count ?? 0})`);
  if (locale.startsWith('ar')) expect(seen?.dir === 'rtl', `${label} l'arabe écrit de droite à gauche (${seen?.dir})`);
  expect(seen !== null && seen.cut.length === 0, `${label} au repos, aucun contrôle n'est coupé par le bord de la scène (${seen?.cut.join(' ; ')})`);
  expect(seen !== null && seen.covered.length === 0, `${label} aucun contrôle n'est recouvert par le chrome bas (${seen?.covered.join(' ; ')})`);
  await context.close();
}
