import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { ADMIN_PERMISSIONS_QUERY_KEY } from '@/lib/api/admin';
import { visibleAdminSections, type AdminPermissions } from '@/lib/admin/sections';
import { appQueryClient } from '@/lib/api/query-client';
import { loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { navigate } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import { adminIdentityFixture } from '@/test-support/admin-assertions';
import { mountAdminAt, resetAdminRouter } from '@/test-support/admin-router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AdminScreenFrame } from './admin-shell';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/admin/users');

/**
 * **LE CADRE D'ADMINISTRATION** (#7873) — un menu à gauche, toujours là,
 * repliable, et le contenu qui suit.
 *
 * Le témoin se lit sur MODERATOR : il porte `canManageConversations` sans le
 * rang, et un menu qui offrirait toutes les entrées à tout le monde passerait
 * un témoin écrit sur un BIGBOSS (leçon 261).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadAdminInterfaceCatalog('fr');
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  navigate('/', true);
  try {
    localStorage.clear();
  } catch {
    return;
  }
});

const MATRICE: AdminPermissions = {
  canAccessAdmin: true,
  canManageUsers: true,
  canManageGroups: true,
  canManageConversations: true,
  canViewAnalytics: true,
  canModerateContent: true,
  canViewAuditLogs: true,
  canManageNotifications: true,
  canManageTranslations: true,
  canManageAgent: false,
  canManageGame: false,
};

async function cadre(role: string): Promise<HTMLDivElement> {
  appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role, permissions: MATRICE });
  return mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <AdminScreenFrame language="fr" title="Comptes" back="admin">
        <p data-contenu>contenu</p>
      </AdminScreenFrame>
    </QueryClientProvider>,
  );
}

const entrees = (racine: ParentNode): readonly string[] =>
  [...racine.querySelectorAll('[data-admin-nav]')].map((n) => n.getAttribute('data-admin-nav') ?? '');

describe('le menu latéral d’administration', () => {
  test('offre les sections servies, anonymes compris, et le contenu à côté', async () => {
    const hote = await cadre('ADMIN');
    const menu = hote.querySelector('[data-admin-sidebar]');

    expect(entrees(menu ?? hote)).toEqual(visibleAdminSections(MATRICE, 'ADMIN').map((section) => section.id));
    expect(entrees(menu ?? hote)).toContain('anonymous');
    expect(entrees(menu ?? hote)).toContain('engagementScale');
    expect(hote.querySelector('[data-contenu]')?.textContent).toBe('contenu');
  });

  test('un MODERATOR n’y voit pas les conversations, que la passerelle lui refuserait', async () => {
    const menu = (await cadre('MODERATOR')).querySelector('[data-admin-sidebar]');
    expect(entrees(menu ?? document)).not.toContain('conversations');
  });

  test('un MODERATOR n’y voit pas le barème de points, réservé au rang d’administration (#8906)', async () => {
    const menu = (await cadre('MODERATOR')).querySelector('[data-admin-sidebar]');
    expect(entrees(menu ?? document)).not.toContain('engagementScale');
  });

  test('se replie en rail d’icônes, et s’en souvient', async () => {
    const hote = await cadre('ADMIN');
    const bascule = hote.querySelector<HTMLButtonElement>('[data-admin-sidebar-toggle]');

    expect(bascule?.getAttribute('aria-expanded')).toBe('true');
    act(() => bascule?.click());

    expect(hote.querySelector('[data-admin-sidebar]')?.getAttribute('data-folded')).toBe('true');
    expect(bascule?.getAttribute('aria-expanded')).toBe('false');

    mounter.unmountAll();
    expect((await cadre('ADMIN')).querySelector('[data-admin-sidebar]')?.getAttribute('data-folded')).toBe('true');
  });

  test('replié, chaque entrée garde son nom pour le lecteur d’écran', async () => {
    const hote = await cadre('ADMIN');
    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-sidebar-toggle]')?.click());

    const comptes = hote.querySelector('[data-admin-sidebar] [data-admin-nav="users"]');
    expect(comptes?.textContent).toContain('Comptes');
    expect(comptes?.getAttribute('title')).toBe('Comptes');
  });

  test('sur petit écran, le tiroir s’ouvre depuis l’en-tête et se ferme sur Échap', async () => {
    const hote = await cadre('ADMIN');
    expect(hote.querySelector('[data-admin-drawer]')).toBeNull();

    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-menu-open]')?.click());
    expect(entrees(hote.querySelector('[data-admin-drawer]') ?? document)).toContain('users');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(hote.querySelector('[data-admin-drawer]')).toBeNull();
  });

  describe('le focus du tiroir (#8876)', () => {
    const ouvrir = async () => {
      const hote = await cadre('ADMIN');
      const declencheur = hote.querySelector<HTMLButtonElement>('[data-admin-menu-open]');
      declencheur?.focus();
      act(() => declencheur?.click());
      return { hote, declencheur };
    };
    const tab = (shiftKey = false) =>
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
      });
    /* Le champ « Aller à… » (#10562) est dans l'ordre de tabulation, entre la croix et les entrées. */
    const focusables = (hote: HTMLElement) => [...(hote.querySelector('[role="dialog"]')?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])') ?? [])];

    test('à l’ouverture, le focus ENTRE dans le tiroir : sur son bouton de fermeture', async () => {
      const { hote } = await ouvrir();
      expect(document.activeElement).toBe(hote.querySelector('[data-admin-menu-close]'));
    });

    test('Tab depuis le dernier élément revient au premier, Maj+Tab depuis le premier va au dernier', async () => {
      const { hote } = await ouvrir();
      const items = focusables(hote);
      expect(items.length).toBeGreaterThan(2);
      items.at(-1)?.focus();
      await tab();
      expect(document.activeElement).toBe(items[0]);
      await tab(true);
      expect(document.activeElement).toBe(items.at(-1));
    });

    test('Tab avance d’un élément à la fois dans le tiroir — le focus ne s’échappe pas vers la page', async () => {
      const { hote } = await ouvrir();
      const items = focusables(hote);
      await tab();
      expect(document.activeElement).toBe(items[1]);
      expect(hote.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    });

    test('un focus tombé hors du tiroir (clic sur le voile) y est ramené par la touche Tab', async () => {
      const { hote } = await ouvrir();
      document.body.focus();
      await tab();
      expect(hote.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    });

    test('Échap ferme le tiroir et rend le focus au bouton de menu qui l’a ouvert', async () => {
      const { hote, declencheur } = await ouvrir();
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(hote.querySelector('[data-admin-drawer]')).toBeNull();
      expect(document.activeElement).toBe(declencheur);
    });

    test('le bouton de fermeture rend lui aussi le focus au bouton de menu', async () => {
      const { hote, declencheur } = await ouvrir();
      act(() => hote.querySelector<HTMLButtonElement>('[data-admin-menu-close]')?.click());
      expect(document.activeElement).toBe(declencheur);
    });

    test('suivre un lien du menu amène le focus au TITRE de l’écran, pas au bouton de menu', async () => {
      const { hote, declencheur } = await ouvrir();
      act(() => hote.querySelector<HTMLAnchorElement>('[data-admin-drawer] [data-admin-nav="users"]')?.click());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
      expect(hote.querySelector('[data-admin-drawer]')).toBeNull();
      expect(document.activeElement).not.toBe(declencheur);
      expect(document.activeElement).toBe(hote.querySelector('h1'));
    });
  });

  /* #8020 — le retour matériel de la coque Android rejoue `history.back()` :
     comme toute couche modale (`useBackDismiss`), le tiroir pose son entrée
     d'historique et se ferme sur `popstate`, au lieu de quitter l'écran. */
  test('le retour Android ferme le tiroir au lieu de quitter l’écran (#8020)', async () => {
    const hote = await cadre('ADMIN');

    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-menu-open]')?.click());
    expect(typeof (window.history.state as { readonly backDismiss?: unknown } | null)?.backDismiss).toBe('string');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(hote.querySelector('[data-admin-drawer]')).toBeNull();
  });
});

