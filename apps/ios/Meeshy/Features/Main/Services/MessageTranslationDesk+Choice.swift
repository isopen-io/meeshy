import Foundation
import MeeshySDK

/// **Le geste de traduction d'un message ou d'une suite, et ce que VoiceOver en dit** (#26314, #26430) : le choix se pose
/// sur chaque message, le résultat se dit une fois pour tout le geste.
extension MessageTranslationDesk {

    /// - Parameter language: `nil` rend l'original.
    func show(_ language: String?, for messageId: String) {
        choose(language, for: messageId)
        let original = threadMessage(messageId)?.originalLanguage ?? ""
        tellOutcome(of: [messageId], asked: language.flatMap { MeeshyUser.isSameLanguage($0, original) ? nil : $0 })
    }

    /// Le geste d'une suite : chacun prend la version que SA propre action propose ; `nil` rend l'original, et retire le choix de qui n'a pas abouti.
    /// - Parameter messageIds: du dernier message au plus ancien.
    func show(_ language: String?, inGroup messageIds: [String]) {
        for messageId in messageIds {
            guard let message = threadMessage(messageId) else { continue }
            let action = thread.translationAction(for: message)
            guard TranslationSuite.follows(action, isChosen: thread.bubbleLanguageSelections[message.id] != nil, tapped: language) else { continue }
            if language == nil, action != .showOriginal {
                thread.setBubbleActiveDisplayLanguage(message.originalLanguage, for: message.id)
            } else {
                choose(language, for: messageId)
            }
        }
        tellOutcome(of: messageIds, asked: language)
    }

    private func choose(_ language: String?, for messageId: String) {
        guard let message = threadMessage(messageId) else { return }
        let chosen = language ?? message.originalLanguage
        noteReading(of: message, to: chosen)
        thread.setBubbleActiveDisplayLanguage(chosen, for: message.id)
        guard !MeeshyUser.isSameLanguage(chosen, message.originalLanguage), DeviceTranslationEligibility.isUnprotected(message) else { return }
        requestWhatIsMissing(of: message, in: chosen)
        noteTranslated(message, to: chosen)
    }

    private func threadMessage(_ id: String) -> Message? {
        thread.messageIndex(for: id).map { thread.messages[$0] }
    }

    // MARK: - Dire ce que le geste a donné

    private func tellOutcome(of messageIds: [String], asked language: String?) {
        thread.translationVisit.speech.ask(language, of: messageIds)
        thread.translationVisit.speech.follow(isOnScreen: { _ in true }, state: { state(ofSuite: $0) })
    }

    /// Un message sorti de l'écran revient à la pilule, qui le dira.
    func tellOutcomes() {
        thread.translationVisit.speech.follow(
            isOnScreen: { ids in ids.contains { thread.isMessageOnScreen?($0) ?? false } },
            state: { state(ofSuite: $0) }
        )
    }

    /// Ce que montre la marque de cette suite, et la version affichée du membre dont elle parle.
    private func state(ofSuite messageIds: [String]) -> TranslationSpeech.State {
        let suite = messageIds.compactMap { threadMessage($0) }
        let mark = TranslationSuite.mark(of: suite.reversed().map { .init(id: $0.id, action: thread.translationAction(for: $0)) })
        guard let mark, let subject = suite.first(where: { $0.id == mark.about }) else { return .init(action: .none, displayed: nil) }
        return .init(action: mark.action, displayed: displayedTranslation(of: subject))
    }
}
