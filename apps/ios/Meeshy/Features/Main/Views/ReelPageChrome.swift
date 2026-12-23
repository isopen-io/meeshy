import SwiftUI
import AVKit
import MeeshySDK
import MeeshyUI

// Extrait de `ReelsPlayerView.swift` (#7625) : l'hôte dépassait le budget de
// 1 200 lignes et le préchauffage du pager devait y entrer. Le CHROME d'une
// page de réel — rangée méta, barre de lecture, poster.

// MARK: - Reel Language Flags (Prisme Linguistique)

/// Meta row for a reel — mirrors the conversation message-bubble footer
/// (`BubbleFooter.metaLeading`): the timestamp, then the translate toggle
/// (`🌐`, stable position), then the available-language flag pills. Tapping a
/// flag reads that language; the active one is underlined in its language color.
/// The translate toggle flips between the viewer's preferred translation and the
/// original. (Per-language is a LOCAL switch over the post's pre-loaded
/// translations — iOS has no on-demand post-translation request path.)
struct ReelMetaRow: View {
    let timestamp: String
    let originalLanguage: String?
    let translationLanguages: [String]
    let selectedLanguage: String?
    var onSelectLanguage: (String) -> Void

    /// Deduped, ordered (original first), capped at 4 to stay discreet.
    private var codes: [String] {
        var seen = Set<String>()
        var ordered: [String] = []
        func add(_ raw: String?) {
            guard let code = raw, !code.isEmpty, !seen.contains(code.lowercased()) else { return }
            seen.insert(code.lowercased())
            ordered.append(code)
        }
        add(originalLanguage)
        translationLanguages.sorted().forEach { add($0) }
        return Array(ordered.prefix(4))
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Text(timestamp)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                .foregroundColor(MeeshyColors.mediaChromeTertiary)

            if !codes.isEmpty {
                // Translation flags only (the translate toggle is disabled for now):
                // tap a flag to read that language; the active one is underlined.
                HStack(spacing: MeeshySpacing.xsPlus) {
                    ForEach(codes, id: \.self) { code in
                        // Registre `.overlay` : la rangée flotte au-dessus de la
                        // vidéo, dont le tap pilote la lecture. Des cibles de
                        // 44 pt y prendraient une bande de 44 pt au geste de
                        // lecture — 32 pt suffisent et restent au-dessus des
                        // ~16 pt que servait la puce d'origine.
                        LanguageFlagChip(
                            code: code,
                            isActive: selectedLanguage?.lowercased() == code.lowercased(),
                            metrics: .overlay
                        ) {
                            onSelectLanguage(code)
                        }
                    }
                }
            }
        }
        // Une ombre pour la rangée, pas une par horodatage, drapeau et
        // soulignement (#9702) : au-dessus d'une vidéo qui joue, chaque passe
        // se recompose à chaque image. Les feuilles ne se chevauchent pas.
        .compositingGroup()
        .shadow(color: .black.opacity(0.4), radius: 3, y: 1)
    }
}

// MARK: - Reel Scrub Bar

/// Le dessin de la barre du réel vidéo, pur : celui de la barre de scène
/// (`SceneScrubTrack`, #7878) — fine et sans poignée au repos, épaissie avec sa
/// poignée sous le doigt. Même lecteur, même geste, un seul dessin (#25461).
struct ReelScrubLook: Equatable {
    static let restThickness: CGFloat = 4
    static var thumbSize: CGFloat { SceneScrubTrack.thumbSize }

    let isSeeking: Bool

    var thickness: CGFloat { isSeeking ? SceneScrubTrack.activeThickness : Self.restThickness }
    var showsThumb: Bool { isSeeking }

    /// Le bord de début de la poignée, centrée sur la part jouée et gardée
    /// dans la piste.
    static func thumbOffset(progress: Double, width: CGFloat) -> CGFloat {
        let filled = width * CGFloat(progress)
        return min(max(filled - thumbSize / 2, 0), max(0, width - thumbSize))
    }
}

/// Draggable seek bar for the active reel video — Instagram-reels style: just
/// the track, no time numbers. Bound to the shared engine's
/// `currentTime` / `duration`; dragging seeks anywhere in the clip via
/// `seek(to:)`. GeometryReader + a horizontal-only drag (`ReelScrubAxis`,
/// #10354): the vertical pager keeps every vertical swipe. Drawn like the
/// scene's bar (`ReelScrubLook`); VoiceOver steps it by 10 %, like the scene.
///
/// App-side (not an SDK atom): it is bound to the `SharedAVPlayerManager`
/// singleton and placed by a product decision (reels-only, no skip, no
/// tap-zones — the user explicitly chose the draggable bar only).
struct ReelScrubBar: View {
    @ObservedObject var manager: SharedAVPlayerManager
    let accentColor: String

