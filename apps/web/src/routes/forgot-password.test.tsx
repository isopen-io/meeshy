import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import ForgotPasswordScreen, { type ForgotPasswordDeps } from '@/routes/forgot-password';
import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { authColumnIn, strayFromAuthColumn } from '@/test-support/auth-column';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { controlledBy, perceivableText } from '@/test-support/perceivable-text';

/**
 * « TU PROFITES POUR METTRE À JOUR /forgot-password POUR QUE ÇA RESSEMBLE À
 * /login » (#6583, directive porteur 2026-09-14).
 *
 * L'écran portait une BARRE DE TITRE (un « X » et « Mot de passe oublié »)
 * héritée de `MeeshyForgotPasswordView.swift` ; `/login` n'en a pas. Il prend
 * la forme de son voisin : le halo, la colonne centrée, un glyphe, une phrase,
 * un champ, un bouton — et le retour vers la connexion en pied, comme les
 * deux portes de `/login`.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const SPAM_HINT_TEXT = 'Rien reçu ? Regardez aussi dans vos spams ou courriers indésirables.';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/forgot-password' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all(
    (['fr', 'en', 'de'] as const).flatMap((language) => [loadInterfaceCatalog(language), loadAccountRecoveryCatalog(language)]),
  );
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

/** L'écran attend un module chargé au geste : on laisse passer ses tours de boucle. */
async function settleUntil(done: () => boolean) {
  for (let turn = 0; turn < 200 && !done(); turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.documentElement.lang = 'fr';
});

const EMAIL = 'ada@meeshy.example';

/** Le transport N'EST PAS le singleton : la demande est INJECTÉE, comme
 * `MagicLinkPanel` le fait depuis #6404 — c'est la seule façon d'atteindre
 * l'écran d'envoi sans parler à une passerelle. */
function mount(deps?: ForgotPasswordDeps): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<ForgotPasswordScreen {...(deps === undefined ? {} : { deps })} />);
  });
  return container;
}

/** Une demande qui aboutit, et la mémoire des adresses envoyées. */
function acceptedRequest() {
  const calls: string[] = [];
  const deps: ForgotPasswordDeps = {
    request: async (email: string) => {
      calls.push(email);
      return { ok: true as const, status: 200, data: { message: 'ok' } };
    },
  };
  return { calls, deps };
}

/** Une demande REFUSÉE — pour prouver que le bandeau d'échec suit la langue
 * d'interface (104w) et ne sert jamais `error` brut ni un littéral français. */
function rejectedRequest(status: number, error = 'boom', code?: string) {
  const deps: ForgotPasswordDeps = {
    request: async () => ({ ok: false as const, status, error, ...(code === undefined ? {} : { code }) }),
  };
  return { deps };
}

const alertText = (el: HTMLElement) => (el.querySelector('[role="alert"]')?.textContent ?? '').replace(/\s+/gu, ' ');

async function sendFrom(el: HTMLDivElement) {
  const champ = el.querySelector('#forgot-email') as HTMLInputElement;
  act(() => {
    champ.value = EMAIL;
    champ.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    (el.querySelector('form') as HTMLFormElement).requestSubmit();
  });
}

const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/gu, ' ');

