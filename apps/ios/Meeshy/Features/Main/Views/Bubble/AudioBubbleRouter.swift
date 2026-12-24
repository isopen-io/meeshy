import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// App-side wrapper around `AudioPlayerView` that decides whether the bubble
/// for `attachmentId` should drive the **shared** `ConversationAudioCoordinator`
/// engine (when the coordinator's `activeContext` matches this attachment) or
/// keep its own local engine (when the coordinator is idle or playing a
/// different audio).
///
/// Two states:
///
///   - **Active** (`coordinator.activeContext?.attachmentId == attachmentId`):
///     `AudioPlayerView` receives `externalPlayer = coordinator.engineForBubble`.
///     Every play/pause/seek/speed control routes through the coordinator-owned
///     engine; the 20Hz progress timer renders the same playhead the mini-player
///     shows; the audio survives scroll-off because the engine lifetime is owned
///     by the coordinator, not the SwiftUI view tree.
///
///   - **Inactive**: `AudioPlayerView` renders with its owned local
///     `AudioPlaybackManager` (Phase 0 behavior). The play tap is intercepted
///     via `onPlayRequest` and routed back to the caller (typically
///     `ConversationViewModel.playAudio(attachmentId:)`), which builds the
///     queue and asks the coordinator to start — at which point the next
///     body re-eval flips this view into the Active branch.
///
/// ### Re-render isolation (Zero Unnecessary Re-render)
/// The router used to keep the coordinator as `@ObservedObject`, which meant
/// every tick of `coordinator.currentTime` (20Hz) invalidated the body of
/// every audio bubble on screen — even for inactive bubbles whose UX is fully
/// independent from the active engine state. For N audio bubbles, that's
/// `O(N × 20Hz)` body evaluations per second.
///
/// The router now subscribes to a derived publisher
/// (`coordinator.$activeContext.map { $0?.attachmentId == attachmentId }
/// .removeDuplicates()`) via `.onReceive`, writes the boolean into local
/// `@State`, and forwards primitive `let` inputs to `AudioBubbleContent`.
/// Body re-eval only happens when the active attachment actually flips —
/// `currentTime`/`isPlaying`/`progress` ticks no longer reach the router.
///
/// SDK purity: this wrapper encodes a Meeshy-specific UX decision ("which
/// engine should drive this bubble based on the global coordinator state"),
/// so per CLAUDE.md SDK purity rules it lives app-side.
struct AudioBubbleRouter: View {
    let attachmentId: String
    let attachment: MessageAttachment
    let accentColorHex: String
    let chrome: AudioPlayerChrome
    let transcription: MessageTranscription?
    let translatedAudios: [MessageTranslatedAudio]
    let initialTranscriptionLanguage: String?
    /// #4956 — résolu par l'appelant (`isMe || UserPreferencesManager.shared
    /// .audio.autoTranscribeIncoming`) et transmis tel quel : le SDK reste
    /// agnostique de la préférence nommée qui le produit (SDK Purity).
    let autoRevealTranscription: Bool
    let onFullscreen: (() -> Void)?
    let onRequestTranscription: (() -> Void)?
    let onPlayingChange: ((Bool) -> Void)?
    let externalLanguage: Binding<String?>?
    let availability: AudioAvailability
    let onDownload: (() -> Void)?
    let onPlayRequest: () -> Void
    let topContent: AnyView?
    let bottomContent: AnyView?

    /// Local boolean that flips only when the coordinator's
    /// `activeContext.attachmentId` matches this bubble. Driven by the
    /// `.onReceive` modifier on the derived publisher below.
    @State private var isActive: Bool = false
    /// External engine handed off to `AudioPlayerView` while this bubble is
    /// active. `nil` when inactive — the player falls back to its own local
    /// `AudioPlaybackManager`.
    @State private var externalEngine: AudioPlaybackManager?

    /// D-AUDIO-03 (#4950) — réserve la hauteur du bloc de transcription de
    /// `AudioPlayerView` tant que le serveur n'a pas répondu, pour que
    /// l'arrivée de la transcription ne fasse plus sauter la hauteur de la
    /// bulle. Calculée UNE FOIS ici, à la construction du router (jamais
    /// dans `body`), depuis la date SERVIE de la pièce jointe (#21938 : datée
    /// de « maintenant », toute pièce gardait un squelette sans fin) et la
    /// présence d'une transcription. Ce qu'il reste de la fenêtre arme un
    /// minuteur qui retire le squelette à son terme : AU PLUS 90 s.
    let reserveTranscriptionRemaining: TimeInterval?
    var reserveTranscriptionHeight: Bool { reserveTranscriptionRemaining != nil }
    @State private var reservationExpired = false
    /// Demandes de transcription terminées sans texte : le bouton revient (#26306).
    @State private var endedTranscriptionRequests = 0

