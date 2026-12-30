import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { MyProfile } from '@/lib/api/profile';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { registerMoodPeekHost } from '@/lib/view/mood-peek';

import {
  ContactSection,
  IdentitySection,
  LanguagesSection,
  ActivitySection,
  MembershipLine,
  ProfileHeaderBar,
  ProfileHero,
  ProfileLoadError,
  ProfileOfflineNotice,
  SavedContentSection,
} from './profile-sections';

/**
 * LE PROFIL DESSINÉ (#6289) — miroir `ProfileView.swift` : chaque section est
 * un composant PUR, rendu sans DOM ni TanStack Query (motif
 * `notifications.test.tsx`). Ces témoins prouvent ce qu'aucune capture ne
 * dit : où une section MÈNE, ce qu'elle ANNONCE, et ce qu'elle ne montre pas.
 */

const noop = () => undefined;

const profileOf = (overrides: Partial<MyProfile> = {}): MyProfile => ({
  id: 'u-ada',
  username: 'ada',
  displayName: 'Ada L.',
  firstName: 'Ada',
  lastName: 'Lovelace',
  bio: '',
  avatar: null,
  banner: null,
  systemLanguage: 'fr',
  regionalLanguage: null,
  customDestinationLanguage: 'es',
  email: { masked: 'a•••@meeshy.example', verified: true },
  phone: { masked: '+33 •••• 78', verified: false },
  createdAt: '2025-03-14T09:00:00.000Z',
  ...overrides,
});

describe('l’en-tête', () => {
  test('lecture : un retour NOMMÉ, le titre, et « Modifier »', () => {
    const html = renderToStaticMarkup(
      <ProfileHeaderBar language="fr" editing={false} saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} />,
    );
    expect(html).toContain('aria-label="Retour"');
    expect(html).toContain('Profil');
    expect(html).toContain('Modifier');
    expect(html).not.toContain('disabled');
  });

  /* #6343 — sans profil servi (démarrage à froid, lecture en erreur), aucun
     brouillon ne peut naître : « Modifier » actif serait un bouton sans effet. */
  test('profil pas encore servi, « Modifier » est désactivé — en ligne', () => {
    const html = renderToStaticMarkup(
      <ProfileHeaderBar language="fr" editing={false} saving={false} ready={false} onEdit={noop} onCancel={noop} onSave={noop} />,
    );
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-profile-edit/);
  });

  test('les trois actions sont des boutons du kit, qui s’enfoncent sous le doigt', () => {
    const reading = renderToStaticMarkup(<ProfileHeaderBar language="fr" editing={false} saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} />);
    expect(reading).toMatch(/<button[^>]*data-kit-button=""[^>]*data-profile-edit/);
    const editing = renderToStaticMarkup(<ProfileHeaderBar language="fr" editing saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} />);
    expect(editing).toMatch(/<button[^>]*data-kit-button=""[^>]*data-profile-cancel/);
    expect(editing).toMatch(/<button[^>]*data-kit-button=""[^>]*data-profile-save/);
  });

  test('pendant l’enregistrement, « Enregistrer » montre son attente et la dit', () => {
    const html = renderToStaticMarkup(<ProfileHeaderBar language="fr" editing saving ready onEdit={noop} onCancel={noop} onSave={noop} />);
    expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*data-profile-save/);
  });

  test('édition : « Annuler » et « Enregistrer »', () => {
    const html = renderToStaticMarkup(
      <ProfileHeaderBar language="fr" editing saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} />,
    );
    expect(html).toContain('Annuler');
    expect(html).toContain('Enregistrer');
  });
});

