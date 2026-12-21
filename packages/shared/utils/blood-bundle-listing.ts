/**
 * LA LISTE DU SANG TELLE QUE LE CLIENT L'AFFICHE, PRÊTE À RENDRE (#25220, #20362).
 *
 * La passerelle la sert (`GET /relations/blood-bundle`) ; le client n'y remplit que `{name}` et renvoie
 * `version` telle quelle à l'accord. L'ordre est celui de `BLOOD_BUNDLE_GROUPS` et de
 * `BLOOD_BUNDLE_UNHELD_TRACES` ; `{date}` est la date de la version, en lettres, en UTC, chiffres latins.
 */
import { BLOOD_BUNDLE_GROUPS, BLOOD_BUNDLE_UNHELD_TRACES, BLOOD_BUNDLE_VERSION, type BloodBundleGroupKey } from './blood-bundle.js';
import { BLOOD_BUNDLE_LABELS, fillBloodBundleText, type BloodBundleCopy, type BloodBundleLanguage } from './blood-bundle-labels.js';
import { CONVERSATION_PREVIEW_LANGUAGES } from './conversation-preview-strings.js';
import { normalizeLanguageForDedup } from './language-normalize.js';
import type { RelationFeature } from './relation-levels.js';
import type { TraceKind } from './trace-visibility.js';

export type BloodBundleListingLine = { readonly feature: RelationFeature; readonly text: string };

export type BloodBundleListingGroup = {
  readonly key: BloodBundleGroupKey;
  readonly title: string;
  readonly lines: readonly BloodBundleListingLine[];
};

export type BloodBundleListingTrace = { readonly kind: TraceKind; readonly text: string };

export type BloodBundleListing = {
  readonly version: string;
  readonly language: BloodBundleLanguage;
  readonly title: string;
  readonly groups: readonly BloodBundleListingGroup[];
  readonly ghost: { readonly text: string; readonly traces: readonly BloodBundleListingTrace[] };
  readonly statements: readonly string[];
  readonly minor: string | null;
  readonly report: string;
  readonly versionLine: string;
  readonly terms: string;
  readonly privacy: string;
  readonly accept: string;
  readonly decline: string;
  readonly reminder: string;
  readonly reread: string;
  readonly changed: string;
  readonly catchUp: { readonly title: string; readonly body: string; readonly accept: string };
};

export type BloodBundleListingRequest = {
  readonly language: string | null | undefined;
  readonly readerIsMinor: boolean;
};

const DATE_LOCALES: Readonly<Record<BloodBundleLanguage, string>> = {
  fr: 'fr', en: 'en', es: 'es', pt: 'pt', de: 'de', it: 'it', ar: 'ar-u-nu-latn',
};

/** La langue des sept que `code` désigne, ou `null` : l'absence de langue servie se distingue du français. */
export const servedBloodBundleLanguage = (code: string | null | undefined): BloodBundleLanguage | null => {
  const base = code ? normalizeLanguageForDedup(code).split('-')[0] : undefined;
  return CONVERSATION_PREVIEW_LANGUAGES.find((language) => language === base) ?? null;
};

const versionDate = (language: BloodBundleLanguage): string =>
  new Intl.DateTimeFormat(DATE_LOCALES[language], {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC', numberingSystem: 'latn',
  }).format(new Date(`${BLOOD_BUNDLE_VERSION}T00:00:00.000Z`));

const featureText = (copy: BloodBundleCopy, feature: RelationFeature): string => {
  const features: Readonly<Record<string, string>> = copy.features;
  const text = features[feature];
  if (text === undefined) throw new Error(`blood bundle: no label for ${feature}`);
  return text;
};

export const bloodBundleListing = ({ language, readerIsMinor }: BloodBundleListingRequest): BloodBundleListing => {
  const served = servedBloodBundleLanguage(language) ?? 'fr';
  const copy = BLOOD_BUNDLE_LABELS[served];
  return {
    version: BLOOD_BUNDLE_VERSION,
    language: served,
    title: copy.title,
    groups: BLOOD_BUNDLE_GROUPS.map((group) => ({
      key: group.key,
      title: copy.groups[group.key],
      lines: group.features.map((feature) => ({ feature, text: featureText(copy, feature) })),
    })),
    ghost: { text: copy.ghost, traces: BLOOD_BUNDLE_UNHELD_TRACES.map((kind) => ({ kind, text: copy.traces[kind] })) },
    statements: copy.statements,
    minor: readerIsMinor ? copy.minor : null,
    report: copy.report,
    versionLine: fillBloodBundleText(copy.version, { name: '{name}', date: versionDate(served) }),
    terms: copy.terms,
    privacy: copy.privacy,
    accept: copy.accept,
    decline: copy.decline,
    reminder: copy.reminder,
    reread: copy.reread,
    changed: copy.changed,
    catchUp: { title: copy.catchUpTitle, body: copy.catchUpBody, accept: copy.catchUpAccept },
  };
};
