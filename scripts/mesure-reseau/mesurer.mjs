#!/usr/bin/env node
/**
 * COMBIEN DE REQUÊTES LE WEB ENVOIE-T-IL ? (#26662) — un parcours réel, une commande, un total par scénario.
 *
 *   MESURE_COMPTE=… MESURE_MOT_DE_PASSE=… node scripts/mesure-reseau/mesurer.mjs
 *     --compte proches      lit MESURE_PROCHES_COMPTE / _MOT_DE_PASSE / _CONVERSATION (un compte qui a un Ami, un Proche et un Sang)
 *     --comparer <dossier>  ajoute l'écart avec une mesure précédente (son `bilan.json`)
 *     --sortie <dossier>    par défaut un dossier temporaire ; rien ne s'écrit dans le dépôt
 *     --captures            une image par scénario (elles montrent le compte : ne pas les publier)
 *   MESURE_URL              le staging par défaut, ou un serveur local ; toute autre adresse est refusée
 *   MESURE_CONVERSATION     la conversation à ouvrir ; sans elle, la première de la liste
 *
 * Auto-test, sans compte ni réseau : `node --test scripts/mesure-reseau/mesure-reseau.test.mjs`
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { launchChromium } from '../../apps/web/scripts/lib/browser.mjs';
import { isEntryPoint } from '../../apps/web/scripts/lib/entry-point.mjs';

import { estLocale, readTarget } from './cible.mjs';
import { depouiller, enTexte } from './depouillement.mjs';
import { expurgeur } from './normaliser.mjs';
import { RYTHMES, scenarios } from './parcours.mjs';
import { relever } from './releve.mjs';

const attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Une cible locale ne laisse rien sortir : aucun nom d'hôte ne s'y résout, celui de la production compris. Sans
 * `--no-proxy-server`, Chromium lirait `HTTPS_PROXY`, et c'est le proxy qui résoudrait à sa place.
 */
const lancement = (cible, proxy) => {
  if (estLocale(cible.base)) return { args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost'] };
  return proxy ? { proxy: { server: proxy } } : {};
};

async function jouer({ browser, cible, rythme, captures, sortie, dire }) {
  const context = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const etat = { segment: 'init', production: undefined };
  const releve = await relever({
    browser, context, page, comptes: [cible.identifiant],
    segment: () => etat.segment,
    surProduction: (hote) => void (etat.production ??= hote),
  });
  const verifier = () => {
    if (etat.production !== undefined) throw new Error(`arrêt : la page a appelé la production (${etat.production})`);
  };
  const joues = [];
  for (const [nom, geste, calme = false] of scenarios({ page, context, cible, rythme, attendre })) {
    etat.segment = nom;
    releve.reveiller();
    await geste();
    const limite = Date.now() + rythme.plafond;
    while (calme && !releve.calme(rythme.calme) && Date.now() < limite) await attendre(50);
    if (captures) await page.screenshot({ path: join(sortie, `${nom}.png`) }).catch(() => undefined);
    verifier();
    joues.push(nom);
    dire(`${nom} : fait`);
  }
  etat.segment = 'fin';
  await attendre(200);
  verifier();
  return { lignes: releve.lignes(), joues };
}

export async function mesurer({ env, profil = 'defaut', sortie, rythme = 'staging', precedente, captures = false, proxy = env.HTTPS_PROXY, dire = console.log }) {
  const cible = readTarget(env, profil);
  const propre = expurgeur([cible.identifiant, cible.motDePasse]);
  const browser = await launchChromium(lancement(cible, proxy));
  try {
    const { lignes, joues } = await jouer({ browser, cible, rythme: RYTHMES[rythme], captures, sortie, dire: (texte) => dire(propre(texte)) });
    const bilan = depouiller(lignes, joues);
    const date = new Date().toISOString();
    const ecrire = (nom, texte) => writeFileSync(join(sortie, nom), propre(texte));
    ecrire('requetes.json', JSON.stringify({ base: cible.base, profil: cible.profil, date, lignes }, null, 1));
    ecrire('bilan.json', JSON.stringify({ base: cible.base, profil: cible.profil, date, ...bilan }, null, 1));
    ecrire('bilan.md', enTexte({ bilan, cible, date, precedente }));
    return bilan;
  } catch (cause) {
    throw new Error(propre(cause instanceof Error ? cause.message : cause));
  } finally {
    await browser.close();
  }
}

async function principal() {
  const { values } = parseArgs({
    options: { compte: { type: 'string' }, comparer: { type: 'string' }, sortie: { type: 'string' }, captures: { type: 'boolean', default: false } },
  });
  const sortie = values.sortie ?? mkdtempSync(join(tmpdir(), 'mesure-reseau-'));
  mkdirSync(sortie, { recursive: true });
  const precedente = values.comparer === undefined ? undefined : JSON.parse(readFileSync(join(values.comparer, 'bilan.json'), 'utf8'));
  await mesurer({ env: process.env, profil: values.compte, sortie, precedente, captures: values.captures });
  console.log(`\n${readFileSync(join(sortie, 'bilan.md'), 'utf8')}\n\nDétail : ${sortie}`);
}

if (isEntryPoint({ moduleUrl: import.meta.url, invokedPath: process.argv[1] })) {
  principal().catch((cause) => {
    console.error(cause instanceof Error ? cause.message : cause);
    process.exit(1);
  });
}
