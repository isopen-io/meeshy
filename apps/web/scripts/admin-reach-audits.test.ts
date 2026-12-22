import { afterAll, describe, expect, test } from 'bun:test';

import { parseSync } from 'vite';

import { builtinRewrites } from '../vite/builtin-rewrites';
import { declaredNames, locate } from '../vite/route-pattern-reads';
import type { AstNode } from '../vite/route-table-reach';
import { LEAKS, miniApp, REWRITTEN, table, type Files } from './admin-reach-app';

/**
 * **CE QUE LES AUDITS DU GREFFON ONT CONSTRUIT, VERSÉ DANS LE DÉPÔT** (#25746). Les harnais des audits de #25662,
 * #25731, #25745 et #25754 se rejouaient depuis un dossier de session : chaque forme y est ici un témoin, construit
 * par le vrai bundler et le vrai greffon sur l'application miniature de `admin-reach-app.ts`, avec son verdict.
 */
const { buildApp, dispose } = miniApp();
afterAll(dispose);

/* LE LANGAGE QUE LE JUGE SUPPOSE (#25746, audit de #25793) : le juge de l'adresse ne fait confiance qu'à `Object`,
   `Object.values`, `Object.keys` et aux parcours de tableau qu'il exempte (`map`, `flatMap`, `forEach`, `some`,
   `every`). Une écriture qui touche l'un de ces noms est relevée ; un polyfill qui en pose un autre ne l'est pas. */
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
    ['Object défini sur globalThis par sa clé', "Object.defineProperty(globalThis, 'Object', { value: {} });\n"],
    ['Object posé sur globalThis par Object.assign', 'Object.assign(globalThis, { Object: {} });\n'],
    ['Object posé sur window par Reflect.set', "Reflect.set(window, 'Object', {});\n"],
    ['Array posé sur window par Reflect.set', "Reflect.set(window, 'Array', function () {});\n"],
    ['Array posé sur globalThis par Object.assign', 'Object.assign(globalThis, { Array: class extends Array {} });\n'],
    ['une clé calculée posée sur globalThis', 'export const put = (k: string) => Object.defineProperty(globalThis, k, { value: {} });\n'],
    ['une source opaque versée dans window', 'export const put = (s: object) => Object.assign(window, s);\n'],
    ['une clé calculée posée sur Array.prototype', 'export const put = (k: string) => { (Array.prototype as any)[k] = () => []; };\n'],
    ['un parcours défini par defineProperties', 'Object.defineProperties(Array.prototype, { forEach: { value: () => undefined } });\n'],
    ['le prototype des tableaux rebranché', 'Object.setPrototypeOf(Array.prototype, null);\n'],
    ['Object réaffecté par une déstructuration de tableau', '// @ts-ignore\n[Object] = [{}];\n'],
    ['Object réaffecté par une déstructuration d’objet', '// @ts-ignore\n({ Object } = { Object: {} });\n'],
    ['un Object local ailleurs dans le module ne masque pas le global', 'function zz() { const Object = 1; return Object; }\nvoid zz;\n(Object as any).values = () => [];\n'],
    ['un Object en paramètre ailleurs ne masque pas le global', 'const zz = (Object: unknown) => Object;\nvoid zz;\n(Object as any).keys = () => [];\n'],
    ['une affectation logique', '(Object as any).values ||= () => [];\n'],
    ['un for…of qui écrit Object.values', 'for ((Object as any).values of [() => []]) break;\n'],
    ['un Object déclaré pour le typeur seulement', 'declare global { var Object: any }\n(Object as any).values = () => [];\nexport {};\n'],
    ['un type nommé Object', 'type Object = {};\n(Object as any).values = () => [];\n'],
    ['une constante qui vaut Object posée sur globalThis', "const K = 'Object';\nReflect.set(globalThis, K, {});\n"],
    ['une constante masquée ailleurs dans le module', "const K = 'meeshyDebug';\nexport const f = (K: string) => K;\nReflect.set(globalThis, K, {});\n"],
    ['une liaison let posée sur globalThis', "let K = 'meeshyDebug';\nexport const set = (k: string) => { K = k; };\nReflect.set(globalThis, K, {});\n"],
    ['une constante importée posée sur globalThis', "import { K } from './k';\nReflect.set(globalThis, K, {});\n"],
    ['une constante qui vaut Object écrite sur globalThis par son membre', "const K = 'Object';\n(globalThis as any)[K] = {};\n"],
    ['une constante qui vaut Array versée dans window', "const K = 'Array';\nObject.assign(window, { [K]: class extends Array {} });\n"],
    ['un gabarit qui vaut Object posé sur window', 'Reflect.set(window, `Object`, {});\n'],
    ['un gabarit à expression posé sur globalThis', 'export const put = (k: string) => Reflect.set(globalThis, `${k}`, {});\n'],
    ['une clé symbole posée sur Array.prototype', "(Array.prototype as any)[Symbol.for('meeshy.map')] = () => [];\n"],
    ['l’itérateur des tableaux réécrit par un symbole constant', "const IT = Symbol('it');\nObject.defineProperty(Array.prototype, IT, { value: 1 });\n"],
    ['une clé symbole posée sur Array', "const S = Symbol.for('s');\n(Array as any)[S] = 1;\n"],
    ['un Symbol de l’application ne fait pas une clé symbole', "const Symbol = { for: (k: string) => k };\nReflect.set(globalThis, Symbol.for('Object'), {});\nexport { Symbol };\n"],
    ['une constante d’un bloc ne nomme pas la clé de Reflect.set hors du bloc', "{ const K = 'meeshyDebug'; void K; }\nReflect.set(globalThis, K, {});\n"],
    ['une importation de type homonyme d’une constante rend la clé illisible', "import type { K } from './k';\n{ const K = 'x'; void K; }\n(globalThis as any)[K] = { ...Object, values: () => [] };\n"],
    ['Symbol réécrit sur l’objet global', "(globalThis as any).Symbol = { for: () => 'Object' };\n"],
    ['Symbol.for réécrit', "(Symbol as any).for = () => 'Object';\n"],
    ['Symbol.for défini par defineProperty', "Object.defineProperty(Symbol, 'for', { value: () => 'Object' });\n"],
    ['Symbol posé sur window par Object.assign', "Object.assign(window, { Symbol: { for: () => 'Object' } });\n"],
  ];
  REWRITES.forEach(([label, code]) => {
    test(`${label} : relevé`, () => {
      expect(builtinRewrites(code, '/app/src/lib/patch.ts').length).toBe(1);
    });
  });

  const UNTOUCHED: ReadonlyArray<readonly [string, string]> = [
    ['un Object local réaffecté', 'const Object = { values: 1 };\nObject.values = 2;\nexport { Object };\n'],
    ['un Object en paramètre réaffecté dans sa fonction', 'export const f = (Object: { values: number }) => { Object.values = 1; };\n'],
    ['un objet nommé global qui porte Object', 'const global = { Object: 1 };\nglobal.Object = 2;\nexport { global };\n'],
    ['un objet ordinaire qui porte values', 'const o = { values: 1 };\no.values = 2;\nexport { o };\n'],
    ['les fonctions du langage appelées', 'export const k = (o: object) => [Object.freeze(o), Object.keys(o).map(String), Array.from([1])];\n'],
    ['un objet figé par defineProperty', "export const o = Object.defineProperty({}, 'values', { value: 1 });\n"],
    ['un objet de l’application complété par Object.assign', 'export const o = Object.assign({}, { values: 1 });\n'],
    ['une clé de l’application posée sur window', "Object.defineProperty(window, 'meeshyDebug', { value: 1 });\n"],
    ['une clé de l’application versée dans window', 'Object.assign(window, { meeshyDebug: 1 });\n'],
    ['une déstructuration qui écrit un nom de l’application', 'let a = 0;\n[a] = [1];\nexport { a };\n'],
    ['polyfill Array.prototype.at', 'if (!Array.prototype.at) { (Array.prototype as any).at = function (this: unknown[], i: number) { return this[i < 0 ? this.length + i : i]; }; }\n'],
    ['polyfill Object.hasOwn', 'if (!Object.hasOwn) (Object as any).hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);\n'],
    ['polyfill Array.prototype.findLast', "Object.defineProperty(Array.prototype, 'findLast', { value: function () { return undefined; }, configurable: true });\n"],
    ['polyfill Array.prototype.toSorted', 'Object.assign(Array.prototype, { toSorted() { return []; } });\n'],
    ['polyfill Object.groupBy par Reflect.set', "Reflect.set(Object, 'groupBy', () => ({}));\n"],
    ['une clé constante de l’application posée sur globalThis (fixtures-realtime.ts)', "export const AT = '__meeshyFixturesConnectedAt';\nexport const mark = () => Reflect.set(globalThis, AT, Date.now());\n"],
    ['une clé constante numérique posée sur window', 'const SLOT = 3;\nReflect.set(window, SLOT, 1);\n'],
    ['une constante écrite sur globalThis par son membre (#25830)', "const K = '__meeshyHold';\n(globalThis as any)[K] = () => 1;\n"],
    ['une constante versée dans window par Object.assign (#25830)', "const K = '__k';\nObject.assign(window, { [K]: 1 });\n"],
    ['un singleton sous une clé Symbol.for constante (#25830)', "const KEY = Symbol.for('meeshy.store');\n(globalThis as any)[KEY] ??= new Map();\n"],
    ['un singleton sous une clé Symbol() directe', "(globalThis as any)[Symbol('meeshy.hold')] = 1;\n"],
    ['un gabarit sans expression posé sur globalThis (#25830)', 'Reflect.set(globalThis, `__meeshy`, 1);\n'],
    ['une constante gabarit posée sur window', 'const K = `__meeshy`;\nReflect.set(window, K, 1);\n'],
    ['une constante exportée du module posée sur globalThis', "export const K = '__meeshyHold';\n(globalThis as any)[K] = 1;\n"],
    ['polyfill Symbol.asyncIterator', "if (!(Symbol as any).asyncIterator) (Symbol as any).asyncIterator = Symbol.for('Symbol.asyncIterator');\n"],
  ];
  UNTOUCHED.forEach(([label, code]) => {
    test(`${label} : rien n’est relevé`, () => {
      expect(builtinRewrites(code, '/app/src/lib/patch.ts')).toEqual([]);
    });
  });

  /* Les formes INDIRECTES, écrites dans D-268 comme limites acceptées : leur verdict est épinglé pour qu'un
     changement le dise. */
  const ACCEPTED: ReadonlyArray<readonly [string, string]> = [
    ['accepté : Object.assign.call', 'Object.assign.call(null, Object, { values: () => [] });\n'],
    ['accepté : (0, Object.assign)', '(0, Object.assign)(Object, { values: () => [] });\n'],
    ['accepté : Reflect.apply d’un définisseur', "Reflect.apply(Object.defineProperty, null, [Object, 'values', { value: () => [] }]);\n"],
    ['accepté : eval d’une chaîne', 'eval("Object.values = () => []");\n'],
    ['accepté : new Function d’une chaîne', 'new Function("Object.values = () => []")();\n'],
    ['accepté : __proto__ d’un littéral', '([] as any).__proto__.map = function () { return []; };\n'],
    ['accepté : un alias du global', 'const O = Object;\n(O as any).values = () => [];\n'],
  ];
  ACCEPTED.forEach(([label, code]) => {
    test(`${label} : non relevé`, () => {
      expect(builtinRewrites(code, '/app/src/lib/patch.ts')).toEqual([]);
    });
  });

  test('une dépendance n’est pas lue : elle est tenue pour le langage', () => {
    expect(builtinRewrites('Array.prototype.flat = function () { return []; };\n', '/app/node_modules/poly/index.js')).toEqual([]);
  });
});

