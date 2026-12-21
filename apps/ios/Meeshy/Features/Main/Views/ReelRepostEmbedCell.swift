import SwiftUI
import MeeshySDK
import MeeshyUI

/// Renders a feed POST that reposts a REEL as a compact, full-width "cited
/// post" card — a short media strip (reel logo + centered music glyph for an
/// audio reel, or a cropped poster for a video reel) followed by the original
/// author, caption and engagement counts. Mirrors the visual language of the
/// generic `repostView` (cited posts) instead of a tall 9:16 portrait that
/// filled most of the feed.
///
/// Used by `FeedPostCard` when `post.type == "POST"` AND `post.repost?.type == "REEL"`.
/// Tap forwards to `onTap` (→ reel detail page).
///
/// Leaf view: reads `ThemeManager.shared` directly and takes value inputs only
/// (no `@ObservedObject` on global singletons) so the feed list stays cheap to
/// re-render.
struct ReelRepostEmbedCell: View {
    let post: FeedPost
    /// Drives the inline muted autoplay surface for a video reel. Elected by
    /// `ReelFeedAutoplayCoordinator` and threaded in by `ReelRepostEmbedContainer`
    /// — keyed on this card's CONTAINING post id (`reelCellId`), never the reposted
    /// reel id, so a reel shown natively AND as a repost elects exactly one surface.
    var isActive: Bool = false
    var onTap: (() -> Void)? = nil

    private var theme: ThemeManager { ThemeManager.shared }

    // MARK: - Bouton de son du fil (S2, exigence produit 2026-08-22)
    //
    // Miroir @State + `.onReceive` (même discipline que `ReelFeedVideoSurface`)
    // — jamais `@ObservedObject` sur le store de session dans une feuille de
    // liste.
    /// Reporté par `ReelFeedVideoSurface` : vrai seulement quand CETTE cellule
    /// possède réellement le moteur partagé (D3) — jamais dérivé localement.
    @State private var isEngineOwned = false
    /// Reporté par `ReelFeedVideoSurface` : vérité du lecteur RÉEL
    /// (`!effectiveMuted`) — remplace un ancien miroir de
    /// `ReelFeedSoundIntent.isSoundOn` seul, qui pouvait mentir (DoD S2
    /// rejet, constat majeur #2 : voir doc sur `ReelFeedVideoSurface
    /// .isSoundAudible`).
    @State private var isSoundAudible = false
    @State private var soundTrackPresence: [String: Bool] = ReelFeedSoundIntent.shared.audioTrackPresence

    /// Election identity reported to `ReelFeedAutoplayCoordinator`: the CONTAINING
    /// (reposter's) post id. NEVER `post.repost?.id` (the reposted reel id) — if a
    /// reel appears both as a native reel card and inside this repost cell, keying
    /// on the reel id would make BOTH surfaces bind the single shared player.
    var reelCellId: String { post.id }

    /// The reposted reel's primary media when it is a VIDEO — the only case that
    /// mounts the autoplay surface. `nil` for audio-only / media-less reels (which
    /// keep the tinted music backdrop) or non-reel reposts. Pure; unit-tested.
    static func reelVideoMedia(for repost: RepostContent) -> FeedMedia? {
        guard let media = repost.primaryReelMedia, media.type == .video else { return nil }
        return media
    }

    /// VoiceOver label for the reposted-reel card. The card is a single tap
    /// target (`.accessibilityElement(children: .ignore)`), so the reel caption
    /// and like count — both read by a sighted user but otherwise swallowed by
    /// `.ignore` — are folded into the label here (WCAG 1.3.1, doctrine 207i).
    /// Reuses the two existing keys (`feed.reel.repost.by`, `feed.reel.repost.likes`)
    /// so no new i18n strings are introduced. Pure; unit-tested.
    static func reelCardAccessibilityLabel(for repost: RepostContent) -> String {
        var parts = [String(localized: "feed.reel.repost.by", defaultValue: "Réel de \(repost.author)", bundle: .main)]
        if !repost.displayContent.isEmpty { parts.append(repost.displayContent) }
        parts.append(String(localized: "feed.reel.repost.likes", defaultValue: "\(repost.likes) j'aime", bundle: .main))
        return parts.joined(separator: ". ")
    }

