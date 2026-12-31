import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';

import { loadScreenFailure, ScreenFailure } from '@/components/screen-failure';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';
import { createRouter } from './router';

/**
 * T10 (#5816, E2) — `Link` COMPOSE l'`onClick` de l'appelant au lieu de
 * l'écraser (`{...rest}` était étalé AVANT le gestionnaire interne : tout
 * `onClick` fourni par un appelant disparaissait en silence, JSX appliquant
 * les attributs dans l'ordre où ils sont posés). Patron `use-back-dismiss.test.tsx`.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  window.history.replaceState(null, '', '/');
});

const ROUTES = {
  list: { pattern: '/', screen: () => Promise.resolve({ default: () => null }) },
  target: { pattern: '/target', screen: () => Promise.resolve({ default: () => null }) },
} as const;

function NotFound() {
  return null;
}

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node as never);
  });
  return container;
}

function click(anchor: Element, init: MouseEventInit = {}) {
  act(() => {
    anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
  });
}

describe('createRouter().Link — compose l’onClick de l’appelant (#5816, T10)', () => {
  test('clic normal : le spy est appelé PUIS la navigation a lieu', () => {
    const { Link } = createRouter(ROUTES, NotFound);
    const calls: string[] = [];
    const el = mount(
      <Link to="target" onClick={() => calls.push('spy')}>
        Cible
      </Link>,
    );
    const anchor = el.querySelector('a')!;
    click(anchor);
    expect(calls).toEqual(['spy']);
    expect(window.location.pathname).toBe('/target');
  });

  test('si le spy appelle preventDefault(), aucune navigation n’a lieu', () => {
    const { Link } = createRouter(ROUTES, NotFound);
    const el = mount(
      <Link to="target" onClick={(e) => e.preventDefault()}>
        Cible
      </Link>,
    );
    const anchor = el.querySelector('a')!;
    click(anchor);
    expect(window.location.pathname).toBe('/');
  });

  test('Cmd-clic : ni le spy ni la navigation INTERNE (pushState) — le navigateur garde la main', () => {
    // `window.location.pathname` n'est pas un témoin fiable ici : sur ce clic
    // le gestionnaire rend la main SANS `preventDefault()`, donc happy-dom (
    // comme un vrai navigateur) suit le `href` lui-même — c'est exactement le
    // comportement voulu (nouvel onglet en vrai navigateur), pas un défaut.
    // Ce qui doit rester silencieux, c'est le routeur : `navigate()` (donc
    // `history.pushState`) ne doit jamais être appelé pour ce geste.
    const pushState = spyOn(window.history, 'pushState');
    const { Link } = createRouter(ROUTES, NotFound);
    const calls: string[] = [];
    const el = mount(
      <Link to="target" onClick={() => calls.push('spy')}>
        Cible
      </Link>,
    );
    const anchor = el.querySelector('a')!;
    click(anchor, { metaKey: true });
    expect(calls).toEqual([]);
    expect(pushState).not.toHaveBeenCalled();
    pushState.mockRestore();
  });

  test('sans onClick fourni, la navigation a toujours lieu (comportement d’hier préservé)', () => {
    const { Link } = createRouter(ROUTES, NotFound);
    const el = mount(<Link to="target">Cible</Link>);
    const anchor = el.querySelector('a')!;
    click(anchor);
    expect(window.location.pathname).toBe('/target');
  });

  /**
   * NAVIGUER VERS L'ADRESSE OÙ L'ON EST DÉJÀ N'EMPILE RIEN (revue-correction
   * #5893). Mesuré dans un navigateur réel avant le correctif : sur `/feed`,
   * chaque tap du bouton flottant de gauche — qui pointe sur `feed` quelle
   * que soit la route — ajoutait une entrée d'historique (`history.length`
   * 3 → 4) sans rien changer à l'écran. Le bouton RETOUR matériel d'Android
   * (directive coque 5b) ramenait alors sur `/feed`, pas sur la liste.
   */
  test('un lien vers la route COURANTE n’empile aucune entrée d’historique (loi 4 + retour matériel)', () => {
    window.history.replaceState(null, '', '/target');
    const pushState = spyOn(window.history, 'pushState');
    const { Link } = createRouter(ROUTES, NotFound);
    const el = mount(<Link to="target">Cible</Link>);
    click(el.querySelector('a')!);
    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/target');
    pushState.mockRestore();
  });

  test('… mais un lien vers une AUTRE route empile bien, lui', () => {
    window.history.replaceState(null, '', '/');
    const pushState = spyOn(window.history, 'pushState');
    const { Link } = createRouter(ROUTES, NotFound);
    const el = mount(<Link to="target">Cible</Link>);
    click(el.querySelector('a')!);
    expect(pushState).toHaveBeenCalled();
    pushState.mockRestore();
  });
});

