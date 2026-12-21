/**
 * **LA LOUPE DU LECTEUR, DANS UN VRAI NAVIGATEUR** (#23000).
 *
 * Les témoins de route (`src/routes/story-object-zoom.test.tsx`) prouvent la
 * décision ; ils posent les rectangles à la main, parce que happy-dom ne met
 * rien en page. Ce gate mesure ce qu'ils ne peuvent pas voir : le doigt
 * désigne l'objet par sa place RÉELLEMENT peinte, le dialogue est MODAL (piège
 * de focus, Échap natif), la loupe montre l'objet plus grand qu'il n'est posé,
 * la molette agrandit l'image, et le pincement à deux doigts ouvre la loupe
 * sans attendre l'appui long.
 *
 * Il mesure aussi ce qui ne doit PAS changer : un appui long sur un texte
 * garde la pause d'appui long, et un toucher court au bord passe à la suite.
 */
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;
const STORY = 'st-scene-objects';
const HOLD_MS = 700;

const failures = [];
let invariants = 0;
const check = (ok, what) => {
  invariants += 1;
  if (!ok) failures.push(what);
};

const browser = await launchChromium();

async function openStory(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.goto(`${BASE}/story/${STORY}`, { waitUntil: 'load' });
  await page.waitForSelector('[data-story-scene-box][data-story-ready] [data-scene-object-id="sticker"]', { timeout: 10000 });
  return { context, page, pageErrors };
}

const centreOf = async (page, selector) => {
  const box = await page.locator(selector).first().boundingBox();
  return box === null ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
};

const reader = (page) =>
  page.evaluate(() => {
    const scene = document.querySelector('[data-story-scene]');
    const dialog = document.querySelector('dialog[data-story-object-zoom]');
    return {
      story: scene?.getAttribute('data-story-scene') ?? null,
      paused: scene?.getAttribute('data-story-paused') === 'true',
      hold: scene?.getAttribute('data-story-hold') ?? null,
      zoom: dialog?.getAttribute('data-story-object-zoom') ?? null,
      modal: dialog?.matches(':modal') ?? false,
      label: dialog?.getAttribute('aria-label') ?? null,
      focusOnClose: document.activeElement?.hasAttribute('data-story-object-zoom-close') ?? false,
    };
  });

/** Attendre un FAIT, jamais une durée (`fixed-delay-ratchet.test.ts`) : le
 * verdict est relu juste après, qu'il soit venu ou non. */
const until = (page, fact, arg) => page.waitForFunction(fact, arg, { timeout: 3000 }).catch(() => {});
const loupeClosed = () => document.querySelector('dialog[data-story-object-zoom]') === null;

const longPressAt = async (page, point) => {
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS);
};

/* ── 1. l'appui long sur le sticker l'ouvre en grand, la story en pause ── */
{
  const { context, page, pageErrors } = await openStory();
  const sticker = await centreOf(page, '[data-scene-object-id="sticker"]');
  check(sticker !== null, 'le sticker posé n’est pas peint');
  if (sticker !== null) {
    await longPressAt(page, sticker);
    await page.waitForSelector('dialog[data-story-object-zoom]', { timeout: 5000 }).catch(() => {});
    const ouverte = await reader(page);
    await page.mouse.up();
    const relachee = await reader(page);
    const art = await centreOf(page, '[data-story-object-zoom-art]');
    check(ouverte.zoom === 'sticker' && ouverte.modal, `appui long sur le sticker : la loupe doit s’ouvrir en dialogue MODAL — ${JSON.stringify(ouverte)}`);
    check(ouverte.paused, `appui long sur le sticker : la story doit se figer — ${JSON.stringify(ouverte)}`);
    check(ouverte.label === 'Vue agrandie' && ouverte.focusOnClose, `la loupe doit être nommée et porter le focus sur « Fermer » — ${JSON.stringify(ouverte)}`);
    check(relachee.zoom === 'sticker', `relâcher le doigt ne doit pas refermer la loupe — ${JSON.stringify(relachee)}`);
    check(art !== null && art.width > sticker.width * 2, `la loupe doit montrer le sticker plus grand qu’il n’est posé — posé ${sticker.width} px, loupe ${art?.width ?? null} px`);
    await page.keyboard.press('Escape');
    await until(page, loupeClosed);
    const fermee = await reader(page);
    check(fermee.zoom === null && !fermee.paused, `Échap doit fermer la loupe et relancer la story — ${JSON.stringify(fermee)}`);
  }
  check(pageErrors.length === 0, `erreurs de page : ${pageErrors.join(' | ')}`);
  await context.close();
}

