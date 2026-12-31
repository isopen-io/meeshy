import { describe, expect, test } from 'bun:test';

import type { HttpTransport } from './http';
import {
  decodePublicProfile,
  decodePublicProfileView,
  decodePublicStats,
  decodeServedRelation,
  loadPublicProfile,
  loadPublicProfileStats,
  PUBLIC_PROFILE_QUERY_PREFIX,
  publicProfileQueryKey,
  publicProfileStatsQueryKey,
  PUBLIC_PROFILE_STALE_TIME,
} from './public-profile';

/**
 * LE PORT DU PROFIL PUBLIC (#7083) — ce que le décodeur laisse entrer dans le
 * cache PERSISTÉ, et ce qu'il en tient dehors.
 *
 * Deux affirmations portent tout le lot et sont écrites ici plutôt qu'ailleurs :
 * la PRÉSENCE n'entre que telle que la passerelle l'a SERVIE (loi du
 * 2026-08-25, #9063), et un compteur ABSENT n'est
 * pas un compteur à ZÉRO (`servedUserStats` RETIRE les quatre intimes à un
 * tiers — `services/gateway/src/routes/user-stats.ts:220-225`, `:245-251`).
 */

const WIRE_THIRD_PARTY = {
  id: 'u-rich-kwame',
  username: 'kwame-mensah',
  displayName: 'Kwame Mensah',
  avatar: 'media:avatar',
  banner: 'media:banner',
  bio: 'Compte de démonstration.',
  createdAt: '2024-03-08T09:00:00.000Z',
  stats: {
    languagesUsed: 4,
    memberDays: 512,
    postsCount: 7,
    reelsCount: 2,
    storiesCount: 0,
    languages: ['fr', 'en'],
    achievements: [{ id: 'a1' }],
  },
  relation: 'none',
  isSelf: false,
} as const;

describe('decodePublicProfile', () => {
  test('rend la bannière, l’ancienneté, la bio et le nom affiché', () => {
    expect(decodePublicProfile(WIRE_THIRD_PARTY)).toEqual({
      id: 'u-rich-kwame',
      username: 'kwame-mensah',
      displayName: 'Kwame Mensah',
      avatar: 'media:avatar',
      banner: 'media:banner',
      bio: 'Compte de démonstration.',
      createdAt: '2024-03-08T09:00:00.000Z',
    });
  });

  test('le rôle SERVI entre dans l’identité (la fiche d’un collègue de l’équipe, #16864) ; absent, il n’est pas inventé', () => {
    expect(decodePublicProfile({ ...WIRE_THIRD_PARTY, role: 'ADMIN' })?.role).toBe('ADMIN');
    expect('role' in (decodePublicProfile({ ...WIRE_THIRD_PARTY, role: '' }) ?? {})).toBe(false);
    expect('role' in (decodePublicProfile(WIRE_THIRD_PARTY) ?? {})).toBe(false);
  });

  test('une bannière VIDE est `null`, jamais une chaîne à peindre', () => {
    expect(decodePublicProfile({ ...WIRE_THIRD_PARTY, banner: '' })?.banner).toBeNull();
    expect(decodePublicProfile({ ...WIRE_THIRD_PARTY, banner: null })?.banner).toBeNull();
  });

  test('la PRÉSENCE n’entre pas dans l’IDENTITÉ — elle voyage à côté, dans la vue', () => {
    const decoded = decodePublicProfile({ ...WIRE_THIRD_PARTY, isOnline: true, lastActiveAt: '2026-09-19T10:00:00.000Z' });
    expect(decoded).not.toBeNull();
    expect(Object.keys(decoded ?? {}).sort()).toEqual(['avatar', 'banner', 'bio', 'createdAt', 'displayName', 'id', 'username']);
  });

  test('une charge sans `id` ne montre personne — fail-closed', () => {
    const { id: _id, ...sansId } = WIRE_THIRD_PARTY;
    expect(decodePublicProfile(sansId)).toBeNull();
  });
});

