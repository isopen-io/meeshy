import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { handInviteStatus, inviteStatusOf, takeInviteStatus } from '@/lib/communities/invite-status';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubPrototype } from '@/test-support/prototype-patch';

import { EN_MOUVEMENT } from '../../scripts/lib/reach-at-rest.mjs';

import { CommunityNewMembers } from './community-new-members';

/**
 * « AJOUTER DES MEMBRES » À LA CRÉATION (#6376) — rien avant la première
 * lettre, les amis répondent dès elle, on coche puis on retire d'un geste, et
 * le détail ouvert dit une fois ce que l'invitation a donné.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

const restorers: (() => void)[] = [];

/**
 * La sortie de la pastille se met en scène (#18318) : ce que le témoin lit —
 * « inerte, le temps de sa sortie » — n'existe que si le mouvement est permis ET
 * si l'animation ne finit pas dans le même tour. `bun test` partage UN processus :
 * un `matchMedia` ou un `animate` laissé par un autre fichier la rendait
 * instantanée (rouge de dev, run 50325402401). On épingle donc les deux.
 */
beforeEach(() => {
  restorers.push(
    stubGlobal(window, 'matchMedia', () => ({ matches: false, media: '', addEventListener: () => {}, removeEventListener: () => {} })),
    stubPrototype(HTMLElement.prototype, 'animate', () => ({ finished: new Promise<void>(() => {}), cancel: () => {} })),
  );
});

afterEach(() => {
  mounter.unmountAll();
  restorers.splice(0).reverse().forEach((restore) => restore());
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function Host({ seen }: { readonly seen: (ids: readonly string[]) => void }) {
  const queryClient = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))[0];
  const deps = { source: 'fixtures' as const, transport: {} as HttpTransport, queryClient, isOnline: () => true };
  const [chosen, setChosen] = useState<ReadonlyMap<string, PersonSummary>>(new Map());
  seen([...chosen.keys()]);
  const toggle = (person: PersonSummary) =>
    setChosen((current) => {
      const next = new Map(current);
      if (next.has(person.id)) next.delete(person.id);
      else next.set(person.id, person);
      return next;
    });
  return <CommunityNewMembers deps={deps} language="fr" chosen={chosen} onToggle={toggle} />;
}

async function mountHost() {
  const chosen: { current: readonly string[] } = { current: [] };
  const host = await mounter.mount(<Host seen={(ids) => (chosen.current = ids)} />);
  return { host, chosen };
}

const candidate = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-community-new-members-candidate="${userId}"]`);
const chip = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-community-new-members-chosen="${userId}"]`);

describe('ajouter des membres à la création', () => {
  test('la section se nomme et ne propose personne avant la première lettre (comme iOS)', async () => {
    const { host } = await mountHost();
    expect(host.querySelector('h2')?.textContent).toBe('Ajouter des membres');
    expect(host.querySelector<HTMLInputElement>('[data-community-new-members-search]')?.placeholder).toBe('Rechercher');
    expect(host.querySelector('[data-community-new-members-candidate]')).toBeNull();
  });

  test('dès une lettre, les amis répondent ; cocher choisit, la pastille retire', async () => {
    const { host, chosen } = await mountHost();
    typeInto(host.querySelector<HTMLInputElement>('[data-community-new-members-search]'), 'b');
    await mounter.settle();
    expect(candidate('u-bruno')?.getAttribute('aria-checked')).toBe('false');
    await mounter.click(candidate('u-bruno'));
    expect(chosen.current).toEqual(['u-bruno']);
    expect(candidate('u-bruno')?.getAttribute('aria-checked')).toBe('true');
    expect(chip('u-bruno')?.getAttribute('aria-label')).toBe('Retirer Bruno Laurent');
    await mounter.click(chip('u-bruno'));
    expect(chosen.current).toEqual([]);
    expect(chip('u-bruno')?.closest('[inert]') ?? null).not.toBeNull();
  });

  test('une recherche sans réponse le dit', async () => {
    const { host } = await mountHost();
    typeInto(host.querySelector<HTMLInputElement>('[data-community-new-members-search]'), 'zzzz');
    await mounter.settle();
    expect(host.querySelector('[data-community-new-members-empty]')?.textContent).toMatch(/Aucune personne trouvée|Recherche…/);
  });
});

describe('ce que la création remet au détail', () => {
  test('la phrase de l’invitation est remise UNE fois, puis oubliée', () => {
    handInviteStatus('c-new', inviteStatusOf('fr', { status: 'done', invited: 2, already: 0, refused: 1, failed: 0, throttled: 0 }));
    expect(takeInviteStatus('c-new')).toBe('2 personnes ont rejoint la communauté. Certaines personnes n’ont pas pu être ajoutées.');
    expect(takeInviteStatus('c-new')).toBeNull();
  });
});

/**
 * #24558 — LA PASTILLE QUI ENTRE EST RECONNUE PAR LE GARDE DE NAVIGATEUR.
 *
 * `--layer-scale: 0.85` sur la pastille (#18318) fait rendre **37** à
 * `getBoundingClientRect().height` d'un bouton qui déclare `minHeight: 44` et
 * qui l'EST au repos : la boîte rendue est la boîte TRANSFORMÉE. Le garde de
 * navigateur attend donc la fin du mouvement avant de mesurer, et il reconnaît
 * « ce qui entre » par le sélecteur `EN_MOUVEMENT` de `lib/reach-at-rest.mjs`.
 *
 * Ce témoin COUPLE les deux : il échoue si l'enveloppe de la pastille cesse de
 * se déclarer en mouvement, comme si quelqu'un resserre le sélecteur du garde.
 * Sans lui, les deux moitiés peuvent diverger en silence — et c'est exactement
 * ce qui est arrivé : la règle existait pour le `<dialog>` depuis #18362 et
 * n'avait pas suivi la seconde famille d'éléments animés.
 */
describe("la pastille choisie se déclare EN MOUVEMENT, comme le garde l'attend", () => {
  test("son enveloppe correspond au sélecteur que le garde de navigateur attend au repos", async () => {
    const { host } = await mountHost();

    typeInto(host.querySelector<HTMLInputElement>('[data-community-new-members-search]'), 'b');
    await mounter.settle();
    await mounter.click(candidate('u-bruno'));

    expect(chip('u-bruno')?.closest(EN_MOUVEMENT) ?? null).not.toBeNull();
  });

  test("et le bouton déclare bien 44 — c'est la MESURE pendant le mouvement qui mentait, pas la cible", async () => {
    const { host } = await mountHost();

    typeInto(host.querySelector<HTMLInputElement>('[data-community-new-members-search]'), 'b');
    await mounter.settle();
    await mounter.click(candidate('u-bruno'));

    expect(chip('u-bruno')?.style.minHeight).toBe('44px');
  });
});
