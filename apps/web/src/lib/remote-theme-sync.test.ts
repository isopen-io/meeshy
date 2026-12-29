import { afterEach, describe, expect, test } from 'bun:test';

import type { ThemeMode } from './api/app-preferences';
import { createSessionStore, type SessionStorage } from './api/session';
import { SCHEME_KEY } from './inline-scheme-bootstrap.js';
import { setThemePreference } from './scheme';
import { mapRemoteTheme, noteThemeSynced, syncRemoteTheme } from './remote-theme-sync';

/**
 * LE THÈME DISTANT S'APPLIQUE AU WEB (#6334) — miroir de
 * `ThemeManager.observeRemoteThemeSync` (iOS) : `application.theme`, lu à
 * chaque synchronisation, se peint à chaud et se persiste quand il diffère
 * du choix local — à la CONNEXION et au RETOUR AU PREMIER PLAN seulement,
 * jamais à l'installation (un choix local encore non synchronisé ne doit pas
 * être écrasé par le défaut distant, le piège du `dropFirst` iOS).
 *
 * Un choix fait ici que la passerelle n'a pas retenu (hors ligne, refus) part
 * vers elle au lieu d'être défait par la valeur qu'elle tient encore.
 *
 * `fetchTheme()` relit le `theme` distant (`null` ou rejet quand la lecture
 * échoue), et `syncRemoteTheme` rend la fonction de désinscription. DOM, page et lecture
 * distante sont faux ; le magasin de session est le vrai `createSessionStore`.
 */

const settle = async (): Promise<void> => {
  for (const _turn of [1, 2, 3, 4, 5]) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

type ThemeEnvironment = {
  readonly classes: Set<string>;
  readonly stored: Map<string, string>;
  readonly writes: string[];
  readonly restore: () => void;
};

const environmentOf = (systemLight: boolean): ThemeEnvironment => {
  const classes = new Set<string>();
  const stored = new Map<string, string>();
  const writes: string[] = [];
  const scope = globalThis as { window?: unknown; document?: unknown; localStorage?: unknown };
  const saved = { window: scope.window, document: scope.document, localStorage: scope.localStorage };
  scope.window = { matchMedia: () => ({ matches: systemLight }) };
  scope.document = {
    documentElement: {
      classList: {
        contains: (name: string) => classes.has(name),
        toggle: (name: string, force?: boolean) => {
          const on = force ?? !classes.has(name);
          if (on) classes.add(name);
          else classes.delete(name);
          return on;
        },
      },
    },
    querySelectorAll: () => [],
  };
  scope.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push(`set:${key}`);
      stored.set(key, value);
    },
    removeItem: (key: string) => {
      writes.push(`remove:${key}`);
      stored.delete(key);
    },
  };
  return {
    classes,
    stored,
    writes,
    restore: () => {
      scope.window = saved.window;
      scope.document = saved.document;
      scope.localStorage = saved.localStorage;
    },
  };
};