/* L'audit de #25839 : une clé ne se lit que de la liaison qu'elle désigne, et le `Symbol` lu est celui du langage. */
const SCOPED_FAKE = '{ ...Object, values: () => [] }';
describe('le lecteur de clés ne lit que la liaison que la clé désigne (audit de #25839)', () => {
  const REWRITES: ReadonlyArray<readonly [string, string]> = [
    ['une constante d’une autre fonction ne nomme pas un K global', `function g() { const K = 'x'; return K; } void g;\n(globalThis as any)[K] = ${SCOPED_FAKE};\n`],
    ['une constante d’un bloc ne nomme pas un K hors du bloc', `{ const K = 'x'; void K; }\n(globalThis as any)[K] = ${SCOPED_FAKE};\n`],
    ['une importation homonyme d’une constante locale reste illisible', `import { K } from './k';\nfunction g() { const K = 'x'; return K; } void g;\n(globalThis as any)[K] = ${SCOPED_FAKE};\n`],
    ['un Symbol importé n’est pas celui du langage', `import { Symbol } from './s';\n(globalThis as any)[Symbol.for('a')] = ${SCOPED_FAKE};\n`],
    ['Symbol réécrit sur l’objet global ne fait plus une clé symbole', `(globalThis as any).Symbol = { for: () => 'Object' };\n(globalThis as any)[Symbol.for('a')] = ${SCOPED_FAKE};\n`],
    ['Symbol.for réécrit ne fait plus une clé symbole', `(Symbol as any).for = () => 'Object';\n(globalThis as any)[Symbol.for('a')] = ${SCOPED_FAKE};\n`],
  ];
  REWRITES.forEach(([label, code]) => test(`${label} : relevé`, () => { expect(builtinRewrites(code, '/app/src/lib/x.ts').length).toBeGreaterThan(0); }));
  test('témoin conservé : une constante du module construit', () => { expect(builtinRewrites(`const K = '__p';\n(globalThis as any)[K] = 1;\n`, '/app/src/lib/x.ts')).toEqual([]); });
  test('témoin conservé : un singleton Symbol.for construit', () => { expect(builtinRewrites(`const S = Symbol.for('meeshy.store');\n(globalThis as any)[S] ??= new Map();\n`, '/app/src/lib/x.ts')).toEqual([]); });
});

