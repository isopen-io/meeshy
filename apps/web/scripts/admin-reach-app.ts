import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { build } from 'vite';

import { adminReach } from '../vite/admin-reach';

/**
 * L'APPLICATION MINIATURE des témoins du greffon d'administration (#25657, #25746) : la disposition de `apps/web`
 * (`src/routes`, `src/components/admin`, `src/lib/interface-catalogs`), construite par le vrai bundler et le vrai
 * greffon. `buildApp` rend `null` quand la construction passe, son message sinon.
 */
export type Files = Readonly<Record<string, string>>;

export const LEAKS = "Une route publique atteint l'administration";
export const REWRITTEN = "Un module réécrit ce que le juge de l'adresse tient pour le langage";


const TABLE_HEAD = `
import { loadCatalog } from '@/lib/i18n-catalog';
import { createRouter } from '@/lib/router';
const adminRelay = (name: string) => import('@/routes/admin-screens').then((relay) => relay.loadAdminScreen(name));
const adminUsersScreen = () => adminRelay('admin-users');
`;

export const table = (extra: { readonly head?: string; readonly routes?: string; readonly tail?: string } = {}): string => `${TABLE_HEAD}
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

export type Output = { readonly manualChunks?: (id: string) => string | undefined };

/**
 * Un espace de construction par fichier de témoins : `dispose` se pose dans son `afterAll`. Chaque construction retire
 * son arbre avant de rendre son verdict (#25845) : le crochet de fin ne retire plus qu'un dossier vide, quel que soit
 * le nombre de témoins du fichier.
 */
export function miniApp(): { readonly buildApp: (overrides: Files, output?: Output) => Promise<string | null>; readonly dispose: () => void; readonly workspace: string } {
  const workspace = mkdtempSync(join(tmpdir(), 'admin-reach-'));
  const counter = { next: 0 };
  const buildApp = async (overrides: Files, output: Output = {}): Promise<string | null> => {
    counter.next += 1;
    const root = join(workspace, `app-${counter.next}`);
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
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  return { buildApp, dispose: () => rmSync(workspace, { recursive: true, force: true }), workspace };
}
