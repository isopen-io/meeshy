import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { AppPreferences } from '@/lib/api/app-preferences';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { loadDeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import {
  AboutSection,
  AccountSection,
  AppearanceSection,
  DataSection,
  DeleteAccountButton,
  InterfaceFeaturesSection,
  LogoutButton,
  MessagesSection,
  NotificationsSection,
  PrivacySection,
  ProfileCard,
  SettingsContent,
  SettingsHeaderBar,
  type PreferencesView,
  MediaSection,
} from './settings-sections';
import { MediaDownloadSection } from './settings-media-download';

/**
 * LES RÉGLAGES DESSINÉS (#5563) — miroir `SettingsView.swift`, section pour
 * section. Chaque section est un composant PUR (primitives en props) : ces
 * témoins la rendent sans TanStack Query ni routeur, puis l'interrogent comme
 * un lecteur d'écran le ferait — par rôle et par nom. Ils prouvent ce qu'aucune
 * capture ne dit : où une rangée MÈNE, dans quel ÉTAT une bascule s'ANNONCE, et
 * qu'aucun contrôle n'est offert quand il ne peut rien faire.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all([loadDeviceTranslationCatalog('fr'), ...SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadCircleNotifyCatalog(language))]);
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const noop = () => undefined;

const preferencesOf = (overrides: Partial<AppPreferences> = {}): AppPreferences => ({
  theme: 'auto',
  pushEnabled: true,
  soundEnabled: true,
  showOnlineStatus: true,
  showLastSeen: true,
  showReadReceipts: true,
  showTypingIndicator: true,
  hideProfileFromSearch: false,
  acceptCallsFromNonContacts: true,
  notifyContactsOnReturn: true,
  attachCityToPublications: true,
  contactActivityEnabled: true,
  bringEnabled: true,
  bloodProximityEnabled: true,
  voicemailEnabled: true,
  togetherEnabled: true,
  talkieEnabled: true,
  gameEnabled: true,
  gamePhotoEnabled: true,
  newMessageEnabled: true,
  missedCallEnabled: true,
  conversationEnabled: true,
  replyEnabled: true,
  mentionEnabled: true,
  reactionEnabled: true,
  contactRequestEnabled: true,
  groupInviteEnabled: true,
  memberJoinedEnabled: true,
  memberLeftEnabled: true,
  deviceBatteryEnabled: true,
  deviceUnreachableEnabled: true,
  postLikeEnabled: true,
  postCommentEnabled: true,
  postRepostEnabled: true,
  storyReactionEnabled: true,
  commentReplyEnabled: true,
  commentLikeEnabled: true,
  friendContentEnabled: true,
  callsEnabled: true,
  systemEnabled: true,
  showPreview: true,
  showSenderName: true,
  groupNotifications: true,
  saveMediaToGallery: false,
  suggestedRepliesEnabled: true,
  ...overrides,
});

const ready = (overrides: Partial<AppPreferences> = {}): PreferencesView => ({ kind: 'ready', preferences: preferencesOf(overrides) });

const dom = (element: ReactElement): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};

const switchNamed = (host: HTMLElement, name: string) => host.querySelector(`[role="switch"][aria-label="${name}"]`);

const linkTo = (host: HTMLElement, href: string) => host.querySelector(`a[href="${href}"]`);

describe('le haut de l’écran', () => {
  /* #10634 — l'écran réservait sous son en-tête la hauteur du couloir des
     disques flottants (122 px vides). `SettingsView` d'iOS commence sous son
     en-tête (`.padding(.top, MeeshySpacing.sm)`) et les disques flottent
     par-dessus, comme sur le profil : la carte de profil y commence aussi. */
  test('le contenu commence sous l’en-tête, à la même cote que le profil, sans réserver le couloir', () => {
    const root = dom(
      <SettingsContent>
        <p>contenu</p>
      </SettingsContent>,
    ).firstElementChild;
    expect(root?.getAttribute('style') ?? '').not.toContain('padding-top');
    expect(root?.className.split(' ')).toContain('pt-2');
  });
});

describe('l’en-tête', () => {
  test('un retour NOMMÉ vers les conversations, et le titre', () => {
    const host = dom(<SettingsHeaderBar language="fr" />);
    expect(host.querySelector('a[aria-label="Revenir aux conversations"]')?.getAttribute('href')).toBe('/chats');
    expect(host.querySelector('h1')?.textContent).toBe('Réglages');
  });

  test('se dit dans la langue d’interface', async () => {
    await loadInterfaceCatalog('en');
    expect(dom(<SettingsHeaderBar language="en" />).querySelector('h1')?.textContent).toBe('Settings');
  });
});

describe('la carte de profil', () => {
  test('mène au profil, et montre le nom et l’identifiant', () => {
    const host = dom(<ProfileCard language="fr" user={{ username: 'awa', displayName: 'Awa Diallo', avatar: null }} />);
    const link = linkTo(host, '/me');
    expect(link?.getAttribute('aria-label')).toBe('Mon profil');
    expect(link?.textContent).toContain('Awa Diallo');
    expect(link?.textContent).toContain('@awa');
  });

  test('sans session lue, elle mène quand même au profil', () => {
    expect(linkTo(dom(<ProfileCard language="fr" user={null} />), '/me')?.textContent).toContain('Mon profil');
  });
});

