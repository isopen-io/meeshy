/**
 * LE TEXTE DE LA LISTE DU SANG EST UN, ET LIÉ À SA VERSION (#25220, #20362).
 *
 * La version de la liste est la preuve de ce qui a été montré : le TEXTE montré est donc le même
 * sur les trois clients, et ne change pas sans que la version change. L'empreinte SHA-256 de
 * `BLOOD_BUNDLE_LABELS` est rangée ici, à côté de la version qu'elle scelle.
 *
 * La passerelle sert ce texte dans la langue du lecteur ; les clients le rendent tel quel. Un
 * client ancien montre ainsi toujours la liste courante. Aucun catalogue client ne le recopie,
 * et ce témoin le garde : ni clé `circles.bundle.` (iOS, web), ni clé `circles_bundle_` (Android).
 */
import { createHash } from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  BLOOD_BUNDLE_FEATURES,
  BLOOD_BUNDLE_GROUPS,
  BLOOD_BUNDLE_UNHELD_TRACES,
  BLOOD_BUNDLE_VERSION,
} from '../utils/blood-bundle';
import {
  BLOOD_BUNDLE_LABELS,
  bloodBundleCopy,
  fillBloodBundleText,
  type BloodBundleCopy,
  type BloodBundleLanguage,
} from '../utils/blood-bundle-labels';
import { CONVERSATION_PREVIEW_LANGUAGES } from '../utils/conversation-preview-strings';

/**
 * Le registre des listes servies, en AJOUT SEUL : une version déjà montrée à quelqu'un ne change jamais
 * d'empreinte. Changer le texte, c'est changer `BLOOD_BUNDLE_VERSION` et ajouter sa ligne en dernier.
 * `2026-12-21` a été réécrite avant d'être servie pour la première fois (audit du 2026-12-21).
 */
const PUBLISHED_SEALS: ReadonlyArray<{ readonly version: string; readonly sha256: string }> = [
  { version: '2026-12-21', sha256: '68f2e10441c79887acb7fae229c3d691a8261bb61b790c4cace6a2ea86f6a90a' },
];

const REPO = join(__dirname, '..', '..', '..');
const SERVED_NOT_COPIED = 'ce texte est servi par la passerelle, il ne se recopie dans aucun client';

const LANGUAGES: readonly BloodBundleLanguage[] = CONVERSATION_PREVIEW_LANGUAGES;

const SCALAR_FIELDS = [
  'title', 'ghost', 'minor', 'report', 'version', 'terms', 'privacy', 'accept', 'decline', 'reminder', 'reread',
  'changed', 'catchUpTitle', 'catchUpBody', 'catchUpAccept',
] as const;

const TOKEN = /\{(name|date)\}/g;
const EXPLANATION = /hint|help|description|subtitle|detail|footer|info|explain|caption/i;
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'build', 'dist', '.gradle', '.idea', '.cxx', '.git']);

type Entry = readonly [path: string, value: string];

const entriesOf = (copy: BloodBundleCopy): readonly Entry[] => [
  ...SCALAR_FIELDS.map((field): Entry => [field, copy[field]]),
  ...Object.entries(copy.groups).map(([key, value]): Entry => [`groups.${key}`, value]),
  ...Object.entries(copy.features).map(([key, value]): Entry => [`features.${key}`, value]),
  ...Object.entries(copy.traces).map(([key, value]): Entry => [`traces.${key}`, value]),
  ...copy.statements.map((value, index): Entry => [`statements.${index}`, value]),
];

const tokensOf = (text: string): readonly string[] => [...text.matchAll(TOKEN)].map((match) => match[0]).sort();

const sealOf = (labels: unknown): string => createHash('sha256').update(JSON.stringify(labels)).digest('hex');

const filesUnder = (directory: string, accept: (path: string) => boolean): readonly string[] =>
  readdirSync(directory).flatMap((entry) => {
    if (SKIPPED_DIRECTORIES.has(entry)) return [];
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return filesUnder(path, accept);
    return accept(path) ? [path] : [];
  });

