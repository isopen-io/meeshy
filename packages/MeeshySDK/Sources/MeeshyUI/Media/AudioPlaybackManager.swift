import SwiftUI
import AVFoundation
import Combine
import os
import UIKit
import MeeshySDK

/// Le MOTEUR de lecture audio — extrait de `AudioPlayerView.swift` (#7212).
///
/// L'hôte pesait 1 806 lignes, 50 % au-dessus du plafond DUR de 1 200, et la
/// directive 2026-08-28 interdit d'AJOUTER à un fichier hors budget : on
/// extrait d'abord, on ajoute ensuite. La ligne de découpe est une
/// RESPONSABILITÉ — le moteur (session, seek, persistance, report d'écoute) ne
/// sait rien de la bulle qui le dessine, et la vue ne sait rien d'`AVAudioPlayer`.

@MainActor
public class AudioPlaybackManager: NSObject, ObservableObject {
    @Published public var isPlaying = false
    @Published public var progress: Double = 0
    @Published public var currentTime: TimeInterval = 0
    @Published public var duration: TimeInterval = 0
    @Published public var speed: PlaybackSpeed = .x1_0
    /// Le volume de l'écoute en cours, 0…1 (1 = niveau normal, #25948). Un autre
    /// vocal repart à 1 : un son baissé une fois ne rend pas muets les suivants.
    @Published public private(set) var volume: Double = 1
    @Published public var isLoading = false
    /// Le niveau du son JOUÉ, 0…1, lissé (`MeeshyVoiceLevelLaw`) — publié à
    /// chaque tic tant que `meteringEnabled` (#21889, onde vive du talkie).
    @Published public private(set) var outputLevel: Float = 0
    /// Mesure le niveau de sortie du lecteur en cours et des suivants. Coupé,
    /// le niveau retombe à zéro et le tic garde sa cadence d'économie.
    public var meteringEnabled = false {
        didSet {
            guard meteringEnabled != oldValue else { return }
            player?.isMeteringEnabled = meteringEnabled
            if !meteringEnabled { outputLevel = 0 }
            if player?.isPlaying == true { startProgressTimer() }
        }
    }
    /// Mirrors `SharedAVPlayerManager.shouldLoop` (the video engine): when
    /// `true`, natural end-of-playback seeks back to 0 and replays instead of
    /// tearing the engine down — used by the reels pager so an audio reel
    /// loops exactly like a video reel instead of going silent forever after
    /// one pass. Reset to `false` by `resetState()` on every new
    /// `play`/`playLocal` call, same as the video engine's `cleanup()` — the
    /// caller must opt back in per attachment, it never carries across tracks.
    @Published public var shouldLoop = false

    /// Profil de session transmis au MediaSessionCoordinator. Défaut
    /// `.transient` (fail-safe : un moteur oublié duck comme avant, sans
    /// jamais voler la carte Now Playing). Seul le moteur possédé par le
    /// ConversationAudioCoordinator (app) opte pour `.content`.
    public var sessionProfile: AudioSessionProfile = .transient

    /// `false` pour un moteur dont l'hôte traite lui-même les interruptions
    /// (le `ConversationAudioCoordinator` de l'app, qui sait aussi suspendre
    /// pour un appel Meeshy). Sinon le moteur se met en pause à une
    /// interruption et reprend à sa fin (#11040).
    public var respondsToSessionInterruptions = true

    /// `true` quand l'hôte a mis les autres médias en pause AVANT de faire
    /// parler ce moteur (vocal d'un commentaire écouté par-dessus un post, un
    /// réel ou une story, #24148) : démarrer n'arrête alors que les autres
    /// vocaux, et laisse la vidéo et le son des scènes gelés en place pour
    /// qu'ils reprennent à la fin du vocal.
    public var playsOverHeldMedia = false
    private var carriedFraction: Double?
    var interruptionLedger = InterruptionResumeLedger()
    var sessionSignalCancellables = Set<AnyCancellable>()
    /// `AVAudioSession.isOtherAudioPlaying` — injectable pour les témoins.
    var otherAudioIsPlaying: () -> Bool = { AVAudioSession.sharedInstance().isOtherAudioPlaying }

    public var onPlaybackFinished: (() -> Void)?

