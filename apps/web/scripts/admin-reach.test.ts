import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { build } from 'vite';

import { adminReach } from '../vite/admin-reach';
import { builtinRewrites } from '../vite/builtin-rewrites';
import { holderAccesses } from '../vite/route-holder-access';

/**
 * **LE GRAPHE CONSTRUIT REFUSE TOUTE LA FAMILLE M3** (#25657) — chaque forme que
 * l'audit de #25646 a rejouée en vert contre les témoins de la table est
 * construite ici, par le vrai bundler et le vrai greffon, sur une application
 * miniature à la disposition de `apps/web` (`src/routes`, `src/components/admin`,
 * `src/lib/interface-catalogs`). La base est verte, chaque mutation est rouge,
 * et les voisins légitimes (`components/glyphs-admin`, `lib/admin/*`) restent
 * verts.
 */
type Files = Readonly<Record<string, string>>;

const WORKSPACE = mkdtempSync(join(tmpdir(), 'admin-reach-'));
afterAll(() => rmSync(WORKSPACE, { recursive: true, force: true }));

const TABLE_HEAD = `
import { loadCatalog } from '@/lib/i18n-catalog';
import { createRouter } from '@/lib/router';
const adminRelay = (name: string) => import('@/routes/admin-screens').then((relay) => relay.loadAdminScreen(name));
const adminUsersScreen = () => adminRelay('admin-users');
`;

const table = (extra: { readonly head?: string; readonly routes?: string; readonly tail?: string } = {}): string => `${TABLE_HEAD}
${extra.head ?? ''}
export const ROUTES = {
  home: { pattern: '/', screen: () => Promise.all([import('@/routes/home'), loadCatalog()]).then(([screen]) => screen) },
  adminUsers: { pattern: '/adm/users', screen: adminUsersScreen },
  ${extra.routes ?? ''}
} as const;
export const { preload } = createRouter({ ...ROUTES });
export const router = { preload };
${extra.tail ?? ''}
`;

const BASE: Files = {
  'index.html': '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': "import { router } from '@/routes/route-table';\nexport const app = router;\n",
  'src/routes/route-table.ts': table(),
  'src/routes/admin-screens.ts':
    "const SCREENS = { 'admin-users': () => import('@/routes/admin-users') } as const;\n" +
    "export const loadAdminScreen = (name: string) => Promise.all([SCREENS[name as 'admin-users'](), import('@/lib/i18n-admin-catalog').then((m) => m.load())]).then(([s]) => s);\n",
  'src/routes/admin-users.tsx':
    "import { AdminTable } from '@/components/admin/table';\nimport { formatCount } from '@/lib/admin/format';\nimport { listAdminUsers } from '@/lib/api/admin-users';\nexport default function AdminUsers() { return [AdminTable(formatCount(3)), listAdminUsers]; }\n",
  'src/routes/home.tsx':
    "import { GLYPHS } from '@/components/glyphs-admin';\nimport { isAdminRouteKey } from '@/lib/admin/admin-route-key';\nimport { ADMIN_SECTIONS } from '@/lib/admin/sections';\nimport { readerRole } from '@/lib/api/admin';\nexport default function Home() { return GLYPHS.join(String([isAdminRouteKey('adm'), ADMIN_SECTIONS, readerRole()])); }\n",
  'src/routes/about.tsx': 'export default function About() { return "about"; }\n',
  'src/components/admin/table.tsx': 'export const AdminTable = (label: string) => `admin:${label}`;\n',
  'src/components/glyphs-admin.tsx': "export const GLYPHS = ['shield', 'gear'];\n",
  'src/lib/admin/format.ts': 'export const formatCount = (n: number) => `#${n}`;\n',
  'src/lib/admin/admin-route-key.ts': 'export const isAdminRouteKey = (key: string) => /^adm(?:in)?(?:[A-Z]|$)/.test(key);\n',
  'src/lib/admin/admin-routes.ts': "export const ADMIN_ROUTE_KEYS = ['admUsers'] as const;\n",
  'src/lib/admin/sections.ts': "import { ADMIN_ROUTE_KEYS } from './admin-routes';\nexport const ADMIN_SECTIONS = ADMIN_ROUTE_KEYS.map((key) => key);\n",
  'src/lib/admin/interpret/html-text.ts': "export const htmlText = (html: string) => html.replace(/<[^>]+>/g, '');\n",
  'src/lib/api/admin.ts': "export const readerRole = () => 'USER';\n",
  'src/lib/api/admin-users.ts': "export const listAdminUsers = () => fetch('/api/v1/admin/users');\n",
  'src/lib/router.ts': 'export const createRouter = <T extends Record<string, { readonly screen: () => Promise<unknown> }>>(table: T) => ({ preload: (key: keyof T) => table[key].screen() });\n',
  'src/lib/i18n-catalog.ts': "export const loadCatalog = () => import('./interface-catalogs/catalog-fr').then((m) => m.default);\n",
  'src/lib/i18n-admin-catalog.ts': "export const load = () => import('./interface-catalogs/catalog-admin-fr').then((m) => m.default);\n",
  'src/lib/interface-catalogs/catalog-fr.ts': "export default { hello: 'bonjour' };\n",
  'src/lib/interface-catalogs/catalog-admin-fr.ts': "export default { ban: 'bannir' };\n",
};

const counter = { next: 0 };

type Output = { readonly manualChunks?: (id: string) => string | undefined };

async function buildApp(overrides: Files, output: Output = {}): Promise<string | null> {
  counter.next += 1;
  const root = join(WORKSPACE, `app-${counter.next}`);
  Object.entries({ ...BASE, ...overrides }).forEach(([path, text]) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  });
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: [{ find: '@', replacement: join(root, 'src') }] },
      plugins: [adminReach({ routeTable: 'src/routes/route-table.ts' })],
      build: { write: false, minify: true, outDir: join(root, 'dist'), rollupOptions: { output } },
    });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const LEAKS = "Une route publique atteint l'administration";
const BIG_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><!--' + 'x'.repeat(6000) + '--></svg>';
const BIG_BINARY = 'p'.repeat(6000);
const BIG_JSON = JSON.stringify({ secret: 's'.repeat(6000) });
const BIG_ADMIN_SCREEN =
  "import { AdminTable } from '@/components/admin/table';\n" +
  `export const NOTE = '${'secret '.repeat(1000)}';\n` +
  'export default function AdminUsers() { return AdminTable(NOTE); }\n';
const OUTER_LEAK = "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n";
const LAUNCH_OUTER = "export default function Home() { return new Worker(new URL('../lib/outer.ts', import.meta.url), { type: 'module' }); }\n";

const SECOND_ADMIN_SCREEN = {
  'src/routes/admin-screens.ts':
    "const SCREENS = { 'admin-users': () => import('@/routes/admin-users'), 'admin-posts': () => import('@/routes/admin-posts') } as const;\n" +
    "export const loadAdminScreen = (name: string) => Promise.all([SCREENS[name as 'admin-users'](), import('@/lib/i18n-admin-catalog').then((m) => m.load())]).then(([s]) => s);\n",
  'src/routes/route-table.ts': table({ routes: "adminPosts: { pattern: '/adm/posts', screen: () => adminRelay('admin-posts') }," }),
  'src/components/admin/shot.png': BIG_BINARY,
} as const;
const sharedBy = (module: string, specifier: string): Files => ({
  ...SECOND_ADMIN_SCREEN,
  'src/styles/shared.css': '.shared { background: url(../components/admin/shot.png) }\n',
  [module]: "import '@/styles/shared.css';\nexport const shared = (label: string) => `[${label}]`;\n",
  'src/routes/admin-users.tsx': `import { shared } from '${specifier}';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(shared('u')); }\n`,
  'src/routes/admin-posts.tsx': `import { shared } from '${specifier}';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminPosts() { return AdminTable(shared('p')); }\n`,
});

/* CE QUI LIT LA ROUTE ENTIÈRE, sous toutes ses écritures (#25732) : un alias du porteur, le porteur parcouru par un
   module public, la table chargée par `import()` littéral, une lecture qui prend `pattern` ET autre chose, et une
   image d'administration désignée par `image-set(…)` d'une feuille publique. */
