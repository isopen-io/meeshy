import SwiftUI
import MeeshySDK
import MeeshyUI

/// Conteneur d'observation pour `ReelFeedCard` : SEUL point qui dépend de
/// `activeReelId`. Il observe le coordinator et calcule `isActive` EN INTERNE,
/// de sorte que le body de `FeedView` ne lise jamais `activeReelId` — sans quoi
/// tout changement d'élection ré-évaluerait le `ForEach` entier (I1). Ici, seuls
/// les conteneurs visibles du `LazyVStack` se ré-évaluent ; `ReelFeedCard`
/// (feuille Equatable, inputs primitifs) court-circuite les cartes dont
/// `isActive` n'a pas bougé.
struct ReelFeedCardContainer: View {
    @ObservedObject var coordinator: ReelFeedAutoplayCoordinator
    let post: FeedPost
    let isDark: Bool

    let isLiked: Bool
    let displayLikeCount: Int
    let isBookmarked: Bool
    let displayBookmarkCount: Int
    let isReposted: Bool
    let displayRepostCount: Int
    let displayShareCount: Int

    let onTapMedia: () -> Void
    let onTapGlyph: () -> Void
    let onLike: (String) -> Void
    let onComment: (String) -> Void
    let onRepost: (String) -> Void
    /// « Citer » du choix Repost (#15869), comme `FeedPostCard` — `nil` = absent.
    var onQuote: ((String) -> Void)? = nil
    let onBookmark: (String) -> Void
    let onShare: (String) -> Void
    let onTapAuthor: (String) -> Void
    /// Menu « … » (parité avec `FeedPostCard`) — `nil` = action indisponible,
    /// masquée du menu (même convention de gating que `FeedPostCard`).
    var onEdit: ((FeedPost) -> Void)? = nil
    var onDelete: ((String) -> Void)? = nil
    var onRemove: PublicationModerationOffer? = nil
    var onReport: ((String) -> Void)? = nil
    var onPin: ((String) -> Void)? = nil
    /// « Désactiver / Réactiver les commentaires » (#16541) — `nil` = absente.
    var onToggleComments: ((String) -> Void)? = nil

    var body: some View {
        ReelFeedCard(
            post: post,
            isActive: coordinator.activeReelId == post.id,
            isDark: isDark,
            isLiked: isLiked,
            displayLikeCount: displayLikeCount,
            isBookmarked: isBookmarked,
            displayBookmarkCount: displayBookmarkCount,
            isReposted: isReposted,
            displayRepostCount: displayRepostCount,
            displayShareCount: displayShareCount,
            onTapMedia: onTapMedia,
            onTapGlyph: onTapGlyph,
            onLike: onLike,
            onComment: onComment,
            onRepost: onRepost,
            onQuote: onQuote,
            onBookmark: onBookmark,
            onShare: onShare,
            onTapAuthor: onTapAuthor,
            onEdit: onEdit,
            onDelete: onDelete,
            onRemove: onRemove,
            onReport: onReport,
            onPin: onPin,
            onToggleComments: onToggleComments
        )
        .equatable()
        // **Le préchauffage du voisin vit ICI** (#7009), et pas dans le
        // coordinateur : lui ne connaît que des ids, le conteneur tient le
        // `FeedPost` — donc l'URL. Le travail est fait par la carte QUI SERA
        // jouée ensuite, à l'instant où le coordinateur la désigne.
        //
        // `.task(id:)` annule et relance à chaque changement du prédicat : un
        // défilement rapide ne laisse donc pas derrière lui une file de
        // préchargements pour des réels déjà dépassés.
        .task(id: coordinator.prewarmReelId == post.id) {
            guard coordinator.prewarmReelId == post.id else { return }
            await ReelPrewarm.prepare(post)
        }
    }
}

/// Carte Réel plein-cadre du feed : média en fond (aspect-fill, plafond 4:5),
/// auteur + boutons en overlay, logo Réel coin haut-droit sans texte. Autoplay
/// muet quand `isActive`. Tap sur le média → viewer plein écran via `onTapMedia` ;
/// tap sur le logo Réel → page détail du poste via `onTapGlyph`.
struct ReelFeedCard: View, Equatable {
    let post: FeedPost
    let isActive: Bool
    let isDark: Bool