describe('le compte, et la suppression du compte en pied (#18593)', () => {
  /* #6715 : la page de suppression est portée dans la v2, à l'adresse que les
     e-mails visent. La rangée y mène dans le MÊME onglet, sans légende « version
     classique » — et, son adresse étant relative, chaque environnement ouvre SA
     page : un testeur de staging n'atterrit plus sur la production (#6354). */
  test('la suppression du compte ouvre sa page de la v2, dans le même onglet', () => {
    const host = dom(<DeleteAccountButton language="fr" />);
    const link = linkTo(host, '/account/deletion');
    expect(link).not.toBeNull();
    expect(link?.hasAttribute('target')).toBe(false);
    expect(link?.textContent).toContain('Supprimer le compte');
    expect(host.textContent).not.toContain('Version classique');
    expect(host.textContent).not.toContain('Indisponible sur cet environnement');
  });

  test('la suppression se distingue d’une rangée : un trait rouge, sans fond de carte (iso iOS)', () => {
    const link = dom(<DeleteAccountButton language="fr" />).querySelector<HTMLElement>('[data-settings-account-deletion]');
    expect(link?.style.backgroundColor).toBe('transparent');
    expect(link?.getAttribute('style') ?? '').toMatch(/border:\s*1px solid color-mix\(in srgb, var\(--color-danger\)/);
  });

  /* Le legacy est décommissionné (#6702) : la sécurité a été MASQUÉE jusqu'à
     son portage (loi 4) ; elle revient au volet des sessions (#6720). */
  test('la sécurité revient (#6720) : elle ouvre le volet des sessions des réglages, jamais une adresse legacy', () => {
    const host = dom(<AccountSection language="fr" />);
    const row = host.querySelector<HTMLAnchorElement>('[data-settings-security]');
    expect(row?.textContent).toContain('Sécurité');
    expect(row?.getAttribute('href')).toBe('/settings?volet=securite');
  });

  test('les utilisateurs bloqués se retrouvent depuis « Compte », juste après la Sécurité, comme sur iOS', () => {
    const host = dom(<AccountSection language="fr" />);
    const rows = [...host.querySelectorAll('a')];
    const blocked = host.querySelector<HTMLAnchorElement>('[data-settings-blocked]');
    expect(blocked?.textContent).toContain('Bloqués');
    expect(blocked?.getAttribute('href')).toBe('/discover?onglet=blocked');
    expect(rows.indexOf(blocked as HTMLAnchorElement)).toBe(rows.indexOf(host.querySelector('[data-settings-security]') as HTMLAnchorElement) + 1);
  });

  test('« Compte » ne voisine plus la suppression : elle vit seule, en dernier', () => {
    expect(linkTo(dom(<AccountSection language="fr" />), '/account/deletion')).toBeNull();
  });
});

describe('la confidentialité — les bascules que la passerelle obéit', () => {
  const NAMES = ['Statut en ligne', 'Dernière connexion', 'Accusés de lecture', 'Indicateur de frappe'];

  test('chaque bascule annonce son état réel', () => {
    const host = dom(
      <PrivacySection
        language="fr"
        view={ready({ showOnlineStatus: false, showTypingIndicator: false })}
        disabled={false}
        onToggle={noop}
        onRetry={noop}
      />,
    );
    expect(NAMES.map((name) => switchNamed(host, name)?.getAttribute('aria-checked'))).toEqual(['false', 'true', 'true', 'false']);
  });

  /* #8284 — le carnet synchronisé s'efface à la suppression du compte, jamais
     par un geste à part : la confidentialité n'offre aucune rangée pour cela. */
  test('aucune rangée n’efface le carnet d’adresses à la main', () => {
    const host = dom(<PrivacySection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.textContent).not.toMatch(/carnet d’adresses/i);
    expect(host.querySelector('[data-settings-address-book]')).toBeNull();
  });

  test('ce qu’une bascule COÛTE se lit sous elle — la réciprocité des accusés de lecture', () => {
    const host = dom(<PrivacySection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.textContent).toContain('vous ne verrez pas non plus si vos messages ont été lus');
  });

  /* #8105 — la passerelle applique `hideProfileFromSearch` à toutes les
     recherches par identifiant et à l'annonce « X a rejoint Meeshy » (#8104,
     #8112) : la bascule a un effet, elle se montre. */
  const DISCRETION = 'Masquer mon numéro et mon e-mail';

  test('la discrétion de la recherche par identifiant se bascule, et écrit SA clé', () => {
    const edits: Array<readonly [string, boolean]> = [];
    const host = dom(
      <PrivacySection
        language="fr"
        view={ready({ hideProfileFromSearch: true })}
        disabled={false}
        onToggle={(key, value) => edits.push([key, value])}
        onRetry={noop}
      />,
    );
    const toggle = switchNamed(host, DISCRETION);
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(toggle?.getAttribute('data-setting')).toBe('hideProfileFromSearch');
    expect(host.textContent).toContain('ne seront pas prévenus de votre arrivée');
  });

  test('la discrétion se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<PrivacySection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="hideProfileFromSearch"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(DISCRETION);
    }
  });

  /* #8073 — la passerelle refuse de faire sonner un non-contact quand le
     réglage est coupé : la bascule a un effet, elle se montre. */
  test('les appels hors contacts se basculent, écrivent LEUR clé et disent ce qu’ils coûtent', () => {
    const edits: Array<readonly [string, boolean]> = [];
    const host = dom(
      <PrivacySection
        language="fr"
        view={ready({ acceptCallsFromNonContacts: false })}
        disabled={false}
        onToggle={(key, value) => edits.push([key, value])}
        onRetry={noop}
      />,
    );
    const toggle = switchNamed(host, 'Appels hors contacts');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('acceptCallsFromNonContacts');
    expect(host.textContent).toContain('seuls vos amis peuvent vous faire sonner');
  });

  /* #8285 — la passerelle ne prévient les contacts du retour de X que si ce
     réglage est ouvert (défaut : ouvert), et jamais si sa présence est masquée. */
  const RETURN = 'Annoncer mon retour';

  test('« prévenir mes contacts quand je reviens » se bascule, écrit SA clé et dit ce qu’elle montre', () => {
    const host = dom(
      <PrivacySection language="fr" view={ready({ notifyContactsOnReturn: false })} disabled={false} onToggle={noop} onRetry={noop} />,
    );
    const toggle = switchNamed(host, RETURN);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('notifyContactsOnReturn');
    expect(host.textContent).toContain('au plus toutes les 3 heures');
    const condition = [...host.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === 'Et si mon statut en ligne est masqué ?');
    expect(host.querySelector(`[id="${condition?.getAttribute('aria-controls') ?? 'absent'}"]`)?.textContent).toBe('Votre retour n’est jamais annoncé.');
  });

  test('« prévenir mes contacts » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<PrivacySection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const toggle = host.querySelector('[data-setting="notifyContactsOnReturn"]');
      const label = toggle?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(RETURN);
      expect(label).not.toBe('');
      expect(host.textContent).not.toContain('settings.privacy.notify_contacts_on_return');
    }
  });

  const SAVE_MEDIA = 'Enregistrer dans la galerie';
  const gallery = (checked: boolean) => ({ checked, disabled: false, onToggle: noop });

  test('« Enregistrer dans la galerie » annonce son état et porte SA clé, synchronisée', () => {
    const host = dom(<MediaDownloadSection language="fr" gallery={gallery(false)} />);
    const toggle = switchNamed(host, SAVE_MEDIA);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('saveMediaToGallery');
    const on = dom(<MediaDownloadSection language="fr" gallery={gallery(true)} />);
    expect(switchNamed(on, SAVE_MEDIA)?.getAttribute('aria-checked')).toBe('true');
  });

  test('« Enregistrer dans la galerie » se dit dans chaque langue du catalogue', async () => {
    const SAID = { en: 'Save to gallery', es: 'Guardar en la galería', de: 'In der Galerie sichern', it: 'Salva nella galleria', pt: 'Salvar na galeria', ar: 'الحفظ في المعرض' } as const;
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<MediaDownloadSection language={language} gallery={gallery(false)} />);
      expect(host.querySelector('[data-setting="saveMediaToGallery"]')?.getAttribute('aria-label')).toBe(SAID[language]);
    }
  });

  test('« Joindre ma ville à mes publications » : activée par défaut, et dit que seule la ville part', () => {
    const host = dom(<PrivacySection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(switchNamed(host, 'Joindre ma ville à mes publications')?.getAttribute('aria-checked')).toBe('true');
    expect(host.textContent).toContain('Seule la ville part avec vos publications, jamais votre position précise.');
  });

  test('hors ligne, aucune bascule n’est actionnable', () => {
    const host = dom(<PrivacySection language="fr" view={ready()} disabled onToggle={noop} onRetry={noop} />);
    expect(NAMES.every((name) => switchNamed(host, name)?.hasAttribute('disabled'))).toBe(true);
  });

  test('sans cache : un squelette nommé, jamais une bascule inventée', () => {
    const host = dom(<PrivacySection language="fr" view={{ kind: 'loading' }} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.querySelectorAll('[role="switch"]:not([data-setting="hideIPAddress"])')).toHaveLength(0);
    expect(host.querySelectorAll('#settings-privacy ~ * [data-settings-loading] [data-kit-skeleton]')).toHaveLength(7);
    expect(host.querySelector('[aria-busy="true"]')?.textContent).toContain('Chargement des réglages');
  });

  test('en échec : une reprise, jamais une bascule inventée', () => {
    const host = dom(<PrivacySection language="fr" view={{ kind: 'error' }} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.querySelectorAll('[role="switch"]:not([data-setting="hideIPAddress"])')).toHaveLength(0);
    expect([...host.querySelectorAll('button')].map((button) => button.textContent)).toContain('Réessayer');
  });

  /* Le legacy est décommissionné (#6702) : les options fines de
     confidentialité n'ont plus d'adresse où mener. MASQUÉES — ni lien, ni
     rangée inerte (loi 4). */
  test('les options fines, non portées, ne sont pas offertes', () => {
    const host = dom(<PrivacySection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect([...host.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['/settings?volet=appareils-chiffres']);
    expect(host.textContent).not.toContain("Plus d'options");
  });
});

describe('« Données et stockage » — seul l’export reste offert', () => {
  /* #6725 : l'export de données est porté dans la v2, à l'adresse dédiée
     `/settings/data-export`. La rangée y mène dans le MÊME onglet. */
  test('exporter mes données ouvre sa page de la v2, dans le même onglet', () => {
    const host = dom(<DataSection language="fr" />);
    const link = linkTo(host, '/settings/data-export');
    expect(link).not.toBeNull();
    expect(link?.hasAttribute('target')).toBe(false);
    expect(link?.textContent).toContain('Exporter mes données');
  });

  /* Le legacy est décommissionné (#6702) : médias et messages, que la v2 ne
     porte pas encore, n'ont plus aucune adresse où mener. MASQUÉS — ni lien,
     ni rangée inerte (loi 4). #6723, #6724. */
  test('le titre est celui d’iOS, et ni médias ni messages n’y sont', () => {
    const host = dom(<DataSection language="fr" />);
    expect(host.querySelector('h2')?.textContent).toBe('DONNÉES ET STOCKAGE');
    expect(host.textContent).not.toContain('Médias');
    expect(host.textContent).not.toContain('Messages');
    expect(host.querySelectorAll('a')).toHaveLength(1);
  });
});

describe('la boutique (#10149) vit dans « Apparence » (#18593)', () => {
  /* Un pack DÉCORE : la rangée a quitté « Packs et téléchargements » pour
     « Apparence », comme sur iOS. Elle ouvre toujours le volet des packs. */
  test('la rangée ouvre le volet des packs des réglages, sur la Boutique comme iOS', () => {
    const host = dom(
      <AppearanceSection language="fr" theme="system" onTheme={noop} interfaceChoice={null} onInterfaceLanguage={noop} primaryLanguage="fr" />,
    );
    const row = host.querySelector<HTMLAnchorElement>('[data-settings-packs]');
    expect(row?.getAttribute('href')).toBe('/settings?volet=packs&type=boutique');
    expect(row?.textContent).toBe('Boutique');
    expect(host.querySelector('h2')?.textContent).toBe('APPARENCE');
  });
});

describe('la galerie (#8308, #14641)', () => {
  test('la section Données n’a plus de bascule LOCALE de galerie — le réglage est synchronisé, sous la confidentialité', () => {
    const host = dom(<DataSection language="fr" />);
    expect(host.querySelector('[data-setting="galleryAutoSave"]')).toBeNull();
    expect(host.querySelector('[data-setting="saveMediaToGallery"]')).toBeNull();
  });
});

describe('le téléchargement automatique des médias (#6333)', () => {
  test('le volet « Médias » porte une politique par type, images puis vidéos, aux défauts d’iOS', () => {
    const host = dom(<MediaDownloadSection language="fr" />);
    const row = host.querySelector('[data-settings-media-download]');
    expect(row?.textContent).toContain('Téléchargement auto');
    expect(row?.textContent).toContain('Sous 100 Ko');
    const images = host.querySelector<HTMLSelectElement>('[data-media-download="image"]');
    const videos = host.querySelector<HTMLSelectElement>('[data-media-download="video"]');
    expect([...(images?.options ?? [])].map((o) => o.textContent)).toEqual(['Toujours', 'Wi-Fi + bon cellulaire', 'Wi-Fi uniquement', 'Jamais']);
    expect(images?.querySelector('option[selected]')?.getAttribute('value')).toBe('wifiAndGoodCellular');
    expect(videos?.querySelector('option[selected]')?.getAttribute('value')).toBe('wifiOnly');
  });
});

describe('la traduction sur l’appareil (#9898)', () => {
  test('sans réglage fourni, aucune bascule n’est offerte', () => {
    expect(dom(<InterfaceFeaturesSection language="fr" />).querySelector('[data-setting="deviceTranslation"]')).toBeNull();
  });

  test('la bascule s’annonce avec son état ; la légende nomme les sept langues, la taille d’une paire et ce que le serveur garde', () => {
    const on = dom(<InterfaceFeaturesSection language="fr" deviceTranslation={{ ready: true, enabled: true, onToggle: noop }} />);
    const toggle = switchNamed(on, 'Traduire sur cet appareil');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(toggle?.getAttribute('data-setting')).toBe('deviceTranslation');
    expect(toggle?.hasAttribute('disabled')).toBe(false);
    for (const language of ['français', 'anglais', 'espagnol', 'portugais', 'allemand', 'italien', 'arabe']) expect(on.textContent).toContain(language);
    expect(on.textContent).toContain('110 Mo');
    expect(on.textContent).toContain('une seule fois');
    expect(on.textContent).toContain('par le serveur');
    expect(on.textContent).toContain('non chiffrées de bout en bout');

    const off = dom(<InterfaceFeaturesSection language="fr" deviceTranslation={{ ready: true, enabled: false, onToggle: noop }} />);
    expect(switchNamed(off, 'Traduire sur cet appareil')?.getAttribute('aria-checked')).toBe('false');
  });

  test('tant que l’accord n’est pas lu sur l’appareil, la bascule existe mais n’est pas actionnable', () => {
    const host = dom(<InterfaceFeaturesSection language="fr" deviceTranslation={{ ready: false, enabled: false, onToggle: noop }} />);
    expect(switchNamed(host, 'Traduire sur cet appareil')?.hasAttribute('disabled')).toBe(true);
  });

  test('la rangée est légendée : la légende est lue avec la bascule', () => {
    const host = dom(<InterfaceFeaturesSection language="fr" deviceTranslation={{ ready: true, enabled: false, onToggle: noop }} />);
    const toggle = switchNamed(host, 'Traduire sur cet appareil');
    const described = (toggle?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => host.querySelector(`[id="${id}"]`)?.textContent ?? '')
      .join(' ');
    expect(described).toContain('Les messages sont traduits ici');
    expect(described).toContain('110 Mo');
  });

  test('chaque langue d’interface la dit, depuis son catalogue chargé à la demande', async () => {
    for (const language of ['en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      await Promise.all([loadInterfaceCatalog(language), loadDeviceTranslationCatalog(language)]);
      const host = dom(<InterfaceFeaturesSection language={language} deviceTranslation={{ ready: true, enabled: true, onToggle: noop }} />);
      const toggle = host.querySelector('[data-setting="deviceTranslation"]');
      expect(toggle?.getAttribute('aria-label') ?? '').not.toBe('');
      expect(host.textContent).toContain('110');
    }
  });
});

describe('les réponses suggérées (#22911, D4 #22886)', () => {
  const described = (host: HTMLElement, toggle: Element | null): string =>
    (toggle?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => host.querySelector(`[id="${id}"]`)?.textContent ?? '')
      .join(' ');
  const messages = (language: 'fr' | 'en' | 'es' | 'pt' | 'de' | 'it' | 'ar', enabled = true, disabled = false) =>
    dom(<MessagesSection language={language} suggestedReplies={{ enabled, disabled, onToggle: noop }} />);

  test('sans réglage fourni (préférences pas encore lues), le bloc Messages ne laisse aucune trace', () => {
    expect(dom(<MessagesSection language="fr" />).innerHTML).toBe('');
  });

  test('la bascule s’annonce « Réponses suggérées » avec son état, seule dans le bloc « Messages » comme sur iOS', () => {
    const on = messages('fr');
    const toggle = switchNamed(on, 'Réponses suggérées');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(toggle?.getAttribute('data-setting')).toBe('suggestedRepliesEnabled');
    expect(toggle?.hasAttribute('disabled')).toBe(false);
    const section = toggle?.closest('section');
    expect(section?.getAttribute('aria-labelledby')).toBe('settings-messages');
    expect(section?.querySelector('#settings-messages')?.textContent).toBe('MESSAGES');
    expect(section?.querySelectorAll('[role="switch"]').length).toBe(1);

    expect(switchNamed(messages('fr', false), 'Réponses suggérées')?.getAttribute('aria-checked')).toBe('false');
  });

  test('son (i) dit en une ligne que les suggestions naissent et meurent sur l’appareil, et la bascule le lit', () => {
    const host = messages('fr');
    expect(host.querySelector('button[aria-label="Que font les réponses suggérées ?"]')).not.toBeNull();
    const note = described(host, switchNamed(host, 'Réponses suggérées'));
    expect(note).toContain('cet appareil');
    expect(note).toContain('rien n’en sort');
  });

  test('hors ligne, la bascule existe mais n’est pas actionnable : le réglage se synchronise par le compte', () => {
    expect(switchNamed(messages('fr', true, true), 'Réponses suggérées')?.hasAttribute('disabled')).toBe(true);
  });

  test('« Fonctions de l’interface » ne la porte plus : un réglage a UNE place', () => {
    expect(dom(<InterfaceFeaturesSection language="fr" />).querySelector('[data-setting="suggestedRepliesEnabled"]')).toBeNull();
  });

  test('chaque langue d’interface nomme le bloc et la bascule, et l’explique, depuis son catalogue chargé à la demande', async () => {
    const seen = new Set<string>();
    for (const language of ['en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      await Promise.all([loadInterfaceCatalog(language), loadDeviceTranslationCatalog(language)]);
      const host = messages(language);
      const toggle = host.querySelector('[data-setting="suggestedRepliesEnabled"]');
      const name = toggle?.getAttribute('aria-label') ?? '';
      expect({ language, name: name === '' || name === 'Réponses suggérées' }).toEqual({ language, name: false });
      expect({ language, explained: described(host, toggle).trim().length > 10 }).toEqual({ language, explained: true });
      expect({ language, titled: (host.querySelector('#settings-messages')?.textContent ?? '').length > 0 }).toEqual({ language, titled: true });
      seen.add(name);
    }
    expect(seen.size).toBe(6);
  });
});

describe('l’apparence', () => {
  const appearance = (props: Partial<Parameters<typeof AppearanceSection>[0]> = {}) =>
    dom(
      <AppearanceSection
        language="fr"
        theme="system"
        onTheme={noop}
        interfaceChoice={null}
        onInterfaceLanguage={noop}
        primaryLanguage="fr"
        {...props}
      />,
    );

  test('le thème : une seule rangée, son libellé puis trois choix, un seul coché', () => {
    const host = appearance({ theme: 'dark' });
    const row = host.querySelector('[data-settings-theme-row]');
    expect(row?.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Thème');
    expect(row?.querySelector('[role="radiogroup"]')?.getAttribute('data-tone')).toBe('theme');
    const checked = [...(row?.querySelectorAll('[role="radio"]') ?? [])].map((radio) => [radio.textContent, radio.getAttribute('aria-checked'), radio.getAttribute('data-theme-choice')]);
    expect(checked).toEqual([
      ['Auto', 'false', 'system'],
      ['Clair', 'false', 'light'],
      ['Sombre', 'true', 'dark'],
    ]);
    expect(host.querySelector('button[aria-pressed]')).toBeNull();
  });

  test('« Auto » est coché quand l’appareil suit le système', () => {
    const host = appearance({ theme: 'system' });
    expect(host.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe('Auto');
  });

  test('la langue de l’interface : « Automatique » puis les sept langues, chacune dans SA langue', () => {
    const select = appearance().querySelector('select');
    expect(select?.getAttribute('aria-label')).toBe("Langue de l'interface");
    expect([...(select?.querySelectorAll('option') ?? [])].map((option) => [option.value, option.textContent])).toEqual([
      ['', 'Automatique'],
      ['fr', 'Français'],
      ['en', 'English'],
      ['es', 'Español'],
      ['pt', 'Português'],
      ['de', 'Deutsch'],
      ['it', 'Italiano'],
      ['ar', 'العربية'],
    ]);
  });

  /* Lu sur l'attribut `selected` que le navigateur reçoit : happy-dom ne relit
     pas `select.value` depuis un balisage injecté. La sélection VIVANTE est
     mesurée dans un vrai navigateur (`scripts/check-settings.mjs`). */
  test('le choix explicite est celui qui est sélectionné', () => {
    const selectedOf = (host: HTMLElement) => [...host.querySelectorAll('option[selected]')].map((option) => option.getAttribute('value'));
    expect(selectedOf(appearance({ interfaceChoice: 'de' }))).toEqual(['de']);
    expect(selectedOf(appearance({ interfaceChoice: null }))).toEqual(['']);
  });

  test('les langues de traduction vivent dans le profil — une seule source, un seul écran', () => {
    const link = linkTo(appearance({ primaryLanguage: 'es' }), '/me?tab=details&section=langues');
    expect(link?.textContent).toContain('Langues de traduction');
    expect(link?.textContent).toContain('Español');
  });
});

describe('les notifications', () => {
  test('les notifications poussées et leur son, dans leur état réel', () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ soundEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(switchNamed(host, 'Notifications push')?.getAttribute('aria-checked')).toBe('true');
    expect(switchNamed(host, 'Sons')?.getAttribute('aria-checked')).toBe('false');
  });

  /* #8285 — la passerelle ne pousse « X était sur Meeshy récemment » qu'à
     qui garde cette préférence ouverte (défaut : ouverte). */
  const CONTACT_BACK = 'Retour d’un contact';

  test('« quand un contact revient » se bascule et écrit SA clé', () => {
    const host = dom(
      <NotificationsSection language="fr" view={ready({ contactActivityEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />,
    );
    const toggle = switchNamed(host, CONTACT_BACK);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('contactActivityEnabled');
  });

  test('« quand un contact revient » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="contactActivityEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(CONTACT_BACK);
      expect(label).not.toBe('');
    }
  });

  /* #16588 — l'interrupteur GLOBAL du Bring : coupé, personne ne peut plus
     faire sonner ce compte (« Bring indisponible » chez l'émetteur). */
  const BRING = 'Recevoir des Bring';

  test('« Recevoir des Bring » se bascule, écrit SA clé et dit ce qu’il coupe', () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ bringEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = switchNamed(host, BRING);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('bringEnabled');
    expect(host.textContent).toContain('même en silencieux');
  });

  test('« Recevoir des Bring » est activé par défaut', () => {
    const host = dom(<NotificationsSection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(switchNamed(host, BRING)?.getAttribute('aria-checked')).toBe('true');
  });

  test('« Recevoir des Bring » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="bringEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(BRING);
      expect(label).not.toBe('');
    }
  });

  /* #17990 — l'interrupteur GLOBAL des invitations « ensemble » (#17023) :
     coupé, aucune invitation « regarder ensemble » ne part vers ce compte. */
  const TOGETHER = 'Recevoir les invitations « ensemble »';

  test('« Recevoir les invitations « ensemble » » se bascule, écrit SA clé, dit ce qu’il coupe et suit le Bring', () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ togetherEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = switchNamed(host, TOGETHER);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('togetherEnabled');
    expect(host.textContent).toContain('regarder ou écouter ensemble');
    const order = [...host.querySelectorAll('[data-setting]')].map((node) => node.getAttribute('data-setting'));
    expect(order.indexOf('togetherEnabled')).toBe(order.indexOf('voicemailEnabled') + 1);
  });

  test('« Recevoir les invitations « ensemble » » est activé par défaut', () => {
    const host = dom(<NotificationsSection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(switchNamed(host, TOGETHER)?.getAttribute('aria-checked')).toBe('true');
  });

  test('« Recevoir les invitations « ensemble » » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="togetherEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(TOGETHER);
      expect(label).not.toBe('');
    }
  });

  /* #20700 — l'interrupteur GLOBAL du talkie (#14407) : coupé, la passerelle rend
     « talkie coupé » à chaque Proche qui veut parler à ce compte. */
  const TALKIE = 'Recevoir le talkie';

  test('« Recevoir le talkie » se bascule, écrit SA clé, dit ce qu’il coupe et suit les invitations « ensemble »', () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ talkieEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = switchNamed(host, TALKIE);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('talkieEnabled');
    expect(host.textContent).toContain('vos Proches ne peuvent plus vous parler');
    const order = [...host.querySelectorAll('[data-setting]')].map((node) => node.getAttribute('data-setting'));
    expect(order.indexOf('talkieEnabled')).toBe(order.indexOf('togetherEnabled') + 1);
  });

  test('« Recevoir le talkie » est activé par défaut', () => {
    const host = dom(<NotificationsSection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(switchNamed(host, TALKIE)?.getAttribute('aria-checked')).toBe('true');
  });

  test('« Recevoir le talkie » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="talkieEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(TALKIE);
      expect(label).not.toBe('');
    }
  });

  /* #20540 — la porte du push « un Sang s'approche », juste après le retour d'un contact (défaut : reçue). */
  const BLOOD_NEAR = 'Un de mes Sangs tout près';

  test('« Un de mes Sangs tout près » se bascule, écrit SA clé et suit le retour d’un contact', () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ bloodProximityEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = switchNamed(host, BLOOD_NEAR);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('bloodProximityEnabled');
    const order = [...host.querySelectorAll('[data-setting]')].map((node) => node.getAttribute('data-setting'));
    expect(order.indexOf('bloodProximityEnabled')).toBe(order.indexOf('contactActivityEnabled') + 1);
  });

  test('« Un de mes Sangs tout près » se dit dans chaque langue du catalogue, jamais par sa clé', async () => {
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const host = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = host.querySelector('[data-setting="bloodProximityEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(BLOOD_NEAR);
      expect(label).not.toBe('');
    }
  });

  /* #21180 — la porte de la notification d'un message laissé après un appel manqué (défaut : reçue). */
  const VOICEMAIL = 'Messagerie vocale';

  test('« Messagerie vocale » se bascule et écrit SA clé, dans chaque langue du catalogue', async () => {
    const host = dom(<NotificationsSection language="fr" view={ready({ voicemailEnabled: false })} disabled={false} onToggle={noop} onRetry={noop} />);
    const toggle = switchNamed(host, VOICEMAIL);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.getAttribute('data-setting')).toBe('voicemailEnabled');
    for (const language of ['en', 'es', 'de', 'it', 'pt', 'ar'] as const) {
      await loadInterfaceCatalog(language);
      const other = dom(<NotificationsSection language={language} view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
      const label = other.querySelector('[data-setting="voicemailEnabled"]')?.getAttribute('aria-label') ?? '';
      expect(label).not.toContain('settings.');
      expect(label).not.toBe(VOICEMAIL);
      expect(label).not.toBe('');
    }
  });

  /* Le legacy est décommissionné (#6702) : les options fines de notification
     n'ont plus d'adresse où mener. MASQUÉES — ni lien, ni rangée inerte. */
  test('les options fines, non portées, ne sont pas offertes : aucun lien, l’e-mail est une bascule (#21807)', () => {
    const host = dom(<NotificationsSection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />);
    expect(host.querySelectorAll('a')).toHaveLength(0);
    expect(host.textContent).not.toContain("Plus d'options");
  });
});

