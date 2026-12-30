import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les médias du détail d'un post — image, vidéo, audio, document et grille**
/// (#6696).
///
/// Extrait de `PostDetailView.swift` (2 164 lignes, au-delà du plafond dur de
/// 1 200) avant de corriger la scène du détail: la
/// interdit d'ajouter à un fichier hors budget, on extrait d'abord. La section
/// est une responsabilité entière — ce qu'on rend pour chaque type de média, qui
/// en est l'auteur, et le geste qui ouvre le plein écran partagé.
extension PostDetailView {

    /// Auteur porteur d'un lot de médias affiché par `detailMediaSection` — le
    /// post EXTÉRIEUR affiché OU le repost CITÉ qu'il embarque. `post.media`
    /// et `repost.media` partagent le même rendu (`detailSingleMedia`) mais
    /// n'ont pas le même auteur : `FeedPost` et `RepostContent` sont deux
    /// types distincts sans protocole commun, d'où ce petit porteur minimal
    /// plutôt qu'un générique. Sans lui, l'audio d'un post CITÉ attribuait ses
    /// métadonnées Now Playing (nom/avatar/date/id) au post EXTÉRIEUR — même
    /// famille de bug que le snapshot d'auteur figé côté citation (commit
    /// `656d0b7e4`, "fix(gateway): fige l'auteur dans le snapshot d'un post cité").
    /// **#4934 — même bascule qu'en carte** : un même contenu ne peut pas offrir
    /// une langue dans le fil et la perdre au détail.
    ///
    /// EXTRAIT du corps de vue, et pas par goût : posée en ligne dans le
    /// `fullScreenCover`, l'expression faisait dépasser le vérificateur de types
    /// (« unable to type-check this expression in reasonable time »). `body` est
    /// déjà l'une des plus grosses expressions du fichier ; tout ce qu'on peut
    /// en sortir doit en sortir.
    static func captionServings(for post: FeedPost) -> [String: SocialMediaCaptionServing] {
        SocialMediaCaption.serving(for: post.media, carrier: .from(post: post),
                                   preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post))
    }

    struct DetailMediaAuthor {
        let id: String
        let author: String
        let authorAvatarURL: String?
        let timestamp: Date
        /// Langue d'origine du PORTEUR — repli du Prisme audio (#4926) quand le
        /// média n'a pas encore de transcription. Portée ici parce que les deux
        /// porteurs possibles l'ont (`FeedPost` et `RepostContent`) et que le
        /// site de lecture ne sait pas lequel il tient : c'est très exactement
        /// ce que ce type existe pour absorber.
        let originalLanguage: String?

        init(post: FeedPost) {
            id = post.id; author = post.author
            authorAvatarURL = post.authorAvatarURL; timestamp = post.timestamp
            originalLanguage = post.originalLanguage
        }

        init(repost: RepostContent) {
            id = repost.id; author = repost.author
            authorAvatarURL = repost.authorAvatarURL; timestamp = repost.timestamp
            originalLanguage = repost.originalLanguage
        }
    }

    @ViewBuilder
    func detailMediaSection(_ mediaList: [FeedMedia], owner: DetailMediaAuthor?) -> some View {
        let visualMedia = mediaList.filter { $0.type == .image || $0.type == .video }
        let audioMedia = mediaList.filter { $0.type == .audio }
        let docMedia = mediaList.filter { $0.type == .document }

        VStack(spacing: MeeshySpacing.sm) {
            // Single media
            if mediaList.count == 1, let media = mediaList.first {
                detailSingleMedia(media, isPrimaryVideo: media.id == primaryAutoplayVideoId, owner: owner)
            } else {
                // Visual grid (multi-media videos render as tap-to-play thumbnails
                // here — they never autoplay).
                if !visualMedia.isEmpty {
                    detailVisualGrid(visualMedia)
                }
                // Audio players (never a video → never the primary autoplay video)
                ForEach(audioMedia) { media in
                    detailSingleMedia(media, isPrimaryVideo: false, owner: owner)
                }
                // Documents
                ForEach(docMedia) { media in
                    detailSingleMedia(media, isPrimaryVideo: false, owner: owner)
                }
            }
        }
    }

    /// The single video that autoplays on open (F2): deterministic own > repost.
    /// The first `.video` of the post's own media; if the post has no own video,
    /// the first `.video` of the repost's media. `nil` when neither has a video.
    /// Only this media id gets `autoplayOnAppear: true` — every other video stays
    /// tap-to-play so two videos (own + repost) never fight over the single
    /// `SharedAVPlayerManager` (last-to-appear-wins flicker / clobbered load).
    private var primaryAutoplayVideoId: String? {
        guard let post = displayPost else { return nil }
        if let own = post.media.first(where: { $0.type == .video }) { return own.id }
        if let reposted = post.repost?.media.first(where: { $0.type == .video }) { return reposted.id }
        return nil
    }

    @ViewBuilder
    private func detailSingleMedia(_ media: FeedMedia, isPrimaryVideo: Bool, owner: DetailMediaAuthor? = nil) -> some View {
        switch media.type {
        case .image:
            let aspectRatio: CGFloat? = {
                guard let w = media.width, let h = media.height, w > 0, h > 0 else { return nil }
                return CGFloat(w) / CGFloat(h)
            }()
            FeedMediaImage(media: media, contentMode: .fit)
            .aspectRatio(aspectRatio, contentMode: .fit).frame(maxWidth: .infinity, maxHeight: 400)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            .modifier(OpensCard { openMediaFullscreen(media) })
            .modifier(MediaZoomSource(id: MediaZoomLaw.id(.detail, media.id), cornerRadius: MeeshyRadius.smPlus))
            .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
            .accessibilityLabel(String(localized: "a11y.post.media.image", defaultValue: "Image partagée", bundle: .main))
            .accessibilityHint(String(localized: "a11y.post.media.open.hint", defaultValue: "Ouvrir en plein écran", bundle: .main))
            .accessibilityAction { openMediaFullscreen(media) }
        case .video:
            DetailVideoMediaCell(media: media, isPrimaryVideo: isPrimaryVideo, accentColor: accentColor,
                                 onExpand: { openMediaFullscreen(media) })
        case .audio:
            let audioAttachment = media.toMessageAttachment()
            // Le PORTEUR réel de CE média (repost cité si `owner` vient de
            // `repostEmbed`, sinon le post extérieur) — jamais `displayPost`
            // en dur : ce serait le bug corrigé ici (audio d'un post cité
            // attribué au post extérieur sur la carte Now Playing).
            // Fallback `displayPost` seulement si l'appelant n'a authentiquement
            // rien fourni (défensif — les deux call sites actuels passent
            // toujours un `owner`).
            let resolvedOwner = owner ?? displayPost.map(DetailMediaAuthor.init(post:))
            // Prisme AUDIO (#4926, #24125) — même valeur qu'en carte : le même
            // vocal ne peut pas se jouer dans deux langues selon l'écran.
            let voice = SocialVoiceSelection(media: media, carrierOriginalLanguage: resolvedOwner?.originalLanguage, choices: $chosenAudioLanguages)
            AudioAvailabilityResolver(attachment: audioAttachment, autoDownload: true) { availability, onDownload in
                CoordinatedAudioPlayer(
                    attachmentId: audioAttachment.id,
                    nowPlayingName: resolvedOwner?.author ?? "",
                    nowPlayingArtworkURL: resolvedOwner?.authorAvatarURL,
                    makeQueuedAudio: {
                        voice.queued(entityId: resolvedOwner?.id ?? audioAttachment.id,
                                     senderName: resolvedOwner?.author ?? "",
                                     senderAvatarURL: resolvedOwner?.authorAvatarURL,
                                     receivedAt: resolvedOwner?.timestamp ?? audioAttachment.createdAt)
                    }
                ) { external, onPlay in
                    AudioPlayerView(
                        attachment: audioAttachment,
                        context: .feedPost, progressOnly: media.audioKind == .talkie, animatesWaveWithLevel: media.audioKind == .talkie, showsProgressText: false,
                        accentColor: media.thumbnailColor,
                        transcription: media.transcription,
                        translatedAudios: media.translatedAudios,
                        initialTranscriptionLanguage: voice.servedLanguage,
                        onFullscreen: {
                            guard let post = displayPost else { return }
                            audioFullscreen = .fromFeed(
                                media: media,
                                author: ProfileSheetUser.from(feedPost: post),
                                originalLanguage: post.originalLanguage,
                                caption: post.content,
                                createdAt: post.timestamp,
                                // Même id que `makeQueuedAudio` ci-dessus (F2) :
                                // le plein écran de CETTE entité (repost cité
                                // ou post extérieur) doit être vu comme la
                                // même session coordinator.
                                conversationId: resolvedOwner?.id ?? audioAttachment.id
                            )
                        },
                        externalLanguage: voice.language,
                        availability: availability,
                        onDownload: onDownload,
                        externalPlayer: external,
                        onPlayRequest: onPlay
                    )
                }
            }
            .modifier(MediaZoomSource(id: MediaZoomLaw.id(.audio, audioAttachment.id), cornerRadius: MeeshyRadius.smPlus))
            .modifier(SocialVoiceTranslated(voice: voice, place: .post(postId: resolvedOwner?.id ?? audioAttachment.id, commentId: nil), tint: Color(hex: accentColor)))
        case .document:
            HStack(spacing: MeeshySpacing.mdPlus) {
                ZStack {
                    RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                        .fill(Color(hex: media.thumbnailColor).opacity(0.2))
                        .frame(width: 48, height: 56)
                    Image(systemName: "doc.fill")
                        .font(.title3)
                        .foregroundStyle(Color(hex: media.thumbnailColor))
                }
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(media.fileName ?? String(localized: "feed.post.detail.document", defaultValue: "Document", bundle: .main))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    HStack(spacing: MeeshySpacing.sm) {
                        if let size = media.fileSize {
                            Text(size).font(.caption).foregroundStyle(theme.textMuted)
                        }
                        if let pages = media.pageCount {
                            Text("\u{2022}").foregroundStyle(theme.textMuted)
                            Text("\(pages) \(String(localized: "feed.post.detail.pages", defaultValue: "pages", bundle: .main))").font(.caption).foregroundStyle(theme.textMuted)
                        }
                    }
                }
                Spacer()
            }
            .padding(MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .fill(theme.mode.isDark ? Color.white.opacity(0.05) : Color.black.opacity(0.03))
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).stroke(Color(hex: media.thumbnailColor).opacity(0.3), lineWidth: 1))
            )
            .accessibilityElement(children: .combine)
            .accessibilityLabel(String(format: String(localized: "a11y.post.media.document", defaultValue: "Document : %@", bundle: .main), media.fileName ?? String(localized: "feed.post.detail.document", defaultValue: "Document", bundle: .main)))
        }
    }

    @ViewBuilder
    private func detailVisualGrid(_ visualMedia: [FeedMedia]) -> some View {
        let spacing: CGFloat = 3
        let count = visualMedia.count

        if count == 2 {
            HStack(spacing: spacing) {
                detailGridCell(visualMedia[0])
                detailGridCell(visualMedia[1])
            }
            .frame(height: 200)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        } else if count == 3 {
            HStack(spacing: spacing) {
                detailGridCell(visualMedia[0])
                    .aspectRatio(0.75, contentMode: .fill)
                VStack(spacing: spacing) {
                    detailGridCell(visualMedia[1])
                    detailGridCell(visualMedia[2])
                }
            }
            .frame(height: 240)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        } else {
            VStack(spacing: spacing) {
                HStack(spacing: spacing) {
                    detailGridCell(visualMedia[0])
                    if count > 1 { detailGridCell(visualMedia[1]) }
                }
                if count > 2 {
                    HStack(spacing: spacing) {
                        detailGridCell(visualMedia[2])
                        if count > 3 {
                            ZStack {
                                detailGridCell(visualMedia[3])
                                if count > 4 {
                                    Color.black.opacity(0.5)
                                        .allowsHitTesting(false)
                                    Text("+\(count - 4)")
                                        .font(.headline.weight(.bold))
                                        .foregroundStyle(Color.white)
                                        .allowsHitTesting(false)
                                }
                            }
                            .accessibilityElement(children: .ignore)
                            .accessibilityAddTraits(.isButton)
                            .accessibilityLabel(count > 4
                                ? String(format: String(localized: "a11y.post.media.more", defaultValue: "Voir les %d médias", bundle: .main), count)
                                : String(localized: "a11y.post.media.image", defaultValue: "Image partagée", bundle: .main))
                            .accessibilityHint(String(localized: "a11y.post.media.open.hint", defaultValue: "Ouvrir en plein écran", bundle: .main))
                            .accessibilityAction { openMediaFullscreen(visualMedia[3]) }
                        }
                    }
                }
            }
            .frame(height: 240)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
        }
    }
    private func detailGridCell(_ media: FeedMedia) -> some View {
        return ZStack {
            FeedMediaImage(media: media, inGrid: true)
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
            .clipped()
            if media.type == .video {
                MeeshyPlayBadge(glassTint: Color(hex: accentColor))
            }
        }
        .contentShape(Rectangle())
        .modifier(OpensCard { openMediaFullscreen(media) })
        .modifier(MediaZoomSource(id: MediaZoomLaw.id(.detail, media.id), cornerRadius: MeeshyRadius.xs))
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(media.type == .video
            ? String(localized: "a11y.post.media.video", defaultValue: "Vidéo partagée", bundle: .main)
            : String(localized: "a11y.post.media.image", defaultValue: "Image partagée", bundle: .main))
        .accessibilityHint(String(localized: "a11y.post.media.open.hint", defaultValue: "Ouvrir en plein écran", bundle: .main))
        .accessibilityAction { openMediaFullscreen(media) }
    }
    private func openMediaFullscreen(_ media: FeedMedia) {
        guard media.type == .image || media.type == .video else { return }
        fullscreenMediaId = media.id
        showFullscreenGallery = true
    }
}

