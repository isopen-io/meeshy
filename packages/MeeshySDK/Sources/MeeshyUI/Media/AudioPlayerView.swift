import SwiftUI
import AVFoundation
import Combine
import os
import UIKit
import MeeshySDK

public struct AudioPlayerView: View {
    public let attachment: MeeshyMessageAttachment
    public let context: MediaPlayerContext

    /// Tenue de rendu — voir `AudioPlayerChrome`. `.card` = rendu historique,
    /// aucun site d'appel existant ne change.
    public var chrome: AudioPlayerChrome = .card

    /// #21889 — la note ne dit que son avancement (décompte, pourcentage,
    /// durée totale) : voir `AudioPlayerChromePlan.progressOnly()`. Paramètre
    /// OPAQUE : c'est l'app qui sait qu'un talkie le demande (SDK Purity).
    public var progressOnly: Bool = false

    /// #21889 — `false` : le lecteur ne dessine pas de cadre à lui (fond et
    /// bord de la carte) ; ses marges restent. L'app le décide (une bulle a
    /// déjà son cadre).
    public var framed: Bool = true

    /// #21889 — l'onde suit en direct le niveau du son joué, lu sur le moteur
    /// de lecture (`AudioPlaybackManager.outputLevel`), sans second lecteur.
    /// L'app le décide (un talkie le demande).
    public var animatesWaveWithLevel: Bool = false

    /// #25948 — `false` : ni pourcentage, ni minuteur ; l'anneau et l'onde
    /// suffisent à dire l'avancement. L'app le décide (hors conversation,
    /// commentaire et plein écran).
    public var showsProgressText: Bool = true

    public var accentColor: String = MeeshyColors.brandPrimaryHex
    public var transcription: MessageTranscription? = nil
    public var translatedAudios: [MessageTranslatedAudio] = []
    /// Prisme Linguistique: the language code the transcription STRIP should
    /// default to, resolved by the caller (app) the same way
    /// `preferredTranslation` resolves text — `nil` (default, unchanged for
    /// every existing call site) means "show the original". The SDK stays
    /// agnostic of the resolution rule itself (systemLanguage > regional >
    /// custom > deviceLocale); it only renders whichever code it is handed.
    /// Prisme audio-follow — this now ALSO seeds playback: a
    /// non-nil/non-"orig" value marks `hasExplicitAudioLanguage = true` in
    /// `init`, so the matching translated audio track (if one exists) plays
    /// automatically, exactly like the transcription strip. See
    /// `hasExplicitAudioLanguage`'s doc for the full contract.
    public var initialTranscriptionLanguage: String? = nil

    /// D-AUDIO-03 — réserve la hauteur du bloc de transcription (shimmer)
    /// même quand `isTranscribing` (l'état "Transcrire" tapé localement)
    /// est `false`, pour couvrir la fenêtre PASSIVE entre la réception d'un
    /// audio et l'arrivée de sa transcription serveur. Calculée par
    /// l'appelant (`AudioTranscriptionPending.shouldReserveHeight`, app-side
    /// via `AudioBubbleRouter`) à partir de ce qu'il connaît déjà — la date
    /// de la pièce jointe et la présence d'une transcription — jamais lue
    /// depuis `Date()` ici (Zero Unnecessary Re-render). Défaut `false` :
    /// tout site d'appel existant qui ne le passe pas garde le comportement
    /// d'avant (aucune réservation hors `isTranscribing`).
    public var reserveTranscriptionHeight: Bool = false

    /// Opt-out d'AFFICHAGE (#4956) : quand `false`, une transcription déjà
    /// disponible n'est pas montrée automatiquement — la bulle rend le même
    /// CTA « Transcrire » que l'absence de transcription, et un tap RÉVÈLE le
    /// texte déjà là (aucun appel réseau, `onRequestTranscription` n'est pas
    /// invoqué). Paramètre OPAQUE : le SDK ne sait pas que ce booléen vient
    /// d'une préférence nommée `autoTranscribeIncoming` ni de la règle
    /// "toujours vrai pour mes propres messages" — c'est `AudioBubbleRouter`
    /// (app) qui la résout et transmet le résultat (SDK Purity). Défaut
    /// `true` : tout site d'appel existant garde le comportement d'avant
    /// (affichage dès que `displaySegments` n'est pas vide).
    public var autoRevealTranscription: Bool = true

    public var onFullscreen: (() -> Void)? = nil
    public var onRequestTranscription: (() -> Void)? = nil
    public var onDelete: (() -> Void)? = nil
    public var onEdit: (() -> Void)? = nil
    public var onPlayingChange: ((Bool) -> Void)? = nil
    /// Optional play-tap router for callers that own the playback engine and
    /// the audio queue (e.g. a `ConversationAudioCoordinator`). When provided,
    /// taps on the play button delegate to this closure as long as the
    /// underlying engine isn't already loaded with THIS attachment — i.e. as
    /// long as starting playback for this bubble requires the parent to set
    /// up the queue / active-context first. Once the engine is loaded
    /// (`player.attachmentId == attachment.id`), play/pause routes through
    /// the engine directly so subsequent toggles are instantaneous and don't
    /// rebuild the queue. Backward-compat: when nil, behavior is unchanged.
    private var onPlayRequest: (() -> Void)? = nil
    private var externalLanguage: Binding<String?>?
    private var topSlot: AnyView?
    private var bottomSlot: AnyView?
    private var availability: AudioAvailability
    private var onDownload: (() -> Void)?

