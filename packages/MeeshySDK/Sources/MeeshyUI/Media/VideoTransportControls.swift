import SwiftUI
import MeeshySDK
import AVKit

// MARK: - Shared Video Transport Controls
//
// Composant PUBLIC réutilisable des contrôles de transport vidéo. Piloté par
// `SharedAVPlayerManager` + une `ControlSet` + une couleur d'accent.
//
// Lifting Liquid Glass 2026-07-11 (spec docs/superpowers/specs/
// Video-player-liquid-glass-lifting-design.md) : centre
// ⏪10 · ▶︎/⏸ · ⏩10 en `.adaptiveGlass` dans un `AdaptiveGlassContainer`,
// et UNE seule barre capsule en bas (temps · scrubber · durée · mute ·
// AirPlay · menu ⋯). Le menu ⋯ regroupe vitesse / boucle / PiP — la
// répartition barre/menu est la fonction pure `TransportLayout`. Avant :
// 4 rangées empilées (mini-toolbar, seek, timecodes, chips vitesse).
//
// Utilisé par la galerie média conversation (`ConversationMediaGalleryView`)
// et par `_FullscreenOverlayControls` ; seul `_InlineOverlayControls`
// (variante compacte distincte) garde sa propre copie.
public struct VideoTransportControls: View {
    @ObservedObject private var manager: SharedAVPlayerManager
    private let accentColor: String
    private let requestedControls: MeeshyVideoPlayer.ControlSet
    /// Sous un bouclier de capture (#9574), ni PiP ni AirPlay.
    @Environment(\.isCaptureShielded) private var isCaptureShielded
    private var controls: MeeshyVideoPlayer.ControlSet {
        ProtectedPlaybackPolicy.of(isCaptureShielded: isCaptureShielded).permitted(requestedControls)
    }
    private let placement: TransportLayout.Placement
    private let centerOpacity: Double
    private let centerVisible: Bool
    private let railTone: FullscreenChromeTone
    private let menuTitle: String?

    /// `@GestureState` : un glissement interrompu (appel, geste système) se
    /// remet seul à `false` — en `@State`, la barre restait figée sur
    /// `seekValue` faute de `onEnded`.
    @GestureState private var isSeeking = false
    @State private var seekValue: Double = 0

    private let speeds: [PlaybackSpeed] = [.x1_0, .x1_25, .x1_5, .x1_75, .x2_0]

    /// `placement` par DÉFAUT `.stacked` : les quatre surfaces qui montaient
    /// cette vue avant #6162 n'ont pas changé d'une ligne, et c'est ce qui rend
    /// la séparation sûre — le plateau de lecture est le seul hôte qui la
    /// demande, et il la demande à voix haute.
    ///
    /// `centerOpacity` sert la seconde moitié de la directive porteur du
    /// 2026-09-12 — *« le bouton pause/play plus transparent au centre »*. Il
    /// s'applique à la couche CENTRALE seule : la bande du couloir n'a rien à
    /// laisser voir derrière elle.
    ///
    /// `centerVisible` (#9577) : l'hôte efface le bouton central une seconde
    /// après le début de la lecture (`FullscreenPlayPauseFade`). Effacé, il ne
    /// se voit ni ne se touche — mais VoiceOver le garde.
    ///
    /// `railTone` : la teinte des disques du gabarit `.rail` — `.adaptive` sur
    /// le plateau, `.onMedia` posés sur l'image.
    ///
    /// `menuTitle` : l'en-tête du menu (...) du rail — le nom du fichier, qui
    /// n'a rien à faire dans la barre haute mais reste atteignable.
    public init(
        manager: SharedAVPlayerManager,
        accentColor: String,
        controls: MeeshyVideoPlayer.ControlSet,
        placement: TransportLayout.Placement = .stacked,
        centerOpacity: Double = 1,
        centerVisible: Bool = true,
        railTone: FullscreenChromeTone = .adaptive,
        menuTitle: String? = nil
    ) {
        self.manager = manager
        self.accentColor = accentColor
        self.requestedControls = controls
        self.placement = placement
        self.centerOpacity = centerOpacity
        self.centerVisible = centerVisible
        self.railTone = railTone
        self.menuTitle = menuTitle
    }

