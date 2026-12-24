import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Le vocal dont on demande le texte. `isSealed` : ce message se dit chiffré de
/// bout en bout. Son texte se fait sur l'appareil ou ne se fait pas.
struct TranscribableVoice: Equatable {
    let attachmentId: String
    let messageId: String
    let conversationId: String
    let fileUrl: String
    let durationMs: Int
    let languageCode: String
    let isSealed: Bool
}

extension TranscribableVoice {
    init(_ attachment: MessageAttachment, of message: Message) {
        self.init(
            attachmentId: attachment.id,
            messageId: message.id,
            conversationId: message.conversationId,
            fileUrl: attachment.fileUrl,
            durationMs: attachment.duration ?? 0,
            languageCode: message.originalLanguage,
            isSealed: BubbleContent.LinkExposure.isReadOnlyOnDevice(message)
        )
    }
}

/// L'écran d'où part la demande : lui seul montre l'invite qui y répond.
enum VoiceTranscriptionSurface: Equatable {
    case thread(conversationId: String)
    case mediaHub
    case page(attachmentId: String)
    case details(messageId: String)
}

/// **« Transcrire », une seule porte** (#26306).
///
/// - vocal ordinaire : la demande part au serveur. Refusée faute d'accord, elle
///   ouvre l'invite ; « Activer » accorde le traitement de la voix, puis la
///   demande repart UNE fois — un second refus est un échec, jamais une boucle ;
/// - vocal chiffré de bout en bout : reconnaissance imposée sur l'appareil,
///   depuis le fichier déjà déchiffré. Ni serveur, ni invite, et le bouton
///   n'existe pas si l'appareil ne sait pas faire cette langue.
@MainActor
final class VoiceTranscriptionDesk: ObservableObject {
    nonisolated deinit {}

    static let shared = VoiceTranscriptionDesk()

    struct Refusal: Equatable {
        let voice: TranscribableVoice
        let surface: VoiceTranscriptionSurface
    }

    struct LocalText {
        let messageId: String
        let transcription: MessageTranscription
    }

    /// Une langue que l'appareil ne savait pas faire peut s'installer.
    static let unavailableMemory: TimeInterval = 60

    @Published private(set) var refusal: Refusal?
    /// Une demande terminée, sans plus rien attendre du serveur : la surface
    /// rend son bouton si aucun texte n'est arrivé.
    let ended = PassthroughSubject<String, Never>()
    /// Un texte fait sur l'appareil, à poser en mémoire dans le fil.
    let heard = PassthroughSubject<LocalText, Never>()
    /// L'accord vient d'être donné depuis l'invite.
    let granted = PassthroughSubject<Void, Never>()

    private let askServer: @MainActor (String) async throws -> Void
    private let gate: any VoiceConsentGateProviding
    private let engine: any VoiceNoteTranscriptionEngineProviding
    private let remembersEndToEnd: @MainActor (String) -> Bool
    private let localFile: @MainActor (String) -> URL?
    private let toast: any FeedbackToastSurfacing
    private let now: () -> Date
    private var localesByLanguage: [String: Locale] = [:]
    private var unavailableSince: [String: Date] = [:]
    private var listening: Set<String> = []

    init(
        askServer: @escaping @MainActor (String) async throws -> Void = {
            try await AttachmentService.shared.requestTranscription(attachmentId: $0)
        },
        gate: any VoiceConsentGateProviding = VoiceConsentGate(),
        engine: any VoiceNoteTranscriptionEngineProviding = EdgeTranscriptionService.shared,
        remembersEndToEnd: @escaping @MainActor (String) -> Bool = { EndToEndRegimeLedger.shared.remembersEndToEnd($0) },
        localFile: @escaping @MainActor (String) -> URL? = { LocalMediaReadCage.fileURL(of: $0) },
        toast: any FeedbackToastSurfacing = FeedbackToastManager.shared,
        now: @escaping () -> Date = Date.init
    ) {
        self.askServer = askServer
        self.gate = gate
        self.engine = engine
        self.remembersEndToEnd = remembersEndToEnd
        self.localFile = localFile
        self.toast = toast
        self.now = now
    }

    // MARK: - Offre

    /// Une seule source qui dit le bout en bout suffit : le message, ou la
    /// conversation que cet appareil a vue chiffrée. Relu à CHAQUE demande.
    func staysOnDevice(_ voice: TranscribableVoice) -> Bool {
        voice.isSealed || remembersEndToEnd(voice.conversationId)
    }

    func offers(_ voice: TranscribableVoice) -> Bool {
        !staysOnDevice(voice) || recognizesOnDevice(voice.languageCode)
    }

    func recognizesOnDevice(_ languageCode: String) -> Bool {
        onDeviceLocale(for: languageCode) != nil
    }

    /// L'action du bouton, ou `nil` : un bouton sans effet n'existe pas.
    func action(for voice: TranscribableVoice, on surface: VoiceTranscriptionSurface) -> (() -> Void)? {
        guard offers(voice) else { return nil }
        return { [weak self] in self?.transcribe(voice, on: surface) }
    }

