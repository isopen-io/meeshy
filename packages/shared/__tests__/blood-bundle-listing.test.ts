/**
 * CE QUE LE CLIENT AFFICHE DE LA LISTE DU SANG, PRÊT À RENDRE (#25220, #20362).
 *
 * La passerelle sert `bloodBundleListing` tel quel ; le client n'y remplit que `{name}`. L'ordre vient
 * de `BLOOD_BUNDLE_GROUPS` et `BLOOD_BUNDLE_UNHELD_TRACES`, la date de la version est écrite en lettres,
 * en UTC, avec des chiffres latins dans les sept langues.
 */
import { describe, expect, it } from 'vitest';
import { BLOOD_BUNDLE_GROUPS, BLOOD_BUNDLE_UNHELD_TRACES, BLOOD_BUNDLE_VERSION } from '../utils/blood-bundle';
import { BLOOD_BUNDLE_LABELS, type BloodBundleLanguage } from '../utils/blood-bundle-labels';
import { bloodBundleListing, servedBloodBundleLanguage, type BloodBundleListing } from '../utils/blood-bundle-listing';
import { CONVERSATION_PREVIEW_LANGUAGES } from '../utils/conversation-preview-strings';

const LANGUAGES: readonly BloodBundleLanguage[] = CONVERSATION_PREVIEW_LANGUAGES;

const VERSION_LINES: Readonly<Record<BloodBundleLanguage, string>> = {
  fr: 'Liste du 21 décembre 2026',
  en: 'List of December 21, 2026',
  es: 'Lista del 21 de diciembre de 2026',
  pt: 'Lista de 21 de dezembro de 2026',
  de: 'Liste vom 21. Dezember 2026',
  it: 'Lista del 21 dicembre 2026',
  ar: 'قائمة 21 ديسمبر 2026',
};

const textsOf = (listing: BloodBundleListing): readonly string[] => [
  listing.title,
  ...listing.groups.flatMap((group) => [group.title, ...group.lines.map((line) => line.text)]),
  listing.ghost.text,
  ...listing.ghost.traces.map((trace) => trace.text),
  ...listing.statements,
  ...(listing.minor === null ? [] : [listing.minor]),
  listing.report, listing.versionLine, listing.terms, listing.privacy, listing.accept, listing.decline,
  listing.reminder, listing.reread, listing.changed,
  listing.catchUp.title, listing.catchUp.body, listing.catchUp.accept,
];

describe('la liste du Sang telle que le client la rend', () => {
  it.each(LANGUAGES)('%s : la version à renvoyer est la version courante, la langue est celle servie', (language) => {
    const listing = bloodBundleListing({ language, readerIsMinor: false });
    expect(listing.version).toBe(BLOOD_BUNDLE_VERSION);
    expect(listing.language).toBe(language);
  });

  it.each(LANGUAGES)('%s : la ligne de version est écrite en toutes lettres', (language) => {
    expect(bloodBundleListing({ language, readerIsMinor: false }).versionLine).toBe(VERSION_LINES[language]);
  });

  it.each(LANGUAGES)('%s : les groupes, leurs lignes et les traces suivent l\'ordre de la liste, jamais un ordre réécrit', (language) => {
    const copy = BLOOD_BUNDLE_LABELS[language];
    const listing = bloodBundleListing({ language, readerIsMinor: false });
    expect(listing.groups).toEqual(BLOOD_BUNDLE_GROUPS.map((group) => ({
      key: group.key,
      title: copy.groups[group.key],
      lines: group.features.map((feature) => ({ feature, text: copy.features[feature as keyof typeof copy.features] })),
    })));
    expect(listing.ghost).toEqual({ text: copy.ghost, traces: BLOOD_BUNDLE_UNHELD_TRACES.map((kind) => ({ kind, text: copy.traces[kind] })) });
    expect(listing.statements).toEqual(copy.statements);
  });

  it.each(LANGUAGES)('%s : chaque libellé vient de la copie, sans retouche', (language) => {
    const copy = BLOOD_BUNDLE_LABELS[language];
    const listing = bloodBundleListing({ language, readerIsMinor: true });
    expect({
      title: listing.title, minor: listing.minor, report: listing.report, terms: listing.terms, privacy: listing.privacy,
      accept: listing.accept, decline: listing.decline, reminder: listing.reminder, reread: listing.reread,
      changed: listing.changed, catchUp: listing.catchUp,
    }).toEqual({
      title: copy.title, minor: copy.minor, report: copy.report, terms: copy.terms, privacy: copy.privacy,
      accept: copy.accept, decline: copy.decline, reminder: copy.reminder, reread: copy.reread,
      changed: copy.changed, catchUp: { title: copy.catchUpTitle, body: copy.catchUpBody, accept: copy.catchUpAccept },
    });
  });

  it.each(LANGUAGES)('%s : plus aucun {date}, et {name} exactement là où la copie le porte', (language) => {
    const listing = bloodBundleListing({ language, readerIsMinor: true });
    const texts = textsOf(listing);
    expect(texts.filter((text) => text.includes('{date}'))).toEqual([]);
    const copy = BLOOD_BUNDLE_LABELS[language];
    const named = [
      copy.title,
      ...BLOOD_BUNDLE_GROUPS.flatMap((group) => group.features.map((feature) => copy.features[feature as keyof typeof copy.features])),
      ...copy.statements,
      copy.accept,
    ].filter((text) => text.includes('{name}'));
    expect(texts.filter((text) => text.includes('{name}'))).toEqual(named);
    expect(listing.title).toContain('{name}');
    expect(listing.accept).toContain('{name}');
  });

  it('la phrase du mineur ne part qu\'à un lecteur mineur', () => {
    expect(bloodBundleListing({ language: 'fr', readerIsMinor: true }).minor).toBe(BLOOD_BUNDLE_LABELS.fr.minor);
    expect(bloodBundleListing({ language: 'fr', readerIsMinor: false }).minor).toBeNull();
  });

  it('une langue hors des sept, ou absente, sert le français', () => {
    expect(bloodBundleListing({ language: 'ja', readerIsMinor: false }).language).toBe('fr');
    expect(bloodBundleListing({ language: null, readerIsMinor: false }).versionLine).toBe(VERSION_LINES.fr);
    expect(bloodBundleListing({ language: 'pt-BR', readerIsMinor: false }).language).toBe('pt');
  });
});

describe('la langue SERVIE, distinguée de l\'absence de langue', () => {
  it('rend la langue des sept que le code désigne, ou null', () => {
    expect(servedBloodBundleLanguage('ar')).toBe('ar');
    expect(servedBloodBundleLanguage('en-US')).toBe('en');
    expect(servedBloodBundleLanguage('FR')).toBe('fr');
    expect(servedBloodBundleLanguage('ja')).toBeNull();
    expect(servedBloodBundleLanguage('')).toBeNull();
    expect(servedBloodBundleLanguage(null)).toBeNull();
    expect(servedBloodBundleLanguage(undefined)).toBeNull();
  });
});