    // Owned-by-default engine. Created once per view lifetime via
    // `@StateObject`. When the caller injects an `externalPlayer`, this
    // owned instance stays inert (no audio session, never asked to play).
    // We opt it out of `PlaybackCoordinator` registration in that case
    // to keep the registry clean — see `AudioPlaybackManager.init(registerWithCoordinator:)`.
    @StateObject private var ownedPlayer: AudioPlaybackManager
    @StateObject private var waveformAnalyzer = AudioWaveformAnalyzer()
    /// Le spectre d'un talkie, analysé sur la piste JOUÉE (#21694) ; vide pour les autres formes.
    @StateObject private var spectrogram = AudioSpectrogram()
    // External engine, when provided by a parent coordinator. Wrapping it
    // in `@ObservedObject` is required so SwiftUI re-renders the body on
    // `@Published` changes coming from the externally-owned engine.
    // When `externalPlayer == nil`, this wraps a shared no-op singleton
    // (`AudioPlayerView.sharedNoopExternal`) — its mutations are never
    // observed because the computed `player` falls back to `ownedPlayer`,
    // and the static identity avoids per-init churn.
    @ObservedObject private var observedExternalPlayer: AudioPlaybackManager
    // Internal (not `private`) so `@testable import` can observe the
    // resolution decision from MeeshyUITests without exposing it publicly.
    internal let usesExternalPlayer: Bool

    /// Engine actually driving playback / observed by the body. Resolves to
    /// `observedExternalPlayer` when an external engine was injected, else
    /// to `ownedPlayer`. Both are observed via property wrappers, so any
    /// `@Published` mutation on the resolved engine re-renders the view.
    /// Internal (not `private`) — read from `AudioPlayerView+Transcription.swift`
    /// (karaoké seek / active-segment resolution), a sibling extension file.
    var player: AudioPlaybackManager {
        usesExternalPlayer ? observedExternalPlayer : ownedPlayer
    }

    /// Shared no-op engine used as the `observedExternalPlayer` placeholder
    /// whenever the caller did not inject an external engine. It is never
    /// asked to play and is intentionally NOT registered with
    /// `PlaybackCoordinator`. Using a single shared identity avoids
    /// allocating one throwaway `AudioPlaybackManager` per view init.
    @MainActor
    private static let sharedNoopExternal = AudioPlaybackManager(registerWithCoordinator: false)

    // Leaf view rendered once per audio bubble — observing the ThemeManager
    // singleton via @ObservedObject here would invalidate EVERY audio bubble
    // on screen on every theme publish (Zero Unnecessary Re-render,
    // CLAUDE.md). `colorScheme` is the blessed leaf-view alternative for a
    // simple dark/light read; ThemeManager.mode itself is kept in sync with
    // it (see `ThemeManager.syncWithSystem`).
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// « Réduire les animations », système ou forcé par l'app : lu par les
    /// bascules de ce fichier et de AudioPlayerView+Transcription.swift.
    var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    /// Seeded from `initialTranscriptionLanguage` in `init` (Prisme default),
    /// then owned by user interaction (language pill taps, `externalLanguage`)
    /// exactly like before. Internal (not `private`) so `@testable import`
    /// can observe the seeding decision from MeeshyUITests without exposing
    /// it publicly — same pattern as `usesExternalPlayer` above.
    @State internal var selectedAudioLanguage: String
    /// Prisme audio-follow — `selectedAudioLanguage` doubles as
    /// the Prisme-seeded transcription-STRIP default AND the playback
    /// language: this flag says whether `selectedAudioLanguage` should steer
    /// which audio track plays. Seeded in `init` to `true` when Prisme
    /// already resolved a real translation (`initialTranscriptionLanguage !=
    /// nil`/`!= "orig"`) — reversing the prior "B9 fix" policy that kept
    /// transcription-strip language and playback language independent by
    /// design. Also flips to `true` inside `switchToLanguage` on an explicit
    /// language-pill tap or `externalLanguage` binding change (idempotent —
    /// already `true` in that case). Consulted by `resolvePlaybackUrl` so
    /// `currentAudioUrl` only ever falls back to the original when NEITHER
    /// Prisme nor the user resolved a translated language. Internal for the
    /// same testability reason as `selectedAudioLanguage`.
    @State internal var hasExplicitAudioLanguage: Bool
    /// `true` between the moment the user taps "Transcrire"
    /// and the moment the server-pushed transcription lands in `transcription`.
    /// Drives the shimmer skeleton in `transcriptionBlock` — internal (not
    /// `private`) because that computed property now lives in the sibling
    /// extension file AudioPlayerView+Transcription.swift.
    @State internal var isTranscribing = false
    /// Le début du segment TOUCHÉ avant que la piste ne soit chargée (#24125).
    /// `seekToTime` est muet sans moteur chargé : le toucher lance la lecture
    /// et la position s'applique quand la lecture part.
    @State private var pendingSegmentStart: Double?
    /// La vitesse réglée avant que le moteur partagé ne joue ce vocal (#25943).
    @State internal var pendingSpeed: PlaybackSpeed?
    /// Tenue CARTE seule : la transcription longue est-elle dépliée ? Le
    /// chevron la bascule sur place, la bulle ayant la place de s'étendre.
    /// Internal — read by `body` (`.animation(value:)`) here AND by
    /// `transcriptionBlock`/`expandToggleButton` in the extension file.
    @State internal var isTranscriptionExpanded = false
    /// Opt-out d'affichage (#4956) : posé par un tap sur le CTA « Transcrire »
    /// rendu quand `autoRevealTranscription == false` alors qu'une
    /// transcription existe déjà. Ne déclenche aucune requête réseau — la
    /// transcription est déjà là, ce tap ne fait que la révéler pour le
    /// reste de la vie de cette vue. Internal — lu et posé par
    /// `transcriptionBlock` (AudioPlayerView+Transcription.swift).
    @State internal var hasManuallyRevealedTranscription = false
    /// `true` pendant le drag de scrub sur la waveform. Publié via
    /// `MediaScrubbingPreferenceKey` pour que l'hôte (conteneur de swipe de
    /// bulle côté app) désengage ses gestes horizontaux le temps du scrub.
    /// `@GestureState` (pas `@State`) : SwiftUI le remet à `false`
    /// automatiquement si le drag est interrompu (appel entrant, arbitrage
    /// perdu face au parent) même quand `.onEnded` ne se déclenche jamais —
    /// un `@State` manuel resterait bloqué à `true` et désengagerait le swipe
    /// reply/forward de la bulle indéfiniment.
    @GestureState private var isUserScrubbing = false

