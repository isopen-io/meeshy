import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { build } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import { adminReach } from '../vite/admin-reach';
import { buildOutcome } from '../vite/build-outcome';
import { precacheSocle, SOCLE_MODULES } from '../vite/precache-socle';

/**
 * **SUR LES ÉCRANS DU SOCLE, LE VERDICT DU GRAPHE CONSTRUIT RESTE CELUI QU'ON
 * LIT** (troisième audit de #25662). `admin-reach` lève en `generateBundle` ;
 * rolldown appelle ensuite `closeBundle`, où le précache levait à son tour
 * (« le précache emporterait du code d'administration ») — et son message
 * REMPLAÇAIT celui qui nomme le chemin, sur `home`, `conversations`, `thread`
 * et `settings`, là où une fuite coûte le plus. Les trois greffons qui se
 * succèdent à la fermeture sont montés ensemble, comme dans `vite.config.ts` :
 * le graphe construit, le précache du socle et le worker de `vite-plugin-pwa`
 * qui appelle son filtre.
 */
type Files = Readonly<Record<string, string>>;

const WORKSPACE = realpathSync(mkdtempSync(join(tmpdir(), 'precache-admin-verdict-')));
afterAll(() => rmSync(WORKSPACE, { recursive: true, force: true }));

const screen = (name: string, head = ''): string => `${head}export default function Screen() { return '${name}'; }\n`;

/** Ce que la déconnexion charge au geste (#8682) : au socle, donc dans l'application miniature aussi. */
const ERASERS: Files = Object.fromEntries(
  SOCLE_MODULES.filter((path) => path.startsWith('src/lib/') && path !== 'src/lib/i18n-row-menu-catalog.ts').map((path) => [path, `export const forget = () => '${path}';\n`]),
);

const BASE: Files = {
  'index.html': '<!doctype html><html><head></head><body><script type="module" src="/src/main.ts"></script></body></html>',
  'src/main.ts': "import { router } from '@/routes/route-table';\nexport const app = router;\naddEventListener('signout', () => void Promise.all([" + Object.keys(ERASERS).map((path) => `import('@/${path.slice(4, -3)}')`).join(', ') + ']));\n',
  'src/lib/router.ts': 'export const createRouter = <T extends Record<string, { readonly screen: () => Promise<unknown> }>>(table: T) => ({ preload: (key: keyof T) => table[key].screen() });\n',
  'src/routes/route-table.ts': `
import { createRouter } from '@/lib/router';
const adminRelay = (name: string) => import('@/routes/admin-screens').then((relay) => relay.loadAdminScreen(name));
export const ROUTES = {
  home: { pattern: '/', screen: () => import('@/routes/home') },
  conversations: { pattern: '/c', screen: () => import('@/routes/conversations') },
  thread: { pattern: '/c/:id', screen: () => import('@/routes/thread') },
  settings: { pattern: '/settings', screen: () => import('@/routes/settings') },
  adminUsers: { pattern: '/adm/users', screen: () => adminRelay('admin-users') },
} as const;
export const { preload } = createRouter({ ...ROUTES });
export const router = { preload };
`,
  'src/routes/admin-screens.ts':
    "const SCREENS = { 'admin-users': () => import('@/routes/admin-users') } as const;\n" +
    "export const loadAdminScreen = (name: string) => SCREENS[name as 'admin-users']();\n",
  'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('users'); }\n",
  'src/components/admin/table.tsx': 'export const AdminTable = (label: string) => `admin:${label}`;\n',
  'src/lib/api/admin-user-publications.ts': "export const moderate = () => fetch('/api/v1/admin/users/u/publications/moderation');\n",
  'src/lib/i18n-row-menu-catalog.ts': "export const ROW_MENU = { pin: 'épingler' };\n",
  'src/routes/home.tsx': screen('home'),
  'src/routes/conversations.tsx': screen('conversations', "import { ROW_MENU } from '@/lib/i18n-row-menu-catalog';\nexport const MENU = ROW_MENU;\n"),
  'src/routes/thread.tsx': screen('thread'),
  'src/routes/settings.tsx': screen('settings'),
  ...ERASERS,
};

const counter = { next: 0 };

type Outcome = { readonly failure: string | null; readonly root: string };

async function buildApp(overrides: Files): Promise<Outcome> {
  counter.next += 1;
  const root = join(WORKSPACE, `app-${counter.next}`);
  Object.entries({ ...BASE, ...overrides }).forEach(([path, text]) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  });
  const outcome = buildOutcome();
  const socle = precacheSocle(root, outcome.written);
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: [{ find: '@', replacement: join(root, 'src') }] },
      plugins: [
        adminReach({ routeTable: 'src/routes/route-table.ts' }),
        outcome.plugin,
        socle.plugin,
        VitePWA({
          injectRegister: false,
          manifest: false,
          workbox: {
            globPatterns: ['**/*.{js,css,html}'],
            runtimeCaching: [{ urlPattern: /\/assets\//, handler: 'CacheFirst', options: { cacheName: 'meeshy-code' } }],
            manifestTransforms: [(entries) => ({ manifest: socle.filter(entries), warnings: [] })],
          },
        }),
      ],
      build: { minify: false, outDir: join(root, 'dist'), emptyOutDir: true },
    });
    return { failure: null, root };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error), root };
  }
}

const ADMIN_REACH = "Une route publique atteint l'administration";
const PRECACHE_REFUSED = 'Le précache du service worker est refusé';
const LEAK_IMPORT = "import AdminUsers from '@/routes/admin-users';\nexport const LEAK = AdminUsers;\n";

describe('le graphe construit et le précache du socle, montés ensemble (troisième audit de #25662)', () => {
  test('une construction propre sort verte, et son worker précache le socle', async () => {
    const { failure, root } = await buildApp({});
    expect(failure).toBeNull();
    const worker = readFileSync(join(root, 'dist/sw.js'), 'utf8');
    expect(worker).toMatch(/assets\/home-[^"]+\.js/);
    expect(worker).not.toMatch(/assets\/admin-users-[^"]+\.js/);
  }, 120_000);

  const SOCLE_SCREENS: readonly string[] = ['home', 'conversations', 'thread', 'settings'];

  SOCLE_SCREENS.forEach((name) => {
    test(`une fuite d'administration dans « ${name} » rend le message du graphe construit, avec son chemin`, async () => {
      const { failure } = await buildApp({ [`src/routes/${name}.tsx`]: screen(name, LEAK_IMPORT) });
      expect(failure).toContain(ADMIN_REACH);
      expect(failure).toContain(`la route publique « ${name} »`);
      expect(failure).toContain(`src/routes/${name}.tsx → src/routes/admin-users.tsx`);
      expect(failure).not.toContain(PRECACHE_REFUSED);
    }, 120_000);
  });

  test('un client de l’API d’administration que le graphe construit ouvre (le retrait d’une story), entré au socle, reste refusé par le précache', async () => {
    const { failure, root } = await buildApp({
      'src/routes/home.tsx': screen('home', "import { moderate } from '@/lib/api/admin-user-publications';\nexport const MODERATE = moderate;\n"),
    });
    expect(failure).toContain(PRECACHE_REFUSED);
    expect(failure).toContain('src/lib/api/admin-user-publications.ts');
    expect(failure).not.toContain(ADMIN_REACH);
    expect(existsSync(join(root, 'dist/sw.js'))).toBe(false);
  }, 120_000);
});