const relative = (path: string): string => path.slice(REPO.length + 1);

describe('le texte de la liste du Sang, dans les sept langues', () => {
  it('couvre les sept langues du produit, sans une de plus', () => {
    expect(Object.keys(BLOOD_BUNDLE_LABELS).sort()).toEqual([...LANGUAGES].sort());
  });

  it.each(LANGUAGES)('%s : porte chaque champ, chaque groupe, chaque fonction, chaque trace, rien de vide ni de trop', (language) => {
    const copy = BLOOD_BUNDLE_LABELS[language];
    expect(Object.keys(copy).sort()).toEqual([...SCALAR_FIELDS, 'groups', 'features', 'traces', 'statements'].sort());
    expect(Object.keys(copy.groups)).toEqual(BLOOD_BUNDLE_GROUPS.map((group) => group.key));
    expect(Object.keys(copy.features)).toEqual([...BLOOD_BUNDLE_FEATURES]);
    expect(Object.keys(copy.traces)).toEqual([...BLOOD_BUNDLE_UNHELD_TRACES]);
    expect(copy.statements).toHaveLength(BLOOD_BUNDLE_LABELS.fr.statements.length);
    for (const [path, value] of entriesOf(copy)) {
      expect(value.trim(), `${language} ${path}`).not.toBe('');
      expect(value, `${language} ${path}`).toBe(value.trim());
    }
  });

  it.each(LANGUAGES)('%s : porte les mêmes jetons que le français, champ par champ, un au plus', (language) => {
    const french = new Map(entriesOf(BLOOD_BUNDLE_LABELS.fr));
    for (const [path, value] of entriesOf(BLOOD_BUNDLE_LABELS[language])) {
      expect(tokensOf(value), `${language} ${path}`).toEqual(tokensOf(french.get(path) ?? ''));
      expect(tokensOf(value).length, `${language} ${path}`).toBeLessThanOrEqual(1);
      expect(value.replace(TOKEN, ''), `${language} ${path}`).not.toMatch(/[{}%]/);
    }
  });

  it('nomme l\'autre là où on lui parle de lui, et date la liste', () => {
    const french = BLOOD_BUNDLE_LABELS.fr;
    expect(tokensOf(french.title)).toEqual(['{name}']);
    expect(tokensOf(french.accept)).toEqual(['{name}']);
    expect(tokensOf(french.version)).toEqual(['{date}']);
  });

  it('dit, dans l\'ordre, la position, l\'indivisible sauf la chute, la santé partagée, la paire protégée, la sortie et ses effets, puis la liberté', () => {
    expect(BLOOD_BUNDLE_LABELS.fr.statements).toEqual([
      'Masquer ta position ne la coupe pas pour {name}.',
      'À part la chute, rien de cette liste ne se coupe pour {name} seul.',
      'Ton malaise et tes pas aussi, si tu as choisi de les partager.',
      "Un mineur avec plus de 5 ans d'écart : chacun garde ses réglages.",
      'Pour arrêter, fais passer {name} en Proche, quand tu veux.',
      "Tout s'arrête aussitôt.",
      '{name} ne reçoit pas de message, mais ne voit plus ta position.',
      "Personne ne doit t'obliger à entrer en Sang.",
    ]);
  });

  it('aucune chaîne française ne dépasse 80 caractères, jetons compris', () => {
    const long = entriesOf(BLOOD_BUNDLE_LABELS.fr).filter(([, value]) => value.length > 80);
    expect(long).toEqual([]);
  });

  it('aucun nom de champ ne se lit comme une explication', () => {
    const names = entriesOf(BLOOD_BUNDLE_LABELS.fr).flatMap(([path]) => path.split('.'));
    expect(names.filter((name) => EXPLANATION.test(name))).toEqual([]);
  });

  it('ne promet rien que le Sang ne tient pas', () => {
    const forbidden: Readonly<Partial<Record<BloodBundleLanguage, readonly RegExp[]>>> = {
      fr: [/te cache/i, /sans qu.on le sache/i, /refusable/i, /se refuse/i, /dans 30 jours/i],
      en: [/hides you/i, /can be declined/i, /without anyone knowing/i, /in 30 days/i],
    };
    for (const [language, patterns] of Object.entries(forbidden)) {
      const text = entriesOf(BLOOD_BUNDLE_LABELS[language as BloodBundleLanguage]).map(([, value]) => value).join('\n');
      for (const pattern of patterns ?? []) expect(text, `${language} ${pattern}`).not.toMatch(pattern);
    }
  });

  it.each(LANGUAGES)('%s : une durée de 30 ne se dit que dans la ligne de l\'historique', (language) => {
    const saying30 = entriesOf(BLOOD_BUNDLE_LABELS[language]).filter(([, value]) => /30/.test(value)).map(([path]) => path);
    expect(saying30).toEqual(['features.location.history']);
  });

  it('la chute ne s\'ouvre que si on l\'a activée et pas refusée à ce Sang, et le fantôme ne cache rien', () => {
    expect(BLOOD_BUNDLE_LABELS.fr.features['health.fall']).toMatch(/si tu l'as activée et ne l'as pas refusée à \{name\}/);
    expect(BLOOD_BUNDLE_LABELS.fr.ghost).toMatch(/mode fantôme ne cache rien/);
    expect(BLOOD_BUNDLE_LABELS.en.ghost).toMatch(/ghost mode hides nothing/);
  });
});

