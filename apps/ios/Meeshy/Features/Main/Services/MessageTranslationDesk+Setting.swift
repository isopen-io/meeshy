import Foundation
import MeeshySDK

/// **Le réglage de traduction de la conversation, vu de son fil** : la rangée en tête de la feuille (#26428), et l'offre
/// au-dessus du champ après une deuxième suite traduite d'un geste (#26427).
extension MessageTranslationDesk {

    /// Un invité n'a pas de compte pour tenir un réglage.
    private var holdsSettings: Bool {
        thread.anonymousSession == nil && thread.authManager.currentUser != nil
    }

    private var settings: TranslationDisplayStore.Settings {
        thread.translationDisplays.settings(for: thread.conversationId)
    }

    var settingContext: TranslationSheetLaw.SettingContext {
        .conversation(conversationDisplay: settings.conversation, accountDisplay: settings.account, hasAccount: holdsSettings)
    }

    /// L'interrupteur de la feuille.
    func change(_ setting: TranslationSheetLaw.Setting) {
        guard case .conversation(_, let writes) = setting else { return }
        Task { await Self.write(.setTranslationDisplay(writes), in: thread) }
    }

    private static func write(_ mutation: UserStateMutation, in thread: ConversationViewModel) async -> Bool {
        await thread.startupDependencies.translationSettings.write(mutation, in: thread.conversationId, known: thread.currentConversation)
    }

    // MARK: - L'offre

    /// La visite de ce fil. Elle ne le retient pas : c'est lui qui la tient.
    func openVisit() -> ConversationTranslationVisit {
        ConversationTranslationVisit(.init(
            settings: { [weak thread] in thread?.translationDesk.settings ?? .init() },
            wasShown: { [weak thread] in thread?.translationDesk.wasOffered ?? true },
            remember: { [weak thread] in thread?.translationDesk.rememberOffer() },
            write: { [weak thread] mutation in
                guard let thread else { return true }
                return await Self.write(mutation, in: thread)
            }
        ))
    }

    private var wasOffered: Bool {
        thread.startupDependencies.translationOfferMemory.wasShown(thread.conversationId, to: thread.currentUserId)
    }

    private func rememberOffer() {
        thread.startupDependencies.translationOfferMemory.remember(thread.conversationId, for: thread.currentUserId)
    }

    /// Un geste vient de montrer ou de demander cette version : la visite compte la suite de ce message.
    func noteTranslated(_ message: Message, to language: String) {
        guard holdsSettings else { return }
        let isThere = thread.translatedLanguages(of: message).contains { MeeshyUser.isSameLanguage($0, language) }
        guard isThere || mayTranslate(message) else { return }
        thread.translationVisit.translated(MessageGroupRules.suite(around: message.id, in: thread.messages), engine: conversationEngine(after: message))
    }

    /// Qui traduirait la suite de cette conversation : Meeshy quand le serveur la lit, sinon l'appareil s'il sait. Le
    /// message touché est peut-être déjà traduit : la réponse de l'appareil se lit alors sur un voisin qui ne l'est pas.
    private func conversationEngine(after message: Message) -> TranslationEngineDecision {
        let serverReads = serverMayTranslate(message)
        let deviceTranslates = !serverReads
            && ([message] + thread.messages.suffix(Self.neighbours)).contains { deviceMayTranslate($0, to: interfaceLanguage) }
        return .resolve(.init(
            available: false, automatic: true, encryptionMode: serverReads ? nil : "e2ee", isProtected: false, isDeleted: false,
            device: deviceTranslates ? .ready : .unsupported, isOnline: thread.networkMonitor.isOnline
        ))
    }

    private static var neighbours: Int { 50 }
}
