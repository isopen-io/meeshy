import Foundation
import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

extension StoryViewModel {
    /// Persists the in-memory composer state to disk and enqueues the
    /// publish into `StoryPublishQueue` so it can be replayed when network
    /// returns or on the next cold start. Called by `publishStoryInBackground`
    /// when `NetworkMonitor.shared.isOffline` is true.
    ///
    /// The slide background images are re-keyed to the
    /// `"slide-bg-{slide.id}"` convention expected by `loadMediaFromReferences`
    /// so the executor (commit d3a57947) reconstructs them correctly on
    /// replay. Foreground media (effect images / videos / audio) keep their
    /// `elementId` as-is.
    ///
    /// `internal` access (not `private`) so unit tests can exercise the
    /// enqueue branch without having to mutate `NetworkMonitor.shared`
    /// (whose `isOffline` setter is `private(set)`).
    func enqueueStoryForOfflinePublish(
        targetType: PostType = .story,
        slides: [StorySlide],
        slideImages: [String: UIImage],
        loadedImages: [String: UIImage],
        loadedVideoURLs: [String: URL],
        loadedAudioURLs: [String: URL] = [:],
        loadedStickerAnimations: [String: Data] = [:],
        /// Republication hors ligne (#8522) : sans lui, le rejeu publiait une
        /// publication orpheline de son original.
        repostOfId: String? = nil,
        originalLanguage: String? = nil,
        visibility: String = StoryVisibilityPreferenceStore.fallback,
        visibilityUserIds: [String] = [],
        draftId: String? = nil,
        declaredMentions: [PostMentionInput] = [],
        /// Les mentions PAR SLIDE (#4068) — vide ⇒ repli sur `declaredMentions`.
        mentionsBySlide: [String: [PostMentionInput]] = [:],
        composerMediaTexts: ComposerMediaTexts = .none,
        allowSoundExtraction: Bool? = nil,
        alsoAsReel: Bool = false, allowKeeping: Bool? = nil
    ) async {
        guard let intent = await persistPublishIntentToQueue(
            targetType: targetType,
            slides: slides,
            slideImages: slideImages,
            loadedImages: loadedImages,
            loadedVideoURLs: loadedVideoURLs,
            loadedAudioURLs: loadedAudioURLs,
            loadedStickerAnimations: loadedStickerAnimations,
            originalLanguage: originalLanguage,
            visibility: visibility,
            visibilityUserIds: visibilityUserIds,
            draftId: draftId,
            repostOfId: repostOfId,
            declaredMentions: declaredMentions,
            mentionsBySlide: mentionsBySlide,
            composerMediaTexts: composerMediaTexts,
            allowSoundExtraction: allowSoundExtraction,
            alsoAsReel: alsoAsReel, allowKeeping: allowKeeping,
            onUnsavedMedia: { [weak self] outcome in
                self?.keepCompositionWithUnsavedMedia(
                    outcome, slides: slides, slideImages: slideImages, loadedImages: loadedImages,
                    loadedVideoURLs: loadedVideoURLs, loadedAudioURLs: loadedAudioURLs,
                    visibility: visibility, visibilityUserIds: visibilityUserIds,
                    originalLanguage: originalLanguage, draftId: draftId)
            }
        ) else { return }

        insertOptimisticOfflineStories(
            slides: slides,
            slideImages: slideImages,
            loadedImages: loadedImages,
            tempStoryId: intent.tempStoryId,
            visibility: visibility
        )
        FeedbackToastManager.shared.showSuccess(StoryPublishCopy.queuedForOffline(targetType))

        // L'enrichissement est TOUJOURS le dernier maillon avant le premier
        // octet réseau, et JAMAIS devant un feedback utilisateur. Sur le chemin
        // en ligne ce feedback est le dismiss (déjà passé) ; ici c'est le
        // triptyque lignes optimistes + haptic + toast. L'intercaler avant
        // laisserait le tray VIDE plusieurs secondes (jusqu'à la borne par
        // vidéo) — exactement le coût que C3 vient d'éliminer ailleurs.
        // Le cover optimiste vient de `renderComposite`, pas du thumbHash :
        // repousser l'enrichissement n'a aucun impact visuel.
        _ = await enrichSlidesWithThumbHashes(
            queueId: intent.queueId,
            slides: slides,
            slideImages: slideImages,
            loadedImages: loadedImages,
            loadedVideoURLs: loadedVideoURLs
        )
    }

