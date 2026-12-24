#!/usr/bin/env node
// LES CONDITIONS D'UTILISATION DISENT LA MÊME CHOSE SUR LES TROIS PLATEFORMES (#26347).
//
// Ce que Meeshy reçoit, garde ou détruit ne se dit plus à l'écran : il se dit dans les conditions
// (`CLAUDE.md` racine, « Critical Rules »). Le texte vit en trois exemplaires, écrits à la main :
//   - web : `apps/web/src/institutional/terms.ts` (français) ;
//   - iOS : `TermsOfServiceView.swift` (français, anglais) ;
//   - Android : `feature/settings/.../legal.xml` (anglais, français, espagnol, portugais).
// Une phrase corrigée à un seul endroit donnerait à deux personnes deux contrats. La garde compare donc,
// alinéa par alinéa, chaque section qui porte le même titre français sur les trois ; la date affichée et
// la version gravée à l'inscription avancent ensemble.
//
// `ALREADY_APART` : les sections écrites avant la règle, sous un même titre, avec des textes différents.
// La liste ne reçoit rien de neuf, et une section redevenue identique en sort.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PATHS = {
  web: 'apps/web/src/institutional/terms.ts',
  ios: 'apps/ios/Meeshy/Features/Settings/Views/TermsOfServiceView.swift',
  iosCatalog: 'apps/ios/Meeshy/Localizable.xcstrings',
  android: (values) => `apps/android/feature/settings/src/main/res/${values}/legal.xml`,
  androidDate: 'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/legal/LegalDocumentCatalog.kt',
  version: 'packages/shared/types/terms.ts',
};

export const ALREADY_APART = ['Acceptation des conditions', 'Inscription et connexion', 'Services tiers intégrés', 'Modifications des conditions'];

const paragraphs = (text) => text.split('\n\n').map((line) => line.trim());

/** `{ titre: [alinéas] }` des sections de la page web faites de seuls paragraphes. */
export const webSections = (page) =>
  Object.fromEntries(page.sections.filter(({ blocks }) => blocks.every(({ kind }) => kind === 'paragraphes')).map(({ title, blocks }) => [title, blocks.flatMap(({ body }) => body)]));

const unescapeSwift = (raw) => raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');

/** `{ fr: { titre: [alinéas] }, en: … }` des couples `("titre",\n "texte")` d'une vue légale iOS. */
export const iosSections = (source) =>
  Object.fromEntries(
    [...source.matchAll(/^ {8}"(\w{2})": \[\n([\s\S]*?)^ {8}\]/gm)].map(([, language, block]) => [
      language,
      Object.fromEntries([...block.matchAll(/\("((?:\\.|[^"\\])*)",\s*"((?:\\.|[^"\\])*)"\)/g)].map(([, title, content]) => [unescapeSwift(title), paragraphs(unescapeSwift(content))])),
    ]),
  );