    private var accent: Color { Color(hex: accentColor) }

    private var progress: Double {
        guard manager.duration > 0 else { return 0 }
        return isSeeking ? seekValue : manager.liveProgress()
    }

    private var hasBottomBar: Bool {
        TransportLayout.showsBar(placement: placement, controls: controls)
    }

    public var body: some View {
        Group {
            switch placement {
            case .stacked:
                VStack(spacing: 0) {
                    Spacer()
                    centerLayer
                    Spacer()
                    if hasBottomBar {
                        bottomBar.padding(.horizontal, MeeshySpacing.lg)
                    }
                }
            case .center:
                centerLayer
            case .corridor:
                if hasBottomBar { bottomBar }
            case .rail:
                if TransportLayout.showsRail(placement: placement, controls: controls) { railControls }
            }
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .preference(key: MediaScrubbingPreferenceKey.self, value: isSeeking)
    }

    /// Le `switch` ci-dessus dit QUEL conteneur ; `showsCenter` dit si la couche
    /// centrale existe. Deux questions, et c'est la seconde qu'une quatrième
    /// place poserait à nouveau — l'écrire dans le `switch` obligerait à la
    /// reposer là-bas, donc à la répondre deux fois.
    @ViewBuilder
    private var centerLayer: some View {
        if TransportLayout.showsCenter(placement: placement) {
            centerControls
                .opacity(centerVisible ? centerOpacity : 0)
                .allowsHitTesting(centerVisible)
                .accessibilityHidden(!centerVisible)
                .background { accessiblePlayPauseStandIn }
        }
    }

    /// **Le bouton effacé reste atteignable** (#9577, dimension 5). Une vue à
    /// opacité nulle sort de l'arbre d'accessibilité : sans ce relais, une
    /// personne qui navigue à VoiceOver perdrait la pause une seconde après
    /// avoir lancé la lecture, et n'aurait aucun toucher « sur le média » pour
    /// la ramener. Posé HORS de l'opacité, il porte le même libellé et la même
    /// action ; il n'existe pas quand le bouton est visible.
    @ViewBuilder
    private var accessiblePlayPauseStandIn: some View {
        if TransportLayout.keepsAccessiblePlayPause(centerVisible: centerVisible, controls: controls) {
            Color.clear
                .frame(width: 64, height: 64)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityLabel(playPauseLabel)
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { manager.togglePlayPause() }
        }
    }

    private var playPauseLabel: String {
        manager.isPlaying
            ? String(localized: "media.video.pause", defaultValue: "Pause", bundle: .module)
            : String(localized: "media.video.play", defaultValue: "Lire la vidéo", bundle: .module)
    }

    // MARK: - Centre (⏪10 · ▶︎/⏸ · ⏩10) — Liquid Glass

    private var centerControls: some View {
        AdaptiveGlassContainer(spacing: 32) {
            HStack(spacing: MeeshySpacing.xxxl) {
                if showsSkip { skipButton(systemName: "gobackward.10", seconds: -VideoSeekBarRule.skipStep) }
                if controls.contains(.playPause) { playPauseButton }
                if showsSkip { skipButton(systemName: "goforward.10", seconds: VideoSeekBarRule.skipStep) }
            }
        }
    }

    private var showsSkip: Bool {
        TransportLayout.showsSkip(placement: placement, controls: controls)
    }

    private func skipButton(systemName: String, seconds: Double) -> some View {
        Button {
            manager.skip(seconds: seconds)
            HapticFeedback.light()
        } label: {
            // Glyphe figé : contrôle circulaire de taille fixe (52pt).
            // Glass appliqué APRÈS le sizing (règle AdaptiveGlass).
            Image(systemName: systemName)
                .font(.system(size: MeeshyIconSize.xxl, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: 52, height: 52)
                .meeshyGlass(in: Circle(), isInteractive: true)
        }
        .accessibilityLabel(seconds < 0
            ? String(localized: "media.video.seek.backward", defaultValue: "Reculer de 10 secondes", bundle: .module)
            : String(localized: "media.video.seek.forward", defaultValue: "Avancer de 10 secondes", bundle: .module))
    }

    private var playPauseButton: some View {
        Button {
            manager.togglePlayPause()
            HapticFeedback.light()
        } label: {
            Image(systemName: manager.isPlaying ? "pause.fill" : "play.fill")
                .font(.system(size: MeeshyIconSize.xxxl, weight: .bold))
                .foregroundStyle(Color.white)
                .offset(x: manager.isPlaying ? 0 : 2)
                .adaptiveSymbolReplace(id: manager.isPlaying)
                .frame(width: 64, height: 64)
                .adaptiveGlassProminent(in: Circle(), tint: accent.opacity(MeeshyOpacity.intense))
        }
        .buttonStyle(PressableButtonStyle())
        .meeshyKeyShortcut(VideoTransportShortcuts.playPause)
        .accessibilityLabel(playPauseLabel)
    }

    // MARK: - Barre unique bas : temps · scrubber · durée · mute · airplay · ⋯

    private var bottomBar: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            if TransportLayout.showsElapsedTime(placement: placement, controls: controls) {
                timeLabel(isSeeking ? seekValue * manager.duration : manager.currentTime)
            }
            if controls.contains(.scrubber) {
                seekBar.background { seekShortcuts }
            }
            if TransportLayout.showsTotalDuration(placement: placement, controls: controls) {
                timeLabel(manager.duration)
            }
            if TransportLayout.showsBarItems(placement: placement) {
                ForEach(TransportLayout.barItems(for: controls), id: \.self) { item in
                    switch item {
                    case .mute: muteButton
                    case .airplay: airplayButton
                    }
                }
                if TransportLayout.showsMenuButton(for: controls) { moreMenu }
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .frame(height: TransportLayout.barHeight)
        .modifier(TransportBarSurface(glass: TransportLayout.wrapsBarInGlass(placement: placement)))
    }

    /// **Une taille figée qui se justifie par son CADRE** (doctrine 82i) : la
    /// barre est haute de 48 pt exactement, et un horodatage qui grandirait avec
    /// le Dynamic Type en sortirait par le haut. Le `design: .monospaced` n'est
    /// pas décoratif non plus — sans lui, les chiffres changent de largeur en
    /// défilant et la ligne tressaute à chaque seconde.
    private func timeLabel(_ seconds: Double) -> some View {
        Text(MediaFormat.duration(seconds))
            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold, design: .monospaced))
            .foregroundStyle(.white.opacity(MeeshyOpacity.intense))
            .lineLimit(1)
            .fixedSize()
    }

