#!/usr/bin/env node
/**
 * CHAQUE PAGE D'ACCÈS TIENT DANS LA COLONNE CENTRÉE DE LA CONNEXION, SUR
 * TABLETTE COMME SUR ORDINATEUR (#6643).
 *
 * Directive porteur 2026-09-15 : « Les pages doivent être responsives et même
 * sur tablette ou ordinateur avoir le style de la page de connexion (au
 * centre) […] Les pages d'inscription, reset de mot de passe, 2FA, MFA doivent
 * être centrées même hors smartphone ! »
 *
 * CE QU'IL APPELLE « LA COLONNE » — sans lire aucun marqueur posé par le code
 * qu'il juge : le PLUS PETIT ANCÊTRE COMMUN de tout ce qui se lit ou se touche
 * dans l'écran (un nœud texte, un champ, un bouton, un lien), hors de ce qui
 * est `aria-hidden` (le halo d'ambiance) et de ce qui ne mesure qu'un pixel
 * (le texte `sr-only`). Un écran qui s'étale a pour ancêtre commun sa racine
 * pleine largeur ; un écran rangé dans la colonne a la colonne. Un témoin qui
 * chercherait un attribut rougirait sur son absence, pas sur la géométrie.
 *
 * CE QU'IL MESURE, pour chaque page et chaque état d'accès :
 *   1. à 1440 × 900 et 834 × 1194, la colonne est CENTRÉE (écart entre la
 *      marge gauche et la marge droite ≤ 1 px) et PAS PLUS LARGE que celle de
 *      la connexion, mesurée dans la même passe au même gabarit ;
 *   2. à 390 × 844, rien ne change pour le téléphone : la colonne est centrée
 *      et mesure exactement ce qu'elle mesure sur tablette — une borne posée
 *      au seul téléphone (une colonne qui y rétrécit) y rougirait ;
 *   3. aucun gabarit ne défile horizontalement ;
 *   4. la colonne de la connexion elle-même ne dépasse pas `max-w-sm` (384 px)
 *      — sans cette borne absolue, élargir la référence verdirait tout ;
 *   5. chaque ACTION PEINTE de l'écran (bouton ou lien à fond, d'au moins
 *      44 px de haut, posé dans un empilement vertical) prend la largeur de
 *      son conteneur, et son libellé n'en déborde pas (#6679). La vérification
 *      d'e-mail rendait « Vérifier » dans un carré de 56 px au libellé coupé,
 *      sans qu'aucune colonne ne sorte de ses marges : les points 1 à 4 ne
 *      pouvaient pas le voir.
 *
 * LES ÉTATS QUI NE S'ATTEIGNENT QU'APRÈS UNE RÉPONSE DU SERVEUR (second
 * facteur, e-mail envoyé, lien vérifié, mot de passe enregistré) sont servis
 * par des réponses SIMULÉES au niveau du navigateur : aucun gate ne dépend du
 * staging. Toute autre requête sortante est refusée.
 *
 * `CAPTURE_DIR=<dossier>` écrit une capture de chaque état à 1440 × 900, en
 * clair ET en sombre.
 */
import { mkdir } from 'node:fs/promises';
import { join, normalize } from 'node:path';

import { attendColonnePosee, installeMesureColonne, mesureColonne } from './lib/access-column.mjs';
import { FACT_CEILING_MS } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

/** `max-w-sm` de Tailwind : 24rem. */
const COLONNE_CONNEXION_MAX = 384;
const TOLERANCE = 1;
const ORDINATEUR = { width: 1440, height: 900 };
const TABLETTE = { width: 834, height: 1194 };
const TELEPHONE = { width: 390, height: 844 };
const EMAIL = 'ada@meeshy.example';

const DIST = new URL('../dist/', import.meta.url).pathname;
/* Le serveur vit dans `lib/` depuis #6988 : celui qui était écrit ici
   repliait TOUT sur `index.html`, y compris un `/assets/*.js` dont la lecture
   échouait — le navigateur rendait alors « Failed to fetch dynamically imported
   module » pour une panne transitoire, sans aucune trace au journal. */
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });

/**
 * LES RÉPONSES DE LA PASSERELLE, par méthode et chemin. `'suspendue'` retient
 * la requête : l'écran reste dans l'état qui l'attend (« Vérification du
 * lien… »).
 */
const ok = (data) => ({ status: 200, body: { success: true, data } });
const REPONSES = {
  'POST /api/v1/auth/login': ok({
    requires2FA: true,
    twoFactorToken: 'jeton-du-temoin',
    user: { id: '0'.repeat(24), username: 'ada', email: EMAIL, firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada', avatar: null },
    message: 'Code requis',
  }),
  'POST /api/v1/auth/forgot-password': ok({ message: 'ok' }),
  // #10859 : le jeton voyage dans le CORPS (`POST`) ; le `GET` ne sert plus qu'au repli sur une passerelle d'avant.
  // Sans la réponse au `POST`, la requête était avortée (pas un 404) : la page restait sur son erreur réseau et le
  // témoin n'atteignait jamais le formulaire.
  'POST /api/v1/auth/reset-password/verify-token': ok({ valid: true }),
  'GET /api/v1/auth/reset-password/verify-token': ok({ valid: true }),
  'POST /api/v1/auth/reset-password': ok({ message: 'ok' }),
  'POST /api/v1/auth/magic-link/request': ok({ expiresInSeconds: 600 }),
  'POST /api/v1/auth/magic-link/validate': 'suspendue',
  'POST /api/v1/auth/verify-email': ok({ message: 'ok' }),
};

const remplit = async (page, champs) => {
  for (const [selecteur, valeur] of champs) await page.fill(selecteur, valeur);
};
const envoie = (page) => page.click('button[type="submit"]');

/**
 * LES PAGES ET ÉTATS D'ACCÈS. `pret` dit que l'écran est rendu ; `geste` mène
 * à l'état mesuré ; `fin` (sélecteur) ou `disparait` dit qu'il est atteint.
 * Aucun libellé n'y sert de repère : le vocabulaire change dans ce même lot.
 */
const REFERENCE = { nom: 'connexion', chemin: '/login', pret: '#login-username' };
const ETATS = [
  REFERENCE,
  /* `?methode=password` : un lien d'avant #23997, accepté, qui ouvre le MÊME écran. */
  { nom: 'connexion — ancien lien `?methode=password`', chemin: '/login?methode=password', pret: '#login-username' },
  {
    nom: 'connexion — code par e-mail, saisi sur place',
    chemin: '/login',
    pret: '#login-username',
    geste: async (page) => {
      await remplit(page, [['#login-username', EMAIL]]);
      await envoie(page);
    },
    fin: '[role="timer"]',
  },
  {
    nom: 'connexion — double authentification',
    chemin: '/login',
    pret: '#login-username',
    geste: async (page) => {
      await remplit(page, [['#login-username', 'ada'], ['#login-password', 'secret-du-temoin']]);
      await envoie(page);
    },
    fin: '#login-2fa-code',
  },
  /* Les comptes de l'appareil REMPLACENT le formulaire (#25365) : un nom long
     ne doit ni élargir la colonne ni faire défiler la page. */
  {
    nom: 'connexion — comptes de l’appareil',
    chemin: '/login',
    stockage: {
      'meeshy.accounts': JSON.stringify({
        accounts: [
          { user: { id: 'a'.repeat(24), username: 'grace_hopper_de_la_marine', displayName: 'Grace Hopper de la Marine des États-Unis' }, keepsSession: false, lastActiveAt: 2, session: null },
          { user: { id: 'b'.repeat(24), username: 'ada', displayName: 'Ada Lovelace' }, keepsSession: false, lastActiveAt: 1, session: null },
        ],
      }),
    },
    pret: '[data-device-accounts]',
    /* La colonne peut rester centrée pendant que ses lignes la DÉBORDENT,
       rognées par la colonne : le ⋯ de chaque ligne doit rester dans la liste. */
    verifie: (page) =>
      page.evaluate(() => {
        const liste = document.querySelector('[data-device-accounts]')?.getBoundingClientRect();
        if (liste === undefined) return 'la liste des comptes est absente';
        const sorties = [...document.querySelectorAll('[data-device-account-more]')].filter((bouton) => {
          const r = bouton.getBoundingClientRect();
          return r.right > liste.right + 1 || r.left < liste.left - 1 || r.right > window.innerWidth;
        });
        return sorties.length === 0 ? null : `${sorties.length} bouton(s) ⋯ hors de la liste (${Math.round(liste.width)} px) : une ligne déborde de la colonne`;
      }),
  },
  { nom: 'accueil', chemin: '/welcome', pret: 'a[href="/signup"]' },
  { nom: 'inscription', chemin: '/signup', pret: '#signup-phone' },
  {
    nom: 'inscription — dépliée',
    chemin: '/signup',
    pret: '#signup-phone',
    /* Le numéro fait paraître l'adresse, l'adresse les deux puces ; la puce
       `@pseudo` déplie le nom affiché, le pseudo et le mot de passe (D-252,
       #23998) : c'est l'état le plus long de la page. */
    geste: async (page) => {
      await remplit(page, [['#signup-phone', '0612345678']]);
      await remplit(page, [['#signup-email', EMAIL]]);
      await page.click('[data-signup-chip="identity"]');
    },
    fin: '#signup-password',
  },
  { nom: 'mot de passe oublié', chemin: '/forgot-password', pret: '#forgot-email' },
  {
    nom: 'mot de passe oublié — e-mail envoyé',
    chemin: '/forgot-password',
    pret: '#forgot-email',
    geste: async (page) => {
      await remplit(page, [['#forgot-email', EMAIL]]);
      await envoie(page);
    },
    disparait: '#forgot-email',
  },
  { nom: 'nouveau mot de passe — saisie', chemin: '/reset-password?token=jeton-du-temoin', pret: '#reset-password' },
  {
    nom: 'nouveau mot de passe — enregistré',
    chemin: '/reset-password?token=jeton-du-temoin',
    pret: '#reset-password',
    geste: async (page) => {
      await remplit(page, [['#reset-password', 'Sup3r!Secret1'], ['#reset-password-confirm', 'Sup3r!Secret1']]);
      await envoie(page);
    },
    fin: '[role="status"]',
  },
  { nom: 'nouveau mot de passe — lien invalide', chemin: '/reset-password', pret: 'a[href="/forgot-password"]' },
  { nom: 'lien par e-mail — demande', chemin: '/auth/magic-link', pret: '#magic-link-email' },
  {
    nom: 'lien par e-mail — envoyé',
    chemin: '/auth/magic-link',
    pret: '#magic-link-email',
    geste: async (page) => {
      await remplit(page, [['#magic-link-email', EMAIL]]);
      await envoie(page);
    },
    fin: '[role="timer"]',
  },
  { nom: 'lien par e-mail — validation en cours', chemin: '/auth/magic-link?token=jeton-du-temoin', pret: '[aria-busy="true"]' },
  { nom: 'lien par e-mail — lien invalide', chemin: '/auth/magic-link/validate', pret: 'a[href="/auth/magic-link"]' },
  { nom: 'vérification d’e-mail — code', chemin: `/auth/verify-email?email=${encodeURIComponent(EMAIL)}`, pret: '#verify-email-code' },
  {
    nom: 'vérification d’e-mail — vérifiée',
    chemin: `/auth/verify-email?email=${encodeURIComponent(EMAIL)}`,
    pret: '#verify-email-code',
    geste: async (page) => {
      await remplit(page, [['#verify-email-code', '123456']]);
    },
    fin: '[role="status"]',
  },
  { nom: 'vérification d’e-mail — sans adresse', chemin: '/auth/verify-email', pret: 'a[href="/login"]' },
];

const browser = await launchChromium();
const failures = [];
const constate = (vrai, quoi) => {
  if (!vrai) failures.push(quoi);
};

const cors = (request) => ({
  'access-control-allow-origin': request.headers().origin ?? '*',
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? 'content-type, authorization',
});

const ouvre = async (etat, viewport, scheme) => {
  const context = await browser.newContext({ viewport, colorScheme: scheme });
  const retenues = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === BASE) return route.continue();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) });
    const reponse = REPONSES[`${request.method()} ${url.pathname}`];
    if (reponse === undefined) return route.abort();
    if (reponse === 'suspendue') {
      retenues.push(route);
      return undefined;
    }
    return route.fulfill({
      status: reponse.status,
      contentType: 'application/json',
      headers: cors(request),
      body: JSON.stringify(reponse.body),
    });
  });
  if (etat.stockage !== undefined) {
    await context.addInitScript((entrees) => {
      for (const [cle, valeur] of Object.entries(entrees)) localStorage.setItem(cle, valeur);
    }, etat.stockage);
  }
  const page = await context.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  const ferme = async () => {
    await Promise.all(retenues.map((route) => route.abort().catch(() => undefined)));
    await context.close();
  };

  await page.goto(`${BASE}${etat.chemin}`, { waitUntil: 'load' });
  await installeMesureColonne(page);
  const pret = await page.waitForSelector(etat.pret, { timeout: 8_000 }).then(() => true, () => false);
  if (!pret) return { page, ferme, atteint: false, erreurs };
  if (etat.geste !== undefined) await etat.geste(page);
  const atteint =
    etat.fin !== undefined
      ? await page.waitForSelector(etat.fin, { timeout: 8_000 }).then(() => true, () => false)
      : etat.disparait !== undefined
        ? await page.waitForSelector(etat.disparait, { state: 'detached', timeout: 8_000 }).then(() => true, () => false)
        : true;
  /* Les barreaux de l'inscription et les états qui paraissent s'ANIMENT
     (ressort de `RungReveal`) : la géométrie se lit une fois POSÉE — du
     contenu perceptible, deux sondages de suite à la même place — jamais
     après un délai au jugé (#22786). */
  const posee = atteint ? await attendColonnePosee(page) : false;
  return { page, ferme, atteint, posee, erreurs };
};