    /// BUG A (round 4) — opaque permission predicate consulted BEFORE any
    /// branch that *starts* or *resumes* playback (`play(urlString:)`,
    /// `playLocal(url:)`, the resume branch of `togglePlayPause()`). The SDK
    /// stays agnostic: it never imports app-side policy (e.g. `CallManager`).
    /// The app wires this to its CallKit guard so resuming a paused voice note
    /// during an active call — via the bubble tap, the lock-screen remote
    /// command, or any direct engine path — cannot steal the VoIP audio
    /// session. `nil` (default) means "always allowed". Returning `false`
    /// blocks ONLY start/resume; stop/pause are never gated.
    public var playbackPermissionGuard: (() -> Bool)?
    /// B3 fix — `@Published` so that observers (notably `AudioPlayerView` in
    /// the external-engine path) re-evaluate `handlePlayTap` gating logic
    /// the moment the coordinator swaps the loaded attachment. Without this,
    /// mutations stayed invisible to SwiftUI's dependency tracking and a
    /// rapid double-tap on the play button could resolve to a stale id.
    @Published public var attachmentId: String? {
        didSet {
            // Track switch (the shared engine is reassigned to a new audio
            // while the previous one is still loaded mid-playback): snapshot the
            // outgoing track's position so "resume where you stopped" survives
            // tapping another audio or skipping forward — not just pause/stop.
            guard oldValue != attachmentId, let outgoing = oldValue, player != nil else { return }
            saveResumePosition(currentTime, forAttachment: outgoing, totalDuration: duration)
        }
    }

    private var player: AVAudioPlayer?
    private var timer: Timer? {
        didSet { teardown.update { $0.timer = timer } }
    }
    private var loadTask: Task<Void, Never>? {
        didSet { teardown.update { $0.loadTask = loadTask } }
    }
    public private(set) var currentUrl: String?
    /// Le dernier chargement a échoué (hors ligne, 404, fichier illisible) : l'écran peut le dire et proposer de
    /// réessayer. Retombe à faux au prochain chargement ou à l'arrêt.
    @Published public private(set) var loadFailed = false
    /// Un lecteur existe vraiment pour `currentUrl` : un son seulement DEMANDÉ n'est pas chargé.
    public var hasLoadedPlayer: Bool { player != nil }
    private var listenStartTime: Date?

    /// Capture fidèle de l'interaction : une entrée par écoute réellement
    /// continue, avec son motif de fin. Un échantillonnage périodique perdrait
    /// un vocal d'une seconde ou une écoute abandonnée en 500 ms ; le lecteur,
    /// lui, connaît les frontières exactes.
    private var stretchTracker = PlaybackStretchTracker()

    /// Version linguistique que le lecteur a sous les yeux — piste traduite ou
    /// transcription affichée. Fournie par la vue, qui seule la connaît : le
    /// moteur ne lit aucun singleton (pureté SDK). `nil` ⇒ rien n'est déclaré,
    /// ce qui vaut mieux qu'inventer une langue.
    public var consumedLanguageProvider: (() -> String?)?

    /// La consommation SERVIE par la passerelle pour une pièce jointe donnée —
    /// remise par la vue, qui seule tient le modèle (pureté SDK : le moteur ne
    /// lit aucun singleton nommé Meeshy pour ça).
    ///
    /// Elle voyage AVEC l'identifiant qu'elle qualifie : un moteur PARTAGÉ
    /// change de piste sous la vue qui l'a nourri, et une consommation
    /// orpheline ferait reprendre un vocal à la position d'un AUTRE. La
    /// relecture passe par `MediaResumeResolver.heldConsumption`, le site
    /// unique que le moteur VIDÉO interroge aussi.
    private var servedConsumption: (attachmentId: String, value: MeeshyMediaConsumption?)?

    /// Déclare la consommation servie pour `attachmentId`. Une seule à la fois :
    /// le moteur ne lit jamais que la pièce jointe qu'il a chargée.
    public func setServedConsumption(
        _ consumption: MeeshyMediaConsumption?, for attachmentId: String
    ) {
        servedConsumption = (attachmentId, consumption)
    }

    private var positionMs: Int { Int((player?.currentTime ?? currentTime) * 1000) }

    /// Unification Étape C (slice 4) — session routée via `MediaSessionCoordinator`
    /// (source unique, refcomptée, call-aware via l'Étape B) au lieu d'un
    /// `setCategory`/`setActive` direct. Flag idempotent : `play` ne libère pas
    /// (resetState) puis ré-acquiert (no-op si déjà tenue) → pas de churn ; seul
    /// `stop()` libère. ⚠️ Unifie le ducking : ce moteur posait `options: []`
    /// (PAS de duck) → désormais `[.duckOthers]` comme tous les autres players.
    private var sessionRequested = false {
        didSet { teardown.update { $0.sessionRequested = sessionRequested } }
    }