describe('decodePublicStats', () => {
  test('charge TIERS — les quatre compteurs intimes valent `null`, jamais `0`', () => {
    const stats = decodePublicStats(WIRE_THIRD_PARTY.stats);
    expect(stats).toEqual({
      languagesUsed: 4,
      memberDays: 512,
      postsCount: 7,
      reelsCount: 2,
      storiesCount: 0,
      totalMessages: null,
      totalConversations: null,
      totalTranslations: null,
      friendRequestsReceived: null,
    });
  });

  test('charge SOI — les quatre intimes portent leur valeur', () => {
    const stats = decodePublicStats({
      ...WIRE_THIRD_PARTY.stats,
      totalMessages: 1204,
      totalConversations: 18,
      totalTranslations: 340,
      friendRequestsReceived: 3,
    });
    expect(stats?.totalMessages).toBe(1204);
    expect(stats?.friendRequestsReceived).toBe(3);
  });

  test('`stats` absent rend `null` — jamais un objet de zéros', () => {
    expect(decodePublicStats(undefined)).toBeNull();
    expect(decodePublicStats(null)).toBeNull();
  });

  test('`0` SERVI et `null` ABSENT sont les deux moitiés du seuil', () => {
    expect(decodePublicStats({ postsCount: 0 })?.postsCount).toBe(0);
    expect(decodePublicStats({ reelsCount: 2 })?.postsCount).toBeNull();
  });
});

describe('decodeServedRelation', () => {
  test('les cinq valeurs de `relationAvec` sont acceptées telles quelles', () => {
    for (const served of ['self', 'friend', 'pending_sent', 'pending_received', 'none'] as const) {
      expect(decodeServedRelation(served)).toBe(served);
    }
  });

  test('un mot inconnu retombe sur `none` — aucun bouton fabriqué sur ce qu’on ne comprend pas', () => {
    expect(decodeServedRelation('bestie')).toBe('none');
    expect(decodeServedRelation(undefined)).toBe('none');
    expect(decodeServedRelation(7)).toBe('none');
  });
});

describe('decodePublicProfileView', () => {
  /**
   * **L'IDENTIFIANT DE LA DEMANDE VOYAGE AVEC LA RELATION** (#7122) — sans lui,
   * « Accepter » / « Refuser » / « Annuler » n'ont rien à envoyer à
   * `PATCH /directory/friend-requests/:id`, et l'écran doit aller chercher la
   * ligne dans un panier. Il est servi à côté de `relation`, jamais dedans :
   * une relation en attente et l'identifiant de SA ligne sont deux questions.
   */
  test('`relationRequestId` est décodé tel quel quand la passerelle le sert', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, relation: 'pending_received', relationRequestId: 'fr-42' });
    expect(view?.relationRequestId).toBe('fr-42');
  });

  test('absent, vide ou d’un autre type, il vaut `null` — aucun identifiant fabriqué', () => {
    // Même idiome qu'`isSelf` et `blockedByViewer` : une passerelle plus
    // ancienne ne fabrique pas un geste qui partirait dans le vide.
    expect(decodePublicProfileView(WIRE_THIRD_PARTY)?.relationRequestId).toBeNull();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, relationRequestId: null })?.relationRequestId).toBeNull();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, relationRequestId: '   ' })?.relationRequestId).toBeNull();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, relationRequestId: 42 })?.relationRequestId).toBeNull();
  });

  test('la vue porte le profil, les statistiques, la relation et `isSelf`', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, relation: 'pending_received', isSelf: false });
    expect(view?.relation).toBe('pending_received');
    expect(view?.isSelf).toBe(false);
    expect(view?.profile.username).toBe('kwame-mensah');
    expect(view?.stats?.memberDays).toBe(512);
  });

  test('un profil illisible rend `null` — la vue entière tombe avec lui', () => {
    expect(decodePublicProfileView({ username: 'sans-id' })).toBeNull();
  });

  /**
   * **`blockedByViewer` VOYAGE À CÔTÉ DE LA RELATION, JAMAIS DEDANS** (#7125) —
   * bloquer quelqu'un n'efface pas la ligne d'amitié, et la passerelle continue
   * de servir `friend` : c'est ce qui permet à « Débloquer » de rendre la
   * relation qu'on avait. Une sixième valeur de `relation` l'aurait écrasée.
   */
  test('« ai-je bloqué cette personne » est un champ à part, et la ligne d’amitié lui SURVIT', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, relation: 'friend', blockedByViewer: true });
    expect(view?.blockedByViewer).toBe(true);
    expect(view?.relation).toBe('friend');
  });

  /* Un champ absent — une passerelle plus ancienne — ou d'un autre type ne
     fabrique pas un blocage : seul un `true` SERVI en est un, exactement comme
     `isSelf` juste à côté. */
  test('rien d’autre qu’un `true` servi ne vaut un blocage', () => {
    expect(decodePublicProfileView(WIRE_THIRD_PARTY)?.blockedByViewer).toBe(false);
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, blockedByViewer: 'oui' })?.blockedByViewer).toBe(false);
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, blockedByViewer: false })?.blockedByViewer).toBe(false);
  });
});