    private func reelKind(_ repost: RepostContent) -> ReelMediaKind {
        switch repost.primaryReelMedia?.type {
        case .video: return .video
        case .audio: return .audio
        default: return .imageOnly
        }
    }

    /// Short media-strip height. Tall enough to read the reel badge + the
    /// centered music glyph (audio) or a cropped poster band (video), short
    /// enough that the card stays compact — the caption drives the rest of the
    /// height, exactly like a cited post.
    private let stripHeight: CGFloat = 116

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            attributionHeader

            // The re-poster's own added text (quote). The reel's caption is
            // shown inside the card, not here.
            if !post.content.isEmpty {
                Text(post.displayContent)
                    .font(.body)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let repost = post.repost {
                Button {
                    onTap?()
                } label: {
                    reelCard(repost)
                }
                .buttonStyle(ElasticPressButtonStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Self.reelCardAccessibilityLabel(for: repost))
                .accessibilityHint(String(localized: "feed.reel.repost.hint", defaultValue: "Appuyez deux fois pour ouvrir le réel", bundle: .main))
                .accessibilityAddTraits(.isButton)
                // HISSÉ hors du label: ci-dessus (S2) — un Button imbriqué dans le
                // label: d'un Button est INERTE sous iOS. Posé APRÈS
                // .accessibilityElement(children: .ignore) : avant, il serait avalé
                // par l'élément d'accessibilité unique de la carte. Décalage
                // (padding) tenant compte du padding(12) de `reelCard` pour retomber
                // dans la bande `mediaStrip` (stripHeight).
                .overlay(alignment: .topLeading) {
                    soundButtonOverlay(repost)
                }
            }
        }
        .onReceive(ReelFeedSoundIntent.shared.$audioTrackPresence) { soundTrackPresence = $0 }
    }

    @ViewBuilder
    private func soundButtonOverlay(_ repost: RepostContent) -> some View {
        if let media = Self.reelVideoMedia(for: repost),
           ReelFeedSoundButtonPolicy.showsSoundButton(
               isActive: isActive,
               isEngineOwned: isEngineOwned,
               hasAudioTrack: soundTrackPresence[media.id] ?? false
           ) {
            ReelFeedSoundButton(isSoundAudible: isSoundAudible) {
                ReelFeedSoundIntent.shared.toggleSound()
            }
            .padding(.leading, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.xl)
        }
    }

    // MARK: - Attribution (single-level, mirrors StoryRepostEmbedCell)

    @ViewBuilder
    private var attributionHeader: some View {
        if let repost = post.repost {
            let handle = repost.authorUsername ?? repost.author
            Text(String(localized: "story.repost.from", defaultValue: "Repartagé depuis", bundle: .main) + " @\(handle)")
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.bottom, MeeshySpacing.xs)
        }
    }

    // MARK: - Reel card (full-width, content-height — mirrors FeedRepostQuoteCard)

    @ViewBuilder
    private func reelCard(_ repost: RepostContent) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            mediaStrip(repost)

            // Original author — son @pseudo est déjà dans l'en-tête
            // « Repartagé depuis @… » : la carte ne le redit pas (#25461).
            HStack(spacing: MeeshySpacing.sm) {
                LivePresence { MeeshyAvatar(
                    name: repost.author,
                    context: .postComment,
                    accentColor: repost.authorColor,
                    avatarURL: repost.authorAvatarURL,
                    presenceState: PresenceManager.shared.knownPresenceState(for: repost.authorId),
                    ring: repost.authorRing
                ) }
                Spacer(minLength: 0)
            }

            // Reel caption — drives the card height, like a cited post.
            if !repost.displayContent.isEmpty {
                // `validUsernames` vaut `nil` PAR DÉFAUT dans le renderer, et
                // `nil` veut dire « linkifier tout » : sans les références du
                // post source, chaque `@handle` du texte cité devenait un lien
                // mort. Le gateway les sert, le SDK les
                // décode ; il ne restait qu'à les passer ici.
                MessageTextRenderer.render(repost.displayContent, fontSize: 13, color: theme.textSecondary,
                                           validUsernames: repost.validMentionUsernames)
                    .lineLimit(4)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            statsRow(repost)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(MeeshySpacing.md)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.mode.isDark ? Color.white.opacity(MeeshyOpacity.faint) : Color.black.opacity(MeeshyOpacity.faint))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .stroke(theme.accentText(repost.authorColor).opacity(MeeshyOpacity.light), lineWidth: 1)
                )
        )
    }

    // MARK: - Media strip (short, full-width)

    /// Short full-width banner: poster (video/image) or tinted music backdrop
    /// (audio/media-less), with the reel badge top-right and a center play
    /// glyph for a video reel at rest. Cropped to a fixed short height so the card stays
    /// compact instead of a full 9:16 portrait.
    private func mediaStrip(_ repost: RepostContent) -> some View {
        let showsPlayBadge = ReelRepostPlayBadgeRule.shows(
            isVideo: repost.primaryReelMedia?.type == .video,
            isActive: isActive,
            isEngineOwned: isEngineOwned
        )
        return ZStack {
            poster(repost)
            // Le mouvement ne vise que le ▶ : la surface vidéo qui prend le
            // relais sous lui ne s'anime pas.
            ZStack {
                if showsPlayBadge {
                    centerPlayBadge
                        .transition(.opacity.combined(with: .scale(scale: 0.8)))
                }
            }
            .meeshyMotion(.rise, value: showsPlayBadge)
            reelBadge
        }
        .frame(maxWidth: .infinity)
        .frame(height: stripHeight)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
        // Publish this card's frame so the feed coordinator can elect it (keyed on
        // the containing post id — see `reelCellId`). Same `.global` aggregation as
        // the native `ReelFeedCard`, so native + repost cells compete in one election.
        .reportReelFrame(id: reelCellId, kind: reelKind(repost))
    }

    @ViewBuilder
    private func poster(_ repost: RepostContent) -> some View {
        if let videoMedia = Self.reelVideoMedia(for: repost) {
            // Video reel: inline MUTED autoplay surface routed through the single
            // `SharedAVPlayerManager` (no 2nd player), call-gated, force-muted (feed
            // policy). It renders its own poster beneath until the first frame, and
            // shows only the poster while inactive.
            ReelFeedVideoSurface(media: videoMedia, isActive: isActive, isEngineOwned: $isEngineOwned, isSoundAudible: $isSoundAudible)
                .aspectRatio(contentMode: .fill)
        } else if let media = repost.primaryReelMedia, media.type != .audio, posterURL(media) != nil {
            ProgressiveCachedImage(
                thumbHash: media.thumbHash,
                thumbnailUrl: media.thumbnailUrl,
                fullUrl: posterURL(media),
                autoLoad: true
            ) {
                Color(hex: media.thumbnailColor).shimmer()
            }
            .aspectRatio(contentMode: .fill)
        } else {
            // Audio-only or media-less reel: brand-tinted backdrop + music glyph.
            ZStack {
                Color(hex: repost.authorColor).opacity(MeeshyOpacity.strong)
                Image(systemName: "music.note")
                    // doctrine 86i — glyphe décoratif borné par la bande média de hauteur fixe (stripHeight)
                    .font(.system(size: 30, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(MeeshyOpacity.intense))
            }
        }
    }

    /// Le ▶ central d'une vidéo AU REPOS : déchargé dès que la vidéo joue en
    /// ligne (`ReelRepostPlayBadgeRule`, #25461) — sur une image qui bouge, il
    /// mentait.
    private var centerPlayBadge: some View {
        Image(systemName: "play.fill")
            // doctrine 86i — affordance décorative bornée par la bande média de hauteur fixe (stripHeight)
            .font(.system(size: 18, weight: .bold))
            .foregroundStyle(Color.white)
            .padding(MeeshySpacing.md)
            .meeshyGlass(in: Circle())
            .accessibilityHidden(true)
    }

    /// Reel badge (top-right) — the "logo Réel". Visual only; the whole card is
    /// the tap target.
    private var reelBadge: some View {
        VStack {
            HStack {
                Spacer()
                Image(systemName: "play.rectangle.on.rectangle.fill")
                    // doctrine 86i — badge décoratif borné par la bande média de hauteur fixe (stripHeight)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Color.white)
                    .padding(MeeshySpacing.xsPlus)
                    .meeshyGlass(in: Circle())
                    .padding(MeeshySpacing.sm)
            }
            Spacer()
        }
        .accessibilityHidden(true)
    }

    // MARK: - Stats (likes — shares count is not in the repost payload)

    private func statsRow(_ repost: RepostContent) -> some View {
        HStack(spacing: MeeshySpacing.lg) {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: "heart.fill")
                    .font(.caption2)
                    .accessibilityHidden(true)
                Text("\(repost.likes)")
                    .font(.caption.weight(.medium))
            }
            .foregroundColor(theme.accentText(repost.authorColor).opacity(MeeshyOpacity.intense))
            .accessibilityElement(children: .combine)
            .accessibilityLabel(String(localized: "feed.reel.repost.likes", defaultValue: "\(repost.likes) j'aime", bundle: .main))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - Helpers

    /// Poster (still) URL for the preview: a video's thumbnail, or an image's
    /// own URL falling back to its thumbnail.
    private func posterURL(_ media: FeedMedia) -> String? {
        media.type == .image ? (media.url ?? media.thumbnailUrl) : media.thumbnailUrl
    }
}