    // Optimistic state (fourni par FeedView, identique à FeedPostCard)
    let isLiked: Bool
    let displayLikeCount: Int
    let isBookmarked: Bool
    let displayBookmarkCount: Int
    let isReposted: Bool
    let displayRepostCount: Int
    let displayShareCount: Int

    // Callbacks (mêmes signatures que FeedPostCard)
    let onTapMedia: () -> Void
    let onTapGlyph: () -> Void
    let onLike: (String) -> Void
    let onComment: (String) -> Void
    let onRepost: (String) -> Void
    var onQuote: ((String) -> Void)? = nil
    let onBookmark: (String) -> Void
    let onShare: (String) -> Void
    /// L'auteur touché — `nil` quand il ne mène nulle part : la rangée n'est alors pas un bouton (#18690).
    var onTapAuthor: ((String) -> Void)? = nil
    /// Un spectateur touché dans « Vues » — `nil` ⇒ `onTapAuthor` le reçoit.
    var onOpenViewer: ((StoryViewerItem) -> Void)? = nil
    /// Menu « … » (parité avec `FeedPostCard`) — `nil` = action indisponible.
    var onEdit: ((FeedPost) -> Void)? = nil
    var onDelete: ((String) -> Void)? = nil
    var onRemove: PublicationModerationOffer? = nil
    var onReport: ((String) -> Void)? = nil
    var onPin: ((String) -> Void)? = nil
    var onToggleComments: ((String) -> Void)? = nil

    static func == (lhs: ReelFeedCard, rhs: ReelFeedCard) -> Bool {
        lhs.post.id == rhs.post.id
            && lhs.isActive == rhs.isActive
            && lhs.isDark == rhs.isDark
            && lhs.isLiked == rhs.isLiked
            && lhs.displayLikeCount == rhs.displayLikeCount
            && lhs.isBookmarked == rhs.isBookmarked
            && lhs.displayBookmarkCount == rhs.displayBookmarkCount
            && lhs.isReposted == rhs.isReposted
            && lhs.displayRepostCount == rhs.displayRepostCount
            && lhs.displayShareCount == rhs.displayShareCount
            && lhs.post.commentCount == rhs.post.commentCount
            && lhs.post.content == rhs.post.content
            && lhs.post.trackedLinkMap == rhs.post.trackedLinkMap
            && lhs.post.translatedContent == rhs.post.translatedContent
            && lhs.post.commentsDisabled == rhs.post.commentsDisabled
            && (lhs.onToggleComments == nil) == (rhs.onToggleComments == nil)
            && (lhs.onTapAuthor == nil) == (rhs.onTapAuthor == nil)
    }

    // Repost-aware: a republished reel has no media on the outer post — resolve
    // from the reposted reel so the card shows the original content, not blank.
    private var media: FeedMedia? { post.primaryReelDisplayMedia }
    /// Visuel de fond — DISTINCT de `media`, qui porte le média JOUÉ (et donc
    /// `kind`, l'autoplay et « Sauvegarder »). Un réel audio à couverture
    /// affiche ainsi son image sans cesser d'être lu comme un audio.
    private var backgroundMedia: FeedMedia? { post.reelBackgroundMedia }
    private var accentHex: String { post.authorColor }
    /// Lieu du réel ouvert plein écran (tap sur le sticker de position).
    @State private var reelCardFullscreenPlace: BubbleFullscreenPlace?
    /// La feuille « Vues » de l'auteur — qui a vu, et ce que chacun a fait (#9727).
    @State private var showViewersSheet = false
    @State private var showRepostOptions = false
    /// Flux « Enregistrer en local » du menu « … » : pour un réel, Enregistrer
    /// télécharge le MÉDIA (image/vidéo) dans Photos — distinct du bouton
    /// favori dédié (bookmark) qui, lui, enregistre le poste dans l'app.
    @StateObject private var mediaSaveCoordinator = MediaSaveCoordinator(exitGate: .open)

