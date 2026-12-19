import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

/**
 * LE LANCEMENT DE CHROMIUM, ÉCRIT UNE FOIS.
 *
 * Le binaire n'est pas au même endroit partout, et un chemin en dur rend un
 * témoin ininstallable ailleurs que sur la machine qui l'a écrit. Trois
 * sources, dans cet ordre : la variable d'environnement (qui tranche), puis la
 * résolution de Playwright lui-même — celle qui vaut en intégration continue,
 * après `playwright install chromium` —, puis les binaires effectivement
 * présents sur la machine (cache de Playwright, `/opt/pw-browsers`). L'ordre
 * des deux dernières a changé avec #21936, et la raison est sous
 * `chromiumCandidates` : elle fait de la CI un chemin inchangé.
 *
 * POURQUOI CE FICHIER EXISTE. Chaque témoin réécrivait ces trois lignes, et
 * elles avaient déjà divergé : deux portaient la garde `existsSync`, deux
 * codaient un chemin en dur. Le sixième témoin a codé en dur `/opt/pw-browsers/chromium`
 * — juste dans le bac à sable où il est né, faux en CI, et le gate a rendu
 * « Failed to launch chromium because executable doesn't exist ». Un défaut
 * qui ne pouvait PAS se voir localement, puisque le chemin local était bon.
 *
 * C'est la forme la plus banale de la règle du dépôt : une chose écrite à
 * plusieurs endroits finit par être écrite de plusieurs façons, et c'est
 * l'endroit qu'on ne teste pas qui porte la mauvaise.
 */
/**
 * ET LA DEUXIÈME SOURCE SE CONSTATE, ELLE NE S'ÉPINGLE PAS (#21936).
 *
 * Ce module annonçait ci-dessus « le conteneur de développement S'IL PORTE le
 * binaire » et n'en connaissait qu'un chemin figé, `chromium-1194`. Le
 * conteneur porte `chromium-1243`, la version de Playwright du dépôt attend
 * `chromium-1255` : les deux candidats absents, les 81 gardes de navigateur
 * mouraient sur `Executable doesn't exist` avant leur premier témoin, et il
 * fallait DEVINER `CHROMIUM=…` qu'aucun message ne nomme.
 *
 * La leçon 551 avait vu juste sur le LIEU — ce module, partagé — et laissé la
 * FORME intacte : « une seule ligne à corriger le jour où le conteneur change
 * de version ». Un réglage qui demande une correction manuelle le jour d'un
 * changement est un réglage qui sera faux, et faux de façon invisible chez
 * celui qui l'a écrit. On énumère donc ce qui EST là.
 *
 * L'ORDRE PORTE LA SÛRETÉ. `null` d'abord — la résolution de Playwright,
 * celle qui vaut après `playwright install`. C'est exactement le chemin que la
 * CI emprunte déjà, le chemin épinglé étant absent des runners GitHub : les
 * candidats de conteneur ne sont essayés qu'après son échec, qui n'y survient
 * pas. Un numéro de révision n'apparaît plus nulle part ; les deux
 * dispositions de Playwright sont couvertes (`chrome-linux64` pour les
 * révisions récentes, `chrome-linux` pour les anciennes), ce qui manquait à la
 * jumelle de `docs/product/cadres-de-gloire/generateur/lib/launch.mjs`.
 */
const revisionsNewestFirst = (root, prefix) => {
  try {
    return readdirSync(root)
      .filter((entry) => entry.startsWith(prefix))
      .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
  } catch {
    return [];
  }
};

/** Le binaire complet avant la coque sans tête : il sert aussi un lancement avec fenêtre, l'inverse n'est pas vrai. */
const LAYOUTS = [
  ['chromium-', 'chrome-linux64/chrome'],
  ['chromium-', 'chrome-linux/chrome'],
  ['chromium_headless_shell-', 'chrome-headless-shell-linux64/chrome-headless-shell'],
  ['chromium_headless_shell-', 'chrome-linux/headless_shell'],
];

