import { describe, expect, test } from 'bun:test';

import { postMenuEntries } from './publication-menu';

/**
 * LE MENU « ⋯ » D'UNE PUBLICATION (#7533) — l'ORDRE et les CONDITIONS d'iOS
 * (`FeedPostCard+Header.swift:164-241`), et rien qui n'ait de geste (loi 4).
 */
const base = { viewerId: 'u-me', authorId: 'u-other', isDetail: false, hasText: true, canShare: true, canSave: true, viewerReadsViewers: false } as const;

describe('postMenuEntries', () => {
  test('la publication d’un AUTRE : Ouvrir · Copier · Partager · Enregistrer · Signaler', () => {
    expect(postMenuEntries(base)).toEqual(['open', 'copyText', 'share', 'save', 'report']);
  });

  test('MA publication : Épingler, Modifier puis Supprimer — dans l’ordre d’iOS —, jamais Signaler ni « Vues »', () => {
    expect(postMenuEntries({ ...base, authorId: 'u-me' })).toEqual(['open', 'copyText', 'share', 'save', 'pin', 'edit', 'delete']);
  });

  /**
   * « VUES » et « VISIBILITÉ… » (#26973, #26974) — la modération, sur la publication d'un AUTRE, à côté de
   * « Retirer » et « Signaler ». Sur la sienne, l'auteur modérateur ouvre ses vues par la portée de sa carte.
   */
  test('« Vues » et « Visibilité… » rejoignent la section de modération, sur la publication d’un autre seulement', () => {
    const moderator = { ...base, viewerReadsViewers: true, viewerModerates: true, canRestrict: true };
    expect(postMenuEntries(moderator)).toEqual(['open', 'copyText', 'share', 'save', 'views', 'visibility', 'remove', 'report']);
    expect(postMenuEntries({ ...moderator, authorId: 'u-me' })).toEqual(['open', 'copyText', 'share', 'save', 'pin', 'edit', 'delete']);
  });

  test('aucun niveau plus étroit, ou pas le rang : « Visibilité… » n’existe pas', () => {
    expect(postMenuEntries({ ...base, viewerModerates: true, canRestrict: false })).not.toContain('visibility');
    expect(postMenuEntries({ ...base, canRestrict: true })).not.toContain('visibility');
    expect(postMenuEntries({ ...base, viewerId: null, viewerModerates: true, canRestrict: true })).not.toContain('visibility');
  });

  test('un invité n’a jamais « Vues », même si un rôle traînait', () => {
    expect(postMenuEntries({ ...base, viewerId: null, viewerReadsViewers: true })).not.toContain('views');
  });

  test('« Ajouter au Kernel » (#26059) : sous Enregistrer, sur la mienne comme sur celle d’un autre ; jamais pour un invité', () => {
    expect(postMenuEntries({ ...base, canKeep: true })).toEqual(['open', 'copyText', 'share', 'save', 'keep', 'report']);
    expect(postMenuEntries({ ...base, authorId: 'u-me', canKeep: true })).toContain('keep');
    expect(postMenuEntries({ ...base, viewerId: null, canKeep: true })).not.toContain('keep');
  });

  test('sans texte, rien à copier ; sur la fiche, rien à ouvrir', () => {
    expect(postMenuEntries({ ...base, hasText: false, isDetail: true })).toEqual(['share', 'save', 'report']);
  });

  test('sur la fiche, MA publication garde Épingler, Modifier et Supprimer', () => {
    expect(postMenuEntries({ ...base, authorId: 'u-me', isDetail: true })).toEqual(['copyText', 'share', 'save', 'pin', 'edit', 'delete']);
  });

  test('sans hôte de partage ni de signet, ces entrées n’existent pas', () => {
    expect(postMenuEntries({ ...base, canShare: false, canSave: false })).toEqual(['open', 'copyText', 'report']);
  });

  test('un INVITÉ ne signale pas, n’enregistre pas, et rien n’est « à lui » — même sans auteur connu', () => {
    expect(postMenuEntries({ ...base, viewerId: null, authorId: undefined })).toEqual(['open', 'copyText', 'share']);
  });

  test('un auteur INCONNU n’est jamais « moi » — ni Signaler ni Modifier', () => {
    expect(postMenuEntries({ ...base, authorId: undefined })).toContain('report');
    expect(postMenuEntries({ ...base, authorId: undefined })).not.toContain('delete');
    expect(postMenuEntries({ ...base, authorId: undefined })).not.toContain('edit');
  });

  test('la publication d’un AUTRE n’offre jamais Modifier', () => {
    expect(postMenuEntries(base)).not.toContain('edit');
  });
});