const recordingTransport = (): { readonly transport: HttpTransport; readonly paths: string[] } => {
  const paths: string[] = [];
  const transport = {
    request: async (options: { readonly path: string }) => {
      paths.push(options.path);
      return { ok: true as const, status: 200, data: WIRE_THIRD_PARTY };
    },
  } as unknown as HttpTransport;
  return { transport, paths };
};

describe('decodePublicProfileView — la présence SERVIE (#9063)', () => {
  const view = (wire: Record<string, unknown>) => decodePublicProfileView({ ...WIRE_THIRD_PARTY, ...wire });

  test('un ami : `isOnline` et `lastActiveAt` servis passent tels quels', () => {
    expect(view({ isOnline: true, lastActiveAt: '2026-10-01T10:00:00.000Z' })?.presence).toEqual({
      isOnline: true,
      lastActiveAt: '2026-10-01T10:00:00.000Z',
    });
  });

  test('`showLastSeen` coupé : l’état en ligne passe, la date reste absente', () => {
    expect(view({ isOnline: false, lastActiveAt: null })?.presence).toEqual({ isOnline: false, lastActiveAt: null });
  });

  test('masquée (non-ami, cible qui la cache) : `null`, jamais un « hors ligne » fabriqué', () => {
    expect(view({ isOnline: null, lastActiveAt: null })?.presence).toBeNull();
    expect(view({})?.presence).toBeNull();
  });

  test('une date illisible n’est pas une date', () => {
    expect(view({ isOnline: null, lastActiveAt: 'hier' })?.presence).toBeNull();
    expect(view({ isOnline: true, lastActiveAt: 'hier' })?.presence).toEqual({ isOnline: true, lastActiveAt: null });
  });
});