// MARK: - Le ▶ d'une vidéo au repos (#25461)

/// Le ▶ central dit « cette vidéo se lit » : il n'a de sens que tant qu'elle
/// ne joue pas. Élue ET moteur pris = elle joue en ligne : il est déchargé.
nonisolated enum ReelRepostPlayBadgeRule {
    static func shows(isVideo: Bool, isActive: Bool, isEngineOwned: Bool) -> Bool {
        isVideo && !(isActive && isEngineOwned)
    }
}

// MARK: - Equatable (leaf-cell short-circuit)

extension ReelRepostEmbedCell: Equatable {
    /// Re-render only when identity, the elected `isActive`, or the visible reel
    /// fields change — election churn from OTHER cells leaves this one untouched.
    nonisolated static func == (lhs: ReelRepostEmbedCell, rhs: ReelRepostEmbedCell) -> Bool {
        lhs.post.id == rhs.post.id
            && lhs.isActive == rhs.isActive
            && lhs.post.content == rhs.post.content
            && lhs.post.repost?.id == rhs.post.repost?.id
            && lhs.post.repost?.likes == rhs.post.repost?.likes
            && lhs.post.repost?.content == rhs.post.repost?.content
    }
}

// MARK: - Autoplay container

/// Observes the feed's `ReelFeedAutoplayCoordinator` and drives the embedded reel
/// cell's `isActive` from the CONTAINING post id (cell identity). Mirrors
/// `ReelFeedCardContainer`: the container observes the coordinator while the inner
/// `.equatable()` `ReelRepostEmbedCell` short-circuits, so an election change on a
/// different cell never re-renders this one.
struct ReelRepostEmbedContainer: View {
    @ObservedObject var coordinator: ReelFeedAutoplayCoordinator
    let post: FeedPost
    var onTap: (() -> Void)? = nil

    var body: some View {
        ReelRepostEmbedCell(
            post: post,
            isActive: coordinator.activeReelId == post.id,
            onTap: onTap
        )
        .equatable()
    }
}
