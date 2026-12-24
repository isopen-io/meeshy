#!/usr/bin/env node
/**
 * LA RECETTE AU NAVIGATEUR DE L'ADMINISTRATION SOUVERAINE (#6862, #6733,
 * #6819) — ce qu'aucun témoin `bun test` de ce chantier ne peut voir : le
 * `<dialog>` natif (happy-dom ne l'ouvre pas), la GÉOMÉTRIE d'une section
 * repliable, le PARCOURS clavier réel, le contenu de `localStorage` APRÈS une
 * lecture souveraine, et la LANGUE effectivement peinte dans les rangées.
 *
 * Sur un `dist` construit avec `VITE_DATA_SOURCE=gateway` : l'administration
 * n'a volontairement aucune démonstration (`lib/api/admin.ts`), donc tout ce
 * qui s'affiche ici vient d'une charge SERVIE. Les routes d'administration
 * sont interceptées et répondues ; TOUTE autre requête sortante est
 * abandonnée — aucun octet ne part vers une passerelle réelle.
 *
 * AUCUNE ROUTE HTTP N'EST INVENTÉE : les dix adresses servies plus bas
 * existent toutes dans `services/gateway/src/routes/{me,admin}` et sont déjà
 * les seules que `lib/api/admin*.ts` appelle.
 *
 * CE FICHIER ORCHESTRE, IL NE PORTE PLUS NI LA CHARGE NI LES CONSTATS (#7023).
 * La charge servie vit dans `lib/admin-souverain-corpus.mjs` — dont l'en-tête
 * porte la table du Prisme et la raison de chaque ligne — et les constats de
 * médias dans `lib/check-admin-medias.mjs`. Un découpage PAR RESPONSABILITÉ,
 * arrivé par le budget : la rangée des trois médiums ajoutée au corpus faisait
 * passer cet hôte au-delà des 1 000 lignes (`CLAUDE.md` § Code Style).
 *
 * Construit dans `dist-admin-souverain` (motif `dist-*` du `.gitignore`).
 * `CAPTURE_DIR=<dossier>` écrit les captures de chaque état ; par défaut
 * `dist-recette/`, ignoré par le même motif.
 */
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

import { AUTOMATIC_TRANSLATION } from './lib/automatic-translation.mjs';
import { launchChromium } from './lib/browser.mjs';
import { constateLesMedias } from './lib/check-admin-medias.mjs';
import { constateLePager } from './lib/check-admin-pager.mjs';
import {
  AGENT_CONFIGS,
  AGENT_LOGS,
  AGENT_STATS,
  CONVERSATIONS_DU_MEMBRE,
  CONVERSATION_ID,
  CONVERSATION_LONGUE,
  DASHBOARD_SERVI,
  FIL_LONG_TAILLE,
  MEDIAS_DU_MEMBRE,
  MEMBRE,
  MEMBRE_ID,
  MEMBRES_RECENTS,
  MESSAGES_SERVIS,
  SECRETS_DES_PIECES,
  SESSION,
  TEXTES,
  identiteServie,
  pageDuFilLong,
  piecesServies,
} from './lib/admin-souverain-corpus.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const OUT_DIR = 'dist-admin-souverain';
const OUT = join(ROOT, OUT_DIR);
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? join(ROOT, 'dist-recette');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const VIEWPORT = { width: 430, height: 932 };

// ---------------------------------------------------------------------------
// LE SERVEUR STATIQUE ET L'INTERCEPTION
// ---------------------------------------------------------------------------