const BROWSER_ROOTS = () =>
  [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    '/opt/pw-browsers',
  ].filter((root) => typeof root === 'string' && root.length > 0);

/**
 * Les chemins à essayer, dans l'ordre. `null` signifie « laisse Playwright
 * résoudre » ; une variable d'environnement tranche et devient le seul
 * candidat, pour qu'un réglage explicite ne soit jamais contourné en silence.
 */
export const chromiumCandidates = () => {
  const forced = process.env.CHROMIUM ?? process.env.PW_CHROMIUM;
  if (forced !== undefined && forced !== '') return [forced];
  const found = BROWSER_ROOTS().flatMap((root) =>
    LAYOUTS.flatMap(([prefix, binary]) =>
      revisionsNewestFirst(root, prefix)
        .map((revision) => join(root, revision, binary))
        .filter((executable) => existsSync(executable)),
    ),
  );
  return [null, ...new Set(found)];
};

/**
 * ET LE DIAGNOSTIC D'UN GATE QUI EXPIRE, ÉCRIT UNE FOIS AUSSI (#6971).
 *
 * Les dix-huit gates de peau collectent tous les erreurs de page
 * (`page.on('pageerror', …)`) et les LISENT tous à la dernière ligne de leur
 * boucle — de 50 à 280 lignes plus loin. Entre les deux, un `waitForSelector`
 * qui expire lève, l'exception saute par-dessus la lecture, remonte au
 * `finally` et tue le processus : le journal d'intégration continue ne montre
 * que « Timeout 10000ms exceeded », et les erreurs de page qui l'EXPLIQUENT
 * sont jetées alors qu'elles étaient en mémoire au moment où elles servaient.
 *
 * Mesuré sur le run `35303238441` : `[data-link-submit]` jamais visible sur
 * `/links/share/new`, et rien pour trancher entre « l'écran a levé » et « le
 * chunk était lent » — le même gate rendant 268 témoins verts en local. Il a
 * fallu remonter trois commits et rejouer le gate pour conclure au flottement.
 *
 * La collecte vit donc ICI, au point d'entrée que les trente-huit gates
 * partagent, et non dans chaque boucle : c'est la règle que ce fichier énonce
 * déjà pour le chemin du binaire — une chose écrite à plusieurs endroits finit
 * par être écrite de plusieurs façons. Chaque page ouverte par un gate est
 * surveillée sans qu'il ait une ligne à changer, et toute sortie par exception
 * imprime l'URL, les erreurs de page et les erreurs de console de CHAQUE page.
 *
 * Le verdict ne change pas : un vrai défaut reste rouge. C'est la CAUSE qui
 * devient lisible.
 */
const watched = [];

/** Surveille une page : son URL, ses erreurs de page, ses erreurs de console. */
export const watchPage = (page) => {
  const entry = { page, errors: [], consoleErrors: [] };
  page.on('pageerror', (error) => entry.errors.push(String(error?.message ?? error)));
  page.on('console', (message) => {
    if (message.type() === 'error') entry.consoleErrors.push(message.text());
  });
  return entry;
};

/**
 * Le rapport des pages surveillées. **Une absence d'erreur est une
 * INFORMATION** — elle dit « l'écran n'a pas levé, cherche ailleurs » — donc
 * elle s'écrit, au lieu de laisser un silence qu'on lira comme un oubli.
 */
export const pageDiagnostics = (entries) => {
  if (entries.length === 0) return '';
  const lines = ['', '  ── diagnostic des pages ouvertes ──'];
  for (const { page, errors, consoleErrors } of entries) {
    let url = 'url indisponible';
    try {
      url = page.url();
    } catch {
      /* la page est déjà fermée : son URL n'est plus interrogeable */
    }
    lines.push(`    page ${url}`);
    if (errors.length === 0) lines.push('      aucune erreur de page');
    else for (const error of errors) lines.push(`      erreur de page · ${error}`);
    for (const text of consoleErrors) lines.push(`      console (erreur) · ${text}`);
  }
  return lines.join('\n');
};