describe('le texte est lié à la version de la liste', () => {
  it('la version courante est la dernière du registre, qui ne fait que croître', () => {
    const versions = PUBLISHED_SEALS.map((seal) => seal.version);
    expect(versions, 'la version de la liste a changé : ajoute sa ligne en DERNIER au registre, sans toucher aux autres').toEqual([...versions].sort());
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions.at(-1)).toBe(BLOOD_BUNDLE_VERSION);
  });

  it('le texte n\'a pas changé sans que la version change', () => {
    expect(sealOf(BLOOD_BUNDLE_LABELS), 'le texte de la liste a changé : change BLOOD_BUNDLE_VERSION et AJOUTE sa ligne au registre ; une version déjà servie ne se réécrit pas').toBe(PUBLISHED_SEALS.at(-1)?.sha256);
  });

  it('un seul mot changé change l\'empreinte', () => {
    const touched = { ...BLOOD_BUNDLE_LABELS, fr: { ...BLOOD_BUNDLE_LABELS.fr, decline: 'Plus tard' } };
    expect(sealOf(touched)).not.toBe(sealOf(BLOOD_BUNDLE_LABELS));
  });
});

describe('la copie servie à un lecteur', () => {
  it('rend la langue demandée, et le français pour une langue inconnue', () => {
    expect(bloodBundleCopy('en')).toBe(BLOOD_BUNDLE_LABELS.en);
    expect(bloodBundleCopy('en-US')).toBe(BLOOD_BUNDLE_LABELS.en);
    expect(bloodBundleCopy('pt-BR')).toBe(BLOOD_BUNDLE_LABELS.pt);
    expect(bloodBundleCopy('xx')).toBe(BLOOD_BUNDLE_LABELS.fr);
    expect(bloodBundleCopy(null)).toBe(BLOOD_BUNDLE_LABELS.fr);
    expect(bloodBundleCopy(undefined)).toBe(BLOOD_BUNDLE_LABELS.fr);
  });

  it('remplace les deux jetons, sans relire ce qu\'il vient d\'écrire', () => {
    expect(fillBloodBundleText('Avec {name}, liste du {date}', { name: 'Léo', date: '21/12/2026' })).toBe('Avec Léo, liste du 21/12/2026');
    expect(fillBloodBundleText('Avec {name}', { name: '{date}', date: 'jamais' })).toBe('Avec {date}');
    expect(fillBloodBundleText('Sans jeton', { name: 'Léo', date: 'x' })).toBe('Sans jeton');
  });
});