    /// E5 — cœur de persistance du publish (write-ahead) partagé par les DEUX
    /// chemins : offline (enqueue + UX optimiste ci-dessus) et online
    /// (`publishStoryInBackground` persiste AVANT de lancer l'upload). Façade de
    /// `StoryPublishIntentWriter.persist`, qui porte le contrat. Retourne les ids de
    /// l'item persisté, `nil` si l'encodage échoue.
    func persistPublishIntentToQueue(
        targetType: PostType = .story,
        slides: [StorySlide],
        slideImages: [String: UIImage],
        loadedImages: [String: UIImage],
        loadedVideoURLs: [String: URL],
        loadedAudioURLs: [String: URL],
        loadedStickerAnimations: [String: Data] = [:],
        originalLanguage: String? = nil,
        visibility: String,
        visibilityUserIds: [String],
        draftId: String? = nil,
        repostOfId: String? = nil,
        declaredMentions: [PostMentionInput] = [],
        mentionsBySlide: [String: [PostMentionInput]] = [:],
        composerMediaTexts: ComposerMediaTexts = .none,
        allowSoundExtraction: Bool? = nil,
        alsoAsReel: Bool = false, allowKeeping: Bool? = nil,
        onUnsavedMedia: ((StoryOfflineMediaWriter.Outcome) -> Void)? = nil
    ) async -> (queueId: String, tempStoryId: String)? {
        await StoryPublishIntentWriter.persist(
            targetType: targetType,
            slides: slides,
            slideImages: slideImages,
            loadedImages: loadedImages,
            loadedVideoURLs: loadedVideoURLs,
            loadedAudioURLs: loadedAudioURLs,
            loadedStickerAnimations: loadedStickerAnimations,
            originalLanguage: originalLanguage,
            visibility: visibility,
            visibilityUserIds: visibilityUserIds,
            draftId: draftId,
            repostOfId: repostOfId,
            declaredMentions: declaredMentions,
            mentionsBySlide: mentionsBySlide,
            composerMediaTexts: composerMediaTexts,
            allowSoundExtraction: allowSoundExtraction,
            alsoAsReel: alsoAsReel, allowKeeping: allowKeeping,
            onUnsavedMedia: onUnsavedMedia
        )
    }

    /// E5 — supprime le dossier médias `meeshy_offline_queue/<tempStoryId>/`
    /// d'un intent retiré de la queue (succès ou annulation du chemin online).
    nonisolated static func removeOfflineQueueMediaDirectory(tempStoryId: String) {
        StoryPublishIntentWriter.removeMediaDirectory(tempStoryId: tempStoryId)
    }

    /// Construit l'id optimiste d'une slide à partir de l'id de queue + index.
    /// Stable et déterministe : la réconciliation retire tout id ayant ce
    /// `tempStoryId` comme préfixe.
    static func optimisticStoryId(tempStoryId: String, slideIndex: Int) -> String {
        "\(tempStoryId)#\(slideIndex)"
    }

    /// Insère les slides en stories optimistes locales sous le groupe de l'auteur
    /// (utilisateur courant), avec un cover composite rendu et caché localement.
    /// Idempotent par id (dédup dans `insertOrAppendStoryItem`).
    func insertOptimisticOfflineStories(
        slides: [StorySlide],
        slideImages: [String: UIImage],
        loadedImages: [String: UIImage],
        tempStoryId: String,
        visibility: String
    ) {
        guard let user = AuthManager.shared.currentUser else { return }
        let authorName = user.displayName ?? user.username

        for (idx, slide) in slides.enumerated() {
            let pendingId = Self.optimisticStoryId(tempStoryId: tempStoryId, slideIndex: idx)

            // Cover composite local (même rendu que le chemin online) → cache
            // thumbnails. Le tray résout ce cover en priorité pour l'auteur.
            if let cover = StoryStaticSnapshot.render(
                slide: slide,
                loadedImages: loadedImages,
                bgImage: slideImages[slide.id],
                size: StoryCoverThumbnail.renderSize
            ), let jpeg = cover.jpegData(compressionQuality: 0.85) {
                Task {
                    await CacheCoordinator.shared.thumbnails.store(
                        jpeg, for: StoryCoverThumbnail.cacheKey(storyId: pendingId)
                    )
                }
            }

            let item = StoryItem(
                id: pendingId,
                content: slide.content,
                media: [],
                storyEffects: slide.effects,
                createdAt: Date(),
                visibility: visibility,
                isViewed: true
            )
            insertOrAppendStoryItem(
                item,
                authorId: user.id,
                authorName: authorName,
                authorAvatar: user.avatar
            )
        }
    }
}