describe('la bannière et l’avatar', () => {
  test('le nom et l’@identifiant ; les initiales quand aucune photo n’est servie', () => {
    const html = renderToStaticMarkup(
      <ProfileHero language="fr" profile={profileOf()} editing={false} pending={{}} onPick={noop} onCancelUpload={noop} />,
    );
    expect(html).toContain('Ada L.');
    expect(html).toContain('@ada');
    expect(html).toContain('>AL<');
    expect(html).not.toContain('<img');
  });

  test('pendant l’envoi, chaque voile tourne un anneau sous sa croix d’annulation (#21806)', () => {
    const html = renderToStaticMarkup(
      <ProfileHero language="fr" profile={profileOf()} editing pending={{ avatar: 'blob:a', banner: 'blob:b' }} onPick={noop} onCancelUpload={noop} />,
    );
    for (const [kind, diameter] of [['avatar', 40], ['banner', 44]] as const) {
      const veil = html.slice(html.indexOf(`data-profile-upload-veil="${kind}"`));
      const ring = veil.slice(veil.indexOf('data-kit-progress-ring'), veil.indexOf('data-profile-cancel-upload'));
      expect(ring).toContain('aria-hidden="true"');
      expect(ring).toContain(`width:${diameter}px`);
      expect(veil.indexOf('data-kit-progress-ring')).toBeLessThan(veil.indexOf(`data-profile-cancel-upload="${kind}"`));
    }
  });

  test('#26812 — le cercle suit la part montée de SON image ; l’autre, qui se prépare, tourne sans part', () => {
    const html = renderToStaticMarkup(
      <ProfileHero
        language="fr"
        profile={profileOf()}
        editing
        pending={{ avatar: 'blob:a', banner: 'blob:b' }}
        progress={{ avatar: 0.4, banner: null }}
        onPick={noop}
        onCancelUpload={noop}
      />,
    );
    const veilOf = (kind: string) => {
      const veil = html.slice(html.indexOf(`data-profile-upload-veil="${kind}"`));
      return veil.slice(0, veil.indexOf('data-profile-cancel-upload'));
    };
    expect(veilOf('avatar')).toContain('data-form="determinate"');
    expect(veilOf('banner')).toContain('data-form="indeterminate"');
  });

  test('une bannière et une photo servies se peignent', () => {
    const html = renderToStaticMarkup(
      <ProfileHero
        language="fr"
        profile={profileOf({ banner: 'https://static.test/b.webp', avatar: 'https://static.test/a.webp' })}
        editing={false}
        pending={{}}
        onPick={noop}
        onCancelUpload={noop}
      />,
    );
    expect(html).toContain('src="https://static.test/b.webp"');
    expect(html).toContain('src="https://static.test/a.webp"');
  });

  /**
   * BANNIÈRE ET PHOTO SONT DES RÉFÉRENCES DE MÉDIA (#6388) — `MyProfile.banner`
   * et `.avatar` portent la clé de stockage (#4324) ou l'adresse héritée
   * d'avant la migration 013. Le témoin voisin sert deux adresses EXTERNES, qui
   * traversent inchangées ; celui-ci prouve les deux formes de la passerelle.
   */
  test('une clé de stockage et une adresse héritée passent par la route de flux', () => {
    const html = renderToStaticMarkup(
      <ProfileHero
        language="fr"
        profile={profileOf({ banner: '2026/09/6aa607/banner.jpg', avatar: 'https://gate.meeshy.me/2026/09/6aa607/harbor_41.png' })}
        editing={false}
        pending={{}}
        onPick={noop}
        onCancelUpload={noop}
      />,
    );
    expect(html).toContain('src="https://gate.meeshy.me/api/v1/attachments/file/2026%2F09%2F6aa607%2Fbanner.jpg"');
    expect(html).toContain('src="https://gate.meeshy.me/api/v1/attachments/file/2026%2F09%2F6aa607%2Fharbor_41.png"');
  });

  test('en édition, deux contrôles NOMMÉS changent la photo et la bannière', () => {
    const html = renderToStaticMarkup(
      <ProfileHero language="fr" profile={profileOf()} editing pending={{}} onPick={noop} onCancelUpload={noop} />,
    );
    expect(html).toContain('Modifier la photo de profil');
    expect(html).toContain('Modifier la bannière');
  });

  test('un envoi en cours montre l’aperçu LOCAL et offre de l’annuler', () => {
    const html = renderToStaticMarkup(
      <ProfileHero
        language="fr"
        profile={profileOf()}
        editing
        pending={{ avatar: 'blob:aperçu-local' }}
        onPick={noop}
        onCancelUpload={noop}
      />,
    );
    expect(html).toContain('src="blob:aperçu-local"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Annuler l’envoi');
  });

  test('l’envoi s’annonce au lecteur d’écran dans une région polie, toujours posée, vide au repos (#17240)', () => {
    const region = (pending: Parameters<typeof ProfileHero>[0]['pending']) => {
      const html = renderToStaticMarkup(
        <ProfileHero language="fr" profile={profileOf()} editing pending={pending} onPick={noop} onCancelUpload={noop} />,
      );
      return html.match(/<p[^>]*data-profile-upload-status[^>]*>([^<]*)<\/p>/);
    };
    const idle = region({});
    expect(idle?.[0]).toContain('role="status"');
    expect(idle?.[0]).toContain('aria-live="polite"');
    expect(idle?.[1]).toBe('');
    expect(region({ banner: 'blob:aperçu' })?.[1]).toBe('Envoi en cours');
  });
});

