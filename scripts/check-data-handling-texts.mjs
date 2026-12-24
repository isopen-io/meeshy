#!/usr/bin/env node
// CE QUE MEESHY REÇOIT, GARDE OU DÉTRUIT SE DIT DANS LES CGU, JAMAIS À L'ÉCRAN (#26346).
//
// Directive du porteur, 2026-12-24, écrite dans le `CLAUDE.md` racine (« Critical Rules ») : un écran
// montre le réglage, sa valeur et le résultat du geste ; il n'explique ni ce que Meeshy reçoit, transmet,
// garde ou détruit, ni combien de temps, ni qui peut le lire. Le fait s'écrit une fois, dans les
// conditions d'utilisation et la politique de confidentialité, le même sur les trois plateformes.
//
// La garde lit la valeur FRANÇAISE (la langue source) de chaque texte d'interface :
//   - web : `apps/web/src/lib/interface-catalogs/*fr*.ts` ;
//   - iOS : les deux catalogues de `IOS_CATALOGS` ;
//   - Android : `values-fr/strings*.xml` de chaque module.
// Hors champ, et dit : les pages légales elles-mêmes (`institutional/`, `TermsOfServiceView`,
// `legal.xml`) et les écrans de l'administration (`interface-catalogs/admin/`), qui servent l'équipe.
//
// Un texte qui reste à l'écran s'inscrit dans `KEPT_ON_SCREEN` sous sa raison. Une inscription qui ne sert
// plus (texte retiré ou reformulé) rougit : elle couvrirait le suivant.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IOS_CATALOGS, androidFiles, androidPairs, iosPairs } from './check-verbosity-native.mjs';

export const WEB_CATALOGS = 'apps/web/src/lib/interface-catalogs';

const HANDLES = 'reçoit|reçoive|garde|conserve|stocke|transmet|envoie|détruit|efface|supprime|enregistre|lit|voit|retrouve|sauvegarde|récupère';
const KEPT = '(?:gardé|conservé|stocké|enregistré|sauvegardé|détruit|effacé|supprimé|hébergé|traité|envoyé)e?s?';