async function serve(dist) {
  const server = createServer(async (req, res) => {
    const p = normalize(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    for (const f of [join(dist, p), join(dist, `${p}.html`), join(dist, p, 'index.html'), join(dist, 'index.html')]) {
      try {
        if (!(await stat(f)).isFile()) continue;
        res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
        res.end(await readFile(f));
        return;
      } catch {
        /* candidat suivant */
      }
    }
    res.writeHead(404).end('404');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return server;
}

const enveloppe = (data, pagination) => JSON.stringify({ success: true, data, ...(pagination === undefined ? {} : { pagination }) });

/** La table des routes SERVIES — chacune existe déjà côté passerelle. */
function repondre(pathname, search, avecAgent) {
  if (pathname === '/api/v1/me/permissions') return enveloppe(identiteServie(avecAgent));

  if (pathname === `/api/v1/admin/users/${MEMBRE_ID}/conversations`) {
    return enveloppe(CONVERSATIONS_DU_MEMBRE, { total: CONVERSATIONS_DU_MEMBRE.length, offset: 0, limit: 20, hasMore: false });
  }
  if (pathname === `/api/v1/admin/users/${MEMBRE_ID}/media`) {
    return enveloppe(MEDIAS_DU_MEMBRE, { total: MEDIAS_DU_MEMBRE.length, offset: 0, limit: 20, hasMore: false });
  }
  if (pathname === `/api/v1/admin/users/${MEMBRE_ID}`) return enveloppe(MEMBRE);

  if (pathname === `/api/v1/admin/conversations/${CONVERSATION_ID}/messages`) {
    // LE MOTIF EST LU SUR LA REQUÊTE — une lecture sans motif est REFUSÉE ici
    // comme le schéma AJV de la route la refuse (400 avant le handler).
    const reason = new URLSearchParams(search).get('reason') ?? '';
    if (reason.trim().length < 10) return null;
    return enveloppe(MESSAGES_SERVIS, { total: MESSAGES_SERVIS.length, offset: 0, limit: 30, hasMore: false });
  }

  if (pathname === '/api/v1/admin/agent/stats') return enveloppe(AGENT_STATS);
  if (pathname === '/api/v1/admin/agent/configs') {
    return enveloppe(AGENT_CONFIGS, { total: AGENT_CONFIGS.length, page: 1, limit: 20, hasMore: false });
  }
  if (pathname === '/api/v1/admin/agent/scan-logs') {
    return enveloppe(AGENT_LOGS, { total: AGENT_LOGS.length, page: 1, limit: 20, hasMore: false });
  }
  if (pathname === `/api/v1/admin/agent/configs/${CONVERSATION_ID}/live`) {
    return enveloppe({ conversationId: CONVERSATION_ID, isScanning: false, currentNode: null });
  }
  // Le tableau de bord du hub (#8876) : la recette lit avec `canAccessAdmin` et
  // `canManageUsers` (+ `canManageAgent` selon le cas) — donc les compteurs de
  // la plateforme, les derniers inscrits et, avec l'agent, ses statistiques
  // (servies plus haut). Les blocs d'analyse exigent `canViewAnalytics`, que
  // cette identité n'a pas : ils ne sont ni rendus ni demandés.
  if (pathname === '/api/v1/admin/dashboard') return enveloppe(DASHBOARD_SERVI);
  if (pathname === '/api/v1/admin/users') return enveloppe(MEMBRES_RECENTS);

  if (pathname === `/api/v1/admin/conversations/${CONVERSATION_LONGUE}/messages`) {
    const query = new URLSearchParams(search);
    if ((query.get('reason') ?? '').trim().length < 10) return null;
    const { data, pagination } = pageDuFilLong(Number(query.get('offset') ?? '0'), Number(query.get('limit') ?? '30'));
    return enveloppe(data, pagination);
  }

  // LA PELLICULE (#11510) : les pièces d'une conversation, sous le même motif,
  // par leur propre route — l'onglet Médias ne parcourt plus les pages du fil.
  if (pathname === `/api/v1/admin/conversations/${CONVERSATION_ID}/attachments`) {
    if ((new URLSearchParams(search).get('reason') ?? '').trim().length < 10) return null;
    const { data, pagination } = piecesServies(MESSAGES_SERVIS);
    return enveloppe(data, pagination);
  }
  if (pathname === `/api/v1/admin/conversations/${CONVERSATION_LONGUE}/attachments`) {
    if ((new URLSearchParams(search).get('reason') ?? '').trim().length < 10) return null;
    const { data, pagination } = piecesServies(pageDuFilLong(0, FIL_LONG_TAILLE).data);
    return enveloppe(data, pagination);
  }

  return null;
}

/**
 * LA LANGUE D'INTERFACE EST SEMÉE, JAMAIS SUBIE. `currentInterfaceLanguage()`
 * la lit sur `document.documentElement.lang`, que le script inline résout
 * depuis `localStorage` PUIS depuis `navigator.language`. Sans cette graine, le
 * verdict d'un libellé dépendrait de la locale de la machine qui lance la
 * recette — « un vert des deux côtés d'une mutation mesure la machine ».
 */
const LANGUE_KEY = 'meeshy.interface-language';

async function openContext(browser, { base, avecAgent, langue = 'fr', schema = 'light' }) {
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: schema, serviceWorkers: 'block' });
  await context.addInitScript(
    ({ session, langue: code, clef }) => {
      window.localStorage.setItem('meeshy.session', JSON.stringify(session));
      window.localStorage.setItem(clef, code);
    },
    { session: SESSION, langue, clef: LANGUE_KEY },
  );

  const appels = [];
  await context.route('**/*', async (route) => {
    const brut = route.request().url();
    if (!brut.startsWith('http')) return route.continue();
    const url = new URL(brut);
    if (url.origin === base) return route.continue();
    if (!url.pathname.startsWith('/api/v1/')) return route.abort();

    appels.push(url.pathname + url.search);
    /* L'administrateur a choisi « Traduire automatiquement » (#26314) : cette garde mesure la piste de SON prisme. */
    const corps = url.pathname === '/api/v1/me/preferences' ? JSON.stringify({ success: true, data: AUTOMATIC_TRANSLATION }) : repondre(url.pathname, url.search.replace(/^\?/, ''), avecAgent);
    if (corps === null) {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'non prévu par la recette' }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: corps });
  });

  const page = await context.newPage();
  return { context, page, appels, close: () => context.close() };
}

// ---------------------------------------------------------------------------
// LE JOURNAL DE RECETTE
// ---------------------------------------------------------------------------

const constats = [];
const check = (ok, quoi) => {
  constats.push({ ok, quoi });
  console.log(`  ${ok ? '✓' : '✗'} ${quoi}`);
};

let capture = 0;
const cliche = async (page, nom, { fullPage = false } = {}) => {
  capture += 1;
  const fichier = join(CAPTURE_DIR, `${String(capture).padStart(2, '0')}-${nom}.png`);
  await page.screenshot({ path: fichier, fullPage });
  console.log(`    ↳ ${fichier}`);
  return fichier;
};

/** Un horodatage SERVI tel quel — ce qu'aucun écran ne doit peindre. */
const ISO_NU = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

const texteDe = (page, selecteur) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', selecteur);
const present = async (page, selecteur) => (await page.locator(selecteur).count()) > 0;

const attendre = async (predicat, timeout = 6_000) => {
  const debut = Date.now();
  for (;;) {
    if (await predicat()) return true;
    if (Date.now() - debut > timeout) return false;
    await new Promise((ok) => setTimeout(ok, 60));
  }
};

/** Le fil ne se peint qu'une fois le virtualiseur alimenté. */
const attendreLeFil = (page) => attendre(() => present(page, '[data-row]'));

/** Ouvre la modale d'une conversation et écrit le motif. */
async function lireLaConversation(page, motif) {
  await page.click(`[data-admin-conversation-open="${CONVERSATION_ID}"]`);
  await attendre(() => present(page, '[data-admin-reading-gate]'));
  await page.fill('[data-admin-reason]', motif);
  await page.waitForTimeout(120);
}

// ---------------------------------------------------------------------------
// LA RECETTE
// ---------------------------------------------------------------------------