    /// #21889 — un talkie ne dit que son avancement (décompte, pourcentage,
    /// durée totale) et anime son onde sur le son joué. La décision « c'est un
    /// talkie, donc cette tenue » vit ici, côté app (SDK Purity) ; le SDK
    /// n'offre que les tenues.
    let progressOnly: Bool
    let animatesWaveWithLevel: Bool

    /// #21889 — le lecteur n'a pas de cadre à lui : dans une bulle, le cadre de
    /// la bulle suffit ; en script et en focal, aucun cadre.
    static let framed = false

    private let coordinator: ConversationAudioCoordinator
    /// Pre-computed publisher kept as a stored property so SwiftUI's diff of
    /// `.onReceive(coordinator.$activeContext...)` doesn't create a new
    /// publisher on every body call (which would re-fire the initial value
    /// and force an extra render). `Just`-style behavior: emits whenever
    /// `activeContext` changes AND the derived bool flips.
    private let activeForThisBubblePublisher: AnyPublisher<Bool, Never>

    init(
        attachmentId: String,
        attachment: MessageAttachment,
        accentColorHex: String,
        chrome: AudioPlayerChrome = .card,
        transcription: MessageTranscription? = nil,
        translatedAudios: [MessageTranslatedAudio] = [],
        initialTranscriptionLanguage: String? = nil,
        autoRevealTranscription: Bool = true,
        onFullscreen: (() -> Void)? = nil,
        onRequestTranscription: (() -> Void)? = nil,
        onPlayingChange: ((Bool) -> Void)? = nil,
        externalLanguage: Binding<String?>? = nil,
        availability: AudioAvailability = .ready,
        onDownload: (() -> Void)? = nil,
        topContent: AnyView? = nil,
        bottomContent: AnyView? = nil,
        onPlayRequest: @escaping () -> Void,
        coordinatorForTesting: ConversationAudioCoordinator? = nil
    ) {
        self.attachmentId = attachmentId
        self.attachment = attachment
        self.accentColorHex = accentColorHex
        self.chrome = chrome
        self.transcription = transcription
        self.translatedAudios = translatedAudios
        self.initialTranscriptionLanguage = initialTranscriptionLanguage
        self.autoRevealTranscription = autoRevealTranscription
        self.onFullscreen = onFullscreen
        self.onRequestTranscription = onRequestTranscription
        self.onPlayingChange = onPlayingChange
        self.externalLanguage = externalLanguage
        self.availability = availability
        self.onDownload = onDownload
        self.topContent = topContent
        self.bottomContent = bottomContent
        self.onPlayRequest = onPlayRequest
        // D-AUDIO-03 (#4950) — voir le doc-comment de la propriété. L'attente
        // ACTIVE (le tap "Transcrire" local, `isTranscribing`) reste portée par
        // `AudioPlayerView` lui-même, qui l'additionne à ce booléen : le router
        // n'a que le signal PASSIF, et la règle pure n'en connaît pas d'autre.
        self.reserveTranscriptionRemaining = AudioTranscriptionPending.remainingReservation(
            hasTranscription: transcription != nil,
            receivedAt: attachment.createdAt,
            now: Date(),
            isLocalDraft: attachment.fileUrl.hasPrefix("file://")
        )
        let isTalkie = attachment.audioKind == .talkie
        self.progressOnly = isTalkie
        self.animatesWaveWithLevel = isTalkie
        let coord = coordinatorForTesting ?? .shared
        self.coordinator = coord
        // `removeDuplicates` is the keystone: it strips every tick that
        // didn't flip the derived bool (currentTime/progress/isPlaying
        // ticks all re-emit `activeContext` unchanged, so the mapped
        // boolean stays the same and is filtered out).
        self.activeForThisBubblePublisher = coord.$activeContext
            .map { $0?.attachmentId == attachmentId }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    /// Internal so MeeshyTests can assert the routing decision without
    /// going through a snapshot/UI test. Reads the coordinator directly
    /// rather than the `@State` mirror because tests don't drive the
    /// SwiftUI render lifecycle — `.onReceive` only fires once `body` is
    /// evaluated, but `isActiveForTesting` must reflect the up-to-date
    /// routing decision even before any render. The derivation is the
    /// same one that feeds `.onReceive`, just inlined for tests.
    var isActiveForTesting: Bool {
        coordinator.activeContext?.attachmentId == attachmentId
    }

    var body: some View {
        AudioBubbleContent(
            attachment: attachment,
            accentColorHex: accentColorHex,
            chrome: chrome,
            transcription: transcription,
            translatedAudios: translatedAudios,
            initialTranscriptionLanguage: initialTranscriptionLanguage,
            reserveTranscriptionHeight: reserveTranscriptionHeight && !reservationExpired,
            progressOnly: progressOnly,
            animatesWaveWithLevel: animatesWaveWithLevel,
            autoRevealTranscription: autoRevealTranscription,
            onFullscreen: onFullscreen,
            onRequestTranscription: onRequestTranscription,
            endedTranscriptionRequests: endedTranscriptionRequests,
            onPlayingChange: onPlayingChange,
            externalLanguage: externalLanguage,
            availability: availability,
            onDownload: onDownload,
            topContent: topContent,
            bottomContent: bottomContent,
            externalPlayer: externalEngine,
            onPlayRequest: onPlayRequest
        )
        .onReceive(activeForThisBubblePublisher) { newIsActive in
            isActive = newIsActive
            externalEngine = newIsActive ? coordinator.engineForBubble : nil
        }
        .onReceive(VoiceTranscriptionDesk.shared.ended.filter { $0 == attachmentId }) { _ in
            endedTranscriptionRequests += 1
        }
        .task(id: attachmentId) { await expireReservation() }
    }

    private func expireReservation() async {
        guard let remaining = reserveTranscriptionRemaining else { return }
        do { try await Task.sleep(for: .seconds(remaining)) } catch { return }
        reservationExpired = true
    }
}

/// Child view that owns the actual `AudioPlayerView` instantiation logic.
/// Receives every input as a `let` primitive / value type, so SwiftUI's
/// structural diff skips body re-eval whenever the parent re-evaluates with
/// identical inputs. The 4-branch dispatch on `topContent`/`bottomContent`
/// is preserved verbatim from the previous monolithic router.
///
/// ⚠ Intentionally NOT `Equatable`: the AnyView slots make a sound `==`
/// implementation impossible, and the CLAUDE.md "SwiftUI Equatable +
/// @State footgun" warns against manual Equatable conformance on a View
/// with `@State`. Keep the diff structural.
private struct AudioBubbleContent: View {
    let attachment: MessageAttachment
    let accentColorHex: String
    let chrome: AudioPlayerChrome
    let transcription: MessageTranscription?
    let translatedAudios: [MessageTranslatedAudio]
    let initialTranscriptionLanguage: String?
    let reserveTranscriptionHeight: Bool
    let progressOnly: Bool
    let animatesWaveWithLevel: Bool
    let autoRevealTranscription: Bool
    let onFullscreen: (() -> Void)?
    let onRequestTranscription: (() -> Void)?
    let endedTranscriptionRequests: Int
    let onPlayingChange: ((Bool) -> Void)?
    let externalLanguage: Binding<String?>?
    let availability: AudioAvailability
    let onDownload: (() -> Void)?
    let topContent: AnyView?
    let bottomContent: AnyView?
    let externalPlayer: AudioPlaybackManager?
    let onPlayRequest: () -> Void