describe('« Retirer » une publication d’un autre (#11150)', () => {
  test('la modération de plateforme la voit sur la publication d’un autre, avant « Signaler »', () => {
    expect(postMenuEntries({ ...base, viewerModerates: true })).toEqual(['open', 'copyText', 'share', 'save', 'remove', 'report']);
  });

  test('jamais sur la sienne, jamais sans session, jamais sans le rôle', () => {
    expect(postMenuEntries({ ...base, authorId: 'u-me', viewerModerates: true })).not.toContain('remove');
    expect(postMenuEntries({ ...base, viewerId: null, viewerModerates: true })).not.toContain('remove');
    expect(postMenuEntries(base)).not.toContain('remove');
  });
});

describe('une publication à SCÈNE s’exporte (#13873)', () => {
  test('« Imager » puis « Sauvegarder » suivent « Envoyer », l’ordre commun à toute surface (#25205), pour tout lecteur', () => {
    expect(postMenuEntries({ ...base, canSaveScene: true, canImage: true })).toEqual(['open', 'copyText', 'share', 'imager', 'saveMedia', 'report']);
    expect(postMenuEntries({ ...base, viewerId: null, canSaveScene: true })).toContain('saveMedia');
  });

  test('sans scène, rien à sauvegarder ni à imager', () => {
    expect(postMenuEntries(base)).not.toContain('saveMedia');
    expect(postMenuEntries(base)).not.toContain('imager');
  });
});

describe('UNE seule entrée de garde, comme iOS (FeedPostCard+Header.swift)', () => {
  test('une scène offre « Sauvegarder » et jamais « Enregistrer » à côté', () => {
    const entries = postMenuEntries({ ...base, canSaveScene: true });
    expect(entries).toContain('saveMedia');
    expect(entries).not.toContain('save');
  });

  test('un réel dont le rail porte le signet n’offre pas « Enregistrer » dans son ⋯', () => {
    expect(postMenuEntries({ ...base, bookmarkInRail: true })).not.toContain('save');
    expect(postMenuEntries({ ...base, bookmarkInRail: true })).toContain('share');
  });
});

describe('« Imager » ne dépend plus d’une scène (#16166)', () => {
  test('un post simple qui s’image offre « Imager » sans « Sauvegarder »', () => {
    expect(postMenuEntries({ ...base, canImage: true })).toEqual(['open', 'copyText', 'share', 'imager', 'save', 'report']);
  });

  test('une carte dont la rangée porte la baguette n’offre pas « Imager » dans son ⋯ (#21864)', () => {
    expect(postMenuEntries({ ...base, canImage: true, imagerInRail: true })).toEqual(['open', 'copyText', 'share', 'save', 'report']);
  });
});

describe('« Partager » n’est offert qu’une fois (#25982)', () => {
  test('une carte dont la rangée porte « Partager » ne le redit pas dans son ⋯', () => {
    expect(postMenuEntries({ ...base, shareInRail: true })).toEqual(['open', 'copyText', 'save', 'report']);
  });

  test('la rangée qui porte « Partager », le signet et la baguette laisse au ⋯ ce qu’elle ne porte pas', () => {
    expect(postMenuEntries({ ...base, canImage: true, shareInRail: true, bookmarkInRail: true, imagerInRail: true })).toEqual(['open', 'copyText', 'report']);
  });
});

/**
 * « DÉSACTIVER / RÉACTIVER LES COMMENTAIRES » (#16541) — à l'AUTEUR, et à la
 * modération de plateforme (MODERATOR/ADMIN/BIGBOSS) sur la publication d'un
 * autre ; jamais à un lecteur ordinaire ni à un invité. L'hôte doit savoir le
 * FAIRE (`canToggleComments`), sinon l'entrée n'existe pas (loi 4).
 */
describe('postMenuEntries — les commentaires', () => {
  test('l’auteur l’a, après « Modifier » et avant « Supprimer »', () => {
    expect(postMenuEntries({ ...base, authorId: 'u-me', canToggleComments: true })).toEqual([
      'open', 'copyText', 'share', 'save', 'pin', 'edit', 'comments', 'delete',
    ]);
  });

  test('la modération l’a sur la publication d’un autre, avant « Retirer »', () => {
    expect(postMenuEntries({ ...base, canToggleComments: true, viewerModerates: true })).toEqual([
      'open', 'copyText', 'share', 'save', 'comments', 'remove', 'report',
    ]);
  });

  test('un lecteur ordinaire, un invité, ou un hôte qui ne sait pas le faire : rien', () => {
    expect(postMenuEntries({ ...base, canToggleComments: true })).not.toContain('comments');
    expect(postMenuEntries({ ...base, viewerId: null, canToggleComments: true, viewerModerates: true })).not.toContain('comments');
    expect(postMenuEntries({ ...base, authorId: 'u-me' })).not.toContain('comments');
  });
});
