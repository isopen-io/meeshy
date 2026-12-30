import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { createAccountVault } from '@/lib/api/accounts';
import type { ApiResult, HttpTransport } from '@/lib/api/http';
import type { ProfileActionDeps } from '@/lib/api/profile-actions';
import { createSessionStore } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadIdentityCatalog } from '@/lib/i18n-identity-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { pathOf, routedTransport } from '@/test-support/routed-transport';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ContactChangeSheet, UsernameChangeSheet } from './profile-credentials-sheets';

/**
 * LES FEUILLES D'IDENTITÉ (#6326) — le mot de passe vit dans la mémoire de
 * la feuille : effacé à la fermeture et à la soumission, jamais rendu hors
 * d'elle. Un refus se pose sous son champ (`aria-invalid` + `aria-describedby`
 * vers le motif). Hors ligne, les feuilles sont désactivées, jamais simulées.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadIdentityCatalog('fr');
  await loadAccountRecoveryCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const noStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const depsOf = (transport: HttpTransport): ProfileActionDeps => ({
  source: 'gateway',
  transport,
  queryClient: new QueryClient(),
  session: createSessionStore({ storage: noStorage, now: () => 0 }),
  accounts: createAccountVault({ storage: noStorage, now: () => 0 }),
  isOnline: () => true,
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const passwordField = (host: ParentNode) => host.querySelector<HTMLInputElement>('input[autocomplete="current-password"]');
const describedTarget = (host: ParentNode, input: HTMLInputElement | null) => {
  const describedBy = input?.getAttribute('aria-describedby');
  return describedBy === undefined || describedBy === null || describedBy === '' ? null : host.querySelector<HTMLElement>(`#${CSS.escape(describedBy)}`);
};

type UsernameOptions = {
  readonly online?: boolean;
  readonly refus?: string;
  readonly prochain?: string;
};

async function monterPseudo(options: UsernameOptions = {}) {
  const t = routedTransport((req) => {
    if (req.method === 'PATCH' && pathOf(req) === '/api/v1/users/me/username') {
      if (options.refus !== undefined) return { ok: false, status: 400, error: options.refus };
      if (options.prochain !== undefined) return { ok: false, status: 429, error: 'Username change limited to once every 30 days', nextChangeAllowedAt: options.prochain };
      return { ok: true, data: { username: 'ada-nouvelle' } };
    }
    return undefined;
  });
  let fermetures = 0;
  const host = await mounter.mount(
    <UsernameChangeSheet
      language="fr"
      deps={depsOf(t.transport)}
      online={options.online ?? true}
      onClose={() => {
        fermetures += 1;
      }}
    />,
  );
  return { host, calls: t.calls, fermetures: () => fermetures, transport: t.transport };
}

const soumettrePseudo = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-username-change-submit]');
const fermerPseudo = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-username-change-close]');

describe('UsernameChangeSheet — mot de passe en mémoire de feuille', () => {
  test('le champ de mot de passe est un champ courant, le nouveau pseudo et le mot de passe partent tels quels', async () => {
    const { host, calls } = await monterPseudo();
    expect(passwordField(host)?.type).toBe('password');

    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(host));

    const change = calls().find((req) => pathOf(req) === '/api/v1/users/me/username');
    expect(change?.body).toEqual({ newUsername: 'ada-nouvelle', currentPassword: 'mot-de-passe' });
  });

  test('le mot de passe est effacé à la soumission réussie', async () => {
    const { host } = await monterPseudo();
    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(host));

    expect(passwordField(host)?.value).toBe('');
  });

  test('le mot de passe est effacé quand la feuille se referme et se rouvre', async () => {
    const { host, fermetures } = await monterPseudo();
    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');

    await mounter.click(fermerPseudo(host));
    expect(fermetures()).toBe(1);

    // La feuille est remontée par son parent : l'état de saisie repart vide.
    const { host: reopened } = await monterPseudo();
    expect(passwordField(reopened)?.value).toBe('');
    expect(reopened.querySelector<HTMLInputElement>('[data-username-change-new]')?.value).toBe('');
  });

  test('un mot de passe erroné se pose sous le champ, avec aria-invalid et motif décrit', async () => {
    const { host } = await monterPseudo({ refus: 'Current password is incorrect' });
    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'faux');
    await mounter.click(soumettrePseudo(host));

    const field = passwordField(host);
    expect(field?.getAttribute('aria-invalid')).toBe('true');
    expect(describedTarget(host, field ?? null)?.textContent ?? '').not.toBe('');
  });

  test('trop tôt : la date servie se lit sous le pseudo, jamais « trop de tentatives »', async () => {
    const { host } = await monterPseudo({ prochain: '2026-10-31T12:00:00.000Z' });
    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(host));

    expect(host.querySelector('#identity-username-error')?.textContent).toBe('Prochain changement possible le 31 octobre 2026.');
  });

  test('accepté : la feuille se ferme ; refusé : elle reste ouverte sur le motif', async () => {
    const accepte = await monterPseudo();
    mounter.type(accepte.host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(accepte.host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(accepte.host));
    expect(accepte.fermetures()).toBe(1);

    const refuse = await monterPseudo({ refus: 'Username already taken' });
    mounter.type(refuse.host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(refuse.host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(refuse.host));
    expect(refuse.fermetures()).toBe(0);
    expect(refuse.host.querySelector('#identity-username-error')?.textContent).toBe('Indisponible. Choisissez-en un autre.');
  });

  test('hors ligne, la feuille est désactivée et rien ne part', async () => {
    const { host, calls } = await monterPseudo({ online: false });
    expect(soumettrePseudo(host)?.disabled).toBe(true);
    mounter.type(host, '[data-username-change-new]', 'ada-nouvelle');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettrePseudo(host));
    expect(calls()).toEqual([]);
  });
});

type ContactOptions = {
  readonly online?: boolean;
  readonly refusInitiation?: string;
  readonly refusCode?: string;
  readonly enAttente?: { readonly value: string; readonly expiresAt: string };
};

async function monterContact(channel: 'email' | 'phone', options: ContactOptions = {}) {
  const rien = { pending: false, value: null, expiresAt: null };
  let tenue = options.enAttente;
  const t = routedTransport((req) => {
    if (req.method === 'GET' && pathOf(req) === '/api/v1/users/me/contact-changes') {
      return { ok: true, data: { email: rien, phone: rien, ...(tenue === undefined ? {} : { [channel]: { pending: true, ...tenue } }) } };
    }
    if (req.method === 'POST' && pathOf(req) === '/api/v1/users/me/contact-changes') {
      if (options.refusInitiation !== undefined) return { ok: false, status: 400, error: options.refusInitiation };
      tenue = { value: channel === 'phone' ? '+33699998888' : 'ada@nouvelle.example', expiresAt: '2999-01-01T00:00:00.000Z' };
      return {
        ok: true,
        data: { message: 'Verification sent', channel, pendingValue: channel === 'phone' ? '+33699998888' : 'ada@nouvelle.example' },
      };
    }
    if (req.method === 'POST' && pathOf(req) === `/api/v1/users/me/contact-changes/${channel}/verify`) {
      if (options.refusCode !== undefined) return { ok: false, status: 400, error: options.refusCode };
      return {
        ok: true,
        data: {
          message: 'Contact updated successfully',
          user: {
            id: 'u-ada',
            username: 'ada',
            email: channel === 'email' ? 'ada@nouvelle.example' : 'ada@meeshy.example',
            phoneNumber: channel === 'phone' ? '+33699998888' : null,
            emailVerifiedAt: '2026-01-02T00:00:00.000Z',
            phoneVerifiedAt: channel === 'phone' ? '2026-10-01T00:00:00.000Z' : null,
          },
        },
      };
    }
    if (req.method === 'POST' && pathOf(req) === `/api/v1/users/me/contact-changes/${channel}/resend`) {
      return { ok: true, data: { message: 'Verification resent', channel, pendingValue: channel === 'phone' ? '+33699998888' : 'ada@nouvelle.example' } };
    }
    return undefined;
  });
  let fermetures = 0;
  const host = await mounter.mount(
    <ContactChangeSheet
      channel={channel}
      language="fr"
      deps={depsOf(t.transport)}
      online={options.online ?? true}
      onClose={() => {
        fermetures += 1;
      }}
    />,
  );
  return { host, calls: t.calls, fermetures: () => fermetures };
}

const soumettreContact = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-contact-change-submit]');
const champValeur = (host: ParentNode) => host.querySelector<HTMLInputElement>('[data-contact-change-value]');
const champCode = (host: ParentNode) => host.querySelector<HTMLInputElement>('[data-contact-change-code]');
const boutonRenvoi = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-contact-change-resend]');

describe('ContactChangeSheet — initiation puis vérification', () => {
  test('téléphone : initiation, puis le code SMS se vérifie dans la feuille', async () => {
    const { host, calls } = await monterContact('phone');
    mounter.type(host, '[data-contact-change-value]', '+33699998888');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettreContact(host));

    const initiation = calls().find((req) => req.method === 'POST' && pathOf(req) === '/api/v1/users/me/contact-changes');
    expect(initiation?.body).toEqual({ channel: 'phone', value: '+33699998888', currentPassword: 'mot-de-passe' });
    expect(passwordField(host)).toBeNull();
    expect(champCode(host)).not.toBeNull();

    mounter.type(host, '[data-contact-change-code]', '123456');
    await mounter.click(soumettreContact(host));

    const verification = calls().find((req) => pathOf(req) === '/api/v1/users/me/contact-changes/phone/verify');
    expect(verification?.body).toEqual({ code: '123456' });
  });

  test('téléphone : un code faux se pose sous le champ de code', async () => {
    const { host } = await monterContact('phone', { refusCode: 'Invalid verification code' });
    mounter.type(host, '[data-contact-change-value]', '+33699998888');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettreContact(host));

    mounter.type(host, '[data-contact-change-code]', '000000');
    await mounter.click(soumettreContact(host));

    const field = champCode(host);
    expect(field?.getAttribute('aria-invalid')).toBe('true');
    expect(describedTarget(host, field ?? null)?.textContent ?? '').not.toBe('');
  });

  test('revenir au numéro ne rend pas le mot de passe déjà parti', async () => {
    const { host } = await monterContact('phone');
    mounter.type(host, '[data-contact-change-value]', '+33699998888');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettreContact(host));
    await mounter.click([...host.querySelectorAll('button')].find((button) => button.textContent === 'Modifier') ?? null);

    expect(passwordField(host)?.value).toBe('');
  });

  test('un changement déjà demandé reprend au code, sans second envoi ; expiré, il repart du début', async () => {
    const vivant = await monterContact('phone', { enAttente: { value: '+33699998888', expiresAt: '2999-01-01T00:00:00.000Z' } });
    await mounter.settle();
    expect(champCode(vivant.host)).not.toBeNull();
    expect(vivant.host.textContent).toContain('+33699998888');
    expect(vivant.calls().filter((req) => req.method !== 'GET')).toEqual([]);

    const expire = await monterContact('phone', { enAttente: { value: '+33699998888', expiresAt: '2000-01-01T00:00:00.000Z' } });
    await mounter.settle();
    expect(champValeur(expire.host)).not.toBeNull();
  });

  test('un numéro sans indicatif ou une adresse incomplète se refusent ici, le mot de passe ne part pas', async () => {
    for (const [canal, saisie] of [['phone', '0612'], ['email', 'ada@']] as const) {
      const { host, calls } = await monterContact(canal);
      mounter.type(host, '[data-contact-change-value]', saisie);
      mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
      await mounter.click(soumettreContact(host));
      expect(champValeur(host)?.getAttribute('aria-invalid')).toBe('true');
      expect(calls().filter((req) => req.method !== 'GET')).toEqual([]);
    }
  });

  test('e-mail : l’attente se dit sans champ de code, le renvoi est offert', async () => {
    const { host, calls } = await monterContact('email');
    mounter.type(host, '[data-contact-change-value]', 'ada@nouvelle.example');
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettreContact(host));

    expect(champCode(host)).toBeNull();
    expect(boutonRenvoi(host)).not.toBeNull();
    await mounter.click(boutonRenvoi(host));
    expect(calls().some((req) => pathOf(req) === '/api/v1/users/me/contact-changes/email/resend')).toBe(true);
  });

  test('hors ligne, la feuille est désactivée et rien ne part', async () => {
    const { host, calls } = await monterContact('phone', { online: false });
    expect(soumettreContact(host)?.disabled).toBe(true);
    expect(champValeur(host)?.disabled).toBe(true);
    await mounter.click(soumettreContact(host));
    expect(calls()).toEqual([]);
  });
});

/** Une passerelle qui tient UNE demande en attente, et dit si le compte a un mot de passe. */
function contactGateway(options: { readonly hasPassword?: boolean; readonly smsFails?: boolean; readonly verify?: ApiResult<unknown>; readonly initiate?: ApiResult<unknown>; readonly resend?: ApiResult<unknown> } = {}) {
  let held: { value: string; expiresAt: string } | null = null;
  let sends = 0;
  const nothing = { pending: false, value: null, expiresAt: null };
  const hold = (value: string) => {
    sends += 1;
    held = { value, expiresAt: `2999-01-01T00:00:0${sends}.000Z` };
  };
  const failed = { ok: false, status: 500, error: 'Failed to send verification code' } as const;
  const t = routedTransport((req) => {
    const at = `${req.method} ${pathOf(req)}`;
    if (at === 'GET /api/v1/me') return { ok: true, data: { user: { id: 'u-ada', email: 'ada@meeshy.example', security: { hasPassword: options.hasPassword ?? true } } } };
    if (at === 'POST /api/v1/auth/forgot-password') return { ok: true, data: null };
    if (at === 'GET /api/v1/users/me/contact-changes') return { ok: true, data: { email: nothing, phone: held === null ? nothing : { pending: true, ...held } } };
    if (at === 'POST /api/v1/users/me/contact-changes') {
      if (options.initiate !== undefined) return options.initiate;
      hold((req.body as { readonly value: string }).value);
      return options.smsFails === true ? failed : { ok: true, data: { channel: 'phone', pendingValue: held?.value } };
    }
    if (at === 'POST /api/v1/users/me/contact-changes/phone/resend') {
      if (options.resend !== undefined) return options.resend;
      hold(held?.value ?? '');
      return { ok: true, data: { channel: 'phone', pendingValue: held?.value } };
    }
    if (at === 'POST /api/v1/users/me/contact-changes/phone/verify') return options.verify ?? { ok: false, status: 400, error: 'Invalid verification code' };
    return undefined;
  });
  const deps = depsOf(t.transport);
  const open = async () => {
    const host = await mounter.mount(<ContactChangeSheet channel="phone" language="fr" deps={deps} online onClose={() => undefined} />);
    await mounter.settle();
    return host;
  };
  const ask = async (host: ParentNode, value: string) => {
    mounter.type(host, '[data-contact-change-value]', value);
    mounter.type(host, 'input[autocomplete="current-password"]', 'mot-de-passe');
    await mounter.click(soumettreContact(host));
    await mounter.settle();
  };
  const prove = async (host: ParentNode) => {
    mounter.type(host, '[data-contact-change-code]', '123456');
    await mounter.click(soumettreContact(host));
    await mounter.settle();
  };
  const sent = (path: string) => t.calls().filter((req) => req.method === 'POST' && pathOf(req) === path);
  return { open, ask, prove, sent, deps, hold };
}

