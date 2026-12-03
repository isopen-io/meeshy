import Combine
import MeeshySDK

@MainActor
public struct UserProfileDependencies {
    public let currentUser: @MainActor () -> MeeshyUser?
    public let relationships: any ProfileRelationshipStateProviding
    public let social: any ProfileSocialActionsProviding
    public let userUpdates: AnyPublisher<UserUpdatedEvent, Never>
    public let fallbackProfileLoading: any ProfileLoading
    /// « En commun » (#19377) : communautés, amis et médias partagés, cache d'abord. Absente, la fiche s'en passe.
    public let inCommon: any ProfileInCommonLoading
    /// « Faire connaissance » (#19456) : le verdict « écrire part en demande » et l'envoi. Absente, la fiche s'en passe.
    public let acquaintance: (any ProfileAcquaintanceProviding)?
    /// Hors ligne, ce que la file garde pour la personne (#19465). Absente, la fiche ne pose pas le bloc.
    public let pendingQueue: (any ProfilePendingQueueProviding)?
    /// « Joindre des messages » à un signalement (#19609). Absente, ou sans limite annoncée, la feuille s'en passe.
    public let reportMessages: (any ProfileReportMessagesProviding)?
    /// La pastille d'« Écrire » (#19646) : la liste des conversations du cache. Absente, aucune pastille.
    public let directUnread: (any ProfileDirectUnreadProviding)?
    /// Le nom personnel donné à la personne (#21418). Absente, la fiche titre sur le nom de profil.
    public let contactNames: (any ProfileContactNameProviding)?

    public init(
        currentUser: @escaping @MainActor () -> MeeshyUser?,
        relationships: any ProfileRelationshipStateProviding,
        social: any ProfileSocialActionsProviding,
        userUpdates: AnyPublisher<UserUpdatedEvent, Never>,
        fallbackProfileLoading: any ProfileLoading,
        inCommon: any ProfileInCommonLoading = ProfileInCommonUnavailable(),
        acquaintance: (any ProfileAcquaintanceProviding)? = nil,
        pendingQueue: (any ProfilePendingQueueProviding)? = nil,
        reportMessages: (any ProfileReportMessagesProviding)? = nil,
        directUnread: (any ProfileDirectUnreadProviding)? = nil,
        contactNames: (any ProfileContactNameProviding)? = nil
    ) {
        self.contactNames = contactNames
        self.currentUser = currentUser
        self.relationships = relationships
        self.social = social
        self.userUpdates = userUpdates
        self.fallbackProfileLoading = fallbackProfileLoading
        self.inCommon = inCommon
        self.acquaintance = acquaintance
        self.pendingQueue = pendingQueue
        self.reportMessages = reportMessages
        self.directUnread = directUnread
    }
}