/**
 * AUCUN CONTRÔLE DES RÉGLAGES NE VISE UNE AUTRE ORIGINE (#6702, #6715, #6725)
 * — le legacy est décommissionné, la v2 sert tout le domaine. Médias et
 * messages n'ont plus d'adresse et restent masqués (#6723, #6724). La
 * suppression de compte et l'export de données, eux, mènent désormais à leur
 * page de la v2.
 */
describe('les réglages ne mènent plus au legacy', () => {
  const everySection = () =>
    dom(
      <>
        <ProfileCard language="fr" user={{ username: 'awa', displayName: 'Awa Diallo', avatar: null }} />
        <AccountSection language="fr" />
        <PrivacySection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />
        <AppearanceSection language="fr" theme="system" onTheme={noop} interfaceChoice={null} onInterfaceLanguage={noop} primaryLanguage="fr" />
        <NotificationsSection language="fr" view={ready()} disabled={false} onToggle={noop} onRetry={noop} />
        <MediaSection language="fr" />
        <InterfaceFeaturesSection language="fr" showAdmin />
        <DataSection language="fr" />
        <AboutSection language="fr" version="2.0.2" />
        <DeleteAccountButton language="fr" />
      </>,
    );

  test('aucun lien ne vise une autre origine, ni n’ouvre un nouvel onglet — la suppression de compte et l’export compris', () => {
    const host = everySection();
    const hrefs = [...host.querySelectorAll('a[href]')].map((link) => link.getAttribute('href') ?? '');

    expect(hrefs.filter((href) => /^(?:[a-z]+:)?\/\//i.test(href))).toEqual([]);
    expect(host.querySelectorAll('a[target]')).toHaveLength(0);
    expect(hrefs).toContain('/account/deletion');
    expect(hrefs).toContain('/settings/data-export');
  });

  /**
   * Le témoin mesure les LIBELLÉS DE RANGÉE, pas une sous-chaîne du texte
   * entier (#7286) : « Messages favoris », la première rangée « Outils »,
   * CONTIENT « Messages » — chercher la sous-chaîne faisait rougir ce témoin
   * pour une rangée légitime, sans rien dire de la rangée masquée qu'il garde
   * (`settings.messages`, #6724).
   */
  test('aucune rangée masquée n’est rendue, même inerte', () => {
    const rowLabels = [...everySection().querySelectorAll('a .text-body, button .text-body')].map((el) => (el.textContent ?? '').trim());
    for (const label of ["Plus d'options", 'Médias', 'Messages']) {
      expect({ label, present: rowLabels.includes(label) }).toEqual({ label, present: false });
    }
    expect(rowLabels).toContain('Exporter mes données');
  });
});

describe('plus aucune rangée qui renseigne (#18593)', () => {
  /* Les Réglages règlent ; le Profil renseigne. Favoris, publications
     enregistrées, mes sons et Ma Légende ont quitté la section « Outils »
     pour la fiche (« Mes contenus », « Mon activité »). */
  const everyRow = () =>
    dom(
      <>
        <AccountSection language="fr" />
        <AppearanceSection language="fr" theme="system" onTheme={noop} interfaceChoice={null} onInterfaceLanguage={noop} primaryLanguage="fr" />
        <MediaSection language="fr" />
        <InterfaceFeaturesSection language="fr" showAdmin />
        <DataSection language="fr" />
        <AboutSection language="fr" version="2.0.2" />
      </>,
    );

  test('ni favoris, ni publications enregistrées, ni mes sons, ni Ma Légende', () => {
    const host = everyRow();
    for (const href of ['/me/starred-messages', '/me/bookmarks', '/me/sounds', '/me/progression']) {
      expect({ href, present: linkTo(host, href) !== null }).toEqual({ href, present: false });
    }
  });

  test('les réglages du jeu (#9481) restent : un réglage, rangé dans « Fonctions de l’interface »', () => {
    const host = dom(<InterfaceFeaturesSection language="fr" />);
    expect(linkTo(host, '/me/progression/reglages')?.textContent).toContain('Jeu');
    expect(host.querySelector('h2')?.textContent).toBe("FONCTIONS DE L'INTERFACE");
  });

  test('l’administration ne s’offre qu’à qui y a droit', () => {
    expect(dom(<InterfaceFeaturesSection language="fr" />).querySelector('[data-settings-admin]')).toBeNull();
    expect(dom(<InterfaceFeaturesSection language="fr" showAdmin />).querySelector('[data-settings-admin]')).not.toBeNull();
  });
});

describe('à propos', () => {
  test('conditions, politique de confidentialité et version', () => {
    const host = dom(<AboutSection language="fr" version="2.0.2" />);
    expect(linkTo(host, '/terms')?.textContent).toContain("Conditions d'utilisation");
    expect(linkTo(host, '/privacy')?.textContent).toContain('Politique de confidentialité');
    expect(host.textContent).toContain('2.0.2');
  });
});

describe('la déconnexion', () => {
  test('un bouton nommé, actionnable au repos', () => {
    const button = dom(<LogoutButton language="fr" busy={false} onPress={noop} />).querySelector('button');
    expect(button?.textContent).toContain('Déconnexion');
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  test('pendant la déconnexion : désactivé, et il dit ce qui se passe', () => {
    const button = dom(<LogoutButton language="fr" busy onPress={noop} />).querySelector('button');
    expect(button?.hasAttribute('disabled')).toBe(true);
    expect(button?.textContent).toContain('Déconnexion en cours...');
  });
});
