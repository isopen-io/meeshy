import Combine
import Foundation
import MeeshySDK
import os

// #8064 — l'enregistrement d'un appel, côté app : demander, consentir,
// montrer à TOUS qu'on enregistre, capter chez le demandeur, puis déposer le
// fichier et le rattacher à la bulle de l'appel.
//
// La passerelle est l'autorité. Ce contrôleur ne démarre JAMAIS la capture
// sur sa propre décision : seule la diffusion `call:recording-started` qui
// nomme ce lecteur comme enregistreur l'allume, et toute diffusion d'arrêt
// (refus, délai, arrivée d'un participant, fin d'appel) l'éteint. Une
// diffusion d'un AUTRE appel est ignorée. Miroir du contrôleur web
// (`apps/web/src/lib/calls/call-recording.ts`).

enum CallRecordingPhase: Equatable {
    case idle
    case asking(callId: String)
    case pending(callId: String, recordingId: String, requesterId: String, mine: Bool, mustAnswer: Bool)
    case recording(callId: String, recordingId: String, recorderId: String, mine: Bool)

    var recordingId: String? {
        switch self {
        case .idle, .asking: return nil
        case .pending(_, let recordingId, _, _, _): return recordingId
        case .recording(_, let recordingId, _, _): return recordingId
        }
    }

    /// #17790 — celui qui a demandé : la carte d'accord le nomme, pas le titre de l'appel.
    var requesterId: String? {
        if case .pending(_, _, let requesterId, _, _) = self { return requesterId }
        return nil
    }

    /// Le nom de celui qui a demandé, lu dans l'annuaire de l'appel ; inconnu, il est vide et la
    /// carte dit « Un participant » (`CallRecordingCopy.ask`).
    func requesterName(resolvedBy name: (String) -> String) -> String {
        requesterId.map(name) ?? ""
    }

    var isActive: Bool { self != .idle }

    var isRecording: Bool {
        if case .recording = self { return true }
        return false
    }
}

enum CallRecordingNotice: Equatable {
    case stopped(reason: String, wasRecording: Bool)
    case unavailable(code: String)
    case saved
    case saveFailed
}

/// #8437 — le fichier et son type selon ce qu'on enregistre.
extension CallRecordingKind {
    var fileExtension: String { self == .video ? "mp4" : "m4a" }
    var mimeType: String { self == .video ? "video/mp4" : "audio/mp4" }
}

/// Dépose le fichier capté par le chemin des pièces jointes et rend son id.
protocol CallRecordingUploading: AnyObject {
    func upload(fileURL: URL, mimeType: String) async throws -> String
}

final class CallRecordingTusUploader: CallRecordingUploading {
    nonisolated deinit {}

    func upload(fileURL: URL, mimeType: String) async throws -> String {
        guard let baseURL = URL(string: MeeshyConfig.shared.serverOrigin),
              let credential = APIClient.shared.requestCredential else {
            throw URLError(.userAuthenticationRequired)
        }
        let result = try await TusUploadManager(baseURL: baseURL).uploadFile(
            fileURL: fileURL,
            mimeType: mimeType,
            credential: credential
        )
        return result.id
    }
}

/// Ce que le contrôleur lit de l'appel en cours.
protocol CallRecordingHosting: AnyObject {
    var recordingCallId: String? { get }
    var conversationId: String? { get }
}

extension CallRecordingRefusal {
    /// #12963 — le fichier part en clair au serveur : une conversation chiffrée de bout en bout, ou
    /// au régime illisible, n'en reçoit jamais. Même code que la passerelle (`call-recording.ts`).
    static let endToEndCode = "E2EE_RECORDING_REFUSED"
}

final class CallRecordingController: ObservableObject {
    @Published private(set) var phase: CallRecordingPhase = .idle
    @Published private(set) var notice: CallRecordingNotice?
    /// #8437 — le type de la demande en cours (ou de la dernière) : la carte
    /// d'accord le dit, la capture le suit.
    @Published private(set) var kind: CallRecordingKind = .audio
    /// #12963 — le régime de la conversation, une fois lu, interdit l'enregistrement : le panneau
    /// dit pourquoi au lieu d'offrir Audio | Vidéo.
    @Published private(set) var isRegimeRefused = false

    weak var host: (any CallRecordingHosting)?

    private let socket: any CallRecordingSocketProviding
    private let recorder: any CallRecordingServiceProviding
    private let videoRecorder: any CallRecordingServiceProviding
    private let uploader: any CallRecordingUploading
    private let remote: any CallRecordingRemoteServiceProviding
    private let gateResolver: any CallCaptionsGateResolving
    private let viewerId: () -> String?
    private let wait: @MainActor (UInt64) async -> Void
    private let fileDirectory: URL
    private var activeCapture: Capture?
    private var subscription: AnyCancellable?
    private var changeForwarding: AnyCancellable?
    private(set) var pendingSave: Task<Void, Never>?
    private(set) var pendingStopEmission: Task<Void, Never>?
    private let logger = MeeshyLog.logger(.callRecording)