/** Imprime le diagnostic de tout ce qui a été ouvert depuis le lancement. */
export const reportOpenPages = () => {
  const report = pageDiagnostics(watched);
  if (report !== '') console.error(report);
};

/**
 * Enveloppe le navigateur pour que CHAQUE page créée soit surveillée — que le
 * gate passe par `browser.newPage()` ou par `browser.newContext().newPage()`.
 */
const surveil = (target, keys) =>
  new Proxy(target, {
    get(object, key) {
      const value = Reflect.get(object, key, object);
      if (typeof value !== 'function') return value;
      // Les méthodes non interceptées sont LIÉES à la cible : appelées avec le
      // proxy pour `this`, celles de Playwright lèvent sur leurs champs privés
      // (`Cannot read private member #…`) — l'enveloppe casserait `close()`.
      if (!keys.includes(key)) return value.bind(object);
      return async (...args) => {
        const made = await value.apply(object, args);
        // LA LANGUE D'INTERFACE DES GATES (#10645) : la coque suit désormais la langue du navigateur, et le
        // Chromium de Playwright est `en-US`. Ces gates ont été écrits contre l'interface FRANÇAISE — celle que la
        // webapp servait à tous avant #10645, quel que soit le navigateur. Le choix explicite de la langue
        // d'interface (`localStorage`, lu AVANT le navigateur) la leur rend ; le navigateur, lui, reste `en-US`,
        // si bien que les témoins qui comptent sur ses langues (rang des pistes, #check-media) ne bougent pas.
        // Un gate qui pose une `locale` choisit sa langue : rien n'est imposé.
        if (keys.includes('newContext') && (key === 'newPage' || key === 'newContext') && args[0]?.locale === undefined) {
          await made.addInitScript(() => {
            try {
              if (localStorage.getItem('meeshy.interface-language') === null) localStorage.setItem('meeshy.interface-language', 'fr');
            } catch {}
          });
        }
        if (key === 'newPage') {
          watched.push(watchPage(made));
          return made;
        }
        return surveil(made, ['newPage']);
      };
    },
  });

/** `options` passe au lancement (ex. `args` des faux micro et caméra du gate des appels, #8046). */
export const launchChromium = async (options = {}) => {
  // Le premier candidat qui se lance gagne ; si aucun ne se lance, c'est
  // l'erreur du DERNIER qu'on remonte — celle d'un binaire présent mais
  // refusé est plus parlante que « introuvable » sur un chemin deviné.
  let refusal;
  let launched;
  for (const executablePath of chromiumCandidates()) {
    try {
      launched = await chromium.launch({ ...(executablePath === null ? {} : { executablePath }), ...options });
      break;
    } catch (cause) {
      refusal = cause;
    }
  }
  if (launched === undefined) throw refusal;
  const browser = launched;
  for (const signal of ['uncaughtException', 'unhandledRejection']) {
    process.on(signal, (cause) => {
      console.error(`\n  ${signal} : ${cause instanceof Error ? cause.message : String(cause)}`);
      // L'attente qui a expiré, nommée : sans ses lignes de témoin, « Timeout 5000ms exceeded » ne désigne aucune
      // des dizaines d'attentes d'un gate — la CI rendait un rouge qu'on ne pouvait pas localiser.
      const frames = cause instanceof Error ? (cause.stack ?? '').split('\n').filter((line) => line.includes('/scripts/')) : [];
      for (const frame of frames.slice(0, 4)) console.error(`    ${frame.trim()}`);
      reportOpenPages();
      process.exit(1);
    });
  }
  return surveil(browser, ['newPage', 'newContext']);
};