    // isDark/accent/chromePlan: internal (not `private`) — read from both
    // this file's own player/waveform/chips sections AND from
    // AudioPlayerView+Transcription.swift, a sibling extension file.
    var isDark: Bool { colorScheme == .dark || context.isImmersive }
    var accent: Color { Color(hex: accentColor) }
    var chromePlan: AudioPlayerChromePlan {
        let plan = AudioPlayerChromePlan.plan(for: chrome)
        let essential = progressOnly ? plan.progressOnly() : plan
        return framed ? essential : essential.unframed()
    }

    /// Transmet au moteur la version linguistique que l'utilisateur a sous les
    /// yeux, pour qu'elle accompagne le rapport d'écoute.
    ///
    /// `"orig"` n'est pas un code de langue mais un sentinelle d'affichage : il
    /// se traduit par la langue de rédaction de l'audio, celle qui a réellement
    /// été entendue. Le moteur ne lit rien lui-même — pureté SDK.
    private func publishConsumedLanguage() {
        let displayed = selectedAudioLanguage == "orig"
            ? transcription?.language
            : selectedAudioLanguage
        player.consumedLanguageProvider = { displayed }
    }

    /// Remet au moteur la consommation SERVIE pour CETTE pièce jointe, afin que
    /// la reprise qu'il APPLIQUE soit celle que la bulle ANNONCE (#7212).
    ///
    /// Sans ce relais, `eligibleResumePosition` rendrait la position servie
    /// dans le timecode pendant que `applyResumePositionIfAvailable`, aveugle
    /// au serveur, démarrerait à 0:00 — la vue afficherait une reprise qui
    /// n'arrive jamais. La valeur voyage avec l'identifiant qu'elle qualifie :
    /// un moteur partagé chargé sur une AUTRE piste l'ignore.
    private func publishServedConsumption() {
        player.setServedConsumption(attachment.currentUserConsumption, for: attachment.id)
    }

    private var estimatedDuration: TimeInterval {
        let metadata = Double(attachment.duration ?? 0) / 1000.0
        if metadata > 0 { return metadata }
        return player.duration
    }

    public init<TopContent: View, BottomContent: View>(
        attachment: MeeshyMessageAttachment, context: MediaPlayerContext,
        chrome: AudioPlayerChrome = .card,
        progressOnly: Bool = false,
        framed: Bool = true,
        animatesWaveWithLevel: Bool = false,
        showsProgressText: Bool = true,
        accentColor: String = MeeshyColors.brandPrimaryHex, transcription: MessageTranscription? = nil,
        translatedAudios: [MessageTranslatedAudio] = [],
        initialTranscriptionLanguage: String? = nil,
        reserveTranscriptionHeight: Bool = false,
        autoRevealTranscription: Bool = true,
        onFullscreen: (() -> Void)? = nil,
        onRequestTranscription: (() -> Void)? = nil,
        onDelete: (() -> Void)? = nil, onEdit: (() -> Void)? = nil,
        onPlayingChange: ((Bool) -> Void)? = nil,
        externalLanguage: Binding<String?>? = nil,
        availability: AudioAvailability = .ready,
        onDownload: (() -> Void)? = nil,
        externalPlayer: AudioPlaybackManager? = nil,
        onPlayRequest: (() -> Void)? = nil,
        @ViewBuilder topContent: () -> TopContent = { EmptyView() },
        @ViewBuilder bottomContent: () -> BottomContent = { EmptyView() }
    ) {
        self.attachment = attachment; self.context = context; self.chrome = chrome
        self.progressOnly = progressOnly
        self.framed = framed
        self.animatesWaveWithLevel = animatesWaveWithLevel
        self.showsProgressText = showsProgressText
        self.accentColor = accentColor
        self.transcription = transcription; self.translatedAudios = translatedAudios
        self.initialTranscriptionLanguage = initialTranscriptionLanguage
        self.reserveTranscriptionHeight = reserveTranscriptionHeight
        self.autoRevealTranscription = autoRevealTranscription
        self._selectedAudioLanguage = State(
            initialValue: AudioPlayerView.resolveInitialTranscriptionLanguage(initialTranscriptionLanguage)
        )
        self._hasExplicitAudioLanguage = State(
            initialValue: AudioPlayerView.resolveInitialTranscriptionLanguage(initialTranscriptionLanguage) != "orig"
        )
        self.onFullscreen = onFullscreen; self.onRequestTranscription = onRequestTranscription
        self.onDelete = onDelete; self.onEdit = onEdit
        self.onPlayingChange = onPlayingChange
        self.onPlayRequest = onPlayRequest
        self.externalLanguage = externalLanguage
        self.availability = availability
        self.onDownload = onDownload
        // External engine wiring. When the caller passes an externally-owned
        // `AudioPlaybackManager` (e.g. a ConversationAudioCoordinator that
        // survives view hierarchy churn), the view observes THAT engine
        // and never touches its owned dummy. The dummy `ownedPlayer` is
        // still created (SwiftUI demands a non-optional `@StateObject`
        // initial value) but we opt it out of `PlaybackCoordinator` to
        // avoid polluting the registry with an unused weak reference.
        let usesExternal = externalPlayer != nil
        self.usesExternalPlayer = usesExternal
        self._ownedPlayer = StateObject(
            wrappedValue: AudioPlaybackManager(registerWithCoordinator: !usesExternal)
        )
        self._observedExternalPlayer = ObservedObject(
            wrappedValue: externalPlayer ?? AudioPlayerView.sharedNoopExternal
        )
        let top = topContent()
        self.topSlot = top is EmptyView ? nil : AnyView(top)
        let bottom = bottomContent()
        self.bottomSlot = bottom is EmptyView ? nil : AnyView(bottom)
    }