describe('loadPublicProfile — ce que la requête demande', () => {
  /* L'identité ne demande PLUS `stats` (profil lent dans la coque Android) :
     les compteurs sont le seul calcul coûteux de la route, et la fiche les
     attendait pour se peindre. Ils ont leur propre lecture, ci-dessous. */
  test('l’identité seule : `expand=relation,presence` — sans `stats`, que la fiche n’attend plus', async () => {
    const { transport, paths } = recordingTransport();
    await loadPublicProfile({ source: 'gateway', transport, handle: 'kwame-mensah' });
    expect(paths).toEqual(['/api/v1/directory/people/kwame-mensah?expand=relation%2Cpresence']);
  });

  test('le handle est encodé', async () => {
    const { transport, paths } = recordingTransport();
    await loadPublicProfile({ source: 'gateway', transport, handle: 'a b/c' });
    expect(paths[0]).toBe('/api/v1/directory/people/a%20b%2Fc?expand=relation%2Cpresence');
  });

  test('la charge servie devient une VUE, pas un profil nu — des compteurs servis y entrent encore', async () => {
    const { transport } = recordingTransport();
    const result = await loadPublicProfile({ source: 'gateway', transport, handle: 'kwame-mensah' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.profile.id).toBe('u-rich-kwame');
    expect(result.data.stats?.postsCount).toBe(7);
    expect(result.data.relation).toBe('none');
  });
});

describe('loadPublicProfileStats — les compteurs, à la même adresse', () => {
  test('`expand=stats` sur le PSEUDO — jamais sur un identifiant qu’il faudrait attendre', async () => {
    const { transport, paths } = recordingTransport();
    await loadPublicProfileStats({ source: 'gateway', transport, handle: 'a b/c' });
    expect(paths).toEqual(['/api/v1/directory/people/a%20b%2Fc?expand=stats']);
  });

  test('ne rend que les compteurs, un absent restant `null`', async () => {
    const { transport } = recordingTransport();
    const result = await loadPublicProfileStats({ source: 'gateway', transport, handle: 'kwame-mensah' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data?.postsCount).toBe(7);
    expect(result.data?.totalMessages).toBeNull();
  });

  test('aucun jeu servi : `null`, jamais des zéros', async () => {
    const transport = {
      request: async () => ({ ok: true as const, status: 200, data: { id: 'u1', username: 'x' } }),
    } as unknown as HttpTransport;
    const result = await loadPublicProfileStats({ source: 'gateway', transport, handle: 'x' });
    expect(result.ok && result.data === null).toBe(true);
  });

  test('sa clé vit HORS du préfixe des fiches, que `friend-actions` lit comme des vues', () => {
    const key = publicProfileStatsQueryKey('Kwame-Mensah');
    expect(key).toEqual(publicProfileStatsQueryKey('kwame-mensah'));
    expect(key.slice(0, PUBLIC_PROFILE_QUERY_PREFIX.length)).not.toEqual([...PUBLIC_PROFILE_QUERY_PREFIX]);
  });
});

describe('publicProfileQueryKey', () => {
  test('la clé est INSENSIBLE À LA CASSE, comme la comparaison du serveur', () => {
    expect(publicProfileQueryKey('@Kwame-Mensah'.slice(1))).toEqual(publicProfileQueryKey('kwame-mensah'));
  });
});

describe('PUBLIC_PROFILE_STALE_TIME', () => {
  /* La charge ne porte plus une seule identité : elle porte une RELATION qui
     change au geste d'un tiers et des COMPTEURS. La route déclare elle-même
     `max-age=60` (`routes/directory/person.ts:299-306`) — s'aligner dessus est
     la seule valeur qui ne mente pas. */
  test('SOIXANTE SECONDES — la fenêtre que la route déclare', () => {
    expect(PUBLIC_PROFILE_STALE_TIME).toBe(60_000);
  });
});

/**
 * **LES ADRESSES SERVIES D'UN AUTRE** (#19177, lot #18879) — le serveur sert
 * `addresses` par défaut (`withServedAddresses`) ; le décodeur doit les
 * laisser entrer dans la vue, revalidées, et rien de plus.
 * Champ absent (ancien serveur, rien servi) ⇒ `undefined` : la fiche actuelle.
 */
describe('decodePublicProfileView — les adresses servies (#19177)', () => {
  const WIRE_ADDRESS_TRACKED = {
    id: 'a1',
    title: 'Portfolio',
    url: 'https://leomarchetti.photo',
    glyph: 'site',
    trackedPath: '/l/Ab3xYz',
  } as const;
  const WIRE_ADDRESS_DIRECT = {
    id: 'a2',
    title: 'Musique',
    url: 'https://soundcloud.com/aissa',
    glyph: 'music',
  } as const;

  test('les adresses servies entrent dans l’ordre servi, glyphe et `trackedPath` compris', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: [WIRE_ADDRESS_DIRECT, WIRE_ADDRESS_TRACKED] });
    expect(view?.addresses).toEqual([
      { id: 'a2', title: 'Musique', url: 'https://soundcloud.com/aissa', glyph: 'music' },
      { id: 'a1', title: 'Portfolio', url: 'https://leomarchetti.photo/', glyph: 'site', trackedPath: '/l/Ab3xYz' },
    ]);
    /* Le reste de la vue ne bouge pas : la relation et les compteurs y sont. */
    expect(view?.relation).toBe('none');
    expect(view?.stats?.postsCount).toBe(7);
  });

  test('une URL sans schéma est normalisée en `https`, comme à l’écriture', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: [{ id: 'a3', title: 'Studio', url: 'aissandiaye.studio', glyph: 'site' }] });
    expect(view?.addresses).toEqual([{ id: 'a3', title: 'Studio', url: 'https://aissandiaye.studio/', glyph: 'site' }]);
  });

  test('le cercle, la position, les clics et le masquage ne partent pas dans la vue', () => {
    const view = decodePublicProfileView({
      ...WIRE_THIRD_PARTY,
      addresses: [{ ...WIRE_ADDRESS_TRACKED, circle: 'PUBLIC', position: 0, clicks: 42, isShown: true }],
    });
    expect(view?.addresses).toEqual([
      { id: 'a1', title: 'Portfolio', url: 'https://leomarchetti.photo/', glyph: 'site', trackedPath: '/l/Ab3xYz' },
    ]);
  });

  test('champ absent (ancien serveur, rien servi) ⇒ `undefined`, jamais une liste inventée', () => {
    expect(decodePublicProfileView(WIRE_THIRD_PARTY)?.addresses).toBeUndefined();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: null })?.addresses).toBeUndefined();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: 'https://leomarchetti.photo' })?.addresses).toBeUndefined();
  });

  test('une URL invalide écarte la ligne, les autres passent', () => {
    for (const url of ['javascript:alert(1)', 'https://127.0.0.1/site', 'https://localhost/site', 'https://user:secret@exemple.com/', 'ftp://exemple.com/fichier', 'https://exemple']) {
      const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: [{ id: 'bad', title: 'Piège', url, glyph: 'site' }, WIRE_ADDRESS_DIRECT] });
      expect(view?.addresses).toEqual([{ id: 'a2', title: 'Musique', url: 'https://soundcloud.com/aissa', glyph: 'music' }]);
    }
  });

  test('un glyphe inconnu ou absent retombe sur le défaut partagé : une adresse ne disparaît pas pour une icône plus récente que nous', () => {
    for (const glyph of ['banane', undefined]) {
      const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: [{ id: 'a9', title: 'Studio', url: 'https://exemple.com', glyph }] });
      expect(view?.addresses?.map((address) => address.glyph)).toEqual(['site']);
    }
  });

  test('un titre vide ou un identifiant vide écarte la ligne', () => {
    const view = decodePublicProfileView({
      ...WIRE_THIRD_PARTY,
      addresses: [
        { id: 'bad1', title: '', url: 'https://exemple.com', glyph: 'site' },
        { id: 'bad2', title: '   ', url: 'https://exemple.com', glyph: 'site' },
        { id: '', title: 'Sans identifiant', url: 'https://exemple.com', glyph: 'site' },
        WIRE_ADDRESS_DIRECT,
      ],
    });
    expect(view?.addresses).toEqual([{ id: 'a2', title: 'Musique', url: 'https://soundcloud.com/aissa', glyph: 'music' }]);
  });

  test('un `trackedPath` hors de `/l/<jeton>` est abandonné, l’adresse reste sur son URL', () => {
    for (const trackedPath of ['/l/', '/l/Ab3xYz/extra', '//evil.example/l/Ab3xYz', 'https://meeshy.me/l/Ab3xYz', '/u/kwame-mensah', 'javascript:alert(1)']) {
      const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: [{ ...WIRE_ADDRESS_TRACKED, trackedPath }] });
      expect(view?.addresses).toEqual([{ id: 'a1', title: 'Portfolio', url: 'https://leomarchetti.photo/', glyph: 'site' }]);
    }
  });

  test('le décodage est borné à douze adresses servies, dans l’ordre servi', () => {
    const thirteen = Array.from({ length: 13 }, (_, index) => ({ id: `a${index + 1}`, title: `Adresse ${index + 1}`, url: `https://exemple${index + 1}.com`, glyph: 'site' as const }));
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, addresses: thirteen });
    expect(view?.addresses?.map((address) => address.id)).toEqual(thirteen.slice(0, 12).map((address) => address.id));
  });
});

