import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { FriendRequestRecord } from '@/lib/api/friend-requests';
import type { PublicProfileStats } from '@/lib/api/public-profile';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { ProfileActionKind, ProfileRelation } from '@/lib/profile/relation';
import { actionsFor } from '@/lib/profile/relation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileRelationSection, ProfileStatsBand, ProfileStatsSection } from './user-profile-sections';
import { ProfilePostsEmpty } from './user-profile-states';
import { ProfileSignInButton } from './user-profile-talk';

/**
 * **LES PIÈCES DU PROFIL PUBLIC, DESSINÉES** (#7083) — ce qu'aucune capture ne
 * dit et qu'aucun témoin de port ne peut prouver : qu'un compteur ABSENT ne
 * peint aucune tuile, que la tuile « Stories » n'est pas un bouton, et qu'un
 * lecteur sans session reçoit une INVITATION plutôt qu'un contrôle inerte.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const noop = () => undefined;

/** LA CHARGE D'UN TIERS — `servedUserStats` a RETIRÉ les quatre intimes
 * (`routes/user-stats.ts:245-251`). Le décodeur les rend `null`, jamais `0`. */
const THIRD_PARTY: PublicProfileStats = {
  languagesUsed: 4,
  memberDays: 561,
  postsCount: 3,
  reelsCount: 2,
  storiesCount: 7,
  totalMessages: null,
  totalConversations: null,
  totalTranslations: null,
  friendRequestsReceived: null,
};

const SELF: PublicProfileStats = { ...THIRD_PARTY, totalMessages: 1204, totalConversations: 18, totalTranslations: 340, friendRequestsReceived: 3 };

const parse = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
};

const band = (stats: PublicProfileStats | null, filter: 'all' | 'posts' | 'reels' = 'all') =>
  parse(renderToStaticMarkup(<ProfileStatsBand language="fr" stats={stats} filter={filter} onFilter={noop} />));

const statsSection = (stats: PublicProfileStats | null) =>
  parse(renderToStaticMarkup(<ProfileStatsSection language="fr" stats={stats} loading={false} />));

describe('ProfileStatsBand — ce qui est servi, et rien de plus', () => {
  test('les trois tuiles portent les comptes SERVIS', () => {
    const el = band(THIRD_PARTY);
    expect(el.querySelector('[data-profile-tile="postsCount"]')?.textContent).toContain('3');
    expect(el.querySelector('[data-profile-tile="reelsCount"]')?.textContent).toContain('2');
    expect(el.querySelector('[data-profile-tile="storiesCount"]')?.textContent).toContain('7');
  });

  test('« 0 » SERVI se peint — il est distinct d’un compteur absent', () => {
    const el = band({ ...THIRD_PARTY, postsCount: 0 });
    const tile = el.querySelector('[data-profile-tile="postsCount"]');
    expect(tile).not.toBeNull();
    expect(tile?.querySelector('strong')?.textContent).toBe('0');
  });

  test('un compteur ABSENT ne peint AUCUNE tuile — jamais un zéro fabriqué', () => {
    const el = band({ ...THIRD_PARTY, reelsCount: null });
    expect(el.querySelector('[data-profile-tile="reelsCount"]')).toBeNull();
    expect(el.querySelector('[data-profile-tile="postsCount"]')).not.toBeNull();
  });

  test('« Publications » et « Réels » sont des BOUTONS ; « Stories » n’en est PAS un', () => {
    const el = band(THIRD_PARTY);
    expect(el.querySelector('[data-profile-tile="postsCount"] button')).not.toBeNull();
    expect(el.querySelector('[data-profile-tile="reelsCount"] button')).not.toBeNull();
    /* iOS l'ouvre parce qu'il a l'écran ; la v3.1 ne l'a pas. Un bouton sans
       effet serait un contrôle qui ment (loi 4). */
    expect(el.querySelector('[data-profile-tile="storiesCount"] button')).toBeNull();
  });

  test('la tuile ACTIVE le dit, et son libellé devient « tout afficher »', () => {
    const active = band(THIRD_PARTY, 'reels').querySelector('[data-profile-filter="reels"]');
    expect(active?.getAttribute('aria-pressed')).toBe('true');
    expect(active?.getAttribute('aria-label')).toBe('Tout afficher');
    const idle = band(THIRD_PARTY, 'all').querySelector('[data-profile-filter="reels"]');
    expect(idle?.getAttribute('aria-pressed')).toBe('false');
    expect(idle?.getAttribute('aria-label')).toBe('Filtrer sur Réels');
  });

  test('chaque tuile porte UN nom lisible, « valeur + nom », jamais deux fragments épars', () => {
    const el = band(THIRD_PARTY);
    expect(el.querySelector('[data-profile-tile="storiesCount"] [role="img"]')?.getAttribute('aria-label')).toBe('7 Stories');
  });

  test('sans statistiques, aucun bandeau — pas un bandeau de zéros', () => {
    expect(band(null).querySelector('[data-profile-band]')).toBeNull();
  });
});