const VERIFY = '/api/v1/users/me/contact-changes/phone/verify';
const INITIATE = '/api/v1/users/me/contact-changes';
/** Le texte, ses espaces insécables ramenées à l'espace simple. */
const words = (host: ParentNode) => (host.textContent ?? '').replace(/\s/g, ' ');
const buttonNamed = (host: ParentNode, label: string) => [...host.querySelectorAll('button')].find((button) => button.textContent === label) ?? null;

describe('un compte sans mot de passe en crée un d’abord', () => {
  test('aucun champ de mot de passe, aucun essai brûlé : le lien part à l’adresse du compte', async () => {
    const gateway = contactGateway({ hasPassword: false });
    const host = await gateway.open();
    expect(passwordField(host)).toBeNull();
    expect(host.textContent).toContain('Votre compte n’a pas encore de mot de passe.');

    await mounter.click(soumettreContact(host));
    await mounter.settle();
    expect(gateway.sent('/api/v1/auth/forgot-password').map((req) => req.body)).toEqual([{ email: 'ada@meeshy.example' }]);
    expect(gateway.sent(INITIATE)).toEqual([]);
    expect(host.textContent).toContain('Lien envoyé par e-mail.');
  });

  test('le changement de pseudo le propose aussi', async () => {
    const gateway = contactGateway({ hasPassword: false });
    const host = await mounter.mount(<UsernameChangeSheet language="fr" deps={gateway.deps} online onClose={() => undefined} />);
    await mounter.settle();
    expect(passwordField(host)).toBeNull();
    expect(host.textContent).toContain('Votre compte n’a pas encore de mot de passe.');
  });

  test('« Mot de passe oublié ? » envoie le lien d’ici : un compte connecté ne peut pas ouvrir la page publique', async () => {
    const gateway = contactGateway();
    const host = await gateway.open();
    await mounter.click(buttonNamed(host, 'Mot de passe oublié ?'));
    await mounter.settle();
    expect(gateway.sent('/api/v1/auth/forgot-password')).toHaveLength(1);
    expect(host.textContent).toContain('Lien envoyé par e-mail.');
  });
});

