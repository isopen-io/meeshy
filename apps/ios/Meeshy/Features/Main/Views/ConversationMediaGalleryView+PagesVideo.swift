import SwiftUI
import Combine
import AVKit
import MeeshySDK
import MeeshyUI

// MARK: - Gallery Video Page (per-item availability gate)

/// Per-page gating wrapper for the video viewer inside
/// `ConversationMediaGalleryView`. Resolves `VideoAvailability` against
/// `CacheCoordinator.shared.video`, triggers auto-DL via the policy engine,
/// and only invokes `SharedAVPlayerManager.load()` once the video is on
/// disk — coherent with the streaming-fallback removal in the manager.
///
/// `isWindowed` borne le travail : hors fenêtre, la page ne résout AUCUNE
/// disponibilité et ne déclenche AUCUN auto-téléchargement. Sans cette porte,
/// traverser une conversation de vingt vidéos en lançait vingt.
struct GalleryVideoPage: View, Equatable {
    let attachment: MessageAttachment
    @Environment(\.captureShieldScope) private var captureScope
    @Environment(\.isCaptureShielded) private var isCaptureShielded
    /// Le cadre de cette page — voir `GalleryImagePage.stage` (#6141).
    let stage: MediaStageFraming.Result
    /// Voir `GalleryImagePage.presentation` (#6142).
    let presentation: StagePresentation
    let accentColor: String
    /// La page que l'utilisateur REGARDE (distance nulle), par opposition aux
    /// deux voisines que la fenêtre rend sans que personne ne les ait
    /// ouvertes. C'est ce qui distingue un geste d'un préchauffage : seule la
    /// page active paie le Mo d'une extraction en politique restrictive.
    let isActive: Bool
    let isWindowed: Bool
    /// #25195 — ce que VoiceOver dit de la page : la légende servie, sinon
    /// « Vidéo, 0:12 » (`MediaPieceSpeech.galleryVideo`).
    let accessibilityLabel: String
    let onEnterStage: (StageEntry) -> Void
    let onCacheActivation: () -> Void
    let onDismiss: () -> Void

    static func == (lhs: GalleryVideoPage, rhs: GalleryVideoPage) -> Bool {
        lhs.attachment.id == rhs.attachment.id
            && lhs.stage == rhs.stage
            && lhs.presentation == rhs.presentation
            && lhs.accentColor == rhs.accentColor
            && lhs.isActive == rhs.isActive
            && lhs.isWindowed == rhs.isWindowed
            && lhs.accessibilityLabel == rhs.accessibilityLabel
    }

    init(
        attachment: MessageAttachment,
        stage: MediaStageFraming.Result,
        presentation: StagePresentation,
        accentColor: String,
        isActive: Bool,
        isWindowed: Bool,
        accessibilityLabel: String,
        onEnterStage: @escaping (StageEntry) -> Void,
        onCacheActivation: @escaping () -> Void,
        onDismiss: @escaping () -> Void
    ) {
        self.attachment = attachment
        self.stage = stage
        self.presentation = presentation
        self.accentColor = accentColor
        self.isActive = isActive
        self.isWindowed = isWindowed
        self.accessibilityLabel = accessibilityLabel
        self.onEnterStage = onEnterStage
        self.onCacheActivation = onCacheActivation
        self.onDismiss = onDismiss
        // Poster NET au montage. La page OUVERTE peut le lire du disque — elle
        // s'ouvre dessus, sans transition ; la VOISINE se construit pendant le
        // glissement et ne lit que la mémoire, que `GalleryPrewarm` a remplie
        // (#16470). Hors fenêtre, rien (leçon 292).
        let poster: UIImage? = switch (isWindowed, isActive) {
        case (true, true): VideoPosterResolver.persistedPoster(for: attachment)
        case (true, false): VideoPosterResolver.residentPoster(for: attachment)
        case (false, _): nil
        }
        _poster = State(initialValue: poster)
    }