describe('decodePublicProfileView — ce qui est fermé (#19177, loi 4 #19674)', () => {
  test('les adresses fermées par cercle ne traversent pas : ni compte, ni cercle, ni titre', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, lockedAddresses: [{ circle: 'FRIEND', count: 2, title: 'Cache', url: 'https://cache.example' }] });
    expect(JSON.stringify(view)).not.toContain('lockedAddresses');
    expect(JSON.stringify(view)).not.toContain('Cache');
    expect(view?.addresses).toBeUndefined();
  });
});

describe('decodePublicProfileView — les communautés ouvertes (#19340)', () => {
  const PHOTO = { id: 'c1', identifier: 'mshy_1', name: 'Photographes', avatar: null, memberCount: 42, isMember: true } as const;

  test('elles entrent dans l’ordre servi, effectif et appartenance compris', () => {
    const music = { id: 'c2', identifier: 'mshy_2', name: 'Musiciens', avatar: 'media:avatar', memberCount: 7, isMember: false } as const;
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, openCommunities: [PHOTO, music] })?.openCommunities).toEqual([PHOTO, music]);
  });

  test('une ligne illisible est écartée ; seul un `true` servi vaut membre', () => {
    const view = decodePublicProfileView({ ...WIRE_THIRD_PARTY, openCommunities: [{ ...PHOTO, isMember: 'oui' }, { identifier: 'mshy_2', name: 'Sans id' }, null] });
    expect(view?.openCommunities).toEqual([{ ...PHOTO, isMember: false }]);
  });

  test('champ absent (ancien serveur) ou vide ⇒ `undefined`', () => {
    expect(decodePublicProfileView(WIRE_THIRD_PARTY)?.openCommunities).toBeUndefined();
    expect(decodePublicProfileView({ ...WIRE_THIRD_PARTY, openCommunities: [] })?.openCommunities).toBeUndefined();
  });
});