    // MARK: - Body
    public var body: some View {
        VStack(spacing: 0) {
            mainPlayer

            if chromePlan.showsLanguageStrip && !translatedAudios.isEmpty && !context.isCompact {
                languageSelector
                    .padding(.top, MeeshySpacing.xsPlus)
                    .transition(.opacity)
            }
        }
        .meeshyMotion(.rise, value: isTranscriptionExpanded)
        .onAppear {
            if player.isPlaying { player.meteringEnabled = animatesWaveWithLevel }
            // CRITICAL: when an external engine is injected, the parent owns
            // `attachmentId` (it tracks which audio the shared engine is
            // currently loaded with). Overwriting it here would clobber that
            // tracking the moment a second audio bubble appears on-screen
            // while another is playing — breaking the `handlePlayTap`
            // gate that relies on `player.attachmentId == attachment.id` to
            // decide between "route to parent" vs "toggle play/pause".
            if !usesExternalPlayer {
                player.attachmentId = attachment.id
            }
            publishConsumedLanguage()
            publishServedConsumption()
            // BUG A fix — the legacy static autoplay registry is the
            // auto-advance mechanism ONLY for the owned-engine path. When an
            // external coordinator engine drives this view, the coordinator
            // queue is the single source of auto-advance (`advanceQueue`).
            // Registering here would make the registry stomp the coordinator's
            // next head after a track finishes (double auto-advance → wrong
            // track plays). An INACTIVE parent-routed bubble has no external
            // engine yet still belongs to the coordinator: it must not register
            // either (`joinsLegacyAutoplay`, #10730). Unregistration by id in
            // `onDisappear` is harmless for a view that never registered.
            if Self.joinsLegacyAutoplay(usesExternalPlayer: usesExternalPlayer, routesPlayToParent: onPlayRequest != nil) {
                let autoplayUrl = attachment.fileUrl
                // Capture weak en défense : la closure vit dans un registre
                // STATIQUE — une entrée orpheline ne doit pas retenir le moteur.
                AudioPlaybackManager.registerAutoplay(id: attachment.id, url: autoplayUrl) { [weak autoplayEngine = player] in
                    guard let player = autoplayEngine else { return }
                    // Optimistic local audio can never load through the cache
                    // (DiskCacheStore.data(for:) rejects file://) — autoplay it
                    // straight from disk. See Sprint 3 RC3.2.
                    if autoplayUrl.hasPrefix("file://"), let localURL = URL(string: autoplayUrl) {
                        player.playLocal(url: localURL)
                    } else {
                        player.play(urlString: autoplayUrl)
                    }
                }
            }
            loadWaveformSamples()
        }
        .onDisappear {
            // Owned-engine teardown. The external-engine path (conversation
            // bubbles) is owned by a parent coordinator that survives view
            // hierarchy churn and intentionally keeps playing via the
            // mini-player + background continuation, so it must be left
            // untouched here.
            guard Self.shouldStopOwnedEngineOnDisappear(usesExternalPlayer: usesExternalPlayer) else { return }
            // Symmetrical to onAppear (BUG A fix): the legacy autoplay closure
            // is registered only in the owned-engine path. Désenregistré par
            // id : `attachment.fileUrl` peut avoir changé entre appear et
            // disappear (swap URL optimiste → serveur), l'id est stable.
            AudioPlaybackManager.unregisterAutoplay(id: attachment.id)
            // Leak fix — stop owned playback deterministically. Relying on ARC
            // to dealloc the `@StateObject` is non-deterministic, and once the
            // engine is unregistered from `PlaybackCoordinator` (next line) it
            // can no longer be silenced when a story or conversation claims
            // audio next — so post / feed-card audio would keep playing on top
            // of the next screen (e.g. bleed over a story). Stop BEFORE
            // unregistering so the audio is actually halted.
            player.stop()
            player.unregisterFromCoordinator()
        }
        // La langue affichée change → le moteur doit rapporter la NOUVELLE :
        // le fournisseur capture une valeur, pas une référence, donc il faut le
        // reposer à chaque bascule.
        .adaptiveOnChange(of: selectedAudioLanguage) { _, _ in
            audioLanguageDidChange()
        }
        .adaptiveOnChange(of: player.isPlaying) { _, playing in followPlayback(playing) }
        .adaptiveOnChange(of: externalLanguage?.wrappedValue) { _, newLang in
            let code = newLang ?? "orig"
            guard code != selectedAudioLanguage else { return }
            switchToLanguage(code)
        }
        // Reset the in-flight flags as soon as a fresh transcription lands.
        // Drives the fluid skeleton → text transition: the shimmer fades out
        // and the transcribed segments fade in within the same animation
        // window thanks to the `.transition(.opacity)` on each branch of
        // `transcriptionBlock`. Uses the SDK-wide `adaptiveOnChange` compat
        // shim so the iOS 17 two-param closure shape works back to iOS 16.
        .adaptiveOnChange(of: transcription) { _, newValue in
            if newValue != nil {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    isTranscribing = false
                }
            }
        }
    }

    /// La langue affichée a changé : le moteur rapporte la nouvelle, et le spectre suit la piste jouée (#21694).
    private func audioLanguageDidChange() {
        publishConsumedLanguage()
        loadSpectrum()
    }

    /// La lecture part ou s'arrête : l'hôte l'apprend, l'onde se décode, et le
    /// moteur ne mesure son niveau de sortie que pour une onde vive (#21889).
    private func followPlayback(_ playing: Bool) {
        onPlayingChange?(playing)
        guard playing else { return }
        loadWaveformSamples()
        player.meteringEnabled = animatesWaveWithLevel
        if let speed = pendingSpeed, usesExternalPlayer {
            pendingSpeed = nil
            player.setSpeed(speed)
        }
        if let start = pendingSegmentStart {
            pendingSegmentStart = nil
            player.seekToTime(start)
        }
    }

    /// Toucher un segment de la transcription : si la piste de CE vocal est
    /// chargée, on s'y place ; sinon le toucher LANCE la lecture, par le même
    /// chemin que le bouton play, et la position s'applique au départ (#24125).
    /// Avant, un segment touché avant le premier play ne faisait rien.
    func playFromSegment(_ start: Double) {
        if player.hasLoadedPlayer, player.attachmentId == attachment.id {
            player.seekToTime(start)
            return
        }
        pendingSegmentStart = start
        handlePlayTap()
    }

    private func switchToLanguage(_ code: String) {
        // Bug §1.1 fix: stop playback immediately instead of calling
        // player.play(urlString:) directly on the new language URL.
        // The previous behavior bypassed the availability gate, silently
        // streaming the translated audio when it wasn't cached. The parent
        // (AudioMediaView via the externalLanguage binding) re-resolves
        // availability for the new URL and triggers auto-DL (if policy
        // permits) or shows the download button. The user re-taps play,
        // which goes through handlePlayTap() — gated by availability.
        //
        // OWNED player only. With an EXTERNAL player (conversation), the
        // engine belongs to the parent coordinator, which follows the
        // language switch itself (playVariant keeps playing on the new
        // track) — stopping it here would kill the playback the parent
        // just re-launched in the new language (user 2026-08-18: switching
        // the flag must SWITCH the audio, not silence it).
        if !usesExternalPlayer { player.stop() }

        // Explicit user intent (pill tap / externalLanguage binding) always
        // marks the language explicit — idempotent if Prisme had already
        // seeded it true in `init`.
        hasExplicitAudioLanguage = true
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            selectedAudioLanguage = code
        }
    }

    // MARK: - Main Player
    /// Empile, dans cet ordre strict :
    /// 1. `topSlot` (reply) + son séparateur quand il existe
    /// 2. Les contrôles du player (play / waveform / time)
    /// 3. Le bloc de transcription (texte ou bouton "Transcrire") sans footer
    /// 4. `bottomSlot` (footer) ancré tout en bas, séparé par un unique
    ///    `Divider` quand quelque chose précède
    ///
    /// Cette structure garantit que `BubbleFooter` (timestamp + read receipts)
    /// reste toujours sous le player, jamais incrusté dans la transcription.
    private var mainPlayer: some View {
        VStack(spacing: 0) {
            if let slot = topSlot {
                slot
                slotDivider
            }

            if let heading = kindPresentation.heading {
                AudioKindHeading(heading: heading, accent: accent, isDark: isDark,
                                 onOpenFullscreen: fullscreenDoor == .title ? openFullscreen : nil)
                    .padding(.horizontal, chromePlan.showsCardBackground ? (context.isCompact ? 10 : 14) : 0)
                    .padding(.top, chromePlan.showsCardBackground ? MeeshySpacing.sm : MeeshySpacing.xs)
            }

            HStack(alignment: .center, spacing: context.isCompact ? 8 : 10) {
                playButton
                waveformProgress
                if showsProgressText, kindPresentation.ornaments.showsRemainingClock {
                    AudioRemainingClock(total: estimatedDuration, elapsed: displayedProgress.counterElapsed,
                                        isCompact: context.isCompact, isDark: isDark)
                        .equatable().revealedMediaDuration(isPlaying: durationIsInUse)
                }
                if chromePlan.showsSpeedChip(forcesSpeed: kindPresentation.forcesSpeed) {
                    speedChip
                }
                if showsProgressText, chromePlan.showsOnlyProgress, !kindPresentation.ornaments.showsRemainingClock {
                    AudioWaveformTotalDuration(total: estimatedDuration, isCompact: context.isCompact, isDark: isDark)
                        .equatable().revealedMediaDuration(isPlaying: durationIsInUse)
                }
                if !showsProgressText, kindPresentation.track != .progressCapsule, let onFullscreen {
                    AudioExpandButton(isDark: isDark, action: onFullscreen)
                }
                contextActions
            }
            .padding(.horizontal, chromePlan.showsCardBackground ? (context.isCompact ? 10 : 14) : 0)
            .padding(.vertical, chromePlan.rowPadding(isCompact: context.isCompact))

            if !chromePlan.rendersTranscription {
                EmptyView()
            } else if chromePlan.rendersFlatTranscription {
                flatTranscriptionBlock
            } else {
                transcriptionBlock
            }

            if let slot = bottomSlot {
                slotDivider
                slot
                    .padding(.horizontal, MeeshySpacing.smPlus)
                    .padding(.vertical, MeeshySpacing.xsPlus)
            }
        }
        .background {
            if chromePlan.drawsFrame {
                playerBackground
            }
        }
    }

    /// Trait subtil qui sépare la réponse citée et le pied du lecteur. Jamais
    /// entre l'onde et la transcription (#21749) : le bloc de transcription
    /// suit l'onde sans trait.
    private var slotDivider: some View {
        Divider()
            .background(isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.06))
    }

    private var currentAudioUrl: String {
        AudioPlayerView.resolvePlaybackUrl(
            selectedLanguage: selectedAudioLanguage,
            hasExplicitLanguage: hasExplicitAudioLanguage,
            translatedAudios: translatedAudios,
            originalUrl: attachment.fileUrl
        )
    }

    // MARK: - Play Button
    /// La commande du kit (K02 + K09, `AudioPlayerPlayControl`, #18421) : le
    /// bouton, l'anneau d'avancement autour de lui et son pourcentage au-dessus
    /// (#21526, #26102). L'ancre de l'aperçu d'appui long reste le cadre du disque seul
    /// (#11339) : l'anneau et le pourcentage en débordent sans l'agrandir.
    private var playButton: some View {
        AudioPlayerPlayControl(
            availability: availability,
            isCompact: context.isCompact,
            isDark: isDark,
            accent: accent,
            isPlaying: player.isPlaying,
            isLoading: player.isLoading,
            fileSize: attachment.fileSize,
            playbackFraction: displayedProgress.fraction,
            isLive: displayedProgress.isLive,
            percent: ringPercent,
            showsPlaybackRing: kindPresentation.ornaments.showsPlaybackRing,
            anchorAttachmentId: attachment.id,
            onPlay: { handlePlayTap() },
            onDownload: onDownload.map { download in
                { download() }
            },
            onOpenFullscreen: openFullscreen,
            belowClearance: belowClearance,
            aboveClearance: chromePlan.rowPadding(isCompact: context.isCompact),
            adjustment: player.playbackAdjustment(for: attachment.id, onSpeed: changeSpeed),
            showsHeldSpeed: !chromePlan.showsSpeedChip(forcesSpeed: kindPresentation.forcesSpeed)
        )
    }

    /// Dans un fil, la durée sert pendant la lecture et pendant qu'on cherche un passage.
    private var durationIsInUse: Bool { player.isPlaying || isUserScrubbing }

    /// Le pourcentage de l'anneau, tu là où l'anneau suffit (`showsProgressText`).
    private var ringPercent: Int? {
        guard showsProgressText else { return nil }
        return AudioWaveformChipLaw.ringPercent(fraction: displayedProgress.fraction, total: estimatedDuration)
    }

    /// La porte visible vers le plein écran (#21831) : le pourcentage quand il s'écrit, sinon le titre d'un fichier
    /// son ; jamais les deux à la fois.
    private var fullscreenDoor: AudioFullscreenDoor {
        let written = AudioProgressRingRecipe.writtenPercent(
            availability: availability, isLoading: player.isLoading, isLive: displayedProgress.isLive,
            percent: ringPercent, showsPlaybackRing: kindPresentation.ornaments.showsPlaybackRing)
        return AudioProgressRingRecipe.fullscreenDoor(
            titleCanOpen: kindPresentation.ornaments.titleOpensFullscreen, percentIsWritten: written != nil,
            hasFullscreen: onFullscreen != nil, inFullscreen: false)
    }

    /// L'ouverture du plein écran, une seule fermeture pour ses deux portes : le pourcentage au-dessus du bouton et le titre
    /// d'un fichier son (#21694).
    private var openFullscreen: (() -> Void)? { onFullscreen }

    /// La marge déjà laissée sous le disque avant le bloc suivant : celle de la
    /// rangée, puis le haut du bloc de transcription qui suit (#21889, rangée
    /// compacte). Sans transcription, le trait du pied suit la rangée : seule
    /// la marge de la rangée compte.
    private var belowClearance: CGFloat {
        let row = chromePlan.rowPadding(isCompact: context.isCompact)
        guard chromePlan.rendersTranscription else { return row }
        let next = chromePlan.showsCardBackground ? MeeshySpacing.xsPlus : MeeshySpacing.xxs
        return row + next
    }

    private func handlePlayTap() {
        // La consommation servie est reposée JUSTE avant la lecture : un moteur
        // partagé a pu changer de piste depuis l'`onAppear` de cette bulle.
        publishServedConsumption()
        // External-engine interception: when the parent injected an
        // `onPlayRequest` handler, defer to it so the parent can set up the
        // queue / active-context BEFORE asking the engine to play. Two
        // cases short-circuit to the parent:
        //  1. The bubble is INACTIVE (`!usesExternalPlayer`) — its
        //     `ownedPlayer` is a dummy that must never produce sound. Even
        //     though `onAppear` writes `player.attachmentId = attachment.id`
        //     on the owned dummy (so other readers can introspect it), that
        //     local match must NOT be used to gate the routing — otherwise
        //     the first tap on every fresh bubble bypasses the coordinator
        //     and plays via the dummy local engine, leaving `activeContext`
        //     nil. That broke the mini-player + background continuation
        //  2. The bubble is ACTIVE but the shared engine is loaded with a
        //     DIFFERENT attachment (`player.attachmentId != attachment.id`)
        //     — the parent must rebuild the queue around this audio.
        // Once the external engine IS loaded with this attachment, fall
        // through to `togglePlayPause()` so subsequent play/pause taps are
        // instantaneous and never rebuild the queue.
        if let onPlayRequest, Self.shouldDelegateToParent(
            usesExternalPlayer: usesExternalPlayer,
            playerAttachmentId: player.attachmentId,
            bubbleAttachmentId: attachment.id
        ) {
            onPlayRequest()
            return
        }
        if player.isPlaying || player.progress > 0 {
            player.togglePlayPause()
        } else if attachment.fileUrl.hasPrefix("file://"),
                  let localURL = URL(string: attachment.fileUrl) {
            // Optimistic local audio: AudioPlaybackManager.play(urlString:)
            // routes through DiskCacheStore.data(for:), which rejects
            // file:// schemes. Read the on-device file directly instead.
            player.playLocal(url: localURL)
        } else {
            player.play(urlString: currentAudioUrl)
        }
    }

    // MARK: - Waveform Progress

    /// Number of waveform bars. Higher density reads as a finer, more faithful
    /// envelope (thin capsules) rather than a row of chunky squares. Single
    /// source of truth: the render loop AND `loadWaveformSamples` must request
    /// the same count so cache keys and indices line up.
    private var waveformBarCount: Int { context.isCompact ? 48 : 72 }

    /// Persisted "at-rest" consumption fraction (0...1) — drives the waveform
    /// tint BEFORE playback starts. Local wins; server fills the gap only
    /// when local has nothing (#7212 multi-device rehydration) — see
    /// `MediaResumeResolver`.
    private var restingProgress: Double {
        MediaResumeResolver.restingFraction(
            localFraction: MediaConsumptionStore.shared.fraction(for: attachment.id),
            servedConsumption: attachment.currentUserConsumption,
            medium: .audio,
            totalDuration: estimatedDuration)
    }

    /// The resume point, filtered so the timecode never advertises a position
    /// playback would ignore. Local wins; server fills the gap only when local
    /// has nothing (#7212) — see `MediaResumeResolver`.
    ///
    /// Le moteur résout la MÊME chose depuis la MÊME fonction
    /// (`AudioPlaybackManager.applyResumePositionIfAvailable`), nourri par
    /// `publishServedConsumption()` : sans cela, la bulle afficherait 0:45
    /// pendant que la lecture démarrerait à 0:00.
    private var eligibleResumePosition: TimeInterval? {
        MediaResumeResolver.resumePosition(
            localPositionSeconds: AudioPlaybackPositionStore.shared.position(for: attachment.id),
            servedConsumption: attachment.currentUserConsumption,
            medium: .audio,
            totalDuration: estimatedDuration,
            isEligible: AudioPlaybackManager.isResumable)
    }

    private var displayedProgress: AudioProgressDisplay {
        Self.progressDisplay(
            liveProgress: player.progress,
            liveCurrentTime: player.currentTime,
            restingProgress: restingProgress,
            resumePosition: eligibleResumePosition,
            totalDuration: estimatedDuration)
    }

    /// Le ruban de l'onde : les barres (une feuille qui ne se redessine qu'au
    /// franchissement d'une barre), la nappe de frottement, et le compteur
    /// contouré en son centre (#21526). Un seul élément pour le lecteur d'écran :
    /// la position « 0:05 sur 0:09 », réglable par pas comme l'onde du kit.
    private var waveformProgress: some View {
        let shown = displayedProgress
        let track = kindPresentation.track
        let isRightToLeft = track == .progressCapsule && layoutDirection == .rightToLeft
        return AudioWaveformTrack(
            track: track,
            heights: waveformHeights,
            fraction: shown.isLive ? shown.fraction : 0,
            heardFraction: max(restingProgress, shown.fraction),
            playedColor: accent,
            isDark: isDark,
            isRightToLeft: isRightToLeft,
            spectrum: spectrumInput
        )
        .equatable()
        .overlay(
            GeometryReader { geo in
                Color.clear
                    .contentShape(Rectangle())
                    // Swipe-to-scrub. `DragGesture(minimumDistance: 0)` claims the
                    // touch the instant it lands on the strip, so dragging here
                    // scrubs the playback position INSTEAD of scrolling the
                    // enclosing conversation list / post detail or triggering the
                    // bubble's own tap/long-press. `.highPriorityGesture` makes the
                    // waveform win over those outer components — the user expects
                    // the waveform to own the swipe. A plain tap is the
                    // zero-distance case: it seeks to the tapped point on `.onEnded`.
                    .highPriorityGesture(
                        DragGesture(minimumDistance: 0)
                            .updating($isUserScrubbing) { _, state, _ in
                                state = true
                            }
                            .onChanged { value in
                                player.seek(to: AudioProgressCapsuleGeometry.scrubFraction(
                                    locationX: value.location.x, width: geo.size.width, isRightToLeft: isRightToLeft))
                            }
                            .onEnded { value in
                                player.seek(to: AudioProgressCapsuleGeometry.scrubFraction(
                                    locationX: value.location.x, width: geo.size.width, isRightToLeft: isRightToLeft))
                            }
                    )
            }
            .allowsHitTesting(availability == .ready)
        )
        // Signale le scrub en cours à l'hôte (voir MediaScrubbingPreferenceKey) :
        // le conteneur de swipe de la bulle désengage reply/forward tant que le
        // doigt manipule la waveform.
        .preference(key: MediaScrubbingPreferenceKey.self, value: isUserScrubbing)
        .overlay(alignment: .center) { if showsProgressText, kindPresentation.ornaments.showsCenterCounter { waveformCounter } }
        .environment(\.layoutDirection, track == .progressCapsule ? .leftToRight : layoutDirection)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "media.audio.position", defaultValue: "Position de lecture", bundle: .module))
        .accessibilityValue(MeeshyWavePlayerWords.position(duration: estimatedDuration, progress: shown.fraction))
        .modifier(MeeshyWaveAdjustable(isActive: availability == .ready, progress: shown.fraction, onScrub: { player.seek(to: $0) }))
        .modifier(AudioFullscreenAccessibilityAction(open: track == .progressCapsule ? openFullscreen : nil))
    }

    /// Ce que le spectre lit : les trames de la piste jouée et la tête de lecture vive.
    private var spectrumInput: AudioSpectrumInput {
        guard kindPresentation.track == .spectrum else { return .empty }
        return AudioSpectrumInput(frames: spectrogram.frames, restingFrame: spectrogram.restingFrame,
                                  hop: spectrogram.hop, elapsed: player.currentTime,
                                  isPlaying: player.isPlaying, rate: Double(player.speed.rawValue))
    }

    // MARK: - Waveform Counter
    private var waveformCounter: some View {
        AudioWaveformCounter(
            total: estimatedDuration,
            elapsed: displayedProgress.counterElapsed,
            fraction: displayedProgress.isLive ? displayedProgress.fraction : 0,
            isCompact: context.isCompact,
            isDark: isDark,
            countsDownOnly: chromePlan.showsOnlyProgress
        )
        .equatable().revealedMediaDuration(isPlaying: durationIsInUse)
    }

    // MARK: - Language Selector
    private var languageSelector: some View {
        AudioLanguageStrip(
            translatedAudios: translatedAudios,
            selectedAudioLanguage: selectedAudioLanguage,
            isDark: isDark,
            accent: accent,
            onSelect: { code in
                switchToLanguage(code)
                externalLanguage?.wrappedValue = code == "orig" ? nil : code
            }
        )
    }

    // MARK: - Helpers
    /// Bar heights in points, by `AudioWaveformStripLayout` (#18526) : the
    /// normalized amplitude climbs a pronounced perceptual curve so quiet
    /// passages stay visible next to a few loud peaks. Falls back to the law's
    /// procedural shape until the real samples finish decoding.
    private var waveformHeights: [CGFloat] {
        let base = AudioWaveformStripLayout.barHeights(samples: waveformAnalyzer.samples, count: waveformBarCount)
        guard animatesWaveWithLevel, player.isPlaying, !reduceMotion else { return base }
        return AudioLiveWaveLaw.heights(base: base, level: player.outputLevel)
    }

    /// L'analyse que la forme demande : les échantillons de l'onde, le spectre de la piste jouée, rien pour la
    /// capsule (#21694).
    private func loadWaveformSamples() {
        loadSpectrum()
        guard waveformAnalyzer.samples.isEmpty, kindPresentation.track == .waveform else { return }
        // Decode at a higher resolution than we render so the perceived detail
        // stays crisp; `AudioWaveformStripLayout.barHeights` down-maps bar index → sample index.
        let barCount = max(96, waveformBarCount)
        let resolved = MeeshyConfig.resolveMediaURL(attachment.fileUrl)?.absoluteString ?? attachment.fileUrl
        Task {
            if let data = try? await CacheCoordinator.shared.audio.data(for: resolved) {
                waveformAnalyzer.analyze(data: data, barCount: barCount)
            }
        }
    }

    /// Le spectre analyse la piste JOUÉE — la traduction élue par le Prisme quand elle sonne —, et se recalcule quand
    /// la langue change.
    private func loadSpectrum() {
        guard kindPresentation.track == .spectrum else { return }
        spectrogram.analyze(urlString: currentAudioUrl)
    }
}

/// L'ouverture du plein écran, dite au lecteur d'écran quand aucun pourcentage ne la porte (#21694).
private struct AudioFullscreenAccessibilityAction: ViewModifier {
    let open: (() -> Void)?

    func body(content: Content) -> some View {
        if let open {
            content.accessibilityAction(named: Text(String(localized: "media.audio.open.fullscreen.action",
                                                           defaultValue: "Ouvrir en plein écran", bundle: .module)),
                                        open)
        } else {
            content
        }
    }
}