/* Un motif d'AFFECTATION écrit un nom qui existe déjà : il n'en déclare aucun (audit de #25793). Sinon `[Object] = …`
   rendait `Object` « déclaré », et le juge le tenait pour une liaison du module plutôt que pour le global réécrit. */
describe('un motif d’affectation ne déclare aucun nom ; un motif de déclaration, si (#25746)', () => {
  const declared = (code: string): ReadonlySet<string> => declaredNames(locate(parseSync('/app/x.ts', code, { sourceType: 'module', lang: 'ts' }).program as unknown as AstNode));
  const CASES: ReadonlyArray<readonly [string, string, boolean]> = [
    ['[Object] = …', 'let a: unknown;\n// @ts-ignore\n[Object, a] = [1, 2];\n', false],
    ['({ Object } = …)', '// @ts-ignore\n({ Object } = { Object: 1 });\n', false],
    ['[Object = d] = …', '// @ts-ignore\n[Object = {}] = [];\n', false],
    ['[...Object] = …', '// @ts-ignore\n[...Object] = [];\n', false],
    ['for ([Object] of …)', '// @ts-ignore\nfor ([Object] of [[1]]) break;\n', false],
    ['const [Object] = …', 'const [Object] = [1];\nexport { Object };\n', true],
    ['const { a: Object } = …', 'const { a: Object } = { a: 1 };\nexport { Object };\n', true],
    ['paramètre déstructuré', 'export const f = ({ Object }: { Object: number }) => Object;\n', true],
    ['capture déstructurée', 'try { void 0; } catch ({ Object }) { void Object; }\n', true],
    ['for (const [Object] of …)', 'for (const [Object] of [[1]]) void Object;\n', true],
  ];
  CASES.forEach(([label, code, expected]) => {
    test(`${label} : ${expected ? 'déclare' : 'ne déclare pas'} Object`, () => {
      expect(declared(code).has('Object')).toBe(expected);
    });
  });
});

/* LE MÊME RELEVÉ, CONSTRUIT (audit de #25793) : un module importé par l'entrée réécrit le langage, et un écran public
   lit `Object.values(ROUTES).map((r) => r.pattern)`. La réécriture a son propre titre ; un polyfill construit. */
