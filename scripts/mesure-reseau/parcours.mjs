/**
 * LE PARCOURS — les mêmes scénarios, dans le même ordre et sous les mêmes noms que la mesure du 2026-12-26 : c'est ce qui
 * rend deux exécutions comparables. En ajouter un se fait à la fin, jamais au milieu.
 */
export const RYTHMES = {
  staging: { calme: 3_000, plafond: 30_000, repos: 90_000, coupure: 20_000, cache: 30_000, reprise: 4_000 },
  essai: { calme: 250, plafond: 5_000, repos: 1_200, coupure: 400, cache: 300, reprise: 300 },
};

const ECRANS = ['/feed', '/reels', '/discover', '/notifications', '/me', '/settings', '/communities', '/calls', '/world', '/chats'];
const FIL = 'a[href^="/c/"]';

/** Aller à une adresse comme le ferait la personne : par le lien s'il est là, sinon par l'historique. */
async function aller(page, adresse) {
  const lien = page.locator(`a[href="${adresse}"]`).first();
  if ((await lien.count()) > 0 && (await lien.isVisible().catch(() => false))) return lien.click({ noWaitAfter: true });
  return page.evaluate((cible) => {
    window.history.pushState({}, '', cible);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, adresse);
}

/**
 * L'événement BOUILLONNE (`bubbles`), comme celui du navigateur : posé sur `document` sans lui, il n'atteignait pas
 * `window`, où la relecture au retour s'écoute. La mesure du 2026-12-26 ne la voyait donc pas.
 */
const montrerOnglet = (page, visible) =>
  page.evaluate((montre) => {
    if (montre) {
      delete document.visibilityState;
      delete document.hidden;
    } else {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    }
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    window.dispatchEvent(new Event(montre ? 'focus' : 'blur'));
  }, visible);

async function seConnecter({ page, cible }) {
  await page.locator('input[type=text]').first().fill(cible.identifiant);
  await page.locator('input[type=password]').first().fill(cible.motDePasse);
  await page.getByRole('button', { name: 'Me connecter' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
}

const adresseDuFil = async ({ page, cible }) => {
  if (cible.conversation !== undefined) return `/c/${cible.conversation}`;
  const servie = await page.locator(FIL).first().getAttribute('href', { timeout: 10_000 }).catch(() => null);
  if (servie === null) throw new Error('aucune conversation dans la liste : poser MESURE_CONVERSATION, ou en créer une sur ce compte');
  return servie;
};

/** `[nom, geste, calme ?]` — sans `calme`, le scénario dure ce que dure son geste. */
export function scenarios({ page, context, cible, rythme, attendre }) {
  const fil = { adresse: undefined };
  const ouvrirLeFil = async () => aller(page, (fil.adresse ??= await adresseDuFil({ page, cible })));
  return [
    ['01-page-de-connexion-a-froid', () => page.goto(`${cible.base}/login`, { waitUntil: 'load' }), true],
    ['02-connexion-puis-premier-ecran', () => seConnecter({ page, cible }), true],
    ['02b-vers-la-liste', async () => (new URL(page.url()).pathname.startsWith('/chats') ? undefined : aller(page, '/chats')), true],
    ['03-rechargement-session-presente', () => page.goto(`${cible.base}/chats`, { waitUntil: 'load' }), true],
    ['03b-second-rechargement', () => page.reload({ waitUntil: 'load' }), true],
    ['04-ouvrir-conversation-directe', ouvrirLeFil, true],
    ['05-retour-a-la-liste', () => aller(page, '/chats'), true],
    ['06-rouvrir-la-meme-conversation', ouvrirLeFil, true],
    ...ECRANS.map((ecran, rang) => [`${String(7 + rang).padStart(2, '0')}-ecran${ecran.replaceAll('/', '-')}`, () => aller(page, ecran), true]),
    ['20-repos', () => attendre(rythme.repos)],
    ['21-coupure-reseau', async () => (await context.setOffline(true), await attendre(rythme.coupure))],
    ['22-reprise-reseau', async () => (await context.setOffline(false), await attendre(rythme.reprise)), true],
    ['23-onglet-masque', async () => (await montrerOnglet(page, false), await attendre(rythme.cache))],
    ['24-onglet-revenu', () => montrerOnglet(page, true), true],
  ];
}
