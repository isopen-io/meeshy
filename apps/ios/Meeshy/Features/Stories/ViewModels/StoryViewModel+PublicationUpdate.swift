/// Mise à jour d'une story déjà publiée (`updateStoryInBackground` →
/// `runStoryUpdate`), extraite de `StoryViewModel+PublicationUpload.swift`
/// (#21412) : l'édition réutilise les uploads partagés du pipeline de publication.

import Foundation
import SwiftUI
import os
import MeeshySDK
import MeeshyUI

// MARK: - Background Update (édition d'une story publiée)

extension StoryViewModel {
    /// Contexte d'édition capturé depuis `StoryComposerViewModel` au moment du
    /// publish — valeurs COPIÉES, le VM du composer n'est jamais retenu.
    struct StoryEditContext {
        let postId: String
        let originalMediaIds: [String]
        let originalBackgroundMediaId: String?
        let hydratedBackgroundImage: UIImage?
    }

    /// Route le publish d'un composer en mode édition vers `PUT /posts/:id`.
    /// Le serveur remet vues/réactions à zéro (contenu édité) et conserve la
    /// date de publication ; `story:updated` + le delta-sync propagent le
    /// « redevenu non-vu » aux autres clients.
    ///
    /// V1 en ligne uniquement : contrairement au publish, l'édition ne passe
    /// pas par la file offline — retourne `false` (composer laissé ouvert)
    /// quand le réseau manque, pour ne rien perdre.
    @discardableResult
    func updateStoryInBackground(
        edit: StoryEditContext,
        slides: [StorySlide],
        slideImages: [String: UIImage],
        loadedImages: [String: UIImage],
        loadedVideoURLs: [String: URL],
        loadedAudioURLs: [String: URL] = [:],
        /// Les octets animés des stickers collés (#3956) — sans eux, éditer une
        /// story remplacerait un GIF déjà publié par sa première image.
        loadedStickerAnimations: [String: Data] = [:],
        originalLanguage: String? = nil,
        visibility: String = StoryVisibilityPreferenceStore.fallback,
        visibilityUserIds: [String] = [],
        draftId: String? = nil,
        /// Les personnes que l'auteur a nommées SANS les écrire, telles que le
        /// composer les porte à cet instant.
        references: [ComposerReference] = [],
        /// Le composer a-t-il pu HYDRATER l'ensemble déclaré de la story ?
        ///
        /// `false` = il n'en sait rien, et sa liste (vide) ne peut donc rien
        /// prouver : l'édition n'en parle pas, le serveur préserve. Envoyer
        /// `[]` depuis un ignorant révoquerait des références que l'auteur n'a
        /// jamais vues — et leur retirerait l'accès au contenu.
        declaredReferencesAreKnown: Bool = false,
        /// Même contrat qu'à la création : keyé par id d'élément du composer,
        /// traduit en ids serveur juste avant le PUT. Le gateway ne l'applique
        /// qu'aux médias ATTACHÉS par cette édition (`mediaIdsToAttach`), donc
        /// un texte saisi sur un média déjà en ligne n'a pas d'effet ici.
        composerMediaTexts: ComposerMediaTexts = .none,
        allowSoundExtraction: Bool? = nil
    ) -> Bool {
        guard let slide = slides.first else { return false }
        if NetworkMonitor.shared.isOffline {
            FeedbackToastManager.shared.showError(String(
                localized: "story.edit.offline",
                defaultValue: "Connexion requise pour modifier la story"))
            return false
        }
        Task { [weak self] in
            await self?.runStoryUpdate(
                edit: edit, slide: slide, slideImages: slideImages,
                loadedImages: loadedImages, loadedVideoURLs: loadedVideoURLs,
                loadedAudioURLs: loadedAudioURLs,
                loadedStickerAnimations: loadedStickerAnimations,
                originalLanguage: originalLanguage,
                visibility: visibility, visibilityUserIds: visibilityUserIds,
                draftId: draftId,
                references: references,
                declaredReferencesAreKnown: declaredReferencesAreKnown,
                composerMediaTexts: composerMediaTexts,
                allowSoundExtraction: allowSoundExtraction
            )
        }
        return true
    }

