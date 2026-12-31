import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../utils/logger-enhanced';
import { getSharedNotificationService } from './notifications/notification-service-registry';
import type { RetractedNotificationAnnouncer } from './notifications/retractedNotifications';
import { deactivatePostTrackingLinks } from './posts/deactivatePostTrackingLinks';
import { purgePostPoints } from './engagement/PostPointsRecorder';
import { detachReposts } from './posts/detachReposts';
import { buildSweepableFilter, EPHEMERAL_AUTHOR_ARCHIVE_MS, SWEPT_POST_TYPES } from './posts/ephemeralPosts';
import { POST_MEDIA_FILE_COLUMNS, reclaimMediaRowBytes } from './posts/reclaimPostMediaBytes';
import { retractPostNotifications } from './posts/retractPostNotifications';
import { SoundCaptureService } from './posts/SoundCaptureService';
import { NOT_DELETED } from './posts/softDelete';
import { evictReadersOfExpiredPosts, rejudgePostRoomsInProcess } from '../socketio/postRoomAccess';
import { MediaService } from './MediaService';
import type { MediaStorage } from './storage/MediaStorage';
import { guardedInterval } from '../utils/guarded-timer';

const log = enhancedLogger.child({ module: 'ExpiredStoriesCleanupService' });

/**
 * Permanently removes SWEPT ephemeral Posts whose `expiresAt` has lapsed —
 * `SWEPT_POST_TYPES` faisant foi, soit les STATUS uniquement depuis
 * 2026-08-12. Les STORIES ne sont PLUS JAMAIS détruites : l'échéance ne fait
 * que les masquer du public (filtres `expiresAt > now` des lectures),
 * l'auteur garde son archive pour toujours (« Mes stories », republication à
 * date fraîche via `POST /posts/:id/republish`, rechargement dans le
 * composer).
 *
 * Le nom de la classe ne dit que « Stories » et reste inchangé volontairement :
 * il est cité par des plans et des analyses archivés que réécrire fausserait.
 * La liste des types balayés est celle de `posts/ephemeralPosts.ts`, pas celle
 * du nom.
 *
 * Without this, the read path filters expired stories at query time but the
 * docs accumulate forever in MongoDB — embedded `storyViews` and `reactions`
 * arrays keep growing on viral stories long after the story itself is hidden,
 * eating disk + complicating analytics. Plus expired stories surfaced through
 * back-paths that didn't include the `expiresAt > now` filter (e.g. bookmarks
 * for an expired story still resolved to its content).
 *
 * Soft-delete (set `deletedAt`) is used so any in-flight references
 * (cached `StoryItem` on a viewer's device, prefetched media URLs) keep working
 * for their TTL window. Hard-delete happens in a separate sweep below for
 * stories that have been soft-deleted past the retention window.
 *
 * La grâce N'EST PLUS entre le masquage et la destruction : elle est AVANT le
 * masquage. Le soft-delete attend la fin de la fenêtre d'archive auteur
 * (`EPHEMERAL_AUTHOR_ARCHIVE_MS`, 7 j), pendant laquelle « Mes stories » lit
 * encore le post — sa requête étant gardée par `deletedAt: NOT_DELETED`,
 * masquer plus tôt la viderait. Les deux bornes valant sept jours, un post
 * devient éligible au hard-delete dès la passe qui suit son masquage : le
 * `softDeleteRetentionMs` de 6 h déclaré ci-dessous n'est lu par personne et
 * ne décrit donc plus le comportement (cf. `tasks/todo.md`, cycle 54).
 */
export class ExpiredStoriesCleanupService {
  private interval: ReturnType<typeof setInterval> | null = null;
  private softDeleteRetentionMs: number;
  private hardDeleteAgeMs: number;
  private hardDeleteBatchSize: number;
  private softDeleteAfterExpiryMs: number;
  /** Seul propriétaire de la logique d'usages : la purge ne la réimplémente pas. */
  private soundCaptureService: SoundCaptureService;
  /** Qui efface les octets. Même défaut que `PostService` — le volume local. */
  private mediaStorage: MediaStorage;