/**
 * **MON PROFIL MONTRE MON HUMEUR** (#10530, suite de #10528) — la même
 * pastille que sur la fiche d'un autre, et elle se touche : sa cible est posée
 * à côté du bouton de la photo, jamais dedans.
 */
describe('mon humeur sur ma photo', () => {
  const hero = (props: { readonly mood?: string; readonly editing?: boolean; readonly pendingAvatar?: string } = {}) =>
    renderToStaticMarkup(
      <ProfileHero
        language="fr"
        profile={profileOf({ avatar: 'https://static.test/a.webp' })}
        editing={props.editing ?? false}
        pending={props.pendingAvatar === undefined ? {} : { avatar: props.pendingAvatar }}
        onPick={noop}
        onCancelUpload={noop}
        moodAuthorId="u-ada"
        {...(props.mood === undefined ? {} : { mood: props.mood })}
      />,
    );

  test('sans humeur servie, aucune pastille', () => {
    expect(hero()).not.toContain('data-mood');
  });

  test('avec une humeur, la pastille est là et elle respire', () => {
    const html = hero({ mood: '🎉' });

    expect(html).toContain('data-mood="🎉"');
    expect(html).toContain('mood-breathe');
  });

  test('elle se touche, sur une cible posée hors du bouton de la photo', () => {
    const release = registerMoodPeekHost();
    const html = hero({ mood: '🎉' });
    release();
    const photo = html.slice(html.indexOf('data-profile-open-image="avatar"'));
    const button = photo.slice(0, photo.indexOf('</button>'));

    expect(html).toMatch(/data-mood-peek="u-ada"[^>]*aria-label="Humeur de Ada L\."/);
    expect(button).toContain('data-mood="🎉"');
    expect(button).not.toContain('data-mood-peek');
  });

  /** En édition, le coin de la photo porte le contrôle qui la REMPLACE : la
   * pastille s'efface, elle ne se dispute pas la place. */
  test('en édition ou pendant un envoi, la pastille s’efface', () => {
    const release = registerMoodPeekHost();
    const editing = hero({ mood: '🎉', editing: true });
    const sending = hero({ mood: '🎉', pendingAvatar: 'blob:aperçu-local' });
    release();

    expect(editing).not.toContain('data-mood');
    expect(sending).not.toContain('data-mood');
  });
});

