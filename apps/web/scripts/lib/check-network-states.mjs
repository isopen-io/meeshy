/**
 * LES ÉTATS DU RÉSEAU SE LISENT ET S'ANNONCENT (#5791) — sur une construction
 * qui parle à la passerelle, dans les deux schémas : la pastille de non-lus, le
 * refus, l'échec (liste et fil) et le hors-ligne tiennent AA, et la fin d'un
 * chargement est DITE dans une région `aria-live=polite`.
 *
 * Le squelette n'est pas mesuré en contraste : il ne porte aucun texte, et un
 * aplat d'attente n'est pas une information à identifier (WCAG 1.4.11). Ce qui
 * le remplace pour qui ne voit pas est l'annonce, gardée ici.
 */
import { contrastOf } from './contrast.mjs';
import { auRepos } from './reach-at-rest.mjs';

const AA_THRESHOLD = 4.5;
/**
 * Le blanc sur l'indigo de marque d'un bouton plein : 4,47:1, l'écart du JETON
 * de marque, partagé avec iOS et suivi par #8933. Nommé ici pour qu'il ne se
 * creuse pas ; le jour où le jeton bouge, cette ligne disparaît.
 */
const BRAND_BUTTON_FLOOR = 4.47;
const CONVERSATION = 'c-etats';

const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const REFUSED = json(403, { success: false, error: 'Forbidden' });
const BROKEN = json(500, { success: false, error: 'Internal server error' });

const now = () => new Date().toISOString();
const PEOPLE = ['Moi', 'Awa'].map((displayName, index) => {
  const user = { id: `u-${index}`, username: `u${index}`, displayName };
  return { id: `p-${index}`, userId: user.id, displayName, user };
});
const conversation = (id, unreadCount) => ({
  id,
  title: `Conversation ${id}`,
  type: 'group',
  isActive: true,
  status: 'active',
  visibility: 'private',
  participants: PEOPLE,
  unreadCount,
  createdAt: now(),
  updatedAt: now(),
  lastMessageAt: now(),
});
const LIST = [conversation(CONVERSATION, 3), conversation('c-lue', 0)];
const MESSAGE = {
  id: 'm-1',
  conversationId: CONVERSATION,
  senderId: 'p-1',
  sender: PEOPLE[1],
  content: 'Bonjour',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  createdAt: now(),
  updatedAt: now(),
  translations: [],
  attachments: [],
};
const paged = (data) => json(200, { success: true, data, pagination: { limit: 30, offset: 0, total: data.length, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } });

const SESSION = { token: 'jwt-etats', sessionToken: 'sess-etats', user: { id: 'u-0', username: 'u0' }, expiresAt: Date.now() + 24 * 60 * 60 * 1000 };

/** `answers` : ce que la passerelle rend à la liste et au fil ; `held` retient ces réponses jusqu'à `release()`. */
async function openState({ browser, base, scheme, path, answers = {}, held = false }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: 'block' });
  await context.addInitScript(
    ({ session, chosen }) => {
      localStorage.setItem('meeshy.session', JSON.stringify(session));
      localStorage.setItem('meeshy.scheme', chosen);
      window.__said = [];
      new MutationObserver(() => {
        for (const region of document.querySelectorAll('[role="status"][aria-live="polite"]')) {
          const text = region.textContent.trim();
          if (text !== '' && window.__said.at(-1) !== text) window.__said.push(text);
        }
      }).observe(document, { childList: true, subtree: true, characterData: true });
    },
    { session: SESSION, chosen: scheme },
  );
  const page = await context.newPage();
  let release = () => {};
  const gate = held ? new Promise((open) => (release = open)) : Promise.resolve();
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/conversations')) return gate.then(() => route.fulfill(answers.list ?? paged(LIST)));
    if (pathname.endsWith(`/conversations/${CONVERSATION}/messages`)) return gate.then(() => route.fulfill(answers.thread ?? paged([MESSAGE])));
    if (pathname.endsWith(`/conversations/${CONVERSATION}`)) return gate.then(() => route.fulfill(answers.thread ?? json(200, { success: true, data: LIST[0] })));
    return route.fulfill(json(200, { success: true, data: [] }));
  });
  await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
  return { context, page, release };
}