  constructor(
    private prisma: PrismaClient,
    options: {
      softDeleteRetentionMs?: number;
      hardDeleteAgeMs?: number;
      hardDeleteBatchSize?: number;
      softDeleteAfterExpiryMs?: number;
      mediaStorage?: MediaStorage;
    } = {},
  ) {
    this.soundCaptureService = new SoundCaptureService(prisma);
    this.mediaStorage = options.mediaStorage ?? new MediaService();
    // 6h soft-delete window: clients holding stale `StoryItem` refs from cache
    // can still resolve them while their own TTL is valid; new fetchers will
    // see the post as deleted.
    this.softDeleteRetentionMs = options.softDeleteRetentionMs ?? 6 * 60 * 60 * 1000;
    // 7d hard-delete grace: well past any reasonable client cache TTL.
    this.hardDeleteAgeMs = options.hardDeleteAgeMs ?? 7 * 24 * 60 * 60 * 1000;
    // Posts par passe. Exprimé en POSTS, alors que ce qu'il protège se compte
    // en NOTIFICATIONS : le retrait rejette au-delà de 40 000 lignes
    // (200 lots × 200), et il faut donc que la fournée reste sous ce plafond
    // même pour un contenu très commenté. 500 posts × 40 notifications = 20 000,
    // soit la moitié du plafond — et 12 000 posts drainés par jour, ce qui
    // rattrape un passif ordinaire en quelques jours sans jamais faire échouer
    // une passe. Réglable pour un rattrapage exceptionnel.
    this.hardDeleteBatchSize = options.hardDeleteBatchSize ?? 500;
    // Délai entre l'échéance et le masquage. Par défaut la fenêtre d'archive
    // auteur elle-même : le balayage ne masque qu'une fois le dernier lecteur
    // légitime parti.
    this.softDeleteAfterExpiryMs = options.softDeleteAfterExpiryMs ?? EPHEMERAL_AUTHOR_ARCHIVE_MS;
  }