    /// Le bouton d'une pièce de bulle : absent pour ce qui n'est pas un vocal.
    func threadAction(for attachment: MessageAttachment, of message: Message) -> (() -> Void)? {
        guard attachment.type == .audio else { return nil }
        return action(for: TranscribableVoice(attachment, of: message), on: .thread(conversationId: message.conversationId))
    }

    func onDeviceLocale(for languageCode: String) -> Locale? {
        if let known = localesByLanguage[languageCode] { return known }
        if let since = unavailableSince[languageCode], now().timeIntervalSince(since) < Self.unavailableMemory { return nil }
        guard let locale = engine.onDeviceLocale(for: languageCode) else {
            unavailableSince[languageCode] = now()
            return nil
        }
        localesByLanguage[languageCode] = locale
        return locale
    }

    // MARK: - Demande

    /// `true` : le texte est là, ou en route.
    @discardableResult
    func transcribe(_ voice: TranscribableVoice, on surface: VoiceTranscriptionSurface) -> Task<Bool, Never> {
        Task {
            guard !staysOnDevice(voice) else { return await listen(to: voice) }
            return await request(voice, on: surface)
        }
    }

    private func request(_ voice: TranscribableVoice, on surface: VoiceTranscriptionSurface) async -> Bool {
        do {
            try await askServer(voice.attachmentId)
            return true
        } catch is AttachmentConsentError {
            if let replaced = refusal, replaced.voice.attachmentId != voice.attachmentId {
                ended.send(replaced.voice.attachmentId)
            }
            refusal = Refusal(voice: voice, surface: surface)
            return false
        } catch {
            return fail(voice)
        }
    }

    // MARK: - Invite

    func isAsking(on surface: VoiceTranscriptionSurface) -> Bool {
        refusal?.surface == surface
    }

    /// L'écran se ferme : une question restée sans réponse y rouvrirait au retour.
    func leave(_ surface: VoiceTranscriptionSurface) {
        guard isAsking(on: surface) else { return }
        decline()
    }

    func decline() {
        guard let declined = refusal else { return }
        refusal = nil
        ended.send(declined.voice.attachmentId)
    }

    @discardableResult
    func accept() -> Task<Void, Never>? {
        guard let accepted = refusal else { return nil }
        refusal = nil
        return Task {
            do {
                try await gate.grant()
                granted.send()
                guard !staysOnDevice(accepted.voice) else {
                    await listen(to: accepted.voice)
                    return
                }
                try await askServer(accepted.voice.attachmentId)
            } catch {
                fail(accepted.voice)
                toast.showError(VoiceConsentCopy.failed)
            }
        }
    }

    // MARK: - Sur l'appareil

    @discardableResult
    private func listen(to voice: TranscribableVoice) async -> Bool {
        guard listening.insert(voice.attachmentId).inserted else { return true }
        defer { listening.remove(voice.attachmentId) }
        guard let transcription = await localTranscription(of: voice) else { return fail(voice) }
        heard.send(LocalText(messageId: voice.messageId, transcription: transcription))
        ended.send(voice.attachmentId)
        return true
    }

    private func localTranscription(of voice: TranscribableVoice) async -> MessageTranscription? {
        guard let locale = onDeviceLocale(for: voice.languageCode), let file = localFile(voice.fileUrl) else { return nil }
        var authorized = engine.isAuthorized
        if !authorized { authorized = await engine.requestAuthorization() }
        guard authorized,
              let result = try? await engine.transcribe(audioURL: file, locale: locale, timeout: Self.engineTimeout)
        else { return nil }
        return VoiceNoteLocalTranscriber.messageTranscription(
            from: result, attachmentId: voice.attachmentId, durationMs: voice.durationMs, languageCode: voice.languageCode
        )
    }

    private static let engineTimeout: TimeInterval = 45

    @discardableResult
    private func fail(_ voice: TranscribableVoice) -> Bool {
        ended.send(voice.attachmentId)
        HapticFeedback.error()
        return false
    }
}

/// Ce que la porte remet au fil ouvert (#26306). Les textes faits sur l'appareil
/// restent EN MÉMOIRE : ceux d'un vocal chiffré de bout en bout ne partent nulle
/// part. Un accord donné depuis « Transcrire » vaut aussi pour l'envoi suivant.
@MainActor
final class VoiceTranscriptionInbox {
    nonisolated deinit {}

    private let desk: VoiceTranscriptionDesk
    private var subscriptions: Set<AnyCancellable> = []

    init(desk: VoiceTranscriptionDesk = .shared) {
        self.desk = desk
    }

    func deliver(to thread: ConversationViewModel) {
        subscriptions = []
        desk.heard
            .sink { [weak thread] text in
                guard let thread, thread.messages.contains(where: { $0.id == text.messageId }) else { return }
                thread.messageTranscriptions[text.messageId] = text.transcription
                thread.messageTranscriptionsByAttachment[text.transcription.attachmentId] = text.transcription
            }
            .store(in: &subscriptions)
        desk.granted
            .sink { [weak thread] _ in thread?.refreshVoiceConsentStatus() }
            .store(in: &subscriptions)
    }
}
