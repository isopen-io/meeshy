import Combine
import Foundation
import MeeshySDK

/// **Le réglage « Réponses suggérées » de la personne (D4, #22886, #22911)**, le seul endroit où elles s'allument ou
/// s'éteignent pour toute l'application.
///
/// Il vit dans le bloc `message` des préférences du compte, synchronisé entre ses appareils, et vaut « activé » tant
/// qu'aucun document ne dit le contraire. Le fil d'une conversation ouverte s'y abonne : coupé, les puces partent à
/// l'instant ; rallumé, elles reviennent à la relecture qui suit.
@MainActor
protocol SuggestedRepliesSettingProviding: AnyObject {
    var isSuggestedRepliesEnabled: Bool { get }
    /// Chaque valeur qui SUIT la valeur présente, sans doublon. Elle peut partir avant que `isSuggestedRepliesEnabled`
    /// ne change (`@Published`) : c'est la valeur publiée qui fait foi.
    var suggestedRepliesEnabledChanges: AnyPublisher<Bool, Never> { get }
}

extension UserPreferencesManager: SuggestedRepliesSettingProviding {
    var isSuggestedRepliesEnabled: Bool { message.suggestedRepliesEnabled }

    var suggestedRepliesEnabledChanges: AnyPublisher<Bool, Never> {
        $message.map(\.suggestedRepliesEnabled).removeDuplicates().dropFirst().eraseToAnyPublisher()
    }
}

/// Le texte que la bulle a servi au lecteur, et la langue où il l'a lu.
nonisolated struct SuggestedReplyServedText: Equatable, Sendable {
    let text: String
    let language: String?
}

/// Ce que la VISITE a vu et qu'aucun message ne porte : les flous levés à l'écran, les flammes affichées.
nonisolated struct ConversationSuggestionVisit: Equatable, Sendable {
    var revealedBlurs: Set<String> = []
    var displayedFlames: Set<String> = []
}

/// Le cadre de la conversation au moment de la demande : qui lit, dans quelle langue, ce que l'écran montre, et si la
/// personne veut des suggestions.
nonisolated struct ConversationSuggestionFrame: Equatable, Sendable {
    let viewerId: String
    let readerLanguage: String?
    let composerEmpty: Bool
    let anchorDisplayed: Bool
    let isGroup: Bool
    let activeMembers: Int?
    let suggestedRepliesEnabled: Bool
    let now: Date
}

/// **Le fil, tel que l'écran l'a servi, mis dans la forme que la loi des réponses suggérées lit (#22908).**
///
/// Le texte d'un élément est celui que la bulle affiche (`MessageExitTransport.displayedVersion`), jamais une
/// nouvelle descente du Prisme. Ce que l'écran ne montre pas ne se lit pas : une vue unique scellée ou déjà
/// consommée, un message chiffré de bout en bout dont cet appareil n'a pas le clair, un message supprimé. Le
/// reste — flou, flamme — est remis avec sa nature, et c'est la loi qui l'admet ou non selon le témoin de la
/// visite, tiré de l'état réel : vues uniques ouvertes, clairs posés sur l'appareil, flous levés, flammes vues.
/// Quand la personne a coupé le réglage, rien du fil ne se lit : la loi reçoit un fil vide et se tait.
enum ConversationSuggestionSource {
    /// Les derniers messages du fil que l'adaptateur lit : la loi n'en retient qu'une poignée.
    static let windowSize = 64

    static func input(
        messages: [MeeshyMessage],
        served: (MeeshyMessage) -> SuggestedReplyServedText,
        visit: ConversationSuggestionVisit,
        frame: ConversationSuggestionFrame
    ) -> SuggestedRepliesPlanInput {
        let window = frame.suggestedRepliesEnabled ? Array(messages.suffix(windowSize)) : []
        return SuggestedRepliesPlanInput(
            items: window.map { item(for: $0, viewerId: frame.viewerId, served: served) },
            witness: witness(of: window, visit: visit),
            now: milliseconds(frame.now),
            readerLanguage: frame.readerLanguage,
            enabled: frame.suggestedRepliesEnabled,
            composerEmpty: frame.composerEmpty,
            anchorDisplayed: frame.anchorDisplayed,
            readOnly: false,
            isGroup: frame.isGroup,
            activeMembers: frame.activeMembers
        )
    }