/**
 * L'EN-TÊTE À GAUCHE, LE TITRE DANS LE CONTENU (#8289) — la page Comptes montre
 * « ‹ Comptes » à gauche, son action principale (« Créer un compte ») en haut
 * à droite de l'en-tête, et son titre dans le contenu, où il est le seul
 * `<h1>` de la page.
 */
describe('« Aller à… » filtre le menu (#10562)', () => {
  const filtre = (racine: ParentNode) => racine.querySelector<HTMLInputElement>('[data-admin-sidebar] [data-admin-nav-filter]');
  const taper = (champ: HTMLInputElement | null, valeur: string) =>
    act(() => {
      if (champ === null) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(champ, valeur);
      champ.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const touche = (champ: HTMLInputElement | null, key: string) =>
    act(() => {
      champ?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });

  test('taper garde les seules sections dont le libellé ou le groupe contient chaque mot, sans accents', async () => {
    const hote = await cadre('BIGBOSS');
    const avant = entrees(hote.querySelector('[data-admin-sidebar]') ?? hote).length;
    await taper(filtre(hote), 'journal');
    expect(entrees(hote.querySelector('[data-admin-sidebar]') ?? hote)).toEqual(['audit']);
    await taper(filtre(hote), 'zzz');
    expect(entrees(hote.querySelector('[data-admin-sidebar]') ?? hote)).toEqual([]);
    expect(hote.querySelector('[data-admin-sidebar] [data-admin-nav-empty]')?.textContent).toBe('Aucune section ne correspond.');
    await touche(filtre(hote), 'Escape');
    expect(filtre(hote)?.value).toBe('');
    expect(entrees(hote.querySelector('[data-admin-sidebar]') ?? hote)).toHaveLength(avant);
  });

  test('Entrée suit la première section trouvée', async () => {
    const hote = await cadre('BIGBOSS');
    await taper(filtre(hote), 'comptes');
    await touche(filtre(hote), 'Enter');
    expect(window.location.pathname).toBe('/admin/users');
  });

  test('replié en rail, le menu ne porte pas de champ', async () => {
    const hote = await cadre('BIGBOSS');
    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-sidebar-toggle]')?.click());
    expect(filtre(hote)).toBeNull();
  });
});

describe('l’en-tête « ‹ Comptes » et son action', () => {
  test('le libellé suit le retour à gauche, l’action est à droite, et aucun titre n’est posé dans l’en-tête', async () => {
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role: 'ADMIN', permissions: MATRICE });
    const hote = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminScreenFrame
          language="fr"
          title="Comptes"
          back="admin"
          heading="content"
          backLabel="Comptes"
          actions={
            <button type="button" data-action-entete>
              Créer un compte
            </button>
          }
        >
          <h1 data-titre-contenu>Comptes</h1>
        </AdminScreenFrame>
      </QueryClientProvider>,
    );
    const entete = hote.querySelector('header');
    const enfants = [...(entete?.children ?? [])];

    expect(entete?.querySelector('h1')).toBeNull();
    expect(entete?.querySelector('[data-admin-back-label]')?.textContent).toBe('Comptes');
    const retour = enfants.findIndex((e) => e.matches('[data-admin-back]'));
    const action = enfants.findIndex((e) => e.querySelector('[data-action-entete]') !== null);
    expect(retour).toBeGreaterThanOrEqual(0);
    expect(action).toBeGreaterThan(retour);
    expect(hote.querySelectorAll('h1')).toHaveLength(1);
    expect(hote.querySelector('main [data-titre-contenu]')).not.toBeNull();
  });

  /**
   * L'EMPLACEMENT NE SE DIT QU'UNE FOIS (#12670). Quand l'écran pose son titre et son fil
   * d'Ariane dans le contenu, la barre du haut n'a plus rien à dire dès `md` : le menu
   * latéral et le fil couvrent le retour. Elle reste sur téléphone, où elle nomme le parent.
   * happy-dom ne fait pas de mise en page : on garde le CONTRAT de classes, que la recette
   * au navigateur (`check-admin-souverain`) mesure en vrai.
   */
  test('titre dans le contenu, sans action : la barre ne vit que sur téléphone (#12670)', async () => {
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role: 'ADMIN', permissions: MATRICE });
    const hote = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminScreenFrame language="fr" title="Comptes" back="admin" heading="content" backLabel="Tableau de bord">
          <h1>Comptes</h1>
        </AdminScreenFrame>
      </QueryClientProvider>,
    );
    const entete = hote.querySelector('[data-admin-header]');
    expect(entete?.className).toContain('md:hidden');
    expect(entete?.querySelector('[data-admin-back-label]')?.textContent).toBe('Tableau de bord');
  });

  test('sur téléphone, « ‹ Tableau de bord » est UN seul lien, nommé par sa destination, séparé du ☰ (#25402)', async () => {
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role: 'ADMIN', permissions: MATRICE });
    const hote = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminScreenFrame language="fr" title="Comptes" back="admin" heading="content" backLabel="Tableau de bord">
          <h1>Comptes</h1>
        </AdminScreenFrame>
      </QueryClientProvider>,
    );
    const retour = hote.querySelector('[data-admin-header] [data-admin-back]');
    expect(retour?.querySelector('[data-admin-back-label]')?.textContent).toBe('Tableau de bord');
    expect(retour?.getAttribute('aria-label')).toBe('Retour : Tableau de bord');
    expect(hote.querySelector('[data-admin-header]')?.className).toMatch(/\bgap-2\b/);
  });

  test('le nom du retour se dit en français correct sur chaque section, sans « à » devant un nom nu (#25536)', async () => {
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role: 'ADMIN', permissions: MATRICE });
    for (const section of ['Comptes', 'Communautés', 'Liens de partage'] as const) {
      const hote = await mounter.mount(
        <QueryClientProvider client={appQueryClient}>
          <AdminScreenFrame language="fr" title="Fiche" back="admin" heading="content" backLabel={section}>
            <h1>Fiche</h1>
          </AdminScreenFrame>
        </QueryClientProvider>,
      );
      const nom = hote.querySelector('[data-admin-header] [data-admin-back]')?.getAttribute('aria-label') ?? '';
      expect(nom).toBe(`Retour : ${section}`);
      expect(nom).not.toMatch(/ à [A-ZÉ]/);
      mounter.unmountAll();
    }
  });

  test('titre dans le contenu, avec une action : dès `md`, le retour s’efface et l’action reste', async () => {
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, { role: 'ADMIN', permissions: MATRICE });
    const hote = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminScreenFrame language="fr" title="Comptes" back="admin" heading="content" backLabel="Tableau de bord" actions={<button type="button">Créer</button>}>
          <h1>Comptes</h1>
        </AdminScreenFrame>
      </QueryClientProvider>,
    );
    const entete = hote.querySelector('[data-admin-header]');
    expect(entete?.className).not.toContain('md:hidden');
    expect(entete?.querySelector('[data-admin-back]')?.className).toContain('md:hidden');
    expect(entete?.querySelector('[data-admin-back-label]')?.className).toContain('md:hidden');
    expect(entete?.querySelector('[data-admin-header-actions]')?.className).toContain('md:ml-auto');
  });

  test('par défaut, l’en-tête garde son titre — les autres écrans ne bougent pas', async () => {
    const hote = await cadre('ADMIN');
    expect(hote.querySelector('header h1')?.textContent).toBe('Comptes');
    expect(hote.querySelector('[data-admin-back-label]')).toBeNull();
  });
});