    /// Ressources libérées par `deinit`, qui peut tourner hors du fil principal :
    /// `Timer.invalidate()` et `Task.cancel()` y sont sûrs, sans
    /// `MainActor.assumeIsolated`. Tenues à jour par les `didSet` des propriétés.
    private nonisolated struct PlaybackTeardownResources {
        var timer: Timer?
        var loadTask: Task<Void, Never>?
        var sessionRequested = false
        var lifecycleObserver: NSObjectProtocol?
    }
    private let teardown = TeardownBox(PlaybackTeardownResources())

    public override init() {
        super.init()
        PlaybackCoordinator.shared.register(self)
        observeAppLifecycle()
        observeSessionInterruptions()
    }

    /// Designated init that lets callers opt out of `PlaybackCoordinator`
    /// registration. The default `init()` keeps the historical
    /// auto-registration behavior (every call site that doesn't pass this
    /// new param stays unchanged). The opt-out is used by
    /// `AudioPlayerView` when a real external engine is provided, to avoid
    /// polluting the coordinator registry with an unused owned dummy whose
    /// only purpose is to satisfy SwiftUI's `@StateObject` lifetime.
    public init(registerWithCoordinator: Bool) {
        super.init()
        if registerWithCoordinator {
            PlaybackCoordinator.shared.register(self)
        }
        observeAppLifecycle()
        observeSessionInterruptions()
    }