async function main() {
  await mkdir(CAPTURE_DIR, { recursive: true });

  /* `REUSE_DIST=1` REJOUE la recette sur le `dist` déjà construit — pour
     l'itération sur les constats eux-mêmes, jamais pour un verdict : une
     recette qui juge un `dist` qu'elle n'a pas construit ne dit rien des
     sources d'aujourd'hui. */
  const reutilise = process.env.REUSE_DIST === '1' && (await stat(join(OUT, 'index.html')).then(() => true, () => false));
  if (reutilise) {
    console.log(`  REUSE_DIST=1 — recette rejouée sur ${OUT_DIR}/ tel quel.`);
  } else {
    await rm(OUT, { recursive: true, force: true });
    console.log(`  construction VITE_DATA_SOURCE=gateway → ${OUT_DIR}/ …`);
    const build = spawnSync('bunx', ['vite', 'build', '--outDir', OUT_DIR], {
      cwd: ROOT,
      env: { ...process.env, VITE_DATA_SOURCE: 'gateway' },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    if (build.status !== 0) {
      console.error('\n  la construction VITE_DATA_SOURCE=gateway a échoué — voir la sortie ci-dessus.\n');
      process.exit(1);
    }
  }

  const server = await serve(OUT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchChromium();

  try {
    // ------------------------------------------------- 1. la tuile « Agent »
    console.log('\n1. LA TUILE « AGENT » SUIT `canManageAgent`');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      await ctx.page.goto(`${base}/adm`, { waitUntil: 'load' });
      await attendre(() => present(ctx.page, '[data-admin-section="users"]'));
      await ctx.page.waitForTimeout(400);
      check(await present(ctx.page, '[data-admin-section="agent"]'), 'avec `canManageAgent` : la tuile Agent est peinte');
      check(
        await present(ctx.page, '[data-admin-section="conversations"]'),
        'avec le rang ADMIN : la tuile Conversations est peinte',
      );
      await cliche(ctx.page, 'hub-avec-agent');
      await ctx.close();
    }
    {
      const ctx = await openContext(browser, { base, avecAgent: false });
      await ctx.page.goto(`${base}/adm`, { waitUntil: 'load' });
      await attendre(() => present(ctx.page, '[data-admin-section="users"]'));
      await ctx.page.waitForTimeout(400);
      check(!(await present(ctx.page, '[data-admin-section="agent"]')), 'sans `canManageAgent` : AUCUNE tuile Agent');
      check(await present(ctx.page, '[data-admin-section="users"]'), 'sans `canManageAgent` : les autres tuiles restent');
      await cliche(ctx.page, 'hub-sans-agent');
      await ctx.close();
    }

    // ---------------------------------------- 2. /adm/agent === /admin/agent
    console.log('\n2. `/adm/agent` ET `/admin/agent` RENDENT LE MÊME ÉCRAN');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const lire = async (adresse) => {
        await ctx.page.goto(`${base}${adresse}`, { waitUntil: 'load' });
        await attendre(() => present(ctx.page, '[data-admin-agent-panel]'));
        await ctx.page.waitForTimeout(500);
        return ctx.page.evaluate(() => (document.querySelector('[data-admin-agent-panel]')?.textContent ?? '').replace(/\s+/g, ' ').trim());
      };
      const adm = await lire('/adm/agent');
      await cliche(ctx.page, 'agent-adm');
      const admin = await lire('/admin/agent');
      await cliche(ctx.page, 'agent-admin');
      check(adm !== '', '`/adm/agent` rend le panneau de l’agent');
      check(admin !== '', '`/admin/agent` rend le panneau de l’agent');
      check(adm === admin, 'les deux adresses rendent le MÊME contenu');

      // -------------------------- 8. le libellé de relance dit ce qu'il fait
      console.log('\n8. LE CONTRÔLE DE RELANCE DIT QU’IL PEUT PUBLIER');
      check(
        await present(ctx.page, `[data-agent-relaunch="${CONVERSATION_ID}"]`),
        'la conversation suivie porte un bouton de relance',
      );
      const effet = await texteDe(ctx.page, `[data-agent-relaunch-effect="${CONVERSATION_ID}"]`);
      check(/publier un message/i.test(effet), `le libellé mentionne la publication — « ${effet.trim()} »`);
      await ctx.page.locator(`[data-agent-relaunch="${CONVERSATION_ID}"]`).scrollIntoViewIfNeeded();
      await cliche(ctx.page, 'agent-relance-libelle');
      await ctx.close();
    }
    {
      // LA PROMESSE TIENT DANS UNE SECONDE LANGUE — une phrase d'effet servie
      // par un seul catalogue serait un avertissement réservé aux francophones.
      const ctx = await openContext(browser, { base, avecAgent: true, langue: 'en' });
      await ctx.page.goto(`${base}/adm/agent`, { waitUntil: 'load' });
      await attendre(() => present(ctx.page, `[data-agent-relaunch-effect="${CONVERSATION_ID}"]`));
      await ctx.page.waitForTimeout(400);
      const effet = await texteDe(ctx.page, `[data-agent-relaunch-effect="${CONVERSATION_ID}"]`);
      check(/publish a message/i.test(effet), `en anglais aussi, le libellé dit la publication — « ${effet.trim()} »`);
      await ctx.page.locator(`[data-agent-relaunch="${CONVERSATION_ID}"]`).scrollIntoViewIfNeeded();
      await cliche(ctx.page, 'agent-relance-libelle-en');
      await ctx.close();
    }

    // ------------------------------------- 3. les deux sections repliables
    console.log('\n3. LA FICHE MEMBRE : SES CARTES OUVRENT LEURS MODALES, ET SES DEUX SECTIONS PLIENT ET DÉPLIENT');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page } = ctx;
      await page.goto(`${base}/adm/users/${MEMBRE_ID}`, { waitUntil: 'load' });
      await attendre(() => present(page, `[data-admin-user="${MEMBRE_ID}"]`));
      await attendre(() => present(page, '[data-admin-summary="profile"]'));
      await page.waitForTimeout(500);
      await cliche(page, 'fiche-membre-cartes', { fullPage: true });

      /* LE ⋯ DE L'ÉDITION RAPIDE GARDE SON DISQUE (#25532) — à 430 px, la rangée des gestes est une
         colonne : enfant direct, le ⋯ s'y étirait en pilule pleine largeur, lue comme une seconde
         action nominale vide. Mesuré dans les deux schémas. */
      for (const schema of ['light', 'dark']) {
        const vue = schema === 'light' ? ctx : await openContext(browser, { base, avecAgent: true, schema });
        if (schema === 'dark') {
          await vue.page.goto(`${base}/adm/users/${MEMBRE_ID}`, { waitUntil: 'load' });
          await attendre(() => present(vue.page, '[data-admin-quick-gestures] [data-admin-overflow]'));
        }
        const disque = await vue.page.evaluate(() => {
          const rect = document.querySelector('[data-admin-quick-gestures] [data-admin-overflow]')?.getBoundingClientRect();
          return rect === undefined ? null : { largeur: rect.width, hauteur: rect.height };
        });
        check(
          disque !== null && disque.largeur <= 48 && Math.abs(disque.largeur - disque.hauteur) <= 1,
          `${schema} : le ⋯ de l'édition rapide est un disque à 430 px (${disque === null ? 'absent' : `${Math.round(disque.largeur)} × ${Math.round(disque.hauteur)}`})`,
        );
        await vue.page.locator('[data-admin-quick-gestures]').screenshot({ path: join(CAPTURE_DIR, `fiche-membre-gestes-${schema}.png`) });
        if (schema === 'dark') await vue.close();
      }

      /* LA FICHE NE PEINT PAS D'HORODATAGE BRUT — « Inscrit le
         2026-01-12T08:30:00.000Z » est ce qu'un écran affiche quand il rend la
         charge au lieu de la LIRE, et aucun témoin unitaire ne le voit. */
      const fiche = await texteDe(page, `[data-admin-user="${MEMBRE_ID}"]`);
      check(!ISO_NU.test(fiche), `la fiche ne peint aucun horodatage ISO brut${ISO_NU.test(fiche) ? ` — « ${(fiche.match(ISO_NU) ?? [''])[0]} »` : ''}`);

      /* LES CARTES (spec 2026-10-04 § 3) — chaque section du dossier est une carte
         résumée dont « Ouvrir » monte la section dans une modale ; la modale vit
         dans l'adresse (`?open=`), se ferme à Échap, et s'atteint à la souris
         comme au clavier. */
      const ouvrir = async (section, attendu) => {
        if (await present(page, 'dialog[open]')) {
          await page.keyboard.press('Escape');
          await attendre(async () => !(await present(page, `[data-admin-user-panel]`)));
        }
        await page.click(`[data-admin-summary="${section}"] [data-admin-summary-open]`);
        return attendre(() => present(page, attendu));
      };
      check(
        await ouvrir('conversations', `[data-admin-conversation-open="${CONVERSATION_ID}"]`),
        'la carte Conversations ouvre la modale des conversations du membre',
      );
      check(new URL(page.url()).searchParams.get('open') === 'conversations', 'la modale ouverte s’écrit dans l’adresse');
      await page.keyboard.press('Escape');
      check(
        await attendre(async () => !(await present(page, '[data-admin-user-panel]'))) && new URL(page.url()).searchParams.get('open') === null,
        'Échap ferme la modale et l’adresse perd `?open=`',
      );
      await page.focus('[data-admin-summary="media"] [data-admin-summary-open]');
      await page.keyboard.press('Enter');
      check(
        await attendre(() => present(page, '[data-collapsible-toggle="admin-media"]')),
        'au clavier (Entrée sur « Ouvrir »), la carte Médias ouvre sa modale',
      );
      await page.waitForTimeout(300);
      await cliche(page, 'fiche-membre-modale-medias');

      for (const [onglet, id] of [
        ['media', 'admin-media'],
        ['conversations', 'admin-conv'],
      ]) {
        await ouvrir(onglet, `[data-collapsible-toggle="${id}"]`);
        const etat = () =>
          page.evaluate(
            (s) => ({
              expanded: document.querySelector(`[data-collapsible-toggle="${s}"]`)?.getAttribute('aria-expanded') ?? null,
              cache: document.getElementById(`${s}-panel`)?.hasAttribute('hidden') ?? null,
              controle: document.querySelector(`[data-collapsible-toggle="${s}"]`)?.getAttribute('aria-controls') ?? null,
            }),
            id,
          );

        const depart = await etat();
        check(depart.expanded === 'true', `« ${id} » : dépliée au départ (aria-expanded=${depart.expanded})`);
        check(depart.controle === `${id}-panel`, `« ${id} » : aria-controls désigne son panneau`);

        await page.click(`[data-collapsible-toggle="${id}"]`);
        await page.waitForTimeout(220);
        const souris = await etat();
        check(souris.expanded === 'false' && souris.cache === true, `« ${id} » : la SOURIS la replie, aria-expanded suit`);

        await page.focus(`[data-collapsible-toggle="${id}"]`);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(220);
        const clavier = await etat();
        check(clavier.expanded === 'true' && clavier.cache === false, `« ${id} » : ENTRÉE la déplie, aria-expanded suit`);

        await page.keyboard.press('Space');
        await page.waitForTimeout(220);
        const espace = await etat();
        check(espace.expanded === 'false', `« ${id} » : ESPACE la replie`);
        if (id === 'admin-conv') await cliche(page, 'fiche-membre-repliee');

        await page.keyboard.press('Enter');
        await page.waitForTimeout(220);
      }
      await ctx.close();
    }

    // ------------------------ 4. la ligne ouvre la modale, sous motif écrit
    console.log('\n4. UNE LIGNE DE CONVERSATION OUVRE LA MODALE, SOUS MOTIF');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page, appels } = ctx;
      await page.goto(`${base}/adm/users/${MEMBRE_ID}?tab=conversations`, { waitUntil: 'load' });
      await attendre(() => present(page, `[data-admin-conversation-open="${CONVERSATION_ID}"]`));
      await page.waitForTimeout(400);

      const avant = appels.filter((a) => a.includes('/messages')).length;
      await page.click(`[data-admin-conversation-open="${CONVERSATION_ID}"]`);
      check(
        await attendre(() => present(page, `[data-admin-conversation-sheet="${CONVERSATION_ID}"]`)),
        'la ligne OUVRE la modale (elle n’est pas inerte)',
      );
      /* La fiche d'un membre monte PLUSIEURS `Sheet` (mot de passe, édition,
       * bannissement, conversation) : `document.querySelector('dialog')` rend
       * le PREMIER du document, pas celui qu'on vient d'ouvrir. Et `showModal()`
       * vit dans un effet — sur un exécuteur lent, l'interroger juste après le
       * clic mesure l'ORDONNANCEMENT, pas le produit. On cherche donc le dialog
       * qui CONTIENT la feuille attendue, et on lui laisse le temps de s'ouvrir.
       *
       * `:modal` est vrai pour `showModal()` et FAUX pour `<dialog open>` : ce
       * témoin est plus strict que `.open`, il ne se contente pas d'un panneau
       * visible qui ne piégerait ni le focus ni Échap. */
      const modaleEstNative = () =>
        page.evaluate((id) => {
          const feuille = document.querySelector(`[data-admin-conversation-sheet="${id}"]`);
          const d = feuille?.closest('dialog') ?? null;
          return d !== null && d.open && d.matches(':modal');
        }, CONVERSATION_ID);
      check(await attendre(modaleEstNative), '`<dialog>` natif, réellement MODAL (showModal)');
      check(await present(page, '[data-admin-reading-gate]'), 'le MOTIF est demandé avant toute lecture');
      await page.waitForTimeout(500);
      check(
        appels.filter((a) => a.includes('/messages')).length === avant,
        'aucune requête de messages n’est partie avant le motif',
      );
      await cliche(page, 'modale-motif-demande');

      await page.fill('[data-admin-reason]', 'Neuf care');
      await page.waitForTimeout(150);
      const neuf = await page.evaluate(() => ({
        longueur: document.querySelector('[data-admin-reason]')?.value.length ?? -1,
        inactif: document.querySelector('[data-admin-reason-submit]')?.disabled ?? null,
      }));
      check(neuf.longueur === 9, `le champ porte bien NEUF caractères (${neuf.longueur})`);
      check(neuf.inactif === true, 'à neuf caractères, le bouton de lecture reste INACTIF');
      await cliche(page, 'modale-motif-neuf-caracteres');

      await page.fill('[data-admin-reason]', 'Signalement #9142 — vérification du fil');
      await page.waitForTimeout(150);
      const dix = await page.evaluate(() => document.querySelector('[data-admin-reason-submit]')?.disabled ?? null);
      check(dix === false, 'à dix caractères et plus, le bouton devient actif');
      await ctx.close();
    }

    // ------------------- 5, 6, 7 : la vraie vue, au prisme du membre, sans trace
    console.log('\n5+6+7. LA VRAIE VUE, AU PRISME DU MEMBRE, SANS TRACE SUR LE DISQUE');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page } = ctx;
      await page.goto(`${base}/adm/users/${MEMBRE_ID}?tab=conversations`, { waitUntil: 'load' });
      await attendre(() => present(page, `[data-admin-conversation-open="${CONVERSATION_ID}"]`));
      await page.waitForTimeout(400);
      await lireLaConversation(page, 'Signalement #9142 — vérification du fil');
      await page.click('[data-admin-reason-submit]');

      check(await attendreLeFil(page), 'la modale rend LE FIL après le motif');
      await page.waitForTimeout(900);
      await cliche(page, 'modale-fil-prisme-membre');

      // 5. LA VRAIE VUE — les rangées du produit, pas des `<li>` à plat.
      const anatomie = await page.evaluate(() => {
        const racine = document.querySelector('[data-admin-reading]');
        const rangees = [...(racine?.querySelectorAll('[data-row]') ?? [])];
        return {
          rangees: rangees.length,
          articles: rangees.filter((r) => r.getAttribute('role') === 'article').length,
          etiquetes: rangees.filter((r) => (r.getAttribute('aria-label') ?? '') !== '').length,
          langues: rangees.map((r) => r.getAttribute('lang')),
          images: racine?.querySelectorAll('img').length ?? 0,
          audios: racine?.querySelectorAll('audio').length ?? 0,
          liPlats: racine === null ? -1 : [...racine.querySelectorAll('li')].filter((li) => li.querySelector('[data-row]') === null).length,
        };
      });
      check(anatomie.rangees >= 2, `la vue rend des rangées du produit (${anatomie.rangees})`);
      check(anatomie.articles === anatomie.rangees, 'chaque rangée est un `role="article"`, pas un `<li>` nu');
      check(anatomie.etiquetes === anatomie.rangees, 'chaque rangée porte son `aria-label` composé');
      check(anatomie.images >= 1, `l’IMAGE du message est rendue (${anatomie.images})`);
      check(anatomie.audios >= 1, `l’AUDIO du message est rendu (${anatomie.audios})`);

      // 6. LE PRISME EST CELUI DU MEMBRE.
      const rendu = await texteDe(page, '[data-admin-reading]');
      const prisme = await texteDe(page, '[data-admin-reading-prism]');
      check(/de\s*›\s*es/.test(prisme), `la bannière ANNONCE le prisme du membre — « ${prisme.trim()} »`);
      check(rendu.includes(TEXTES.espagnol), `le texte SERVI est l’espagnol (rang 2 du membre) — « ${TEXTES.espagnol} »`);
      check(
        !rendu.includes(TEXTES.francais),
        'le français de l’ADMINISTRATEUR n’est PAS servi dans la modale du membre',
      );
      check(!rendu.includes(TEXTES.original), 'l’ORIGINAL anglais n’est pas servi (la descente ne s’arrête pas au rang 1)');
      check(
        anatomie.langues.includes('es'),
        `la rangée DÉCLARE la langue servie pour le lecteur d’écran (${JSON.stringify(anatomie.langues)})`,
      );

      // 7. RIEN SUR LE DISQUE.
      await page.waitForTimeout(2_500);
      const disque = await page.evaluate(() => {
        const entrees = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const clef = localStorage.key(i) ?? '';
          entrees.push({ clef, valeur: localStorage.getItem(clef) ?? '' });
        }
        return entrees;
      });
      const dump = disque.map((e) => `${e.clef}=${e.valeur}`).join('\n');
      check(disque.length > 0, `localStorage est LU depuis la page (${disque.length} clés : ${disque.map((e) => e.clef).join(', ')})`);
      for (const [nom, aiguille] of [
        ['l’espagnol servi', TEXTES.espagnol],
        ['le français', TEXTES.francais],
        ['l’original anglais', TEXTES.original],
        ['le message allemand du membre', 'Alles klar.'],
        ['la clé souveraine', 'admin-souverain'],
      ]) {
        check(!dump.includes(aiguille), `aucune trace de ${nom} dans localStorage`);
      }
      await ctx.close();
    }

    // --------------------------- 6 bis : le CONTRASTE, prisme administrateur
    console.log('\n6 bis. LE CONTRASTE — le MÊME corpus au prisme de l’ADMINISTRATEUR');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page } = ctx;
      /* `?open=reading` : la fiche se lit en cartes (lot Échanges et contenus) ; la lecture
         vit dans la modale de sa carte, que l'adresse ouvre. Sans fiche servie, la
         lecture reste offerte en ligne sous l'avis d'erreur — l'adresse vaut dans les deux cas. */
      await page.goto(`${base}/adm/conversations/${CONVERSATION_ID}?open=reading`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-reading-gate]'));
      await page.fill('[data-admin-reason]', 'Signalement #9142 — lecture de contrôle');
      await page.waitForTimeout(120);
      await page.click('[data-admin-reason-submit]');
      check(await attendreLeFil(page), '`/adm/conversations/:id` rend le fil au prisme de l’administrateur');
      await page.waitForTimeout(700);
      const rendu = await texteDe(page, '[data-admin-reading]');
      check(rendu.includes(TEXTES.francais), 'sans membre administré, c’est le FRANÇAIS de l’administrateur qui est servi');
      check(!rendu.includes(TEXTES.espagnol), 'l’espagnol du membre n’y est PAS — les deux prismes rendent bien deux textes');

      /* ET IL NE PRÉTEND PAS LE CONTRAIRE — constat ajouté par CETTE recette :
         le bandeau annonçait « Lu dans le prisme du membre : fr › en » sur un
         écran qui n'administre AUCUN membre et sert, de son propre
         doc-comment, le prisme de l'administrateur. Une phrase fausse sur la
         langue servie est pire qu'aucune phrase : elle fait prendre sa propre
         traduction pour celle de quelqu'un d'autre. */
      const banniere = await texteDe(page, '[data-admin-reading-prism]');
      check(
        !/prisme du membre/i.test(banniere),
        `le bandeau n’annonce AUCUN prisme de membre là où il n’y en a pas${banniere === '' ? '' : ` — « ${banniere.trim()} »`}`,
      );
      await cliche(page, 'ecran-souverain-prisme-administrateur');
      await ctx.close();
    }

    // ------------------- 8 : LES MÉDIAS, PEINTS ET PROTÉGÉS, DANS LES DEUX SCHÉMAS
    /**
     * #7023 — le constat qui manquait, et qu'aucun témoin `bun test` ne peut
     * rendre : happy-dom ne peint pas. Les sections 5 à 7 comptaient les
     * balises `<img>`/`<audio>` ; une balise n'est pas un pixel.
     *
     * Les DEUX schémas, parce que le voile d'une pièce protégée et le constat
     * d'un contenu retenu sont peints par des tokens (`--accent`,
     * `--color-ios-ink-2`) que le schéma sombre redéfinit — et qu'une
     * protection qu'on ne VOIT pas sur fond sombre est une protection annoncée
     * et non montrée (CLAUDE.md, cycle 124).
     */
    console.log('\n8. LES MÉDIAS DE LA LECTURE SOUVERAINE — PEINTS, ET PROTÉGÉS');
    for (const schema of ['light', 'dark']) {
      const ctx = await openContext(browser, { base, avecAgent: true, schema });
      const { page } = ctx;
      await page.goto(`${base}/adm/conversations/${CONVERSATION_ID}?open=reading`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-reading-gate]'));
      await page.fill('[data-admin-reason]', 'Signalement #9142 — contrôle des pièces');
      await page.waitForTimeout(120);
      await page.click('[data-admin-reason-submit]');
      check(await attendreLeFil(page), `[${schema}] la lecture souveraine rend le fil`);
      await page.waitForTimeout(900);

      await constateLesMedias(page, {
        check,
        schema,
        libre: 'a-image',
        vocal: 'm-traduit',
        protegee: 'm-piece-protegee',
        pieces: 'm-pieces',
        retenue: 'm-protege',
        /* Le prisme de CET écran est celui de l'administrateur (`fr`) : la
           piste attendue est donc la française, et le témoin distingue ainsi
           « la bonne piste » de « l'original servi par défaut ». */
        pisteAttendue: 'AAAAHGZ0eXBNNEEi',
        secrets: SECRETS_DES_PIECES,
      });

      await cliche(page, `medias-souverains-${schema}`, { fullPage: true });
      await ctx.close();
    }

    // ------------------------ 7. le fil se remonte en continu (#11457)
    console.log('\n7. LE FIL SE REMONTE D’UN GESTE — LE PLUS RÉCENT EN BAS, LE PLUS ANCIEN EN HAUT (#11457)');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page, appels } = ctx;
      const lectures = () => appels.filter((a) => a.includes(`/admin/conversations/${CONVERSATION_LONGUE}/messages`));
      const fil = '[data-admin-reading] section';

      /** La géométrie du défileur et la rangée visible la plus haute — ce qu'un saut déplacerait. */
      const geometrie = () =>
        page.evaluate((s) => {
          const el = document.querySelector(s);
          if (el === null) return null;
          const haut = el.getBoundingClientRect().top;
          const rangees = [...el.querySelectorAll('[data-row]')]
            .map((r) => ({ id: r.getAttribute('data-row'), top: r.getBoundingClientRect().top - haut }))
            .filter((r) => r.top >= 0)
            .sort((x, y) => x.top - y.top);
          return { reste: el.scrollHeight - el.scrollTop - el.clientHeight, haute: rangees[0] ?? null, texte: el.textContent ?? '' };
        }, fil);
      /* Remonter comme un lecteur : un geste de molette (il relâche l'ancrage en bas de
         l'ouverture, `useThreadOpenScroll`), puis le haut du fil. */
      const remonter = () =>
        page.evaluate((s) => {
          const el = document.querySelector(s);
          if (el === null) return;
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
          el.scrollTop = 0;
        }, fil);
      /** La rangée `id` est-elle dans la vue du défileur ? */
      const dansLaVue = (id) =>
        page.evaluate(
          ({ s, id: cible }) => {
            const el = document.querySelector(s);
            const rangee = el?.querySelector(`[data-row="${cible}"]`);
            if (el === null || el === undefined || rangee === null || rangee === undefined) return { visible: false, top: null };
            const top = rangee.getBoundingClientRect().top - el.getBoundingClientRect().top;
            return { visible: top >= -1 && top < el.clientHeight, top: Math.round(top) };
          },
          { s: fil, id },
        );

      await page.goto(`${base}/adm/conversations/${CONVERSATION_LONGUE}?open=reading`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-reading-gate]'));
      await page.fill('[data-admin-reason]', 'Signalement #9142 — lecture du fil long');
      await page.click('[data-admin-reason-submit]');
      check(await attendreLeFil(page), 'le fil long se peint après le motif');

      check(await attendre(async () => ((await geometrie())?.reste ?? Infinity) <= 4), 'la lecture s’ouvre EN BAS du fil');
      check((await geometrie())?.texte.includes(`Message n°${FIL_LONG_TAILLE}`) === true, 'le message le plus RÉCENT est à l’écran à l’ouverture');
      check(lectures().length === 1, `une seule page lue à l’ouverture (${lectures().length})`);
      check(!(await present(page, '[data-admin-messages-prev]')) && !(await present(page, '[data-admin-messages-next]')), 'plus aucun bouton Précédent / Suivant');
      await cliche(page, 'fil-long-ouverture', { fullPage: true });

      /* Remonter : la rangée la plus haute AVANT le chargement doit rester à l'écran quand
         la page plus ancienne arrive au-dessus — c'est l'ancre du virtualiseur. */
      /* L'ancre : le plus ANCIEN message de la première page, en haut de la vue une fois
         remonté. Sans l'ancre du virtualiseur, la page qui arrive au-dessus le pousse
         trente rangées plus bas, hors de la vue. */
      const ancre = `m-long-${String(FIL_LONG_TAILLE - 29).padStart(3, '0')}`;
      await remonter();
      check(await attendre(() => lectures().length >= 2), 'remonter en haut demande la page plus ANCIENNE');
      check(lectures()[1]?.includes('offset=30') === true && lectures()[1]?.includes('reason=') === true, 'la page suivante part à l’offset 30, sous le même motif');
      check(await attendre(async () => (await texteDe(page, fil)).includes('Message n°45')), 'les messages plus anciens arrivent');
      const apres = await dansLaVue(ancre);
      check(apres.visible, `la rangée lue avant le chargement reste à l’écran (${ancre} à ${apres.top ?? '?'} px) — aucun saut`);
      await cliche(page, 'fil-long-remonte');

      for (let tour = 0; tour < 4 && lectures().length < 3; tour += 1) {
        const avant = lectures().length;
        await remonter();
        await attendre(() => lectures().length > avant, 1_500);
      }
      check(lectures().length === 3, `trois pages font le tour du fil (${lectures().length})`);
      check(
        await attendre(async () => {
          await remonter();
          return (await texteDe(page, '[data-admin-reading-start]')).includes('Début de la conversation');
        }),
        'remonté jusqu’au bout, le fil dit qu’il commence là',
      );
      check((await texteDe(page, fil)).includes('Message n°1'), 'le premier message de la conversation est atteint');
      check(lectures().length === 3, 'épuisé, le fil ne demande plus rien');
      await cliche(page, 'fil-long-debut');

      await page.click('[data-admin-reading-tab="media"]');
      check(await attendre(() => present(page, '[data-admin-reading-media]')), 'l’onglet Médias s’ouvre');
      const pellicule = () => appels.filter((a) => a.includes(`/admin/conversations/${CONVERSATION_LONGUE}/attachments`));
      check(await attendre(() => pellicule().length === 1), 'la pellicule lit SA route, une fois (#11510)');
      check(pellicule()[0]?.includes('reason=') === true, '… sous le même motif');
      check(lectures().length === 3, '… sans demander une page de messages de plus');
      check(
        await attendre(async () => (await page.locator('[data-media-hub-tile]').count()) === Math.floor(FIL_LONG_TAILLE / 10)),
        `les ${Math.floor(FIL_LONG_TAILLE / 10)} photos transmises sont dans la pellicule`,
      );
      await cliche(page, 'fil-long-medias', { fullPage: true });
      await page.click('[data-media-hub-tile="m-long-040:a-long-40"]');
      check(
        await attendre(async () => (await page.getAttribute('[data-admin-reading-tab="thread"]', 'aria-selected')) === 'true'),
        'toucher une photo ramène au fil',
      );
      check(await attendre(async () => (await dansLaVue('m-long-040')).visible), '… sur le message qui la porte');
      await cliche(page, 'fil-long-retour-au-message');
      await ctx.close();
    }

    // ------------------------ 8. la navigation dit une seule fois où l'on est (#12670)
    console.log('\n8. LA NAVIGATION DIT UNE SEULE FOIS OÙ L’ON EST, ET SE PARCOURT AU CLAVIER (#12670)');
    {
      const ctx = await openContext(browser, { base, avecAgent: true });
      const { page } = ctx;
      const visible = (selecteur) =>
        page.evaluate((s) => {
          const el = document.querySelector(s);
          if (el === null) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        }, selecteur);
      const deborde = () =>
        page.evaluate(() => {
          const main = document.querySelector('#contenu');
          return main === null ? -1 : main.scrollWidth - main.clientWidth;
        });
      // `scrollWidth` ne voit pas ce qui déborde DANS la marge intérieure de
      // `#contenu` (#22164) : l'en-tête et la liste se mesurent contre leur
      // colonne, celle où le titre tient. Le texte réservé aux lecteurs
      // d'écran (1 px) n'a pas de largeur à tenir.
      const horsColonne = (liste) =>
        page.evaluate((sel) => {
          const colonne = document.querySelector('[data-admin-page-header]')?.parentElement?.getBoundingClientRect();
          if (colonne === undefined) return { px: -1, qui: '' };
          const pire = [...document.querySelectorAll(`[data-admin-page-header], [data-admin-page-header] *, ${sel} *`)]
            .map((el) => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 1 && r.height > 1)
            .map(({ el, r }) => ({ el, px: Math.ceil(Math.max(r.right - colonne.right, colonne.left - r.left)) }))
            .reduce((a, b) => (b.px > a.px ? b : a), { el: null, px: 0 });
          const quoi = pire.el === null ? '' : `${pire.el.tagName.toLowerCase()} « ${(pire.el.textContent ?? '').trim().slice(0, 40)} »`;
          return { px: pire.px, qui: quoi };
        }, liste);

      // TÉLÉPHONE (430 px) : la barre nomme le parent, la page ne répète pas le fil.
      await page.goto(`${base}/adm/users/${MEMBRE_ID}`, { waitUntil: 'load' });
      check(await attendre(() => present(page, '[data-admin-fiche] [data-admin-identity]')), 'téléphone : la fiche d’un membre se peint');
      check((await texteDe(page, '[data-admin-page-title]')) === MEMBRE.displayName, `téléphone : le titre est le NOM du membre (« ${await texteDe(page, '[data-admin-page-title]')} »)`);
      check((await texteDe(page, '[data-admin-page-kind]')).includes('Membre'), 'téléphone : son genre passe en surtitre');
      check((await texteDe(page, '[data-admin-back-label]')) === 'Comptes' && (await visible('[data-admin-back]')), 'téléphone : la barre du haut nomme le parent, « ‹ Comptes »');
      check(!(await visible('[data-admin-trail]')), 'téléphone : le fil d’Ariane ne se répète pas dans la page');
      await cliche(page, 'nav-telephone-fiche');

      await page.goto(`${base}/adm/users`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-users-panel]'));
      check(await attendre(async () => (await deborde()) === 0), `téléphone : la liste des comptes tient dans l’écran (débord ${await deborde()} px)`);
      check((await texteDe(page, '[data-admin-back-label]')) === 'Tableau de bord', 'téléphone : depuis une liste, le retour se nomme « Tableau de bord », comme au menu');
      await cliche(page, 'nav-telephone-liste');

      // ZOOM 200 % SUR UN TÉLÉPHONE DE 390 px = 195 px de CSS (#20633) : le
      // titre d'un seul long mot, « Conversations », tient dans sa colonne.
      await page.setViewportSize({ width: 195, height: 844 });
      await page.goto(`${base}/adm/conversations`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-page-title]'));
      // Mesuré sur l'état PEINT de la liste (ici l'erreur, la recette ne sert
      // pas cette adresse) : c'est lui qui élargissait la colonne, pas le
      // premier rendu.
      check(
        await attendre(() => present(page, '[data-admin-list="conversations"] [data-admin-error]')),
        '195 px : la liste des conversations a peint son état',
      );
      const enTete = () =>
        page.evaluate(() => {
          const tete = document.querySelector('[data-admin-page-header]');
          const colonne = tete?.parentElement?.getBoundingClientRect();
          if (tete === null || colonne === undefined) return { titre: '', depasse: -1 };
          const bords = [tete, ...tete.querySelectorAll('*')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1);
          const depasse = Math.max(0, ...bords.map((r) => Math.max(r.right - colonne.right, colonne.left - r.left)));
          return { titre: document.querySelector('[data-admin-page-title]')?.textContent ?? '', depasse: Math.ceil(depasse) };
        });
      const { titre: titreEtroit, depasse } = await enTete();
      check(titreEtroit === 'Conversations', `195 px : la liste des conversations se peint (« ${titreEtroit} »)`);
      check(depasse === 0, `195 px : aucun élément de l’en-tête ne dépasse sa colonne (débord ${depasse} px)`);
      // Et le CONTENU de la liste avec lui (#22164) : la recherche, les
      // sélecteurs et la carte d'erreur sont ceux de toutes les listes.
      check(await attendre(async () => (await deborde()) === 0), `195 px : la liste des conversations, en erreur, tient dans l’écran (débord ${await deborde()} px)`);
      const erreurDepasse = await horsColonne('[data-admin-list="conversations"]');
      check(erreurDepasse.px === 0, `195 px : aucun élément de l’en-tête ni de la liste des conversations ne sort de sa colonne (débord ${erreurDepasse.px} px ${erreurDepasse.qui})`);
      await cliche(page, 'nav-zoom-200-conversations');

      await page.goto(`${base}/adm/users`, { waitUntil: 'load' });
      check(
        await attendre(() => present(page, '[data-admin-users-panel] [data-admin-toolbar] [data-admin-search]')),
        '195 px : la liste des comptes a peint sa barre de recherche',
      );
      check(await attendre(() => present(page, '[data-admin-list="users"] [data-admin-list-range]')), '195 px : la liste des comptes a peint ses rangées');
      check(await attendre(async () => (await deborde()) === 0), `195 px : la liste des comptes, remplie, tient dans l’écran (débord ${await deborde()} px)`);
      const listeDepasse = await horsColonne('[data-admin-users-panel]');
      check(listeDepasse.px === 0, `195 px : aucun élément de l’en-tête ni de la liste des comptes ne sort de sa colonne (débord ${listeDepasse.px} px ${listeDepasse.qui})`);
      await cliche(page, 'nav-zoom-200-comptes');
      await page.setViewportSize(VIEWPORT);

      // BUREAU (1280 px) : le fil dans la page, plus de barre de retour en double.
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${base}/adm/users/${MEMBRE_ID}`, { waitUntil: 'load' });
      await attendre(() => present(page, '[data-admin-fiche] [data-admin-identity]'));
      check(await visible('[data-admin-trail]'), 'bureau : le fil d’Ariane est à l’écran');
      const fil = await page.evaluate(() => [...document.querySelectorAll('[data-admin-trail] li')].map((li) => li.textContent?.trim()));
      check(JSON.stringify(fil) === JSON.stringify(['Personnes', 'Comptes', MEMBRE.displayName]), `bureau : « Personnes › Comptes › ${MEMBRE.displayName} » (${fil.join(' › ')})`);
      check(!(await visible('[data-admin-header]')), 'bureau : aucune barre de retour en double du fil et du menu');
      await cliche(page, 'nav-bureau-fiche');

      await page.click('[data-admin-trail-step="group"] a');
      check(await attendre(async () => new URL(page.url()).searchParams.get('group') === 'people'), 'le maillon « Personnes » mène au tableau de bord, sur ce groupe');
      check(await attendre(() => page.evaluate(() => document.activeElement?.id === 'admin-group-people')), '… et le titre du groupe reçoit le focus');
      check((await texteDe(page, '[data-admin-page-title]')) === 'Tableau de bord', 'le tableau de bord s’appelle comme son entrée de menu');

      await page.keyboard.press('Control+k');
      check(
        await attendre(() => page.evaluate(() => document.activeElement?.matches('[data-admin-sidebar] [data-admin-nav-filter]') === true)),
        'Ctrl+K met le focus dans « Aller à… »',
      );
      await page.keyboard.type('comptes');
      await page.keyboard.press('ArrowDown');
      check(await page.evaluate(() => document.activeElement?.getAttribute('data-admin-nav') === 'users'), '↓ depuis le champ va à la première entrée trouvée');
      await page.keyboard.press('Enter');
      check(await attendre(async () => new URL(page.url()).pathname === '/adm/users'), 'Entrée sur l’entrée l’ouvre');
      await cliche(page, 'nav-bureau-liste');
      await ctx.close();
    }

    console.log('\n9. PRÉCÉDENTS ET SUIVANTS NE SE SÉPARENT JAMAIS — 320, 390, 1280 px, CLAIR ET SOMBRE, FRANÇAIS ET ARABE (#25626)');
    await constateLePager({ browser, base, openContext, check, cliche, attendre, present });
  } finally {
    await browser.close();
    server.close();
  }

  const echecs = constats.filter((c) => !c.ok);
  console.log('');
  if (echecs.length > 0) {
    console.error(`check-admin-souverain : ${echecs.length} échec(s) sur ${constats.length} constats`);
    for (const e of echecs) console.error(`  ✗ ${e.quoi}`);
    process.exit(1);
  }
  console.log(
    `check-admin-souverain : vert — ${constats.length} constats ; tuile Agent sous son droit, deux adresses d’un même écran, ` +
      'sections repliables souris et clavier, modale sous motif, vraie vue au Prisme du MEMBRE, rien sur le disque, et une pagination qui ne se sépare pas.',
  );
}

await main();