describe('/forgot-password prend la forme de /login', () => {
  test('le pied de marque ferme la colonne, comme sur les autres portes, au lieu de flotter sous le bouton', () => {
    const el = mount();
    const credit = [...el.querySelectorAll('a')].find((a) => (a.textContent ?? '').includes('services.ceo'));
    expect(credit?.parentElement?.parentElement).toBe(authColumnIn(el));
    expect(authColumnIn(el)?.lastElementChild).toBe(credit?.parentElement ?? null);
  });

  test('l’écran porte son titre « Mot de passe oublié » au-dessus de la phrase (épure #17584, règle 7)', () => {
    const el = mount();
    expect(el.querySelectorAll('h1').length).toBe(1);
    const title = el.querySelector('h1');
    expect(title?.textContent).toBe('Mot de passe oublié');
    const lead = [...el.querySelectorAll('p')].find((p) => (p.textContent ?? '').startsWith('Recevez un lien'));
    expect(title && lead && (title.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  test('un glyphe, la phrase, le champ et le bouton', () => {
    const el = mount();
    expect(el.querySelector('svg')).not.toBeNull();
    expect(text(el)).toContain('Recevez un lien par e-mail.');
    expect(el.querySelector('#forgot-email')).not.toBeNull();
    expect(el.querySelector('button[type="submit"]')?.textContent).toBe('Recevoir le lien');
  });

  test('au repos, la phrase se dit sans se répéter à l’œil : le choix « Email » et le bouton la montrent déjà', () => {
    const el = mount();
    const lead = [...el.querySelectorAll('p')].find((p) => p.textContent === 'Recevez un lien par e-mail.');
    expect(lead?.classList.contains('sr-only')).toBe(true);
  });

  test('le choix Email / Téléphone se lit sur le fond clair de la page, pas dans les tons d’un média', () => {
    expect(mount().querySelector('.kit-seg')?.getAttribute('data-tone')).toBe('theme');
  });

  test('champ vide ou adresse incomplète : le bouton est désactivé et rien ne part (#10885)', async () => {
    const { calls, deps } = acceptedRequest();
    const el = mount(deps);
    const bouton = el.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(bouton.disabled).toBe(true);
    await act(async () => {
      (el.querySelector('form') as HTMLFormElement).requestSubmit();
    });
    const champ = el.querySelector('#forgot-email') as HTMLInputElement;
    act(() => {
      champ.value = 'ada@meeshy';
      champ.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(bouton.disabled).toBe(true);
    await act(async () => {
      (el.querySelector('form') as HTMLFormElement).requestSubmit();
    });
    expect(calls).toEqual([]);
    act(() => {
      champ.value = EMAIL;
      champ.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(bouton.disabled).toBe(false);
  });

  test('le retour vers la connexion est une ANCRE, dès la première seconde', () => {
    const el = mount();
    expect([...el.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/login')).toBe(true);
  });

  test('le pied de marque, comme sur /login : « by services.ceo », un lien vers la plateforme (#10096)', () => {
    const el = mount();
    expect(text(el)).toContain('by services.ceo');
    const credit = el.querySelector('a[href="https://services.ceo"]');
    expect(credit?.getAttribute('target')).toBe('_blank');
    expect(credit?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(credit?.textContent).toBe('by services.ceo — ouvre la plateforme services.ceo dans un nouvel onglet');
  });

  /** LA COLONNE EST CELLE DE LA CONNEXION, PARTAGÉE (#6643) — l'écran la
   * recopiait ; la largeur se mesure en navigateur (`check-access-column.mjs`). */
  test('tout tient dans LA colonne d’accès partagée', () => {
    const el = mount();
    expect(authColumnIn(el)?.querySelector('#forgot-email')).not.toBeNull();
    expect(strayFromAuthColumn(el)).toEqual([]);
  });
});

/**
 * « MOT DE PASSE OUBLIÉ » SERT AUSSI À CRÉER UN PREMIER MOT DE PASSE (#6643).
 *
 * Directive porteur 2026-09-15 : « la page de récupération de mot de passe doit
 * permettre de setter le mot de passe même si on a jamais eu de mot de passe ».
 * Le lien part aussi vers un compte qui n'en a jamais eu (#6642, passerelle) ;
 * l'écran le dit sans détail technique — une phrase qui parle de CHOISIR, et le
 * cas du premier mot de passe derrière un (i) qui NOMME la question (D-71).
 */
describe('« Mot de passe oublié » sert aussi à créer un premier mot de passe (#6643)', () => {
  test('« Jamais eu de mot de passe ? » est un (i) dont la question se LIT, replié, qui s’ouvre sur la réponse', () => {
    const el = mount();
    const info = el.querySelector('button[aria-label="Jamais eu de mot de passe ?"]') as HTMLButtonElement | null;
    expect(info?.textContent).toContain('Jamais eu de mot de passe ?');
    expect(info?.getAttribute('aria-expanded')).toBe('false');
    const note = controlledBy(info);
    expect(note?.textContent).toBe('Ce même lien vous permet d’en créer un.');
    expect(note?.classList.contains('sr-only')).toBe(true);

    act(() => {
      info?.click();
    });
    expect(info?.getAttribute('aria-expanded')).toBe('true');
    expect(note?.classList.contains('sr-only')).toBe(false);
  });

  test('aucun libellé perçu ne dit « réinitialisation » ni « magique », ni à la saisie ni à l’envoi', async () => {
    const el = mount(acceptedRequest().deps);
    expect(perceivableText(el)).not.toMatch(/r[ée]initialis|magi(que|c)/iu);
    await sendFrom(el);
    expect(perceivableText(el)).not.toMatch(/r[ée]initialis|magi(que|c)/iu);
  });
});

/**
 * L'ÉCRAN D'ENVOI EST CELUI DE LA CONNEXION PAR E-MAIL (#6583, #6643) — même
 * attente, mêmes mots : « E-mail envoyé », l'adresse, et le conseil sur les indésirables,
 * dit en clair (#16452), dont le TEXTE est partagé (`emailSent.*`, catalogue d'interface). Il disait « un lien de
 * réinitialisation vient d'être envoyé » : une seconde phrase pour le même
 * fait, et un mot faux pour qui n'a jamais eu de mot de passe.
 */
describe('l’écran d’envoi est celui de la connexion par e-mail', () => {
  test('« E-mail envoyé », « Ouvrez le lien reçu à … », « Rien reçu ? » — dans la colonne, le chevron pour seule sortie', async () => {
    const request = acceptedRequest();
    const el = mount(request.deps);
    await sendFrom(el);

    expect(request.calls).toEqual([EMAIL]);
    expect([...el.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['E-mail envoyé']);
    expect(text(el)).toContain(`Ouvrez le lien reçu à ${EMAIL}`);
    // Dit EN CLAIR (#16452), plus derrière le (i) de #6626.
    expect(el.querySelector('[data-spam-hint]')?.textContent).toBe(SPAM_HINT_TEXT);
    expect([...el.querySelectorAll('a')].filter((a) => a.getAttribute('href') === '/login').map((a) => a.hasAttribute('data-auth-back'))).toEqual([true]);
    expect(strayFromAuthColumn(el)).toEqual([]);
  });

  test('l’écran envoyé paraît en fondu et prend le focus sur son titre', async () => {
    const el = mount(acceptedRequest().deps);
    await sendFrom(el);
    const heading = el.querySelector('h1');
    expect(heading?.closest('[data-layer-motion]')).not.toBeNull();
    expect(document.activeElement).toBe(heading);
  });

  test('l’enveloppe ouverte pulse pendant l’attente, comme symbolEffect(.pulse)', async () => {
    const el = mount(acceptedRequest().deps);
    await sendFrom(el);
    expect(el.querySelector('svg.auth-wait-pulse')).not.toBeNull();
  });

  test('le formulaire n’a pas de seconde sortie : le chevron de l’en-tête suffit', () => {
    const el = mount();
    expect([...el.querySelectorAll('a[href="/login"]')].map((a) => a.hasAttribute('data-auth-back'))).toEqual([true]);
  });

  test('le bandeau d’échec glisse depuis le haut', async () => {
    const el = mount(rejectedRequest(500).deps);
    await sendFrom(el);
    const alert = el.querySelector<HTMLElement>('[role="alert"]');
    expect(alert?.hasAttribute('data-layer-motion')).toBe(true);
  });
});

/**
 * UNE SEULE LANGUE D'INTERFACE (#10823) — l'écran entier suit la langue
 * d'interface, jusqu'à l'écran d'envoi qu'il partage avec la connexion.
 */
describe('/forgot-password parle la langue d’interface', () => {
  test('interface en : la phrase, le (i), le bouton, le retour — aucun mot français', () => {
    document.documentElement.lang = 'en';
    const el = mount();
    expect(text(el)).toContain('Get a link by email.');
    expect(text(el)).toContain('Never had a password?');
    expect(el.querySelector('button[type="submit"]')?.textContent).toBe('Get the link');
    expect(text(el)).not.toMatch(/Recevez|Jamais eu|Recevoir le lien|Retour à la connexion/u);
  });

  test('interface en : l’écran d’envoi dit « Email sent » et où chercher l’e-mail', async () => {
    document.documentElement.lang = 'en';
    const el = mount(acceptedRequest().deps);
    await sendFrom(el);
    expect(el.querySelector('h1')?.textContent).toBe('Email sent');
    expect(text(el)).toContain(`Open the link sent to ${EMAIL}`);
    expect(el.querySelector('[data-spam-hint]')?.textContent).toBe('Nothing yet? Also check your spam or junk folder.');
    expect(text(el)).not.toMatch(/E-mail envoyé|Ouvrez|Rien reçu/u);
  });

  test('interface de : la phrase vient du catalogue allemand', () => {
    document.documentElement.lang = 'de';
    const el = mount();
    expect(text(el)).toContain('Erhalte einen Link per E-Mail.');
    expect(text(el)).toContain('Noch nie ein Passwort gehabt?');
  });
});

/**
 * LE BANDEAU D'ÉCHEC SUIT LA LANGUE D'INTERFACE (104w) — l'écran est entièrement
 * traduit, mais `resolveForgotPasswordOutcome` repliait le 429 dans un littéral
 * français (« Trop de demandes… ») et rendait son échec générique en français +
 * code. Le résolveur rend désormais des KINDS ; l'écran compose
 * `forgotPassword.error.*` dans la langue d'interface, et ne sert jamais `error`
 * brut. Le code d'assistance voyage en paramètre, jamais une phrase française.
 */
describe('/forgot-password : le bandeau d’échec parle la langue d’interface (104w)', () => {
  test('429 : le bandeau est traduit, jamais `error` brut, et fr ≠ en', async () => {
    document.documentElement.lang = 'fr';
    const elFr = mount(rejectedRequest(429, 'RATE_LIMIT_EXCEEDED').deps);
    await sendFrom(elFr);
    const fr = alertText(elFr);
    expect(fr).toContain('Trop de demandes');
    expect(fr).not.toContain('RATE_LIMIT_EXCEEDED');

    document.documentElement.lang = 'en';
    const elEn = mount(rejectedRequest(429, 'RATE_LIMIT_EXCEEDED').deps);
    await sendFrom(elEn);
    const en = alertText(elEn);
    expect(en).toContain('Too many requests');
    expect(en).not.toBe(fr);
  });

  test('500 : le bandeau générique porte le CODE, jamais `error` brut, et fr ≠ en', async () => {
    document.documentElement.lang = 'fr';
    const elFr = mount(rejectedRequest(500, 'Server error').deps);
    await sendFrom(elFr);
    const fr = alertText(elFr);
    expect(fr).toContain('500');
    expect(fr).not.toContain('Server error');
    expect(fr).toContain('L’envoi a échoué');

    document.documentElement.lang = 'en';
    const elEn = mount(rejectedRequest(500, 'Server error').deps);
    await sendFrom(elEn);
    const en = alertText(elEn);
    expect(en).toContain('500');
    expect(en).toContain('Couldn’t send the email');
    expect(en).not.toBe(fr);
  });

  test('le code d’assistance nommé par la passerelle prime et s’affiche', async () => {
    document.documentElement.lang = 'fr';
    const el = mount(rejectedRequest(500, 'boom', 'INTERNAL').deps);
    await sendFrom(el);
    expect(alertText(el)).toContain('INTERNAL');
  });
});

/**
 * LE CHOIX DU CANAL (#6650) — la voie téléphone existe désormais à côté de
 * l’e-mail, et l’e-mail ne change pas : le détail du parcours téléphone vit
 * dans `forgot-password-phone.test.tsx`, ici le seul choix.
 */
describe('le choix e-mail / téléphone (#6650)', () => {
  test('un contrôle « Téléphone » est offert, et l’e-mail reste la porte par défaut', () => {
    const el = mount();
    expect(el.querySelector('#forgot-email')).not.toBeNull();
    const toggle = [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Téléphone');
    expect(toggle).toBeDefined();
  });

  test('choisir le téléphone masque le champ e-mail ; revenir à l’e-mail le rend', async () => {
    const el = mount();
    const toggle = [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Téléphone')!;
    act(() => {
      toggle.click();
    });
    await settleUntil(() => el.querySelector('#forgot-email') === null);
    expect(el.querySelector('#forgot-email')).toBeNull();
    expect(el.querySelector('input[type="tel"]')).not.toBeNull();
    const back = [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Email')!;
    act(() => {
      back.click();
    });
    expect(el.querySelector('#forgot-email')).not.toBeNull();
  });

  test('l’e-mail ne change pas : envoi accepté ⇒ écran « envoyé »', async () => {
    const { deps } = acceptedRequest();
    const el = mount(deps);
    await sendFrom(el);
    expect(text(el)).toContain('E-mail envoyé');
  });
});
