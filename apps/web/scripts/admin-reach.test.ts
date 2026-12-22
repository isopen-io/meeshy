import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { build } from 'vite';

import { adminReach } from '../vite/admin-reach';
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
  ];
  ADDRESSES.forEach(([label, code]) => {
    test(`${label} : rien n’est pris`, async () => {
      expect(await read(code)).toEqual([]);
    });
  });
});
