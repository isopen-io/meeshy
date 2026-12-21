#!/usr/bin/env node
/**
 * DES PAIRS D'APPEL QUI ENVOIENT UNE VRAIE VIDÉO, POUR LA RECETTE (#24166).
 *
 * Chaque compte nommé ouvre le web du STAGING dans son propre contexte Chromium,
 * avec la caméra et le micro simulés de Chromium. Le premier peut lancer l'appel,
 * et tous décrochent seuls l'appel qui leur sonne. Un iPhone, un simulateur iOS ou
 * le S8 reçoivent donc un appel 1:1 ou de groupe avec un flux vidéo réel, sans que
 * personne ne tienne un second appareil.
 *
 * C'est l'outil des recettes de #9084, #9085 et #11468 (2026-10), réécrit une fois
 * ici parce qu'il vivait dans le brouillon d'une session et a été perdu.
 * Rien de tout cela n'entre dans une application livrée.
 *
 *   cd apps/web
 *   MEESHY_RECETTE_MDP=… node scripts/recette/appel-pairs.mjs \
 *     --comptes talkiedeux --conversation 6af0bdf3a7ca0d49bb91c78e --appeler video
 *
 * Options :
 *   --comptes a,b,c        comptes staging, un contexte Chromium chacun (obligatoire)
 *   --conversation <id>    conversation ouverte par chacun (obligatoire)
 *   --appeler video|audio  le PREMIER compte lance l'appel ; sans elle, tous attendent
 *   --video <fichier>      flux vidéo simulé (.y4m ou .mjpeg) ; défaut : la mire de Chromium
 *   --duree <s>            durée de vie des pairs (défaut 600), Ctrl-C les arrête
 *   --raccrocher <s>       le premier compte raccroche après <s> secondes
 *   --captures <dossier>   une capture par pair toutes les 15 s
 *   --base <url>           défaut https://staging.meeshy.me ; la production est refusée
 *
 * Mot de passe : MEESHY_RECETTE_MDP, ou MEESHY_RECETTE_MDP_FICHIER (un fichier, droits 600).
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { launchChromium } from '../lib/browser.mjs';

const { values } = parseArgs({
  options: {
    comptes: { type: 'string' },
    conversation: { type: 'string' },
    appeler: { type: 'string' },
    video: { type: 'string' },
    duree: { type: 'string', default: '600' },
    raccrocher: { type: 'string' },
    captures: { type: 'string' },
    base: { type: 'string', default: 'https://staging.meeshy.me' },
  },
});

const fail = (message) => {
  console.error(`appel-pairs : ${message}`);
  process.exit(2);
};

const comptes = (values.comptes ?? '').split(',').map((c) => c.trim()).filter(Boolean);
if (comptes.length === 0) fail('--comptes est obligatoire');
if (!values.conversation) fail('--conversation est obligatoire');
if (values.appeler && !['video', 'audio'].includes(values.appeler)) fail('--appeler vaut video ou audio');
const base = new URL(values.base);
if (base.hostname === 'meeshy.me' || base.hostname === 'www.meeshy.me' || base.hostname === 'gate.meeshy.me') {
  fail('la production est refusée : ces pairs écrivent (appels, journal)');
}

const motDePasse = process.env.MEESHY_RECETTE_MDP
  ?? (process.env.MEESHY_RECETTE_MDP_FICHIER ? (await readFile(process.env.MEESHY_RECETTE_MDP_FICHIER, 'utf8')).trim() : null);
if (!motDePasse) fail('MEESHY_RECETTE_MDP ou MEESHY_RECETTE_MDP_FICHIER est requis');
if (values.captures) await mkdir(values.captures, { recursive: true });

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (compte, message) => console.log(`${stamp()} [${compte}] ${message}`);

const browser = await launchChromium({
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    ...(values.video ? [`--use-file-for-fake-video-capture=${values.video}`] : []),
  ],
});

const seConnecter = async (page, compte) => {
  await page.goto(new URL('/login', base).href, { waitUntil: 'networkidle' });
  await page.locator('input[type=text]').fill(compte);
  await page.locator('input[type=password]').fill(motDePasse);
  await page.getByRole('button', { name: 'Me connecter' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
  await page.goto(new URL(`/c/${values.conversation}`, base).href, { waitUntil: 'networkidle' });
};

/** Les vidéos qui jouent vraiment : une image décodée et un temps qui avance. */
const videosQuiJouent = (page) =>
  page.locator('video').evaluateAll((videos) =>
    videos.filter((v) => v.videoWidth > 0 && !v.paused && v.readyState >= 2).map((v) => `${v.videoWidth}×${v.videoHeight}`));

const pairs = await Promise.all(comptes.map(async (compte) => {
  const context = await browser.newContext({
    permissions: ['camera', 'microphone'],
    locale: 'fr-FR',
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => log(compte, `erreur de page : ${error.message}`));
  await seConnecter(page, compte);
  log(compte, 'connecté, conversation ouverte');
  return { compte, page };
}));

const [appelant] = pairs;
if (values.appeler) {
  await appelant.page.getByRole('button', { name: 'Appeler', exact: true }).click();
  await appelant.page.getByRole('menuitem', { name: values.appeler === 'video' ? 'Appel vidéo' : 'Appel vocal', exact: true }).click();
  log(appelant.compte, `appel ${values.appeler} lancé`);
}

const fin = Date.now() + Number(values.duree) * 1000;
const raccrochage = values.raccrocher ? Date.now() + Number(values.raccrocher) * 1000 : null;
let arret = false;
process.on('SIGINT', () => { arret = true; });

let tour = 0;
const dernierEtat = new Map();
while (!arret && Date.now() < fin) {
  for (const { compte, page } of pairs) {
    const accepter = page.getByRole('button', { name: 'Accepter', exact: true });
    if (await accepter.isVisible().catch(() => false)) {
      await accepter.click().catch(() => {});
      log(compte, 'appel entrant accepté');
    }
    const etat = (await videosQuiJouent(page).catch(() => [])).join(', ') || 'aucune vidéo';
    if (dernierEtat.get(compte) !== etat) {
      dernierEtat.set(compte, etat);
      log(compte, `vidéos qui jouent : ${etat}`);
    }
    if (values.captures && tour % 15 === 0) {
      await page.screenshot({ path: join(values.captures, `${compte}-${stamp().replaceAll(':', '')}.png`) }).catch(() => {});
    }
  }
  if (raccrochage !== null && Date.now() >= raccrochage) {
    await appelant.page.getByRole('button', { name: 'Raccrocher' }).first().click().catch(() => {});
    log(appelant.compte, 'raccroche');
    break;
  }
  tour += 1;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

await browser.close();
log('pairs', 'fermés');