const unescapeAndroid = (raw) => raw.replace(/\\n/g, '\n').replace(/\\(['"@?])/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** `[{ key, title, body: [alinéas] }]` des sections `legal_tos_<clé>_title|body` d'un `legal.xml`. */
export const androidSections = (xml) => {
  const strings = Object.fromEntries([...xml.matchAll(/<string name="([^"]+)">([\s\S]*?)<\/string>/g)].map(([, name, value]) => [name, unescapeAndroid(value)]));
  return Object.keys(strings)
    .map((name) => /^legal_tos_(\w+)_title$/.exec(name)?.[1])
    .filter((key) => key !== undefined)
    .map((key) => ({ key, title: strings[`legal_tos_${key}_title`], body: paragraphs(strings[`legal_tos_${key}_body`] ?? '') }));
};

const firstGap = (left, right) => {
  const index = left.findIndex((line, position) => line !== right[position]);
  return index >= 0 ? index : left.length === right.length ? null : left.length;
};

const compare = ({ title, language, left, right, names }) => {
  const gap = firstGap(left, right);
  return gap === null ? [] : [`« ${title} » (${language}), alinéa ${gap + 1} : ${names[0]} et ${names[1]} ne disent pas la même chose\n      ${names[0]} : ${left[gap] ?? '(absent)'}\n      ${names[1]} : ${right[gap] ?? '(absent)'}`];
};

/** Les écarts entre les trois exemplaires ; `apart` porte les sections déjà différentes avant la règle. */
export const textGaps = ({ web, ios, android }, apart = ALREADY_APART) => {
  const shared = android.fr.filter(({ title }) => web[title] !== undefined && ios.fr[title] !== undefined);
  const gapsOf = ({ key, title, body }) => {
    const iosTitles = Object.keys(ios.fr);
    const english = Object.entries(ios.en)[iosTitles.indexOf(title)] ?? ['(absent)', []];
    const of = (language) => android[language].find((section) => section.key === key) ?? { title: '(absent)', body: [] };
    return [
      ...compare({ title, language: 'français', left: web[title], right: ios.fr[title], names: ['le web', 'iOS'] }),
      ...compare({ title, language: 'français', left: web[title], right: body, names: ['le web', 'Android'] }),
      ...compare({ title, language: 'anglais', left: [english[0].toLowerCase(), ...english[1]], right: [of('en').title.toLowerCase(), ...of('en').body], names: ['iOS', 'Android'] }),
      ...['es', 'pt'].filter((language) => of(language).body.length !== web[title].length).map((language) => `« ${title} » (${language}) : ${of(language).body.length} alinéas sur Android pour ${web[title].length} en français`),
    ];
  };
  return {
    compared: shared.map(({ title }) => title).filter((title) => !apart.includes(title)),
    gaps: shared.filter(({ title }) => !apart.includes(title)).flatMap(gapsOf),
    healed: apart.filter((title) => shared.filter((section) => section.title === title).flatMap(gapsOf).length === 0),
  };
};

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « 24 décembre 2026 » → « 2026-12-24 ». */
export const isoDate = (text) => {
  const found = /(\d{1,2})(?:er)? (\p{L}+) (\d{4})/u.exec(text);
  const month = found === null ? -1 : MONTHS.indexOf(found[2].toLowerCase());
  return month < 0 ? null : `${found[3]}-${String(month + 1).padStart(2, '0')}-${found[1].padStart(2, '0')}`;
};

const DATE_CALL = /LAST_UPDATED: LegalDate = LegalDate\(year = (\d{4}), month = (\d{1,2}), day = (\d{1,2})\)/;

/** Chaque endroit où la date du texte est écrite, ramenée à `AAAA-MM-JJ`. */
export const datesOf = ({ version, mention, catalog, androidFr, kotlin }) => {
  const call = DATE_CALL.exec(kotlin);
  return {
    'la version gravée à l’inscription': /CURRENT_TERMS_VERSION = '([\d-]+)'/.exec(version)?.[1] ?? null,
    'la page web': isoDate(mention),
    'l’écran iOS': isoDate(catalog.strings['legal.terms.lastUpdated.fr']?.localizations?.fr?.stringUnit?.value ?? ''),
    'l’écran Android': isoDate(/<string name="legal_last_updated">([^<]+)</.exec(androidFr)?.[1] ?? ''),
    'le catalogue Android': call === null ? null : `${call[1]}-${call[2].padStart(2, '0')}-${call[3].padStart(2, '0')}`,
  };
};

export const read = async (root) => {
  const text = (path) => readFileSync(join(root, path), 'utf8');
  const { PAGE_TERMS } = await import(new URL(PATHS.web, `file://${root.endsWith('/') ? root : `${root}/`}`).href);
  return {
    texts: {
      web: webSections(PAGE_TERMS),
      ios: iosSections(text(PATHS.ios)),
      android: { en: androidSections(text(PATHS.android('values'))), fr: androidSections(text(PATHS.android('values-fr'))), es: androidSections(text(PATHS.android('values-es'))), pt: androidSections(text(PATHS.android('values-pt'))) },
    },
    dates: datesOf({ version: text(PATHS.version), mention: PAGE_TERMS.mention, catalog: JSON.parse(text(PATHS.iosCatalog)), androidFr: text(PATHS.android('values-fr')), kotlin: text(PATHS.androidDate) }),
  };
};

const main = async () => {
  const { texts, dates } = await read(fileURLToPath(new URL('..', import.meta.url)));
  const { compared, gaps, healed } = textGaps(texts);
  for (const gap of gaps) console.error(`ECHEC ${gap}`);
  for (const title of healed) console.error(`ECHEC « ${title} » dit désormais la même chose partout : la retirer d'ALREADY_APART`);
  const days = Object.entries(dates);
  const apart = new Set(days.map(([, day]) => day)).size > 1;
  if (apart) console.error(`ECHEC la date des conditions n'est pas la même partout :\n${days.map(([where, day]) => `      ${day ?? '(illisible)'}  ${where}`).join('\n')}`);
  if (gaps.length > 0 || healed.length > 0 || apart) process.exit(1);
  console.log(`  ok    ${compared.length} sections identiques sur les trois plateformes (${compared.join(', ')}), datées du ${days[0][1]}`);
};

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) await main();