    // Plain reference (NOT @ObservedObject): only `activeURL`/`player`/
    // `isPlaying` drive this page's rendering — the manager also publishes
    // `currentTime` at 5-10Hz, which used to re-render EVERY gallery page
    // continuously. Scoped via onReceive($activeURL/$player/$isPlaying).
    private let videoManager = SharedAVPlayerManager.shared
    @State private var videoManagerActiveURL: String = SharedAVPlayerManager.shared.activeURL
    @State private var videoManagerPlayer: AVPlayer?
    @State private var videoManagerIsPlaying: Bool = SharedAVPlayerManager.shared.isPlaying
    /// `nil` tant que la tâche n'a pas résolu : le premier rendu lit le disque
    /// en synchrone, une vidéo déjà téléchargée ne montre jamais « ↓ » (#10370).
    @State private var resolvedAvailability: VideoAvailability?
    @StateObject private var downloader = AttachmentDownloader()
    /// Décalage de fermeture, LOCAL à la page (cf. `GalleryImagePage`).
    @State private var offset: CGSize = .zero
    /// Poster NET (feature 3) : première image de la vidéo, extraite de son
    /// fichier — persisté sous `thumb:<url>`, résolu sinon par la cascade app
    /// (`VideoPosterResolver`). La vignette serveur n'en est que l'attente.
    @State private var poster: UIImage?
    /// La couche vidéo a COMPOSÉ sa première frame (KVO `isReadyForDisplay`).
    /// Tant que non : le poster reste — `isPlaying` bascule AVANT la première
    /// frame, et retirer le poster sur ce seul signal laissait l'écran noir.
    @State private var surfaceReady = false
    /// Le moteur n'a monté aucun lecteur pour cette page : l'état se dessine.
    @State private var loadFailed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var availability: VideoAvailability {
        if downloader.isDownloading {
            return .downloading(progress: downloader.progress)
        }
        if downloader.isCached {
            return .ready
        }
        return resolvedAvailability ?? VideoAvailability.atFirstRender(for: attachment)
    }

    private var isPlayerActive: Bool {
        isPlayerAttached && videoManagerIsPlaying
    }

    /// La vidéo est-elle prête à jouer sans téléchargement ? Gouverne
    /// l'autoplay de la page active (le « et play » du double-tap).
    private var isReadyForAutoplay: Bool {
        availability.playsNow(fileUrl: attachment.fileUrl)
    }

    /// Le verdict de montage du MOTEUR (#9575), au rôle plein écran : la page
    /// reprend sa vidéo, PiP compris — c'est elle qui referme la fenêtre.
    private var isPlayerAttached: Bool {
        SharedAVPlayerManager.mayMountFullscreenPlayer(surfaceMedia: attachment.fileUrl,
                                                       activeMedia: videoManagerActiveURL)
    }

    private func resolveAvailability() async {
        resolvedAvailability = await VideoAvailability.resting(for: attachment)
    }

    /// #9574 — voir `GalleryImagePage.body`.
    var body: some View {
        pageBody.captureShield(captureScope.shields(attachment.id))
    }