describe('ProfileStatsSection — le défaut d’iOS qu’on ne copie pas', () => {
  test('sur la fiche d’un TIERS, « Messages » et « Traductions » sont ABSENTS du document', () => {
    const el = statsSection(THIRD_PARTY);
    expect(el.querySelector('[data-profile-stat="languagesUsed"]')).not.toBeNull();
    expect(el.querySelector('[data-profile-stat="memberDays"]')).not.toBeNull();
    /* iOS rend `stats.totalMessages` sans condition et annonce « 0 Messages »
       sur la fiche d'autrui — une valeur FAUSSE présentée comme mesurée. */
    expect(el.querySelector('[data-profile-stat="totalMessages"]')).toBeNull();
    expect(el.querySelector('[data-profile-stat="totalTranslations"]')).toBeNull();
    expect(el.textContent).not.toContain('Messages');
    expect(el.textContent).not.toContain('Traductions');
  });

  test('sur SA PROPRE fiche, les deux compteurs intimes se peignent', () => {
    const el = statsSection(SELF);
    expect(el.querySelector('[data-profile-stat="totalMessages"]')?.textContent?.replace(/\s/gu, '')).toContain('1204');
    expect(el.querySelector('[data-profile-stat="totalTranslations"]')?.textContent).toContain('340');
  });

  test('« En chiffres » est la bande du kit : messages, traductions, langues, jours', () => {
    const el = statsSection(SELF);
    expect(el.querySelector('[role="heading"]')?.textContent).toBe('En chiffres');
    const band = el.querySelector('[data-profile-stats] [data-kit-figure-band]');
    expect(band?.getAttribute('data-size')).toBe('compact');
    expect([...el.querySelectorAll('[data-profile-stat]')].map((node) => node.getAttribute('data-profile-stat'))).toEqual(['totalMessages', 'totalTranslations', 'languagesUsed', 'memberDays']);
    expect(el.querySelector('[data-profile-stat="languagesUsed"] [data-kit-figure-value]')?.textContent).toBe('4');
  });

  test('en chargement, les chiffres attendent dans la bande, pas dans quatre cartes à part', () => {
    const el = parse(renderToStaticMarkup(<ProfileStatsSection language="fr" stats={null} loading />));
    expect(el.querySelector('[data-profile-stats] [data-kit-figure-band]')).not.toBeNull();
    expect(el.querySelectorAll('[data-kit-figure][data-state="loading"]').length).toBe(4);
  });

  test('chiffres en échec, chargement fini : « En chiffres » ne reste pas seul au-dessus de rien (#21806)', () => {
    expect(statsSection(null).querySelector('[data-profile-stats]')).toBeNull();
  });

  test('aucun compteur servi : la section se retire', () => {
    const empty: PublicProfileStats = { ...THIRD_PARTY, languagesUsed: null, memberDays: null };
    expect(statsSection(empty).querySelector('[data-profile-stats]')).toBeNull();
  });

  test('l’ancienneté quitte les statistiques pour la ligne du pseudo ; la tuile « Jours » reste, comme iOS', () => {
    const el = statsSection(THIRD_PARTY);
    expect(el.querySelector('[data-profile-member-since]')).toBeNull();
    expect(el.querySelector('[data-profile-stat="memberDays"]')).not.toBeNull();
  });
});

describe('ProfilePostsEmpty — le vide d’un FILTRE n’est pas le vide d’un COMPTE', () => {
  const empty = (filter: 'all' | 'posts' | 'reels') =>
    parse(renderToStaticMarkup(<ProfilePostsEmpty language="fr" filter={filter} onClear={() => undefined} />));

  test('sans filtre, c’est le compte qui ne publie rien', () => {
    const el = empty('all');
    expect(el.querySelector('[data-profile-posts-empty]')?.getAttribute('data-profile-posts-empty')).toBe('all');
    expect(el.textContent).toContain('Aucune publication');
    expect(el.textContent).not.toContain('Rien de public à lire');
    expect(el.querySelectorAll('p').length).toBe(1);
  });

  /* Le bandeau annonce « 2 Réels » au-dessus : lui répondre « Aucune
     publication » serait faux au même instant, et priverait le lecteur du
     SEUL geste qui le sort de là — re-toucher la tuile. */
  test('sous un filtre, le texte nomme ce qui manque ET rend son geste', () => {
    const reels = empty('reels');
    expect(reels.textContent).toContain('Aucun réel');
    expect(reels.textContent).not.toContain('Aucune publication');
    expect(reels.textContent).not.toContain('Touchez à nouveau');
    expect(reels.querySelectorAll('p').length).toBe(1);
    expect(reels.querySelector('[data-profile-posts-clear]')?.textContent).toBe('Tout afficher');
    expect(empty('all').querySelector('[data-profile-posts-clear]')).toBeNull();
    expect(empty('posts').textContent).toContain('Aucun poste');
  });

  test('sur son propre profil, le vide mène au studio : « Nouvelle publication » (#21806)', () => {
    const own = parse(renderToStaticMarkup(<ProfilePostsEmpty language="fr" filter="all" own onClear={() => undefined} />));
    const publish = own.querySelector('a[data-profile-posts-publish]');
    expect(publish?.getAttribute('href')).toBe('/posts/new');
    expect(publish?.textContent).toBe('Nouvelle publication');
    expect(empty('all').querySelector('[data-profile-posts-publish]')).toBeNull();
    expect(parse(renderToStaticMarkup(<ProfilePostsEmpty language="fr" filter="reels" own onClear={() => undefined} />)).querySelector('[data-profile-posts-publish]')).toBeNull();
  });
});

