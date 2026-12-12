import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { sessionStore } from '@/lib/api/session';
import { departureStore } from '@/lib/conversation-departure';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LensRow } from './lens-row';

/**
 * « SUPPRIMER » DANS LE MENU D'UNE LIGNE A UN EFFET (#7285) — il DEMANDE la
 * suppression de CETTE conversation, que l'hôte de la coquille confirme ; il
 * ne part jamais vers les actions de drapeaux (épingler, archiver…).
 *
 * CE TÉMOIN ÉPINGLE SA LANGUE (#23475). Il cherche son entrée par son libellé
 * FRANÇAIS, et ce libellé est rendu par
 * `translate(currentInterfaceLanguage(), 'rowActions.delete')` —
 * `currentInterfaceLanguage()` lisant `document.documentElement.lang`. Le DOM
 * global happy-dom est un singleton de PROCESSUS (`ensureHappyDomRegistered`
 * ne réenregistre pas ce qu'un voisin a déjà enregistré) et une vingtaine de
 * fichiers du web y posent `lang = 'en' | 'de' | 'ar' | 'es'` : le dernier à
 * l'avoir posé décidait de la langue de ce témoin. Mesuré sur `dev`
 * (run 48906417174, 40 470 verts, 1 rouge) et reproduit à l'identique en
 * chargeant le catalogue `en` et en posant `lang = 'en'` — le `find` ne
 * trouvait rien, et `undefined?.dataset` se lisait comme un composant qui
 * aurait oublié son `data-destructive`.
 *
 * La langue se pose donc dans le CORPS, juste avant le rendu : un `beforeAll`
 * ne suffit pas, le travail asynchrone d'un fichier voisin pouvant atterrir
 * après lui. `CLAUDE.md` racine, § « Avant de proposer une PR », point 3.
 *
 * ET IL ÉPINGLE AUSSI L'IDENTITÉ DE SON LECTEUR (#23487) — c'était la VRAIE
 * cause du rouge de `dev`, que #23475 avait manquée. `lens-row.tsx` ne dérive
 * `guest` et `account` d'aucune prop : il les lit sur `sessionStore`, un
 * singleton de MODULE partagé par tous les fichiers d'un processus `bun test`.
 * Un voisin qui le laisse en `status: 'guest'` rend `hasAccount` faux
 * (`lawInputOf`), donc `actions.hide` faux, donc « Supprimer » ABSENT — et les
 * libellés restent en français, ce qui disqualifie la langue comme cause.
 *
 * Mesuré en CI (run 48923907462, sha `5796ff46`, qui CONTIENT le correctif de
 * #23475) : `Received: [ "Épingler", "Silence", "Non lu", "Mode de lecture",
 * "Archiver" ]`, reproduit à l'identique par la seule ligne
 * `sessionStore.setState({ session: { status: 'guest' } })`.
 *
 * Le témoin DÉCLARE son lecteur par `viewerId` ; le composant ne l'écoute pas
 * pour ces deux verdicts. **La matrice servie à un témoin est un FAIT du
 * témoin** (leçon du cycle 247) : elle se pose, elle ne s'hérite pas.
 */

const conversation = {
  id: 'c-lyon',
  type: 'group',
  title: 'Équipe Lyon',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 4,
  participants: [],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

/** La langue d'interface que ce fichier SERT, posée là où rien ne peut plus la
 *  changer entre la pose et la lecture. */
const LANGUE = 'fr';

/** LE LECTEUR que ce fichier SERT : un compte, jamais un invité — c'est ce que
 *  `viewerId` déclare, et ce que `lens-row` lit en réalité sur `sessionStore`. */
const LECTEUR = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  departureStore.setState({ request: null, failure: null });
});

describe('LensRow — « Supprimer » demande la suppression de la ligne', () => {
  test('le menu offre « Supprimer » et son choix pose la demande, sans action de drapeau', () => {
    const flagActions: string[] = [];
    document.documentElement.lang = LANGUE;
    sessionStore.setState({ session: LECTEUR } as Parameters<typeof sessionStore.setState>[0]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ul>
          <LensRow
            conversation={conversation}
            languages={['fr']}
            viewerId="u-moi"
            flags={{ isPinned: false, isMuted: false, isArchived: false }}
            unreadCount={0}
            onRowAction={(_, id) => flagActions.push(id)}
          />
        </ul>,
      );
    });

    act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click());

    /* Le menu est un PORTAIL vers `document.body` : la requête se borne au
       panneau que CE bouton vient d'ouvrir — `document.body` entier porte
       aussi ce que les fichiers voisins y ont laissé, et un `menuitem`
       rémanent rendrait le même rouge sous une autre cause. */
    const panels = [...document.body.querySelectorAll<HTMLElement>('[role="menu"]')];
    expect(panels.length).toBe(1);
    const labels = [...panels[0]!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    /* Jugé AVANT le `data-destructive` : sans cette ligne, une entrée absente
       et une entrée non destructive rendent le même `undefined`. */
    expect(labels.map((b) => b.textContent)).toContain('Supprimer');
    const remove = labels.find((b) => b.textContent === 'Supprimer');
    expect(remove?.dataset.destructive).toBe('true');
    act(() => remove?.click());

    expect(departureStore.getState().request).toEqual({ conversationId: 'c-lyon', kind: 'delete', returnToList: false });
    expect(flagActions).toEqual([]);
  });
});
