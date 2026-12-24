import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce qu'un message d'un fil peut faire traduire, et par qui (#26314)** : l'appareil quand il sait, Meeshy quand le
/// serveur a le droit de lire, personne sinon. Fail-closed en conversation chiffrée de bout en bout (#11214).
@MainActor
struct MessageTranslationDesk {
    let thread: ConversationViewModel
    var devices: DeviceTranslationRequesters = .shared
    var transcriptions: AttachmentService = .shared

    var interfaceLanguage: String {
        AppGroupInterfaceLanguageStore().publishedCode ?? "fr"
    }

    /// Un moteur a le droit de traduire ce message, et sait le faire.
    func mayTranslate(_ message: Message) -> Bool {
        guard hasSomethingToTranslate(message), DeviceTranslationEligibility.isUnprotected(message) else { return false }
        return serverMayTranslate(message) || deviceMayTranslate(message, to: interfaceLanguage)
    }

    /// Le serveur lit ce message, et ce compte peut lui demander quelque chose. Fail-closed en E2EE (#11214).
    func serverMayTranslate(_ message: Message) -> Bool {
        thread.authManager.currentUser != nil && !message.id.hasPrefix("cid_") && !message.id.hasPrefix("temp_")
            && ServerTranslationAdmission.admits(
                message, conversationEncryptionMode: thread.startupDependencies.encryptedEra.encryptionMode(thread.currentConversation?.encryptionMode, in: thread))
    }

    /// Le serveur peut transcrire ce vocal ou en produire une version.
    func serverMayHear(_ message: Message) -> Bool {
        serverMayTranslate(message) && DeviceTranslationEligibility.isUnprotected(message)
    }

    private func deviceMayTranslate(_ message: Message, to language: String) -> Bool {
        devices.requester(for: thread.conversationId)?.offersOnDemand(messageId: message.id, to: language) == true
    }

    private func hasSomethingToTranslate(_ message: Message) -> Bool {
        Self.hasText(message) || message.attachments.contains { $0.type == .audio }
    }

    private static func hasText(_ message: Message) -> Bool {
        !message.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    // MARK: - Demander

    func requestWhatIsMissing(of message: Message, in language: String) {
        let place = TranslationRequestLedger.Place.message(conversationId: thread.conversationId, messageId: message.id)
        let served = UnencryptedMessageGate.translations(of: message, in: thread)
        let serverReads = serverMayTranslate(message)
        if Self.hasText(message), !served.contains(where: { MeeshyUser.isSameLanguage($0.targetLanguage, language) }) {
            requestText(of: message, in: language, place: place, serverReads: serverReads)
        }
        guard serverReads else { return }
        for piece in message.attachments where piece.type == .audio {
            let isSpokenIn = MeeshyUser.isSameLanguage(thread.trackOriginLanguage(for: piece, message: message), language)
            let isThere = thread.translatedAudioTracks(for: piece, messageId: message.id).contains { MeeshyUser.isSameLanguage($0.targetLanguage, language) }
            guard !isSpokenIn, !isThere else { continue }
            thread.translationRequests.ask(.init(kind: .attachment, id: piece.id), language: language, place: place)
        }
    }

    private func requestText(of message: Message, in language: String, place: TranslationRequestLedger.Place, serverReads: Bool) {
        let target = TranslationRequest.Target(kind: .message, id: message.id)
        guard deviceMayTranslate(message, to: language),
              let requester = devices.requester(for: thread.conversationId) else {
            if serverReads { thread.translationRequests.ask(target, language: language, place: place) }
            return
        }
        Task {
            await thread.translationRequests.follow(target, language: language, place: place, mayLeaveDevice: serverReads) {
                await requester.translateOnDemand(messageId: message.id, to: language) != nil
            }
        }
    }

    // MARK: - La feuille

    func sheetLaw(for message: Message, isOnline: Bool) -> TranslationSheetLaw {
        let serverReads = serverMayTranslate(message)
        let chosen = thread.bubbleLanguageSelections[message.id]?.activeDisplayLangCode
        let languages = thread.translatedLanguages(of: message)
        let displayed = thread.translationOffer(for: message)
            .standingChoice(chosen, originalLanguage: message.originalLanguage, languages: languages)
            ?? thread.preferredTranslation(for: message.id)?.targetLanguage
            ?? thread.servedAudioTracks(of: message).values.compactMap(\.language).first
        return TranslationSheetLaw(.init(
            originalLanguage: message.originalLanguage,
            displayedLanguage: displayed.flatMap { MeeshyUser.isSameLanguage($0, message.originalLanguage) ? nil : $0 },
            availableLanguages: languages,
            requests: thread.translationRequests.ledger.requests(forContent: message.id)
                .filter { request in message.editedAt.map { request.requestedAt >= $0 } ?? true }
                .map(TranslationSheetLaw.Request.init),
            interfaceLanguage: interfaceLanguage,
            profileLanguages: thread.preferredLanguages,
            supportedLanguages: serverReads ? LanguageData.serverTranslationCodes : LanguageData.allLanguages.map(\.code)
                .filter { deviceMayTranslate(message, to: $0) },
            engine: translationEngine(for: message, serverReads: serverReads, isOnline: isOnline),
            transcript: transcriptState(of: message, serverReads: serverReads)
        ))
    }

    /// En clair, une traduction faite ici se partage aux autres membres : la feuille ne promet donc « rien n'est
    /// envoyé » que pour un message que le serveur ne lit pas.
    private func translationEngine(for message: Message, serverReads: Bool, isOnline: Bool) -> TranslationEngineDecision {
        guard mayTranslate(message) || !serverReads else { return .available }
        return .resolve(.init(
            available: false, automatic: false, encryptionMode: serverReads ? nil : "e2ee",
            isProtected: !DeviceTranslationEligibility.isUnprotected(message), isDeleted: message.deletedAt != nil,
            device: !serverReads && deviceMayTranslate(message, to: interfaceLanguage) ? .ready : .unsupported, isOnline: isOnline
        ))
    }

    private func transcriptState(of message: Message, serverReads: Bool) -> TranslationSheetLaw.Transcript {
        guard message.attachments.contains(where: { $0.type == .audio }) else { return .none }
        return serverReads && !untranscribedPieces(of: message).isEmpty ? .absent : .ready
    }

    private func untranscribedPieces(of message: Message) -> [MessageAttachment] {
        message.attachments.filter {
            $0.type == .audio && $0.transcription == nil && thread.originalTranscription(for: $0, messageId: message.id) == nil
        }
    }

    /// « Transcrire » : le texte arrive par le même chemin que les transcriptions automatiques.
    func transcribe(_ message: Message) {
        guard serverMayTranslate(message), DeviceTranslationEligibility.isUnprotected(message) else { return }
        for piece in untranscribedPieces(of: message) {
            Task {
                do {
                    try await transcriptions.requestTranscription(attachmentId: piece.id)
                } catch {
                    HapticFeedback.error()
                    FeedbackToastManager.shared.showError(String(localized: "composer.audio.transcription.unavailable", defaultValue: "Transcription indisponible", bundle: .main))
                }
            }
        }
    }
}
