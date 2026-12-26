/**
 * #22905 — RIEN DES RÉPONSES SUGGÉRÉES NE QUITTE L'APPAREIL.
 *
 * Le porteur a tranché : un modèle LOCAL uniquement. Le contexte d'une suggestion
 * contient des messages protégés une fois ouverts (vue unique, flouté, éphémère,
 * déchiffré) ; il n'a donc le droit d'atteindre ni le réseau, ni un stockage
 * durable, ni un journal, ni un service d'IA distant. Aucun réglage ne l'ouvre.
 *
 * La garde DÉRIVE ses fichiers par leur chemin (tout source de production dont le
 * chemin nomme les réponses suggérées, sur les quatre racines), si bien qu'un
 * fichier neuf y entre seul ; elle refuse, par plateforme, les identifiants qui
 * portent une sortie. Un faux positif se corrige en renommant, jamais en
 * exemptant : le module des suggestions n'a aucune raison de citer ces mots.
 *
 * Sur le web, la garde lit les DÉCLARATIONS d'import, pas les lignes : un import
 * de types seulement s'efface à la compilation et ne transporte rien. Un import de
 * valeur depuis `@/lib/api/` est refusé, sauf depuis un module déclaré PUR dans
 * `PURE_WEB_API_MODULES`. Il est pur parce que la garde le vérifie elle-même : il
 * n'importe ni le réseau ni un autre module de `@/lib/api/` qui ne serait pas pur.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

const NAMES_THE_FEATURE = /suggested-?replies|suggestedreplies|SuggestedReply|SuggestedReplies/;

type Platform = {
  readonly id: string;
  readonly roots: readonly string[];
  readonly extensions: readonly string[];
  readonly isProduction: (path: string) => boolean;
  readonly forbidden: readonly (readonly [RegExp, string])[];
  readonly forbiddenImports?: (source: string) => readonly string[];
};

/**
 * Les modules de `@/lib/api/` qui ne parlent pas au réseau. `prism` est la descente
 * du Prisme qui sert la bulle : le contexte d'une suggestion DOIT en passer par lui,
 * sans quoi il lirait une autre version du message que celle que la personne voit.
 */
const PURE_WEB_API_MODULES: Readonly<Record<string, string>> = {
  prism: 'la descente du Prisme : le texte et la transcription que la bulle sert',
};