    private struct Capture {
        let callId: String
        let recordingId: String
        let kind: CallRecordingKind
        let conversationId: String?
    }

    static let linkAttempts = 3
    static let linkRetryDelayNs: UInt64 = 2_000_000_000

    nonisolated deinit {}

    init(
        socket: (any CallRecordingSocketProviding)? = nil,
        recorder: (any CallRecordingServiceProviding)? = nil,
        videoRecorder: (any CallRecordingServiceProviding)? = nil,
        uploader: (any CallRecordingUploading)? = nil,
        remote: (any CallRecordingRemoteServiceProviding)? = nil,
        gateResolver: (any CallCaptionsGateResolving)? = nil,
        viewerId: (() -> String?)? = nil,
        wait: (@MainActor (UInt64) async -> Void)? = nil,
        fileDirectory: URL? = nil,
        events: AnyPublisher<CallRecordingSocketEvent, Never>? = nil
    ) {
        let resolvedSocket = socket ?? MessageSocketManager.shared
        self.socket = resolvedSocket
        self.recorder = recorder ?? CallScreenRecordingService(kind: .audio, fallback: CallRecordingService())
        self.videoRecorder = videoRecorder ?? CallScreenRecordingService(kind: .video)
        self.uploader = uploader ?? CallRecordingTusUploader()
        self.remote = remote ?? CallRecordingRemoteService.shared
        self.gateResolver = gateResolver ?? CallCaptionsGateResolver()
        self.viewerId = viewerId ?? { AuthManager.shared.currentUser?.id }
        self.wait = wait ?? { _ = await cancellableSleep(for: .nanoseconds($0)) }
        self.fileDirectory = fileDirectory ?? FileManager.default.temporaryDirectory
        subscription = (events ?? resolvedSocket.callRecordingEvents)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.receive(event) }
    }

    func forwardChanges(to publisher: ObservableObjectPublisher) {
        changeForwarding = objectWillChange.sink { [weak publisher] _ in publisher?.send() }
    }

    // MARK: - Diffusions de la passerelle

    func receive(_ event: CallRecordingSocketEvent) {
        guard let callId = host?.recordingCallId, event.callId == callId else { return }
        switch event {
        case .requested(let requested):
            let viewer = viewerId()
            let mine = requested.requesterId == viewer
            kind = requested.kind
            phase = .pending(
                callId: callId,
                recordingId: requested.recordingId,
                requesterId: requested.requesterId,
                mine: mine,
                mustAnswer: !mine && viewer.map { requested.requiredUserIds.contains($0) } == true
            )
        case .started(let started):
            let mine = started.recorderId == viewerId()
            kind = started.kind
            phase = .recording(callId: callId, recordingId: started.recordingId, recorderId: started.recorderId, mine: mine)
            if mine { beginCapture(callId: callId, recordingId: started.recordingId, kind: started.kind) }
        case .stopped(let stopped):
            guard phase.recordingId == stopped.recordingId || activeCapture?.recordingId == stopped.recordingId else { return }
            finishCapture()
            phase = .idle
            notice = .stopped(reason: stopped.reason, wasRecording: stopped.wasRecording)
        }
    }

    // MARK: - Régime de la conversation (#12963)

    /// Lu à l'ouverture du panneau ; la porte est relue à chaque geste qui ferait partir du clair.
    @discardableResult
    func verifyRegime() -> Task<Void, Never>? {
        guard host?.recordingCallId != nil else { return nil }
        return Task { [weak self] in _ = await self?.regimeAllowsRecording() }
    }

    /// Fail-closed : seul un régime LU et lisible par le serveur ouvre l'enregistrement.
    private func regimeAllowsRecording() async -> Bool {
        let gate = await gateResolver.gate(conversationId: host?.conversationId)
        isRegimeRefused = !gate.allowsCaptions
        return gate.allowsCaptions
    }

    private func isKnownEndToEnd(_ conversationId: String?) -> Bool {
        conversationId.map { gateResolver.remembersEndToEnd(conversationId: $0) } ?? false
    }

    // MARK: - Gestes

    @discardableResult
    func request(kind: CallRecordingKind = .audio) -> Task<Void, Never>? {
        guard phase == .idle, let callId = host?.recordingCallId else { return nil }
        phase = .asking(callId: callId)
        self.kind = kind
        notice = nil
        return Task { [weak self] in
            guard let self else { return }
            guard await regimeAllowsRecording() else {
                guard phase == .asking(callId: callId) else { return }
                phase = .idle
                notice = .unavailable(code: CallRecordingRefusal.endToEndCode)
                return
            }
            guard phase == .asking(callId: callId) else { return }
            do {
                let recordingId = try await socket.requestCallRecording(callId: callId, kind: kind)
                guard phase == .asking(callId: callId) else { return }
                phase = .pending(
                    callId: callId,
                    recordingId: recordingId,
                    requesterId: viewerId() ?? "",
                    mine: true,
                    mustAnswer: false
                )
            } catch {
                guard phase == .asking(callId: callId) else { return }
                phase = .idle
                notice = .unavailable(code: (error as? CallRecordingRefusal)?.code ?? "INTERNAL_ERROR")
            }
        }
    }

    @discardableResult
    func answer(accepted: Bool) -> Task<Void, Never>? {
        guard case .pending(let callId, let recordingId, let requesterId, let mine, true) = phase else { return nil }
        phase = .pending(callId: callId, recordingId: recordingId, requesterId: requesterId, mine: mine, mustAnswer: false)
        return Task { [weak self] in
            guard let self else { return }
            let consents: Bool
            if accepted {
                consents = await regimeAllowsRecording()
                if !consents { notice = .unavailable(code: CallRecordingRefusal.endToEndCode) }
            } else {
                consents = false
            }
            do {
                try await socket.answerCallRecording(callId: callId, recordingId: recordingId, accepted: consents)
            } catch {
                logger.error("call recording answer refused: \(String(describing: error))")
            }
        }
    }

    @discardableResult
    func stop() -> Task<Void, Never>? {
        switch phase {
        case .idle:
            return nil
        case .asking:
            phase = .idle
            return nil
        case .pending(let callId, let recordingId, _, _, _), .recording(let callId, let recordingId, _, _):
            let wasRecording = phase.isRecording
            finishCapture()
            phase = .idle
            notice = .stopped(reason: "stopped", wasRecording: wasRecording)
            return Task { [weak self] in
                try? await self?.socket.stopCallRecording(callId: callId, recordingId: recordingId)
            }
        }
    }

    func dismissNotice() {
        notice = nil
    }

    func callEnded() {
        finishCapture()
        phase = .idle
        isRegimeRefused = false
    }

    // MARK: - Capture

    private func recorder(for kind: CallRecordingKind) -> any CallRecordingServiceProviding {
        kind == .video ? videoRecorder : recorder
    }

    private func beginCapture(callId: String, recordingId: String, kind: CallRecordingKind) {
        guard activeCapture == nil else { return }
        let conversationId = host?.conversationId
        guard !isKnownEndToEnd(conversationId) else {
            return abandonCapture(callId: callId, recordingId: recordingId, notice: .unavailable(code: CallRecordingRefusal.endToEndCode))
        }
        let fileURL = fileDirectory.appendingPathComponent("appel-\(callId)-\(recordingId).\(kind.fileExtension)")
        do {
            try recorder(for: kind).start(fileURL: fileURL)
            activeCapture = Capture(callId: callId, recordingId: recordingId, kind: kind, conversationId: conversationId)
        } catch {
            logger.error("call recording capture failed: \(error.localizedDescription)")
            abandonCapture(callId: callId, recordingId: recordingId, notice: .saveFailed)
        }
    }

    private func abandonCapture(callId: String, recordingId: String, notice: CallRecordingNotice) {
        phase = .idle
        self.notice = notice
        pendingStopEmission = Task { [weak self] in
            try? await self?.socket.stopCallRecording(callId: callId, recordingId: recordingId)
        }
    }

    private func finishCapture() {
        guard let capture = activeCapture else { return }
        activeCapture = nil
        let capturer = recorder(for: capture.kind)
        guard let fileURL = capturer.stop() else { return }
        pendingSave = Task { [weak self] in
            await self?.save(capturer: capturer, fileURL: fileURL, capture: capture)
        }
    }

    private func save(
        capturer: any CallRecordingServiceProviding,
        fileURL: URL,
        capture: Capture
    ) async {
        let callId = capture.callId
        let recordingId = capture.recordingId
        var deposited = fileURL
        defer {
            try? FileManager.default.removeItem(at: fileURL)
            try? FileManager.default.removeItem(at: deposited)
        }
        do {
            deposited = try await capturer.finish(fileURL)
            // La conversation a pu passer au bout en bout pendant l'appel : le fichier reste ici, puis s'efface.
            guard await gateResolver.gate(conversationId: capture.conversationId).allowsCaptions else {
                notice = .unavailable(code: CallRecordingRefusal.endToEndCode)
                return
            }
            let attachmentId = try await uploader.upload(fileURL: deposited, mimeType: capture.kind.mimeType)
            try await link(callId: callId, recordingId: recordingId, attachmentId: attachmentId, attempt: 1)
            notice = .saved
        } catch {
            logger.error("call recording save failed: \(String(describing: error))")
            notice = .saveFailed
        }
    }

    /// Le fichier peut arriver avant la bulle de l'appel (409
    /// `CALL_BUBBLE_MISSING`) : on réessaie ce cas-là seulement.
    private func link(callId: String, recordingId: String, attachmentId: String, attempt: Int) async throws {
        do {
            _ = try await remote.link(callId: callId, recordingId: recordingId, attachmentId: attachmentId)
        } catch APIError.serverError(409, _) where attempt < Self.linkAttempts {
            await wait(Self.linkRetryDelayNs)
            try await link(callId: callId, recordingId: recordingId, attachmentId: attachmentId, attempt: attempt + 1)
        }
    }
}