// MARK: - Detail video cell

/// La vidéo du détail d'un post : la PRINCIPALE démarre avec le son, et l'agrandir passe par le rebond de la vignette
/// (#25231).
private struct DetailVideoMediaCell: View {
    let media: FeedMedia
    let isPrimaryVideo: Bool
    let accentColor: String
    let onExpand: () -> Void

    var body: some View {
        let attachment = media.toMessageAttachment()
        CardBounceReader { bounce in
            VideoAvailabilityResolver(attachment: attachment, autoDownload: true) { availability, onDownload in
                MeeshyVideoPlayer(
                    attachment: attachment,
                    style: .inline,
                    controls: .inlineDefault,
                    accentColor: accentColor,
                    frame: .card,
                    availability: availability,
                    // WS3.7 / D2 / F2 — detail media is a focused view: autoplay
                    // the PRIMARY video (with sound) on appear. The feed and every
                    // other call site keep the default (tap-to-play, muted). Only
                    // the primary video (deterministic own > repost, see
                    // `primaryAutoplayVideoId`) autoplays — a post + repost each
                    // with a video would otherwise both hit the single
                    // `SharedAVPlayerManager` and clobber each other.
                    autoplayOnAppear: isPrimaryVideo,
                    // F5 — detail = sound on. The mute intent is now an opaque SDK
                    // param; the product decision lives here, app-side.
                    autoplayMuted: false,
                    onDownload: onDownload,
                    onExpand: { CardBounceAction.perform(onExpand, through: bounce) }
                )
            }
        }
        .frame(maxWidth: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .modifier(ElasticPress())
        .modifier(MediaZoomSource(id: MediaZoomLaw.id(.detail, media.id), cornerRadius: MeeshyRadius.smPlus))
    }
}