    var body: some View {
        // AudioPlayerView's init takes two @ViewBuilder closures with
        // `EmptyView` defaults (`topContent`, `bottomContent`), and drops a
        // slot only when it IS `EmptyView`: an absent slot must reach it as
        // `EmptyView`, never as an `AnyView` wrapping one.
        if let top = topContent, let bottom = bottomContent {
            player(top: { top }, bottom: { bottom })
        } else if let bottom = bottomContent {
            player(top: { EmptyView() }, bottom: { bottom })
        } else if let top = topContent {
            player(top: { top }, bottom: { EmptyView() })
        } else {
            player(top: { EmptyView() }, bottom: { EmptyView() })
        }
    }

    private func player<Top: View, Bottom: View>(
        @ViewBuilder top: () -> Top,
        @ViewBuilder bottom: () -> Bottom
    ) -> AudioPlayerView {
        AudioPlayerView(
            attachment: attachment,
            context: .messageBubble,
            chrome: chrome,
            progressOnly: progressOnly,
            framed: AudioBubbleRouter.framed,
            animatesWaveWithLevel: animatesWaveWithLevel,
            accentColor: accentColorHex,
            transcription: transcription,
            translatedAudios: translatedAudios,
            initialTranscriptionLanguage: initialTranscriptionLanguage,
            reserveTranscriptionHeight: reserveTranscriptionHeight,
            autoRevealTranscription: autoRevealTranscription,
            onFullscreen: onFullscreen,
            onRequestTranscription: onRequestTranscription,
            endedTranscriptionRequests: endedTranscriptionRequests,
            onPlayingChange: onPlayingChange,
            externalLanguage: externalLanguage,
            availability: availability,
            onDownload: onDownload,
            externalPlayer: externalPlayer,
            onPlayRequest: onPlayRequest,
            topContent: top,
            bottomContent: bottom
        )
    }
}