describe('trop d’essais : la durée se dit', () => {
  test('le délai servi, en mots', async () => {
    const gateway = contactGateway({ initiate: { ok: false, status: 429, error: 'Trop de demandes', retryAfter: 1500 } });
    const host = await gateway.open();
    await gateway.ask(host, '+33699998888');
    expect(words(host)).toContain('Trop de tentatives. Attendez 25 minutes.');
  });

  test('le renvoi trop proche ne sert sa durée que dans sa phrase : elle est lue', async () => {
    const gateway = contactGateway({ resend: { ok: false, status: 429, error: 'Please wait 42 seconds before resending' } });
    const host = await gateway.open();
    await gateway.ask(host, '+33699998888');
    await mounter.click(boutonRenvoi(host));
    await mounter.settle();
    expect(words(host)).toContain('Trop de tentatives. Attendez 42 secondes.');
  });

  test('cinq codes faux : la demande est annulée, la feuille revient au numéro au lieu d’inviter à attendre', async () => {
    const gateway = contactGateway({ verify: { ok: false, status: 429, error: 'Too many invalid codes. The phone change request has been cancelled.' } });
    const host = await gateway.open();
    await gateway.ask(host, '+33699998888');
    await gateway.prove(host);
    expect(champCode(host)).toBeNull();
    expect(champValeur(host)).not.toBeNull();
    expect(host.textContent).toContain('Aucun changement en attente. Recommencez.');
  });
});