    /// Pipeline d'update : n'uploade QUE les assets nouveaux (`postMediaId`
    /// vide — même règle que `runStoryUpload`), garde les médias serveur
    /// encore référencés, retire les orphelins via `removeMediaIds`, puis
    /// `PUT /posts/:id` avec le blob d'effects complet.
    private func runStoryUpdate(
        edit: StoryEditContext,
        slide: StorySlide,
        slideImages: [String: UIImage],
        loadedImages: [String: UIImage],
        loadedVideoURLs: [String: URL],
        loadedAudioURLs: [String: URL],
        loadedStickerAnimations: [String: Data] = [:],
        originalLanguage: String?,
        visibility: String,
        visibilityUserIds: [String],
        draftId: String? = nil,
        references: [ComposerReference] = [],
        declaredReferencesAreKnown: Bool = false,
        composerMediaTexts: ComposerMediaTexts = .none,
        allowSoundExtraction: Bool? = nil
    ) async {
        do {
            let serverOrigin = MeeshyConfig.shared.serverOrigin
            guard let baseURL = URL(string: serverOrigin), let token = api.authToken else {
                throw URLError(.userAuthenticationRequired)
            }
            let uploader = TusUploadManager(baseURL: baseURL)
            var updatedEffects = slide.effects
            var newMediaIds: [String] = []
            var keptOriginalIds = Set<String>()

            // 1. Fond de slide. Identité d'instance : le MÊME UIImage que
            // celui posé par l'hydratation = fond inchangé → l'original reste
            // attaché, aucun ré-upload. Une autre instance = fond remplacé.
            if let fondBrut = slideImages[slide.id] {
                let fondRegle = slide.effects.resolvedBackgroundMedia.map(StoryPublicationLookBake.paints) ?? false
                if let hydrated = edit.hydratedBackgroundImage, hydrated === fondBrut, !fondRegle,
                   let originalBg = edit.originalBackgroundMediaId {
                    keptOriginalIds.insert(originalBg)
                } else {
                    let bgImage = await StoryPublicationLookBake.publishedBackground(fondBrut, effects: slide.effects)
                    let result = try await StoryPublicationLookBake.uploadStoryImage(
                        bgImage, file: nil, uploader: uploader, token: token)
                    newMediaIds.append(result.id)
                }
            } else if slide.mediaURL != nil, let originalBg = edit.originalBackgroundMediaId {
                // Fond distant sans bitmap local (vidéo de fond) toujours
                // référencé par la slide → conservé tel quel.
                keptOriginalIds.insert(originalBg)
            }

            // 2. Médias de premier plan — même règle que le publish : seuls
            // les objets sans `postMediaId` sont uploadés, les autres restent
            // pointés sur leurs assets serveur (et sont donc conservés).
            if var mediaObjects = updatedEffects.mediaObjects {
                for i in mediaObjects.indices {
                    let obj = mediaObjects[i]
                    if !StoryPublicationLookBake.needsUpload(obj) {
                        keptOriginalIds.insert(obj.postMediaId)
                        continue
                    }
                    if obj.kind == .video, let brute = loadedVideoURLs[obj.id] {
                        let videoURL = await StoryPublicationLookBake.publishedVideo(brute, media: obj)
                        let result = try await uploadStoryVideo(videoURL, uploader: uploader, token: token)
                        mediaObjects[i].postMediaId = result.id
                        mediaObjects[i].mediaURL = result.fileUrl
                        newMediaIds.append(result.id)
                    } else if obj.kind == .image, let brute = loadedImages[obj.id] {
                        let (uiImage, fichier) = await StoryPublicationLookBake.publishedImage(brute, media: obj)
                        let result = try await StoryPublicationLookBake.uploadStoryImage(
                            uiImage, file: fichier, uploader: uploader, token: token)
                        mediaObjects[i].postMediaId = result.id
                        mediaObjects[i].mediaURL = result.fileUrl
                        newMediaIds.append(result.id)
                    } else {
                        // Un média déjà servi garde son original plutôt que de disparaître.
                        if !obj.postMediaId.isEmpty { keptOriginalIds.insert(obj.postMediaId) }
                        os.Logger.storyAudio.error(
                            "update foreground media asset missing kind=\(obj.mediaType, privacy: .public) id=\(obj.id, privacy: .public) — layer will be invisible to viewers"
                        )
                    }
                }
                updatedEffects.mediaObjects = mediaObjects
            }
            // #13840 — la couverture locale peint encore le look sur les bitmaps bruts ;
            // la charge et l'item publié, eux, le portent cuit.
            let effectsForCover = updatedEffects
            updatedEffects = updatedEffects.withoutMediaLooks

            // 3. Clips audio — même contrat.
            if var audioObjects = updatedEffects.audioPlayerObjects {
                for i in audioObjects.indices {
                    let obj = audioObjects[i]
                    if !obj.postMediaId.isEmpty {
                        keptOriginalIds.insert(obj.postMediaId)
                        continue
                    }
                    guard let audioURL = loadedAudioURLs[obj.id] ?? loadedVideoURLs[obj.id] else {
                        os.Logger.storyAudio.error(
                            "update audio URL missing audioId=\(obj.id, privacy: .public) — clip unplayable (postMediaId stays empty)"
                        )
                        continue
                    }
                    let result = try await uploader.uploadFile(
                        fileURL: audioURL, mimeType: "audio/mp4",
                        credential: .bearer(token), uploadContext: "story", provenance: .published(fileURL: audioURL, mimeType: "audio/mp4")
                    )
                    await CacheCoordinator.shared.audio.seed(copyingLocalFile: audioURL, for: result.fileUrl)
                    audioObjects[i].postMediaId = result.id
                    // **L'ADRESSE, pas seulement l'identifiant** (#5420). Les
                    // branches vidéo et image, vingt lignes plus haut, posent
                    // les DEUX ; celle-ci n'en posait qu'un.
                    //
                    // Une story ne porte AUCUN `PostMedia` (mesuré : `media = 0`
                    // sur le fil) — son contenu vit dans le canvas. Le résolveur
                    // par `postMediaId` de l'hôte (`StoryItem.media`) ne trouve
                    // donc jamais rien, et `StoryAudioSourceResolver` retombe
                    // sur `audio.mediaURL`… qui n'était jamais écrit. L'audio
                    // d'une story était injouable pour tout le monde, l'auteur
                    // compris.
                    //
                    // > Le même patron que #5418 et #5419, sur un troisième
                    // > médium : l'identifiant voyage, l'adresse reste à quai.
                    audioObjects[i].mediaURL = result.fileUrl
                    newMediaIds.append(result.id)
                }
                updatedEffects.audioPlayerObjects = audioObjects
            }

            // 4. Stickers — même contrat que les médias : les images déjà
            // téléversées sont CONSERVÉES (sans quoi l'étape 5 supprimerait
            // côté serveur l'image de chaque sticker que la story continue
            // d'afficher), les nouvelles partent par le chemin commun.
            if let stickers = updatedEffects.stickerObjects {
                keptOriginalIds.formUnion(StoryStickerUpload.attachedPostMediaIds(stickers: stickers))
                var uploadedStickers: [String: String] = [:]
                let pendingStickerIds = StoryStickerUpload.pendingUploadIds(
                    stickers: stickers, availableBitmapIds: Set(loadedImages.keys)
                )
                for stickerId in pendingStickerIds {
                    guard let image = loadedImages[stickerId] else { continue }
                    do {
                        let result = try await uploadStickerImage(
                            image,
                            animatedData: loadedStickerAnimations[stickerId],
                            uploader: uploader, token: token)
                        uploadedStickers[stickerId] = result.id
                        newMediaIds.append(result.id)
                    } catch {
                        // L'erreur s'arrête ICI : le sticker reste, rendu par
                        // son emoji de repli, plutôt que de faire échouer une
                        // édition entière pour une image d'appoint.
                        Logger.stories.error(
                            "update sticker image upload failed stickerId=\(stickerId, privacy: .public) reason=\(error.localizedDescription, privacy: .public) — sticker kept, falls back to its emoji"
                        )
                    }
                }
                updatedEffects.stickerObjects = StoryStickerUpload.applying(
                    uploads: uploadedStickers, to: stickers
                )
            }

            // 5. Les originaux plus référencés par la composition éditée.
            let removeMediaIds = edit.originalMediaIds.filter { !keptOriginalIds.contains($0) }

            // 6. PUT — le gateway met l'existant à jour et GARDE ses vues
            // (#16386) ; `story:updated` part avec `engagementReset: false`.
            //
            // TRI-ÉTAT des références : `nil` tant que le composer n'a pas pu
            // hydrater l'ensemble déclaré (le serveur préserve alors) ; sinon
            // la liste COMPLÈTE remplace, `[]` compris — c'est ce `[]` qui
            // révoque, et donc qui referme le contenu à qui n'y est plus nommé.
            let declaredMentions: [PostMentionInput]? = declaredReferencesAreKnown
                ? Self.declaredMentions(references: references, effects: updatedEffects)
                : nil
            let serverMediaAlt = StoryMediaTextMapping.serverKeyed(
                composerKeyed: composerMediaTexts.alt,
                mediaObjects: updatedEffects.mediaObjects ?? []
            )
            let serverMediaCaption = StoryMediaTextMapping.serverKeyed(
                composerKeyed: composerMediaTexts.caption,
                mediaObjects: updatedEffects.mediaObjects ?? []
            )
            let post = try await postService.update(
                postId: edit.postId,
                content: slide.content,
                visibility: visibility,
                visibilityUserIds: visibilityUserIds,
                moodEmoji: nil,
                originalLanguage: originalLanguage,
                type: nil,
                removeMediaIds: removeMediaIds.isEmpty ? nil : removeMediaIds,
                storyEffects: updatedEffects,
                mediaIds: newMediaIds.isEmpty ? nil : newMediaIds,
                location: nil,
                mentions: declaredMentions,
                allowSoundExtraction: allowSoundExtraction,
                mediaAlt: serverMediaAlt.isEmpty ? nil : serverMediaAlt,
                mediaCaption: serverMediaCaption.isEmpty ? nil : serverMediaCaption
            )

            // 7. Réconciliation locale : cover local-first re-rendue (la
            // composition a changé) + remplacement de l'item dans le groupe.
            var coverSlide = slide
            coverSlide.effects = effectsForCover
            if let cover = StoryStaticSnapshot.render(
                slide: coverSlide,
                loadedImages: loadedImages,
                bgImage: slideImages[slide.id],
                size: StoryCoverThumbnail.renderSize
            ), let jpeg = cover.jpegData(compressionQuality: 0.85) {
                await CacheCoordinator.shared.thumbnails.store(
                    jpeg, for: StoryCoverThumbnail.cacheKey(storyId: post.id)
                )
            }
            let groups = [post].toStoryGroups(currentUserId: AuthManager.shared.currentUser?.id)
            if var item = groups.first?.stories.first {
                item.isViewed = true
                item.viewedAt = Date()
                insertOrAppendStoryItem(item, forAuthor: post.author)
            }
            storyService.cache(post: post)
            FeedbackToastManager.shared.showSuccess(String(
                localized: "story.edit.success", defaultValue: "Story mise à jour", bundle: .main))
            // succès serveur CONFIRMÉ — le brouillon
            // d'édition (gelé par `freezeCurrentDraftForPublish` au hand-off)
            // n'a plus de raison d'être : la story qu'il modifiait est à jour.
            if let draftId {
                draftStore.delete(draftId: draftId)
            }
        } catch {
            Logger.messages.error("[StoryVM] Story update failed: \(error.localizedDescription)")
            FeedbackToastManager.shared.showError(String(
                localized: "story.edit.error", defaultValue: "Échec de la mise à jour de la story", bundle: .main))
            // Échec PERMANENT (l'édition ne passe pas par la file de retry) :
            // le brouillon revient éditable, avec son erreur affichable —
            // sinon il resterait gelé à vie, invisible des reprises.
            if let draftId {
                draftStore.recordPublishFailure(draftId: draftId, message: error.localizedDescription)
            }
        }
    }
}