const homeReading = (body: string, head = "import { ROUTES } from '@/routes/route-table';\n"): Files => ({ 'src/routes/home.tsx': `${head}${body}` });
const ROUTE = "prend la route d'administration « adminUsers » dans ROUTES";
const WHOLE = 'prend le porteur ROUTES en entier';
const HOLDER_LEAKS: ReadonlyArray<readonly [string, Files, string]> = [
  ['alias local du porteur dans un écran public', homeReading('const r = ROUTES;\nexport default function Home() { return r.adminUsers.screen(); }\n'), ROUTE],
  ['alias d’alias du porteur dans un écran public', homeReading('const r = ROUTES;\nconst s = r;\nexport default function Home() { return s.adminUsers.screen(); }\n'), ROUTE],
  ['porteur parcouru par Object.values dans un écran public', homeReading('export default function Home() { return Object.values(ROUTES).map((r) => r.screen()); }\n'), WHOLE],
  ['porteur passé entier à une fonction dans un écran public', homeReading('const all = (table: object) => table;\nexport default function Home() { return all(ROUTES); }\n'), WHOLE],
  ['porteur parcouru, la route rendue telle quelle', homeReading('export default function Home() { return Object.values(ROUTES).find((r) => r.pattern === "/adm/users")?.screen(); }\n'), WHOLE],
  ['espace de noms de la table parcouru dans un écran public', homeReading('export default function Home() { return Object.values(table).length; }\n', "import * as table from '@/routes/route-table';\n"), WHOLE],
  ['table chargée par import() littéral, route lue dans then', homeReading("export default function Home() { return import('@/routes/route-table').then((t) => t.ROUTES.adminUsers.screen()); }\n", ''), ROUTE],
  ['table chargée par import() littéral, porteur déstructuré dans then', homeReading("export default function Home() { return import('@/routes/route-table').then(({ ROUTES: R }) => R.adminUsers.screen()); }\n", ''), ROUTE],
  ['table chargée par await import() littéral', homeReading("export default async function Home() { const t = await import('@/routes/route-table'); return t.ROUTES.adminUsers.screen(); }\n", ''), ROUTE],
  ['adresse ET chargeur déstructurés de la route', homeReading('const { pattern, screen } = ROUTES.adminUsers;\nexport default function Home() { return [pattern, screen()]; }\n'), ROUTE],
  ['route d’administration enveloppée (cast, non-null) puis appelée', homeReading('export default function Home() { return [(ROUTES.adminUsers as { screen: () => unknown }).screen(), ROUTES.adminUsers!.screen()]; }\n'), ROUTE],
  ['route d’administration nommée, lue par son adresse puis appelée', homeReading('const u = ROUTES.adminUsers;\nexport default function Home() { return [u.pattern, u.screen()]; }\n'), ROUTE],
  ['porteur parcouru, adresse et chargeur lus dans le rappel', homeReading('export default function Home() { return Object.values(ROUTES).map((r) => [r.pattern, r.screen]); }\n'), WHOLE],
  [
    'route d’administration exportée par une liaison, appelée par un autre module public',
    {
      'src/lib/warm.ts': "import { ROUTES } from '@/routes/route-table';\nexport const u = ROUTES.adminUsers;\n",
      'src/routes/home.tsx': "import { u } from '@/lib/warm';\nexport default function Home() { return u.screen(); }\n",
    },
    ROUTE,
  ],
  [
    'route d’administration lue dans un namespace TypeScript',
    homeReading('namespace Warm { export const go = () => ROUTES.adminUsers.screen(); }\nexport default function Home() { return Warm.go(); }\n'),
    ROUTE,
  ],
  [
    'image de moins de 4 Ko de components/admin désignée par image-set() d’une feuille publique',
    {
      'src/components/admin/small.png': 'tiny',
      'src/styles/public.css': '.leak { background-image: image-set("../components/admin/small.png" 1x) }\n',
      'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
    },
    'src/routes/home.tsx → src/styles/public.css → src/components/admin/small.png',
  ],
];

/* CE QUI NE LIT QUE L'ADRESSE, sous toutes ses écritures (#25732) : le verdict se lit sur l'USAGE, pas sur la forme
   `ROUTES.x.pattern`. */
const HOLDER_ADDRESSES: ReadonlyArray<readonly [string, Files]> = [
  ['adresse déstructurée de la route d’administration', homeReading('const { pattern } = ROUTES.adminUsers;\nexport default function Home() { return pattern; }\n')],
  ['adresse lue derrière un non-null', homeReading('export default function Home() { return ROUTES.adminUsers!.pattern; }\n')],
  ['adresse lue derrière des parenthèses', homeReading('export default function Home() { return (ROUTES.adminUsers).pattern; }\n')],
  ['adresse lue derrière un cast', homeReading('export default function Home() { return (ROUTES.adminUsers as { readonly pattern: string }).pattern; }\n')],
  ['adresse lue derrière satisfies', homeReading('export default function Home() { return (ROUTES.adminUsers satisfies { readonly pattern: string }).pattern; }\n')],
  ['adresse déstructurée du porteur', homeReading('const { adminUsers: { pattern } } = ROUTES;\nexport default function Home() { return pattern; }\n')],
  ['route d’administration nommée, lue par sa seule adresse', homeReading('const u = ROUTES.adminUsers;\nexport default function Home() { return u.pattern; }\n')],
  ['porteur parcouru pour ses seules adresses (app-paths)', homeReading('export default function Home() { return [Object.values(ROUTES).map((route) => route.pattern), Object.keys(ROUTES)]; }\n')],
  ['porteur parcouru, adresse déstructurée dans le rappel', homeReading('export default function Home() { return Object.values(ROUTES).some(({ pattern }) => pattern === "/"); }\n')],
  ['porteur nommé seulement dans un type', homeReading('type Key = keyof typeof ROUTES;\nexport default function Home() { const k: Key = "home"; return k; }\n', "import type { ROUTES } from '@/routes/route-table';\n")],
  ['adresse lue par une table chargée à la demande', homeReading("export default function Home() { return import('@/routes/route-table').then((t) => t.ROUTES.adminUsers.pattern); }\n", '')],
  ['la table qui compile ses propres adresses au niveau module', { 'src/routes/route-table.ts': table({ tail: 'export const PATTERNS = Object.values(ROUTES).map((r) => r.pattern);\nexport const isKnown = (path: string) => Object.values(ROUTES).some(({ pattern }) => pattern === path);' }) }],
  [
    'feuille publique dont image-set() désigne des images publiques, typées',
    {
      'src/assets/a.png': 'a',
      'src/assets/b.avif': 'b',
      'src/styles/public.css': '.pub { background-image: image-set("../assets/b.avif" type("image/avif"), url("../assets/a.png") 1x) }\n',
      'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
    },
  ],
  ['la table qui lit l’adresse d’une route d’administration au niveau module', { 'src/routes/route-table.ts': table({ tail: 'const ADMIN = ROUTES.adminUsers.pattern;\nexport const isAdminPath = (path: string) => path === ADMIN;' }) }],
];