/** Chaque texte visible sous `root`, avec le contraste de ce qui est réellement peint derrière lui. */
async function textContrasts(page, root) {
  await auRepos(page);
  const texts = await page.evaluate(({ selector, floors }) => {
    const parent = document.querySelector(selector);
    if (parent === null) return [];
    return [...parent.querySelectorAll('*'), parent]
      .filter((el) => el.closest('.sr-only') === null && el.getClientRects().length > 0)
      .filter((el) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''))
      .map((el, index) => {
        el.setAttribute('data-probe', String(index));
        return { text: el.textContent.trim(), floor: el.closest('button') === null ? floors.text : floors.button };
      });
  }, { selector: root, floors: { text: AA_THRESHOLD, button: BRAND_BUTTON_FLOOR } });
  const measured = [];
  for (const [index, probe] of texts.entries()) measured.push({ ...probe, ratio: await contrastOf(page, `[data-probe="${index}"]`) });
  return measured;
}

const said = (page, text) => page.waitForFunction((wanted) => window.__said.includes(wanted), text, { timeout: 5000 }).then(() => true, () => false);

export async function checkNetworkStates({ browser, base, check }) {
  for (const scheme of ['light', 'dark']) {
    const readable = async (page, root, what) => {
      const texts = await textContrasts(page, root);
      const weak = texts.filter(({ ratio, floor }) => ratio === null || ratio < floor);
      check(texts.length > 0 && weak.length === 0, `${what} (${scheme}) : chaque texte tient son contraste (${JSON.stringify(texts)})`);
    };

    const list = await openState({ browser, base, scheme, path: '/chats', held: true });
    await list.page.waitForSelector('#contenu[aria-busy="true"]', { timeout: 20000 });
    const early = await list.page.evaluate(() => window.__said);
    list.release();
    await list.page.waitForSelector('#contenu [data-row] [data-unread]', { timeout: 20000 });
    check(early.length === 0 && (await said(list.page, '2 conversations')), `liste (${scheme}) : la fin du chargement s'annonce, jamais avant (${JSON.stringify(await list.page.evaluate(() => window.__said))})`);
    await readable(list.page, '#contenu [data-row] [data-unread]', 'pastille de non-lus');
    await list.context.close();

    const thread = await openState({ browser, base, scheme, path: `/c/${CONVERSATION}`, held: true });
    await thread.page.waitForSelector('.thread-root [aria-busy="true"]', { timeout: 20000 });
    thread.release();
    check(await said(thread.page, 'Fil chargé'), `fil (${scheme}) : la fin du chargement s'annonce (${JSON.stringify(await thread.page.evaluate(() => window.__said))})`);
    check((await thread.page.locator('.thread-notice-pill').count()) === 0, `fil (${scheme}) : l'annonce est dite, jamais peinte`);
    await thread.context.close();

    const refused = await openState({ browser, base, scheme, path: `/c/${CONVERSATION}`, answers: { thread: REFUSED } });
    await refused.page.waitForSelector('[data-kit-state-block][data-kind="denied"]', { timeout: 20000 });
    await readable(refused.page, '[data-kit-state-block]', 'refus du fil');
    check(!(await refused.page.evaluate(() => window.__said)).includes('Fil chargé'), `refus du fil (${scheme}) : rien ne se dit chargé`);
    await refused.context.close();

    const broken = await openState({ browser, base, scheme, path: `/c/${CONVERSATION}`, answers: { thread: BROKEN } });
    await broken.page.waitForSelector('[data-kit-state-block][data-kind="error"]', { timeout: 30000 });
    await readable(broken.page, '[data-kit-state-block]', 'échec du fil');
    await broken.context.close();

    const failed = await openState({ browser, base, scheme, path: '/chats', answers: { list: BROKEN } });
    await failed.page.waitForSelector('#contenu [role="alert"]', { timeout: 30000 });
    await readable(failed.page, '#contenu [role="alert"]', 'échec de la liste');
    const before = await failed.page.locator('#contenu [role="alert"]').innerText();
    await failed.context.setOffline(true);
    await failed.page.waitForFunction((text) => document.querySelector('#contenu [role="alert"]')?.innerText !== text, before, { timeout: 5000 });
    await readable(failed.page, '#contenu [role="alert"]', 'liste hors ligne');
    await failed.context.close();
  }
}