const slug = (nom) =>
  nom
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const bilan = [];
/** La largeur de chaque colonne à 834 × 1194 — le téléphone doit recevoir la
 * MÊME : c'est ce que « rien ne change à 390 » veut dire pour une colonne
 * bornée à 384 px, et ce qui rougirait sur une borne posée au seul téléphone. */
const largeurTablette = new Map();

for (const viewport of [ORDINATEUR, TABLETTE, TELEPHONE]) {
  const gabarit = `${viewport.width}×${viewport.height}`;
  const estTelephone = viewport === TELEPHONE;
  const capture = CAPTURE_DIR !== null && viewport === ORDINATEUR;
  const schemes = capture ? ['light', 'dark'] : ['light'];
  let reference = null;

  for (const etat of ETATS) {
    for (const scheme of schemes) {
      const tag = `${etat.nom} @ ${gabarit}`;
      const { page, ferme, atteint, posee, erreurs } = await ouvre(etat, viewport, scheme);
      if (!atteint) {
        if (scheme === 'light') constate(false, `${tag} : l'état n'est pas atteint (${etat.fin ?? etat.disparait ?? etat.pret}) — le témoin ne mesure rien`);
        await ferme();
        continue;
      }
      if (!posee) {
        /* Le fait ATTENDU n'est pas arrivé : le dire, plutôt que de mesurer un
           instant et d'accuser la géométrie de ce que la machine n'a pas fini. */
        if (scheme === 'light') constate(false, `${tag} : le contenu de l'état n'est jamais posé (aucune géométrie stable en ${FACT_CEILING_MS / 1000} s)`);
        await ferme();
        continue;
      }
      if (capture) await page.screenshot({ path: join(CAPTURE_DIR, `${slug(etat.nom)}.${scheme}.${viewport.width}x${viewport.height}.png`) });
      if (scheme !== 'light') {
        await ferme();
        continue;
      }

      const verdict = etat.verifie === undefined ? null : await etat.verifie(page);
      constate(verdict === null, `${tag} : ${verdict}`);
      const m = await mesureColonne(page);
      await ferme();
      constate(erreurs.length === 0, `${tag} : erreur de page — ${erreurs.join(' | ')}`);
      if (m === null || m.perceptibles === 0) {
        constate(false, `${tag} : aucun contenu perceptible trouvé — le témoin ne mesure rien`);
        continue;
      }
      if (etat === REFERENCE) {
        reference = m;
        constate(
          m.largeur <= Math.min(COLONNE_CONNEXION_MAX, viewport.width) + TOLERANCE,
          `${tag} : la colonne de la connexion mesure ${m.largeur.toFixed(1)} px, au-delà de max-w-sm (${COLONNE_CONNEXION_MAX})`,
        );
      }
      const ecart = Math.abs(m.gauche - m.droite);
      bilan.push({ etat: etat.nom, gabarit, largeur: Math.round(m.largeur), gauche: Math.round(m.gauche), droite: Math.round(m.droite) });
      constate(m.debord <= 0, `${tag} : la page défile horizontalement (${m.debord} px de trop)`);
      for (const a of m.actions) {
        constate(a.debordLibelle <= TOLERANCE, `${tag} : le libellé « ${a.libelle} » déborde de son bouton de ${a.debordLibelle} px`);
        constate(
          a.conteneur - a.largeur <= TOLERANCE,
          `${tag} : « ${a.libelle} » mesure ${a.largeur.toFixed(1)} px dans un conteneur de ${a.conteneur.toFixed(1)} px — l'action ne prend pas la largeur de sa colonne`,
        );
      }
      constate(
        ecart <= TOLERANCE,
        `${tag} : la colonne n'est pas centrée — marge gauche ${m.gauche.toFixed(1)} px, droite ${m.droite.toFixed(1)} px (${m.element})`,
      );
      if (viewport === TABLETTE) largeurTablette.set(etat.nom, m.largeur);
      if (reference === null) continue;
      if (estTelephone) {
        const tablette = largeurTablette.get(etat.nom);
        constate(
          tablette !== undefined && Math.abs(m.largeur - tablette) <= TOLERANCE,
          `${tag} : sur téléphone la colonne mesure ${m.largeur.toFixed(1)} px, sur tablette ${tablette?.toFixed(1) ?? '—'} — ` +
            `le téléphone ne reçoit pas la même colonne (${m.element})`,
        );
      } else {
        constate(
          m.largeur <= reference.largeur + TOLERANCE,
          `${tag} : la colonne s'étale sur ${m.largeur.toFixed(1)} px, plus large que celle de la connexion (${reference.largeur.toFixed(1)}) (${m.element})`,
        );
      }
    }
  }
}

await browser.close();
served.close();

const largeurDe = new Map();
for (const ligne of bilan) {
  const cle = ligne.etat;
  largeurDe.set(cle, [...(largeurDe.get(cle) ?? []), `${ligne.gabarit} ${ligne.largeur} px (${ligne.gauche}/${ligne.droite})`]);
}
console.log('\n  colonne mesurée — largeur (marge gauche/droite)');
for (const [etat, mesures] of largeurDe) console.log(`    ${etat.padEnd(42)} ${mesures.join(' · ')}`);

if (failures.length > 0) {
  console.error(`\ncheck-access-column : ${failures.length} échec(s)`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `\ncheck-access-column : vert — ${ETATS.length} états d'accès × 3 gabarits, chaque colonne centrée et pas plus large que celle de la connexion.\n`,
);