/**
 * LE PRÉALABLE D'ÉCRAN (#6206) — un écran ne se rend qu'une fois son préalable
 * tenu (le catalogue d'interface de la langue résolue). Il est cherché EN
 * PARALLÈLE du chunk de l'écran, jamais après : attendre en série ajouterait
 * un aller-retour réseau à chaque premier écran.
 */
describe('createRouter(…, { screenPrerequisite }) — l’écran attend son préalable', () => {
  const deferred = () => {
    const box: { resolve: () => void } = { resolve: () => undefined };
    const promise = new Promise<void>((resolve) => {
      box.resolve = resolve;
    });
    return { promise, resolve: () => box.resolve() };
  };

  const settle = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
  };

  test('le squelette tient tant que le préalable n’est pas tenu, l’écran vient ensuite', async () => {
    window.history.replaceState(null, '', '/');
    const gate = deferred();
    const requested: string[] = [];
    const table = {
      list: {
        pattern: '/',
        screen: () => {
          requested.push('screen');
          return Promise.resolve({ default: () => <p data-screen>Écran</p> });
        },
      },
    } as const;
    const { Router, navigate: go } = createRouter(table, NotFound, {
      screenPrerequisite: () => {
        requested.push('prerequisite');
        return gate.promise;
      },
    });
    /* L'adresse OBSERVÉE par le routeur est la sienne, pas `window.location` :
       `replaceState` ne le notifie pas, et le témoin précédent l'a laissé ailleurs. */
    act(() => go('/', true));

    const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
    await settle();

    expect(sortedCopy(requested)).toEqual(['prerequisite', 'screen']);
    expect(el.querySelector('[data-screen]')).toBeNull();
    expect(el.querySelector('[data-skeleton]')).not.toBeNull();

    gate.resolve();
    await settle();

    expect(el.querySelector('[data-screen]')).not.toBeNull();
  });
});

const sortedCopy = (values: readonly string[]): readonly string[] => [...values].sort();

/**
 * LE REGISTRE DES ÉCRANS (#10636) — préchargement et rendu partagent UNE
 * promesse par écran ; un écran déjà chargé s'ouvre dans le MÊME rendu que la
 * navigation, sans jamais passer par l'attente.
 */