  start(intervalMs: number = 60 * 60 * 1000): void {
    // Run once immediately on boot to clear any backlog accumulated while the
    // service was offline, then on the regular interval.
    this.cleanup().catch((err) => log.warn('initial cleanup failed', { err }));
    this.interval = guardedInterval({ name: 'expired-stories-cleanup', everyMs: intervalMs, logger: log, run: () => {
      this.cleanup().catch((err) => log.warn('scheduled cleanup failed', { err }));
    } });
    this.interval.unref?.();
    log.info('expired-stories cleanup started', {
      intervalHours: intervalMs / (60 * 60 * 1000),
      softDeleteRetentionHours: this.softDeleteRetentionMs / (60 * 60 * 1000),
      hardDeleteAgeDays: this.hardDeleteAgeMs / (24 * 60 * 60 * 1000),
    });
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  /// Two-stage cleanup:
  /// 1. Soft-delete `STORY` posts where `expiresAt < now()` and not already deleted.
  /// 2. Hard-delete soft-deleted stories whose `expiresAt` is older than
  ///    `hardDeleteAgeMs` (well past any client cache TTL).
  ///
  /// `announcer` — même résolution que `applyPostRemovalEffects` et
  /// `applyMessageRemovalEffects` : défaut de paramètre sur le service partagé
  /// du processus, le seul câblé avec `io`. Évalué à CHAQUE appel, ce qui est
  /// ici nécessaire et pas seulement commode — ce service est construit au
  /// démarrage, avant l'enregistrement du service partagé, donc une injection
  /// par constructeur capturerait `undefined` pour toujours.
  async cleanup(
    announcer: RetractedNotificationAnnouncer | undefined = getSharedNotificationService(),
  ): Promise<{ softDeleted: number; hardDeleted: number }> {
    const now = new Date();
    const hardDeleteCutoff = new Date(now.getTime() - this.hardDeleteAgeMs);
    // Le balayage est le lecteur SUIVANT de l'archive auteur, pas son
    // concurrent : masquer à l'échéance viderait « Mes stories » en une heure,
    // sa requête étant gardée par `deletedAt: NOT_DELETED`.
    const softDeleteCutoff = new Date(now.getTime() - this.softDeleteAfterExpiryMs);

    // #20576 — les salles des publications expirées, avant tout retrait de ligne.
    rejudgePostRoomsInProcess((access) => evictReadersOfExpiredPosts(access, now));

    let softDeleted = 0;
    let hardDeleted = 0;

    try {
      const softResult = await this.prisma.post.updateMany({
        where: {
          // SWEPT_POST_TYPES, pas EPHEMERAL_POST_TYPES : les stories ne sont
          // plus JAMAIS détruites (archive auteur illimitée, 2026-08-12) —
          // seule leur échéance les masque du public. Le balayage ne porte
          // plus que sur les STATUS.
          type: { in: [...SWEPT_POST_TYPES] },
          // Le prédicat d'échéance seul détruirait un statut RÉFÉRENCÉ avant
          // que la personne nommée ait pu l'ouvrir — `buildSweepableFilter`
          // épargne tant qu'un droit de référence vit encore, plafonné à
          // `REFERENCE_SWEEP_GRACE_MS` (7 j) pour qu'un droit jamais exercé ne
          // garde pas le statut en vie pour toujours.
          ...buildSweepableFilter(now, softDeleteCutoff),
          // `NOT_DELETED` (`isSet: false`) et JAMAIS `deletedAt: null` : sur le
          // connecteur MongoDB de Prisma, le filtre nul ne matche que les
          // documents présent-et-null, et `post.create` n'écrit jamais cette
          // colonne — un post vivant l'a ABSENTE. Cette passe portait le
          // dernier `deletedAt: null` du modèle Post, et n'appariait donc
          // AUCUN post depuis son écriture : `softDeleted` valait 0 à chaque
          // heure, et le hard-delete qui exige `deletedAt` non nul ne voyait
          // par conséquent que les stories supprimées À LA MAIN. Même piège que
          // l'incident qui avait vidé le feed en production, du côté écriture
          // cette fois — cf. le commentaire de `posts/softDelete.ts`.
          deletedAt: NOT_DELETED,
        },
        data: {
          deletedAt: now,
        },
      });
      softDeleted = softResult.count;
    } catch (err) {
      log.warn('soft-delete pass failed', { err });
    }

    try {
      // Find IDs of expired ephemeral posts eligible for hard-delete.
      //
      // `deletedAt: { not: null }` est correct ICI et ne doit pas devenir un
      // `isSet` : la passe ci-dessus vient d'écrire une VRAIE date, et ce qu'on
      // cherche est exactement l'état présent-et-non-null. C'est le filtre
      // POSITIF qui était faux, pas celui-ci.
      //
      // BORNÉE. La fournée était illimitée tant que la passe précédente
      // n'appariait rien : elle ne voyait que les stories supprimées à la main.
      // Corrigée, la première passe affronte tout l'historique — chaque story
      // périmée depuis la mise en service, chaque statut jamais balayé. Or le
      // retrait des notifications REJETTE à son plafond de drainage et
      // s'exécute AVANT toute destruction : sans borne, il renoncerait, rien ne
      // serait détruit, et la passe suivante retrouverait le même ensemble.
      // Non pas lente — bloquée. La borne fait converger le rattrapage en
      // fournées horaires au lieu de le faire échouer d'un bloc.
      const toDelete = await this.prisma.post.findMany({
        where: {
          // SWEPT_POST_TYPES, pas EPHEMERAL_POST_TYPES : les stories ne sont
          // plus JAMAIS détruites (archive auteur illimitée, 2026-08-12) —
          // seule leur échéance les masque du public. Le balayage ne porte
          // plus que sur les STATUS.
          type: { in: [...SWEPT_POST_TYPES] },
          deletedAt: { not: null },
          // Même garde que la passe de soft-delete ci-dessus, sur le cutoff du
          // hard-delete : un post qui n'a pu franchir la première passe qu'en
          // perdant son droit de référence ne doit pas le retrouver ici.
          ...buildSweepableFilter(now, hardDeleteCutoff),
        },
        select: { id: true },
        // Les plus anciennes d'abord : le rattrapage draine le passif dans
        // l'ordre où il s'est constitué, et une fournée ne peut pas être
        // reprise indéfiniment au détriment de la suivante.
        orderBy: { expiresAt: 'asc' },
        take: this.hardDeleteBatchSize,
      });

      if (toDelete.length > 0) {
        const ids = toDelete.map((p) => p.id);

        // Fournée pleine = il reste du passif. Le cycle précédent notait qu'une
        // passe pouvait renoncer sans que rien ne le mesure ; ceci est le
        // signal manquant, du côté de la saturation plutôt que de l'échec —
        // il distingue « rien à faire » de « on rattrape encore ».
        if (toDelete.length === this.hardDeleteBatchSize) {
          log.info('hard-delete batch saturated, backlog remains for the next pass', {
            batchSize: this.hardDeleteBatchSize,
          });
        }

        // Les reposts ÉPHÉMÈRES de ces posts sont emportés avec eux — leur
        // propre échéance est périmée depuis aussi longtemps que celle de leur
        // source, et ils n'ont aucune surface d'archive. Leurs commentaires
        // partagent le même piège de self-relation, donc ils sont nettoyés dans
        // la même passe.
        //
        // Le filtre de type est le correctif du cycle 97, et l'absence de
        // filtre était une perte de données. Le commentaire d'origine
        // justifiait la cascade par « a repost of a story dead for 7+ days has
        // no value (stories are ephemeral) » — vrai quand un repost ne faisait
        // que RÉFÉRENCER sa source. L'instantané l'a invalidé :
        // `PostService.repostPost` DUPLIQUE le contenu de toute source
        // éphémère dans le repost (médias en fichiers neufs, audio,
        // storyEffects, texte), « so a repost that merely referenced it via
        // repostOfId would render EMPTY once the source is gone ». Et l'API
        // expose `targetType`, donc « reposter un STATUS en POST PERMANENT » —
        // le chemin `status→post` que le commentaire de l'instantané nomme
        // lui-même — est le geste « je garde ça sur mon fil ». La cascade
        // détruisait ce post permanent quatorze jours plus tard, avec ses
        // octets depuis le cycle 96. Il SURVIT désormais, détaché juste en
        // dessous.
        const repostRows = await this.prisma.post.findMany({
          where: { repostOfId: { in: ids }, type: { in: [...SWEPT_POST_TYPES] } },
          select: { id: true },
        });
        const repostIds = repostRows.map((p) => p.id);
        const allPostIds = [...ids, ...repostIds];

        // Les notifications que ces posts ont produites. Ancrées sur la
        // DESTRUCTION, pas sur l'expiration : tant que la story n'est que
        // périmée, sa notification reste une trace légitime — les deux clients
        // l'affichent marquée « expirée » depuis `context.postExpiresAt`, et
        // `getPostById` ne filtre pas l'expiration, donc la cible répond
        // encore. Ici les deux appuis tombent ensemble : la ligne garde une
        // copie dénormalisée d'un contenu qui n'existe plus, son `view_post`
        // n'ouvre qu'un 404, et son badge non lu ne peut plus être décrémenté.
        //
        // Placé AVANT toute suppression, et il REJETTE volontairement — même
        // raison que `releasePosts` juste en dessous : `context.postId` n'a ni
        // relation ni cascade, donc détruire les posts après un retrait en
        // échec laisserait des lignes que plus aucun chemin n'atteindrait, la
        // passe suivante ne voyant plus les posts. Le `catch` de cette passe
        // rattrape, la passe horaire suivante rejoue tout.
        await retractPostNotifications(this.prisma, allPostIds, announcer);

        // Les `/l/<token>` qui visaient ces posts. Même famille que le retrait
        // ci-dessus — une ligne dénormalisée qui survit à son référent — et
        // même correctif que le retrait interactif, dont c'est le troisième
        // effet depuis trois cycles : `TrackingLink.targetId` n'a ni relation
        // ni cascade vers `Post`, donc rien ne coupait ces liens quand la
        // ligne `Post` disparaissait. Le lien restait `isActive: true` POUR
        // TOUJOURS, comptait son clic et redirigeait vers une page morte, là
        // où le même contenu retiré à la main répond 410 `LINK_INACTIVE`.
        //
        // Ancré sur la DESTRUCTION et non sur l'expiration, pour la raison que
        // le bloc ci-dessus vient d'écrire : une story seulement périmée
        // répond encore par `getPostById`, et son lien mène donc quelque part.
        //
        // `allPostIds` et jamais `ids` : un repost est détruit par la cascade
        // de son original sans avoir jamais été soft-deleté pour son propre
        // compte (son `expiresAt` est postérieur de plusieurs heures), et c'est
        // justement le repost qu'on partage.
        //
        // Placé AVANT toute suppression, et il REJETTE volontairement — même
        // raison que ses deux voisins : sans relation ni cascade, détruire les
        // posts après une désactivation en échec laisserait des liens que plus
        // aucun chemin n'atteindrait, la passe suivante ne voyant plus les
        // posts. Le `catch` de cette passe rattrape, la passe horaire suivante
        // rejoue tout.
        await deactivatePostTrackingLinks(this.prisma, allPostIds);

        // Ce que ces posts ont rapporté à chacun de leurs lecteurs (#9569).
        // Même famille que les deux retraits ci-dessus — une ligne sans
        // relation ni cascade vers `Post`, qui survivrait à son référent — et
        // même régime : avant toute suppression, et il REJETTE, pour que la
        // passe suivante rejoue tant que les posts existent encore.
        await purgePostPoints(this.prisma, allPostIds);

        // G7 — collect comment ids BEFORE deleting them: their media rows
        // (PostMedia.commentId, `onDelete: SetNull`) must be purged too.
        const commentRows = await this.prisma.postComment.findMany({
          where: { postId: { in: allPostIds } },
          select: { id: true },
        });
        const commentIds = commentRows.map((c) => c.id);

        // Les lignes média sont IDENTIFIÉES ici, avant la suppression des
        // commentaires — et pas plus tard, au moment de les détruire. Le
        // `onDelete: SetNull` que le bloc ci-dessus invoque joue AUSSI contre
        // celui qui interroge trop tard : sitôt les commentaires supprimés,
        // `PostMedia.commentId` vaut `null`, et un `where` sur `commentId` ne
        // trouve plus rien. Identifier d'abord fige la liste ; c'est aussi ce
        // qui donne aux octets un chemin, puisque après la purge plus aucune
        // ligne ne dit où ils sont.
        const doomedMedia = await this.prisma.postMedia.findMany({
          where: {
            OR: [
              { postId: { in: allPostIds } },
              { commentId: { in: commentIds } },
            ],
          },
          select: { id: true, ...POST_MEDIA_FILE_COLUMNS },
        });

        // Clear PostComments BEFORE deleting the posts. The cascade from
        // Post→PostComment would otherwise hit the `CommentReplies`
        // self-relation (onDelete: NoAction): Prisma's MongoDB referential
        // emulation refuses to delete a parent comment still referenced by a
        // reply (P2014). Nulling parentId first breaks the relation at any
        // depth, then deleteMany is unconstrained.
        await this.prisma.postComment.updateMany({
          where: { postId: { in: allPostIds }, parentId: { not: null } },
          data: { parentId: null },
        });
        await this.prisma.postComment.deleteMany({
          where: { postId: { in: allPostIds } },
        });

        // Les usages meurent avec le post ; le Sound, lui, SURVIT.
        // `allPostIds` = stories expirées + leurs reposts. Ne PAS utiliser `ids`
        // (stories seules), qui laisserait les usages des reposts orphelins.
        // Délégué : `releasePosts` RECOMPTE `usageCount` depuis `SoundUsage` au
        // lieu de décrémenter à l'aveugle.
        //
        // Placé AVANT les suppressions de posts, et il REJETTE volontairement :
        // `SoundUsage.postId` n'a ni relation ni cascade, donc supprimer les
        // posts après un échec de libération laisserait des usages que plus
        // aucun chemin n'atteindrait. Le `catch` de cette passe rattrape, la
        // passe horaire suivante rejoue tout.
        await this.soundCaptureService.releasePosts(allPostIds);

        // Les pointeurs de repost qui visent la fournée, coupés AVANT qu'elle
        // ne disparaisse — le remède déjà écrit pour la self-relation des
        // commentaires, appliqué à son jumeau `Post.repostOf` (même
        // `onDelete: NoAction`). Il ferme trois choses d'un geste : le post
        // permanent qui survit désormais ne garde aucun pointeur vers une ligne
        // détruite ; le routage des réactions (`originalRepostOfId ??
        // repostOfId`) cesse de viser un id disparu ; et la passe devient
        // insensible à la PROFONDEUR des chaînes de reposts, que sa cascade
        // d'un seul niveau ignorait — un repost de repost référençait un repost
        // détruit, exactement le P2014 corrigé plus haut pour les réponses.
        //
        // Sur `allPostIds` et pas `ids` : les reposts éphémères détruits sont
        // eux-mêmes des cibles de pointeurs.
        //
        // REJETTE volontairement, comme ses voisins de bloc : sans relation ni
        // cascade, détruire après une coupure en échec laisserait des pointeurs
        // que plus aucun chemin n'atteindrait.
        const detached = await detachReposts(this.prisma, allPostIds);
        if (detached.direct > 0 || detached.roots > 0) {
          log.info('detached reposts from the posts about to be destroyed', detached);
        }

        // Les OCTETS avant les LIGNES, et l'ordre porte tout : la ligne est le
        // seul chemin qui relie un post à ses fichiers. Détruite en premier,
        // elle laisserait des fichiers qu'aucun balayage ne sait plus nommer —
        // et servis par une route sans authentification, donc téléchargeables
        // pour toujours. C'est le suivi que le commentaire ci-dessous annonçait
        // (« Disk-file reclamation is a separate follow-up ») ; il est fait.
        //
        // REJETTE volontairement, comme ses deux voisins juste au-dessus : une
        // requête en échec doit renoncer à la destruction, pas la précéder.
        // Détail des deux régimes d'échec dans `reclaimPostMediaBytes`.
        const reclaimedBytes = await reclaimMediaRowBytes(this.prisma, this.mediaStorage, doomedMedia);
        if (reclaimedBytes > 0) {
          log.info('reclaimed media files of hard-deleted posts', { count: reclaimedBytes });
        }

        // G7 — PostMedia.post/.comment are `onDelete: SetNull`: without this
        // explicit purge every hard-deleted story left its media rows
        // orphaned (postId = null) FOREVER — stories are the most
        // media-heavy content and all of them expire. This closes the
        // unbounded DB-row leak; the disk files are reclaimed just above.
        //
        // Par ID, et non plus par un `where` rejouant `postId`/`commentId` :
        // celui des deux qui portait `commentId` n'appariait plus rien, la
        // suppression des commentaires l'ayant mis à `null` quelques lignes
        // plus haut. Le média d'un commentaire de story détruite restait donc
        // orphelin — exactement la fuite que ce bloc a été écrit pour fermer.
        const mediaResult = await this.prisma.postMedia.deleteMany({
          where: { id: { in: doomedMedia.map((media) => media.id) } },
        });
        if (mediaResult.count > 0) {
          log.info('purged media rows of hard-deleted stories', { count: mediaResult.count });
        }

        if (repostIds.length > 0) {
          const repostResult = await this.prisma.post.deleteMany({
            where: { id: { in: repostIds } },
          });
          if (repostResult.count > 0) {
            log.info('cascade-deleted reposts of expired stories', { count: repostResult.count });
          }
        }

        // Now safe to delete the parent stories.
        const hardResult = await this.prisma.post.deleteMany({
          where: { id: { in: ids } },
        });
        hardDeleted = hardResult.count;
      }
    } catch (err) {
      log.warn('hard-delete pass failed', { err });
    }

    if (softDeleted > 0 || hardDeleted > 0) {
      log.info('cleanup pass complete', { softDeleted, hardDeleted });
    }

    return { softDeleted, hardDeleted };
  }
}
