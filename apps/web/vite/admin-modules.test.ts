import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { isAdminModule, PUBLIC_ADMIN_NEIGHBOURS } from './admin-modules';
import { isAdminCode } from './precache-socle';

const SAMPLES = [
  'src/routes/admin-users.tsx',
  'src/routes/admin-screens.ts',
  'src/routes/admin-users.css',
  'src/components/admin/table.tsx',
  'src/components/admin/icon.svg',
  'src/components/glyphs-admin.tsx',
  'src/lib/admin/sections.ts',
  'src/lib/admin/admin-route-key.ts',
  'src/lib/admin/format.ts',
  'src/lib/admin/interpret/html-text.ts',
  'src/lib/api/admin.ts',
  'src/lib/api/admin-post-gestures.ts',
  'src/lib/api/admin-user-publications.ts',
  'src/lib/api/admin-users.ts',
  'src/lib/i18n-admin-catalog.ts',
  'src/lib/interface-catalogs/catalog-admin-fr.ts',
  'src/lib/interface-catalogs/admin/audit-reglages-fr.ts',
  'src/lib/interface-catalogs/catalog-fr.ts',
  'src/routes/thread.tsx',
];

describe('UN critère « module d’administration », que le précache élargit (#25657, #25664)', () => {
  test('le graphe construit tient pour administration les écrans, leurs composants, leurs catalogues, lib/admin et les clients de l’API, hors des voisins ouverts', () => {
    expect(SAMPLES.filter(isAdminModule)).toEqual([
      'src/routes/admin-users.tsx',
      'src/routes/admin-screens.ts',
      'src/components/admin/table.tsx',
      'src/components/admin/icon.svg',
      'src/lib/admin/format.ts',
      'src/lib/api/admin-user-publications.ts',
      'src/lib/api/admin-users.ts',
      'src/lib/i18n-admin-catalog.ts',
      'src/lib/interface-catalogs/catalog-admin-fr.ts',
      'src/lib/interface-catalogs/admin/audit-reglages-fr.ts',
    ]);
  });

  test('le précache refuse tout ce que le graphe refuse, plus les feuilles des écrans et tout client de l’API d’administration', () => {
    expect(SAMPLES.filter((module) => isAdminModule(module) && !isAdminCode(module))).toEqual([]);
    expect(SAMPLES.filter((module) => isAdminCode(module) && !isAdminModule(module))).toEqual([
      'src/routes/admin-users.css',
      'src/lib/api/admin-post-gestures.ts',
    ]);
  });

  test('chaque voisin ouvert existe et serait, sans son ouverture, de l’administration', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    expect(Object.keys(PUBLIC_ADMIN_NEIGHBOURS).filter((module) => !existsSync(join(root, module)))).toEqual([]);
    expect(Object.keys(PUBLIC_ADMIN_NEIGHBOURS).filter((module) => !/^src\/lib\/(admin\/|api\/admin)/.test(module))).toEqual([]);
  });
});