    // MARK: - Bouton de son du fil (S2, exigence produit 2026-08-22)
    //
    // Miroir @State + `.onReceive` (même discipline que
    // `ReelFeedVideoSurface.activeURL`/`.player`) — jamais `@ObservedObject`
    // sur le store de session dans une feuille de liste.
    /// Reporté par `ReelFeedVideoSurface` : vrai seulement quand CETTE carte
    /// possède réellement le moteur partagé (D3) — jamais dérivé localement.
    @State private var isEngineOwned = false
    /// Reporté par `ReelFeedVideoSurface` : vérité du lecteur RÉEL
    /// (`!effectiveMuted`) — remplace un ancien miroir de
    /// `ReelFeedSoundIntent.isSoundOn` seul, qui pouvait mentir (DoD S2
    /// rejet, constat majeur #2 : voir doc sur `ReelFeedVideoSurface
    /// .isSoundAudible`).
    @State private var isSoundAudible = false
    @State private var soundTrackPresence: [String: Bool] = ReelFeedSoundIntent.shared.audioTrackPresence

    private var hasAudioTrack: Bool {
        guard let media else { return false }
        return soundTrackPresence[media.id] ?? false
    }

    /// Non-nil when this card displays a REPUBLISHED reel: the outer post has no
    /// media (content sourced from the reposted reel). Drives author attribution
    /// + caption so the card shows the ORIGINAL author, not just the re-poster.
    private var repostedReel: RepostContent? { ReelAuthorAttribution.reposted(in: post) }
    private var displayAuthor: String { repostedReel?.author ?? post.author }
    private var displayAuthorColor: String { repostedReel?.authorColor ?? accentHex }
    private var displayAvatarURL: String? { repostedReel?.authorAvatarURL ?? post.authorAvatarURL }
    /// Un réel publié sans texte montre la légende de sa scène (#9179), comme
    /// le lecteur de réels — une seule règle, `ReelPublishedContent`.
    private var displayCaption: String {
        if post.content.isEmpty, let repostedReel { return repostedReel.content }
        return ReelCaptionMemo.shared.caption(text: post.displayContent, captions: post.media.map(\.caption))
    }

    /// La couverture d'un réel dont le média joué est un son, s'il en porte une.
    private var audioCover: FeedMedia? {
        guard let cover = backgroundMedia,
              cover.thumbnailUrl != nil || cover.url != nil || cover.thumbHash != nil else { return nil }
        return cover
    }

    /// La scène que la carte REJOUE à la place du spectre (#9737) : le réel
    /// est composé, sans image ni vidéo, et son seul fichier est un son — de
    /// fond ou posé, ce son n'est pas son visuel. Le spectre reste le visuel du
    /// réel audio SANS scène (`FeedPost.reelPrincipalAudioMedia`). Un réel
    /// composé REPUBLIÉ rejoue la scène de sa source (`StoryEffects.played`).
    private var soundSceneDocument: CanvasV3? {
        guard let document = post.reelPlayedSceneDocument,
              Self.showsScene(mediaType: media?.type, hasCover: audioCover != nil) else { return nil }
        return document
    }

    /// Un réel composé se montre par sa scène dès qu'il n'a NI vidéo NI image
    /// à montrer : son seul fichier est un son, ou il n'en porte aucun (son de
    /// bibliothèque) — sans quoi la carte restait un aplat de couleur.
    nonisolated static func showsScene(mediaType: FeedMediaType?, hasCover: Bool) -> Bool {
        guard !hasCover else { return false }
        return mediaType == nil || mediaType == .audio
    }

    private var kind: ReelMediaKind {
        switch media?.type {
        case .video: return .video
        case .audio: return soundSceneDocument == nil ? .audio : .scene
        case .none: return soundSceneDocument == nil ? .imageOnly : .scene
        default: return .imageOnly
        }
    }

