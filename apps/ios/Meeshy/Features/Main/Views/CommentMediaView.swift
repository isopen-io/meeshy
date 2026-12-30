import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La zone d'attachement d'un commentaire EST celle du message** (#9736).
///
/// Ce bandeau rendait des pastilles de texte — un glyphe, un nom, une croix —
/// là où le message montre ce qu'on joint. Il monte désormais les MÊMES vues
/// (`ComposerAttachmentZone`, `ComposerAttachmentTile`, `ComposerPlaceTile`) :
/// vignette de l'image, première image de la vidéo, onde d'un son, retrait en
/// coin, « Éditer » au centre. Partagé par les trois surfaces de commentaire
/// (fil et réels, détail d'un post, story) via `customAttachmentsPreview`.
struct CommentAttachmentsTray: View {
    let attachments: [ComposerAttachment]
    let onRemove: (String) -> Void
    /// Lieu partagé en attente d'envoi. Pas un `ComposerAttachment` :
    /// `SharedPlace` porte le nom et l'adresse, l'attachement ne les portait
    /// pas et n'est plus le véhicule (Task 11/12). `nil` par
    /// défaut pour les hôtes qui ne câblent pas encore le partage de position.
    var place: SharedPlace? = nil
    var onRemovePlace: (() -> Void)? = nil
    var accentColor: String = MeeshyColors.brandPrimaryHex

    /// « Éditer » une pièce dans la scène (#9127) — posé par l'hôte via
    /// `.commentSceneRetouch` ; absent, la zone ne promet aucune édition.
    @Environment(\.commentRetouch) private var retouch
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var motionReduced: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    var body: some View {
        ComposerAttachmentZone(accentColor: accentColor) {
            ForEach(attachments) { attachment in
                CommentAttachmentTile(
                    attachment: attachment,
                    fileURL: attachment.url,
                    edit: editAction(attachment),
                    onRemove: { remove(attachment) }
                )
            }
            if let place {
                ComposerPlaceTile(place: place, onRemove: removePlace)
            }
        }
    }

    private func editAction(_ attachment: ComposerAttachment) -> (() -> Void)? {
        guard let retouch, CommentSceneRetouch.editGlyph(for: attachment) != nil else { return nil }
        return { retouch.open(attachment.id) }
    }

    private func remove(_ attachment: ComposerAttachment) {
        meeshyWithMotion(.rise, reduceMotion: motionReduced) {
            onRemove(attachment.id)
        }
        if let url = attachment.url { try? FileManager.default.removeItem(at: url) }
    }

    private func removePlace() {
        meeshyWithMotion(.rise, reduceMotion: motionReduced) {
            onRemovePlace?()
        }
    }
}

/// La tuile d'une pièce de commentaire : elle lit sa vignette dans le fichier
/// local de la pièce, et la relit quand la scène le remplace. `fileURL` est
/// passé À PART de la pièce — deux `ComposerAttachment` de même identifiant
/// sont égaux, et le fichier qui arrive doit quand même repeindre la tuile.
private struct CommentAttachmentTile: View {
    let attachment: ComposerAttachment
    let fileURL: URL?
    let edit: (() -> Void)?
    let onRemove: () -> Void

    @State private var thumbnail: UIImage?
    @Environment(\.kernelPieceKeep) private var pieceKeep

    private var keepInKernel: (() -> Void)? { pieceKeep.action(for: attachment.kernelFile) }

    var body: some View {
        ComposerAttachmentTile(
            thumbnail: shownThumbnail,
            art: art,
            tint: attachment.thumbnailColor,
            typeGlyph: attachment.type.glyph,
            centerGlyph: edit == nil ? nil : ComposerPendingTileGlyph.edit,
            label: attachment.name,
            tapAccessibilityLabel: tapLabel,
            removeAccessibilityLabel: String(localized: "conversation.view.composer.delete_attachment", defaultValue: "Supprimer \(attachment.name)", bundle: .main),
            onTap: edit,
            onRemove: onRemove
        )
        .offeringKernel(keepInKernel)
        .saying(isPreparing ? preparation.stage.spokenLabel : nil)
        .contextMenu {
            KernelKeepMenuButton(action: keepInKernel)
            Button(role: .destructive, action: onRemove) {
                Label(
                    String(localized: "conversation.view.composer.delete_attachment", defaultValue: "Supprimer \(attachment.name)", bundle: .main),
                    systemImage: "trash"
                )
            }
        } preview: {
            PendingAttachmentPreview(kind: AttachmentQuickLookPreview.Kind(attachment.type), fileURL: fileURL, thumbnail: thumbnail ?? attachment.preview,
                                     facts: AttachmentCardFacts(attachment), accentColor: attachment.thumbnailColor)
        }
        .task(id: fileURL) {
            thumbnail = await CommentAttachmentThumbnail.load(type: attachment.type, url: fileURL)
        }
    }

    private var isPreparing: Bool { CommentAttachmentIntake.isLoading(attachment) }
    private var preparation: ComposerPiecePreparation { attachment.preparation ?? ComposerPiecePreparation() }

    /// La vignette lue dans le fichier, et le temps de la lire celle de la source : la tuile ne se vide pas.
    private var shownThumbnail: UIImage? {
        isPreparing ? nil : thumbnail ?? attachment.preview
    }

    /// Le dessin d'une pièce sans vignette : la préparation en cours d'un fichier
    /// qui n'est pas encore là, l'onde d'un son.
    private var art: AnyView? {
        if isPreparing {
            return AnyView(ComposerAttachmentLoadingArt(tint: attachment.thumbnailColor, preview: attachment.preview,
                                                        preparation: preparation))
        }
        if attachment.type == .voice { return AnyView(ComposerAudioTileArt(tint: attachment.thumbnailColor)) }
        return nil
    }

    /// Une pièce que la scène n'ouvre pas (son, GIF, pièce en lecture) se lit
    /// par son nom : elle ne promet ni aperçu ni édition.
    private var tapLabel: String {
        guard edit != nil else { return attachment.name }
        return String(localized: "conversation.composer.attachment.edit", defaultValue: "Éditer \(attachment.name)", bundle: .main)
    }
}

/// Rendu inline du média unique d'un commentaire (image / vidéo / audio), avec
/// lecture plein écran « comme dans une conversation ». Réutilise EXACTEMENT les
/// mêmes building blocks que les médias de post/message :
/// - image  → `ProgressiveCachedImage` + plein écran `ConversationMediaGalleryView`
/// - vidéo  → `MeeshyVideoPlayer(.inline)` + expand plein écran
/// - audio  → `CoordinatedAudioPlayer` → `AudioPlayerView(.feedPost)` avec
///            transcription + variantes TTS (Prisme) ; le routeur bascule sur
///            le moteur du `ConversationAudioCoordinator` partagé (carte Now
///            Playing, lecture background) dès que cet audio devient la tête
///            de file — miroir standalone d'`AudioBubbleRouter`
///
/// Le commentaire ne porte QU'UN SEUL média (cf. backend `commentId` FK sur PostMedia).
/// Orchestration cache → policy → downloader déléguée aux resolvers app-side
/// (`VideoAvailabilityResolver` / `AudioAvailabilityResolver`).
struct CommentMediaView: View {
    let media: FeedMedia
    let accentColor: String
    /// Id du commentaire porteur — entité utilisée comme `messageId`/
    /// `conversationId` de la `QueuedAudio` routée vers le coordinator
    /// (carte Now Playing) pour un média audio.
    let commentId: String
    /// Texte du commentaire porteur — légende de repli du média en plein écran
    /// quand `FeedMedia.caption` est vide (même priorité que
    /// `ConversationViewModel.mediaCaptionMap` côté conversation). Résolu par le
    /// Prisme en amont (`FeedComment.displayContent`).
    var carrierText: String? = nil
    /// Langue d'ORIGINE du commentaire porteur (`FeedComment.originalLanguage`),
    /// pour le Prisme audio (#4926).
    ///
    /// C'est un REPLI, pas la source principale : la langue qui concourt au rang
    /// de l'origine est celle de la PISTE
    /// (`MessageTranscription.language`), et un commentaire vocal transcrit la
    /// porte toujours. Le porteur ne sert qu'au cas où la transcription n'est
    /// pas encore revenue — cas où il n'y a de toute façon aucune piste
    /// traduite, donc où l'élection rend l'original.
    ///
    /// `nil` par défaut : un hôte qui ne le sert pas ne casse rien, il retombe
    /// sur la transcription. Ce qui serait FAUX, c'est de fabriquer une langue.
    var carrierOriginalLanguage: String? = nil
    /// Infos auteur pour le label expéditeur du viewer plein écran (parité
    /// conversation : avatar + nom + date au-dessus du média).
    let authorName: String
    let authorAvatarURL: String?
    let authorColor: String
    let sentAt: Date
    /// La carte des liens suivis du commentaire porteur — la légende du média en
    /// plein écran ouvre ses adresses par `/l/` (#9075).
    var trackedLinks: [String: String] = [:]

    @State private var showFullscreen = false
    @State private var audioFullscreen: AudioFullscreenSource?
    /// La langue CHOISIE pour la voix de ce commentaire (#24125) — vide tant
    /// que l'utilisateur n'a touché aucun drapeau, et alors le Prisme élit.
    @State private var chosenAudioLanguages: [String: String] = [:]
    /// Les médias des AUTRES commentaires du même objet, pour que le plein écran
    /// se feuillette au lieu de montrer une page unique. Boîte de référence :
    /// lue au TAP, jamais pendant le rendu de la ligne (cf.
    /// `CommentMediaGalleryContext`).
    @Environment(\.commentMediaGallery) private var gallery
    @Environment(\.commentMediaZoomSpace) private var threadZoomSpace

    private var theme: ThemeManager { ThemeManager.shared }

    private var author: ProfileSheetUser {
        ProfileSheetUser(username: authorName, displayName: authorName,
                         avatarURL: authorAvatarURL, accentColor: authorColor)
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            // La galerie feuillette les médias des AUTRES commentaires : le
            // retour ne vise que leur vignette, jamais celle-ci à leur place.
            .modifier(ZoomCover(isPresented: $showFullscreen, route: MediaZoomRoute(
                source: { _ in MediaZoomLaw.id(.comment, media.id) }, surface: .comment, sharesLot: { _, _ in false }
            )) {
                fullscreenViewer.environment(\.kernelKeep, .publication())
            })
            .audioFullscreenCover($audioFullscreen, accentColor: accentColor)
            .modifier(MediaZoomScope(shared: threadZoomSpace))
    }

    @ViewBuilder
    private var content: some View {
        switch media.type {
        case .image:
            imageView
        case .video:
            videoView
        case .audio:
            audioView
        case .document:
            // Hors périmètre commentaire (image/vidéo/audio) — fallback discret.
            EmptyView()
        }
    }

    // MARK: - Image

    /// La largeur maximale d'une image de commentaire — nommée parce qu'elle
    /// sert DEUX fois : au cadrage, et comme plafond de décodage d'un GIF.
    nonisolated private static let imageMaxWidth: CGFloat = 260

    /// Un commentaire est plus étroit qu'une carte : la variante au-dessous de celle du fil lui suffit.
    nonisolated static func imageSource(
        for media: FeedMedia, isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice
    ) -> FeedImageSource {
        FeedImageSource.of(media, targetWidthPx: FeedImageSource.widthPx(points: imageMaxWidth), isOnDevice: isOnDevice)
    }

    private var imageView: some View {
        let aspectRatio: CGFloat? = {
            guard let w = media.width, let h = media.height, w > 0, h > 0 else { return nil }
            return CGFloat(w) / CGFloat(h)
        }()
        // **Un GIF de commentaire JOUE** (#4925) : l'enveloppe lit les octets de
        // l'original quand le type déclaré peut s'animer, ou quand rien ne le
        // dit. Une photo — le cas nominal — ne demande que l'image à la largeur
        // du commentaire (#26656).
        return AnimatedCachedImage(
            urlString: media.url,
            animates: AttachmentAnimationRule.mayAnimate(mimeType: media.mimeType),
            pointSize: Self.imageMaxWidth,
            contentMode: .scaleAspectFill
        ) {
            ProgressiveCachedImage(thumbHash: media.thumbHash, source: Self.imageSource(for: media), autoLoad: true) {
                Color(hex: media.thumbnailColor).shimmer()
            }
        }
        .aspectRatio(aspectRatio, contentMode: .fill)
        .frame(maxWidth: Self.imageMaxWidth, minHeight: 120, maxHeight: 220)
        .clipped()
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        .modifier(OpensCard { showFullscreen = true })
        .modifier(MediaZoomSource(id: MediaZoomLaw.id(.comment, media.id), cornerRadius: MeeshyRadius.md))
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(String(localized: "a11y.comment.media.image", defaultValue: "Image du commentaire", bundle: .main))
        .accessibilityHint(String(localized: "feed.media.viewFullscreen", defaultValue: "Toucher pour agrandir", bundle: .main))
        .accessibilityAction { showFullscreen = true }
    }

    // MARK: - Video

    private var videoView: some View {
        let attachment = media.toMessageAttachment()
        return CardBounceReader { bounce in
            VideoAvailabilityResolver(attachment: attachment, autoDownload: true) { availability, onDownload in
                MeeshyVideoPlayer(
                    attachment: attachment,
                    style: .inline,
                    controls: .inlineDefault,
                    accentColor: accentColor,
                    frame: .card,
                    availability: availability,
                    onDownload: onDownload,
                    onExpand: { CardBounceAction.perform({ showFullscreen = true }, through: bounce) }
                )
            }
        }
        .frame(maxWidth: 260, maxHeight: 220)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        .modifier(ElasticPress())
        .modifier(MediaZoomSource(id: MediaZoomLaw.id(.comment, media.id), cornerRadius: MeeshyRadius.md))
    }

    // MARK: - Audio

    private var audioView: some View {
        let attachment = media.toMessageAttachment()
        // La transcription, la piste jouée et le drapeau sortent d'UNE valeur :
        // le texte et la voix ne peuvent plus diverger (#24125).
        let voice = SocialVoiceSelection(
            media: media,
            carrierOriginalLanguage: carrierOriginalLanguage,
            choices: $chosenAudioLanguages
        )
        return AudioAvailabilityResolver(attachment: attachment, autoDownload: true) { availability, onDownload in
            CoordinatedAudioPlayer(
                attachmentId: attachment.id,
                nowPlayingName: authorName,
                nowPlayingArtworkURL: authorAvatarURL,
                makeQueuedAudio: {
                    voice.queued(entityId: commentId, senderName: authorName,
                                 senderAvatarURL: authorAvatarURL, receivedAt: sentAt)
                }
            ) { external, onPlay in
                AudioPlayerView(
                    attachment: attachment,
                    context: .feedPost, progressOnly: media.audioKind == .talkie, animatesWaveWithLevel: media.audioKind == .talkie,
                    accentColor: accentColor,
                    transcription: media.transcription,
                    translatedAudios: media.translatedAudios,
                    initialTranscriptionLanguage: voice.servedLanguage,
                    onFullscreen: { openAudioFullscreen() },
                    onRequestTranscription: transcribeVoice,
                    externalLanguage: voice.language,
                    availability: availability,
                    onDownload: onDownload,
                    externalPlayer: external,
                    onPlayRequest: onPlay
                )
            }
        }
        // Aucune découpe (#26102) : la carte du lecteur est déjà arrondie.
        .frame(maxWidth: 320)
        .modifier(MediaZoomSource(id: MediaZoomLaw.id(.audio, attachment.id), cornerRadius: MeeshyRadius.md))
        .modifier(SocialVoiceTranslated(voice: voice, place: .post(postId: gallery?.voiceTranscriptionPostId ?? commentId, commentId: commentId), tint: Color(hex: accentColor)))
    }

    /// « Transcrire » sur une voix pas encore transcrite (#24200), jamais sur une note talkie (#21810). Le post est
    /// lu au TAP dans la galerie de l'hôte, jamais pendant le rendu.
    private var transcribeVoice: (() -> Void)? {
        guard media.audioKind != .talkie, CommentVoiceTranscribeOffer.isOffered(
            transcription: media.transcription, hostDeclaresThread: gallery != nil
        ), let gallery else { return nil }
        let commentId = commentId
        return {
            guard let postId = gallery.voiceTranscriptionPostId else { return }
            CommentSheetRules.requestVoiceTranscription(postId: postId, commentId: commentId)
        }
    }

    private func openAudioFullscreen() {
        audioFullscreen = .fromFeed(
            media: media, author: author,
            // La langue et le texte du commentaire porteur : le plein écran
            // offre ses drapeaux et sa légende comme la ligne (#24125).
            originalLanguage: carrierOriginalLanguage, caption: carrierText ?? "", createdAt: sentAt,
            // Même id que la file inline (F2) : le plein écran de CE
            // commentaire doit être vu comme la même session coordinator.
            conversationId: commentId
        )
    }

    // MARK: - Fullscreen

    /// Galerie de CE média seul — repli quand l'hôte n'a pas déclaré la liste des
    /// commentaires (`.commentMediaGallery(_:)`), ou quand ce média n'y figure
    /// pas encore (commentaire tout juste envoyé, média arrivé par
    /// `comment:media-updated` après le dernier rafraîchissement).
    private var soloSnapshot: CommentMediaGallerySnapshot {
        let attachment = media.toMessageAttachment()
        let caption = CommentMediaGallery.caption(
            of: media, carrierText: carrierText,
            preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .comment)
        )
        return CommentMediaGallerySnapshot(
            attachments: [attachment],
            captions: caption.map { [attachment.id: $0] } ?? [:],
            links: trackedLinks.isEmpty ? [:] : [attachment.id: trackedLinks],
            senders: [attachment.id: ConversationViewModel.MediaSenderInfo(
                senderName: authorName,
                senderAvatarURL: authorAvatarURL,
                senderColor: authorColor,
                sentAt: sentAt
            )]
        )
    }

    /// La galerie de l'objet quand elle porte CE média, le repli solo sinon.
    private var fullscreenSnapshot: CommentMediaGallerySnapshot {
        guard let shared = gallery?.snapshot(), shared.contains(media.id) else {
            return soloSnapshot
        }
        return shared
    }

    /// **Sous un post connu, la suite du POST** (#16322) : ses médias d'abord,
    /// puis ceux des commentaires dans l'ordre du fil, avec la pellicule, posée
    /// sur le média touché — la même galerie que celle du post lui-même.
    /// « Répondre » y désigne la citation comme sur le post, puis referme.
    @ViewBuilder
    private var fullscreenViewer: some View {
        switch CommentMediaFullscreenRoute.resolve(post: gallery?.post) {
        case .postSeries:
            if let gallery, let post = gallery.post {
                SocialMediaGalleryContent(
                    post: post,
                    startMediaId: media.id,
                    accentColor: accentColor,
                    thread: gallery.thread(),
                    onQuote: { citation in
                        CommentQuotationStore.shared.designate(citation, for: post.id)
                        showFullscreen = false
                    }
                )
            }
        case .commentsOnly:
            commentsOnlyViewer
        }
    }

    @ViewBuilder
    private var commentsOnlyViewer: some View {
        let snapshot = fullscreenSnapshot
        ConversationMediaGalleryView(
            allAttachments: snapshot.attachments,
            startAttachmentId: media.id,
            accentColor: accentColor,
            captionMap: snapshot.captions,
            captionLinks: snapshot.links,
            senderInfoMap: snapshot.senders,
            // #7362 — pièce de COMMENTAIRE, pas de `MessageAttachment` :
            // aucune consommation à reporter.
            reportsAttachmentConsumption: false
        )
        // Une pièce de publication n'est pas un contenu de conversation qui
        // disparaît : ses sorties sont offertes. Le portillon est FERMÉ par
        // défaut (#9573) ; l'hôte l'ouvre, et le dit.
        .contentExitGate(.open)
    }
}