const GHOST_SETTING_KEYS = {
  delivery: 'settings.privacy.ghost.delivery',
  read: 'settings.privacy.read_receipts',
  storyView: 'settings.privacy.ghost.story_views',
  conversationPresence: 'settings.privacy.ghost.conversation_presence',
  activity: 'settings.privacy.typing_indicator',
  mediaConsumption: 'settings.privacy.ghost.media_consumption',
} as const;

type IosCatalog = {
  readonly strings: Readonly<Record<string, { readonly localizations?: Readonly<Record<string, { readonly stringUnit?: { readonly value?: string } }>> }>>;
};

describe('les six traces portent les mots des réglages du mode fantôme', () => {
  const catalog = JSON.parse(readFileSync(join(REPO, 'apps/ios/Meeshy/Localizable.xcstrings'), 'utf8')) as IosCatalog;
  const settingWord = (key: string, language: BloodBundleLanguage): string | undefined =>
    catalog.strings[key]?.localizations?.[language === 'pt' ? 'pt-BR' : language]?.stringUnit?.value;

  it.each(LANGUAGES)('%s : chaque trace reprend le libellé du réglage qu\'elle ne retient plus', (language) => {
    const strangers = BLOOD_BUNDLE_UNHELD_TRACES.filter((kind) => {
      const word = settingWord(GHOST_SETTING_KEYS[kind], language);
      return word === undefined || !BLOOD_BUNDLE_LABELS[language].traces[kind].toLowerCase().includes(word.toLowerCase());
    });
    expect(strangers, 'la liste nomme une trace autrement que le réglage : la personne ne reconnaît pas ce qu\'elle a coupé').toEqual([]);
  });
});

describe('aucun client ne recopie le texte', () => {
  it('iOS : Localizable.xcstrings ne porte aucune clé circles.bundle.', () => {
    const catalog = JSON.parse(readFileSync(join(REPO, 'apps/ios/Meeshy/Localizable.xcstrings'), 'utf8')) as { readonly strings: Readonly<Record<string, unknown>> };
    expect(Object.keys(catalog.strings).length, 'le catalogue iOS est lu').toBeGreaterThan(1000);
    expect(Object.keys(catalog.strings).filter((key) => key.startsWith('circles.bundle.')), SERVED_NOT_COPIED).toEqual([]);
  });

  it('Android : aucune ressource values*/ ne porte de clé circles_bundle_', () => {
    const resources = filesUnder(join(REPO, 'apps', 'android'), (path) => /\/res\/values[^/]*\/[^/]+\.xml$/.test(path));
    expect(resources.some((path) => path.endsWith('/values-fr/strings_circles.xml')), 'les ressources Android sont lues').toBe(true);
    const copying = resources.filter((path) => /name="circles_bundle_/.test(readFileSync(path, 'utf8'))).map(relative);
    expect(copying, SERVED_NOT_COPIED).toEqual([]);
  });

  it('web : aucun fichier ne porte de clé circles.bundle. ni ne redéclare le texte', () => {
    const files = filesUnder(join(REPO, 'apps', 'web', 'src'), (path) => /\.(ts|tsx)$/.test(path));
    expect(files.some((path) => path.endsWith('catalog-circles-fr.ts')), 'les catalogues web sont lus').toBe(true);
    const copying = files
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        return source.includes('circles.bundle.') || /BLOOD_BUNDLE_LABELS\s*[:=]/.test(source) || source.includes(BLOOD_BUNDLE_LABELS.fr.ghost);
      })
      .map(relative);
    expect(copying, SERVED_NOT_COPIED).toEqual([]);
  });
});