describe('un SMS qui n’est pas parti ne se dit pas envoyé', () => {
  test('l’échec se dit, le renvoi est offert ; rouverte, la feuille le dit encore ; renvoyé, elle dit « envoyé »', async () => {
    const gateway = contactGateway({ smsFails: true });
    const host = await gateway.open();
    await gateway.ask(host, '+33699998888');
    expect(host.textContent).not.toContain('Code envoyé');
    expect(host.textContent).toContain('Le message n’est pas parti vers');

    const reopened = await gateway.open();
    expect(reopened.textContent).not.toContain('Code envoyé');
    expect(reopened.textContent).toContain('Le message n’est pas parti vers');

    await mounter.click(boutonRenvoi(reopened));
    await mounter.settle();
    expect(reopened.textContent).toContain('Code envoyé au');
  });

  test('demande faite ailleurs : la feuille ne sait pas si le message est parti, elle ne l’affirme pas', async () => {
    const gateway = contactGateway();
    gateway.hold('+33699998888');
    const host = await gateway.open();
    expect(champCode(host)).not.toBeNull();
    expect(host.textContent).not.toContain('Code envoyé');
    expect(host.textContent).toContain('Changement demandé vers');
  });
});

describe('le code ne valide que le numéro affiché', () => {
  test('remplacé dans un autre onglet : le code ne part pas, le numéro en attente s’affiche', async () => {
    const gateway = contactGateway();
    const host = await gateway.open();
    await gateway.ask(host, '+33611111111');
    gateway.hold('+33622222222');

    await gateway.prove(host);
    expect(gateway.sent(VERIFY)).toEqual([]);
    expect(host.textContent).toContain('+33622222222');
    expect(host.textContent).not.toContain('+33611111111');
    expect(host.textContent).toContain('La demande a changé.');

    await gateway.prove(host);
    expect(gateway.sent(VERIFY).map((req) => req.body)).toEqual([{ code: '123456' }]);
  });
});

test('le nouveau pseudo n’est pas proposé au gestionnaire de mots de passe', async () => {
  const { host } = await monterPseudo();
  expect(host.querySelector('[data-username-change-new]')?.getAttribute('autocomplete')).toBe('off');
});
