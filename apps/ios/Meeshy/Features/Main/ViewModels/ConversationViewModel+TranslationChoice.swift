import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// **La langue choisie sur un message, et ce qu'elle demande (#26314).** « Voir en français » montre la version si elle
/// est là ; sinon elle se demande, à l'appareil quand il sait faire, à Meeshy quand le serveur a le droit de lire.
extension ConversationViewModel {

    var translationDesk: MessageTranslationDesk { MessageTranslationDesk(thread: self) }

    // MARK: - Ce que l'écran propose

    func translationOffer(for message: Message) -> TranslationOffer {
        TranslationOffer(
            settings: translationDisplays.settings(for: conversationId),
            interfaceLanguage: translationDesk.interfaceLanguage,
            readerLanguages: preferredLanguages,
            canRequest: translationDesk.mayTranslate(message),
            requests: translationDesk.requests(of: message), isOnline: translationsUnderWay[message.id]?.isOnline ?? true
        )
    }

    func translationAction(for message: Message) -> TranslationAction {
        guard message.deletedAt == nil, message.messageSource == .user else { return .none }
        return BubbleContent.translationAction(
            of: message, offer: translationOffer(for: message), languages: translatedLanguages(of: message),
            chosen: bubbleLanguageSelections[message.id]?.activeDisplayLangCode
        )
    }

    /// Les langues dans lesquelles ce message se lit ou s'écoute déjà.
    func translatedLanguages(of message: Message) -> [String] {
        UnencryptedMessageGate.translations(of: message, in: self).map(\.targetLanguage)
            + UnencryptedMessageGate.translatedAudios(of: message, in: self).map(\.targetLanguage)
    }

    // MARK: - Choisir

    /// - Parameter language: `nil` rend l'original.
    func showLanguage(_ language: String?, for messageId: String) {
        chooseLanguage(language, for: messageId)
        let original = messageIndex(for: messageId).map { messages[$0].originalLanguage }
        tellOutcome(of: [messageId], asked: language.flatMap { MeeshyUser.isSameLanguage($0, original ?? "") ? nil : $0 })
    }

    /// Le choix seul : le geste d'une suite le fait pour chaque membre, et ne se dit qu'une fois.
    func chooseLanguage(_ language: String?, for messageId: String) {
        guard let message = messageIndex(for: messageId).map({ messages[$0] }) else { return }
        let chosen = language ?? message.originalLanguage
        translationDesk.noteReading(of: message, to: chosen)
        setBubbleActiveDisplayLanguage(chosen, for: message.id)
        guard !MeeshyUser.isSameLanguage(chosen, message.originalLanguage), DeviceTranslationEligibility.isUnprotected(message) else { return }
        translationDesk.requestWhatIsMissing(of: message, in: chosen)
        translationDesk.noteTranslated(message, to: chosen)
    }

    func showLanguage(_ language: String?, inGroup messageIds: [String]) {
        translationDesk.show(language, inGroup: messageIds)
        tellOutcome(of: messageIds, asked: language)
    }

    // MARK: - Dire ce que le geste a donné (#26430)

    private func tellOutcome(of messageIds: [String], asked language: String?) {
        translationSpeech.ask(language, of: messageIds)
        translationSpeech.follow(isOnScreen: { _ in true }, state: { translationState(ofSuite: $0) })
    }

    /// Un message sorti de l'écran revient à la pilule, qui le dira.
    private func tellOutcomes() {
        translationSpeech.follow(
            isOnScreen: { ids in ids.contains { isMessageOnScreen?($0) ?? false } },
            state: { translationState(ofSuite: $0) }
        )
    }

    /// Ce que montre la marque de ces messages, dits du dernier au plus ancien, et la version affichée du membre dont
    /// elle parle.
    private func translationState(ofSuite messageIds: [String]) -> TranslationSpeech.State {
        let suite = messageIds.compactMap { messageIndex(for: $0) }.map { messages[$0] }
        let mark = TranslationSuite.mark(of: suite.reversed().map { .init(id: $0.id, action: translationAction(for: $0)) })
        guard let mark, let subject = suite.first(where: { $0.id == mark.about }) else { return .init(action: .none, displayed: nil) }
        return .init(action: mark.action, displayed: translationDesk.displayedTranslation(of: subject))
    }

    /// La traduction que la personne a choisie sur ce message. Extérieur `nil` : aucun choix qui vaille encore.
    func chosenTranslation(for messageId: String) -> MessageTranslation?? {
        guard let chosen = bubbleLanguageSelections[messageId]?.activeDisplayLangCode else { return nil }
        if let index = messageIndex(for: messageId), MeeshyUser.isSameLanguage(chosen, messages[index].originalLanguage) { return .some(nil) }
        return startupDependencies.encryptedEra.servedTranslations(for: messageId, in: self)
            .first { MeeshyUser.isSameLanguage($0.targetLanguage, chosen) }
            .map { .some($0) }
    }

    // MARK: - Suivre

    /// Ce que deviennent les demandes des messages de ce fil : seules les rangées touchées se redessinent.
    func followTranslationRequests() {
        translationRequests.underWay(inConversation: conversationId, online: networkMonitor.onlineUpdates)
            .sink { [weak self] underWay in self?.adoptTranslations(underWay: underWay) }
            .store(in: &cancellables)
    }

    func adoptTranslations(underWay: [String: TranslationUnderWay]) {
        translationsUnderWay = underWay
        tellOutcomes()
    }
}

extension ConversationViewModel: TranslationContentHost {
    func shows(contentId: String) -> Bool {
        isMessageOnScreen?(contentId) ?? false
    }

    func isClosedToReader(contentId: String) -> Bool {
        messageIndex(for: contentId).map { !DeviceTranslationEligibility.isUnprotected(messages[$0]) } ?? false
    }

    func display(language: String, contentId: String) {
        guard messageIndex(for: contentId) != nil else { return }
        setBubbleActiveDisplayLanguage(language, for: contentId)
        translationRequests.adopted(contentId: contentId)
    }

    /// Le socket porte d'ordinaire la traduction ; quand il l'a manquée (app fermée, réseau coupé), le fil la relit.
    func translationArrived(_ entry: TranslationRequestLedger.Entry) async {
        defer { tellOutcomes() }
        guard case .message(conversationId, let messageId) = entry.place, entry.request.engine == .meeshy,
              let index = messageIndex(for: messageId),
              !translatedLanguages(of: messages[index]).contains(where: { MeeshyUser.isSameLanguage($0, entry.request.targetLanguage) }) else { return }
        let served = await historyLoader.restoreAround(ids: [messageId], limit: limit, readerPrism: displayedLanguages)
        extractAttachmentTranscriptions(from: served)
        extractTextTranslations(from: served)
    }
}
