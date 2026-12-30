import { stubPrototype } from '@/test-support/prototype-patch';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import type { ShareLinkUpdateOutcome } from '@/lib/api/link-actions';
import type { ShareLinkStats } from '@/lib/api/link-stats';
import type { MyShareLink, ShareLinkPatch, ShareLinkPolicy } from '@/lib/api/links';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createRouter, navigate } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { stubOnline } from '@/test-support/navigator-online';

import ShareLinkScreen from './share-link';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ArrivalCountries, arrivalAge, ConfigurationCard, InviteLinkCard, LinkStatTiles, RecentArrivals, ShareLinkEntries, ShareLinkResetUses } from './share-link-detail-parts';
import { EditLinkForm } from './share-link-edit';

/**
 * LA PAGE DU CRÉATEUR D'UN LIEN (#7797) — ce que les pièces DISENT et ce que
 * chaque geste déclenche : la carte, les tuiles (valeurs ou « — »), les
 * arrivées, la configuration en lecture, et l'édition optimiste avec son
 * retour arrière.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadInviteCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  ensureHappyDomRegistered({ url: 'http://localhost/links/share/mshy_l1' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

const noop = () => undefined;
const plain = (html: string) => html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');

const POLICY: ShareLinkPolicy = {
  maxConcurrentUsers: 50,
  requireAccount: false,
  requireNickname: true,
  requireEmail: false,
  requireBirthday: false,
  allowAnonymousMessages: true,
  allowAnonymousImages: true,
  allowAnonymousFiles: false,
  allowViewHistory: true,
  allowedLanguages: [],
};

const link = (overrides: Partial<MyShareLink> = {}): MyShareLink => ({
  id: 'l1',
  linkId: 'mshy_l1',
  identifier: null,
  name: 'Nova Club — Discord',
  isActive: true,
  currentUses: 412,
  maxUses: null,
  expiresAt: '2026-10-01T21:59:00.000Z',
  createdAt: '2026-09-02T09:00:00.000Z',
  conversationTitle: 'Nova Club',
  conversationId: null,
  inactiveReason: null,
  description: 'Viens, on commente l’épisode.',
  policy: POLICY,
  ...overrides,
});

const NOW = new Date('2026-09-24T12:00:00.000Z');

const STATS: ShareLinkStats = {
  visits: 1284,
  arrivals: 412,
  anonymousArrivals: 157,
  arrivalsByLanguage: [
    { code: 'fr', count: 3 },
    { code: 'ko', count: 1 },
  ],
  arrivalsByCountry: [],
  recentArrivals: [
    { participantId: 'p1', displayName: 'Priya', avatar: null, isAnonymous: true, country: 'IN', language: 'en', joinedAt: '2026-09-24T11:58:00.000Z' },
    { participantId: 'p2', displayName: 'Kwame', avatar: null, isAnonymous: false, country: null, language: null, joinedAt: '2026-09-24T11:00:00.000Z' },
  ],
};

describe('la carte du lien', () => {
  test('le groupe, la date, l’adresse lisible, le message, puis Copier · QR · Partager · Modifier — l’état n’est dit qu’une fois, par l’interrupteur', () => {
    const html = renderToStaticMarkup(<InviteLinkCard language="fr" link={link()} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
    const text = plain(html);
    expect(text).toContain('Nova Club');
    expect(text).toContain('Créé le 2 sept. 2026');
    expect(text).not.toContain('Actif');
    expect(html).not.toContain('data-share-link-status');
    expect(text).toContain('meeshy.me/chat/mshy_l1');
    expect(text).not.toContain('https://');
    expect(text).toContain('« Viens, on commente l’épisode. »');
    expect(html.match(/data-share-link-action="([a-z]+)"/gu)).toEqual(['copy', 'qr', 'share', 'edit'].map((name) => `data-share-link-action="${name}"`));
    expect(html.match(/data-kit-action-hit/gu)?.length).toBe(4);
  });

  test('le nom accessible du billet porte le groupe, l’adresse et l’état', () => {
    const html = renderToStaticMarkup(<InviteLinkCard language="fr" link={link({ isActive: false })} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
    const label = /data-share-link-hero[^>]*aria-label="([^"]+)"|aria-label="([^"]+)"[^>]*data-share-link-hero/u.exec(html);
    const name = label?.[1] ?? label?.[2] ?? '';
    expect(name).toContain('Nova Club');
    expect(name).toContain('meeshy.me/chat/mshy_l1');
    expect(name).toContain('Inactif');
  });

  test('un lien fermé : la cause se lit sur le billet', () => {
    const html = renderToStaticMarkup(
      <InviteLinkCard language="fr" link={link({ isActive: false, inactiveReason: 'CONVERSATION_CLOSED' })} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />,
    );
    expect(html).toContain('data-share-link-reason');
  });

  test('copié : le bouton le dit par son mot et une coche, sans devenir un interrupteur', () => {
    const html = renderToStaticMarkup(<InviteLinkCard language="fr" link={link()} url="https://meeshy.me/chat/mshy_l1" copied onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
    expect(plain(html)).toContain('Copié');
    expect(html).not.toContain('data-kind="active"');
    expect(html).not.toContain('aria-pressed');
    expect(html).toContain('link-check');
  });

  test('les quatre disques sont du verre de la page, pas celui d’un média', () => {
    const html = renderToStaticMarkup(<InviteLinkCard language="fr" link={link()} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
    expect(html.match(/data-glass-tone="theme"/gu)?.length).toBe(4);
  });

  test('une politique pas encore lue : Modifier attend, et le dit', () => {
    const html = renderToStaticMarkup(<InviteLinkCard language="fr" link={link({ policy: null })} url="https://meeshy.me/chat/mshy_l1" copied={false} onShare={noop} onCopy={noop} onCode={noop} onEdit={noop} />);
    expect(html).toContain('La configuration de ce lien se charge…');
    expect(html).toMatch(/data-share-link-action="edit"[\s\S]*?aria-disabled="true"/u);
  });
});

describe('les entrées d’un lien plafonné', () => {
  test('une jauge sous l’interrupteur : la part prise et les places restantes', () => {
    const html = renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ currentUses: 12, maxUses: 50 })} now={NOW} />);
    const text = plain(html);
    expect(text).toContain('Entrées');
    expect(text).toContain('24 % du quota');
    expect(text).toContain('Places restantes : 38');
    expect(html).toContain('data-kit-meter');
  });

  test('plein : « Complet »', () => {
    expect(plain(renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ currentUses: 50, maxUses: 50 })} now={NOW} />))).toContain('Complet');
  });

  test('sans plafond : le nombre d’entrées sans jauge, et la configuration ne le redit pas', () => {
    const html = renderToStaticMarkup(<ShareLinkEntries language="fr" link={link({ maxUses: null })} now={NOW} />);
    expect(html).toContain('data-share-link-entries');
    expect(html).not.toContain('data-kit-meter');
    expect(renderToStaticMarkup(<ConfigurationCard language="fr" policy={POLICY} />)).not.toContain('data-share-link-config="uses"');
  });

  test('plafonné : la configuration ne redit pas le remplissage', () => {
    expect(renderToStaticMarkup(<ConfigurationCard language="fr" policy={POLICY} />)).not.toContain('data-share-link-config="uses"');
  });
});

describe('remettre le compteur à zéro', () => {
  test('dès qu’une entrée est comptée, le pied de fiche l’offre', () => {
    const html = renderToStaticMarkup(<ShareLinkResetUses language="fr" link={link({ currentUses: 3 })} disabled={false} onPress={noop} />);
    expect(plain(html)).toContain('Remettre le compteur à zéro');
    expect(html).toContain('data-share-link-reset');
  });

  test('un compteur à zéro n’a rien à remettre', () => {
    expect(renderToStaticMarkup(<ShareLinkResetUses language="fr" link={link({ currentUses: 0 })} disabled={false} onPress={noop} />)).toBe('');
  });
});

describe('les arrivées par pays', () => {
  test('une barre par pays : drapeau, nom et part', () => {
    const html = renderToStaticMarkup(<ArrivalCountries language="fr" stats={{ ...STATS, arrivalsByCountry: [{ country: 'FR', count: 3 }, { country: 'CM', count: 1 }] }} />);
    const text = plain(html);
    expect(text).toContain('Arrivées par pays');
    expect(text).toContain('France');
    expect(text).toContain('75 %');
    expect(text).toContain('Cameroun');
    expect(text).toContain('25 %');
    expect(html.match(/data-share-link-country=/gu)?.length).toBe(2);
  });

  test('aucun pays servi : la section ne se dessine pas', () => {
    expect(renderToStaticMarkup(<ArrivalCountries language="fr" stats={STATS} />)).toBe('');
  });
});

describe('« Voir les N arrivées »', () => {
  test('répond au toucher avant que la liste arrive', () => {
    const html = renderToStaticMarkup(<RecentArrivals language="fr" linkId="mshy_l1" stats={{ ...STATS, arrivals: 412 }} now={NOW} />);
    expect(html).toMatch(/data-share-link-arrivals-all[^>]*class="[^"]*btn-press-fade|class="[^"]*btn-press-fade[^"]*"[^>]*data-share-link-arrivals-all/u);
  });
});

describe('Visites / Arrivées / Sans compte', () => {
  test('servies : les trois valeurs, formatées', () => {
    const text = renderToStaticMarkup(<LinkStatTiles language="fr" stats={STATS} />).replace(/<[^>]+>/gu, '');
    expect(text).toMatch(/1\s284\s*Visites/u);
    expect(text).toMatch(/412\s*Arrivées/u);
    expect(text).toMatch(/157\s*Sans compte/u);
  });

  test('pas encore servies : « — », dit « pas encore mesuré », jamais zéro', () => {
    const html = renderToStaticMarkup(<LinkStatTiles language="fr" stats={null} />);
    expect(plain(html)).toContain('pas encore mesuré');
    expect(html).toContain('data-share-link-stats-unavailable');
    expect(plain(html)).not.toMatch(/\b0\b/u);
  });

  test('première lecture sans cache : la même forme, marquée occupée — aucune roue', () => {
    const html = renderToStaticMarkup(<LinkStatTiles language="fr" stats={undefined} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('data-share-link-stats-unavailable');
  });
});

describe('arrivés récemment', () => {
  test('nom, drapeau nommé, badge « sans compte » pour les seuls invités, ancienneté', () => {
    const html = renderToStaticMarkup(<RecentArrivals language="fr" linkId="mshy_l1" stats={STATS} now={NOW} />);
    expect(html).toContain('🇮🇳');
    expect(html).toContain('aria-label="Inde"');
    expect(html.match(/data-share-link-arrival-anonymous/gu)).toHaveLength(1);
    expect(plain(html)).toContain('Priya');
    expect(plain(html)).toContain('il y a 2 min');
  });

  test('personne encore : l’état vide le dit', () => {
    const html = renderToStaticMarkup(<RecentArrivals language="fr" linkId="mshy_l1" stats={{ ...STATS, arrivals: 0, recentArrivals: [] }} now={NOW} />);
    expect(plain(html)).toContain('Aucune arrivée');
  });

  test('plus d’arrivées que les récentes : « Voir les N arrivées » mène à la liste complète', () => {
    const html = renderToStaticMarkup(<RecentArrivals language="fr" linkId="mshy_l1" stats={STATS} now={NOW} />);
    expect(plain(html)).toContain('Voir les 412 arrivées');
    expect(html).toContain('href="/links/share/mshy_l1/arrivals"');
  });

  test('toutes les arrivées sont déjà là : aucun renvoi vers la liste', () => {
    const html = renderToStaticMarkup(<RecentArrivals language="fr" linkId="mshy_l1" stats={{ ...STATS, arrivals: 2 }} now={NOW} />);
    expect(html).not.toContain('data-share-link-arrivals-all');
  });

  test('l’ancienneté suit la langue de l’interface', async () => {
    expect(arrivalAge('2026-09-24T11:00:00.000Z', NOW, 'en')).toBe('1 hr. ago');
    expect(arrivalAge('2026-09-23T11:00:00.000Z', NOW, 'fr')).toBe('hier');
  });
});

describe('la configuration, en lecture', () => {
  test('droits cochés ou barrés, conditions, limites et langues', () => {
    const html = renderToStaticMarkup(<ConfigurationCard language="fr" policy={POLICY} />);
    const text = plain(html);
    expect(text).toContain('Compte Meeshy Facultatif');
    expect(text).toContain('Demander aux invités Compte Meeshy Facultatif Pseudo Obligatoire');
    expect(text).not.toContain('Utilisations');
    expect(text).toContain('En même temps 50 max');
    expect(text).not.toMatch(/Expire le/u);
    expect(text).toContain('Toutes les langues');
    expect(text).toContain('Fichiers non autorisé');
    expect(text).not.toContain('Modifier');
  });

  test('compte obligatoire : plus aucune rangée « demandée » ne s’ajoute au compte', () => {
    const text = plain(renderToStaticMarkup(<ConfigurationCard language="fr" policy={{ ...POLICY, requireAccount: true }} />));
    expect(text).toContain('Compte Meeshy Obligatoire');
    expect(text).not.toContain('Pseudo');
    expect(text).not.toContain('Rien');
  });

  test('sans politique lue : elle le dit, sans rien inventer', () => {
    const html = renderToStaticMarkup(<ConfigurationCard language="fr" policy={null} />);
    expect(plain(html)).toContain('La configuration de ce lien se charge…');
    expect(html).not.toContain('Facultatif');
  });
});

type Saved = { readonly patches: ShareLinkPatch[] };

function mountForm(
  options: { readonly base?: MyShareLink; readonly outcome?: ShareLinkUpdateOutcome } = {},
): { readonly host: HTMLDivElement; readonly saved: Saved; readonly calls: string[] } {
  const saved: Saved = { patches: [] };
  const calls: string[] = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  const base = options.base ?? link();
  act(() => {
    root.render(
      <EditLinkForm
        language="fr"
        link={base}
        policy={base.policy ?? POLICY}
        now={() => NOW}
        onSave={async (patch) => {
          saved.patches.push(patch);
          return options.outcome ?? 'done';
        }}
        onToggleActive={() => calls.push('toggle')}
        onDelete={() => calls.push('delete')}
      />,
    );
  });
  return { host: container, saved, calls };
}

async function submit(host: HTMLElement) {
  const form = host.querySelector<HTMLFormElement>('[data-link-edit-form]');
  await act(async () => {
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

async function press(element: Element | null) {
  await act(async () => {
    (element as HTMLElement | null)?.click();
  });
}

describe('l’édition', () => {
  test('le formulaire s’ouvre sur ce que le lien EST', () => {
    const { host } = mountForm();
    expect(host.querySelector<HTMLInputElement>('#link-edit-name')?.value).toBe('Nova Club — Discord');
    expect(host.querySelector<HTMLTextAreaElement>('#link-edit-message')?.value).toBe('Viens, on commente l’épisode.');
    expect(host.querySelector<HTMLSelectElement>('#link-edit-expiration')?.value).toBe('keep');
    expect(host.querySelector('[data-link-rule="allLanguages"]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-link-rule="allowAnonymousFiles"]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('Enregistrer n’envoie que ce qui a changé', async () => {
    const { host, saved } = mountForm();
    typeInto(host.querySelector('#link-edit-name'), 'Nova — soirée');
    await press(host.querySelector('[data-link-rule="allowAnonymousFiles"]'));
    await submit(host);
    expect(saved.patches).toEqual([{ name: 'Nova — soirée', allowAnonymousFiles: true }]);
  });

  test('un refus de la passerelle rend au formulaire ce que le lien ÉTAIT (retour arrière)', async () => {
    const { host, saved } = mountForm({ outcome: 'failed' });
    typeInto(host.querySelector('#link-edit-name'), 'Autre nom');
    await submit(host);
    expect(saved.patches).toHaveLength(1);
    expect(host.querySelector<HTMLInputElement>('#link-edit-name')?.value).toBe('Nova Club — Discord');
  });

  test('une sélection de langues : choisir, puis décocher « Toutes les langues »', async () => {
    const { host, saved } = mountForm();
    await press(host.querySelector('[data-link-rule="allLanguages"]'));
    await press(host.querySelector('[data-link-language="ko"]'));
    await press(host.querySelector('[data-link-language="fr"]'));
    expect(host.querySelector('[data-link-language="ko"]')?.getAttribute('aria-pressed')).toBe('true');
    await submit(host);
    expect(saved.patches).toEqual([{ allowedLanguages: ['fr', 'ko'] }]);
  });

  test('aucune langue choisie : le refus se dit, et rien ne part', async () => {
    const { host, saved } = mountForm();
    await press(host.querySelector('[data-link-rule="allLanguages"]'));
    await submit(host);
    expect(saved.patches).toEqual([]);
    expect(host.querySelector('[data-link-edit-languages]')?.parentElement?.textContent).toContain('Choisis au moins une langue.');
  });

  test('une limite hors bornes se refuse SOUS son champ', async () => {
    const { host, saved } = mountForm();
    await press(host.querySelector('[data-link-rule="limitUses"]'));
    typeInto(host.querySelector('#link-edit-max-uses'), '0');
    await submit(host);
    expect(saved.patches).toEqual([]);
    expect(host.querySelector('#link-edit-max-uses')?.getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector('#link-edit-max-uses-error')?.textContent?.replace(/\s/gu, ' ')).toContain('entre 1 et 10 000');
  });

  test('actif : « Désactiver » et « Supprimer » ; supprimer DEMANDE confirmation (l’hôte ouvre le dialogue)', async () => {
    const { host, calls } = mountForm();
    const actions = [...host.querySelectorAll('[data-share-link-action]')].map((node) => node.getAttribute('data-share-link-action'));
    expect(actions).toEqual(['disable', 'delete']);
    await press(host.querySelector('[data-share-link-action="delete"]'));
    await press(host.querySelector('[data-share-link-action="disable"]'));
    expect(calls).toEqual(['delete', 'toggle']);
  });

  test('désactivé à la main : « Activer » ; conversation fermée : ni l’un ni l’autre', () => {
    const revoked = mountForm({ base: link({ isActive: false, inactiveReason: 'REVOKED' }) });
    expect(revoked.host.querySelector('[data-share-link-action="activate"]')).not.toBeNull();
    act(() => mounted?.root.unmount());
    const closed = mountForm({ base: link({ isActive: false, inactiveReason: 'CONVERSATION_CLOSED' }) });
    expect(closed.host.querySelector('[data-share-link-action="activate"], [data-share-link-action="disable"]')).toBeNull();
    expect(closed.host.querySelector('[data-share-link-action="delete"]')).not.toBeNull();
  });
});

const screenMounter = createActMounter();
const screenRestores: RendreGlobal[] = [];
afterEach(() => {
  screenMounter.unmountAll();
  for (const restore of screenRestores.splice(0).reverse()) restore();
  appQueryClient.clear();
});

async function mountShareLinkDetail(linkId: string): Promise<HTMLDivElement> {
  const { Router } = createRouter(
    { detail: { pattern: '/links/share/$link', screen: async () => ({ default: ShareLinkScreen }) } },
    () => <p>absent</p>,
  );
  navigate(`/links/share/${linkId}`, true);
  const host = await screenMounter.mount(<Router wrap={(children) => children} skeleton={null} />);
  for (let attempt = 0; attempt < 40 && host.querySelector('[data-links-more]') === null; attempt += 1) await screenMounter.settle();
  return host;
}

async function openDeleteConfirmation(host: HTMLDivElement): Promise<void> {
  await screenMounter.click(host.querySelector<HTMLButtonElement>('[data-links-more]'));
  await screenMounter.click(host.querySelector<HTMLButtonElement>('[data-links-more-action="delete"]'));
  for (let attempt = 0; attempt < 10 && host.querySelector('[data-confirm-dialog="deleteShareLink"]') === null; attempt += 1) await screenMounter.settle();
}

describe('supprimer un lien de partage, pendant l’attente de la passerelle', () => {
  beforeAll(() => {
    sessionStore.setState({
      session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u1', username: 'aissa', displayName: 'Aïssa' } } as unknown as AuthenticatedSession,
    });
  });
  afterAll(() => {
    sessionStore.setState({ session: { status: 'anonymous' } });
  });

  test('le cache vidé optimistement, la fiche et la confirmation busy restent jusqu’au résultat', async () => {
    const host = await mountShareLinkDetail('mshy_equipe-deploiement_7f3a');
    await openDeleteConfirmation(host);
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteShareLink"] [data-confirm="confirm"]');
    expect(confirm).not.toBeNull();
    /* Clic SYNCHRONE : la suppression optimiste a déjà vidé le cache, la
       promesse n’a pas encore répondu. La fiche et la confirmation busy
       doivent tenir pendant cet intervalle. */
    act(() => {
      confirm?.click();
    });
    expect(host.querySelector('[data-share-link-layout]')).not.toBeNull();
    const busy = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteShareLink"] [data-confirm="confirm"]');
    expect(busy?.hasAttribute('disabled')).toBe(true);
    expect(busy?.getAttribute('aria-busy')).toBe('true');
  });

  test('hors ligne, la fiche demeure, la confirmation se ferme et l’échec s’annonce', async () => {
    const host = await mountShareLinkDetail('mshy_newsletter_5c21');
    await openDeleteConfirmation(host);
    screenRestores.push(stubOnline(false));
    const confirm = host.querySelector<HTMLButtonElement>('[data-confirm-dialog="deleteShareLink"] [data-confirm="confirm"]');
    await screenMounter.click(confirm);
    /* Une fenêtre modale rend le reste inerte : l'annonce de l'échec ne s'entendrait ni ne se lirait sous
       elle. La confirmation se ferme donc, la fiche reste, et l'échec se dit. */
    expect(host.querySelector('[data-confirm-dialog="deleteShareLink"]')).toBeNull();
    expect(host.querySelector('[data-share-link-layout]')).not.toBeNull();
    expect(document.querySelector('[data-links-announcement]')?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('feuille « Modifier » ouverte, hors ligne : le refus de « Désactiver » s’annonce DANS la feuille, seule à se lire', async () => {
    const query = document.querySelectorAll;
    document.querySelectorAll = ((selector: string) => query.call(document, selector === 'dialog:modal' ? 'dialog[open]' : selector)) as Document['querySelectorAll'];
    const restorePopover = stubPrototype(HTMLElement.prototype, 'showPopover', () => undefined);
    screenRestores.push(restorePopover, () => {
      document.querySelectorAll = query;
    });
    const host = await mountShareLinkDetail('mshy_annonces_2b91');
    await screenMounter.click(host.querySelector<HTMLButtonElement>('[data-share-link-action="edit"] button'));
    for (let attempt = 0; attempt < 10 && document.querySelector('[data-link-edit-form]') === null; attempt += 1) await screenMounter.settle();
    const sheet = document.querySelector('[data-link-edit-form]')?.closest('dialog');
    expect(sheet?.hasAttribute('open')).toBe(true);
    screenRestores.push(stubOnline(false));
    await screenMounter.click([...(sheet?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'Désactiver') ?? null);
    await screenMounter.settle();
    const said = document.querySelector('[data-links-announcement]');
    expect(said?.getAttribute('data-announce-tone')).toBe('error');
    expect(sheet?.contains(said)).toBe(true);
  });
});