    static func item(
        for message: MeeshyMessage,
        viewerId: String,
        served: (MeeshyMessage) -> SuggestedReplyServedText
    ) -> SuggestedReplyThreadItem {
        let text = isReadable(message) ? served(message) : nil
        let shown = text.flatMap { $0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        let missedCall = missedCallFromSomeoneElse(message, viewerId: viewerId)
        return SuggestedReplyThreadItem(
            id: message.id,
            role: role(of: message, missedCall: missedCall),
            speaker: missedCall?.initiatorId ?? message.senderId,
            text: shown?.text,
            language: shown?.language,
            kind: missedCall == nil ? kind(of: message) : .missedCall,
            durationSeconds: voiceSeconds(of: message),
            nature: nature(of: message),
            blurred: isBlurred(message),
            endToEnd: message.isEncrypted,
            deleted: message.deletedAt != nil,
            expiresAt: message.expiresAt.map(milliseconds),
            addressesMe: message.replyTo?.isMe == true
        )
    }

    /// Ce que CE lecteur a ouvert ou déchiffré, lu sur les messages ; ce que la visite a vu, tel quel.
    static func witness(of messages: [MeeshyMessage], visit: ConversationSuggestionVisit) -> SuggestedReplyWitness {
        SuggestedReplyWitness(
            displayed: visit.displayedFlames,
            revealed: visit.revealedBlurs,
            opened: Set(messages.filter { $0.holdsViewOnce && $0.isViewOnceRevealed && !$0.isViewOnceOpened }.map(\.id)),
            decrypted: Set(messages.filter { $0.isEncrypted && $0.isContentDecryptedOnDevice }.map(\.id))
        )
    }

    static func milliseconds(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1000).rounded())
    }

    // MARK: - Ce que l'écran montre

    private static func isReadable(_ message: MeeshyMessage) -> Bool {
        message.deletedAt == nil
            && !message.isViewOnceSealed
            && !message.isViewOnceOpened
            && (!message.isEncrypted || message.isContentDecryptedOnDevice)
    }

    private static func missedCallFromSomeoneElse(_ message: MeeshyMessage, viewerId: String) -> CallSummaryMetadata? {
        guard let call = message.callSummary, call.outcome == .missed, call.initiatorId != viewerId else { return nil }
        return call
    }

    private static func role(of message: MeeshyMessage, missedCall: CallSummaryMetadata?) -> SuggestedReplyRole {
        if missedCall != nil { return .other }
        switch message.messageSource {
        case .user, .agent: return message.isMe ? .me : .other
        case .system, .ads, .app, .authority: return .system
        }
    }

    private static func kind(of message: MeeshyMessage) -> SuggestedReplyItemKind {
        if message.sticker != nil || message.messageType == .sticker { return .sticker }
        if message.location != nil || message.messageType == .location { return .location }
        switch message.attachments.first?.type {
        case .audio?: return .voice
        case .image?: return .image
        case .video?: return .video
        case .location?: return .location
        case .file?: return .file
        case nil: return kind(of: message.messageType)
        }
    }

    private static func kind(of type: MeeshyMessage.MessageType) -> SuggestedReplyItemKind {
        switch type {
        case .audio: return .voice
        case .image: return .image
        case .video: return .video
        case .file: return .file
        case .location: return .location
        case .sticker: return .sticker
        case .text, .poll: return .text
        }
    }

    private static func voiceSeconds(of message: MeeshyMessage) -> Double? {
        guard let voice = message.attachments.first(where: { $0.type == .audio }), let duration = voice.duration else { return nil }
        return Double(duration) / 1000
    }

    /// La nature de disparition, celle de la loi de sortie : une valeur inconnue se lit vue unique (fail-closed).
    private static func nature(of message: MeeshyMessage) -> SuggestedReplyNature {
        SuggestedReplyNature(rawValue: message.contentExitLaw.nature.rawValue) ?? .viewOnce
    }

    private static func isBlurred(_ message: MeeshyMessage) -> Bool {
        message.isBlurred || message.attachments.contains { piece in
            piece.isBlurred || ((piece.effectFlags ?? 0) & MessageEffectFlags.blurred.rawValue) != 0
        }
    }
}

// MARK: - Le fil du modèle de vue

extension ConversationSuggestionSource {
    /// Les derniers messages, avec l'état de la visite que la cellule leur pose : vue unique ouverte, clair posé
    /// sur l'appareil, verdict de la couche appareil d'un hybride (`ThreadVisitState`).
    static func window(of viewModel: ConversationViewModel) -> [MeeshyMessage] {
        viewModel.messages.suffix(windowSize).map { message in
            var visited = message
            ThreadVisitState.apply(to: &visited, from: viewModel)
            return visited
        }
    }

    /// Ce que la bulle affiche, et dans quelle langue : le site que « Copier » et la Rivière lisent.
    static func served(_ message: MeeshyMessage, in viewModel: ConversationViewModel) -> SuggestedReplyServedText {
        let version = MessageExitTransport.displayedVersion(message, in: viewModel)
        return SuggestedReplyServedText(text: version.text, language: version.language)
    }
}
