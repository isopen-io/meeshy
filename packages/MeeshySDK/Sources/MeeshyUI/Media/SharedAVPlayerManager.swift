import AVFoundation
import AVKit
import Combine
import SwiftUI
import MeeshySDK

// MARK: - Shared AV Player Manager

@MainActor
public final class SharedAVPlayerManager: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    public static let shared = SharedAVPlayerManager()

    @Published public var player: AVPlayer?
    @Published public var isPlaying = false
    @Published public var currentTime: Double = 0
    @Published public var duration: Double = 0
    @Published public var playbackSpeed: PlaybackSpeed = .x1_0
    @Published public var activeURL: String = ""
    @Published public var isPipActive = false

    /// Mute global du player (préservé entre vidéos dans la session).
    /// Toggle via le bouton mute du fullscreen overlay. Propagé à
    /// `AVPlayer.isMuted` automatiquement via `didSet`.
    /// Couper le son clôt le visionnage en cours : ce qui suit n'est plus la
    /// même consommation, et la trace doit pouvoir le dire.
    @Published public var isMuted: Bool = false {
        didSet { applyMuteState(); qoeObserver?.noteMuteToggled() }
    }

    /// Intention de mute PAR SURFACE, orthogonale à `isMuted` (la préférence
    /// utilisateur globale posée par le bouton mute du fullscreen overlay).
    /// Le feed ne pose pas `isMuted = true` pour son autoplay silencieux : cela
    /// fuirait vers la surface suivante (galerie
    /// de conversation jouant en silence alors que l'utilisateur n'avait rien
    /// demandé). Transitoire : reset par `cleanup()`, ne traverse pas un
    /// changement d'attachment ni de surface (contrairement à `isMuted`).
    @Published public var isForceMuted: Bool = false {
        didSet { applyMuteState() }
    }

    /// Mute effectivement appliqué au player courant : préférence utilisateur
    /// (`isMuted`) OU intention ponctuelle d'une surface (`isForceMuted`).
    public var effectiveMuted: Bool { isMuted || isForceMuted }

    /// Appelé par les `didSet` de mute : un média coupé n'est plus consommé de
    /// la même façon, et la frontière est une information à part entière.
    private func closeStretchOnMuteChange() {
        guard effectiveMuted, stretchTracker.hasOpenStretch else { return }
        stretchTracker.muted(positionMs)
    }

    private func applyMuteState() {
        if let player { audioTracks.apply(to: player, wantsMuted: effectiveMuted) }
        closeStretchOnMuteChange()
        // Lever le son d'une vidéo qui joue, c'est lancer un son.
        if isPlaying, !effectiveMuted { MediaSessionCoordinator.shared.activateContentPlayback(.audible) }
    }

    /// Si vrai, le notification handler de fin de lecture seek(0) + play()
    /// au lieu de stop(). Reset à `false` par `cleanup()` → ne traverse pas
    /// un changement de vidéo. Toggle exclusif via le fullscreen overlay
    /// (inline n'expose pas `.loop` dans son ControlSet).
    ///
    /// Posé sur le lecteur comme `actionAtItemEnd` : en boucle, le
    /// lecteur garde son rythme à la fin de l'élément et la tête revient au
    /// début sans pause ni `play()` — sans retour au coordinateur ni
    /// réactivation de la session audio à chaque tour.
    @Published public var shouldLoop: Bool = false {
        didSet { if let player { applyLoop(to: player) } }
    }

    /// Les éléments que CE moteur a mis en lecture — l'élément chargé et ses
    /// successeurs de boucle. La notification de fin s'écoute pour tous.
    var engineItems = Set<ObjectIdentifier>()

    public var attachmentId: String?

    /// Les plein écrans qui présentent un média, par URL. Déclarés par les
    /// surfaces (`holdForFullscreen`), jamais devinés par une bulle ; ils
    /// survivent à `cleanup()`, qui ne connaît que la piste.
    var fullscreenHolds: [String: Int] = [:] {
        didSet {
            let held = !fullscreenHolds.isEmpty
            if holdsFullscreenVideo != held { holdsFullscreenVideo = held }
        }
    }

    /// Un plein écran présente une vidéo. L'app y lit ce qui ne dépend pas de
    /// la piste : l'orientation que l'écran peut prendre.
    @Published public private(set) var holdsFullscreenVideo = false

    /// Heartbeat seam pour la capture d'engagement (LOT 2). Émet un
    /// `WatchSample` (position + offset monotone depuis le début de lecture)
    /// sur play / tick ~10s / pause / fin. Découplé de `reportWatchProgress`
    /// (qui reste sur `/attachments/:id/status`, plan séparé).
    public let watchSamples = PassthroughSubject<WatchSample, Never>()
    var watchClockStart: Date?
    /// Heartbeat samples accumulated for the CURRENT watch session, consumed by the
    /// engagement layer via `drainWatchSamples()`. The `watchSamples` publisher
    /// stays for any live subscriber; this buffer is what surfaces actually read.
    var sessionWatchSamples: [WatchSample] = []
    /// `true` once playback reached the media end at least once this session
    /// (drives the engagement `completed` flag → server `playCount`).
    var sessionReachedEnd = false

    var timeObserver: Any?
    /// La cadence de l'observateur de temps posé, `nil` sans observateur.
    var armedTimeObserverInterval: Double?
    private var cancellables = Set<AnyCancellable>()
    /// Les pistes audio suivent le mute effectif.
    let audioTracks = AudioTrackActivator()
    var watchStartTime: Date?

    /// Guards `applyResumePositionIfAvailable()` against firing on every
    /// `duration` publisher tick (AVFoundation reports it more than once as
    /// the item loads) — the resume seek must happen exactly once per `load()`.
    private var hasAppliedResumeThisLoad = false
    /// `play()` demandé avant que la reprise soit posée : la lecture
    /// part une fois la tête au bon endroit, jamais depuis zéro avant de sauter.
    private var playsWhenResumed = false

    /// Capture fidèle de l'interaction : une entrée par visionnage réellement
    /// continu, avec son motif de fin. Distinct des `WatchSample` d'engagement,
    /// qui échantillonnent une horloge : ceux-là ne diraient jamais qu'un
    /// visionnage s'est arrêté sur une coupure du son plutôt qu'une pause.
    var stretchTracker = PlaybackStretchTracker()

    /// Version linguistique consommée — sous-titres, piste doublée. Fournie par
    /// la surface, qui seule la connaît ; le moteur ne lit aucun singleton.
    public var consumedLanguageProvider: (() -> String?)?

    /// La consommation SERVIE par la passerelle pour une pièce jointe donnée —
    /// remise par la surface, qui seule tient le modèle (pureté SDK : le moteur
    /// ne lit aucun modèle lui-même).
    ///
    /// Elle voyage AVEC l'identifiant qu'elle qualifie — MÊME forme que
    /// `AudioPlaybackManager` : ce moteur est PARTAGÉ et change de piste sous
    /// la surface qui l'a nourri. Un champ NU se serait orphelinisé au premier
    /// `manager.attachmentId = …` posé de l'extérieur (la propriété est
    /// publique) ; la clé, relue par `MediaResumeResolver.heldConsumption`,
    /// rend ce cas impossible sans dépendre d'un ordre d'appel.
    private var servedConsumption: (attachmentId: String, value: MeeshyMediaConsumption?)?

    /// Déclare la consommation servie pour `attachmentId`. Une seule à la fois :
    /// le moteur ne lit jamais que la pièce jointe qu'il a chargée.
    ///
    /// Posée APRÈS `load()` par les surfaces : `load()` appelle `cleanup()`, et
    /// tout ce qu'on pose AVANT lui est à la merci de ce nettoyage — c'est
    /// exactement le défaut que `attachmentId` a payé une fois.
    /// La qualité de lecture d'un contenu SOCIAL, déclarée par la
    /// surface APRÈS `load()` (comme la consommation servie). Une vidéo de
    /// conversation n'en déclare aucune : rien n'est mesuré.
    var qoeObserver: PlaybackQoEObserver?

    public func setPlaybackSubject(_ subject: PlaybackQoESubject?) {
        guard qoeObserver?.subject != subject else { return }
        finishPlaybackQoE(reason: .swiped)
        guard let subject, let player else { return }
        qoeObserver = PlaybackQoEObserver(subject: subject, player: player, mutedAtStart: effectiveMuted)
    }

    /// Le résumé UNIQUE de la session, émis à sa fin.
    public func finishPlaybackQoE(reason: PlaybackSummary.ExitReason) {
        guard let observer = qoeObserver else { return }
        qoeObserver = nil
        if let event = observer.finish(reason: reason) { SocialEventsV2Hub.shared.emit(event) }
    }

    public func setServedConsumption(
        _ consumption: MeeshyMediaConsumption?, for attachmentId: String
    ) {
        servedConsumption = (attachmentId, consumption)
    }

    var positionMs: Int { currentTime.isNaN ? 0 : max(0, Int(currentTime * 1000)) }
    /// Last `currentTime` (s) at which an engagement heartbeat fired. Instance-scoped
    /// (was a `var` captured inside the time-observer closure) so the observer block
    /// can stay a plain `MainActor.assumeIsolated` call — no `Task` hop per tick.
    var lastHeartbeat: Double = 0

    /// Ce qu'une interruption a mis en pause — survit à `cleanup()`,
    /// qui le solde explicitement.
    var interruptionLedger = InterruptionResumeLedger()
    /// L'INTENTION de lecture, et non le débit observé : le système arrête
    /// le lecteur au début d'une interruption, et l'observation du débit peut
    /// arriver avant la notification — le registre ne saurait plus que la
    /// vidéo jouait.
    var wantsPlayback = false
    var sessionSignalCancellables = Set<AnyCancellable>()
    /// `AVAudioSession.isOtherAudioPlaying` — injectable pour les témoins.
    var otherAudioIsPlaying: () -> Bool = { AVAudioSession.sharedInstance().isOtherAudioPlaying }
    /// La libération après une pause (≈ 3 s) — injectable pour les témoins.
    var releaseSessionAfterPause: () -> Void = { MediaSessionCoordinator.shared.releaseAfterUserPause() }

    private init() {
        observeSessionSignals()
        observeMediaPolicy()
    }

    // MARK: - Load

    public func load(urlString: String, attachmentId: String? = nil) {
        guard !urlString.isEmpty else { return }
        guard urlString != activeURL else { return }

        let outgoing = player
        let outgoingURL = activeURL.isEmpty ? nil : MeeshyConfig.resolveMediaURL(activeURL)
        cleanup()
        // Rendu au pool APRÈS l'adoption du lecteur entrant : rendu avant, il
        // pourrait évincer (FIFO) précisément le lecteur préparé qu'on va adopter.
        defer { if let outgoing, let outgoingURL { recycle(outgoing, for: outgoingURL) } }
        // Posé APRÈS `cleanup()` (qui le remet à `nil`) : tous les appelants
        // posaient auparavant `manager.attachmentId` AVANT `load()`, donc
        // `cleanup()` l'effaçait silencieusement à chaque chargement et
        // `reportWatchProgress` ne déclenchait jamais (tracking de consommation
        // mort depuis l'origine — aucun POST watched, aucune barre de progression).
        self.attachmentId = attachmentId

        guard let url = MeeshyConfig.resolveMediaURL(urlString) else { return }
        let resolved = url.absoluteString

        activeURL = urlString
        let localURL = CacheCoordinator.videoLocalFileURL(for: resolved)

        // 1. Check prerolled player cache (instant playback — already buffered).
        // Adopté seulement s'il lit le FICHIER : un lecteur préparé sur
        // l'URL distante jouerait en streaming un média déjà sur le disque, et
        // le téléchargerait une seconde fois.
        if let cached = StoryMediaLoader.shared.cachedPlayer(for: url) {
            if Self.mayAdoptPrerolledPlayer(
                playsLocalFile: Self.playsLocalFile(cached), localFileOnDisk: localURL != nil
            ) {
                player = cached
                setupObservers(for: cached)
                return
            }
            cached.pause()
            cached.replaceCurrentItem(with: nil)
        }

        // 2. Check video disk cache (play from local file — no network)
        // Une FILE, comme le lecteur préparé : la boucle y enchaîne sans
        // couture. Fichier local : rien à attendre du réseau avant de jouer.
        if let localURL {
            let newPlayer = AVQueuePlayer(url: localURL)
            newPlayer.automaticallyWaitsToMinimizeStalling = false
            player = newPlayer
            setupObservers(for: newPlayer)
            return
        }

        // 3. Un téléchargement AUTORISÉ de cette vidéo est en cours (#9881) :
        // la bulle joue dès la tête du fichier qu'il écrit, sans attendre la
        // fin et sans seconde requête. Rien ne s'ouvre d'ici — la politique
        // réseau reste celle de la surface qui a lancé le téléchargement.
        if CacheCoordinator.videoHasReadableTransfer(for: resolved) {
            let asset = CacheCoordinator.videoPlaybackAsset(for: url, startsTransfer: false)
            let newPlayer = AVQueuePlayer(playerItem: AVPlayerItem(asset: asset))
            player = newPlayer
            setupObservers(for: newPlayer)
            return
        }

        // 4. Streaming fallback removed (spec §4.10).
        // Sans fichier ni téléchargement autorisé en cours, le caller n'a pas
        // appliqué la politique réseau — `player` reste nil et la surface
        // (`MeeshyVideoPlayer`, derrière `VideoAvailabilityResolver`) montre l'overlay de téléchargement au lieu d'un flux silencieux.
        // Stories don't pass through this manager (their pipeline is
        // StoryReaderPrefetcher + StoryMediaLoader), so removing the
        // fallback only affects conversation/feed video.
    }

    /// **Un média tenu en mémoire par l'appelant** (#26894) : un contenu chiffré, ouvert sans être écrit. `key` tient
    /// lieu d'adresse ; elle ne désigne aucun fichier et aucune pièce jointe, donc ni reprise, ni rapport de
    /// visionnage. Le lecteur sort par `cleanup()` et n'entre jamais au pool (`mayRecycleOutgoingPlayer` n'y prend
    /// qu'un fichier) ; il ne part ni par AirPlay ni vers un écran externe. L'appelant garde en vie ce qui sert les
    /// octets, et rend la piste par `release(urlString:)`.
    public func load(held item: AVPlayerItem, key: String) {
        guard !key.isEmpty, key != activeURL else { return }
        let outgoing = player
        let outgoingURL = activeURL.isEmpty ? nil : MeeshyConfig.resolveMediaURL(activeURL)
        cleanup()
        defer { if let outgoing, let outgoingURL { recycle(outgoing, for: outgoingURL) } }
        activeURL = key
        let held = AVQueuePlayer(playerItem: item)
        ProtectedPlaybackPolicy.of(isCaptureShielded: true).apply(to: held)
        player = held
        setupObservers(for: held)
    }

    // MARK: - Playback Controls

    /// Ce que la vidéo produit au démarrage, lu par `ContentPlaybackSessionLaw` :
    /// audible, elle met la musique des autres apps en pause ;
    /// muette (autoplay du fil), elle n'y touche pas. Activer la session sans
    /// condition dans `load()` précéderait l'intention de silence de la surface.
    public nonisolated static func playbackAudibility(effectiveMuted: Bool) -> ContentPlaybackAudibility {
        effectiveMuted ? .muted : .audible
    }

    public func play() {
        guard let player else { return }
        // La reprise se pose AVANT la lecture — ici, pour un lecteur
        // adopté déjà prêt, la consommation servie étant remise entre `load()`
        // et `play()`. Élément pas encore prêt : la lecture attend que
        // `applyResumePositionIfAvailable` l'ait posée.
        if !hasAppliedResumeThisLoad {
            playsWhenResumed = false
            applyResumePositionIfAvailable()
            guard hasAppliedResumeThisLoad else {
                playsWhenResumed = true
                return
            }
        }
        PlaybackCoordinator.shared.willStartPlaying(video: self)
        // Session de lecture via la loi UNIQUE (call-aware) : ne reconfigure
        // pas la session pendant un appel VoIP — la vidéo joue alors sous la
        // session de l'appel (micro préservé).
        let audibility = Self.playbackAudibility(effectiveMuted: effectiveMuted)
        MediaSessionCoordinator.shared.activateContentPlayback(audibility)
        noteSessionSignal(.userStartedPlayback)
        isPlaying = true
        wantsPlayback = true
        startRate(of: player, audibility: audibility)
        if watchStartTime == nil { watchStartTime = Date() }
        if watchClockStart == nil { watchClockStart = Date() }
        stretchTracker.begin(positionMs)
        emitWatchSample()
    }

    /// UNE commande de débit, ou aucune (#17035) : chacune est un aller-retour
    /// synchrone vers le serveur média sur la file du lecteur, que le fil
    /// principal attend dès qu'AVFoundation y relit `loadedTimeRanges`. Jamais
    /// `play()` puis `rate`. Une vidéo audible attend que sa session
    /// `.playback` soit posée, hors du fil principal (#17038) ; sous bail, sans
    /// écriture en file, le débit part tout de suite. Une pause ou un autre
    /// lecteur entre-temps l'emportent.
    private func startRate(of player: AVPlayer, audibility: ContentPlaybackAudibility) {
        guard audibility == .audible else { return commandStartRate(of: player) }
        let token = ObjectIdentifier(player)
        MediaSessionCoordinator.shared.whenSessionSettled { [weak self] in
            guard let self, self.wantsPlayback, let player = self.player, ObjectIdentifier(player) == token else { return }
            self.commandStartRate(of: player)
        }
    }

    private func commandStartRate(of player: AVPlayer) {
        guard let rate = PlaybackStartRateLaw.rateToSet(
            currentRate: player.rate, speed: Float(playbackSpeed.rawValue)
        ) else { return }
        player.rate = rate
    }

    /// **La pause du réel qu'on quitte, pendant le geste.**
    ///
    /// `pause()` envoie aussi le rapport de visionnage et écrit la position
    /// de reprise — du travail qui figeait la page à mi-course. Ici, seul le
    /// lecteur s'arrête et le passage en cours se clôt : le rapport part au
    /// `cleanup()` du `load()` suivant, une fois la page posée, ou au prochain
    /// `pause()`. `isPlaying` suit par l'observation du débit.
    public func pauseForSwitch() {
        playsWhenResumed = false
        wantsPlayback = false
        guard let player else { return }
        emitWatchSample()
        stretchTracker.pause(positionMs)
        player.pause()
    }

    public func pause() {
        noteSessionSignal(.userPaused)
        haltForPause()
        // Le lecteur est à l'arrêt : la session se rend dans ≈ 3 s, sauf
        // relance d'ici là, et la musique que la vidéo avait coupée reprend.
        if player != nil { MediaSessionCoordinator.shared.releaseAfterUserPause() }
    }

    /// La pause elle-même — partagée par la pause de l'utilisateur et celle
    /// d'une interruption, qui ne rend pas la session (le système l'a prise).
    func haltForPause() {
        playsWhenResumed = false
        wantsPlayback = false
        emitWatchSample()
        // Clôt AVANT le rapport, qui draine la trace : sinon le dernier passage
        // resterait ouvert et manquerait à l'envoi.
        stretchTracker.pause(positionMs)
        reportWatchProgress(complete: false)
        player?.pause()
        isPlaying = false
    }

    public func togglePlayPause() {
        if isPlaying { pause() } else { play() }
    }

    /// Un déplacement CONTINU en cours : la cible la plus récente attend que le
    /// déplacement en vol se termine. Sans cette coalescence, un glissement
    /// empile un `seek` par image de geste et l'image cesse de suivre le doigt
    /// — le contraire de ce qu'un scrub progressif doit produire.
    var seekInFlight = false
    var pendingSeek: (seconds: Double, precise: Bool)?
    /// Le chargement auquel un déplacement en vol appartient : sa complétion,
    /// arrivée après un changement de média, ne touche plus l'état du suivant.
    var seekGeneration = 0

    public func stop() {
        tearDown()
        // Désactivation via la source unique (call-aware) : ne coupe rien pendant
        // un appel — la session appartient alors à l'appel (RTCAudioSession).
        // Hors du fil principal : `setActive(false)` attend l'arrêt des E/S du
        // lecteur et figeait la fermeture de la galerie (#12423).
        MediaSessionCoordinator.shared.deactivatePlaybackDeferred()
    }

    /// Arrête la vidéo parce qu'un AUTRE lecteur prend la main (voice note,
    /// story) — et qui va, dans la foulée, activer la session lui-même.
    ///
    /// Quand le moteur vidéo ne tient rien, désactiver la session ici serait un
    /// aller-retour bloquant vers le serveur audio SUR LE MAIN THREAD à chaque
    /// tap de lecture et chaque ouverture de story, et `.notifyOthersOnDeactivation`
    /// relancerait la musique d'une autre app une fraction de seconde avant que
    /// le lecteur suivant ne la coupe de nouveau.
    public func stopForHandoff() {
        let heldPlayback = player != nil || !activeURL.isEmpty
        tearDown()
        guard Self.shouldReleaseSessionOnHandoff(heldPlayback: heldPlayback) else { return }
        MediaSessionCoordinator.shared.deactivatePlaybackDeferred()
    }

    /// Pure, testable decision behind `stopForHandoff()`: the session is only
    /// released when the video engine actually held a player.
    public nonisolated static func shouldReleaseSessionOnHandoff(heldPlayback: Bool) -> Bool {
        heldPlayback
    }

    private func tearDown() {
        pip.teardown()
        cleanup()
        if !activeURL.isEmpty { activeURL = "" }
    }

    /// Libère le player POUR cette URL si elle est encore active. No-op si
    /// une autre URL a pris la main entre temps (safe race protection : par
    /// ex. l'utilisateur scrolle vite et une nouvelle bulle a déjà appelé
    /// `load`).
    ///
    /// Utilisé par `_InlineRenderer.teardown()` sur `.onDisappear` pour
    /// libérer le surface au scroll out → la bulle retombe sur le thumbnail
    /// au scroll back. Distinct de `pause()` : ce dernier conserve le
    /// player + activeURL, donc surface remounté sur frame figée.
    public func release(urlString: String) {
        guard activeURL == urlString else { return }
        stop()
    }

    // MARK: - Picture-in-Picture
    //
    // Le contrôleur, son délégué et les drapeaux de transition vivent dans
    // `SharedPipEngine` ; sa façade publique vit dans
    // `SharedAVPlayerManager+Pip.swift`, d'où `pip` lisible du module.

    private(set) lazy var pip = SharedPipEngine(
        enginePlayer: { [weak self] in self?.player },
        isActive: { [weak self] in self?.isPipActive ?? false },
        setActive: { [weak self] in self?.isPipActive = $0 },
        haltPlayback: { [weak self] in self?.stop() },
        pausePlayback: { [weak self] in self?.pause() })

    // MARK: - Playback position persistence
    //
    // Resume-where-you-stopped: a saved position is honored only when it sits
    // comfortably inside the video. Strict mirror of `AudioPlaybackManager`'s
    // rule (same thresholds) so a video's resume behavior reads consistently
    // with a voice note's — we never resume within `resumeEdgeGuard` of either
    // edge, and tracks shorter than `minResumableDuration` are always replayed
    // whole.

    /// Whether `saved` is a position playback will actually honor on the next
    /// play. Single source of truth for the dead-zone rule: the seek path
    /// (`applyResumePositionIfAvailable`) and the persist path
    /// (`saveOrClearResumePosition`) both ask this.
    nonisolated public static func isResumable(
        _ saved: TimeInterval, totalDuration: TimeInterval
    ) -> Bool {
        VideoResumeRules.isResumable(saved, totalDuration: totalDuration)
    }

    /// Seeks to the saved resume position (if any) BEFORE playback starts.
    /// Called once per `load()` — from `play()` when the adopted item is
    /// already ready, otherwise from the `status` / `duration` sinks — guarded
    /// by `hasAppliedResumeThisLoad` (AVFoundation republishes `duration` more
    /// than once while the item loads).
    ///
    /// La tête d'un lecteur ADOPTÉ est souvent déjà sur la reprise
    /// (rendu au pool à sa place, joué pendant le geste) : aucun `seek`,
    /// seulement `play()`. Sinon UN `seek` tolérant (`PlaybackResumeLaw`), au
    /// lieu du `seek` précis qui décoderait depuis l'image-clé précédente sur un
    /// lecteur qui jouait déjà. Un `play()` demandé entre-temps part ici.
    ///
    /// La position servie par la passerelle comble l'ABSENCE locale, par
    /// la MÊME fonction que la vignette interroge pour teindre sa barre
    /// (`MediaResumeResolver`), et sur la paire de champs du médium VIDÉO
    /// (`lastWatchPositionMs` / `watchedComplete`).
    private func applyResumePositionIfAvailable() {
        guard !hasAppliedResumeThisLoad, let player, let item = player.currentItem else { return }
        let total = Self.finiteSeconds(item.duration)
        guard total > 0 || item.status != .unknown else { return }
        hasAppliedResumeThisLoad = true
        let saved = attachmentId.flatMap { attId in
            MediaResumeResolver.resumePosition(
                localPositionSeconds: VideoPlaybackPositionStore.shared.position(for: attId),
                servedConsumption: MediaResumeResolver.heldConsumption(servedConsumption, matching: attId),
                medium: .video,
                totalDuration: total,
                isEligible: Self.isResumable)
        }
        if case .seek(let target) = PlaybackResumeLaw.action(
            saved: saved, current: Self.finiteSeconds(player.currentTime())
        ) {
            seek(to: target, precise: false)
            // Le visionnage ouvert au `play()` qui suit part de la reprise, pas
            // de zéro : l'observateur périodique ne l'a pas encore relevée.
            if currentTime != target { currentTime = target }
        }
        guard playsWhenResumed else { return }
        playsWhenResumed = false
        play()
    }

    nonisolated static func finiteSeconds(_ time: CMTime) -> Double {
        let seconds = time.seconds
        return seconds.isFinite ? max(0, seconds) : 0
    }

    // MARK: - Observers

    private func setupObservers(for player: AVPlayer) {
        PlaybackPlayerCensus.shared?.track(player)
        // Le mute effectif se pose tout de suite : sans ça, une vidéo ouverte
        // après un mute en plein écran rendait le son sous l'icône muette.
        bindAudioTracks(to: player)
        if let item = player.currentItem { engineItems.insert(ObjectIdentifier(item)) }
        applyLoop(to: player)
        // La tête d'un lecteur adopté n'est pas à zéro : le visionnage
        // qui commencera au `play()` part de là, pas de la valeur effacée par
        // `cleanup()` — sinon la trace compterait de zéro à la reprise.
        let head = Self.finiteSeconds(player.currentTime())
        if currentTime != head { currentTime = head }

        // Le lecteur affiché suit la politique média vivante (#9880) : sa file
        // entière, boucle comprise, change de tampon quand l'appareil chauffe.
        MediaPolicyMonitor.shared.adopt(player, role: .watched)
        armTimeObserver(on: player, interval: MediaPolicyMonitor.shared.policy.timeObserverInterval)

        player.publisher(for: \.rate)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] rate in
                guard let self else { return }
                self.isPlaying = rate > 0
            }
            .store(in: &cancellables)

        // La durée suit l'élément EN COURS, et lui seul : un
        // successeur de boucle qui n'a pas encore relu la sienne garde celle
        // de son média au lieu de la faire retomber à zéro.
        //
        // Le KVO publie sur le fil qui a changé la valeur : un
        // `replaceCurrentItem` hors du main livrerait `compactMap`/`map` —
        // fermetures isolées au MainActor (MeeshyUI) — hors du main, et le
        // runtime trapperait. Le saut précède donc le premier opérateur, et
        // la durée de l'élément, KVO elle aussi, saute à son tour.
        player.publisher(for: \.currentItem)
            .receive(on: DispatchQueue.main)
            .compactMap { $0 }
            .map { $0.publisher(for: \.duration).receive(on: DispatchQueue.main) }
            .switchToLatest()
            .sink { [weak self] cmDuration in
                guard let self else { return }
                let held = PlaybackProgressLaw.heldDuration(
                    reported: cmDuration.seconds, known: self.duration, isLoopSuccessor: self.shouldLoop)
                if self.duration != held { self.duration = held }
                self.applyResumePositionIfAvailable()
            }
            .store(in: &cancellables)

        // La file a enchaîné sur le successeur : la tête publiée
        // repart avec l'image, sans attendre le tick suivant, et le tour
        // d'après reçoit son successeur ICI — pas à la notification de fin,
        // qui peut arriver avant l'enchaînement et laisser la file sans suite.
        player.publisher(for: \.currentItem)
            .receive(on: DispatchQueue.main)
            .dropFirst()
            .compactMap { $0 }
            .sink { [weak self] _ in
                guard let self, let player = self.player else { return }
                self.applyLoop(to: player)
                let head = Self.finiteSeconds(player.currentTime())
                if self.currentTime != head { self.currentTime = head }
            }
            .store(in: &cancellables)

        // Un élément prêt sans durée finie, ou en échec, libère aussi la
        // lecture retenue par la reprise.
        player.currentItem?.publisher(for: \.status)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                guard let self else { return }
                self.applyResumePositionIfAvailable()
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let self, let finished = notification.object as? AVPlayerItem,
                      self.engineItems.remove(ObjectIdentifier(finished)) != nil else { return }
                self.stretchTracker.completed(Int(self.duration * 1000))
                self.reportWatchProgress(complete: true)
                self.emitWatchSample(complete: true)
                self.watchClockStart = self.shouldLoop ? Date() : nil
                if self.shouldLoop {
                    // Boucle SANS couture : la file a déjà enchaîné sur
                    // le successeur, à son rythme — ni `seek`, ni `play()`
                    // (qui repasserait par le coordinateur et réactiverait la
                    // session audio à chaque tour). Le tour suivant reçoit son
                    // successeur. Sans file, la tête revient au début.
                    // Reset watchStartTime pour que la prochaine fin de cycle
                    // puisse encore report progress.
                    // Fin lue AVANT l'enchaînement de la file : elle
                    // enchaînera seule, et y ramener la tête rejouerait
                    // l'élément fini (`PlaybackLoopTurn`).
                    if PlaybackLoopTurn.action(
                        finishedIsCurrent: self.player?.currentItem === finished,
                        successorQueued: self.player.map { PlaybackLoopQueue.advancesToQueuedSuccessor($0) } ?? false
                    ) == .rewindCurrentItem {
                        self.engineItems.insert(ObjectIdentifier(finished))
                        self.seek(to: 0)
                        self.player?.rate = Float(self.playbackSpeed.rawValue)
                    }
                    if let player = self.player { self.applyLoop(to: player) }
                    self.stretchTracker.begin(0)
                    self.emitWatchSample()
                    self.watchStartTime = Date()
                } else {
                    // Comportement par défaut : tear-down complet → bubble
                    // re-render sur thumbnail (cf. commentaire historique).
                    self.watchStartTime = nil
                    self.isPlaying = false
                    self.seek(to: 0)
                    self.stop()
                }
            }
            .store(in: &cancellables)
    }

    // MARK: - Cleanup

    /// Chaque `@Published` n'est ré-assigné QUE s'il change : `@Published`
    /// publie sur `willSet`, valeur changée ou non, et ce `cleanup()` est
    /// atteint par `PlaybackCoordinator.willStartPlaying` depuis le
    /// `makeUIView` de CHAQUE canvas de scène que le fil construit — donc
    /// pendant une mise à jour de vue SwiftUI. Un moteur déjà à l'arrêt
    /// publierait neuf fois par carte, « Publishing changes from within view
    /// updates », et SwiftUI abandonnerait ses rendus : fil VIERGE au
    /// défilement (jumeau de `AudioPlaybackManager.resetState`).
    private func cleanup() {
        noteSessionSignal(.contentReleased)
        wantsPlayback = false
        finishPlaybackQoE(reason: sessionReachedEnd ? .completed : .swiped)
        // L'utilisateur quitte pendant la lecture : le visionnage en cours n'est
        // ni terminé ni mis en pause. Clos et envoyé AVANT toute remise à zéro,
        // sans quoi il serait perdu — ou pire, recollé à la vidéo suivante.
        if stretchTracker.hasOpenStretch {
            stretchTracker.dismissed(positionMs)
        }
        reportWatchProgress(complete: false)

        disarmTimeObserver()
        cancellables.removeAll()
        audioTracks.release()
        engineItems.removeAll()
        seekGeneration &+= 1
        seekInFlight = false
        pendingSeek = nil
        player?.pause()
        if player != nil { player = nil }
        if isPlaying { isPlaying = false }
        if currentTime != 0 { currentTime = 0 }
        if duration != 0 { duration = 0 }
        if playbackSpeed != .x1_0 { playbackSpeed = .x1_0 }
        watchStartTime = nil
        watchClockStart = nil
        lastHeartbeat = 0
        hasAppliedResumeThisLoad = false
        playsWhenResumed = false
        attachmentId = nil
        pip.reset()
        // Le contrôleur vient de partir, et son délégué avec lui : aucun
        // `didStop` ne viendra rabaisser le drapeau. Resté levé, il refuserait
        // le lecteur à toute surface en ligne.
        if isPipActive { isPipActive = false }
        // shouldLoop reset : ne traverse pas un changement d'attachment.
        // isForceMuted reset : intention par-surface TRANSITOIRE, ne traverse
        // pas non plus un changement d'attachment/surface.
        // isMuted NON reset : préférence globale session utilisateur.
        if shouldLoop { shouldLoop = false }
        if isForceMuted { isForceMuted = false }
    }
}