    @ViewBuilder
    private var pageBody: some View {
        // **Le cadre arrondi** (#6141) et son hors-champ habillé (#6143) — voir
        // `GalleryImagePage.body`. La couche `AVPlayerLayer` cesse d'ignorer la
        // zone sûre : elle vit maintenant DANS le cadre, et c'est lui qui la
        // borne. Une vidéo est d'ailleurs la nature qui en profite le plus : un
        // 16:9 pose son cadre au plancher et laisse deux bandes dans les DEUX
        // états.
        // #10352 — le cadre se plie au conteneur que la page reçoit RÉELLEMENT.
        FittedMediaStage(stage: stage) { stage in
            ZStack {
                videoSurface(stage: stage)

                // Un seul contrôleur : une fois le player attaché à cette URL
                // (lecture OU pause), play/pause appartient au transport partagé
                // (`VideoTransportControls`). Gater sur `!isPlayerActive` faisait
                // réapparaître ce poster 64pt PENDANT la pause, empilé sur le
                // play/pause 64pt du transport (double contrôleur, bug user).
                if centerControl == .unavailable {
                    GalleryMediaUnavailableView(onRetry: { retryLoad() })
                } else if !isPlayerAttached {
                    playOrDownloadButton
                }
                // **La quatrième porte** (#6163) : double tap à gauche ⇒ −10 s, à
                // droite ⇒ +10 s. Armée seulement quand une piste est ATTACHÉE à
                // cette page — sans piste il n'y a rien à parcourir, et la loi 4
                // refuse un contrôle sans effet. Cette condition est aussi ce qui
                // évite de retarder le tap d'un point de vue où le bouton central
                // de lecture est encore là : les deux ne sont jamais montés
                // ensemble, `!isPlayerAttached` gouvernant l'un et l'autre.
                //
                // **La zone reçoit AUSSI la porte du tap** (`onSingleTap`), et c'est
                // ce qui réunit les deux gestes sur la MÊME vue là où ils se
                // disputent le doigt — la règle que le corps de `GalleryImagePage`
                // écrit dix lignes plus haut. Le `.onTapGesture` posé sur cette page
                // ne disparaît pas pour autant : il sert le tiers CENTRAL, qui ne
                // porte aucun geste et garde donc son tap immédiat.
                if GalleryVideoLoadRule.seekZonesArmed(isActive: isActive, center: centerControl) {
                    MediaStageSeekZones(
                        size: stage.frame,
                        onSingleTap: { onEnterStage(.tap) },
                        onDoubleTap: { point in
                            MediaStageSeekAction.apply(at: point,
                                                       in: stage.frame,
                                                       manager: videoManager)
                        }
                    )
                }
            }
            .frame(width: stage.frame.width, height: stage.frame.height)
            .clipShape(RoundedRectangle(cornerRadius: stage.cornerRadius, style: .continuous))
        }
        .contentShape(Rectangle())
        .onTapGesture { onEnterStage(.tap) }
        .accessibilityAction(named: Text(String(localized: "a11y.post.media.open.hint", bundle: .main))) { onEnterStage(.tap) }
        .offset(y: offset.height)
        // **`isActive` désarme les pages VOISINES**, exactement comme il le fait
        // pour la jumelle image une page plus haut et pour l'appui long de la
        // ligne suivante — la raison est écrite au SDK (`longPressArmed`) : le
        // pager réalise deux pages à l'écran pendant le défilement, et un geste
        // armé sur celle que personne ne regarde décide pour elle. La
        // conséquence dépasse ici le cadrage : la branche `.dismisses` lit
        // `videoManager.activeURL` pour choisir entre le passage au PiP et la
        // libération du player, donc une page voisine trancherait le sort d'une
        // piste qui n'est pas la sienne.
        .gesture(stageDragGesture, including: isActive ? .all : .none)
        // **`isTransformed: false` n'est pas un raccourci** : une page vidéo n'a
        // ni zoom ni déplacement, donc rien ne dispute le doigt à l'appui long.
        // Le dire par le paramètre plutôt que d'omettre la garde laisse la
        // MÊME règle répondre pour les deux natures.
        .gesture(longPressGesture,
                 including: MediaStageGestures.longPressArmed(isActive: isActive,
                                                              isTransformed: false) ? .all : .none)
        // La clé inclut `isWindowed` : la tâche ne tourne QUE dans la fenêtre,
        // et rejoue dès qu'une page y entre.
        .task(id: "\(attachment.id)#\(isWindowed)") {
            guard isWindowed else { return }
            // Le registre partagé fait foi (#7492) : un téléchargement lancé
            // depuis la bulle se poursuit ici, et celui lancé ici rend la bulle
            // « prête » à la fermeture de la galerie.
            downloader.observe(attachment)
            await resolveAvailability()
            if case .needsDownload? = resolvedAvailability, !downloader.isDownloading {
                let condition = NetworkConditionMonitor.shared.condition
                let prefs = MediaDownloadPreferencesStore.shared.preferences
                if MediaDownloadPolicyEngine.shouldAutoDownload(
                    kind: .video, condition: condition, prefs: prefs
                ) {
                    downloader.start(attachment: attachment, origin: .automatic, onShare: nil)
                }
            }
            await resolvePosterIfNeeded()
        }
        // Le fichier vient d'atterrir (auto-DL, ou tap) et la cascade n'avait
        // rien rendu : la première image nette se décode maintenant du fichier.
        .task(id: downloader.isCached) {
            guard isWindowed, downloader.isCached, poster == nil else { return }
            await resolvePosterIfNeeded()
        }
        // La page voisine DEVIENT courante : le geste arrive après coup. Sans ce
        // relais, une vidéo préchauffée en politique restrictive (aucun octet,
        // donc aucun poster) resterait sur son thumbHash jusqu'au démontage.
        .task(id: isActive) {
            guard isWindowed, isActive, poster == nil else { return }
            await resolvePosterIfNeeded()
        }
        // Autoplay en plein écran (cf. #4015): la
        // page vidéo ACTIVE et prête démarre la lecture d'elle-même — c'est ce
        // que le double-tap depuis la bulle attend (« ouvrir en plein écran ET
        // lire »). Ne rejoue pas si cette vidéo EST déjà le player actif
        // (expand depuis une lecture inline en cours) ; les pages voisines
        // fenêtrées (inactives) ne partent jamais. Re-clé sur `isReadyForAutoplay`
        // pour démarrer dès que le fichier devient disponible.
        .task(id: isActive && isReadyForAutoplay) {
            guard isActive, isWindowed, isReadyForAutoplay, !loadFailed,
                  videoManagerActiveURL != attachment.fileUrl else { return }
            loadAndPlay()
        }
        .holdsSharedVideoInFullscreen(attachment.fileUrl, isHolding: isActive)
        // Failsafe temporel (leçon 25) : un KVO manqué ne fige jamais le poster
        // sur une vidéo qui joue.
        .task(id: isPlayerActive) {
            guard isPlayerActive, !surfaceReady else { return }
            guard await cancellableSleep(for: .milliseconds(2500)), !Task.isCancelled else { return }
            surfaceReady = true
        }
        .adaptiveOnChange(of: isPlayerAttached) { _, attached in
            guard !attached else { return }
            surfaceReady = false
        }
        .onReceive(videoManager.$activeURL) { videoManagerActiveURL = $0 }
        .onReceive(videoManager.$player) { videoManagerPlayer = $0 }
        .onReceive(videoManager.$isPlaying) { videoManagerIsPlaying = $0 }
        // **Le plein écran REPREND sa vidéo** (#9575) : au retour au premier
        // plan, la fenêtre PiP ouverte en quittant l'application se referme et
        // la lecture continue sur la page — jamais aux deux endroits. La page
        // COURANTE seule : une voisine ne décide pas pour une piste qu'on ne
        // regarde pas.
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
            guard isActive else { return }
            videoManager.reclaimFromPip(urlString: attachment.fileUrl)
        }
        // Même reprise à l'ouverture sur un média que la fenêtre PiP jouait.
        .task(id: "\(attachment.id)#reclaim#\(isActive)") {
            guard isActive else { return }
            videoManager.reclaimFromPip(urlString: attachment.fileUrl)
        }
    }

    /// **Le glissement vertical : le bas ferme, le haut ouvre** (#6142). Voir
    /// `GalleryImagePage.stageDragGesture` — même règle, même seuil, et c'est le
    /// point : la vidéo et l'image ne peuvent pas répondre différemment au même
    /// geste.
    ///
    /// La sortie par le bas garde intégralement son passage de témoin au PiP,
    /// qui est ce qui distingue cette page de sa jumelle.
    ///
    /// **L'appui long CHANGE ce que la sortie par le bas produit, et c'est
    /// voulu.** Le contrat n'était écrit que dans un sens (`maximumDistance: 10`
    /// : au-delà, l'appui long échoue et le doigt revient au glissement) ; voici
    /// l'autre. Une fois l'appui long reconnu, `onEnterStage(.longPress)` met la
    /// piste en PAUSE — c'est ce que la porte promet, et la pastille l'annonce.
    /// Un glissement vers le bas qui suit tombe donc sur la branche `else if` et
    /// LIBÈRE le player au lieu de passer au PiP. Ce n'est pas une course entre
    /// recognizers : c'est la conséquence d'un arrêt que le lecteur vient de
    /// demander, et une fenêtre d'image-dans-l'image sur une image GELÉE serait
    /// un moins bon produit que la bulle qui retrouve sa vignette.
    private var stageDragGesture: some Gesture {
        DragGesture(minimumDistance: 30)
            .onChanged { value in
                guard resolveDrag(value.translation) != .ignored else { return }
                offset = CGSize(width: 0, height: value.translation.height)
            }
            .onEnded { value in
                switch resolveDrag(value.translation) {
                case .dismisses:
                    // **Sortir n'abandonne la lecture qu'au PiP** (#9575). Une
                    // vidéo en pause, ou une fenêtre PiP qui ne part pas
                    // (appareil sans PiP), LIBÈRE le player : sinon la bulle
                    // restée dessous reprenait la lecture, ou sa frame gelée,
                    // sans que personne l'ait demandé.
                    if videoManager.mayMountPlayer(role: .fullscreen, urlString: attachment.fileUrl) {
                        let handedOff = videoManager.isPlaying
                            && !isCaptureShielded
                            && videoManager.startPip(haltsOnFailure: true)
                        videoManager.closeFullscreen(urlString: attachment.fileUrl, pipHandedOff: handedOff)
                    }
                    onDismiss()
                case .entersFull:
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) { offset = .zero }
                    onEnterStage(.swipeUp)
                case .follows, .ignored:
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) { offset = .zero }
                }
            }
    }

    private func resolveDrag(_ translation: CGSize) -> MediaStageGestures.DragOutcome {
        MediaStageGestures.resolveDrag(translation: translation,
                                       presentation: presentation,
                                       threshold: FullscreenChromeMetrics.dismissDragThreshold)
    }

    private var longPressGesture: some Gesture {
        LongPressGesture(minimumDuration: 0.4, maximumDistance: 10)
            .onEnded { _ in onEnterStage(.longPress) }
    }

    private var centerControl: GalleryVideoCenter {
        GalleryVideoLoadRule.center(loadFailed: loadFailed, isPlayerAttached: isPlayerAttached)
    }

    /// Le chargement est synchrone : un lecteur absent juste après est un
    /// échec définitif. La piste est alors rendue — sans quoi « Réessayer »
    /// retomberait sur le `load()` sans effet d'une URL déjà active.
    private func loadAndPlay() {
        // Défense en profondeur : la galerie n'exprime jamais de mute forcé —
        // si une autre surface (le fil) a laissé `isForceMuted` activé, on ne
        // veut jamais en hériter silencieusement ici.
        videoManager.isForceMuted = false
        videoManager.load(urlString: attachment.fileUrl, attachmentId: attachment.id.isEmpty ? nil : attachment.id)
        guard GalleryVideoLoadRule.verdict(enginePlayerPresent: videoManager.player != nil) == .mounted else {
            videoManager.release(urlString: attachment.fileUrl)
            loadFailed = true
            return
        }
        // Reposée APRÈS `load()` — qui appelle `cleanup()` — et clé par la
        // pièce jointe qu'elle qualifie : ce moteur est partagé (#7212).
        videoManager.setServedConsumption(attachment.currentUserConsumption, for: attachment.id)
        videoManager.play()
        onCacheActivation()
    }

    private func retryLoad() {
        loadFailed = false
        loadAndPlay()
    }

    /// Le fond, le poster et la couche du lecteur : UN élément VoiceOver,
    /// nommé (#25195) — ils rendaient deux « Other » muets. Le bouton de
    /// lecture, posé à côté, garde son propre libellé.
    private func videoSurface(stage: MediaStageFraming.Result) -> some View {
        ZStack {
            MediaStageBackdrop(
                source: MediaGalleryStage.backdrop(stage: stage,
                                                   thumbHash: attachment.thumbHash)
            )

            if !isPlayerActive || !surfaceReady {
                thumbnailLayer
            }

            if isPlayerActive || isPlayerAttached {
                if let player = videoManagerPlayer {
                    FullscreenAVPlayerLayerView(
                        player: player,
                        gravity: .resizeAspect,
                        onReadyForDisplay: { surfaceReady = true }
                    )
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(accessibilityLabel))
        .accessibilityAddTraits(.startsMediaSession)
    }

    /// Ce qui tient l'écran avant la première frame composée : le poster NET
    /// dès qu'il existe ; sinon la vignette serveur — la MÊME première image —,
    /// forcée, sur le thumbHash. Elle ne tenait l'écran qu'après l'échec de la
    /// cascade : la voisine glissait donc en place sous un thumbHash flou que
    /// le poster remplaçait à l'arrivée (#16470). Le poster la recouvre dès
    /// qu'il est résolu ; elle n'est jamais l'étage FINAL d'une page ouverte.
    @ViewBuilder
    private var thumbnailLayer: some View {
        if let poster {
            Image(uiImage: poster)
                .resizable()
                .aspectRatio(contentMode: .fit)
        } else if serverThumbnailURL != nil || attachment.thumbHash != nil {
            ProgressiveCachedImage(
                thumbHash: attachment.thumbHash,
                thumbnailUrl: nil,
                fullUrl: serverThumbnailURL,
                autoLoad: true
            ) {
                Color(hex: attachment.thumbnailColor)
            }
            .aspectRatio(contentMode: .fit)
        }
    }

    private var serverThumbnailURL: String? {
        attachment.thumbnailUrl?.isEmpty == false ? attachment.thumbnailUrl : nil
    }

    private func resolvePosterIfNeeded() async {
        guard poster == nil else { return }
        let resolved = await VideoPosterResolver.resolve(
            attachment: attachment,
            allowsNetwork: true,
            intent: isActive ? .userOpened : .ambientPrewarm
        )
        guard !Task.isCancelled, let resolved else { return }
        meeshyWithMotion(.rise, reduceMotion: MeeshyMotion.shouldReduce(system: reduceMotion,
                                                                         userForced: forcedReduceMotion)) {
            poster = resolved
        }
    }

    @ViewBuilder
    private var playOrDownloadButton: some View {
        Button {
            switch availability {
            case .downloading where isReadyForAutoplay, .ready:
                // #12027 : un téléchargement lisible se joue dès sa tête.
                loadAndPlay()
            case .needsDownload:
                downloader.start(attachment: attachment, origin: .manual, onShare: nil)
            case .downloading:
                break
            }
        } label: {
            buttonContent
                .frame(width: 64, height: 64)
                .meeshyGlass(in: Circle(), tint: Color(hex: accentColor).opacity(MeeshyOpacity.intense),
                             isInteractive: true)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .disabled({
            if case .downloading = availability { return !isReadyForAutoplay }
            return false
        }())
        .accessibilityLabel(playOrDownloadAccessibilityLabel)
    }

    /// Label VoiceOver du bouton central selon l'état (lecture / téléchargement
    /// / progression). Les glyphes internes sont décoratifs.
    private var playOrDownloadAccessibilityLabel: String {
        switch availability {
        case .downloading where isReadyForAutoplay, .ready:
            return String(localized: "media.playVideo", defaultValue: "Lire la vidéo", bundle: .main)
        case .needsDownload:
            return String(localized: "media.downloadVideo", defaultValue: "Télécharger la vidéo", bundle: .main)
        case .downloading:
            return String(localized: "common.downloading", defaultValue: "Téléchargement…", bundle: .main)
        }
    }

    @ViewBuilder
    private var buttonContent: some View {
        // Glyphes/label figés : contenus d'un contrôle circulaire de taille
        // fixe (56/64pt) — les scaler déborderait le cercle. État porté par
        // `playOrDownloadAccessibilityLabel` sur le bouton parent.
        switch availability {
        case .downloading where isReadyForAutoplay, .ready:
            Image(systemName: "play.fill")
                .font(.system(size: MeeshyIconSize.xxl, weight: .bold))
                .foregroundStyle(MeeshyColors.mediaChromeForeground)
                .offset(x: 2)
        case .needsDownload:
            VStack(spacing: MeeshySpacing.xxs) {
                Image(systemName: "arrow.down.to.line")
                    .font(.system(size: MeeshyIconSize.xl, weight: .bold))
                    .foregroundStyle(MeeshyColors.mediaChromeForeground)
                if attachment.fileSize > 0 {
                    Text(MediaFormat.bytes(Int64(attachment.fileSize)))
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                }
            }
        case .downloading(let progress):
            // L'anneau du kit : déterminé dès qu'un octet est arrivé, balayage
            // avant. Muet pour VoiceOver — le bouton parent dit l'état.
            MeeshyProgressRing(progress: progress > 0 ? progress : nil, label: nil,
                               diameter: 32, showsPercent: false)
        }
    }
}