    /// Persists the current playback position when the app resigns active
    /// (incoming call, app switcher, lock, imminent termination). This is the
    /// belt that covers an app kill mid-playback — pause/stop already persist
    /// on their own paths. No-op for engines without a loaded `attachmentId`
    /// (preview/owned dummies).
    private func observeAppLifecycle() {
        let token = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.persistPosition() }
        }
        teardown.update { $0.lifecycleObserver = token }
    }

    // MARK: - Audio session (routed through the single MediaSessionCoordinator)

    /// Acquiert la session `.playback` via le coordinator (idempotent). Awaité
    /// DANS le `loadTask` AVANT `playData` → session active avant lecture, sans
    /// race. Call-aware (Étape B) : ne touche pas la session pendant un appel.
    private func acquireSession() async {
        guard !sessionRequested else { return }
        sessionRequested = true
        try? await MediaSessionCoordinator.shared.request(
            role: .playback, playbackOptions: sessionProfile.categoryOptions
        )
    }

    /// Libère la session via le coordinator (refcompté : désactive au count 0).
    private func releaseSession() {
        guard sessionRequested else { return }
        sessionRequested = false
        Task { await MediaSessionCoordinator.shared.release() }
    }

    // MARK: - Play from remote URL (through cache)
    public func play(urlString: String) {
        // #15294 — la bulle d'un vocal en attente désigne la copie que l'outbox
        // garde sur l'appareil. Le cache refuse `file://` : la file de lecture
        // de la conversation, qui passe par ici, ne jouait rien.
        if let local = URL(string: urlString), local.isFileURL { return playLocal(url: local) }
        if let guardClosure = playbackPermissionGuard, !guardClosure() { return }
        PlaybackCoordinator.shared.willStartPlaying(audio: self)
        resetState()
        guard !urlString.isEmpty else { return }
        currentUrl = urlString
        isLoading = true

        let resolved = MeeshyConfig.resolveMediaURL(urlString)?.absoluteString ?? urlString

        loadTask = Task {
            await acquireSession()
            guard !Task.isCancelled else { return }
            do {
                let data = try await CacheCoordinator.shared.audio.data(for: resolved)
                guard !Task.isCancelled else { return }
                await playData(data)
            } catch {
                // Chargement REMPLACÉ (un autre vocal a été choisi) : son téléchargement continue
                // (`cancelsWithCaller: false`) et peut échouer bien plus tard — il ne parle plus au nom
                // du suivant, ni `isLoading` ni fin de lecture (la file sautait le vocal choisi).
                guard !Task.isCancelled else { return }
                Self.log.error("play(urlString) cache fetch echec (\(resolved, privacy: .public)): \(error.localizedDescription, privacy: .public)")
                isLoading = false
                // Même sortie que `playData` et `playLocal` : sans elle `currentUrl` restait posé sans lecteur, et le
                // toucher suivant reprenait un son jamais chargé — le disque ne répondait plus.
                currentUrl = nil
                loadFailed = true
                releaseSession()
                // B5 fix — notify the parent (coordinator / autoplay registry)
                // that this audio is done so the queue can advance past the
                // broken head. Without this the queue stalled silently on
                // 404 / offline / malformed-URL failures. Safe to call
                // unconditionally from the catch branch: AVAudioPlayer was
                // never instantiated, so `handlePlaybackFinished` will not
                // fire later from `audioPlayerDidFinishPlaying`, ruling out
                // double advance.
                onPlaybackFinished?()
            }
        }
    }

    /// Joue une autre version de la MÊME voix en reprenant là où elle en était : la part écoutée se garde, les secondes
    /// n'ont pas de sens d'une langue à l'autre.
    public func playVariant(urlString: String) {
        let fraction = progress
        play(urlString: urlString)
        carriedFraction = fraction > 0 && fraction < 1 ? fraction : nil
    }

    // MARK: - Play from local file
    public func playLocal(url: URL) {
        if let guardClosure = playbackPermissionGuard, !guardClosure() { return }
        PlaybackCoordinator.shared.willStartPlaying(audio: self)
        resetState()
        currentUrl = url.absoluteString
        // Pre-flight : vérifie l'existence du fichier AVANT d'ouvrir une
        // audio session. Sans ce check, `Data(contentsOf:)` jetait, le
        // `catch {}` historique avalait l'erreur, et le preview composer
        // restait silencieusement muet ("le bouton play ne joue rien").
        let fm = FileManager.default
        if url.isFileURL, !fm.fileExists(atPath: url.path) {
            Self.log.error("playLocal: fichier introuvable -> \(url.path, privacy: .public)")
            isLoading = false
            return
        }
        loadTask = Task {
            await acquireSession()
            guard !Task.isCancelled else { return }
            // #7010 — `Task { }` HÉRITE du MainActor ; `AudioBytesLoader` part vraiment.
            let bytes = await AudioBytesLoader.bytes(at: url)
            guard !Task.isCancelled else { return }
            guard let data = bytes else {
                Self.log.error("playLocal echec (\(url.lastPathComponent, privacy: .public)): octets illisibles")
                // Même sortie que les échecs de `play(urlString:)` et de `playData` : sans elle la session
                // restait tenue et la file ne passait jamais au vocal suivant.
                isLoading = false
                currentUrl = nil
                loadFailed = true
                releaseSession()
                onPlaybackFinished?()
                return
            }
            await playData(data)
        }
    }

    /// Logger dédié — `os.Logger` subsystem `me.meeshy.app`, catégorie
    /// `audio-playback`. Permet de filtrer rapidement dans Console.app
    /// quand un preview ne déclenche aucune lecture audible.
    private static let log = MeeshyLog.logger(.audioPlayback)

    /// Décodage et préparation HORS du MainActor (#9702) ; une piste changée
    /// pendant ce temps (`resetState` annule `loadTask`) n'est pas jouée.
    private func playData(_ data: Data) async {
        let prepared = await AudioBytesLoader.preparedPlayer(from: data)
        guard !Task.isCancelled else { return }
        switch prepared {
        case .failure(let error):
            Self.log.error("playData AVAudioPlayer init echec (\(data.count, privacy: .public)o): \(error.localizedDescription, privacy: .public)")
            isLoading = false
            loadFailed = true
            // Même sortie que l'échec de téléchargement : sans elle la file restait sur ce vocal, le bouton
            // lecture ne rechargeait rien et la session audio n'était jamais rendue.
            currentUrl = nil
            releaseSession()
            onPlaybackFinished?()
        case .success(let box):
            let ready = box.player
            player = ready
            ready.delegate = self
            ready.isMeteringEnabled = meteringEnabled
            ready.rate = Float(speed.rawValue)
            ready.volume = Float(volume)
            duration = ready.duration
            applyResumePositionIfAvailable()
            ready.play()
            isPlaying = true
            isLoading = false
            listenStartTime = Date()
            stretchTracker.begin(positionMs)
            startProgressTimer()
        }
    }

    // MARK: - Controls
    private func resetState() {
        player?.stop()
        player = nil
        // Un arrêt pendant le chargement laissait la bulle sur son indicateur, la tâche annulée sortant sans le
        // remettre.
        if isLoading { isLoading = false }
        if loadFailed { loadFailed = false }
        if volume != 1 { volume = 1 }
        timer?.invalidate()
        timer = nil
        if isPlaying { isPlaying = false }
        carriedFraction = nil
        if progress != 0 { progress = 0 }
        if currentTime != 0 { currentTime = 0 }
        // B2 fix — clear the listen analytics window so a fresh `play()` of a
        // different track does not inherit the prior track's start time and
        // post `reportListenProgress` against the wrong attachment. The new
        // track's `listenStartTime` is set in `playData(_:)` on actual start.
        // L'écoute en cours s'arrête sans être ni terminée ni mise en pause :
        // clos et envoyé AVANT d'effacer la fenêtre d'analyse, sans quoi elle
        // serait perdue — ou pire, recollée à la piste suivante.
        if stretchTracker.hasOpenStretch {
            stretchTracker.dismissed(positionMs)
        }
        reportListenProgress(complete: false)
        listenStartTime = nil
        loadTask?.cancel()
        loadTask = nil
        // Never carries across tracks — mirrors SharedAVPlayerManager.cleanup()
        // resetting shouldLoop=false; the caller re-opts-in per attachment.
        if shouldLoop { shouldLoop = false }
    }

    public func stop() {
        _ = interruptionLedger.handle(.contentReleased)
        persistPosition()
        resetState()
        currentUrl = nil
        releaseSession()
    }

    public func togglePlayPause() {
        guard let player = player else { return }
        if player.isPlaying {
            _ = interruptionLedger.handle(.userPaused)
            player.pause()
            isPlaying = false
            timer?.invalidate()
            stretchTracker.pause(positionMs)
            reportListenProgress(complete: false)
            persistPosition()
            // La musique que ce son avait coupée reprend dans ≈ 3 s, sauf relance (#11039).
            MediaSessionCoordinator.shared.releaseAfterUserPause()
        } else {
            // BUG A (round 4) — gate ONLY the resume branch. Pausing is always
            // allowed; resuming during a call must not steal the VoIP session.
            if let guardClosure = playbackPermissionGuard, !guardClosure() { return }
            _ = interruptionLedger.handle(.userStartedPlayback)
            // La session a pu être rendue pendant la pause : la reprendre.
            MediaSessionCoordinator.shared.activateContentPlayback(.audible)
            PlaybackCoordinator.shared.willStartPlaying(audio: self)
            player.rate = Float(speed.rawValue)
            player.play()
            isPlaying = true
            listenStartTime = listenStartTime ?? Date()
            stretchTracker.begin(positionMs)
            startProgressTimer()
        }
    }

    /// Pause explicite pour interruption système / changement de route.
    /// Contrairement à `togglePlayPause()`, sans effet si le player a déjà
    /// été mis en pause par le système (le toggle RELANCERAIT dans ce cas).
    public func pause() {
        guard player != nil, isPlaying else { return }
        player?.pause()
        isPlaying = false
        timer?.invalidate()
        stretchTracker.pause(positionMs)
        reportListenProgress(complete: false)
        persistPosition()
    }

    /// Reprise après interruption système : la session a pu être désactivée
    /// par l'OS — la réactiver de façon synchrone (call-aware, sans toucher
    /// le refcount) avant de relancer le player conservé.
    public func resumeFromInterruption() {
        guard let player, !isPlaying else { return }
        if let guardClosure = playbackPermissionGuard, !guardClosure() { return }
        MediaSessionCoordinator.shared.activateContentPlayback(.audible)
        PlaybackCoordinator.shared.willStartPlaying(audio: self)
        player.rate = Float(speed.rawValue)
        player.play()
        isPlaying = true
        listenStartTime = listenStartTime ?? Date()
        stretchTracker.begin(positionMs)
        startProgressTimer()
    }

    public func seek(to fraction: Double) {
        guard let player = player else { return }
        let target = fraction * player.duration
        // Relevé AVANT le déplacement : c'est jusque-là que l'écoute a porté.
        // Le traqueur ignore de lui-même un déplacement à l'arrêt.
        stretchTracker.seek(from: positionMs, to: Int(target * 1000))
        player.currentTime = target
        currentTime = target
        progress = fraction
    }

    public func seekToTime(_ time: Double) {
        guard let player = player, player.duration > 0 else { return }
        let fraction = time / player.duration
        seek(to: min(1, max(0, fraction)))
    }

    public func skip(seconds: Double) {
        guard let player = player else { return }
        let target = max(0, min(player.duration, player.currentTime + seconds))
        stretchTracker.seek(from: positionMs, to: Int(target * 1000))
        player.currentTime = target
        currentTime = target
        progress = player.duration > 0 ? target / player.duration : 0
    }

    public func setSpeed(_ newSpeed: PlaybackSpeed) {
        speed = newSpeed
        player?.rate = Float(speed.rawValue)
    }

    public func setVolume(_ newVolume: Double) {
        volume = min(max(newVolume, 0), 1)
        player?.volume = Float(volume)
    }

    public func cycleSpeed() {
        setSpeed(speed.next())
    }

    // MARK: - Playback Finished (called by delegate)
    private func handlePlaybackFinished() {
        let finishedUrl = currentUrl
        // Le média est allé au bout tout seul : la frontière n'est ni une pause
        // ni un abandon, et l'écart se lit dans la trace.
        stretchTracker.completed(Int(duration * 1000))
        reportListenProgress(complete: true)
        // Natural end → forget the saved RESUME position so a later re-listen
        // starts from 0, but remember the media as fully CONSUMED so the bubble
        // keeps tinting the waveform at rest.
        if let attId = attachmentId {
            MediaConsumptionStore.shared.record(fraction: 1, complete: true, for: attId)
            AudioPlaybackPositionStore.shared.clear(for: attId)
        }
        // Reels pager parity — mirrors SharedAVPlayerManager's video loop:
        // seek back to 0 and replay, keeping the player + session alive,
        // instead of tearing everything down. Without this an audio reel
        // stopped for good after one pass while its video-reel sibling looped
        // forever (incohérence pager réels).
        if shouldLoop, let player {
            player.currentTime = 0
            currentTime = 0
            progress = 0
            listenStartTime = Date()
            stretchTracker.begin(0)
            player.play()
            isPlaying = true
            startProgressTimer()
            return
        }
        timer?.invalidate()
        timer = nil
        player = nil
        isPlaying = false
        progress = 0
        currentTime = 0
        listenStartTime = nil
        onPlaybackFinished?()
        if let url = finishedUrl {
            relayEndToAutoplayRegistry(finishedUrl: url)
        }
        currentUrl = nil
    }

    // MARK: - Listen Progress Reporting
    private func reportListenProgress(complete: Bool) {
        guard let attId = attachmentId else { return }
        guard let start = listenStartTime else { return }
        let listenedSeconds = Date().timeIntervalSince(start)
        // Vidée AVANT la garde, et jamais après : un retour anticipé laisserait
        // la trace dans le traqueur, qui l'attribuerait ensuite à la piste
        // SUIVANTE. Le seuil de 3 s protège le réseau, pas la mesure — une trace
        // non vide vaut d'être envoyée, même pour une écoute de 500 ms.
        let stretches = stretchTracker.drain()
        guard complete || listenedSeconds >= 3 || !stretches.isEmpty else { return }
        let positionMs = Int(currentTime * 1000)
        let totalDurationMs = Int(duration * 1000)
        let language = consumedLanguageProvider?()

        let body = AttachmentStatusBody(
            action: "listened",
            playPositionMs: positionMs,
            durationMs: totalDurationMs,
            complete: complete,
            stretches: stretches,
            language: language
        )
        AttachmentStatusReporter.report(attachmentId: attId, body: body)
    }

    // MARK: - Playback position persistence
    //
    // Resume-where-you-stopped: a saved position is honored only when it sits
    // comfortably inside the track. We never resume within `resumeEdgeGuard`
    // of either edge — a position glued to 0 adds nothing, and one glued to
    // the end would replay the last instant then immediately finish.

    /// Tracks shorter than this are never resumed (a 1s voice note is replayed
    /// whole). Also gates `persistPosition` so we don't store noise.
    nonisolated private static let minResumableDuration: TimeInterval = 2.0
    /// Dead-zone at both ends of the track, in seconds.
    nonisolated private static let resumeEdgeGuard: TimeInterval = 1.0

    /// Whether `saved` is a position playback will actually honor on the next
    /// play. Single source of truth for the dead-zone rule: the seek path
    /// (`applyResumePositionIfAvailable`), the store path (`saveResumePosition`)
    /// and the bubble's elapsed timecode all ask this, so the UI can never
    /// advertise a resume point the engine would silently ignore.
    nonisolated public static func isResumable(
        _ saved: TimeInterval, totalDuration: TimeInterval
    ) -> Bool {
        totalDuration >= minResumableDuration
            && saved > resumeEdgeGuard
            && saved < totalDuration - resumeEdgeGuard
    }

    /// Seeks to the saved resume position (if any) BEFORE playback starts.
    /// Called from `playData(_:)` once `duration` is known and the player is
    /// prepared but not yet playing.
    ///
    /// #7212 — la position servie par la passerelle comble l'ABSENCE locale,
    /// par la MÊME fonction que la bulle interroge pour composer son timecode
    /// (`MediaResumeResolver`). Deux descentes séparées feraient afficher 0:45
    /// au-dessus d'une lecture qui démarre à 0:00 : un contrôle qui ment, pire
    /// que la reprise absente qu'on corrige.
    private func applyResumePositionIfAvailable() {
        guard let attId = attachmentId, let player else { return }
        if let fraction = carriedFraction {
            carriedFraction = nil
            player.currentTime = fraction * duration
            currentTime = player.currentTime
            progress = fraction
            return
        }
        guard let saved = MediaResumeResolver.resumePosition(
            localPositionSeconds: AudioPlaybackPositionStore.shared.position(for: attId),
            servedConsumption: MediaResumeResolver.heldConsumption(servedConsumption, matching: attId),
            medium: .audio,
            totalDuration: duration,
            isEligible: Self.isResumable)
        else { return }
        player.currentTime = saved
        currentTime = saved
        progress = duration > 0 ? saved / duration : 0
    }

    /// Persists the current elapsed time for the active attachment, or clears
    /// it when playback sits at either edge (nothing meaningful to resume).
    /// Safe no-op when no attachment is loaded.
    private func persistPosition() {
        guard let attId = attachmentId else { return }
        // Record the at-rest consumption fraction (monotonic) so a partially
        // listened voice note keeps its waveform tint after scroll / relaunch.
        if duration > 0 {
            MediaConsumptionStore.shared.record(fraction: currentTime / duration, complete: false, for: attId)
        }
        saveResumePosition(currentTime, forAttachment: attId, totalDuration: duration)
    }

    /// Saves `elapsed` as the resume point for `id`, or clears any stored
    /// position when `elapsed` sits at either edge of the track (nothing
    /// meaningful to resume). Short tracks are never stored.
    private func saveResumePosition(_ elapsed: TimeInterval, forAttachment id: String, totalDuration: TimeInterval) {
        guard totalDuration >= Self.minResumableDuration else { return }
        if Self.isResumable(elapsed, totalDuration: totalDuration) {
            AudioPlaybackPositionStore.shared.save(elapsed, for: id)
        } else {
            AudioPlaybackPositionStore.shared.clear(for: id)
        }
    }

    // MARK: - Timer
    //
    // Perf budget: the previous 20 Hz tick (0.05 s) was the
    // single biggest CPU drain during sustained audio playback because
    // every wakeup re-published `currentTime` + `progress` through the
    // coordinator cascade → invalidated every `@ObservedObject coordinator`
    // observer (mini-player, etc.) at 20 Hz. Dropping to 10 Hz halves the
    // wakeups and is visually indistinguishable on the waveform / progress
    // chip (both round to 0.01-resolution display anyway). Additionally,
    // we skip writes whose delta is below a perceptible threshold to
    // collapse the Combine downstream into ~5 Hz of distinct values.
    private static let progressTickInterval: TimeInterval = 0.1
    /// Une onde vive à 10 Hz saccade : la mesure seule tique à 30 Hz.
    private static let meteredTickInterval: TimeInterval = 1.0 / 30.0
    /// `currentTime` is exposed in seconds with 100ms display granularity
    /// (`MediaFormat.duration` truncates below that). Any smaller delta is
    /// invisible to the user and only generates wasted re-renders.
    private static let currentTimeWriteThresholdSeconds: TimeInterval = 0.05
    /// `progress` drives a 200-ish-pixel waveform; sub-half-pixel deltas
    /// yield no visible change. 0.002 (=0.2%) is a comfortable cutoff.
    private static let progressWriteThreshold: Double = 0.002

    private func startProgressTimer() {
        timer?.invalidate()
        // Le minuteur tire sur le run loop principal qui l'a planifié : le
        // corps y est déjà isolé, une `Task` par tick n'ajoutait qu'une
        // allocation et un saut de file (#9702).
        let interval = meteringEnabled ? Self.meteredTickInterval : Self.progressTickInterval
        timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.publishProgressTick()
            }
        }
    }

    private func publishProgressTick() {
        guard let player, player.isPlaying else { return }
        let newTime = player.currentTime
        // Le traqueur ne crée rien ici : il retient seulement la dernière
        // position connue, pour pouvoir clore proprement une écoute dont
        // la position finale serait illisible (fermeture brutale).
        stretchTracker.observe(Int(newTime * 1000))
        let newProgress = player.duration > 0 ? newTime / player.duration : 0
        if meteringEnabled {
            player.updateMeters()
            outputLevel = MeeshyVoiceLevelLaw.smoothed(
                previous: outputLevel,
                target: MeeshyVoiceLevelLaw.level(decibels: player.averagePower(forChannel: 0))
            )
        }
        if abs(newTime - currentTime) >= Self.currentTimeWriteThresholdSeconds {
            currentTime = newTime
        }
        if abs(newProgress - progress) >= Self.progressWriteThreshold {
            progress = newProgress
        }
    }

    // C fix — `Timer.invalidate()` and `Task.cancel()` are thread-safe, so we
    // call them directly. `MainActor.assumeIsolated` from a non-main thread is
    // a precondition crash (see lesson feedback_swift6_concurrency_pitfalls:
    // @MainActor deinit pitfall) and the last release can happen off-main.
    nonisolated deinit {
        teardown.releaseNow { resources in
            resources.timer?.invalidate()
            resources.loadTask?.cancel()
            if let observer = resources.lifecycleObserver {
                NotificationCenter.default.removeObserver(observer)
            }
            // Dealloc avec session encore tenue (chemin sans `stop()` — vue
            // détruite sans onDisappear) : sans cette libération le refcount du
            // MediaSessionCoordinator ne retombait jamais à 0 → session audio
            // active (ducking) pour tout le process et release() sous-compté.
            if resources.sessionRequested {
                Task { await MediaSessionCoordinator.shared.release() }
            }
        }
    }

    @MainActor public func unregisterFromCoordinator() {
        PlaybackCoordinator.shared.unregister(self)
    }

    // MARK: - Autoplay Registry (static)
    // Keyé par id d'attachement (stable) et non par URL : l'URL optimiste
    // `file://` est remplacée par l'URL serveur après upload — une entrée
    // enregistrée sous l'ancienne URL devenait introuvable au disappear et
    // retenait son moteur (closure forte) pour toute la vie du process. Le
    // déclenchement reste matché par URL (c'est celle que le player vient de
    // finir) ; une ré-apparition met l'entrée à jour via le dedupe par id.
    private static var autoplayRegistry: [(id: String, url: String, play: () -> Void)] = []

    public static func registerAutoplay(id: String, url: String, play: @escaping () -> Void) {
        autoplayRegistry.removeAll { $0.id == id }
        autoplayRegistry.append((id: id, url: url, play: play))
    }

    public static func unregisterAutoplay(id: String) {
        autoplayRegistry.removeAll { $0.id == id }
    }

    /// Faux pour un moteur dont le PROPRIÉTAIRE enchaîne lui-même les pistes
    /// (le coordinateur d'une conversation, qui suit sa file). Le registre
    /// statique ne connaît que l'ordre d'apparition des bulles : relayer la fin
    /// d'une piste du coordinateur y faisait repartir la bulle apparue AVANT
    /// elle, en remontant le fil, sans regarder l'auteur (#10730).
    public var relaysEndToAutoplayRegistry = true

    func relayEndToAutoplayRegistry(finishedUrl: String) {
        guard relaysEndToAutoplayRegistry else { return }
        Self.triggerAutoplayNext(afterUrl: finishedUrl)
    }

    private static func triggerAutoplayNext(afterUrl: String) {
        guard let idx = autoplayRegistry.firstIndex(where: { $0.url == afterUrl }) else { return }
        let next = idx - 1
        guard next >= 0 else { return }
        autoplayRegistry[next].play()
    }
}

// MARK: - Enregistrement (#11042)
extension AudioPlaybackManager {
    /// Le lecteur à baisser pendant un enregistrement : celui qui joue.
    var audibleVolumeTarget: (any PlaybackVolumeTarget)? {
        isPlaying ? player : nil
    }
}

// MARK: - AVAudioPlayerDelegate
extension AudioPlaybackManager: AVAudioPlayerDelegate {
    nonisolated public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        // La fin d'un lecteur REMPLACÉ entre-temps (vocal B lancé avant ce saut
        // sur le MainActor) ne termine pas B, n'avance pas la file et ne grave
        // pas B « écouté en entier ».
        let finished = ObjectIdentifier(player)
        Task { @MainActor in
            guard let current = self.player, ObjectIdentifier(current) == finished else { return }
            self.handlePlaybackFinished()
        }
    }
}