/* ── 2. l'image : la molette l'agrandit, « Fermer » relance ─────────────── */
{
  const { context, page, pageErrors } = await openStory();
  const photo = await centreOf(page, '[data-scene-object-id="photo"]');
  check(photo !== null, 'l’image posée n’est pas peinte');
  if (photo !== null) {
    await longPressAt(page, photo);
    await page.waitForSelector('[data-story-object-zoom-image] img', { timeout: 5000 }).catch(() => {});
    await page.mouse.up();
    const image = await centreOf(page, '[data-story-object-zoom-image]');
    check(image !== null && image.width > photo.width, `la loupe doit montrer l’image plus grande qu’elle n’est posée — posée ${photo.width} px, loupe ${image?.width ?? null} px`);
    if (image !== null) {
      await page.mouse.move(image.x, image.y);
      await page.mouse.wheel(0, -400);
      await until(page, () => Number(document.querySelector('[data-story-object-zoom-image]')?.getAttribute('data-zoom-scale')) > 1);
    }
    const echelle = Number(await page.locator('[data-story-object-zoom-image]').getAttribute('data-zoom-scale').catch(() => '0'));
    check(echelle > 1, `la molette doit agrandir l’image — échelle ${echelle}`);
    await page.click('[data-story-object-zoom-close]');
    await until(page, loupeClosed);
    const fermee = await reader(page);
    check(fermee.zoom === null && !fermee.paused, `« Fermer » doit fermer la loupe et relancer la story — ${JSON.stringify(fermee)}`);
  }
  check(pageErrors.length === 0, `erreurs de page : ${pageErrors.join(' | ')}`);
  await context.close();
}

/* ── 3. ce qui ne change pas : le texte, et le toucher court ───────────── */
{
  const { context, page, pageErrors } = await openStory();
  const texte = await centreOf(page, '[data-scene-object-id="legende"]');
  if (texte !== null) {
    await longPressAt(page, texte);
    const tenu = await reader(page);
    await page.mouse.up();
    check(tenu.zoom === null && tenu.hold === 'pause', `un appui long sur le texte garde la pause d’appui long, sans loupe — ${JSON.stringify(tenu)}`);
    await longPressAt(page, texte);
    await page.mouse.up();
  } else {
    check(false, 'le texte posé n’est pas peint');
  }
  const card = await page.locator('[data-story-scene-box]').boundingBox();
  const photo = await page.locator('[data-scene-object-id="photo"]').boundingBox();
  if (card !== null && photo !== null) {
    const bord = { x: card.x + card.width * 0.78, y: photo.y + photo.height / 2 };
    await page.mouse.click(bord.x, bord.y);
    await until(page, (story) => document.querySelector('[data-story-scene]')?.getAttribute('data-story-scene') !== story, STORY);
    const apres = await reader(page);
    check(apres.zoom === null && apres.story !== STORY, `un toucher court au bord de l’image passe à la suite, sans loupe — ${JSON.stringify(apres)}`);
  } else {
    check(false, 'la carte ou l’image n’ont pas de boîte');
  }
  check(pageErrors.length === 0, `erreurs de page : ${pageErrors.join(' | ')}`);
  await context.close();
}

/* ── 4. le pincement à deux doigts ouvre la loupe aussitôt ─────────────── */
{
  const { context, page, pageErrors } = await openStory({ hasTouch: true, isMobile: true });
  const photo = await centreOf(page, '[data-scene-object-id="photo"]');
  if (photo !== null) {
    const cdp = await context.newCDPSession(page);
    const first = { x: photo.x - photo.width / 4, y: photo.y, id: 1 };
    const second = { x: photo.x + photo.width / 4, y: photo.y, id: 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] });
    await page.waitForSelector('dialog[data-story-object-zoom]', { timeout: 3000 }).catch(() => {});
    const pincee = await reader(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(pincee.zoom === 'media' && pincee.paused, `deux doigts posés sur l’image ouvrent la loupe sans attendre l’appui long — ${JSON.stringify(pincee)}`);
  } else {
    check(false, 'l’image posée n’est pas peinte (contexte tactile)');
  }
  check(pageErrors.length === 0, `erreurs de page : ${pageErrors.join(' | ')}`);
  await context.close();
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`check-story-loupe : ${failures.length} échec(s) sur ${invariants} invariants`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log(
  `check-story-loupe : vert — ${invariants} invariants : un appui long ou un pincement sur un objet posé l’ouvre en grand dans un dialogue ` +
    'modal nommé, la story en pause ; la molette agrandit l’image ; Échap et « Fermer » relancent ; un appui long sur un texte garde la ' +
    'pause d’appui long, et un toucher court au bord passe à la suite.',
);
