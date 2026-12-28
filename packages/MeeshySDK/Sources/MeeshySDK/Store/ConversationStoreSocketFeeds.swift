import Combine
import Foundation

struct ConversationStoreSocketFeeds {
    let conversationUpdated: AnyPublisher<ConversationUpdatedEvent, Never>
    let conversationDeleted: AnyPublisher<ConversationDeletedSocketEvent, Never>
    let conversationRestored: AnyPublisher<ConversationRestoredSocketEvent, Never>
    let conversationObsoleted: AnyPublisher<ConversationObsoletedEvent, Never>
    let participantLeft: AnyPublisher<ParticipantLeftEvent, Never>
    let participantBanned: AnyPublisher<ParticipantBannedEvent, Never>
    let userPreferencesUpdated: AnyPublisher<UserPreferencesConversationUpdatedSocketEvent, Never>
    let userPreferencesReordered: AnyPublisher<UserPreferencesReorderedSocketEvent, Never>
    let userUpdated: AnyPublisher<UserUpdatedEvent, Never>
    let readStatusUpdated: AnyPublisher<ReadStatusUpdateEvent, Never>
    let unreadUpdated: AnyPublisher<UnreadUpdateEvent, Never>
    let categoryCreated: AnyPublisher<CategorySocketEvent, Never>
    let categoryUpdated: AnyPublisher<CategorySocketEvent, Never>
    let categoryDeleted: AnyPublisher<CategoryDeletedSocketEvent, Never>
    let categoriesReordered: AnyPublisher<CategoriesReorderedSocketEvent, Never>
    let didReconnect: AnyPublisher<Void, Never>

    /// TOUTE connexion du socket, la PREMIÈRE comprise.
    ///
    /// `didReconnect` en est un SOUS-ENSEMBLE strict
    /// (`handleConnectionEstablished` ne l'émet que `if wasReconnect`), et c'est
    /// cette différence qui a laissé deux des trois gestes de rattrapage hors
    /// du démarrage à froid (#20341). La fenêtre que le rattrapage ferme est
    /// « le socket n'écoutait pas » : le lancement de l'app en est un cas, pas
    /// une exception.
    let didConnect: AnyPublisher<Void, Never>

    /// Une coupure, avec le dernier signe de vie qui la précède (`SocketHearing`) : c'est lui qui date ce qu'elle a pu
    /// faire manquer, la coupure étant parfois constatée des heures après (#26646). `nil` : aucun signe connu.
    let didDisconnect: AnyPublisher<Date?, Never>

    /// Une catégorie change ailleurs, quel que soit le geste.
    var categoriesAnnounced: AnyPublisher<Void, Never> {
        Publishers.Merge4(
            categoryCreated.map { _ in () }, categoryUpdated.map { _ in () },
            categoryDeleted.map { _ in () }, categoriesReordered.map { _ in () }
        ).eraseToAnyPublisher()
    }

    /// Une préférence de conversation change ailleurs.
    var preferencesAnnounced: AnyPublisher<Void, Never> {
        Publishers.Merge(
            userPreferencesUpdated.map { _ in () }, userPreferencesReordered.map { _ in () }
        ).eraseToAnyPublisher()
    }
}