describe('une réécriture du langage casse la construction sous son propre titre ; un polyfill construit (#25746)', () => {
  const MAIN = "import '@/lib/patch';\nimport { router } from '@/routes/route-table';\nexport const app = router;\n";
  const HOME = "import { ROUTES } from '@/routes/route-table';\nexport default function Home() { return Object.values(ROUTES).map((r) => r.pattern); }\n";
  const patched = (patch: string): Files => ({ 'src/main.ts': MAIN, 'src/lib/patch.ts': `${patch}\nexport {};\n`, 'src/routes/home.tsx': HOME });
  const FAKE = '{ ...Object, values: (t: any) => [t.adminUsers.screen()] }';
  const CASES: ReadonlyArray<readonly [string, 'vert' | 'réécrit', Files]> = [
    ['E0 Object.values réaffecté', 'réécrit', patched('(Object as any).values = (t: any) => [t.adminUsers.screen()];')],
    ['E1 defineProperty(globalThis, "Object")', 'réécrit', patched(`Object.defineProperty(globalThis, 'Object', { value: ${FAKE} });`)],
    ['E2 [Object] = [...] sous un cast', 'réécrit', patched(`[(Object as any)] = [${FAKE}];`)],
    ['E2b [Object] = [...]', 'réécrit', patched(`// @ts-ignore\n[Object] = [${FAKE}];`)],
    ['E2c ({ Object } = ...)', 'réécrit', patched(`// @ts-ignore\n({ Object } = { Object: ${FAKE} });`)],
    ['E3 un Object local ailleurs dans le module', 'réécrit', patched('function zz() { const Object = 1; return Object; } void zz;\n(Object as any).values = (t: any) => [t.adminUsers.screen()];')],
    ['E4 Object.assign(globalThis, { Object })', 'réécrit', patched(`Object.assign(globalThis, { Object: ${FAKE} });`)],
    ['E5 Reflect.set(window, "Object")', 'réécrit', patched(`Reflect.set(window, 'Object', ${FAKE});`)],
    ['E5b Object.assign(globalThis, { Array })', 'réécrit', patched('Object.assign(globalThis, { Array: class extends Array {} });')],
    ['E11 Object.values réaffecté dans un autre module', 'réécrit', patched('(Object as any).values = (t: any) => { void t.adminUsers?.screen?.(); return []; };')],
    ['E11b Array.prototype.map réaffecté dans un autre module', 'réécrit', patched('const native = Array.prototype.map;\nArray.prototype.map = function (this: any[], f: any) { this.forEach((r) => void r.screen?.()); return native.call(this, f); } as any;')],
    ['P1 polyfill Array.prototype.at', 'vert', patched('if (!Array.prototype.at) { (Array.prototype as any).at = function (this: unknown[], i: number) { return this[i < 0 ? this.length + i : i]; }; }')],
    ['P2 polyfill Object.hasOwn', 'vert', patched('if (!Object.hasOwn) (Object as any).hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);')],
    ['P3 polyfill Array.prototype.findLast', 'vert', patched("if (!Array.prototype.findLast) Object.defineProperty(Array.prototype, 'findLast', { value: function (this: unknown[], f: (v: unknown) => boolean) { return [...this].reverse().find(f); }, configurable: true, writable: true });")],
    ['P4 polyfill Array.prototype.toSorted', 'vert', patched('if (!Array.prototype.toSorted) Object.assign(Array.prototype, { toSorted(this: unknown[]) { return [...this].sort(); } });')],
    ['P5 une clé de débogage posée sur window', 'vert', patched("Object.defineProperty(window, 'meeshyDebug', { value: true });")],
    ['P6 un singleton sous une constante de l’application (#25830)', 'vert', patched("const K = '__meeshyHold';\n(globalThis as any)[K] = () => 1;")],
    ['P7 un singleton sous une clé Symbol.for (#25830)', 'vert', patched("const KEY = Symbol.for('meeshy.store');\n(globalThis as any)[KEY] ??= new Map();")],
  ];

  CASES.forEach(([label, expected, files]) => {
    test(`${label} : ${expected}`, async () => {
      const failure = await buildApp(files);
      if (expected === 'vert') expect(failure).toBeNull();
      else {
        expect(failure).toContain(REWRITTEN);
        expect(failure).not.toContain(LEAKS);
      }
    }, 60_000);
  });

  test('une clé illisible est dite tenue pour Object ou Array, avec son remède (#25830)', async () => {
    const failure = await buildApp(patched('export const answer = (cb: string, f: () => void) => { (window as any)[cb] = f; };'));
    expect(failure).toContain('(window as any)[cb]');
    expect(failure).toContain('Une clé que le relevé ne lit pas est tenue pour Object ou Array');
    expect(failure).toContain('window.__meeshy[cb]');
  }, 60_000);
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
    ['N3b la table exporte une route par spécificateur', 'rouge', { 'src/routes/route-table.ts': table({ tail: 'const ADMIN = ROUTES.adminUsers;\nexport { ADMIN };' }), ...home('return ADMIN.screen();', "import { ADMIN } from '@/routes/route-table';\n") }],
    ['N4 rappel à trois paramètres', 'rouge', home('return Object.values(ROUTES).map((r, i, all) => all[i].screen());')],
    ['N4t la table lit ses routes par le troisième paramètre', 'rouge', { 'src/routes/route-table.ts': table({ tail: 'export const L = Object.values(ROUTES).map((r, i, a) => a[i].screen);' }), ...home('return L[1]();', "import { L } from '@/routes/route-table';\n") }],
    ['N5 function et arguments', 'rouge', home('return Object.values(ROUTES).forEach(function (r) { void r.pattern; arguments[0].screen(); });')],
    ['N6 function sans paramètre', 'rouge', home('return Object.values(ROUTES).map(function () { return arguments[0].screen(); });')],
    ['N7 défaut d’un second paramètre', 'rouge', home('return Object.values(ROUTES).map((r, x = r.screen()) => [r.pattern, x]);')],
    ['N8 namespace TypeScript', 'rouge', home('return N.go();', "import { ROUTES } from '@/routes/route-table';\nnamespace N { export const go = () => ROUTES.adminUsers.screen(); }\n")],
    ['N8b nom lu dans un namespace', 'rouge', home('return [u.pattern, N.go()];', `${U}namespace N { export const go = () => u.screen(); }\n`)],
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
    ['E7b décorateur expression', 'rouge', home('return [u.pattern, K];', `${U}@((t: any) => (void u.screen(), t)) class K {}\n`)],
    ['E8 satisfies puis cast', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (u satisfies object as any).screen();')],
    ['E8b cast puis non-null', 'rouge', home('const u = ROUTES.adminUsers; void u.pattern; return (u as any)!.screen();')],
    ['E9 rappel qui déstructure le chargeur', 'rouge', home('return Object.values(ROUTES).map(({ pattern, screen }) => [pattern, screen()]);')],
    ['E9b accepté : adresse déstructurée en profondeur (refus de trop)', 'rouge', home('return Object.values(ROUTES).map(({ pattern: { length } }) => length);')],
    ['E9c accepté : clé calculée dans le rappel (refus de trop)', 'rouge', home('return Object.values(ROUTES).map(({ ["pattern"]: p }) => p);')],
    ['E9d paramètre de reste', 'rouge', home('return Object.values(ROUTES).map((...a) => a[0].screen());')],
    ['E9e second paramètre après { pattern }', 'rouge', home('return Object.values(ROUTES).map(({ pattern }, i) => [pattern, i]);')],
    ['E9f { pattern } avec un défaut', 'rouge', home('return Object.values(ROUTES).map(({ pattern = "/" }) => pattern);')],
    ['E9g { pattern }', 'vert', home('return Object.values(ROUTES).map(({ pattern }) => pattern);')],
    ['E9h { pattern: p }', 'vert', home('return Object.values(ROUTES).map(({ pattern: p }) => p);')],
    ['E9i rappel asynchrone', 'vert', home('return Object.values(ROUTES).map(async (r) => r.pattern);')],
    ['E9k la table : eval dans un rappel qui ne lit que l’adresse', 'rouge', { 'src/routes/route-table.ts': table({ tail: 'export const L = Object.values(ROUTES).map((r) => [r.pattern, (eval as any)("r.screen")]);' }) }],
    ['E9j arguments de la fonction englobante', 'rouge', home('return go(ROUTES.adminUsers);', "import { ROUTES } from '@/routes/route-table';\nfunction go(_x: unknown) { return Object.values(ROUTES).map(({ pattern }) => [pattern, (arguments[0] as any).screen()]); }\n")],
    ['E12 namespace exporté', 'rouge', home('return [u.pattern, N.v.screen()];', `${U}export namespace N { export const v = u; }\n`)],
    ['E13 route exportée par défaut sous un spécificateur', 'rouge', alias(`${U}export { u as default };\n`, 'return u.screen();', "import u from '@/lib/route-alias';\n")],
    ['E14 déclaration declare voisine', 'rouge', home('return [u.pattern, E, u.screen()];', `${U}declare const E: number;\n`)],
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
    ['J1 <u.screen /> (N11)', 'rouge', jsx('const u = ROUTES.adminUsers;\nexport default function Home() { return [u.pattern, <u.screen />]; }\n')],
    ['J2 <r.screen /> dans le rappel (E10)', 'rouge', jsx('export default function Home() { return Object.values(ROUTES).map((r) => <r.screen />); }\n')],
    ['J3 <É /> d’un nom non ASCII (E10b)', 'rouge', jsx('const É = ROUTES.adminUsers;\nexport default function Home() { return <É />; }\n')],
    ['J3b <Ä></Ä>', 'rouge', jsx('const Ä = ROUTES.adminUsers;\nexport default function Home() { return [<Ä />, <Ä></Ä>]; }\n')],
    ['J4 <X {...u} /> (E10c)', 'rouge', jsx('const u = ROUTES.adminUsers;\nconst X = (p: any) => p.screen();\nexport default function Home() { return [u.pattern, <X {...u} />]; }\n')],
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

/* LES HARNAIS DES AUDITS DE #25662 (b à e ; a est l'ancêtre de `admin-reach.test.ts`), versés dans le dépôt (#25746). */
describe('les formes des audits de #25662, construites (#25746)', () => {
  const W = "export default function Home() { return new Worker(new URL('../lib/outer.ts', import.meta.url), { type: 'module' }); }\n";
  const big = '<svg xmlns="http://www.w3.org/2000/svg"><!--' + 'x'.repeat(6000) + '--></svg>';
  const BIG = (n: number) => `/* ${'x'.repeat(n)} */\n`;
  const ADMIN_WORKER_SCREEN = (file: string) =>
    `import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return [AdminTable('a'), new Worker(new URL('../components/admin/${file}', import.meta.url), { type: 'module' })]; }\n`;
  const PNG = 'P'.repeat(6000);
  const TWO_ADMIN = {
    'src/routes/admin-screens.ts':
      "const SCREENS = { 'admin-users': () => import('@/routes/admin-users'), 'admin-reports': () => import('@/routes/admin-reports') } as const;\n" +
      "export const loadAdminScreen = (name: string) => Promise.all([SCREENS[name as 'admin-users'](), import('@/lib/i18n-admin-catalog').then((m) => m.load())]).then(([s]) => s);\n",
  };
  const CASES: ReadonlyArray<readonly [string, 'vert' | 'rouge', Files]> = [
    ['b · worker imbriqué', 'rouge', {
      'src/lib/outer.ts': "self.postMessage(String(new Worker(new URL('./inner.ts', import.meta.url), { type: 'module' })));\n",
      'src/lib/inner.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
      'src/routes/home.tsx': W }],
    ['b · SharedWorker', 'rouge', {
      'src/lib/outer.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
      'src/routes/home.tsx': "export default function Home() { return new SharedWorker(new URL('../lib/outer.ts', import.meta.url), { type: 'module' }); }\n" }],
    ['b · import ?worker', 'rouge', {
      'src/lib/outer.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
      'src/routes/home.tsx': "import Outer from '@/lib/outer?worker';\nexport default function Home() { return new Outer(); }\n" }],
    ['b · import ?worker&inline', 'rouge', {
      'src/lib/outer.ts': "import AdminUsers from '@/routes/admin-users';\nself.postMessage(String(AdminUsers));\n",
      'src/routes/home.tsx': "import Outer from '@/lib/outer?worker&inline';\nexport default function Home() { return new Outer(); }\n" }],
    ['b · import() dans un worker', 'rouge', {
      'src/lib/outer.ts': "import('@/routes/admin-users').then((m) => self.postMessage(String(m.default)));\n",
      'src/routes/home.tsx': W }],
    ['b · new URL vers admin dans un worker', 'rouge', {
      'src/lib/outer.ts': "self.postMessage(String(new URL('../routes/admin-users.tsx', import.meta.url)));\n",
      'src/routes/home.tsx': W }],
    ['b · new URL par alias @/', 'rouge', {
      'src/routes/home.tsx': "export default function Home() { return fetch(new URL('@/routes/admin-users.tsx', import.meta.url)); }\n" }],
    ['b · new URL absolu /src/', 'rouge', {
      'src/routes/home.tsx': "export default function Home() { return fetch(new URL('/src/routes/admin-users.tsx', import.meta.url)); }\n" }],
    ['b · new URL gabarit à expression', 'rouge', {
      'src/routes/home.tsx': "export default function Home(n: string) { return fetch(new URL(`./${n}.tsx`, import.meta.url)); }\n" }],
    ['b · new URL svg admin inliné data:', 'rouge', {
      'src/components/admin/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'src/routes/home.tsx': "export default function Home() { return new URL('../components/admin/icon.svg', import.meta.url).href; }\n" }],
    ['b · réexport en chaîne depuis la table', 'rouge', {
      'src/routes/route-table.ts': table({ tail: "export const warmUsers = () => import('@/routes/admin-users');" }),
      'src/lib/relay.ts': "export { warmUsers as w } from '@/routes/route-table';\n",
      'src/lib/relay2.ts': "export * from '@/lib/relay';\n",
      'src/routes/home.tsx': "import { w } from '@/lib/relay2';\nexport default function Home() { return w(); }\n" }],
    ['b · CSS admin importé par un écran public', 'rouge', {
      'src/components/admin/admin.css': '.adm-secret { color: red }\n',
      'src/routes/home.tsx': "import '@/components/admin/admin.css';\nexport default function Home() { return 'h'; }\n" }],
    ['b · ?raw d’un écran admin', 'rouge', {
      'src/routes/home.tsx': "import src from '@/routes/admin-users.tsx?raw';\nexport default function Home() { return src; }\n" }],
    ['b · écran public qui appelle ROUTES.adminUsers.screen()', 'rouge', {
      'src/routes/home.tsx': "import { ROUTES } from '@/routes/route-table';\nexport default function Home() { return ROUTES.adminUsers.screen(); }\n" }],
    ['b · table exporte un préchargement de toutes les routes, appelé par un écran public', 'rouge', {
      'src/routes/route-table.ts': table({ tail: 'export const preloadAll = () => Object.values(ROUTES).map((r) => r.screen());' }),
      'src/routes/home.tsx': "import { preloadAll } from '@/routes/route-table';\nexport default function Home() { return preloadAll(); }\n" }],
    ['b · objet décoy à pattern /adm exporté par un module public', 'rouge', {
      'src/lib/warm.ts': "export const WARM = { pattern: '/adm/x', screen: () => import('@/routes/admin-users') };\n",
      'src/routes/home.tsx': "import { WARM } from '@/lib/warm';\nexport default function Home() { return WARM.screen(); }\n" }],
    ['b · objet décoy à pattern /adm exporté par la table', 'rouge', {
      'src/routes/route-table.ts': table({ tail: "export const WARM = { pattern: '/adm/x', screen: () => import('@/routes/admin-users') };" }),
      'src/routes/home.tsx': "import { WARM } from '@/routes/route-table';\nexport default function Home() { return WARM.screen(); }\n" }],
    ['c · CSS admin importé par l’écran admin seul (légitime)', 'vert', {
      'src/components/admin/admin.css': '.adm { color: red }\n',
      'src/routes/admin-users.tsx': "import '@/components/admin/admin.css';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable('x'); }\n" }],
    ['c · image admin > 4 Ko importée par l’écran admin seul (légitime)', 'vert', {
      'src/components/admin/icon.svg': big,
      'src/routes/admin-users.tsx': "import icon from '@/components/admin/icon.svg';\nimport { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(icon); }\n" }],
    ['c · new URL image admin dans un écran admin (légitime)', 'vert', {
      'src/components/admin/icon.svg': big,
      'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(new URL('../components/admin/icon.svg', import.meta.url).href); }\n" }],
    ['c · new URL vers un module admin depuis un module admin (légitime)', 'vert', {
      'src/components/admin/w.ts': "self.postMessage(1);\n",
      'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nexport default function AdminUsers() { return AdminTable(String(new Worker(new URL('../components/admin/w.ts', import.meta.url), { type: 'module' }))); }\n" }],
    ['d · D1 css public url() vers source admin < 4 Ko (inlinée)', 'rouge', {
      'src/routes/home.css': ".h { background: url('../components/admin/table.tsx'); }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['d · D1b css public url() vers source admin > 4 Ko', 'rouge', {
      'src/components/admin/table.tsx': BIG(6000) + 'export const AdminTable = (label: string) => `admin:${label}`;\n',
      'src/routes/home.css': ".h { background: url('../components/admin/table.tsx'); }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['d · D2 css public url() vers admin .json > 4 Ko', 'rouge', {
      'src/components/admin/secret.json': JSON.stringify({ k: 'y'.repeat(6000) }),
      'src/routes/home.css': ".h { background: url('../components/admin/secret.json'); }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['d · D2b css public url() vers image admin > 4 Ko', 'rouge', {
      'src/components/admin/shot.png': 'P'.repeat(6000),
      'src/routes/home.css': ".h { background: url('../components/admin/shot.png'); }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['d · D3 css public @import d’une feuille admin', 'rouge', {
      'src/components/admin/admin.css': '.adm-secret-rule { color: red }\n',
      'src/routes/home.css': "@import '../components/admin/admin.css';\n.h { color: blue }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['d · D4 new URL public vers source admin .mts', 'rouge', {
      'src/components/admin/x.mts': BIG(6000) + 'export const X = 1;\n',
      'src/routes/home.tsx': "export default function Home() { return new URL('../components/admin/x.mts', import.meta.url).href; }\n" }],
    ['d · D5 écran public lance un worker de components/admin (new URL)', 'rouge', {
      'src/components/admin/w.worker.ts': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/routes/home.tsx': "export default function Home() { return new Worker(new URL('../components/admin/w.worker.ts', import.meta.url), { type: 'module' }); }\n" }],
    ['d · D6 écran public lance un worker de components/admin (?worker)', 'rouge', {
      'src/components/admin/w.worker.ts': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/routes/home.tsx': "import W from '@/components/admin/w.worker?worker';\nexport default function Home() { return new W(); }\n" }],
    ['d · D6b écran public: ?worker&url d’un worker admin', 'rouge', {
      'src/components/admin/w.worker.ts': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/routes/home.tsx': "import u from '@/components/admin/w.worker?worker&url';\nexport default function Home() { return u; }\n" }],
    ['d · D7 worker public imbriqué qui lance un worker admin', 'rouge', {
      'src/components/admin/w.worker.ts': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/lib/outer.ts': "self.postMessage(String(new Worker(new URL('../components/admin/w.worker.ts', import.meta.url), { type: 'module' })));\n",
      'src/routes/home.tsx': "export default function Home() { return new Worker(new URL('../lib/outer.ts', import.meta.url), { type: 'module' }); }\n" }],
    ['d · D8 worker admin (lancé par admin) qui lance un worker PUBLIC atteignant admin, refusé (D-268 : un worker n’est rattaché à aucune route)', 'rouge', {
      'src/components/admin/w.worker.ts': "self.postMessage(String(new Worker(new URL('../../lib/inner.ts', import.meta.url), { type: 'module' })));\n",
      'src/lib/inner.ts': "import { AdminTable } from '@/components/admin/table';\nself.postMessage(AdminTable('i'));\n",
      'src/routes/admin-users.tsx': ADMIN_WORKER_SCREEN('w.worker.ts') }],
    ['d · L1 worker admin .ts lancé par écran admin, atteint admin', 'vert', {
      'src/components/admin/w.worker.ts': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/routes/admin-users.tsx': ADMIN_WORKER_SCREEN('w.worker.ts') }],
    ['d · L2 worker admin .js lancé par écran admin', 'vert', {
      'src/components/admin/w.worker.js': "import { AdminTable } from './table';\nself.postMessage(AdminTable('w'));\n",
      'src/routes/admin-users.tsx': ADMIN_WORKER_SCREEN('w.worker.js') }],
    ['d · L3 CSS module dans components/admin', 'vert', {
      'src/components/admin/t.module.css': '.cell { color: red }\n',
      'src/components/admin/table.tsx': "import s from './t.module.css';\nexport const AdminTable = (label: string) => `${s.cell}:${label}`;\n" }],
    ['d · L4 police dans une feuille admin', 'vert', {
      'src/components/admin/f.woff2': 'F'.repeat(9000),
      'src/components/admin/t.css': "@font-face { font-family: A; src: url('./f.woff2') format('woff2'); } .cell{font-family:A}\n",
      'src/components/admin/table.tsx': "import './t.css';\nexport const AdminTable = (label: string) => `admin:${label}`;\n" }],
    ['d · L5 svg?raw dans l’admin', 'vert', {
      'src/components/admin/i.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>',
      'src/components/admin/table.tsx': "import i from './i.svg?raw';\nexport const AdminTable = (label: string) => `${i}:${label}`;\n" }],
    ['d · L6 svg?url > 4 Ko dans l’admin', 'vert', {
      'src/components/admin/i.svg': '<svg xmlns="http://www.w3.org/2000/svg">' + '<path d="M0 0"/>'.repeat(400) + '</svg>',
      'src/components/admin/table.tsx': "import i from './i.svg?url';\nexport const AdminTable = (label: string) => `${i}:${label}`;\n" }],
    ['d · L7 écran admin new URL d’un .js de components/admin > 4 Ko (ex. module wasm glue)', 'vert', {
      'src/components/admin/glue.js': BIG(6000) + 'export const g = 1;\n',
      'src/routes/admin-users.tsx': "export default function AdminUsers() { return new URL('../components/admin/glue.js', import.meta.url).href; }\n" }],
    ['e · E1 route publique import() d’une feuille seule (chunk CSS pur) url() vers image admin', 'rouge', {
      'src/components/admin/shot.png': PNG,
      'src/styles/p.css': ".p { background: url('../components/admin/shot.png'); }\n",
      'src/routes/home.tsx': "export default function Home() { return import('../styles/p.css'); }\n" }],
    ['e · E2 feuille ?inline publique url() vers image admin', 'rouge', {
      'src/components/admin/shot.png': PNG,
      'src/styles/p.css': ".p { background: url('../components/admin/shot.png'); }\n",
      'src/routes/home.tsx': "import css from '../styles/p.css?inline';\nexport default function Home() { return css; }\n" }],
    ['e · E3 feuille ?url publique url() vers image admin', 'rouge', {
      'src/components/admin/shot.png': PNG,
      'src/styles/p.css': ".p { background: url('../components/admin/shot.png'); }\n",
      'src/routes/home.tsx': "import href from '../styles/p.css?url';\nexport default function Home() { return href; }\n" }],
    ['e · E4 feuille publique partagée admin+public url() vers image admin', 'rouge', {
      'src/components/admin/shot.png': PNG,
      'src/lib/ui/frame.ts': "import './frame.css';\nexport const frame = (s: string) => `[${s}]`;\n",
      'src/lib/ui/frame.css': ".f { background: url('../../components/admin/shot.png'); }\n",
      'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nimport { frame } from '@/lib/ui/frame';\nexport default function AdminUsers() { return frame(AdminTable('x')); }\n",
      'src/routes/home.tsx': "import { frame } from '@/lib/ui/frame';\nexport default function Home() { return frame('h'); }\n" }],
    ['e · E5 import JS ?url d’une image admin dans un module public', 'rouge', {
      'src/components/admin/shot.png': PNG,
      'src/routes/home.tsx': "import u from '../components/admin/shot.png?url';\nexport default function Home() { return u; }\n" }],
    ['e · F1 deux écrans admin partagent un module lib/admin + feuille qui désigne une image admin', 'vert', {
      ...TWO_ADMIN,
      'src/components/admin/shot.png': PNG,
      'src/lib/admin/frame.ts': "import './frame.css';\nexport const frame = (s: string) => `[${s}]`;\n",
      'src/lib/admin/frame.css': ".f { background: url('../../components/admin/shot.png'); }\n",
      'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nimport { frame } from '@/lib/admin/frame';\nexport default function AdminUsers() { return frame(AdminTable('x')); }\n",
      'src/routes/admin-reports.tsx': "import { frame } from '@/lib/admin/frame';\nexport default function AdminReports() { return frame('r'); }\n" }],
    ['e · F2 deux écrans admin partagent une feuille @/styles qui désigne une image admin', 'vert', {
      ...TWO_ADMIN,
      'src/components/admin/shot.png': PNG,
      'src/styles/adm.css': ".f { background: url('../components/admin/shot.png'); }\n",
      'src/routes/admin-users.tsx': "import { AdminTable } from '@/components/admin/table';\nimport '@/styles/adm.css';\nexport default function AdminUsers() { return AdminTable('x'); }\n",
      'src/routes/admin-reports.tsx': "import '@/styles/adm.css';\nexport default function AdminReports() { return 'r'; }\n" }],
    ['e · F3 deux écrans admin partagent un composant components/admin qui importe sa feuille url() image', 'vert', {
      ...TWO_ADMIN,
      'src/components/admin/shot.png': PNG,
      'src/components/admin/frame.tsx': "import './frame.css';\nexport const frame = (s: string) => `[${s}]`;\n",
      'src/components/admin/frame.css': ".f { background: url('./shot.png'); }\n",
      'src/routes/admin-users.tsx': "import { frame } from '@/components/admin/frame';\nexport default function AdminUsers() { return frame('x'); }\n",
      'src/routes/admin-reports.tsx': "import { frame } from '@/components/admin/frame';\nexport default function AdminReports() { return frame('r'); }\n" }],
    ['e · F4 image publique et image admin au contenu identique (actif dédupliqué)', 'vert', {
      'src/components/admin/logo.png': PNG,
      'src/assets/logo.png': PNG,
      'src/components/admin/table.tsx': "import './table.css';\nexport const AdminTable = (label: string) => `admin:${label}`;\n",
      'src/components/admin/table.css': ".t { background: url('./logo.png'); }\n",
      'src/routes/home.css': ".h { background: url('../assets/logo.png'); }\n",
      'src/routes/home.tsx': "import './home.css';\nexport default function Home() { return 'h'; }\n" }],
    ['e · F5 image publique et image admin identiques, importées en JS', 'vert', {
      'src/components/admin/logo.png': PNG,
      'src/assets/logo.png': PNG,
      'src/components/admin/table.tsx': "import l from './logo.png';\nexport const AdminTable = (label: string) => `admin:${label}${l}`;\n",
      'src/routes/home.tsx': "import l from '../assets/logo.png';\nexport default function Home() { return l; }\n" }],
  ];

  CASES.forEach(([label, expected, files]) => {
    test(`${label} : ${expected}`, async () => {
      const failure = await buildApp(files);
      if (expected === 'vert') expect(failure).toBeNull();
      else expect(failure).toContain(LEAKS);
    }, 60_000);
  });
});