/** Les tournures par lesquelles un écran se met à raconter ce que devient une donnée. */
export const TELLS = [
  { why: 'dit ce que Meeshy fait du contenu', pattern: new RegExp(`\\bMeeshy (?:ne |n['’])?(?:(?:le|la|les|en|y|vous|te|nous) |l['’])?(?:${HANDLES})\\b`, 'i') },
  { why: 'dit ce que Meeshy peut lire', pattern: /\bMeeshy (?:ne |n['’])?(?:peut|pourra|pourrait|sait)(?: pas| plus| tout de même)?(?: (?:le|la|les|en|vous|te))? (?:lire|voir|retrouver|récupérer|garder|conserver)\b/i },
  { why: 'dit où une donnée est gardée ou traitée', pattern: /\bsur (?:nos|ses|les|le|un|des) serveurs?\b|\bserveurs? (?:de )?Meeshy\b|\brelais (?:de )?Meeshy\b/i },
  { why: 'dit ce qu’un serveur fait du contenu', pattern: new RegExp(`\\bserveurs?,?(?: qui)? (?:ne |n['’])?(?:(?:le|la|les|en|vous|te) |l['’])?(?:${HANDLES}|connaît|connaissent|lisent|gardent|conservent|voient|peut lire|peuvent (?:les |le |la )?lire)\\b`, 'i') },
  { why: 'dit combien de temps une donnée est gardée', pattern: new RegExp(`\\b${KEPT} (?:pendant|durant|jusqu['’]à|au bout de|après|\\d+ (?:heures?|jours?|semaines?|mois|ans?))\\b`, 'i') },
  { why: "dit ce qui quitte ou non l'appareil", pattern: /\bne quitte(?:nt|ra|ront)? (?:jamais|pas|plus)\b|\brien ne quitte\b|\b(?:jamais|sans être) envoyée?s?(?!\p{L})|\brien n['’]est envoyé(?!\p{L})|\baucune? \p{L}+ n['’]est envoyée?(?!\p{L})/iu },
];

/**
 * Les textes qui RESTENT à l'écran, chacun sous la raison qui l'y garde. Une entrée est `plateforme:clé` ;
 * une étoile finale couvre un panneau dont c'est le sujet même, jamais une commodité d'écriture.
 */
export const KEPT_ON_SCREEN = [
  {
    because: "l'interface dit ce que le chiffrement d'une conversation change (#9228)",
    texts: [
      'web:conversationEncryption.*',
      'web:settings.privacy.encryption.note',
      'web:thread.header.encryption.server',
      'ios:conversation.encryption.*',
      'ios:settings.privacy.encryption.note',
      'android:encryption_*',
      'android:chat_header_encryption_server',
    ],
  },
  {
    because: 'le consentement se demande au moment où il se donne : santé, position, titre écouté, numéro remis à Meta',
    texts: [
      'web:externalInterop.*',
      'web:steps.consent.server',
      'web:unwell.consent.server',
      'ios:circles.ritual.consent.*',
      'ios:dailyActivity.consent.server',
      'android:circles_ritual_consent_*',
      'android:daily_activity_consent_server',
    ],
  },
  {
    because: "un geste irréversible dit sa conséquence avant d'être fait",
    texts: ['web:accountDeletion.guide.*', 'android:call_transcript_delete_confirm_message'],
  },
  {
    because: 'un échec dit ce qui manque et ce qui reste',
    texts: ['android:degraded_mode_body', 'web:stickerPacks.film.refusal.unknownKey'],
  },
  {
    because: 'à trancher par le porteur (#26346) : phrases du chantier de la traduction (#26313)',
    texts: ['web:translation_sheet.privacy.*', 'ios:kit.translation_sheet.privacy_*', 'android:kit_translation_sheet_privacy_*'],
  },
];

const unquote = (raw) => raw.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, ' ').replace(/\\u([0-9a-fA-F]{4})/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));

/** Les paires `{ key, value }` d'un catalogue web : `'clé': 'texte'`, le texte pouvant suivre sur sa propre ligne. */
export const webEntries = (source) =>
  [...source.matchAll(/^[ \t]*(['"])([\w.\-]+)\1:\s*(['"`])((?:\\.|(?!\3)[\s\S])*)\3/gm)].map(([, , key, , raw]) => ({ key, value: unquote(raw) }));

const isFrenchCatalog = (name) => /(?:^|-)fr(?:-[\w-]+)?\.ts$/.test(name) && !name.includes('.test.');

const webPairs = (root) =>
  readdirSync(join(root, WEB_CATALOGS))
    .filter(isFrenchCatalog)
    .sort()
    .flatMap((name) => webEntries(readFileSync(join(root, WEB_CATALOGS, name), 'utf8')).map((entry) => ({ platform: 'web', where: `${WEB_CATALOGS}/${name}`, ...entry })));

/** Tous les textes d'interface en français des trois plateformes, avec l'endroit où les corriger. */
export const interfaceTexts = (root) => [
  ...webPairs(root),
  ...IOS_CATALOGS.flatMap(({ origin, path }) => iosPairs(origin, JSON.parse(readFileSync(join(root, path), 'utf8'))).map(({ key, value }) => ({ platform: 'ios', where: path, key, value }))),
  ...androidPairs(androidFiles(root)).map(({ family, key, value }) => ({ platform: 'android', where: `apps/android/${family.replace('android:', '')}`, key, value })),
];

export const tellOf = (value) => TELLS.find(({ pattern }) => pattern.test(value.replace(/\s/g, ' '))) ?? null;

const covers = (entry, id) => (entry.endsWith('*') ? id.startsWith(entry.slice(0, -1)) : id === entry);

/** `{ told, stale }` : les textes qui racontent le sort d'une donnée, et les inscriptions qui ne couvrent plus rien. */
export const verdict = (texts, kept) => {
  const entries = kept.flatMap(({ texts: list }) => list);
  const telling = texts.map((text) => ({ ...text, id: `${text.platform}:${text.key}`, tell: tellOf(text.value) })).filter(({ tell }) => tell !== null);
  return {
    told: telling.filter(({ id }) => !entries.some((entry) => covers(entry, id))),
    stale: entries.filter((entry) => !telling.some(({ id }) => covers(entry, id))),
  };
};

const main = () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const texts = interfaceTexts(root);
  const { told, stale } = verdict(texts, KEPT_ON_SCREEN);
  for (const { id, value, where, tell } of told) console.error(`ECHEC ${id} ${tell.why}\n      « ${value.replace(/\s+/g, ' ')} »\n      ${where}`);
  for (const entry of stale) console.error(`ECHEC ${entry} : inscription sans objet, à retirer de KEPT_ON_SCREEN (scripts/check-data-handling-texts.mjs)`);
  if (told.length > 0) {
    console.error('\nCe que Meeshy reçoit, garde ou détruit s’écrit dans les conditions d’utilisation des trois plateformes, pas à l’écran :');
    console.error('  apps/web/src/institutional/terms.ts · apps/ios/Meeshy/Features/Settings/Views/TermsOfServiceView.swift · apps/android/feature/settings/src/main/res/values*/legal.xml');
  }
  if (told.length > 0 || stale.length > 0) process.exit(1);
  console.log(`  ok    ${texts.length} textes d'interface lus, aucun ne raconte ce que Meeshy fait d'une donnée hors des ${KEPT_ON_SCREEN.length} raisons inscrites`);
};

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) main();