/** La ligne servie par `relationRequestId`, telle que `pendingRequestFrom` la
 * bâtit (#7122). */
const PENDING_ROW: FriendRequestRecord = {
  id: 'fr-1',
  senderId: 'u-kwame',
  receiverId: 'u-me',
  status: 'pending',
  message: null,
  createdAt: '2026-09-21T09:00:00.000Z',
  sender: null,
  receiver: null,
};

const relationSection = (params: {
  readonly relation: ProfileRelation;
  readonly signedIn?: boolean;
  readonly online?: boolean;
  readonly pending?: ProfileActionKind | null;
}) =>
  parse(
    renderToStaticMarkup(
      <ProfileRelationSection
        language="fr"
        relation={params.relation}
        actions={actionsFor(params.relation)}
        name="Kwame Mensah"
        signedIn={params.signedIn ?? true}
        online={params.online ?? true}
        busy={(params.pending ?? null) !== null}
        pending={params.pending ?? null}
        onAction={noop}
      />,
    ),
  );

describe('ProfileRelationSection — le geste touché dit qu’il attend', () => {
  test('« Ajouter » en vol : ce bouton seul est en attente, les autres sont seulement désactivés', () => {
    const el = relationSection({ relation: { kind: 'none' }, pending: 'add' });
    expect(el.querySelector('[data-profile-action="add"]')?.getAttribute('aria-busy')).toBe('true');
    expect(el.querySelector('[data-profile-action="write"]')?.hasAttribute('aria-busy')).toBe(false);
    expect(el.querySelector('[data-profile-action="write"]')?.hasAttribute('disabled')).toBe(true);
  });
});

