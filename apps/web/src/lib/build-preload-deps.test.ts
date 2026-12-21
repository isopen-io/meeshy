import { describe, expect, test } from 'bun:test';

import { loadedPreloadDeps } from './build-preload-deps';

type FakeChunk = { readonly type: 'chunk'; readonly imports: readonly string[]; readonly dynamicImports: readonly string[]; readonly isEntry: boolean };

const chunk = (imports: readonly string[] = [], dynamicImports: readonly string[] = []): FakeChunk => ({ type: 'chunk', imports, dynamicImports, isEntry: false });

const entry = (imports: readonly string[] = [], dynamicImports: readonly string[] = []): FakeChunk => ({ ...chunk(imports, dynamicImports), isEntry: true });

const bundleOf = (entries: Record<string, FakeChunk>) => entries;

const resolveWith = (bundle: Record<string, FakeChunk>, host: string, deps: readonly string[]) => {
  const preload = loadedPreloadDeps();
  preload.capture(bundle);
  return preload.resolveDependencies('assets/screen.js', [...deps], { hostId: host, hostType: 'js' });
};

describe('loadedPreloadDeps — une dépendance déjà chargée par l’hôte ne se liste pas (#10974)', () => {
  test('retire ce que l’hôte importe statiquement, transitivement', () => {
    const bundle = bundleOf({
      'assets/index.js': chunk(['assets/core.js', 'assets/session.js']),
      'assets/session.js': chunk(['assets/storage.js']),
      'assets/core.js': chunk(),
      'assets/storage.js': chunk(),
      'assets/screen.js': chunk(['assets/core.js', 'assets/avatar.js']),
      'assets/avatar.js': chunk(),
    });
    expect(resolveWith(bundle, 'assets/index.js', ['assets/screen.js', 'assets/core.js', 'assets/storage.js', 'assets/avatar.js'])).toEqual([
      'assets/screen.js',
      'assets/avatar.js',
    ]);
  });

  test('garde tout ce que l’hôte n’a pas encore chargé', () => {
    const bundle = bundleOf({
      'assets/lazy-host.js': chunk(['assets/core.js']),
      'assets/core.js': chunk(),
      'assets/screen.js': chunk(),
    });
    expect(resolveWith(bundle, 'assets/lazy-host.js', ['assets/screen.js'])).toEqual(['assets/screen.js']);
  });

  test('sans paquet capturé, ne retire rien', () => {
    const preload = loadedPreloadDeps();
    expect(preload.resolveDependencies('assets/screen.js', ['assets/core.js'], { hostId: 'assets/index.js', hostType: 'js' })).toEqual([
      'assets/core.js',
    ]);
  });
});

describe('loadedPreloadDeps — un hôte a aussi ce que ses importeurs avaient chargé avant lui (#24828)', () => {
  test('un relais importé à la demande par l’écran ne reliste pas ce que l’écran a déjà', () => {
    const bundle = bundleOf({
      'assets/call-screen.js': chunk(['assets/core.js', 'assets/session.js'], ['assets/relay.js']),
      'assets/core.js': chunk(),
      'assets/session.js': chunk(),
      'assets/relay.js': chunk([], ['assets/mode.js']),
      'assets/mode.js': chunk(['assets/core.js', 'assets/attachment.js']),
      'assets/attachment.js': chunk(),
    });
    expect(resolveWith(bundle, 'assets/relay.js', ['assets/mode.js', 'assets/core.js', 'assets/session.js', 'assets/attachment.js'])).toEqual([
      'assets/mode.js',
      'assets/attachment.js',
    ]);
  });

  test('deux importeurs : seul ce qu’ils ont chargé TOUS LES DEUX est acquis', () => {
    const bundle = bundleOf({
      'assets/a.js': chunk(['assets/core.js', 'assets/router.js'], ['assets/relay.js']),
      'assets/b.js': chunk(['assets/core.js'], ['assets/relay.js']),
      'assets/core.js': chunk(),
      'assets/router.js': chunk(),
      'assets/relay.js': chunk(),
    });
    expect(resolveWith(bundle, 'assets/relay.js', ['assets/core.js', 'assets/router.js'])).toEqual(['assets/router.js']);
  });

  test('un point d’entrée s’exécute sans importeur : il n’hérite de rien', () => {
    const bundle = bundleOf({
      'assets/shell.js': chunk(['assets/core.js'], ['assets/widget.js']),
      'assets/core.js': chunk(),
      'assets/widget.js': entry(),
    });
    expect(resolveWith(bundle, 'assets/widget.js', ['assets/core.js'])).toEqual(['assets/core.js']);
  });
});
