/**
 * LA FICHE D'UNE CONVERSATION DÉFILE D'UN BLOC, SES ONGLETS RESTENT (#17909).
 *
 * `conversation-details-tabs.test.tsx` garde la structure ; la POSITION est un fait de navigateur. On mesure ce que voit
 * le lecteur, au téléphone et dans la fenêtre d'un ordinateur : la barre d'onglets se colle au haut de la zone qui
 * défile et n'en bouge plus d'un onglet à l'autre, le panneau commence juste dessous, la barre compacte prend la place
 * de l'en-tête, Fermer et Réglages restent à l'écran, une seule zone défile, et le filet souligne l'onglet ouvert — en
 * arabe aussi, où la barre se lit de droite à gauche.
 *
 * `expect` est REMIS par l'hôte, jamais redéfini.
 */
import { awaitCondition } from './await-fact.mjs';
import { auRepos } from './reach-at-rest.mjs';

const THREAD_PATH = '/c/c-deploiement';
const DOOR = '[data-thread-avatar-door="details"], [data-thread-title-details]';
const VIEWPORTS = [
  { label: 'téléphone étroit', viewport: { width: 320, height: 640 } },
  { label: 'téléphone', viewport: { width: 390, height: 844 } },
  { label: 'téléphone en arabe', viewport: { width: 390, height: 844 }, locale: 'ar' },
  { label: 'ordinateur', viewport: { width: 1280, height: 800 } },
];
/** Arrondis sous-pixel : un pixel n'est pas un décollement. */
const TOLERANCE = 1;

const measure = (page) =>
  page.evaluate(() => {
    const dialog = document.querySelector('[data-conversation-details]').closest('dialog');
    const top = (selector) => dialog.querySelector(selector)?.getBoundingClientRect().top ?? null;
    const scroller = dialog.querySelector('[data-conversation-details]');
    const frame = scroller.getBoundingClientRect();
    const bar = dialog.querySelector('[data-details-tabs]').getBoundingClientRect();
    const onScreen = (selector) => {
      const box = dialog.querySelector(selector)?.getBoundingClientRect();
      return box !== undefined && box.top >= 0 && box.bottom <= frame.top + 0.5 && box.width >= 44 && box.height >= 44;
    };
    return {
      barGap: bar.top - frame.top,
      panelGap: top('[role="tabpanel"]') - bar.bottom,
      compact: Number(getComputedStyle(dialog.querySelector('.details-compact-bar')).opacity),
      close: onScreen('[data-sheet-close]'),
      settings: onScreen('[data-conversation-details-settings]'),
      scrollers: [...dialog.querySelectorAll('*')].filter((node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1).length,
      overflowX: scroller.scrollWidth - scroller.clientWidth,
      cut: [...dialog.querySelectorAll('[data-details-tab]')].filter((tab) => tab.lastElementChild.scrollWidth > tab.lastElementChild.clientWidth).map((tab) => tab.dataset.detailsTab),
    };
  });

/** Le filet glisse : on l'attend sous l'onglet choisi, et on rend l'écart s'il n'y arrive pas. */
const underlined = async (page) => {
  const gap = () => {
    const middle = (selector) => {
      const box = document.querySelector(`dialog[open] ${selector}`).getBoundingClientRect();
      return box.left + box.width / 2;
    };
    return Math.abs(middle('[data-details-tab-indicator]') - middle('[data-details-tab][aria-selected="true"]'));
  };
  await page.waitForFunction(`(${gap})() <= ${TOLERANCE}`, undefined, { timeout: 1500 }).catch(() => undefined);
  return page.evaluate(gap);
};

const scrollTo = (page, top) =>
  page.evaluate(async (value) => {
    const scroller = document.querySelector('dialog[open] [data-conversation-details]');
    scroller.scrollTop = value;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, top);

const compactSettles = (page, opacity) =>
  awaitCondition(page, (expected) => getComputedStyle(document.querySelector('dialog[open] .details-compact-bar')).opacity === expected, String(opacity));

async function checkViewport({ browser, BASE, expect, label, viewport, locale = 'fr-FR' }) {
  const context = await browser.newContext({ viewport, locale });
  const page = await context.newPage();
  try {
    await page.goto(`${BASE}${THREAD_PATH}`, { waitUntil: 'load' });
    await page.waitForSelector('[data-message]');
    await page.locator(DOOR).first().click();
    const opened = await awaitCondition(page, () => document.querySelectorAll('dialog[open] [data-details-tab]').length === 4);
    expect(opened, `fiche épinglée (${label}) : la fiche s’ouvre avec ses quatre onglets`);
    if (!opened) return;

    /* La feuille arrive d'abord à sa place : un clic joué pendant qu'elle monte fait défiler la page sous l'onglet. */
    await auRepos(page, { selecteur: 'dialog[open]' });
    await compactSettles(page, 0);
    const rest = await measure(page);
    expect(rest.barGap > 44 && rest.compact === 0, `fiche épinglée (${label}) : au repos, l’en-tête précède les onglets, sans barre compacte (${JSON.stringify(rest)})`);
    expect(rest.cut.length === 0, `fiche épinglée (${label}) : aucun nom d’onglet n’est coupé (${rest.cut.join(', ')})`);

    await scrollTo(page, 100_000);
    await compactSettles(page, 1);
    for (const tab of ['members', 'media', 'stats', 'options']) {
      await page.locator(`dialog[open] [data-details-tab="${tab}"]`).click();
      await awaitCondition(page, (id) => document.querySelector(`dialog[open] [data-details-panel="${id}"]`) !== null, tab);
      const seen = await measure(page);
      expect(Math.abs(seen.barGap) <= TOLERANCE, `fiche épinglée (${label}) : sur « ${tab} », la barre reste collée en haut (${seen.barGap} px)`);
      expect(Math.abs(seen.panelGap) <= TOLERANCE, `fiche épinglée (${label}) : « ${tab} » s’ouvre sur son début, juste sous la barre (${seen.panelGap} px)`);
      expect(seen.compact === 1 && seen.close, `fiche épinglée (${label}) : sur « ${tab} », la barre compacte et Fermer restent à l’écran`);
      expect(seen.scrollers === 1 && seen.overflowX <= 0, `fiche épinglée (${label}) : sur « ${tab} », une seule zone défile (${seen.scrollers}), rien ne déborde (${seen.overflowX} px)`);
      const off = await underlined(page);
      expect(off <= TOLERANCE, `fiche épinglée (${label}) : le filet souligne « ${tab} » (${off} px)`);
    }

    await scrollTo(page, 0);
    expect(await compactSettles(page, 0), `fiche épinglée (${label}) : de retour en haut, la barre compacte s’efface`);
  } finally {
    await page.close();
    await context.close();
  }
}

export async function checkDetailsPin({ browser, BASE, expect }) {
  for (const view of VIEWPORTS) await checkViewport({ browser, BASE, expect, ...view });
}