describe('ProfileRelationSection — un contrôle existe s’il a un effet', () => {
  test('un lecteur SANS session : la section se retire, « Se connecter » vit dans la barre des faces (#21806)', () => {
    const el = relationSection({ relation: { kind: 'none' }, signedIn: false });
    expect(el.querySelector('[data-profile-signin]')).toBeNull();
    expect(el.querySelector('[data-profile-relation]')).toBeNull();
    expect(el.querySelector('[data-profile-action="add"]')).toBeNull();
  });

  test('« Se connecter » se LIT en toutes lettres : une capsule de verre du kit, la clé en tête, jamais désactivée (#21914)', () => {
    const el = parse(renderToStaticMarkup(<ProfileSignInButton language="fr" onSignIn={noop} />));
    const button = el.querySelector('button[data-profile-signin-cta]');
    expect(button?.getAttribute('data-kit-button')).toBe('');
    expect(button?.getAttribute('data-kind')).toBe('glass');
    expect(button?.querySelector('.kit-button__glyph svg')).not.toBeNull();
    const shown = button?.cloneNode(true) as HTMLElement | undefined;
    shown?.querySelectorAll('.sr-only, [aria-hidden="true"]').forEach((hidden) => hidden.remove());
    expect(shown?.textContent?.trim()).toBe('Se connecter');
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  test('sans relation : ajouter et écrire au repos ; bloquer et signaler vivent dans la sécurité, pas derrière ⋯', () => {
    const el = relationSection({ relation: { kind: 'none' } });
    expect([...el.querySelectorAll('[data-profile-action]')].map((n) => n.getAttribute('data-profile-action'))).toEqual(['add', 'write']);
    expect(el.querySelector('[data-profile-more]')).toBeNull();
  });

  /* AMENDÉ PAR #7122 — la ligne de la demande arrive AVEC l'identité, et ce
     témoin mesurait l'attente du panier. Ce qui est gardé maintenant : la
     bannière dit de quoi il s'agit, et les trois gestes sont ARMÉS d'emblée. */
  test('une demande REÇUE explique de quoi il s’agit, et offre accepter / refuser ARMÉS', () => {
    const el = relationSection({ relation: { kind: 'pendingReceived', request: PENDING_ROW } });
    expect(el.querySelector('[data-profile-context]')?.textContent).toContain('Kwame Mensah');
    expect(el.querySelector('[data-profile-action="accept"]')?.hasAttribute('disabled')).toBe(false);
    expect(el.querySelector('[data-profile-action="reject"]')?.hasAttribute('disabled')).toBe(false);
    expect(el.querySelector('[data-profile-action="write"]')?.hasAttribute('disabled')).toBe(false);
  });

  const seenText = (node: Element | null | undefined): string => {
    const copy = node?.cloneNode(true) as HTMLElement | undefined;
    copy?.querySelectorAll('.sr-only').forEach((hidden) => hidden.remove());
    return (copy?.textContent ?? '').replace(/\s+/g, ' ').trim();
  };

  test('une demande reçue se lit en deux mots et deux verbes ; la phrase entière et le nom restent dits (#24048)', () => {
    const el = relationSection({ relation: { kind: 'pendingReceived', request: PENDING_ROW } });
    const banner = el.querySelector('[data-profile-context]');
    expect(seenText(banner)).toBe('À répondre');
    expect(banner?.querySelector('.sr-only')?.textContent).toBe('Kwame Mensah souhaite entrer en contact avec vous. Acceptez pour échanger des messages.');
    const accept = el.querySelector('[data-profile-action="accept"]');
    const reject = el.querySelector('[data-profile-action="reject"]');
    expect(seenText(accept)).toBe('Accepter');
    expect(seenText(reject)).toBe('Refuser');
    expect(accept?.getAttribute('aria-label')).toBe('Accepter la demande de Kwame Mensah');
    expect(reject?.getAttribute('aria-label')).toBe('Refuser la demande de Kwame Mensah');
  });

  test('une demande envoyée : « Demande envoyée » et « Annuler », le nom dit et non redit', () => {
    const el = relationSection({ relation: { kind: 'pendingSent', request: PENDING_ROW } });
    const banner = el.querySelector('[data-profile-context]');
    expect(seenText(banner)).toBe('Demande envoyée');
    expect(banner?.querySelector('.sr-only')?.textContent).toBe('Demande envoyée à Kwame Mensah.');
    const cancel = el.querySelector('[data-profile-action="cancel"]');
    expect(seenText(cancel)).toBe('Annuler');
    expect(cancel?.getAttribute('aria-label')).toBe('Annuler la demande envoyée à Kwame Mensah');
  });

  /* SANS SA LIGNE, LE GESTE N'EXISTE PAS — il n'est plus grisé (#7122) :
     il n'y a plus d'attente au bout de laquelle il s'armerait. */
  test('sans la ligne de la demande, ni « Accepter » ni « Refuser » ne sont peints', () => {
    const el = relationSection({ relation: { kind: 'pendingReceived', request: null } });
    expect(el.querySelector('[data-profile-context]')?.textContent).toContain('Kwame Mensah');
    expect(el.querySelector('[data-profile-action="accept"]')).toBeNull();
    expect(el.querySelector('[data-profile-action="reject"]')).toBeNull();
    expect(el.querySelector('[data-profile-action="write"]')?.hasAttribute('disabled')).toBe(false);
  });

  test('hors ligne, AUCUN geste d’écriture ne part — la v3.1 n’a pas de file d’écriture', () => {
    const el = relationSection({ relation: { kind: 'none' }, online: false });
    expect([...el.querySelectorAll('[data-profile-action]')].every((n) => n.hasAttribute('disabled'))).toBe(true);
  });

  test('un ami : la section n’a ni titre ni icône — les outils ne se rangent sous aucun « Connexion »', () => {
    const el = relationSection({ relation: { kind: 'friend' } });
    expect(el.querySelector('h2, [role="heading"]')).toBeNull();
    expect(el.textContent).not.toContain('Connexion');
  });

  test('sans lien servi, la section se titre « Notre cercle », sans icône', () => {
    const el = relationSection({ relation: { kind: 'none' } });
    const heading = el.querySelector('h2, [role="heading"]');
    expect(heading?.textContent).toBe('Notre cercle');
    expect(heading?.querySelector('svg')).toBeNull();
  });

  test('un CONTACT ne se redemande pas : écrire au repos, bloquer et signaler hors de la section', () => {
    const el = relationSection({ relation: { kind: 'friend' } });
    expect([...el.querySelectorAll('[data-profile-action]')].map((n) => n.getAttribute('data-profile-action'))).toEqual(['write']);
    expect(el.querySelector('[data-profile-context]')).toBeNull();
  });
});