    private var muteButton: some View {
        Button {
            manager.isMuted.toggle()
            HapticFeedback.light()
        } label: {
            Image(systemName: manager.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                .font(.system(size: MeeshyIconSize.sm, weight: .semibold))
                .foregroundColor(manager.isMuted ? accent : .white)
                .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                .contentShape(Circle())
        }
        .buttonStyle(PressableButtonStyle())
        .accessibilityLabel(manager.isMuted
            ? String(localized: "media.video.unmute", defaultValue: "Réactiver le son", bundle: .module)
            : String(localized: "media.video.mute", defaultValue: "Couper le son", bundle: .module))
    }

    private var airplayButton: some View {
        AirPlayRoutePicker(tintColor: .white)
            .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
            .accessibilityLabel(String(localized: "media.video.airplay", defaultValue: "AirPlay", bundle: .module))
    }

    private var moreMenu: some View {
        Menu {
            moreMenuContent
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: MeeshyIconSize.sm, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                .contentShape(Circle())
        }
        .accessibilityLabel(FullscreenMoreMenuLabel.text)
    }

    // MARK: - Rail : son · AirPlay · (...) en disques empilés (#9577)
    //
    // Les MÊMES contrôles que la barre, au gabarit du chrome plein écran
    // (`FullscreenChromeDisc`) : ils se rangent sous les actions de la colonne
    // de droite, et la progression récupère toute la largeur.

    private var railControls: some View {
        VStack(spacing: FullscreenChromeMetrics.railSpacing) {
            ForEach(TransportLayout.barItems(for: controls), id: \.self) { item in
                switch item {
                case .mute: railMuteButton
                case .airplay: railAirplayButton
                }
            }
            if TransportLayout.showsMenuButton(for: controls) {
                FullscreenMoreMenu(tone: railTone) {
                    if let menuTitle, !menuTitle.isEmpty {
                        Section(menuTitle) { moreMenuContent }
                    } else {
                        moreMenuContent
                    }
                }
            }
        }
    }

    private var railMuteButton: some View {
        Button {
            manager.isMuted.toggle()
            HapticFeedback.light()
        } label: {
            FullscreenChromeDisc(
                systemImage: manager.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill",
                tone: railTone,
                activeTint: manager.isMuted ? accent : nil)
        }
        .buttonStyle(PressableButtonStyle())
        .accessibilityLabel(manager.isMuted
            ? String(localized: "media.video.unmute", defaultValue: "Réactiver le son", bundle: .module)
            : String(localized: "media.video.mute", defaultValue: "Couper le son", bundle: .module))
    }

    private var railAirplayButton: some View {
        AirPlayRoutePicker(tintColor: .white)
            .frame(width: FullscreenChromeMetrics.discDiameter, height: FullscreenChromeMetrics.discDiameter)
            .meeshyGlass(in: Circle(), tint: railTone == .onMedia ? MeeshyColors.mediaChromeFill : nil)
            .frame(width: FullscreenChromeMetrics.tapTarget, height: FullscreenChromeMetrics.tapTarget)
            .accessibilityLabel(String(localized: "media.video.airplay", defaultValue: "AirPlay", bundle: .module))
    }

    @ViewBuilder
    private var moreMenuContent: some View {
            if TransportLayout.menuItems(for: controls).contains(.speed) {
                Picker(String(localized: "media.video.speed", defaultValue: "Vitesse", bundle: .module), selection: Binding(
                    get: { manager.playbackSpeed },
                    set: { manager.setSpeed($0) }
                )) {
                    ForEach(speeds, id: \.rawValue) { speed in
                        Text(speed.label).tag(speed)
                    }
                }
            }
            if TransportLayout.menuItems(for: controls).contains(.loop) {
                Toggle(isOn: $manager.shouldLoop) {
                    Label(String(localized: "media.video.loop", defaultValue: "Boucle", bundle: .module), systemImage: "repeat")
                }
            }
            if TransportLayout.menuItems(for: controls).contains(.pip) {
                Button {
                    if manager.isPipActive { manager.stopPip() } else { manager.startPip() }
                } label: {
                    Label(
                        manager.isPipActive
                            ? String(localized: "media.video.pip.exit", defaultValue: "Quitter le Picture in Picture", bundle: .module)
                            : String(localized: "media.video.pip.enter", defaultValue: "Picture in Picture", bundle: .module),
                        systemImage: manager.isPipActive ? "pip.exit" : "pip.enter"
                    )
                }
                .disabled(!AVPictureInPictureController.isPictureInPictureSupported())
            }
    }

    // MARK: - Seek bar (highPriorityGesture conservé — fix pager historique)

    /// Rafraîchie par l'affichage tant que la vidéo joue : `currentTime` n'est
    /// publié que 2 à 5 fois par seconde, et la barre avançait par à-coups. En
    /// pause ou sous le doigt, plus aucun tick.
    private var seekBar: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: !manager.isPlaying || isSeeking)) { _ in
            seekTrack
        }
        .frame(height: 32)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "media.video.progress", defaultValue: "Progression de la vidéo", bundle: .module))
        .accessibilityValue(MeeshyAccessibleValue.percent(Double(VideoSeekBarRule.percent(progress: progress)) / 100))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: manager.skip(seconds: VideoSeekBarRule.adjustment(increments: true))
            case .decrement: manager.skip(seconds: VideoSeekBarRule.adjustment(increments: false))
            @unknown default: break
            }
        }
    }

    /// Les sauts au clavier (Maj + flèche) : deux boutons sans dessin, hors de
    /// l'arbre d'accessibilité — la barre porte déjà l'action ajustable.
    private var seekShortcuts: some View {
        ZStack {
            Button("") { manager.skip(seconds: VideoSeekBarRule.adjustment(increments: false)) }
                .meeshyKeyShortcut(VideoTransportShortcuts.seekBackward)
            Button("") { manager.skip(seconds: VideoSeekBarRule.adjustment(increments: true)) }
                .meeshyKeyShortcut(VideoTransportShortcuts.seekForward)
        }
        .buttonStyle(.plain)
        .frame(width: 0, height: 0)
        .opacity(0)
        .accessibilityHidden(true)
    }

    private var seekTrack: some View {
        GeometryReader { geo in
            let trackHeight: CGFloat = 4
            let thumbSize: CGFloat = 14
            let filledWidth = geo.size.width * progress

            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(MeeshyOpacity.medium)).frame(height: trackHeight)
                Capsule().fill(accent).frame(width: max(0, filledWidth), height: trackHeight)
                Circle().fill(Color.white).frame(width: thumbSize, height: thumbSize)
                    .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 2, y: 1)
                    .offset(x: max(0, min(filledWidth - thumbSize / 2, geo.size.width - thumbSize)))
            }
            // Cible pleine hauteur + highPriorityGesture : le scrub gagne sur
            // le pan du pager de la galerie (sinon le glissement gauche-droite
            // ne bouge pas la barre — cf. bug user).
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .highPriorityGesture(
                DragGesture(minimumDistance: 0)
                    .updating($isSeeking) { _, seeking, _ in seeking = true }
                    .onChanged { value in
                        // L'image suit le doigt : `precise: false` pendant le
                        // geste — AVFoundation s'arrête à l'image-clé la plus
                        // proche et le moteur coalesce les cibles. La frame
                        // exacte est posée par `onEnded`, une fois (loi du
                        // geste progressif et annulable).
                        let fraction = VideoSeekBarRule.fraction(locationX: value.location.x, width: geo.size.width)
                        seekValue = fraction
                        manager.seek(to: fraction * manager.duration, precise: false)
                    }
                    .onEnded { value in
                        // `onEnded` ne décide pas : il conclut un déplacement
                        // déjà à l'écran, en le posant sur la frame exacte.
                        let fraction = VideoSeekBarRule.fraction(locationX: value.location.x, width: geo.size.width)
                        manager.seek(to: fraction * manager.duration, precise: true)
                        seekValue = 0
                    }
            )
        }
    }
}

/// **Le fond de la barre dépend de ce qu'elle a DERRIÈRE elle.**
///
/// Posée sur le média (`.stacked`), elle porte la capsule de verre : c'est le
/// seul matériau qui tienne au-dessus d'une image dont on ne connaît ni la
/// couleur ni la luminosité. Descendue au couloir (`.corridor`, #6162), elle a
/// le noir du plateau derrière elle — une capsule y dessinerait un objet
/// flottant sur rien, et volerait à la ligne de progression la pleine largeur
/// que l'issue lui demande.
private struct TransportBarSurface: ViewModifier {
    let glass: Bool

    func body(content: Content) -> some View {
        if glass {
            content.adaptiveGlass(in: Capsule())
        } else {
            content
        }
    }
}