type FakePage = {
  visibilityState: DocumentVisibilityState;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

const pageOf = () => {
  const listeners = new Set<() => void>();
  const page: FakePage = {
    visibilityState: 'visible',
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  const become = (state: DocumentVisibilityState): void => {
    page.visibilityState = state;
    [...listeners].forEach((listener) => listener());
  };
  return { page, become };
};

const memoryStorage = (): SessionStorage => {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
};

type HarnessOptions = {
  readonly systemLight: boolean;
  readonly stored?: 'light' | 'dark';
  readonly painted?: 'light' | 'dark';
  readonly remote?: ThemeMode | null;
  readonly initialAccount?: string;
};

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const makeHarness = (options: HarnessOptions) => {
  const env = environmentOf(options.systemLight);
  restore = env.restore;
  if (options.stored !== undefined) env.stored.set(SCHEME_KEY, options.stored);
  if (options.painted !== undefined) env.classes.add(options.painted);
  const { page, become } = pageOf();
  const sessionStore = createSessionStore({ storage: memoryStorage(), now: () => 0 });
  const remoteState: { value: ThemeMode | null; failing: boolean; calls: number } = {
    value: options.remote ?? null,
    failing: false,
    calls: 0,
  };
  const fetchTheme = async (): Promise<ThemeMode | null> => {
    remoteState.calls += 1;
    if (remoteState.failing) throw new Error('réseau indisponible');
    return remoteState.value;
  };
  const signIn = (id: string): void =>
    sessionStore.getState().establish({ user: { id, username: `u-${id}` }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 3600 });
  const signOut = (): void => sessionStore.getState().clearSession();
  if (options.initialAccount !== undefined) signIn(options.initialAccount);
  const pushed: ThemeMode[] = [];
  const pushTheme = async (theme: ThemeMode): Promise<boolean> => {
    if (remoteState.failing) return false;
    pushed.push(theme);
    remoteState.value = theme;
    return true;
  };
  const install = () => syncRemoteTheme({ sessionStore, page, fetchTheme, pushTheme });
  return {
    ...env,
    pushed,
    page,
    become,
    sessionStore,
    fetchTheme,
    signIn,
    signOut,
    install,
    setRemote: (value: ThemeMode | null) => {
      remoteState.value = value;
    },
    setFailing: (failing: boolean) => {
      remoteState.failing = failing;
    },
    calls: () => remoteState.calls,
  };
};

describe('mapRemoteTheme — le thème distant devient une préférence locale', () => {
  test('« auto » ⇒ « système »', () => {
    expect(mapRemoteTheme('auto')).toBe('system');
  });

  test('« light » ⇒ « light »', () => {
    expect(mapRemoteTheme('light')).toBe('light');
  });

  test('« dark » ⇒ « dark »', () => {
    expect(mapRemoteTheme('dark')).toBe('dark');
  });
});

describe('syncRemoteTheme — rien à l’installation', () => {
  test('session restaurée à l’installation : le choix local non synchronisé n’est jamais écrasé', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    await settle();
    expect(h.calls()).toBe(0);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    expect(h.classes.has('dark')).toBe(false);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('visiteur à l’installation : aucune lecture distante', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    await settle();
    expect(h.calls()).toBe(0);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });
});

describe('syncRemoteTheme — la connexion applique le thème distant', () => {
  test('distant « dark » sur un choix local « light » : classe sombre peinte et persistée', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.classes.has('dark')).toBe(true);
    expect(h.classes.has('light')).toBe(false);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('distant « light » sur un choix local « dark » : classe claire peinte et persistée', async () => {
    const h = makeHarness({ systemLight: false, stored: 'dark', painted: 'dark', remote: 'light' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.classes.has('light')).toBe(true);
    expect(h.classes.has('dark')).toBe(false);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('distant égal au choix local : aucune écriture', async () => {
    const h = makeHarness({ systemLight: true, stored: 'dark', painted: 'dark', remote: 'dark' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('dark')).toBe(true);
    stop();
  });

  test('distant « auto » alors que le local est déjà « système » : aucune écriture', async () => {
    const h = makeHarness({ systemLight: true, painted: 'light', remote: 'auto' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    stop();
  });

  test('distant « auto » avec un choix stocké : la clé est retirée et le système reprend la main (système clair)', async () => {
    const h = makeHarness({ systemLight: true, stored: 'dark', painted: 'dark', remote: 'auto' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.stored.has(SCHEME_KEY)).toBe(false);
    expect(h.classes.has('light')).toBe(true);
    expect(h.classes.has('dark')).toBe(false);
    stop();
  });

  test('distant « auto » avec un choix stocké : la clé est retirée et le système reprend la main (système sombre)', async () => {
    const h = makeHarness({ systemLight: false, stored: 'light', painted: 'light', remote: 'auto' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.stored.has(SCHEME_KEY)).toBe(false);
    expect(h.classes.has('dark')).toBe(true);
    expect(h.classes.has('light')).toBe(false);
    stop();
  });

  test('lecture en échec à la connexion : choix local intact, sans exception', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    h.setFailing(true);
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('lecture illisible (null) à la connexion : choix local intact', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: null });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('le même compte reconnecté ne relit pas le thème', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    h.signIn('a');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('déconnexion puis autre compte : le thème du nouveau compte s’applique à sa connexion', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');

    h.signOut();
    await settle();
    expect(h.calls()).toBe(1);

    h.setRemote('light');
    h.signIn('b');
    await settle();
    expect(h.calls()).toBe(2);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });
});

describe('syncRemoteTheme — le retour au premier plan relit le thème distant', () => {
  test('retour visible : le thème distant s’applique à chaud et se persiste', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    await settle();
    expect(h.calls()).toBe(0);

    h.become('visible');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.classes.has('dark')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('page cachée seule : pas de relecture ; le retour visible, lui, relit', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    h.become('hidden');
    await settle();
    expect(h.calls()).toBe(0);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');

    h.become('visible');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('retour visible déconnecté : aucune lecture distante', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(0);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('retour visible après déconnexion : le choix local reste intact', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    h.signIn('a');
    await settle();
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');

    h.signOut();
    h.setRemote('light');
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.classes.has('dark')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('retour visible, distant égal au local : aucune écriture', async () => {
    const h = makeHarness({ systemLight: true, stored: 'dark', painted: 'dark', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('dark')).toBe(true);
    stop();
  });

  test('retour visible, lecture en échec : choix local intact', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    h.setFailing(true);
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(1);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });

  test('deux retours au premier plan : chaque retour relit et réapplique', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');

    h.setRemote('light');
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(2);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });
});

describe('syncRemoteTheme — désinscription', () => {
  test('après la fonction rendue, ni connexion ni retour visible ne relisent le thème', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    const stop = h.install();
    stop();
    h.signIn('a');
    h.become('visible');
    await settle();
    expect(h.calls()).toBe(0);
    expect(h.writes).toEqual([]);
    expect(h.classes.has('light')).toBe(true);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
  });
});

describe('syncRemoteTheme — un choix que la passerelle n’a pas retenu', () => {
  test('il part au retour au premier plan, et n’est pas défait par la valeur distante', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    noteThemeSynced('a', false);
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.pushed).toEqual(['light']);
    expect(h.stored.get(SCHEME_KEY)).toBe('light');

    h.setRemote('dark');
    h.become('visible');
    await settle();
    expect(h.pushed).toEqual(['light']);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('refusé encore : il reste ici et repartira au retour suivant', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark', initialAccount: 'a' });
    noteThemeSynced('a', false);
    h.setFailing(true);
    const stop = h.install();
    h.become('visible');
    await settle();
    expect(h.stored.get(SCHEME_KEY)).toBe('light');

    h.setFailing(false);
    h.become('visible');
    await settle();
    expect(h.pushed).toEqual(['light']);
    stop();
  });

  test('il ne part jamais vers le compte de quelqu’un d’autre', async () => {
    const h = makeHarness({ systemLight: true, stored: 'light', painted: 'light', remote: 'dark' });
    noteThemeSynced('a', false);
    const stop = h.install();
    h.signIn('b');
    await settle();
    expect(h.pushed).toEqual([]);
    expect(h.stored.get(SCHEME_KEY)).toBe('dark');
    stop();
  });

  test('un geste fait pendant la lecture garde la main', async () => {
    const h = makeHarness({ systemLight: true, stored: 'dark', painted: 'dark', remote: 'dark', initialAccount: 'a' });
    const stop = h.install();
    h.become('visible');
    setThemePreference('light');
    await settle();
    expect(h.stored.get(SCHEME_KEY)).toBe('light');
    stop();
  });
});