describe('createRouter().preload — un écran préchargé s’ouvre sans attente', () => {
  const settle = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
  };

  const tableCounting = (counts: Record<string, number>, fail = { first: false }) =>
    ({
      list: { pattern: '/', screen: () => Promise.resolve({ default: () => <p data-list>Liste</p> }) },
      target: {
        pattern: '/target',
        screen: () => {
          counts.target = (counts.target ?? 0) + 1;
          if (fail.first) {
            fail.first = false;
            return Promise.reject(new Error('réseau coupé'));
          }
          return Promise.resolve({ default: () => <p data-target>Cible</p> });
        },
      },
    }) as const;

  test('précharger deux fois puis ouvrir l’écran n’importe son module qu’UNE fois', async () => {
    const counts: Record<string, number> = {};
    const { Router, navigate: go, preload } = createRouter(tableCounting(counts), NotFound, { screenPrerequisite: () => Promise.resolve() });
    act(() => go('/', true));
    mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
    await preload('target');
    await preload('target');
    act(() => go('/target'));
    await settle();
    expect(counts.target).toBe(1);
  });

  test('un écran préchargé se rend dans le rendu même de la navigation — l’attente ne paraît jamais', async () => {
    const counts: Record<string, number> = {};
    const { Router, navigate: go, preload } = createRouter(tableCounting(counts), NotFound, { screenPrerequisite: () => Promise.resolve() });
    act(() => go('/', true));
    const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
    await settle();
    await preload('target');
    act(() => go('/target'));
    expect(el.querySelector('[data-skeleton]')).toBeNull();
    expect(el.querySelector('[data-target]')).not.toBeNull();
  });

  test('un préchargement raté s’oublie : l’ouverture suivante réessaie', async () => {
    const counts: Record<string, number> = {};
    const { Router, navigate: go, preload } = createRouter(tableCounting(counts, { first: true }), NotFound);
    act(() => go('/', true));
    const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
    await preload('target').catch(() => undefined);
    act(() => go('/target'));
    await settle();
    expect(counts.target).toBe(2);
    expect(el.querySelector('[data-target]')).not.toBeNull();
  });

  test('toucher un lien charge son écran sur-le-champ, sans attendre l’intention de survol', async () => {
    const counts: Record<string, number> = {};
    const { Router, Link, navigate: go } = createRouter(tableCounting(counts), NotFound);
    act(() => go('/', true));
    const el = mount(
      <Router
        wrap={() => (
          <Link to="target" data-link>
            Aller
          </Link>
        )}
        skeleton={null}
      />,
    );
    const anchor = el.querySelector('[data-link]');
    if (anchor === null) throw new Error('lien absent');
    act(() => {
      anchor.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(counts.target).toBe(1);
  });
});

/**
 * #16867 — L'ADRESSE SERVIE EST CELLE DU MONTAGE, PAS CELLE DE L'IMPORT. Le
 * lien d'e-mail arrive sur un ALIAS (`/auth/email-link/magic-link`) que
 * `email-link-boot.ts` ramène à l'adresse canonique par `replaceState`, sans
 * rien notifier. En production, le morceau du routeur s'évalue AVANT ce
 * nettoyage : le routeur figeait l'alias, qu'aucune route ne déclare, et
 * peignait « Cette adresse n'existe pas » à la place de la validation.
 */
describe('createRouter() — une adresse réécrite avant le montage est celle que le routeur sert (#16867)', () => {
  test('replaceState sans notification, puis montage : l’écran de la nouvelle adresse', async () => {
    const table = {
      list: { pattern: '/', screen: () => Promise.resolve({ default: () => <p data-screen="list">Liste</p> }) },
      magic: { pattern: '/auth/magic-link', screen: () => Promise.resolve({ default: () => <p data-screen="magic">Lien</p> }) },
    } as const;
    const { Router, navigate: go } = createRouter(table, () => <p data-not-found>Inconnue</p>);
    act(() => go('/auth/email-link/magic-link', true));
    window.history.replaceState(null, '', '/auth/magic-link?returnUrl=%2Fconversations');

    const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

    expect(el.querySelector('[data-not-found]')).toBeNull();
    expect(el.querySelector('[data-screen="magic"]')).not.toBeNull();
  });
});

/**
 * LE CHUNK D’UN ÉCRAN QUI NE VIENT PAS (#12915) — un chargeur rejeté ne doit
 * ni geler l’application ni démonter la coquille : la seule zone de l’écran
 * rend le bloc d’état dessiné, avec « Réessayer », et ce qui vit dans `wrap`
 * continue de se repeindre. Les assertions passent par le DOM public du
 * routeur, jamais par le module du repli à venir.
 */
describe('createRouter() — un chunk d’écran rejeté rend un état dessiné, pas un gel (#12915)', () => {
  const settleChunks = async (): Promise<void> => {
    await act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  };

  const silenceErrors = (): (() => void) => {
    const original = console.error;
    console.error = () => undefined;
    return () => {
      console.error = original;
    };
  };

  const retryButton = (el: ParentNode): HTMLButtonElement | null =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('[data-kit-state-block] button')).find((button) =>
      button.textContent?.includes('Réessayer'),
    ) ?? null;

  function ShellSibling() {
    const [count, setCount] = useState(0);
    return (
      <div>
        <span data-sibling-count>{count}</span>
        <button type="button" data-sibling-increment onClick={() => setCount((previous) => previous + 1)}>
          Avancer
        </button>
      </div>
    );
  }

  /* Échoue UNE fois, puis réussit : sans frontière, le registre réessaie
     tout seul et l’écran finit par se peindre (le test tombe sur l’absence
     de bloc, proprement) ; avec la frontière, le bloc tient jusqu’au geste. */
  const brokenTable = (state: { attempts: number }) =>
    ({
      home: { pattern: '/', screen: () => Promise.resolve({ default: () => <p data-home>Accueil</p> }) },
      broken: {
        pattern: '/broken',
        screen: () => {
          state.attempts += 1;
          if (state.attempts === 1) return Promise.reject(new Error('chunk injoignable'));
          return Promise.resolve({ default: () => <p data-broken>Peint</p> });
        },
      },
    }) as const;

  test('un chargeur qui rejette affiche le bloc d’état et un frère dans wrap continue de se repeindre', async () => {
    await loadScreenFailure();
    const state = { attempts: 0 };
    const { Router, navigate: go } = createRouter(brokenTable(state), NotFound, { screenFailure: ScreenFailure });
    act(() => go('/broken', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(
        <Router
          wrap={(screen) => (
            <>
              <ShellSibling />
              {screen}
            </>
          )}
          skeleton={<p data-skeleton>Attente</p>}
        />,
      );
      await settleChunks();

      const block = el.querySelector('[data-kit-state-block]');
      expect(block).not.toBeNull();
      expect(block?.getAttribute('data-kind')).toBe('error');
      expect(retryButton(el)).not.toBeNull();
      expect(state.attempts).toBe(1);

      const increment = el.querySelector('[data-sibling-increment]');
      if (!(increment instanceof HTMLElement)) throw new Error('frère dans wrap absent');
      act(() => increment.click());
      expect(el.querySelector('[data-sibling-count]')?.textContent).toBe('1');
      expect(el.querySelector('[data-kit-state-block]')).not.toBeNull();
      expect(state.attempts).toBe(1);
    } finally {
      restoreErrors();
    }
  });

  test('un chargeur qui rejette une fois puis réussit rend l’écran après un clic sur « Réessayer »', async () => {
    await loadScreenFailure();
    let attempts = 0;
    const table = {
      recovered: {
        pattern: '/recovered',
        screen: () => {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('réseau coupé'));
          return Promise.resolve({ default: () => <p data-screen="recovered">Récupéré</p> });
        },
      },
    } as const;
    const { Router, navigate: go } = createRouter(table, NotFound, { screenFailure: ScreenFailure });
    act(() => go('/recovered', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
      await settleChunks();
      expect(el.querySelector('[data-kit-state-block]')).not.toBeNull();
      expect(attempts).toBe(1);

      const retry = retryButton(el);
      if (retry === null) throw new Error('« Réessayer » absent');
      act(() => retry.click());
      await settleChunks();

      expect(el.querySelector('[data-screen="recovered"]')).not.toBeNull();
      expect(el.querySelector('[data-kit-state-block]')).toBeNull();
      expect(attempts).toBe(2);
    } finally {
      restoreErrors();
    }
  });

  test('naviguer vers une route saine après un échec efface le bloc sans rester figé', async () => {
    await loadScreenFailure();
    const state = { attempts: 0 };
    const table = {
      ...brokenTable(state),
      healthy: { pattern: '/healthy', screen: () => Promise.resolve({ default: () => <p data-healthy>Sain</p> }) },
    } as const;
    const { Router, navigate: go } = createRouter(table, NotFound, { screenFailure: ScreenFailure });
    act(() => go('/broken', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
      await settleChunks();
      expect(el.querySelector('[data-kit-state-block]')).not.toBeNull();

      act(() => go('/healthy'));
      await settleChunks();

      expect(el.querySelector('[data-kit-state-block]')).toBeNull();
      expect(el.querySelector('[data-healthy]')).not.toBeNull();
    } finally {
      restoreErrors();
    }
  });

  test('un préalable d’écran rejeté rend l’état dans la seule zone de l’écran', async () => {
    await loadScreenFailure();
    const table = {
      screen: { pattern: '/', screen: () => Promise.resolve({ default: () => <p data-screen>Écran</p> }) },
    } as const;
    let prerequisiteAttempts = 0;
    const { Router, navigate: go } = createRouter(table, NotFound, {
      screenFailure: ScreenFailure,
      screenPrerequisite: () => {
        prerequisiteAttempts += 1;
        if (prerequisiteAttempts === 1) return Promise.reject(new Error('catalogue injoignable'));
        return Promise.resolve();
      },
    });
    act(() => go('/', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(
        <Router
          wrap={(screen) => (
            <>
              <ShellSibling />
              {screen}
            </>
          )}
          skeleton={<p data-skeleton>Attente</p>}
        />,
      );
      await settleChunks();

      expect(el.querySelector('[data-kit-state-block]')).not.toBeNull();
      expect(el.querySelector('[data-screen]')).toBeNull();

      const increment = el.querySelector('[data-sibling-increment]');
      if (!(increment instanceof HTMLElement)) throw new Error('frère dans wrap absent');
      act(() => increment.click());
      expect(el.querySelector('[data-sibling-count]')?.textContent).toBe('1');
    } finally {
      restoreErrors();
    }
  });

  const expectVariant = async (enLigne: boolean, kind: string): Promise<void> => {
    await loadScreenFailure();
    const state = { attempts: 0 };
    const { Router, navigate: go } = createRouter(brokenTable(state), NotFound, { screenFailure: ScreenFailure });
    act(() => go('/broken', true));
    const rendre = stubOnline(enLigne);
    const restoreErrors = silenceErrors();
    try {
      const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
      await settleChunks();

      const block = el.querySelector('[data-kit-state-block]');
      expect(block).not.toBeNull();
      expect(block?.getAttribute('data-kind')).toBe(kind);
      expect(retryButton(el)).not.toBeNull();
    } finally {
      restoreErrors();
      rendre();
    }
  };

  test('navigator.onLine vrai donne la variante error', async () => {
    await expectVariant(true, 'error');
  });

  test('navigator.onLine faux donne la variante offline', async () => {
    await expectVariant(false, 'offline');
  });

  test('hors ligne, l’écran s’ouvre de lui-même au retour du réseau', async () => {
    const state = { attempts: 0 };
    const { Router, navigate: go } = createRouter(brokenTable(state), NotFound, { screenFailure: ScreenFailure });
    act(() => go('/broken', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(<Router wrap={(screen) => screen} skeleton={<p data-skeleton>Attente</p>} />);
      await settleChunks();
      expect(el.querySelector('[data-broken]')).toBeNull();
      act(() => void window.dispatchEvent(new Event('online')));
      await settleChunks();
      expect(el.querySelector('[data-broken]')).not.toBeNull();
      expect(state.attempts).toBe(2);
    } finally {
      restoreErrors();
    }
  });

  test('un écran qui LÈVE rend le même état, et le réseau revenu ne le remonte pas en boucle', async () => {
    let renders = 0;
    const table = {
      crash: {
        pattern: '/crash',
        screen: () =>
          Promise.resolve({
            default: () => {
              renders += 1;
              throw new Error('panne de rendu');
            },
          }),
      },
    } as const;
    const { Router, navigate: go } = createRouter(table, NotFound, { screenFailure: ScreenFailure });
    act(() => go('/crash', true));
    const restoreErrors = silenceErrors();
    try {
      const el = mount(<Router wrap={(screen) => screen} skeleton={null} />);
      await settleChunks();
      expect(retryButton(el)).not.toBeNull();
      const before = renders;
      act(() => void window.dispatchEvent(new Event('online')));
      await settleChunks();
      expect(renders).toBe(before);
    } finally {
      restoreErrors();
    }
  });
});