describe('l’identité', () => {
  test('lecture : prénom, nom, pseudo, nom d’affichage, et la bio vide invite', () => {
    const html = renderToStaticMarkup(<IdentitySection language="fr" profile={profileOf()} editing={false} draft={null} onDraft={noop} />);
    for (const text of ['IDENTITÉ', 'Prénom', 'Ada', 'Nom', 'Lovelace', 'Pseudo', '@ada', 'Nom d&#x27;affichage', 'Ada L.', 'Parlez de vous...']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('<input');
  });

  test('édition : des champs ÉTIQUETÉS portent le brouillon — le pseudo reste en lecture', () => {
    const html = renderToStaticMarkup(
      <IdentitySection
        language="fr"
        profile={profileOf()}
        editing
        draft={{ firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada Lovelace', bio: 'Pionnière' }}
        onDraft={noop}
      />,
    );
    expect(html.match(/<input/g)?.length).toBe(3);
    expect(html.match(/<textarea/g)?.length).toBe(1);
    expect(html).toContain('value="Ada Lovelace"');
    expect(html).toContain('Pionnière');
    expect(html).toContain('maxLength="500"');
    expect(html).not.toContain('value="ada"');
  });
});

describe('le plancher des noms (#13825)', () => {
  const edit = (draft: { firstName: string; lastName: string; displayName: string }) =>
    renderToStaticMarkup(<IdentitySection language="fr" profile={profileOf()} editing draft={{ ...draft, bio: '' }} onDraft={noop} />);

  for (const key of ['firstName', 'lastName', 'displayName'] as const) {
    test(`« A » dans ${key} : le refus DIT le minimum sous le champ`, () => {
      const html = edit({ firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada L.', [key]: 'A' });
      expect(html).toContain('role="alert"');
      expect(html).toContain('2 caractères au moins.');
      expect(html).toContain('aria-invalid="true"');
    });
  }

  test('un emoji dans le prénom se DIT sous le champ, dans la langue du lecteur (#6331)', () => {
    const html = edit({ firstName: 'Awa 🌍', lastName: 'Lovelace', displayName: 'Ada 🌍' });
    expect(html.match(/role="alert"/gu)).toHaveLength(1);
    expect(html).toContain('Pas d’emoji dans ce champ.');
  });

  test('« Al » passe : aucun refus', () => {
    const html = edit({ firstName: 'Al', lastName: 'Li', displayName: 'Ly', });
    expect(html).not.toContain('role="alert"');
  });

  test('Enregistrer est inactif tant qu\'un nom est trop court', () => {
    const blocked = renderToStaticMarkup(<ProfileHeaderBar language="fr" editing saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} saveBlocked />);
    expect(blocked).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-profile-save/u);
    const free = renderToStaticMarkup(<ProfileHeaderBar language="fr" editing saving={false} ready onEdit={noop} onCancel={noop} onSave={noop} />);
    expect(free).not.toMatch(/<button[^>]*aria-disabled="true"[^>]*data-profile-save/u);
  });
});

describe('changer ce qui m’identifie (#6326)', () => {
  test('chaque rangée ouvre son changement, et dit laquelle', () => {
    const identity = renderToStaticMarkup(
      <IdentitySection language="fr" profile={profileOf()} editing={false} draft={null} onDraft={noop} onChangeUsername={noop} />,
    );
    const contact = renderToStaticMarkup(<ContactSection language="fr" email={profileOf().email} phone={null} onChangeContact={noop} />);
    expect(identity).toContain('aria-label="Modifier · Pseudo"');
    expect(contact).toContain('aria-label="Modifier · Email"');
    expect(contact).toContain('aria-label="Modifier · Téléphone"');
    expect(`${identity}${contact}`.replace(/<[^>]*>/gu, ' ')).not.toContain('Modifier');
  });

  test('sans porte à ouvrir, aucun contrôle inerte', () => {
    expect(renderToStaticMarkup(<ContactSection language="fr" email={null} phone={null} />)).not.toContain('<button');
  });
});

describe('le contact', () => {
  test('masqué, avec l’état de vérification ; rien à montrer se dit « — »', () => {
    const html = renderToStaticMarkup(<ContactSection language="fr" email={profileOf().email} phone={profileOf().phone} />);
    expect(html).toContain('a•••@meeshy.example');
    expect(html).toContain('Vérifié');
    expect(html).toContain('+33 •••• 78');
    expect(html).toContain('Non vérifié');
    expect(renderToStaticMarkup(<ContactSection language="fr" email={null} phone={null} />)).toContain('—');
  });
});

describe('les langues du Prisme', () => {
  test('les TROIS rangs, dans l’ordre de résolution, chacun sa langue nommée dans sa langue', () => {
    const html = renderToStaticMarkup(
      <LanguagesSection
        language="fr"
        systemLanguage="fr"
        regionalLanguage={null}
        customDestinationLanguage="es"
        disabled={false}
        onOpen={noop}
        onClear={noop}
      />,
    );
    const primary = html.indexOf('Langue principale');
    const regional = html.indexOf('Langue régionale');
    const custom = html.indexOf('Langue personnalisée');
    expect(primary).toBeGreaterThan(-1);
    expect(regional).toBeGreaterThan(primary);
    expect(custom).toBeGreaterThan(regional);
    expect(html).toContain('lang="fr"');
    expect(html).toContain('lang="es"');
    expect(html).toContain('Aucune');
    expect(html).toContain('Le contenu est traduit dans la première de ces langues qui est disponible.');
    expect(html).not.toContain('Le contenu sera traduit dans cette langue');
  });

  test('un rang secondaire posé se retire par un contrôle NOMMÉ ; la langue principale, jamais', () => {
    const html = renderToStaticMarkup(
      <LanguagesSection
        language="fr"
        systemLanguage="fr"
        regionalLanguage="de"
        customDestinationLanguage={null}
        disabled={false}
        onOpen={noop}
        onClear={noop}
      />,
    );
    expect(html).toContain('Retirer la langue régionale');
    expect(html).not.toContain('Retirer la langue principale');
    expect(html).not.toContain('Retirer la langue personnalisée');
  });

  test('désactivés, les rangs se lisent mais ne s’ouvrent pas', () => {
    const html = renderToStaticMarkup(
      <LanguagesSection
        language="fr"
        systemLanguage="fr"
        regionalLanguage="de"
        customDestinationLanguage={null}
        disabled
        onOpen={noop}
        onClear={noop}
      />,
    );
    expect(html.match(/disabled=""/g)?.length).toBe(3);
  });
});

/**
 * À 320 POINTS, EN ALLEMAND (#26874) — le titre du rang personnalisé
 * (« Benutzerdefinierte Sprache », 27 caractères) et la valeur « Deutsch »
 * ne doivent pas se couper l’une l’autre : le titre cède (il passe à la
 * ligne), la valeur se lit entière, jamais tronquée, et « Retirer » garde
 * 44 px. La rangée est un élément de grille : sans `min-w-0`, elle ne peut
 * pas céder sous son contenu minimal à 320 px.
 */
describe('les langues à 320 points, en allemand (#26874)', () => {
  test('le titre long passe à la ligne, « Deutsch » se lit entier, « Retirer » garde 44 px', async () => {
    await loadInterfaceCatalog('de');
    const html = renderToStaticMarkup(
      <LanguagesSection
        language="de"
        systemLanguage="de"
        regionalLanguage={null}
        customDestinationLanguage="de"
        disabled={false}
        onOpen={noop}
        onClear={noop}
      />,
    );
    const customStart = html.lastIndexOf('<li', html.indexOf('data-prism-rank="customDestinationLanguage"'));
    const custom = html.slice(customStart, html.indexOf('</li>', customStart));
    expect(custom).toContain('Benutzerdefinierte Sprache');
    expect(custom).toContain('lang="de"');
    expect(custom).toContain('>Deutsch<');
    expect(custom).not.toContain('truncate');
    expect(custom).not.toContain('text-overflow:ellipsis');
    expect(custom).toMatch(/<li[^>]*data-prism-rank="customDestinationLanguage"[^>]*class="[^"]*min-w-0/);
    expect(custom).toMatch(/class="[^"]*break-words[^"]*"[^>]*>\s*Benutzerdefinierte Sprache/);
    expect(custom).toMatch(/<button[^>]*data-prism-clear="customDestinationLanguage"[^>]*aria-label="Benutzerdefinierte Sprache entfernen"[^>]*style="[^"]*min-width:44px[^"]*min-height:44px/);
  });
});

describe('mon activité, mes contenus, mon ancienneté (#18593)', () => {
  const stats = { totalMessages: 1204, totalConversations: 18, totalTranslations: 356, languagesUsed: 4, memberDays: 183, friendRequestsReceived: 2 };

  test('« Mon activité » : messages, conversations, traductions — rien qui ne dise Meeshy', () => {
    const html = renderToStaticMarkup(<ActivitySection language="fr" stats={stats} />);
    const read = html.replace(/<[^>]+>/gu, ' ').replace(/(\d)\s+(?=\d)/gu, '$1');
    for (const text of ['MON ACTIVITÉ', '1204', 'Messages', '18', 'Conversations', '356', 'Traductions']) {
      expect(read).toContain(text);
    }
    expect([...html.matchAll(/data-stat="(\w+)"/g)].map((match) => match[1])).toEqual(['totalMessages', 'totalConversations', 'totalTranslations']);
    for (const gone of ['Langues', 'Jours', '183']) expect(read).not.toContain(gone);
    expect(read.split(/\s+/u)).not.toContain('4');
  });

  test('Ma Légende ferme le bloc et mène à /me/progression', () => {
    expect(renderToStaticMarkup(<ActivitySection language="fr" stats={stats} />)).toContain('href="/me/progression"');
  });

  test('sans statistiques en cache, un squelette OCCUPÉ — jamais des zéros inventés', () => {
    const html = renderToStaticMarkup(<ActivitySection language="fr" stats={null} loading />);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('>0<');
  });

  test('« Mon activité » est la bande de chiffres du kit, comme la fiche d’un autre (#21806)', () => {
    const html = renderToStaticMarkup(<ActivitySection language="fr" stats={stats} />);
    expect(html).toContain('data-kit-figure-band');
    expect(html).toContain('data-size="compact"');
    expect(renderToStaticMarkup(<ActivitySection language="fr" stats={null} loading />)).toContain('data-state="loading"');
  });

  test('en échec sans chiffres, plus de squelette éternel : un bloc d’erreur et « Réessayer » (#21806)', () => {
    const html = renderToStaticMarkup(<ActivitySection language="fr" stats={null} failed onRetry={noop} />);
    expect(html).not.toContain('aria-busy="true"');
    expect(html).toContain('data-kit-state-block');
    expect(html).toContain('Réessayer');
    expect(renderToStaticMarkup(<ActivitySection language="fr" stats={null} failed online={false} onRetry={noop} />)).toContain('data-kind="offline"');
  });

  test('« Mes contenus » : messages favoris, publications enregistrées, mes sons — les portes venues des Réglages', () => {
    const html = renderToStaticMarkup(<SavedContentSection language="fr" />);
    expect(html).toContain('MES CONTENUS');
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual(['/me/starred-messages', '/me/bookmarks', '/me/sounds']);
    for (const label of ['Messages favoris', 'Publications enregistrées', 'Mes sons']) expect(html).toContain(label);
  });

  test('l’ancienneté en une ligne, au mois près, dans la langue de l’interface', () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    expect(renderToStaticMarkup(<MembershipLine language="fr" createdAt="2026-03-14T09:00:00.000Z" now={now} />)).toContain('Sur Meeshy depuis mars 2026');
  });

  test('une date absente, illisible ou à venir ne dit aucun mois inventé', () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    expect(renderToStaticMarkup(<MembershipLine language="fr" createdAt={null} now={now} />)).toBe('');
    expect(renderToStaticMarkup(<MembershipLine language="fr" createdAt="pas une date" now={now} />)).toBe('');
    expect(renderToStaticMarkup(<MembershipLine language="fr" createdAt="2027-01-01T00:00:00.000Z" now={now} />)).toBe('');
  });
});

describe('les états', () => {
  test('l’erreur à cache vide s’annonce et offre de réessayer', () => {
    const html = renderToStaticMarkup(<ProfileLoadError language="fr" onRetry={noop} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Impossible de charger votre profil');
    expect(html).toContain('Réessayer');
  });

  test('pendant la relecture du profil, « Réessayer » attend et le dit', () => {
    const html = renderToStaticMarkup(<ProfileLoadError language="fr" retrying onRetry={noop} />);
    expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*data-profile-retry/);
    expect(renderToStaticMarkup(<ProfileLoadError language="fr" onRetry={noop} />)).not.toContain('aria-busy');
  });

  test('hors ligne, le profil reste lisible et le dit', () => {
    const html = renderToStaticMarkup(<ProfileOfflineNotice language="fr" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('Hors ligne');
  });
});