/**
 * **LE MENU EST GROUPÉ** (#8876) — huit groupes titrés, dans l'ordre où ils se
 * lisent, et un groupe sans section visible n'est pas rendu. Replié en rail, le
 * titre cède la place à un séparateur : les groupes restent lisibles sans mot.
 */
describe('le menu latéral groupé', () => {
  const groupes = (racine: ParentNode): readonly string[] =>
    [...racine.querySelectorAll('[data-admin-nav-group]')].map((n) => n.getAttribute('data-admin-nav-group') ?? '');

  test('range les sections sous leur groupe, dans l’ordre des groupes', async () => {
    const hote = await cadre('ADMIN');
    const visibles = visibleAdminSections(MATRICE, 'ADMIN');
    const attendus = [...new Set(visibles.map((section) => section.group))];

    expect(groupes(hote)).toEqual(attendus);
    for (const groupe of hote.querySelectorAll('[data-admin-nav-group]')) {
      const id = groupe.getAttribute('data-admin-nav-group');
      const dedans = [...groupe.querySelectorAll('[data-admin-nav]')].map((n) => n.getAttribute('data-admin-nav'));
      expect(dedans).toEqual(visibles.filter((section) => section.group === id).map((section) => section.id));
    }
  });

  test('chaque groupe affiche son titre, déplié', async () => {
    const hote = await cadre('ADMIN');
    const titres = [...hote.querySelectorAll('[data-admin-sidebar] [data-admin-nav-group] > p')].map((p) => p.textContent);

    expect(titres.length).toBeGreaterThan(0);
    expect(titres.every((titre) => (titre ?? '').length > 0)).toBe(true);
  });

  test('replié, les titres cèdent la place à des séparateurs — et chaque entrée garde son nom', async () => {
    const hote = await cadre('ADMIN');
    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-sidebar-toggle]')?.click());

    expect(hote.querySelectorAll('[data-admin-sidebar] [data-admin-nav-group] > p')).toHaveLength(0);
    expect(hote.querySelectorAll('[data-admin-sidebar] [data-admin-nav-group] > hr').length).toBe(groupes(hote).length - 1);
    expect(hote.querySelector('[data-admin-sidebar] [data-admin-nav="users"]')?.getAttribute('title')).toBe('Comptes');
  });

  test('chaque entrée porte un GLYPHE du jeu d’administration, jamais un emoji', async () => {
    const hote = await cadre('ADMIN');
    for (const entree of hote.querySelectorAll('[data-admin-sidebar] [data-admin-nav]')) {
      expect(entree.querySelector('svg')).not.toBeNull();
      expect(entree.textContent ?? '').not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  test('un MODERATOR ne voit que les groupes qui portent au moins une de ses sections', async () => {
    const identite = adminIdentityFixture({ role: 'MODERATOR' });
    appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, identite);
    const hote = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminScreenFrame language="fr" title="Comptes" back="admin">
          <p>contenu</p>
        </AdminScreenFrame>
      </QueryClientProvider>,
    );
    const attendus = [...new Set(visibleAdminSections(identite.permissions, 'MODERATOR').map((section) => section.group))];

    expect(groupes(hote)).toEqual(attendus);
  });
});