    var body: some View {
        GeometryReader { proxy in
            // La hauteur vient du rapport d'aspect posé sur le conteneur (ci-dessous) : la carte et son contenu
            // se mesurent à la MÊME largeur réelle — celle de la colonne, jamais celle de la fenêtre.
            let width = proxy.size.width
            let height = proxy.size.height
            ZStack(alignment: .bottom) {
                background(width: width, height: height)
                bottomOverlay
                reelGlyph
                soundButtonOverlay
            }
            .frame(width: width, height: height)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lgPlus, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.lgPlus, style: .continuous))
            .onTapGesture { onTapMedia() }
            .accessibilityAction(named: Text(String(localized: "a11y.post.media.open.hint", bundle: .main))) { onTapMedia() }
        }
        .aspectRatio(reelCardAspectRatio(mediaWidth: media?.width, mediaHeight: media?.height), contentMode: .fit)
        .reportReelFrame(id: post.id, kind: kind)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "feed.reel.card.a11y", defaultValue: "Réel de \(displayAuthor)", bundle: .main))
        .onReceive(ReelFeedSoundIntent.shared.$audioTrackPresence) { soundTrackPresence = $0 }
        .publicationViewersSheet(isPresented: $showViewersSheet, post: post) { viewer in openViewer(viewer) }
        .fullScreenCover(item: $reelCardFullscreenPlace) { item in
            LocationFullscreenView(
                latitude: item.place.latitude,
                longitude: item.place.longitude,
                placeName: item.place.name,
                address: item.place.address,
                accentColor: accentHex,
                senderName: displayAuthor
            ).closesForConversationOpening(.place)
        }
        .mediaSaveFlow(mediaSaveCoordinator)
    }


    // MARK: - Background média (aspect-fill)

    @ViewBuilder
    private func background(width: CGFloat, height: CGFloat) -> some View {
        switch kind {
        case .video:
            if let media {
                ReelFeedVideoSurface(media: media, isActive: isActive, playbackTarget: SocialTarget(kind: .reel, id: post.id), isEngineOwned: $isEngineOwned, isSoundAudible: $isSoundAudible)
                    .frame(width: width, height: height)
                    .clipped()
            } else {
                Color(hex: accentHex).opacity(MeeshyOpacity.strong)
            }
        case .audio:
            // Un réel audio avec image de couverture montre sa couverture ; le
            // dégradé animé n'est le repli que lorsqu'il n'y a aucun visuel.
            if let cover = audioCover {
                ProgressiveCachedImage(
                    thumbHash: cover.thumbHash,
                    thumbnailUrl: cover.thumbnailUrl,
                    fullUrl: cover.url,
                    autoLoad: true
                ) {
                    Color(hex: cover.thumbnailColor)
                        .shimmer()
                }
                .aspectRatio(contentMode: .fill)
                .frame(width: width, height: height)
                .clipped()
            } else {
                ReelAudioBackdrop(accentHex: accentHex, isActive: isActive)
            }
        // Un réel composé dont le seul fichier est un son montre sa SCÈNE
        // (#9737) : le spectre est le visuel du réel audio SANS scène, jamais
        // celui d'un son de fond.
        case .scene:
            if let document = soundSceneDocument {
                ReelCardSceneBackdrop(
                    post: post,
                    document: document,
                    isActive: isActive,
                    accentColor: accentHex,
                    preferredContentLanguages: ReaderPrism.resolve(for: AuthManager.shared.currentUser)
                )
                .equatable()
                .frame(width: width, height: height)
                .clipped()
            } else {
                Color(hex: accentHex).opacity(MeeshyOpacity.strong)
            }
        case .imageOnly:
            if let media, media.thumbnailUrl != nil || media.url != nil || media.thumbHash != nil {
                FeedMediaImage(media: media, pointSize: max(width, height))
                .frame(width: width, height: height)
                .clipped()
            } else {
                Color(hex: accentHex).opacity(MeeshyOpacity.strong)
            }
        }
    }

    // MARK: - Logo Réel (coin haut-droit) — menu « … » (parité avec le rail bas)

    /// Second point d'accès au menu « … » (même contenu que `moreOptionsMenu`,
    /// factorisé via `moreOptionsMenuContent`) — remplace l'ancien bouton
    /// mono-action « ouvrir le détail » : cette action vit maintenant en tête
    /// du menu (« Ouvrir »).
    private var reelGlyph: some View {
        VStack {
            HStack {
                Spacer()
                Menu {
                    moreOptionsMenuContent
                } label: {
                    // **Le glyphe suit la luminance du réel** (#6693) : blanc d'office sur
                    // un verre qui prend la couleur du média, il tombait à 1,45:1 sur une
                    // mire cyan. Le schéma se pose sur le LIBELLÉ — posé sur le `Menu`, il
                    // habillerait aussi sa feuille.
                    Image(systemName: "ellipsis")
                        .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .bold))
                        .glassControlForeground()
                        .padding(MeeshySpacing.sm)
                        .background(Circle().fill(.ultraThinMaterial))
                        .overlay(Circle().stroke(Color.white.opacity(MeeshyOpacity.medium), lineWidth: 1))
                        .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 3, y: 1)
                        .contentShape(Circle())
                        .mediaChromeTinted()
                }
                .padding(MeeshySpacing.smPlus)
                .accessibilityLabel(String(localized: "feed.post.more_options", defaultValue: "Plus d'options", bundle: .main))
                .accessibilityHint(String(localized: "feed.post.more_options.hint", defaultValue: "Ouvre le menu des actions", bundle: .main))
            }
            Spacer()
        }
        .mediaChromeScheme(for: .feedCard(post))
    }

    // MARK: - Bouton de son (coin haut-gauche — seul coin libre, S2)
    //
    // Aucun Button englobant sur cette carte (le ZStack porte un simple
    // `.onTapGesture` — voir body) : un Button gagne sur un onTapGesture
    // parent (même mécanique que `likeButton`/`reelButton` ci-dessous),
    // insertion directe dans le ZStack.
    @ViewBuilder
    private var soundButtonOverlay: some View {
        if ReelFeedSoundButtonPolicy.showsSoundButton(isActive: isActive, isEngineOwned: isEngineOwned, hasAudioTrack: hasAudioTrack) {
            VStack {
                HStack {
                    ReelFeedSoundButton(isSoundAudible: isSoundAudible) {
                        ReelFeedSoundIntent.shared.toggleSound()
                        HapticFeedback.light()
                    }
                    .padding(MeeshySpacing.smPlus)
                    Spacer()
                }
                Spacer()
            }
        }
    }

    // MARK: - Overlay bas (scrim + auteur + texte + boutons)

    private var bottomOverlay: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            Spacer()
            if repostedReel != nil {
                Label(String(localized: "feed.reel.republished.by", defaultValue: "Republié par \(post.author)", bundle: .main),
                      systemImage: "arrow.2.squarepath")
                    .font(.caption.weight(.semibold))
                    .foregroundColor(.white.opacity(MeeshyOpacity.intense))
                    .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
            }
            authorRow
            // Le son de fond, sur SA ligne sous l'auteur (#9677) — la même
            // annonce que la carte de post et le lecteur de réels. Un réel
            // republié joue (et annonce) le son de l'original.
            BackgroundSoundBadge(
                announcement: BackgroundSoundBadge.announcement(for: post.storyEffects ?? repostedReel?.storyEffects),
                accentHex: BackgroundSoundBadge.overMediaAccentHex
            )
            .equatable()
            .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
            if !displayCaption.isEmpty {
                // Fond TOUJOURS sombre (vidéo + scrim noir) : on épingle les
                // variantes `isDark: true` au lieu de suivre le thème de l'app —
                // les variantes light (indigo600/800) seraient illisibles ici.
                MessageTextRenderer.render(displayCaption,
                    fontSize: 15,
                    color: .white,
                    mentionColor: MeeshyColors.mentionColor(isDark: true),
                    hashtagColor: MeeshyColors.hashtagColor(isDark: true),
                    accentColor: .white,
                    usesRelativeFont: true,
                    trackedLinks: post.trackedLinkMap,
                    validUsernames: post.validMentionUsernames
                )
                    .tint(.white)
                    .lineLimit(2)
                    .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
            }
            // Indicateur de position type sticker —
            // cliquable, il gagne sur le tap-média de la carte (Button >
            // onTapGesture). Même pill que story/feed/player.
            if let place = post.location {
                FeedPostLocationSticker(place: place) {
                    reelCardFullscreenPlace = BubbleFullscreenPlace(place: place)
                }
            }
            actionsRow
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: [.clear, .black.opacity(MeeshyOpacity.strong)],
                startPoint: .top, endPoint: .bottom
            )
        )
    }

    /// True when the signed-in user authored this post — gates the private
    /// impression (reach) badge shown only to the author.
    private var isAuthor: Bool {
        guard let me = AuthManager.shared.currentUser?.id else { return false }
        return me == post.authorId
    }

    private var displayUsername: String? { repostedReel?.authorUsername ?? post.authorUsername }

    private func openViewer(_ viewer: StoryViewerItem) {
        guard let onOpenViewer else {
            onTapAuthor?(viewer.id)
            return
        }
        onOpenViewer(viewer)
    }

    /// L'auteur : un bouton s'il mène à une fiche, sinon une simple identité (loi 4).
    @ViewBuilder
    private var authorRow: some View {
        if let onTapAuthor {
            Button { onTapAuthor(ReelAuthorAttribution.authorId(of: post)) } label: { authorIdentity }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "feed.reel.author.a11y", defaultValue: "Profil de \(displayAuthor)", bundle: .main))
        } else {
            authorIdentity.accessibilityElement(children: .combine)
        }
    }

    private var authorIdentity: some View {
        HStack(spacing: MeeshySpacing.sm) {
            LivePresence { MeeshyAvatar(
                name: displayAuthor,
                context: .custom(34),
                accentColor: displayAuthorColor,
                avatarURL: displayAvatarURL,
                presenceState: PresenceManager.shared.knownPresenceState(for: repostedReel?.authorId ?? post.authorId),
                ring: repostedReel == nil ? post.authorRing : repostedReel?.authorRing
            ) }
            VStack(alignment: .leading, spacing: 1) {
                Text(displayAuthor)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.white)
                authorMetaLine
            }
            // Une ombre pour le BLOC, pas une par texte et par icône (#9702) :
            // posée sur un conteneur, `.shadow` se répète sur chaque feuille,
            // et chaque passe se recompose au-dessus de la vidéo qui joue.
            // Les feuilles ne se chevauchent pas : le rendu est le même.
            .compositingGroup()
            .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
        }
    }

    /// Username, then (AUTHOR ONLY) the reach analytics — impressions then views,
    /// separated by middle dots: "@pseudo · 📊 1.2k · 👁 3.4k".
    @ViewBuilder
    private var authorMetaLine: some View {
        HStack(spacing: MeeshySpacing.xs) {
            if let u = displayUsername, !u.isEmpty {
                Text("@\(u)").font(.caption).foregroundStyle(Color.white.opacity(MeeshyOpacity.heavy))
            }
            if isAuthor {
                if displayUsername?.isEmpty == false { metaDot }
                metricInline(icon: "chart.bar.fill", count: post.impressionCount,
                             a11yLabel: String(localized: "feed.reel.impressions", defaultValue: "Impressions", bundle: .main))
                metaDot
                metricInline(icon: "eye.fill", count: post.viewCount,
                             a11yLabel: String(localized: "feed.reel.views", defaultValue: "Vues", bundle: .main))
            }
        }
    }

    private var metaDot: some View {
        MetaSeparator().font(.caption).foregroundStyle(Color.white.opacity(MeeshyOpacity.strong))
    }

    private func metricInline(icon: String, count: Int, a11yLabel: String) -> some View {
        ReachMetricLabel(
            icon: icon,
            count: count,
            label: a11yLabel,
            tint: .white.opacity(MeeshyOpacity.intense),
            iconFont: MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold)
        )
    }

    private var actionsRow: some View {
        PublishedPostActionsRow(postId: post.id) {
            likeButton
            Spacer()
            reelButton(outline: "bubble.right", filled: "bubble.right.fill",
                       tint: .white,
                       count: post.commentCount,
                       label: String(localized: "feed.post.comments_count", defaultValue: "\(post.commentCount) commentaires", bundle: .main),
                       hint: String(localized: "a11y.feed.reel.comments.hint", defaultValue: "Ouvre les commentaires du réel", bundle: .main)) { onComment(post.id) }
            Spacer()
            reelButton(outline: "arrow.2.squarepath", filled: "arrow.2.squarepath",
                       tint: isReposted ? MeeshyColors.success : .white,
                       count: displayRepostCount,
                       label: String(localized: "feed.post.repost", defaultValue: "Repartager", bundle: .main),
                       hint: String(localized: "a11y.feed.post.repost.hint", defaultValue: "Repartage ou cite cette publication", bundle: .main),
                       participated: isReposted) { showRepostOptions = true }
                .modifier(RepostChoiceDialog(
                    isPresented: $showRepostOptions,
                    onRepost: { onRepost(post.id) },
                    onQuote: onQuote.map { quote in { quote(post.id) } }
                ))
            Spacer()
            reelButton(outline: "bookmark", filled: "bookmark.fill",
                       tint: isBookmarked ? MeeshyColors.warning : .white,
                       count: displayBookmarkCount,
                       label: String(localized: "feed.post.save", defaultValue: "Enregistrer", bundle: .main),
                       hint: String(localized: "a11y.feed.post.save.hint", defaultValue: "Enregistre la publication dans vos favoris", bundle: .main),
                       participated: isBookmarked) { onBookmark(post.id) }
            // « Imager » en accès direct (#16676), dernière action de la rangée
            // comme sur la carte d'un post : la même action que l'entrée du menu.
            if let imagerAction {
                Spacer()
                ImagerWandButton(
                    hint: String(localized: "feed.post.imager.hint", defaultValue: "Fait de cette publication une carte image.", bundle: .main),
                    glyphSize: 18,
                    tint: .white,
                    action: imagerAction,
                    quick: imagerQuickAction
                )
                .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
            }
            // Partager et le menu « … » restent disponibles via `reelGlyph`
            // (coin haut-droit) — un seul trigger, pas de doublon en bas.
        }
    }

    private var imagerAction: (() -> Void)? {
        PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator)
    }

    /// L'appui long de la baguette offre « Export rapide » quand un format par
    /// défaut est choisi, comme sur la carte d'un post.
    private var imagerQuickAction: (() -> Void)? {
        MessageCardExportMenu.hasDefaultFormat
            ? PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator, quick: true)
            : nil
    }

    /// Contenu partagé du menu « … » — déclenché uniquement par `reelGlyph`
    /// (glyphe coin haut-droit), seul trigger de la carte.
    @ViewBuilder
    private var moreOptionsMenuContent: some View {
        Button {
            onTapGlyph()
            HapticFeedback.light()
        } label: {
            Label(String(localized: "feed.post.open", defaultValue: "Ouvrir", bundle: .main), systemImage: "arrow.up.right.square")
        }
        Button {
            UIPasteboard.general.string = post.content
            HapticFeedback.success()
        } label: {
            Label(String(localized: "feed.post.copy_text", defaultValue: "Copier le texte", bundle: .main), systemImage: "doc.on.doc")
        }
        // Encore dans la file (#15123) : rien de ce qui suit n'existe côté
        // serveur — même règle que `FeedPostOnlineMenuItems`.
        if !PendingPublicationMarker.isPending(postId: post.id) {
            Button {
                onShare(post.id)
                HapticFeedback.light()
            } label: {
                Label(String(localized: "feed.post.send", defaultValue: "Envoyer", bundle: .main), systemImage: "paperplane")
            }
            if canSaveMedia {
                Button {
                    requestSaveMedia()
                } label: {
                    Label(String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main), systemImage: "arrow.down.to.line")
                }
            }
            KernelKeepMenuButton(action: PostSaveAction.keepInKernelAction(for: post, coordinator: mediaSaveCoordinator))
            ImagerMenuButton(action: PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator))
            if PublicationViewersAccess.mayList(postType: post.type, isAuthor: isAuthor, viewerRole: AuthManager.shared.currentUser?.role) {
                PublicationViewersMenuButton { showViewersSheet = true }
            }
            if let onPin {
                Button {
                    onPin(post.id)
                    HapticFeedback.light()
                } label: {
                    Label(String(localized: "feed.post.pin", defaultValue: "Épingler", bundle: .main), systemImage: "pin")
                }
            }
            if let onEdit {
                Button {
                    onEdit(post)
                    HapticFeedback.light()
                } label: {
                    Label(String(localized: "feed.post.edit", defaultValue: "Modifier", bundle: .main), systemImage: "pencil")
                }
            }
        }
        if let onToggleComments {
            CommentSettingsMenuItem(commentsDisabled: post.commentsDisabled) { onToggleComments(post.id) }
        }
        PublicationDestructiveMenuItems(postId: post.id, onDelete: onDelete, onRemove: onRemove)
        if let onReport {
            Divider()
            Button(role: .destructive) {
                onReport(post.id)
                HapticFeedback.medium()
            } label: {
                Label(String(localized: "feed.post.report", defaultValue: "Signaler", bundle: .main), systemImage: "exclamationmark.triangle")
            }
        }
    }

    /// « Sauvegarder » un réel (#9681) — la règle UNIQUE `PostSaveRoute` décide :
    /// scène rendue comme une story, ou fichier brut d'un réel de médias simple.
    private func requestSaveMedia() {
        PostSaveAction.perform(post, coordinator: mediaSaveCoordinator)
    }

    private var canSaveMedia: Bool {
        PostSaveAction.route(for: post, coordinator: mediaSaveCoordinator) != .unavailable
    }

    /// Action glyph that gains an accent-colour BORDER on the glyph itself when
    /// the current user has participated (liked / reposted / bookmarked) — the
    /// outline symbol overlaid in the post accent traces the glyph edge. Never a
    /// circle around it.
    ///
    /// Délègue à `EngagementGlyph` (MeeshyUI) : ce composant vivait ici en
    /// `private func` et en trois copies inline dans `FeedPostCard`, ce qui
    /// explique qu'il soit resté absent de toutes les autres surfaces.
    private func actionGlyph(outline: String, filled: String, tint: Color, participated: Bool) -> some View {
        EngagementGlyph(
            outline: outline,
            filled: filled,
            participated: participated,
            accentHex: accentHex,
            activeTint: tint,
            // Fond MÉDIA : le repos est blanc, et l'ombre porte la lisibilité
            // par-dessus la vidéo.
            inactiveTint: .white,
            size: 18,
            shadowed: true
        )
    }

    // Bouton like dédié : cœur plein dès qu'il y a des likes (rouge si moi, blanc
    // sinon). Quand j'ai liké, un contour couleur d'accent borde le glyph cœur.
    private var likeButton: some View {
        Button {
            onLike(post.id)
            HapticFeedback.light()
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                actionGlyph(outline: "heart", filled: "heart.fill", tint: MeeshyColors.error, participated: isLiked)
                if displayLikeCount > 0 {
                    Text("\(displayLikeCount)")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Color.white)
                        .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
                }
            }
        }
        // Cible tactile 44×44 (HIG) : le glyphe fait 18 pt et la zone de hit se
        // limitait au tracé — un tap à côté n'était pas absorbé par le Button et
        // descendait au `.onTapGesture` du ZStack parent (`onTapMedia`), qui
        // ouvrait le viewer / fermait la feuille de profil. Même correctif que
        // les 5 boutons de `FeedPostCard.actionsBar`.
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "a11y.feed.post.like", defaultValue: "Aimer", bundle: .main))
        .accessibilityValue(PostStatAccessibility.likesLabel(displayLikeCount))
        .accessibilityAddTraits(isLiked ? .isSelected : [])
    }

    private func reelButton(outline: String, filled: String, tint: Color, count: Int, label: String, hint: String? = nil, participated: Bool = false, action: @escaping () -> Void) -> some View {
        Button {
            action()
            HapticFeedback.light()
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                actionGlyph(outline: outline, filled: filled, tint: tint, participated: participated)
                if count > 0 {
                    Text("\(count)").font(.footnote.weight(.medium))
                        .foregroundStyle(Color.white)
                        .shadow(color: .black.opacity(0.4), radius: 2, y: 1)
                }
            }
        }
        // Cible tactile 44×44 (HIG) — même correctif que `likeButton` ci-dessus :
        // sans elle, un tap approximatif tombait dans le geste parent.
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint(hint ?? "")
        .accessibilityAddTraits(participated ? .isSelected : [])
    }
}

/// **À qui revient un réel affiché** (#18690) : un réel republié sans média propre montre
/// celui qu'il reprend — sa légende, son auteur. Une seule règle pour la carte et ses hôtes.
enum ReelAuthorAttribution {
    static func reposted(in post: FeedPost) -> RepostContent? {
        guard post.media.isEmpty, let reposted = post.repost, !reposted.media.isEmpty else { return nil }
        return reposted
    }

    static func authorId(of post: FeedPost) -> String {
        reposted(in: post)?.authorId ?? post.authorId
    }
}