    @State private var isSeeking = false
    @State private var seekFraction: Double = 0

    private var accent: Color { Color(hex: accentColor) }

    /// Le doigt d'abord ; sinon la part jouée de l'élément EN COURS, lue sur
    /// le lecteur (`liveProgress`, loi `PlaybackProgressLaw`) : au tour de
    /// boucle elle repart de zéro avec l'image (#10555).
    private var progress: Double {
        isSeeking ? seekFraction : manager.liveProgress()
    }

    var body: some View {
        // Rafraîchie par l'affichage tant que le réel joue : `currentTime`
        // n'est publié que 2 à 5 fois par seconde, et la barre avançait par
        // à-coups. En pause ou sous le doigt, plus aucun tick.
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: !manager.isPlaying || isSeeking)) { _ in
            track
        }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(String(localized: "reels.scrub", defaultValue: "Avancer ou reculer", bundle: .main))
            // No on-screen time numbers (Instagram-reels style), but VoiceOver
            // still announces playback position as a percentage.
            .accessibilityValue(LocalizedNumber.percent(Int((progress * 100).rounded())))
            .accessibilityAdjustableAction { direction in
                guard manager.duration > 0 else { return }
                let target = SceneScrubState.adjusted(manager.liveProgress(), direction: direction)
                manager.seek(to: target * manager.duration)
            }
    }

    private var track: some View {
        GeometryReader { geo in
            let look = ReelScrubLook(isSeeking: isSeeking)
            let filledWidth = geo.size.width * CGFloat(progress)

            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(MeeshyOpacity.medium)).frame(height: look.thickness)
                Capsule().fill(accent).frame(width: max(0, filledWidth), height: look.thickness)
                Circle().fill(MeeshyColors.mediaChromeForeground)
                    .frame(width: ReelScrubLook.thumbSize, height: ReelScrubLook.thumbSize)
                    .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 3, y: 1)
                    .offset(x: ReelScrubLook.thumbOffset(progress: progress, width: geo.size.width))
                    .opacity(look.showsThumb ? 1 : 0)
                    .scaleEffect(look.showsThumb ? 1 : 0.4)
            }
            // 32pt target. Le glissement ne revendique que l'axe HORIZONTAL
            // (`ReelScrubAxis`, #10354) : un balayage vertical parti de la
            // barre fait défiler le pager au lieu d'être avalé par elle.
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .simultaneousGesture(
                DragGesture(minimumDistance: ReelScrubAxis.minimumDistance)
                    .onChanged { value in
                        guard manager.duration > 0,
                              ReelScrubAxis.claims(translation: value.translation, alreadySeeking: isSeeking)
                        else { return }
                        isSeeking = true
                        seekFraction = max(0, min(1, value.location.x / geo.size.width))
                    }
                    .onEnded { value in
                        // ALWAYS clear the seeking flag, even on the early
                        // duration==0 bail. A drag whose `onEnded` leaves
                        // `isSeeking` stuck `true` would freeze `progress` on
                        // the stale `seekFraction` forever — the scrub would
                        // stop tracking playback and seeks would die (the
                        // "scrub dead after a play-through" failure mode).
                        let wasSeeking = isSeeking
                        defer { isSeeking = false; seekFraction = 0 }
                        guard manager.duration > 0, wasSeeking else { return }
                        let fraction = max(0, min(1, value.location.x / geo.size.width))
                        manager.seek(to: fraction * manager.duration)
                    }
            )
        }
        .frame(height: 32)
        .meeshyMotion(.rise, value: isSeeking)
    }
}

// MARK: - Reel Poster

/// Edge-to-edge progressive image used as the video poster. Falls back to a
/// tinted fill while loading. (Image reels now use `ReelImageCell`, which fits
/// the image over a blurred backdrop rather than cropping it full-bleed.)
/// `internal` (not `private`) so the feed-card surface (`ReelFeedVideoSurface`)
/// can reuse it as the muted-video poster.
struct ReelPoster: View, Equatable {
    let thumbHash: String?
    let url: String?
    let color: String
    /// `.fill` (default) crops edge-to-edge for the feed card. The fullscreen
    /// viewer passes `.fit` so the poster matches the `.resizeAspect` video it
    /// sits under — same framing during the poster→first-frame handoff.
    var contentMode: ContentMode = .fill

    var body: some View {
        ProgressiveCachedImage(
            thumbHash: thumbHash,
            thumbnailUrl: url,
            fullUrl: url,
            autoLoad: true
        ) {
            Color(hex: color).shimmer()
        }
        .aspectRatio(contentMode: contentMode)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .ignoresSafeArea()
    }
}