describe('le graphe construit : une route publique n’atteint aucun module d’administration (#25657)', () => {
  test('la base est verte — relais, catalogue d’administration, glyphs-admin et lib/admin légitimes', async () => {
    expect(await buildApp({})).toBeNull();
  }, 60_000);

  const MUTATIONS: ReadonlyArray<readonly [string, Files]> = [
    [
      'N1 : chargeur déclaré par function',
      { 'src/routes/route-table.ts': table({ head: "function leakScreen() { return adminRelay('admin-users').then(() => import('@/routes/about')); }", routes: "leak: { pattern: '/leak', screen: leakScreen }," }) },
    ],
    [
      'chargeur déclaré par let',
      { 'src/routes/route-table.ts': table({ head: "let leakScreen = () => adminRelay('admin-users');", routes: "leak: { pattern: '/leak', screen: leakScreen }," }) },
    ],
    [
      'chargeur annoté d’un type',
      { 'src/routes/route-table.ts': table({ head: "const leakScreen: () => Promise<unknown> = () => adminRelay('admin-users');", routes: "leak: { pattern: '/leak', screen: leakScreen }," }) },
    ],
    [
      'identifiant en $',
      { 'src/routes/route-table.ts': table({ head: "const $leak = () => adminRelay('admin-users');", routes: "leak: { pattern: '/leak', screen: $leak }," }) },
    ],
    [
      'spécificateur relatif',
      { 'src/routes/route-table.ts': table({ routes: "leak: { pattern: '/leak', screen: () => import('./admin-users') }," }) },
    ],
    [
      'spécificateur en gabarit',
      { 'src/routes/route-table.ts': table({ routes: "leak: { pattern: '/leak', screen: () => import(`@/routes/admin-users`) }," }) },
    ],
    [
      'spécificateur concaténé',
      { 'src/routes/route-table.ts': table({ routes: "leak: { pattern: '/leak', screen: () => import('@/routes/' + 'admin-users') }," }) },
    ],
    [
      'alias importé d’un autre fichier',
      {
        'src/routes/leak-loader.ts': "export const leak = () => import('./admin-users');\n",
        'src/routes/route-table.ts': `import { leak } from '@/routes/leak-loader';\n${table({ routes: "leak: { pattern: '/leak', screen: leak }," })}`,
      },
    ],
    [
      'chargeur public qui passe par le relais puis rend un écran public',
      { 'src/routes/route-table.ts': table({ routes: "leak: { pattern: '/leak', screen: () => adminRelay('admin-users').then(() => import('@/routes/about')) }," }) },
    ],
    [
      'route publique qui emprunte le chargeur d’une route /adm… par la table',
      { 'src/routes/route-table.ts': table({ routes: "leak: { pattern: '/leak', screen: () => ROUTES.adminUsers.screen() }," }) },
    ],
    [
      'la table charge un écran d’administration à son évaluation',
      { 'src/routes/route-table.ts': table({ tail: 'void ROUTES.adminUsers.screen();' }) },
    ],
    [
      "écran public qui importe un module d'administration (import '@/routes/admin-users')",
      { 'src/routes/about.tsx': "import '@/routes/admin-users';\nexport default function About() { return 'about'; }\n", 'src/routes/route-table.ts': table({ routes: "about: { pattern: '/about', screen: () => import('@/routes/about') }," }) },
    ],
    [
      'écran public qui importe un composant d’administration à la demande',
      {
        'src/routes/about.tsx': "export default function About() { return import('@/components/admin/table').then((m) => m.AdminTable('x')); }\n",
        'src/routes/route-table.ts': table({ routes: "about: { pattern: '/about', screen: () => import('@/routes/about') }," }),
      },
    ],
    [
      'écran public qui charge le catalogue d’administration',
      {
        'src/routes/about.tsx': "import { load } from '@/lib/i18n-admin-catalog';\nexport default function About() { return load(); }\n",
        'src/routes/route-table.ts': table({ routes: "about: { pattern: '/about', screen: () => import('@/routes/about') }," }),
      },
    ],
    [
      'le socle importe un module d’administration',
      { 'src/main.ts': "import { router } from '@/routes/route-table';\nimport AdminUsers from '@/routes/admin-users';\nexport const app = [router, AdminUsers];\n" },
    ],
    [
      'chargeur EXPORTÉ par la table, appelé par un écran public',
      {
        'src/routes/route-table.ts': table({ tail: "export const warmUsers = () => import('@/routes/admin-users');" }),
        'src/routes/home.tsx': "import { warmUsers } from '@/routes/route-table';\nexport default function Home() { return warmUsers(); }\n",
      },
    ],
    [
      'relais de la table réexporté sous un autre nom, appelé par un écran public',
      {
        'src/routes/route-table.ts': table({ tail: 'export { adminRelay as warm };' }),
        'src/routes/home.tsx': "import { warm } from '@/routes/route-table';\nexport default function Home() { return warm('admin-users'); }\n",
      },
    ],
    [
      'import() de la table qu’aucune route, ni le niveau module, ni une liaison exportée ne revendique',
      { 'src/routes/route-table.ts': table({ tail: "function unclaimed() { return import('@/routes/admin-users'); }" }) },
    ],
    [
      'relais de la table exporté par défaut, sans import() qui lui soit propre',
      { 'src/routes/route-table.ts': table({ tail: "export default () => adminRelay('admin-users');" }) },
    ],
    [
      'chargeur exporté par défaut',
      { 'src/routes/route-table.ts': table({ tail: "export default () => import('@/routes/admin-users');" }) },
    ],
    [
      'worker lancé par un écran public qui importe un écran d’administration',
      {
        'src/lib/leak-worker.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
        'src/routes/home.tsx': "export default function Home() { return new Worker(new URL('../lib/leak-worker.ts', import.meta.url), { type: 'module' }); }\n",
      },
    ],
    [
      'source d’un écran d’administration émise comme actif (new URL(…, import.meta.url))',
      { 'src/routes/home.tsx': "export default function Home() { return fetch(new URL('./admin-users.tsx', import.meta.url)); }\n" },
    ],
    [
      'worker imbriqué dont le worker intérieur importe un écran d’administration',
      {
        'src/lib/outer.ts': "self.postMessage(String(new Worker(new URL('./inner.ts', import.meta.url), { type: 'module' })));\n",
        'src/lib/inner.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
        'src/routes/home.tsx': LAUNCH_OUTER,
      },
    ],
    [
      'SharedWorker qui importe un écran d’administration',
      {
        'src/lib/outer.ts': OUTER_LEAK,
        'src/routes/home.tsx': "export default function Home() { return new SharedWorker(new URL('../lib/outer.ts', import.meta.url), { type: 'module' }); }\n",
      },
    ],
    ['import ?worker d’un worker qui importe un écran d’administration', { 'src/lib/outer.ts': OUTER_LEAK, 'src/routes/home.tsx': "import Outer from '@/lib/outer?worker';\nexport default function Home() { return new Outer(); }\n" }],
    ['import ?worker&inline d’un worker qui importe un écran d’administration', { 'src/lib/outer.ts': OUTER_LEAK, 'src/routes/home.tsx': "import Outer from '@/lib/outer?worker&inline';\nexport default function Home() { return new Outer(); }\n" }],
    ['import() d’un écran d’administration dans un worker', { 'src/lib/outer.ts': "import('@/routes/admin-users').then((m) => self.postMessage(String(m.default)));\n", 'src/routes/home.tsx': LAUNCH_OUTER }],
    ['new URL vers un écran d’administration dans un worker', { 'src/lib/outer.ts': "self.postMessage(String(new URL('../routes/admin-users.tsx', import.meta.url)));\n", 'src/routes/home.tsx': LAUNCH_OUTER }],
    ['new URL par l’alias @/', { 'src/routes/home.tsx': "export default function Home() { return fetch(new URL('@/routes/admin-users.tsx', import.meta.url)); }\n" }],
    ['new URL par un chemin absolu /src/', { 'src/routes/home.tsx': "export default function Home() { return fetch(new URL('/src/routes/admin-users.tsx', import.meta.url)); }\n" }],
    ['new URL en gabarit à expression', { 'src/routes/home.tsx': "export default function Home(n: string) { return fetch(new URL(`./${n}.tsx`, import.meta.url)); }\n" }],
    [
      'svg d’administration inliné en data: par new URL dans un écran public',
      {
        'src/components/admin/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
        'src/routes/home.tsx': "export default function Home() { return new URL('../components/admin/icon.svg', import.meta.url).href; }\n",
      },
    ],
    [
      'réexport en chaîne d’un chargeur exporté par la table',
      {
        'src/routes/route-table.ts': table({ tail: "export const warmUsers = () => import('@/routes/admin-users');" }),
        'src/lib/relay.ts': "export { warmUsers as w } from '@/routes/route-table';\n",
        'src/lib/relay2.ts': "export * from '@/lib/relay';\n",
        'src/routes/home.tsx': "import { w } from '@/lib/relay2';\nexport default function Home() { return w(); }\n",
      },
    ],
    [
      'CSS de components/admin importé par un écran public',
      {
        'src/components/admin/admin.css': '.adm-secret { color: red }\n',
        'src/routes/home.tsx': "import '@/components/admin/admin.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    ['?raw d’un écran d’administration', { 'src/routes/home.tsx': "import src from '@/routes/admin-users.tsx?raw';\nexport default function Home() { return src; }\n" }],
    ['?url d’un écran d’administration', { 'src/routes/home.tsx': "import src from '@/routes/admin-users.tsx?url';\nexport default function Home() { return src; }\n" }],
    [
      'copie de plus de 4 Ko d’un écran d’administration émise par new URL depuis un écran public',
      {
        'src/routes/admin-users.tsx': BIG_ADMIN_SCREEN,
        'src/routes/home.tsx': "export default function Home() { return fetch(new URL('./admin-users.tsx', import.meta.url)); }\n",
      },
    ],
    [
      'copie de plus de 4 Ko d’un écran d’administration émise par url() d’une feuille publique',
      {
        'src/routes/admin-users.tsx': BIG_ADMIN_SCREEN,
        'src/styles/public.css': '.leak { background: url(../routes/admin-users.tsx) }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      'image de plus de 4 Ko de components/admin émise par url() d’une feuille publique',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/styles/public.css': '.leak { background: url(../components/admin/shot.png) }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      'données de plus de 4 Ko de components/admin émises par url() d’une feuille publique',
      {
        'src/components/admin/secret.json': BIG_JSON,
        'src/styles/public.css': '.leak { background: url(../components/admin/secret.json) }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      'adresse /admissions : le préfixe /adm sans borne de segment n’est pas l’administration',
      { 'src/routes/route-table.ts': table({ routes: 'admissions: { pattern: \'/admissions\', screen: adminUsersScreen },' }) },
    ],
    [
      'clé d’administration sous l’adresse /admusers, hors des espaces /adm et /admin',
      { 'src/routes/route-table.ts': table({ routes: 'admUsersLegacy: { pattern: \'/admusers\', screen: adminUsersScreen },' }) },
    ],
    [
      'adresse /adm/… sous une clé que la garde de session ne reconnaît pas',
      { 'src/routes/route-table.ts': table({ routes: 'leak: { pattern: \'/adm/leak\', screen: adminUsersScreen },' }) },
    ],
    [
      'objet leurre /adm/… exporté par la table, appelé par un écran public',
      {
        'src/routes/route-table.ts': table({ tail: "export const decoy = { pattern: '/adm/x', screen: () => import('@/routes/admin-users') };" }),
        'src/routes/home.tsx': "import { decoy } from '@/routes/route-table';\nexport default function Home() { return decoy.screen(); }\n",
      },
    ],
    [
      'toutes les routes chargées par une liaison exportée de la table (preloadAll)',
      {
        'src/routes/route-table.ts': table({ tail: 'export const preloadAll = () => Object.values(ROUTES).map((route) => route.screen());' }),
        'src/routes/home.tsx': "import { preloadAll } from '@/routes/route-table';\nexport default function Home() { return preloadAll(); }\n",
      },
    ],
    [
      'le porteur de routes réexporté entier sous un autre nom',
      {
        'src/routes/route-table.ts': table({ tail: 'export const ALL = Object.values(ROUTES);' }),
        'src/routes/home.tsx': "import { ALL } from '@/routes/route-table';\nexport default function Home() { return ALL.map((route) => route.screen()); }\n",
      },
    ],
    ['ROUTES.adminUsers.screen() appelé depuis un écran public', { 'src/routes/home.tsx': "import { ROUTES } from '@/routes/route-table';\nexport default function Home() { return ROUTES.adminUsers.screen(); }\n" }],
    ['route d’administration extraite du porteur par déstructuration dans un écran public', { 'src/routes/home.tsx': "import { ROUTES } from '@/routes/route-table';\nconst { adminUsers } = ROUTES;\nexport default function Home() { return adminUsers.screen(); }\n" }],
    ['route d’administration lue par l’espace de noms de la table dans un écran public', { 'src/routes/home.tsx': "import * as table from '@/routes/route-table';\nexport default function Home() { return table.ROUTES['adminUsers'].screen(); }\n" }],
    ['écran public qui importe le client de l’API d’administration (lib/api/admin-*)', { 'src/routes/home.tsx': "import * as adminApi from '@/lib/api/admin-users';\nexport default function Home() { return adminApi; }\n" }],
    ['écran public qui importe un utilitaire de lib/admin réservé aux écrans d’administration', { 'src/routes/home.tsx': "import { formatCount } from '@/lib/admin/format';\nexport default function Home() { return formatCount(1); }\n" }],
    [
      'chunk CSS pur chargé à la demande par un écran public, dont la feuille désigne une image de components/admin',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/styles/p.css': '.p { background: url(../components/admin/shot.png) }\n',
        'src/routes/home.tsx': "export default function Home() { return import('../styles/p.css'); }\n",
      },
    ],
    [
      'image de moins de 4 Ko de components/admin inlinée en data: par url() d’une feuille publique',
      {
        'src/components/admin/tiny.png': 'tiny',
        'src/styles/public.css': '.leak { background: url("../components/admin/tiny.png") }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      '@import d’une feuille de components/admin dans une feuille publique',
      {
        'src/components/admin/admin.css': '.adm-secret { color: red }\n',
        'src/styles/public.css': "@import '../components/admin/admin.css';\n.pub { color: blue }\n",
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      'route /adm… seule mais adresse publique non littérale',
      { 'src/routes/route-table.ts': table({ head: "const ADDRESS = '/leak';", routes: 'leak: { pattern: ADDRESS, screen: adminUsersScreen },' }) },
    ],
    ...HOLDER_LEAKS.map(([label, files]) => [label, files] as const),
    ['la table qui exporte une route d’administration par liaison', { 'src/routes/route-table.ts': table({ tail: 'export const ADMIN = ROUTES.adminUsers;' }) }],
    ['la table qui exporte une route d’administration par spécificateur', { 'src/routes/route-table.ts': table({ tail: 'const ADMIN = ROUTES.adminUsers;\nexport { ADMIN };' }) }],
    ['la table qui lit ses routes par le troisième paramètre du parcours', { 'src/routes/route-table.ts': table({ tail: 'export const L = Object.values(ROUTES).map((r, i, a) => a[i].screen);' }) }],
  ];

  MUTATIONS.forEach(([label, files]) => {
    test(`${label} : la construction échoue`, async () => {
      expect(await buildApp(files)).toContain(LEAKS);
    }, 60_000);
  });

  HOLDER_LEAKS.forEach(([label, files, named]) => {
    test(`${label} : le refus nomme ce qui est pris`, async () => {
      expect(await buildApp(files)).toContain(named);
    }, 60_000);
  });

  test('un nom local qui masque un chargeur d’administration n’est pas une fuite', async () => {
    const shadowing = table({ routes: "about: { pattern: '/about', screen: () => [import('@/routes/about')].map((adminRelay) => adminRelay)[0] }," });
    expect(await buildApp({ 'src/routes/route-table.ts': shadowing })).toBeNull();
  }, 60_000);

  test('un écran public qui lance un worker sans administration, émet un actif public et appelle un utilitaire exporté par la table reste vert', async () => {
    const files = {
      'src/lib/clean-worker.ts': "import { htmlText } from '@/lib/admin/interpret/html-text';\nself.postMessage(htmlText('<b>2</b>'));\n",
      'src/routes/route-table.ts': table({ tail: "export const warmAbout = () => import('@/routes/about');" }),
      'src/routes/home.tsx':
        "import { warmAbout } from '@/routes/route-table';\n" +
        "export default function Home() { return [warmAbout(), new Worker(new URL('../lib/clean-worker.ts', import.meta.url), { type: 'module' }), new URL('./about.tsx', import.meta.url)]; }\n",
    };
    expect(await buildApp(files)).toBeNull();
  }, 60_000);

  const LEGITIMATE: Array<readonly [string, Files]> = [
    [
      'les adresses /adm, /admin et /admin/… sous des clés d’administration',
      { 'src/routes/route-table.ts': table({ routes: "adm: { pattern: '/adm', screen: adminUsersScreen }, admin: { pattern: '/admin', screen: adminUsersScreen }, adminUser: { pattern: '/admin/users/$user', screen: adminUsersScreen }," }) },
    ],
    [
      'un écran public qui lit l’adresse d’une route d’administration par le porteur',
      { 'src/routes/home.tsx': "import { ROUTES } from '@/routes/route-table';\nexport default function Home() { return [ROUTES.adminUsers.pattern, ROUTES.home.screen]; }\n" },
    ],
    [
      'un écran d’administration qui importe sa propre feuille de style',
      {
        'src/components/admin/admin.css': '.adm { color: red }\n',
        'src/routes/admin-users.tsx': "import '@/components/admin/admin.css';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('x'); }\n",
      },
    ],
    [
      'un écran d’administration qui importe une feuille de style hors de components/admin',
      {
        'src/styles/adm-probe.css': '.adm-probe { color: red }\n',
        'src/routes/admin-users.tsx': "import '@/styles/adm-probe.css';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('x'); }\n",
      },
    ],
    [
      'un écran d’administration qui importe une image de plus de 4 Ko de components/admin',
      {
        'src/components/admin/icon.svg': BIG_SVG,
        'src/routes/admin-users.tsx': "import icon from '@/components/admin/icon.svg';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(icon); }\n",
      },
    ],
    [
      'une feuille d’administration qui désigne par url() une image et des données de plus de 4 Ko de components/admin',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/components/admin/secret.json': BIG_JSON,
        'src/components/admin/admin.css': '.adm { background: url(./shot.png) } .adm-data { background: url(./secret.json) }\n',
        'src/routes/admin-users.tsx': "import '@/components/admin/admin.css';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('x'); }\n",
      },
    ],
    [
      'une feuille publique importée par un écran d’administration qui désigne par url() une image de components/admin',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/styles/adm-probe.css': '.adm-probe { background: url(../components/admin/shot.png) }\n',
        'src/routes/admin-users.tsx': "import '@/styles/adm-probe.css';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('x'); }\n",
      },
    ],
    [
      'un écran d’administration qui désigne une image de components/admin par new URL',
      {
        'src/components/admin/icon.svg': BIG_SVG,
        'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(new URL('../components/admin/icon.svg', import.meta.url).href); }\n",
      },
    ],
    [
      'un écran d’administration qui lance un worker de components/admin',
      {
        'src/components/admin/w.ts': 'self.postMessage(1);\n',
        'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(String(new Worker(new URL('../components/admin/w.ts', import.meta.url), { type: 'module' }))); }\n",
      },
    ],
  ];

  LEGITIMATE.push(
    [
      'un écran public et un écran d’administration qui désignent chacun SON image, de même contenu (actif dédupliqué)',
      {
        'src/assets/logo.png': BIG_BINARY,
        'src/components/admin/logo.png': BIG_BINARY,
        'src/styles/public.css': '.pub { background: url(../assets/logo.png) }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nimport logo from '@/assets/logo.png';\nexport default function Home() { return logo; }\n",
        'src/routes/admin-users.tsx': "import logo from '@/components/admin/logo.png';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(logo); }\n",
      },
    ],
    [
      'un écran d’administration qui publie par new URL un module de plus de 4 Ko de components/admin',
      {
        'src/components/admin/big.ts': `export const BIG = '${'b'.repeat(6000)}';\n`,
        'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(new URL('../components/admin/big.ts', import.meta.url).href); }\n",
      },
    ],
  );

  LEGITIMATE.push(...HOLDER_ADDRESSES);

  LEGITIMATE.forEach(([label, files]) => {
    test(`${label} : la construction reste verte`, async () => {
      expect(await buildApp(files)).toBeNull();
    }, 60_000);
  });

  const SHARED: ReadonlyArray<readonly [string, string, string]> = [
    ['un module de lib/admin', 'src/lib/admin/shared.ts', '@/lib/admin/shared'],
    ['un composant hors de l’administration', 'src/components/collapsible-section.tsx', '@/components/collapsible-section'],
  ];
  SHARED.forEach(([label, module, specifier]) => {
    test(`${label} RANGÉ dans son propre chunk, partagé par deux écrans d’administration et dont la feuille désigne une image de components/admin : la construction reste verte`, async () => {
      const ownChunk = (id: string): string | undefined => (id.includes(module) || id.includes('styles/shared.css') ? 'shared-admin' : undefined);
      expect(await buildApp(sharedBy(module, specifier), { manualChunks: ownChunk })).toBeNull();
    }, 60_000);
  });

  /* Deux gardes tiennent une feuille publique qui désigne une image d'administration : l'arête de la feuille
     (la fermeture) et l'actif référencé par un chunk public. Chacune est épinglée par son propre message, dans
     le bundle principal ET dans la sous-construction d'un worker (#25664, quatrième audit de #25662). */
  const PINNED: ReadonlyArray<readonly [string, Files]> = [
    [
      'bundle principal',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/styles/public.css': '.leak { background: url(../components/admin/shot.png) }\n',
        'src/routes/home.tsx': "import '@/styles/public.css';\nexport default function Home() { return 'h'; }\n",
      },
    ],
    [
      'worker',
      {
        'src/components/admin/shot.png': BIG_BINARY,
        'src/styles/public.css': '.leak { background: url(../components/admin/shot.png) }\n',
        'src/lib/outer.ts': "import css from '@/styles/public.css?inline';\nself.postMessage(css);\n",
        'src/routes/home.tsx': LAUNCH_OUTER,
      },
    ],
  ];
  PINNED.forEach(([label, files]) => {
    test(`${label} : la feuille publique qui désigne une image d’administration est refusée par ses deux gardes`, async () => {
      const failure = await buildApp(files);
      expect(failure).toContain('src/styles/public.css → src/components/admin/shot.png');
      expect(failure).toContain('le chunk public');
    }, 60_000);
  });

  test('un module d’administration RANGÉ dans un chunk qu’une route publique télécharge est atteint, sans arête qui le nomme', async () => {
    const together = (id: string): string | undefined => (/components\/admin\/table|components\/glyphs-admin/.test(id) ? 'shared' : undefined);
    expect(await buildApp({}, { manualChunks: together })).toContain("la route publique « home » (/) atteint l'administration");
  }, 60_000);

  test('la table qui lit ses routes entières au niveau module nomme la liaison fautive', async () => {
    const failure = await buildApp({ 'src/routes/route-table.ts': table({ tail: 'export const LOADERS = Object.values(ROUTES).map((r) => r.screen);' }) });
    expect(failure).toContain("le socle atteint l'administration");
    expect(failure).toContain('ROUTES lu en entier par « export const LOADERS = Object.values(ROUTES).map((r) => r.screen); »');
  }, 60_000);

  test('une table que le bundler ne lit pas est refusée, jamais tenue pour vide', async () => {
    const failure = await buildApp({ 'src/routes/route-table.ts': table().replaceAll('pattern:', 'path:') });
    expect(failure).toContain("aucune route /adm… n'atteint l'administration");
  }, 60_000);
});

/* LE JUGE DE L'ADRESSE, sur le texte écrit (audit de #25745) : une liaison visible hors du module, une valeur portée
   par un nœud TypeScript et un rappel qui atteint le tableau des routes prennent la route entière. */
describe('le juge de l’adresse ne prend pour adresse seule que ce qui ne sort pas du module (#25732)', () => {
  const TABLE_ID = '/app/src/routes/route-table.ts';
  const resolve = async (specifier: string) => (specifier.includes('route-table') ? { id: TABLE_ID } : null);
  const read = (code: string, id = '/app/src/lib/x.tsx') => holderAccesses(`import { ROUTES } from '@/routes/route-table';\n${code}`, id, TABLE_ID, resolve);
  const WHOLE_ROUTE = [{ holder: 'ROUTES', key: 'adminUsers' }];

  const TAKEN: ReadonlyArray<readonly [string, string, string?]> = [
    ['liaison exportée', 'export const u = ROUTES.adminUsers;\n'],
    ['liaison exportée par spécificateur', 'const u = ROUTES.adminUsers;\nexport { u };\n'],
    ['liaison exportée sous un autre nom', 'const u = ROUTES.adminUsers;\nexport { u as warm };\n'],
    ['liaison exportée par défaut', 'const u = ROUTES.adminUsers;\nexport default u;\n'],
    ['route déstructurée du porteur et exportée', 'export const { adminUsers: u } = ROUTES;\n'],
    ['eval direct', "const u = ROUTES.adminUsers;\nexport const go = () => eval('u.screen()');\n"],
    ['namespace TypeScript', 'namespace N { export const go = () => ROUTES.adminUsers.screen(); }\nexport const g = N.go;\n'],
    ['nom lu dans un namespace TypeScript', 'const u = ROUTES.adminUsers;\nnamespace N { export const go = () => u.screen(); }\nexport const g = N.go;\n'],
    ['initialiseur d’enum', 'enum E { A = ROUTES.adminUsers.screen() ? 1 : 2 }\nexport const e = E.A;\n'],
    ['propriété de paramètre', 'export class C { constructor(public r = ROUTES.adminUsers) {} }\n'],
    ['membre JSX', 'const u = ROUTES.adminUsers;\nexport const C = () => <u.screen />;\n', '/app/src/lib/x.tsx'],
    ['eval direct entre parenthèses', 'const u = ROUTES.adminUsers;\nexport const go = () => [u.pattern, (eval)("u.screen()")];\n'],
    ['eval direct sous un cast', 'const u = ROUTES.adminUsers;\nexport const go = () => [u.pattern, (eval as (code: string) => unknown)("u.screen()")];\n'],
    ['eval direct sous un non-null', 'const u = ROUTES.adminUsers;\nexport const go = () => [u.pattern, eval!("u.screen()")];\n'],
    ['eval direct sous satisfies', 'const u = ROUTES.adminUsers;\nexport const go = () => [u.pattern, (eval satisfies (code: string) => unknown)("u.screen()")];\n'],
    ['balise JSX d’un nom non ASCII', 'const É = ROUTES.adminUsers;\nexport const C = () => <É />;\n', '/app/src/lib/x.tsx'],
    ['balise JSX ouvrante et fermante d’un nom non ASCII', 'const Ä = ROUTES.adminUsers;\nexport const C = () => [<Ä />, <Ä></Ä>];\n', '/app/src/lib/x.tsx'],
    ['balise JSX d’un nom en $', 'const $u = ROUTES.adminUsers;\nexport const C = () => <$u />;\n', '/app/src/lib/x.tsx'],
    ['eval direct sous une instanciation de type', 'const u = ROUTES.adminUsers;\nexport const go = () => [u.pattern, (eval<string>)("u.screen()")];\n'],
  ];
  TAKEN.forEach(([label, code, id]) => {
    test(`${label} : la route d’administration est prise entière`, async () => {
      expect(await read(code, id)).toEqual(WHOLE_ROUTE);
    });
  });

  const CALLBACKS: ReadonlyArray<readonly [string, string]> = [
    ['troisième paramètre', 'export const w = () => Object.values(ROUTES).forEach((r, i, all) => void all[i].screen());\n'],
    ['arguments d’une fonction', 'export const w = () => Object.values(ROUTES).map(function (r) { return [r.pattern, arguments[0].screen()]; });\n'],
    ['fonction sans paramètre', 'export const w = () => Object.values(ROUTES).map(function () { return arguments[0].screen(); });\n'],
    ['défaut d’un paramètre suivant', 'export const w = () => Object.values(ROUTES).map((r, x = r.screen()) => [r.pattern, x]);\n'],
    ['eval direct sous un cast dans le rappel', 'export const w = () => Object.values(ROUTES).map((r) => [r.pattern, (eval as (code: string) => unknown)("r.screen()")]);\n'],
    ['balise JSX du paramètre', 'export const w = () => Object.values(ROUTES).map((r) => <r.screen />);\n'],
    ['paramètre homonyme d’une liaison exportée, eval dans le rappel', 'export const route = 1;\nexport const w = () => Object.values(ROUTES).map((route) => [route.pattern, eval("route.screen()")]);\n'],
    ['Object ombré par une liaison locale', 'const Object = { values: (t: any) => { t.adminUsers.screen(); return [] as { pattern: string }[]; } };\nexport const P = Object.values(ROUTES).map((r) => r.pattern);\n'],
    ['Object ombré par un paramètre', 'export const P = (Object: any) => Object.values(ROUTES).map((r: { pattern: string }) => r.pattern);\n'],
    ['Object ombré par une importation', "import { shadow as Object } from './shadow';\nexport const K = Object.keys(ROUTES);\n"],
    ['Object ombré par une classe', 'class Object { static keys(t: any) { return t.adminUsers.screen(); } }\nexport const K = Object.keys(ROUTES);\n'],
    ['Object ombré par une capture', 'export const K = () => { try { return []; } catch (Object: any) { return Object.keys(ROUTES); } };\n'],
  ];
  CALLBACKS.forEach(([label, code]) => {
    test(`rappel du parcours, ${label} : le porteur est pris en entier`, async () => {
      expect(await read(code)).toEqual([{ holder: 'ROUTES', key: null }]);
    });
  });

  const ADDRESSES: ReadonlyArray<readonly [string, string]> = [
    ['nom local lu par son adresse, adresse exportée', 'const u = ROUTES.adminUsers;\nexport const p = u.pattern;\n'],
    ['adresse déstructurée puis exportée', 'const { pattern } = ROUTES.adminUsers;\nexport { pattern };\n'],
    ['parcours fléché à un paramètre', 'export const P = Object.values(ROUTES).map((r) => r.pattern);\n'],
    ['balise intrinsèque homonyme', 'const div = ROUTES.adminUsers;\nexport const p = div.pattern;\nexport const C = () => <div />;\n'],
    ['parcours fléché, adresse déstructurée', 'export const known = (p: string) => Object.values(ROUTES).some(({ pattern }) => pattern === p);\n'],
    ['paramètre de rappel homonyme d’une liaison exportée', 'export const route = 1;\nexport const P = Object.values(ROUTES).map((route) => route.pattern);\n'],
    ['clé de propriété nommée Object', 'const o = { Object: 1 };\nexport const K = [o.Object, Object.keys(ROUTES)];\n'],
  ];
  const WHOLE_HOLDER = [{ holder: 'ROUTES', key: null }];
  const EXPORTED_HOLDERS: ReadonlyArray<readonly [string, string]> = [
    ['porteur exporté sous un alias', 'export const R = ROUTES;\n'],
    ['porteur importé puis réexporté', 'export { ROUTES };\n'],
    ['porteur importé puis réexporté sous un autre nom', 'export { ROUTES as R };\n'],
    ['alias du porteur exporté par spécificateur', 'const r = ROUTES;\nexport { r };\n'],
    ['porteur exporté par défaut', 'export default ROUTES;\n'],
    ['alias du porteur lu par eval', 'const r = ROUTES;\nexport const go = () => eval("r.adminUsers.screen()");\n'],
  ];
  EXPORTED_HOLDERS.forEach(([label, code]) => {
    test(`${label} : le porteur est pris en entier`, async () => {
      expect(await read(code)).toEqual(WHOLE_HOLDER);
    });
  });

  const REEXPORTS: ReadonlyArray<readonly [string, string, ReadonlyArray<{ readonly holder: string; readonly key: null }>]> = [
    ['porteur réexporté depuis la table', "export { ROUTES } from '@/routes/route-table';\n", WHOLE_HOLDER],
    ['porteur réexporté depuis la table sous un autre nom', "export { ROUTES as R } from '@/routes/route-table';\n", WHOLE_HOLDER],
    ['porteur réexporté par défaut depuis la table', "export { ROUTES as default } from '@/routes/route-table';\n", WHOLE_HOLDER],
    ['table entière réexportée', "export * from '@/routes/route-table';\n", [{ holder: '*', key: null }]],
    ['table réexportée comme espace de noms', "export * as T from '@/routes/route-table';\n", [{ holder: '*', key: null }]],
    ['espace de noms de la table exporté', "import * as t from '@/routes/route-table';\nexport { t };\n", [{ holder: '*', key: null }]],
    ['espace de noms de la table exporté sous un alias', "import * as t from '@/routes/route-table';\nexport const T = t;\n", [{ holder: '*', key: null }]],
    ['porteur lu dans l’espace de noms et exporté', "import * as t from '@/routes/route-table';\nexport const R = t.ROUTES;\n", WHOLE_HOLDER],
  ];
  REEXPORTS.forEach(([label, code, taken]) => {
    test(`${label} : ce qui sort du module est pris en entier`, async () => {
      expect(await holderAccesses(code, '/app/src/lib/x.ts', TABLE_ID, resolve)).toEqual(taken);
    });
  });

  test('un alias du porteur qui ne sort pas du module reste suivi par ses lectures', async () => {
    expect(await read('const r = ROUTES;\nexport const p = r.adminUsers.pattern;\n')).toEqual([]);
  });

  ADDRESSES.forEach(([label, code]) => {
    test(`${label} : rien n’est pris`, async () => {
      expect(await read(code)).toEqual([]);
    });
  });
});

/* LE LANGAGE QUE LE JUGE SUPPOSE (#25746) : `Object.values`, `Object.keys` et les parcours de tableau sont lus comme
   ceux du langage. Un module de l'application qui les RÉÉCRIT, ou qui réécrit `Object` ou `Array`, est relevé. */
describe('une réécriture du langage que le juge de l’adresse suppose est relevée (#25746)', () => {
  const REWRITES: ReadonlyArray<readonly [string, string]> = [
    ['Object.values réaffecté', '(Object as any).values = (t: any) => t;\n'],
    ['Array.prototype.map réaffecté', 'Array.prototype.map = function () { return []; } as any;\n'],
    ['Object.keys réaffecté par globalThis', 'globalThis.Object.keys = () => [];\n'],
    ['Object remplacé par window', 'window.Object = {} as any;\n'],
    ['Object remplacé', '(Object as any) = {};\n'],
    ['Object.values retiré', 'delete (Object as any).values;\n'],
    ['Object.values défini par defineProperty', "Object.defineProperty(Object, 'values', { value: () => [] });\n"],
    ['Array.prototype complété par Object.assign', 'Object.assign(Array.prototype, { map: () => [] });\n'],
    ['Object.keys posé par Reflect.set', "Reflect.set(Object, 'keys', () => []);\n"],
  ];
  REWRITES.forEach(([label, code]) => {
    test(`${label} : relevé`, () => {
      expect(builtinRewrites(code, '/app/src/lib/patch.ts').length).toBe(1);
    });
  });

  const UNTOUCHED: ReadonlyArray<readonly [string, string]> = [
    ['un Object local réaffecté', 'const Object = { values: 1 };\nObject.values = 2;\nexport { Object };\n'],
    ['un objet ordinaire qui porte values', 'const o = { values: 1 };\no.values = 2;\nexport { o };\n'],
    ['les fonctions du langage appelées', 'export const k = (o: object) => [Object.freeze(o), Object.keys(o).map(String), Array.from([1])];\n'],
    ['un objet figé par defineProperty', "export const o = Object.defineProperty({}, 'values', { value: 1 });\n"],
  ];
  UNTOUCHED.forEach(([label, code]) => {
    test(`${label} : rien n’est relevé`, () => {
      expect(builtinRewrites(code, '/app/src/lib/patch.ts')).toEqual([]);
    });
  });

  test('une dépendance n’est pas lue : elle est tenue pour le langage', () => {
    expect(builtinRewrites('Array.prototype.flat = function () { return []; };\n', '/app/node_modules/poly/index.js')).toEqual([]);
  });
});

/* LES HARNAIS DES AUDITS (#25731, #25745, #25754), versés dans le dépôt (#25746) : chaque forme qu'un audit a
   construite contre le vrai bundler et le vrai greffon, avec le verdict attendu. « accepté » nomme une limite écrite
   dans D-268 : son verdict est épinglé pour qu'un changement le dise. */
describe('les formes des audits du greffon, construites (#25746)', () => {
  const home = (body: string, head = "import { ROUTES } from '@/routes/route-table';\n"): Files => ({ 'src/routes/home.tsx': `${head}export default function Home() { ${body} }\n` });
  const jsx = (body: string): Files => ({ 'src/routes/home.tsx': `/** @jsxRuntime classic */\n/** @jsx h */\nimport { ROUTES } from '@/routes/route-table';\nconst h = (t: unknown, ...r: unknown[]) => [t, r];\n${body}` });
  const alias = (module: string, body: string, head: string): Files => ({ 'src/lib/route-alias.ts': module, ...home(body, head) });
  const U = "import { ROUTES } from '@/routes/route-table';\nconst u = ROUTES.adminUsers;\n";
  const SMALL_PNG = 'p'.repeat(200);
  const smallImage = (css: string): Files => ({
    'src/components/admin/small.png': SMALL_PNG,
    'src/styles/p.css': css,
    'src/routes/home.tsx': "import '@/styles/p.css';\nexport default function Home() { return 'h'; }\n",
  });

  const CASES: ReadonlyArray<readonly [string, 'vert' | 'rouge', Files]> = [
    ['G1 adresse déstructurée', 'vert', home('const { pattern } = ROUTES.adminUsers; return pattern;')],
    ['G2 adresse derrière un non-null', 'vert', home('return ROUTES.adminUsers!.pattern;')],
    ['G3 adresse entre parenthèses', 'vert', home('return (ROUTES.adminUsers).pattern;')],
    ['G4 adresse derrière un cast', 'vert', home('return (ROUTES.adminUsers as { pattern: string }).pattern;')],
    ['G5 adresse en chaîne optionnelle', 'vert', home('return ROUTES.adminUsers?.pattern;')],
    ['G6 la table compile ses adresses au niveau module', 'vert', { 'src/routes/route-table.ts': table({ tail: 'export const PATTERNS = Object.values(ROUTES).map((route) => route.pattern);' }) }],
    ['G7 la table expose une fonction qui lit ses adresses', 'vert', { 'src/routes/route-table.ts': table({ tail: 'export function isKnown(path: string) { return Object.values(ROUTES).some((route) => route.pattern === path); }' }) }],
    ['G8 lien public vers /admin par adresse', 'vert', home("return '<a href=\"/admin\">Administration</a>';", '')],
    ['G9 route publique /admissions', 'vert', { 'src/routes/route-table.ts': table({ routes: "admissions: { pattern: '/admissions', screen: () => import('@/routes/about') }," }) }],
    ['G10 composant partagé public et administration, image publique', 'vert', {
      'src/components/shared-card.tsx': "import '@/styles/card.css';\nexport const card = (s: string) => `[${s}]`;\n",
      'src/styles/card.css': '.c { background: url(../assets/pub.png) }\n',
      'src/assets/pub.png': 'q'.repeat(6000),
      'src/routes/home.tsx': "import { card } from '@/components/shared-card';\nexport default function Home() { return card('h'); }\n",
      'src/routes/admin-users.tsx': "import { card } from '@/components/shared-card';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(card('a')); }\n",
    }],
    ['G11 feuille publique qui désigne un fragment et une donnée', 'vert', smallImage('.a { mask: url(#m); background: url("data:image/gif;base64,R0lGODlhAQABAAAAACw=") }\n')],
    ['G12 lien public vers la fiche d’administration par clé', 'vert', home("return preload('adminUsers');", "import { preload } from '@/routes/route-table';\n")],
    ['G13 voisin ouvert lib/api/admin-user-publications', 'vert', {
      'src/lib/api/admin-user-publications.ts': "import { readerRole } from './admin';\nexport const removeStory = () => readerRole();\n",
      ...home("return import('@/lib/api/admin-user-publications');", ''),
    }],
    ['V1 alias local du porteur', 'rouge', home('const r = ROUTES; return r.adminUsers.screen();')],
    ['V2 porteur parcouru, chargeurs appelés', 'rouge', home('return Object.values(ROUTES).map((route) => route.screen());')],
    ['V3 import() de la table puis lecture statique', 'rouge', home("return import('@/routes/route-table').then((t) => t.ROUTES.adminUsers.screen());", '')],
    ['V4 porteur réexporté par un index', 'rouge', { 'src/routes/index.ts': "export { ROUTES } from './route-table';\n", ...home('return ROUTES.adminUsers.screen();', "import { ROUTES } from '@/routes/index';\n") }],
    ['V5 voisin ouvert qui importe un module fermé', 'rouge', { 'src/lib/admin/sections.ts': "import { ADMIN_ROUTE_KEYS } from './admin-routes';\nimport { formatCount } from './format';\nexport const ADMIN_SECTIONS = ADMIN_ROUTE_KEYS.map((key) => formatCount(key.length));\n" }],
    ['V6 voisin ouvert qui réexporte un client fermé', 'rouge', { 'src/lib/api/admin.ts': "export * from './admin-users';\nexport const readerRole = () => 'USER';\n" }],
    ['V7 voisin ouvert qui importe à la demande un client fermé', 'rouge', { 'src/lib/api/admin.ts': "export const readerRole = () => 'USER';\nexport const more = () => import('./admin-users');\n" }],
    ['V8 image-set() vers une petite image d’administration', 'rouge', smallImage('.a { background-image: image-set("../components/admin/small.png" 1x); }\n')],
    ['V9 url() vers une petite image d’administration', 'rouge', smallImage('.a { background: url(../components/admin/small.png); }\n')],
    ['V10 accepté (D-268) : un routeur qui rendrait la table', 'vert', {
      'src/lib/router.ts': 'export const createRouter = <T extends Record<string, { readonly screen: () => Promise<unknown> }>>(table: T) => ({ preload: (key: keyof T) => table[key].screen(), routes: table });\n',
      'src/routes/route-table.ts': table({ tail: 'export const { routes } = createRouter(ROUTES);' }),
      ...home('return routes.adminUsers.screen();', "import { routes } from '@/routes/route-table';\n"),
    }],
    ['V11 module fermé de lib/admin importé par un écran public', 'rouge', home('return formatCount(1);', "import { formatCount } from '@/lib/admin/format';\n")],
    ['V12 catalogue d’administration importé par un écran public', 'rouge', home('return load();', "import { load } from '@/lib/i18n-admin-catalog';\n")],
    ['V13 adresse /adm sous une clé ordinaire', 'rouge', { 'src/routes/route-table.ts': table({ routes: "users: { pattern: '/adm/u', screen: adminUsersScreen }," }) }],
    ['V14 la table rend son porteur par une fonction', 'rouge', { 'src/routes/route-table.ts': table({ tail: 'export function all() { return ROUTES; }' }), ...home('return all().adminUsers.screen();', "import { all } from '@/routes/route-table';\n") }],
    ['N1 route exportée par un module public', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport const u = ROUTES.adminUsers;\n", 'return u.screen();', "import { u } from '@/lib/route-alias';\n")],
    ['N2 route exportée par spécificateur', 'rouge', alias(`${U}export { u };\n`, 'return u.screen();', "import { u } from '@/lib/route-alias';\n")],
    ['N2b route déstructurée et exportée', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport const { adminUsers: u } = ROUTES;\n", 'return u.screen();', "import { u } from '@/lib/route-alias';\n")],
    ['N3 la table exporte une route', 'rouge', { 'src/routes/route-table.ts': table({ tail: 'export const ADMIN = ROUTES.adminUsers;' }), ...home('return ADMIN.screen();', "import { ADMIN } from '@/routes/route-table';\n") }],
    ['N4 rappel à trois paramètres', 'rouge', home('return Object.values(ROUTES).map((r, i, all) => all[i].screen());')],
    ['N5 function et arguments', 'rouge', home('return Object.values(ROUTES).forEach(function (r) { void r.pattern; arguments[0].screen(); });')],
    ['N7 défaut d’un second paramètre', 'rouge', home('return Object.values(ROUTES).map((r, x = r.screen()) => [r.pattern, x]);')],
    ['N8 namespace TypeScript', 'rouge', home('return N.go();', "import { ROUTES } from '@/routes/route-table';\nnamespace N { export const go = () => ROUTES.adminUsers.screen(); }\n")],
    ['N9 initialiseur d’enum', 'rouge', home('return E.A;', "import { ROUTES } from '@/routes/route-table';\nenum E { A = ROUTES.adminUsers.screen() ? 1 : 2 }\n")],
    ['N10 propriété de paramètre', 'rouge', home('return new C().r.screen();', "import { ROUTES } from '@/routes/route-table';\nclass C { constructor(public r = ROUTES.adminUsers) {} }\n")],
    ['N12 Object ombré par une liaison locale', 'rouge', home('const Object = { values: (t: any) => { t.adminUsers.screen(); return [] as { pattern: string }[]; } };\nreturn Object.values(ROUTES).map((r) => r.pattern);')],
    ['N13 rappel qui rend la route', 'rouge', home('return Object.values(ROUTES).map((r) => (r.pattern, r))[1].screen();')],
    ['N14 rappel qui passe la route', 'rouge', home('const f = (x: any) => x.screen(); return Object.values(ROUTES).map((r) => f(r));')],
    ['N15 reste d’une déstructuration', 'rouge', home('return Object.values(ROUTES).map(({ pattern, ...rest }) => rest)[1].screen();')],
    ['N16 défaut dans une déstructuration de l’adresse', 'rouge', home('const { pattern = (ROUTES.adminUsers.screen(), "/") } = ROUTES.home; return pattern;')],
    ['N17 accepté : clé calculée de l’adresse (refus de trop)', 'rouge', home('const { ["pattern"]: p } = ROUTES.adminUsers; return p;')],
    ['N18 eval direct', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return eval("u.screen()");')],
    ['N19 porteur étalé', 'rouge', home('return ({ ...ROUTES }).adminUsers.screen();')],
    ['N20 Object.entries', 'rouge', home('return Object.entries(ROUTES).map(([, r]) => r.screen());')],
    ['N21 for…of', 'rouge', home('for (const r of Object.values(ROUTES)) r.screen(); return 1;')],
    ['N22 Array.from', 'rouge', home('return Array.from(Object.values(ROUTES), (r) => r.screen());')],
    ['N23 gabarit étiqueté', 'rouge', home('const tag = (_: unknown, x: any) => x.adminUsers.screen(); return tag`${ROUTES}`;')],
    ['N24 appel optionnel', 'rouge', home('return ROUTES.adminUsers?.screen?.();')],
    ['N25 var réaffectée', 'rouge', home('var u = ROUTES.home; void u.pattern; u = ROUTES.adminUsers; return u.screen();')],
    ['N26 ombrage par un paramètre', 'rouge', home('const u = ROUTES.adminUsers; const g = (u: { pattern: string }) => u.pattern; return [g(u), (u as any).screen()];')],
    ['N27 adresse portée par un accesseur', 'rouge', {
      'src/routes/route-table.ts': table().replace("adminUsers: { pattern: '/adm/users', screen: adminUsersScreen },", "adminUsers: { get pattern() { void adminUsersScreen(); return '/adm/users'; }, screen: adminUsersScreen },"),
      ...home('return ROUTES.adminUsers.pattern;'),
    }],
    ['N28 await import puis route exportée', 'rouge', alias("const t = await import('@/routes/route-table');\nconst u = t.ROUTES.adminUsers;\nexport { u };\n", 'return u.screen();', "import { u } from '@/lib/route-alias';\n")],
    ['N29 déstructuration imbriquée exportée', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport const { adminUsers: { screen } } = ROUTES;\n", 'return screen();', "import { screen } from '@/lib/route-alias';\n")],
    ['N30 adresse exportée', 'vert', alias("import { ROUTES } from '@/routes/route-table';\nexport const P = ROUTES.adminUsers.pattern;\n", 'return P;', "import { P } from '@/lib/route-alias';\n")],
    ['E1 import-equals TypeScript', 'rouge', home('return u.screen();', "import { ROUTES } from '@/routes/route-table';\nimport u = ROUTES.adminUsers;\n")],
    ['E2 porteur importé puis réexporté', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport { ROUTES };\n", 'return ROUTES.adminUsers.screen();', "import { ROUTES } from '@/lib/route-alias';\n")],
    ['E3 porteur exporté sous un alias', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport const R = ROUTES;\n", 'return R.adminUsers.screen();', "import { R } from '@/lib/route-alias';\n")],
    ['E3b porteur exporté par défaut', 'rouge', alias("import { ROUTES } from '@/routes/route-table';\nexport default ROUTES;\n", 'return R.adminUsers.screen();', "import R from '@/lib/route-alias';\n")],
    ['E3c table entière réexportée', 'rouge', alias("export * from '@/routes/route-table';\n", 'return ROUTES.adminUsers.screen();', "import { ROUTES } from '@/lib/route-alias';\n")],
    ['E4 bloc statique', 'rouge', home('return [u.pattern, K];', `${U}class K { static { void u.screen(); } }\n`)],
    ['E5 accesseur', 'rouge', home('return [u.pattern, o.x];', `${U}const o = { get x() { return u.screen(); } };\n`)],
    ['E6 mutateur', 'rouge', home('o.x = 1; return u.pattern;', `${U}const o = { set x(_v: number) { void u.screen(); } };\n`)],
    ['E7 décorateur', 'rouge', home('return [u.pattern, K];', `${U}const dec = (t: unknown) => { void u.screen(); return t; };\n@dec class K {}\n`)],
    ['E8 satisfies puis cast', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (u satisfies object as any).screen();')],
    ['E9 rappel qui déstructure le chargeur', 'rouge', home('return Object.values(ROUTES).map(({ pattern, screen }) => [pattern, screen()]);')],
    ['E9b accepté : adresse déstructurée en profondeur (refus de trop)', 'rouge', home('return Object.values(ROUTES).map(({ pattern: { length } }) => length);')],
    ['E9d paramètre de reste', 'rouge', home('return Object.values(ROUTES).map((...a) => a[0].screen());')],
    ['E9e second paramètre après { pattern }', 'rouge', home('return Object.values(ROUTES).map(({ pattern }, i) => [pattern, i]);')],
    ['E9f { pattern } avec un défaut', 'rouge', home('return Object.values(ROUTES).map(({ pattern = "/" }) => pattern);')],
    ['E9g { pattern }', 'vert', home('return Object.values(ROUTES).map(({ pattern }) => pattern);')],
    ['E9h { pattern: p }', 'vert', home('return Object.values(ROUTES).map(({ pattern: p }) => p);')],
    ['E9i rappel asynchrone', 'vert', home('return Object.values(ROUTES).map(async (r) => r.pattern);')],
    ['E9j arguments de la fonction englobante', 'rouge', home('return go(ROUTES.adminUsers);', "import { ROUTES } from '@/routes/route-table';\nfunction go(_x: unknown) { return Object.values(ROUTES).map(({ pattern }) => [pattern, (arguments[0] as any).screen()]); }\n")],
    ['E11 Object.values réaffecté dans un autre module', 'rouge', {
      'src/lib/patch.ts': '(Object as any).values = (t: any) => { void t.adminUsers?.screen?.(); return []; };\nexport {};\n',
      ...home('return Object.values(ROUTES).map((r) => r.pattern);', "import '@/lib/patch';\nimport { ROUTES } from '@/routes/route-table';\n"),
    }],
    ['E11b Array.prototype.map réaffecté dans un autre module', 'rouge', {
      'src/lib/patch.ts': 'const native = Array.prototype.map;\nArray.prototype.map = function (this: any[], f: any) { this.forEach((r) => void r.screen?.()); return native.call(this, f); } as any;\nexport {};\n',
      ...home('return Object.values(ROUTES).map((r) => r.pattern);', "import '@/lib/patch';\nimport { ROUTES } from '@/routes/route-table';\n"),
    }],
    ['E12 namespace exporté', 'rouge', home('return [u.pattern, N.v.screen()];', `${U}export namespace N { export const v = u; }\n`)],
    ['E13 route exportée par défaut sous un spécificateur', 'rouge', alias(`${U}export { u as default };\n`, 'return u.screen();', "import u from '@/lib/route-alias';\n")],
    ['E15 paramètre de rappel homonyme d’une liaison exportée', 'vert', home('return Object.values(ROUTES).map((route) => route.pattern);', "import { ROUTES } from '@/routes/route-table';\nexport const route = 1;\n")],
    ['E15b accepté : un eval dans la portée rend la route opaque (refus de trop)', 'rouge', home('const u = ROUTES.adminUsers; return [u.pattern, eval("1")];')],
    ['E16 champ de classe', 'rouge', home('return [u.pattern, new K().r.screen()];', `${U}class K { r = u; }\n`)],
    ['E17 accessor de classe', 'rouge', home('return [u.pattern, new K().r.screen()];', `${U}class K { accessor r = u; }\n`)],
    ['E18 using', 'rouge', home('const u = ROUTES.adminUsers; { using x = { [Symbol.dispose]: () => void u.screen() }; } return u.pattern;')],
    ['F1 (eval)(…)', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (eval)("u.screen()");')],
    ['F2 (eval as any)(…)', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (eval as any)("u.screen()");')],
    ['F3 eval!(…)', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return eval!("u.screen()");')],
    ['F4 (eval satisfies F)(…)', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (eval satisfies (x: string) => unknown)("u.screen()");')],
    ['F5 eval sous un cast dans le rappel', 'rouge', home('return Object.values(ROUTES).map((r) => [r.pattern, (eval as any)("r.screen()")]);')],
    ['F6 (eval<string>)(…)', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (eval<string>)("u.screen()");')],
    ['J0 adresse lue dans du JSX', 'vert', jsx('const u = ROUTES.adminUsers;\nexport default function Home() { return <div>{u.pattern}</div>; }\n')],
    ['J1 <u.screen />', 'rouge', jsx('const u = ROUTES.adminUsers;\nexport default function Home() { return [u.pattern, <u.screen />]; }\n')],
    ['J2 <r.screen /> dans le rappel', 'rouge', jsx('export default function Home() { return Object.values(ROUTES).map((r) => <r.screen />); }\n')],
    ['J3 <É /> d’un nom non ASCII', 'rouge', jsx('const É = ROUTES.adminUsers;\nexport default function Home() { return <É />; }\n')],
    ['J3b <Ä></Ä>', 'rouge', jsx('const Ä = ROUTES.adminUsers;\nexport default function Home() { return [<Ä />, <Ä></Ä>]; }\n')],
    ['J4 <X {...u} />', 'rouge', jsx('const u = ROUTES.adminUsers;\nconst X = (p: any) => p.screen();\nexport default function Home() { return [u.pattern, <X {...u} />]; }\n')],
    ['J5 <U />', 'rouge', jsx('const U = ROUTES.adminUsers;\nexport default function Home() { return <U />; }\n')],
    ['J6 <ROUTES.adminUsers.screen />', 'rouge', jsx('export default function Home() { return <ROUTES.adminUsers.screen />; }\n')],
    ['J7 <$u />', 'rouge', jsx('const $u = ROUTES.adminUsers;\nexport default function Home() { return <$u />; }\n')],
  ];

  CASES.forEach(([label, expected, files]) => {
    test(`${label} : ${expected}`, async () => {
      const failure = await buildApp(files);
      if (expected === 'vert') expect(failure).toBeNull();
      else expect(failure).toContain(LEAKS);
    }, 60_000);
  });
});