describe('le retour et le menu restent dans l’espace courant (D-76)', () => {
  test('depuis /adm, chaque entrée du menu mène sous /adm', async () => {
    const hote = await mountAdminAt(mounter, '/adm/users', adminIdentityFixture({ role: 'ADMIN' }), '[data-admin-sidebar]');
    const liens = [...hote.querySelectorAll('[data-admin-sidebar] [data-admin-nav]')].map((lien) => lien.getAttribute('href') ?? '');

    expect(liens.length).toBeGreaterThan(0);
    expect(liens.filter((href) => !(href === '/adm' || href.startsWith('/adm/')))).toEqual([]);
    resetAdminRouter(mounter);
  });
});

/**
 * **LE CLAVIER VA DROIT AU BUT** (#12670) — `Ctrl/⌘ K` et `/` mènent à « Aller à… »
 * depuis n'importe quel écran (le rail replié se déplie, le tiroir s'ouvre sur un
 * téléphone), sans voler la frappe d'un champ ; ↑ ↓ Début Fin parcourent le menu.
 */
describe('le clavier mène au menu sans détour (#12670)', () => {
  const presser = (init: KeyboardEventInit, cible: EventTarget = window) =>
    act(() => {
      cible.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    });
  const champ = (racine: ParentNode, ou: string) => racine.querySelector<HTMLInputElement>(`${ou} [data-admin-nav-filter]`);
  const deplie = () => {
    try {
      localStorage.removeItem('meeshy.admin.sidebar.folded');
    } catch {
      /* stockage refusé : le menu se déplie par défaut */
    }
  };
  const ecran = (largeur: 'bureau' | 'telephone') => {
    const natif = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: largeur === 'bureau', media: query })) as unknown as typeof window.matchMedia;
    return () => {
      window.matchMedia = natif;
    };
  };

  test('Ctrl+K met le focus dans « Aller à… » du menu latéral', async () => {
    deplie();
    const restaure = ecran('bureau');
    const hote = await cadre('BIGBOSS');
    await presser({ key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(champ(hote, '[data-admin-sidebar]'));
    restaure();
  });

  test('⌘K aussi, et `/` hors d’un champ', async () => {
    deplie();
    const restaure = ecran('bureau');
    const hote = await cadre('BIGBOSS');
    await presser({ key: 'k', metaKey: true });
    expect(document.activeElement).toBe(champ(hote, '[data-admin-sidebar]'));
    (document.activeElement as HTMLElement | null)?.blur();
    await presser({ key: '/' });
    expect(document.activeElement).toBe(champ(hote, '[data-admin-sidebar]'));
    restaure();
  });

  test('`/` tapé DANS un champ reste un caractère', async () => {
    deplie();
    const restaure = ecran('bureau');
    const hote = await cadre('BIGBOSS');
    const saisie = document.createElement('input');
    hote.querySelector('[data-contenu]')?.append(saisie);
    saisie.focus();
    await presser({ key: '/' }, saisie);
    expect(document.activeElement).toBe(saisie);
    restaure();
  });

  test('rail replié : le raccourci le déplie, puis met le focus dans le champ', async () => {
    deplie();
    const restaure = ecran('bureau');
    const hote = await cadre('BIGBOSS');
    act(() => hote.querySelector<HTMLButtonElement>('[data-admin-sidebar-toggle]')?.click());
    expect(champ(hote, '[data-admin-sidebar]')).toBeNull();
    await presser({ key: 'k', ctrlKey: true });
    expect(hote.querySelector('[data-admin-sidebar]')?.getAttribute('data-folded')).toBe('false');
    expect(document.activeElement).toBe(champ(hote, '[data-admin-sidebar]'));
    restaure();
  });

  test('sur téléphone, le raccourci ouvre le tiroir sur son champ', async () => {
    deplie();
    const restaure = ecran('telephone');
    const hote = await cadre('BIGBOSS');
    await presser({ key: 'k', ctrlKey: true });
    expect(hote.querySelector('[data-admin-drawer]')).not.toBeNull();
    expect(document.activeElement).toBe(champ(hote, '[data-admin-drawer]'));
    restaure();
  });

  test('↓ depuis le champ va à la première entrée ; ↓ ↑ Début Fin parcourent le menu', async () => {
    deplie();
    const hote = await cadre('BIGBOSS');
    const liens = [...hote.querySelectorAll<HTMLAnchorElement>('[data-admin-sidebar] a[data-admin-nav]')];
    const saisie = champ(hote, '[data-admin-sidebar]');
    saisie?.focus();
    await presser({ key: 'ArrowDown' }, saisie ?? window);
    expect(document.activeElement).toBe(liens[0]);
    await presser({ key: 'ArrowDown' }, liens[0]);
    expect(document.activeElement).toBe(liens[1]);
    await presser({ key: 'ArrowUp' }, liens[1]);
    expect(document.activeElement).toBe(liens[0]);
    await presser({ key: 'End' }, liens[0]);
    expect(document.activeElement).toBe(liens.at(-1));
    await presser({ key: 'Home' }, liens.at(-1));
    expect(document.activeElement).toBe(liens[0]);
    await presser({ key: 'ArrowUp' }, liens[0]);
    expect(document.activeElement).toBe(saisie);
  });

  test('le champ annonce ses raccourcis', async () => {
    deplie();
    const hote = await cadre('BIGBOSS');
    expect(champ(hote, '[data-admin-sidebar]')?.getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K /');
  });
});
