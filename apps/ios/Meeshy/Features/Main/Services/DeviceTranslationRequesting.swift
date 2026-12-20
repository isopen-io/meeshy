import Combine
import Foundation
import MeeshySDK
import os

// MARK: - La source : ce que le coordinateur lit de la conversation

/// La conversation vue par le coordinateur. Un protocole parce que le
/// coordinateur n'a pas à connaître `ConversationViewModel` : il lit des
/// messages, pose des traductions, et c'est tout.
@MainActor
protocol DeviceTranslationConversationSource: AnyObject {
    /// L'identifiant de la conversation pour les requêtes REST.
    var deviceTranslationConversationId: String { get }
    var deviceTranslationMessages: [Message] { get }
    /// Les langues du lecteur, DANS L'ORDRE du Prisme (`ReaderPrism.resolve`).
    var deviceTranslationReaderLanguages: [String] { get }
    /// Émet quand les messages ou leurs traductions changent — un signal, pas
    /// une valeur : le coordinateur relit l'état après sa décantation.
    var deviceTranslationTriggers: AnyPublisher<Void, Never> { get }
    /// Les langues dans lesquelles le message est déjà traduit, telles que la
    /// conversation les sert.
    func deviceTranslatedLanguages(of messageId: String) -> [String]
    /// Montre la traduction. `persisting: false` la garde en mémoire seulement —
    /// la règle des conversations chiffrées de bout en bout.
    func applyDeviceTranslation(_ translation: MessageTranslation, persisting: Bool)
}

/// Ce que l'hôte du menu sait demander au coordinateur de la conversation.
@MainActor
protocol DeviceTranslationOnDemandRequesting: AnyObject {
    func translateOnDemand(messageId: String, to language: String?) async -> String?
    /// Ce message se traduirait-il vraiment ici ? Sinon le geste n'est pas offert.
    func offersOnDemand(messageId: String) -> Bool
}

/// Le coordinateur ENGAGÉ de chaque conversation ouverte, posé par la couche de
/// la conversation tant qu'elle est montée (#12628) : le menu y lit si « Traduire »
/// aurait un effet, et l'action y demande la traduction — jamais à la passerelle.
@MainActor
final class DeviceTranslationRequesters {
    nonisolated deinit {}

    static let shared = DeviceTranslationRequesters()

    private final class WeakRequester {
        nonisolated deinit {}
        weak var value: (any DeviceTranslationOnDemandRequesting)?
        init(_ value: any DeviceTranslationOnDemandRequesting) { self.value = value }
    }

    private var byConversation: [String: WeakRequester] = [:]

    func engage(_ requester: any DeviceTranslationOnDemandRequesting, for conversationId: String) {
        byConversation[conversationId] = WeakRequester(requester)
    }

    func release(_ requester: any DeviceTranslationOnDemandRequesting, for conversationId: String) {
        guard byConversation[conversationId]?.value === requester else { return }
        byConversation[conversationId] = nil
    }

    func requester(for conversationId: String) -> (any DeviceTranslationOnDemandRequesting)? {
        byConversation[conversationId]?.value
    }

    /// « Traduire » choisi : l'appareil traduit CE message, puis la bulle passe dans
    /// la langue obtenue.
    func request(messageId: String, in viewModel: ConversationViewModel) async {
        guard let requester = requester(for: viewModel.conversationId),
              let language = await requester.translateOnDemand(messageId: messageId, to: nil)
        else { return }
        viewModel.setBubbleActiveDisplayLanguage(language, for: messageId)
    }
}