const IMPORT_DECLARATION = /^\s*import\s+(type\s+)?([^'";]*?)\s*from\s+['"]([^'"]+)['"]/gm;

const NETWORK_MODULE = /^@\/lib\/(?:api|socket|analytics|telemetry)(?:\/|$)/;

const webApiModule = (specifier: string): string | null => /^@\/lib\/api\/([^/]+)$/.exec(specifier)?.[1] ?? null;

const webImportsOut = (source: string): readonly string[] =>
  [...source.matchAll(IMPORT_DECLARATION)].flatMap(([declaration, typeOnly, , specifier]) => {
    if (typeOnly !== undefined || specifier === undefined || !NETWORK_MODULE.test(specifier)) return [];
    const module = webApiModule(specifier);
    return module !== null && module in PURE_WEB_API_MODULES ? [] : [declaration.trim().replace(/\s+/g, ' ')];
  });

const AI_SERVICES: readonly [RegExp, string] = [
  /generativelanguage|openai|anthropic|vertexai|firebase[./-]?ai|FirebaseAI|GoogleGenerativeAI|PrivateCloudCompute/i,
  'un service d’IA distant',
];

const PLATFORMS: readonly Platform[] = [
  {
    id: 'web',
    roots: ['apps/web/src'],
    extensions: ['.ts', '.tsx'],
    isProduction: (path) => !/\.test\.tsx?$/.test(path) && !path.includes('/test-support/'),
    forbidden: [
      [/\bfetch\s*\(/, 'le réseau (fetch)'],
      [/XMLHttpRequest|new\s+WebSocket|sendBeacon|EventSource/, 'le réseau'],
      [
        /\bimport\s*\(\s*['"]@\/lib\/(?:api|socket|analytics|telemetry)\b|^\s*import\s+['"]@\/lib\/(?:api|socket|analytics|telemetry)\b/,
        'un client réseau ou de mesure chargé à part',
      ],
      [/\b(?:localStorage|sessionStorage|indexedDB|caches\.open)\b/, 'un stockage durable'],
      [/\bconsole\.(?:log|info|warn|error|debug)\b/, 'un journal'],
      AI_SERVICES,
    ],
    forbiddenImports: webImportsOut,
  },
  {
    id: 'ios',
    roots: ['apps/ios/Meeshy', 'packages/MeeshySDK/Sources'],
    extensions: ['.swift'],
    isProduction: () => true,
    forbidden: [
      [/\bURLSession\b|\bAPIClient\b|\bSocket\w*Manager\b/, 'le réseau'],
      [/\bUserDefaults\b|\bFileManager\b|\bCacheCoordinator\b|\bGRDB\b|\bSQLite\b|\bNSUbiquitousKeyValueStore\b/, 'un stockage durable'],
      [/\bos_log\b|\bLogger\s*\(|\bprint\s*\(|\bNSLog\b|\bdebugPrint\b/, 'un journal'],
      [/\bAnalytics\b|\bCrashlytics\b|\bSentry\b|\bTelemetry\b/, 'une mesure ou un rapport de plantage'],
      AI_SERVICES,
    ],
  },
  {
    id: 'android',
    roots: ['apps/android'],
    extensions: ['.kt'],
    isProduction: (path) => path.includes('/src/main/'),
    forbidden: [
      [/\bOkHttp|\bRetrofit\b|HttpURLConnection|\bSocketManager\b|\bMeeshyApi\b|\bApiService\b/, 'le réseau'],
      [/\bSharedPreferences\b|\bDataStore\b|@Dao\b|@Entity\b|\bRoomDatabase\b/, 'un stockage durable'],
      [/\bLog\.[vdiwe]\s*\(|\bTimber\b|\bprintln\s*\(/, 'un journal'],
      [/FirebaseAnalytics|Crashlytics|\bSentry\b|\bTelemetry\b/, 'une mesure ou un rapport de plantage'],
      AI_SERVICES,
    ],
  },
];

const walk = (root: string): readonly string[] => {
  const absolute = join(REPO, root);
  const entries = readdirSync(absolute, { recursive: true, encoding: 'utf8' });
  return entries
    .filter((entry) => !entry.split('/').some((part) => part === 'build' || part === 'node_modules' || part.startsWith('.')))
    .map((entry) => join(absolute, entry))
    .filter((path) => statSync(path).isFile());
};

const featureFiles = (platform: Platform): readonly string[] =>
  platform.roots
    .flatMap(walk)
    .map((path) => relative(REPO, path))
    .filter((path) => NAMES_THE_FEATURE.test(path))
    .filter((path) => platform.extensions.some((extension) => path.endsWith(extension)))
    .filter(platform.isProduction)
    .sort();

const violations = (platform: Platform, files: readonly string[]): readonly string[] =>
  files.flatMap((path) => {
    const source = readFileSync(join(REPO, path), 'utf8');
    const byLine = source.split('\n').flatMap((line, index) =>
      platform.forbidden.flatMap(([pattern, what]) =>
        pattern.test(line) ? [`${path}:${index + 1} — ${what} : ${line.trim()}`] : [],
      ),
    );
    const byImport = (platform.forbiddenImports?.(source) ?? []).map(
      (declaration) => `${path} — un client réseau ou de mesure : ${declaration}`,
    );
    return [...byLine, ...byImport];
  });

describe('#22905 — rien des réponses suggérées ne quitte l’appareil', () => {
  it.each(PLATFORMS.map((platform) => [platform.id, platform] as const))(
    '%s : aucun fichier des suggestions ne cite le réseau, un stockage durable, un journal ou une IA distante',
    (_, platform) => {
      const files = featureFiles(platform);
      expect(files.length, `${platform.id} : la garde ne lit aucun fichier — elle ne garde rien`).toBeGreaterThan(0);
      expect(violations(platform, files)).toEqual([]);
    },
  );

  it('la garde voit chaque couche : les lois du SDK, l’orchestration iOS, le web, :core:model et l’écran Android', () => {
    const everything = PLATFORMS.flatMap(featureFiles);
    const layers = {
      sdk: everything.some((path) => path.startsWith('packages/MeeshySDK/Sources/')),
      iosApp: everything.some((path) => path.startsWith('apps/ios/Meeshy/')),
      web: everything.some((path) => path.startsWith('apps/web/src/')),
      androidModel: everything.some((path) => path.startsWith('apps/android/core/model/')),
      androidScreen: everything.some((path) => path.startsWith('apps/android/feature/')),
    };
    expect(layers).toEqual({ sdk: true, iosApp: true, web: true, androidModel: true, androidScreen: true });
  });

  it('un motif interdit attrape bien ce qu’il nomme (la garde n’est pas vide par construction)', () => {
    const web = PLATFORMS[0];
    const ios = PLATFORMS[1];
    const android = PLATFORMS[2];
    const hits = (platform: Platform | undefined, line: string): boolean =>
      platform?.forbidden.some(([pattern]) => pattern.test(line)) ?? false;
    expect(hits(web, "await fetch('/api/v1/suggest')")).toBe(true);
    expect(hits(web, "localStorage.setItem('k', v)")).toBe(true);
    expect(hits(ios, 'URLSession.shared.data(from: url)')).toBe(true);
    expect(hits(ios, 'UserDefaults.standard.set(text, forKey: k)')).toBe(true);
    expect(hits(android, 'Log.d(TAG, reply)')).toBe(true);
    expect(hits(android, 'import com.google.firebase.ai.FirebaseAI')).toBe(true);
    expect(hits(web, 'const replies = acceptSuggestedReplies(input)')).toBe(false);
  });

  it('sur le web, un import de valeur d’un client réseau est refusé, un import de types ou du Prisme pur passe', () => {
    expect(webImportsOut("import { apiGet } from '@/lib/api/client';")).toHaveLength(1);
    expect(webImportsOut("import {\n  socket,\n  emit,\n} from '@/lib/socket';")).toHaveLength(1);
    expect(webImportsOut("import { track } from '@/lib/analytics/events';")).toHaveLength(1);
    expect(webImportsOut("import { type Message, apiGet } from '@/lib/api/client';")).toHaveLength(1);
    expect(webImportsOut("import type { Message } from '@/lib/api/types';")).toEqual([]);
    expect(webImportsOut("import type {\n  Attachment,\n  Message,\n} from '@/lib/api/types';")).toEqual([]);
    expect(webImportsOut("import { prismFor, served } from '@/lib/api/prism';")).toEqual([]);
    expect(webImportsOut("import { acceptSuggestedReplies } from '@meeshy/shared/utils/suggested-replies';")).toEqual([]);
    const web = PLATFORMS[0];
    const hits = (line: string): boolean => web?.forbidden.some(([pattern]) => pattern.test(line)) ?? false;
    expect(hits("const { apiGet } = await import('@/lib/api/client');")).toBe(true);
    expect(hits("import '@/lib/analytics/boot';")).toBe(true);
    expect(hits("const row = await import('@/components/suggested-replies-row');")).toBe(false);
  });

  it('un module de @/lib/api/ déclaré pur n’importe ni le réseau, ni un module de @/lib/api/ qui ne l’est pas', () => {
    Object.keys(PURE_WEB_API_MODULES).forEach((module) => {
      const path = `apps/web/src/lib/api/${module}.ts`;
      const source = readFileSync(join(REPO, path), 'utf8');
      const relativeImpure = [...source.matchAll(IMPORT_DECLARATION)].flatMap(([declaration, typeOnly, , specifier]) =>
        typeOnly === undefined && specifier !== undefined && specifier.startsWith('.') && !(specifier.replace(/^\.\//, '') in PURE_WEB_API_MODULES)
          ? [declaration.trim()]
          : [],
      );
      expect(webImportsOut(source), path).toEqual([]);
      expect(relativeImpure, path).toEqual([]);
      expect(violations(PLATFORMS[0] as Platform, [path]), path).toEqual([]);
    });
  });
});
