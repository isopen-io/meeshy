import Combine
import Foundation

/// Ce qu'un retour dans l'app relit, en une lecture (#26646) : `GET /me/preferences?include=…`.
///
/// Chaque bloc est le `data` de sa route unitaire. ABSENT (`nil`) : passerelle antérieure, ou bloc en panne ce jour-là ;
/// l'appelant lit alors cette route-là, et elle seule. Un bloc illisible vaut un bloc absent.
public struct PreferencesSnapshot: Decodable, Sendable {
    enum Include: String, CaseIterable, CodingKey {
        case categories, conversations, consents
        case translationDisplay = "translation-display"
    }

    struct TranslationRules: Decodable, Sendable {
        let defaultRules: [TranslationDisplayStore.ServedRule]
    }

    /// Le plafond d'une liste jointe : pleine à ce compte, elle a peut-être une suite.
    static let pageSize = 100

    public let preferences: UserPreferences
    let categories: [ConversationCategory]?
    let conversations: [APIConversationPreferences]?
    let consents: [ConsentEntry]?
    let translationRules: [TranslationDisplayStore.ServedRule]?

    private enum CodingKeys: String, CodingKey { case included }

    /// Les seules préférences : ce que rend une passerelle antérieure.
    public init(preferences: UserPreferences) {
        self.init(preferences: preferences, categories: nil)
    }

    init(
        preferences: UserPreferences,
        categories: [ConversationCategory]?,
        conversations: [APIConversationPreferences]? = nil,
        consents: [ConsentEntry]? = nil,
        translationRules: [TranslationDisplayStore.ServedRule]? = nil
    ) {
        self.preferences = preferences
        self.categories = categories
        self.conversations = conversations
        self.consents = consents
        self.translationRules = translationRules
    }

    public init(from decoder: any Decoder) throws {
        let preferences = try UserPreferences(from: decoder)
        let included = try? decoder.container(keyedBy: CodingKeys.self).nestedContainer(keyedBy: Include.self, forKey: .included)
        self.init(
            preferences: preferences,
            categories: try? included?.decode([ConversationCategory].self, forKey: .categories),
            conversations: try? included?.decode([APIConversationPreferences].self, forKey: .conversations),
            consents: (try? included?.decode(ConsentsSnapshot.self, forKey: .consents))?.consents,
            translationRules: (try? included?.decode(TranslationRules.self, forKey: .translationDisplay))?.defaultRules
        )
    }

    var carriesNoBlock: Bool {
        categories == nil && conversations == nil && consents == nil && translationRules == nil
    }

    /// Toutes mes catégories ; `nil` quand la liste jointe a peut-être une suite.
    var everyCategory: [ConversationCategory]? {
        categories.flatMap { $0.count < Self.pageSize ? $0 : nil }
    }

    /// Les préférences par conversation changées depuis `watermark` ; `nil` quand la suite de la liste peut en porter.
    func conversationPreferences(changedSince watermark: Date?) -> [APIConversationPreferences]? {
        guard let conversations else { return nil }
        let changed = PreferenceService.changed(conversations, since: watermark)
        return changed.count < Self.pageSize ? changed : nil
    }
}

/// Quand relire au retour dans l'app. Sockets gardés vivants : tout de suite. Sinon leur reconnexion relirait la même
/// chose une seconde plus tard : on l'attend, au plus cinq secondes (#26646).
enum ForegroundReadTiming {
    static let patience: TimeInterval = 5

    static func ready(
        isConnected: Bool, reconnections: AnyPublisher<Void, Never>, patience: TimeInterval = ForegroundReadTiming.patience
    ) -> AnyPublisher<Void, Never> {
        guard !isConnected else { return Just(()).eraseToAnyPublisher() }
        return reconnections
            .merge(with: Just(()).delay(for: .seconds(patience), scheduler: DispatchQueue.main))
            .first()
            .eraseToAnyPublisher()
    }
}
