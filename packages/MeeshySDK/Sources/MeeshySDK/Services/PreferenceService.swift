import Foundation
import os

// MARK: - Protocol

public protocol PreferenceServiceProviding: Sendable {
    func getCategories() async throws -> [ConversationCategory]
    func getConversationPreferences(conversationId: String) async throws -> APIConversationPreferences
    func updateConversationPreferences(conversationId: String, request: UpdateConversationPreferencesRequest) async throws
    func patchCategory(id: String, isExpanded: Bool) async throws
    func getAllPreferences() async throws -> UserPreferences
    /// `GET /me/preferences?categories=…` (#26646) : seules ces catégories sont servies, les autres valent leurs défauts.
    func getPreferences(_ categories: Set<PreferenceCategory>) async throws -> UserPreferences
    /// `GET /me/preferences?include=…` (#26646) : les préférences et ce qu'un retour dans l'app relit avec elles.
    func getPreferencesSnapshot() async throws -> PreferencesSnapshot
    func patchPreferences<T: Encodable>(category: PreferenceCategory, body: T) async throws
    func resetPreferences(category: PreferenceCategory) async throws
    func createCategory(name: String, color: String?, icon: String?) async throws -> ConversationCategory
    func getMyConversationTags() async throws -> [String]

    // MARK: - Cache-first accessors
    //
    // Each `loadCached…` returns the L2-cached snapshot synchronously (well,
    // through the GRDB actor hop) so the caller can paint UI immediately.
    // `revalidate…` re-fetches the network and persists the fresh result so
    // the next cache load is up-to-date. Callers typically chain them:
    // `if let c = await loadCachedCategories() { … apply … }
    //  let fresh = try await revalidateCategories()`
    // For mutations the caller persists explicitly via `persist…` after the
    // POST/PUT/PATCH succeeds so the optimistic local state survives a
    // subsequent revalidate.
    func loadCachedCategories() async -> [ConversationCategory]?
    func revalidateCategories() async throws -> [ConversationCategory]
    func persistCategories(_ categories: [ConversationCategory]) async

    func loadCachedConversationTags() async -> [String]?
    func revalidateConversationTags() async throws -> [String]
    func persistConversationTags(_ tags: [String]) async

    func loadCachedAllPreferences() async -> UserPreferences?
    func revalidateAllPreferences() async throws -> UserPreferences
    func persistAllPreferences(_ prefs: UserPreferences) async

    func loadCachedConversationPreferences(conversationId: String) async -> APIConversationPreferences?
    func revalidateConversationPreferences(conversationId: String) async throws -> APIConversationPreferences
    func persistConversationPreferences(conversationId: String, prefs: APIConversationPreferences) async
}

// Default no-op implementations so existing PreferenceServiceProviding
// conformers (mocks, alternate implementations) don't have to be updated
// in lock-step. Concrete `PreferenceService` overrides each to actually
// hit the L2 cache via `CacheCoordinator.shared.{categories,userTags,
// userPreferences,conversationPreferences}`.
public extension PreferenceServiceProviding {
    func getPreferences(_ categories: Set<PreferenceCategory>) async throws -> UserPreferences { try await getAllPreferences() }
    func getPreferencesSnapshot() async throws -> PreferencesSnapshot {
        PreferencesSnapshot(preferences: try await getAllPreferences())
    }

    func loadCachedCategories() async -> [ConversationCategory]? { nil }
    func revalidateCategories() async throws -> [ConversationCategory] { try await getCategories() }
    func persistCategories(_ categories: [ConversationCategory]) async {}

    func loadCachedConversationTags() async -> [String]? { nil }
    func revalidateConversationTags() async throws -> [String] { try await getMyConversationTags() }
    func persistConversationTags(_ tags: [String]) async {}

    func loadCachedAllPreferences() async -> UserPreferences? { nil }
    func revalidateAllPreferences() async throws -> UserPreferences { try await getAllPreferences() }
    func persistAllPreferences(_ prefs: UserPreferences) async {}

    func loadCachedConversationPreferences(conversationId: String) async -> APIConversationPreferences? { nil }
    func revalidateConversationPreferences(conversationId: String) async throws -> APIConversationPreferences {
        try await getConversationPreferences(conversationId: conversationId)
    }
    func persistConversationPreferences(conversationId: String, prefs: APIConversationPreferences) async {}
}

public final class PreferenceService: PreferenceServiceProviding, Sendable {
    public static let shared = PreferenceService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func getCategories() async throws -> [ConversationCategory] {
        let response: APIResponse<[ConversationCategory]> = try await api.request(MeEndpoint.preferencesCategories)
        return response.data
    }

    public func getConversationPreferences(conversationId: String) async throws -> APIConversationPreferences {
        let response: APIResponse<APIConversationPreferences> = try await api.request(
            UserPreferencesEndpoint.conversationsByConversationId(conversationId: conversationId)
        )
        return response.data
    }

    public func updateConversationPreferences(conversationId: String, request: UpdateConversationPreferencesRequest) async throws {
        // #10716 — la route rend la LIGNE entière (`data.isPinned`, `data.tags`…), pas un
        // dictionnaire de chaînes : on n'attend de la réponse que son accusé.
        let _: APIResponse<EmptySuccess> = try await api.put(
            UserPreferencesEndpoint.conversationsByConversationId(conversationId: conversationId), body: request
        )
    }

    /// Batch drag-to-reorder. `POST /user-preferences/reorder` with
    /// `{ updates: [{ conversationId, orderInCategory }] }`. Server broadcasts
    /// `USER_PREFERENCES_REORDERED` and returns `{ message }`.
    public func reorderConversations(_ updates: [(conversationId: String, orderInCategory: Int)]) async throws {
        struct Item: Encodable {
            let conversationId: String
            let orderInCategory: Int
        }
        struct Body: Encodable { let updates: [Item] }
        let body = Body(updates: updates.map { Item(conversationId: $0.conversationId, orderInCategory: $0.orderInCategory) })
        let _: APIResponse<DiscardedResponseBody> = try await api.post(
            UserPreferencesEndpoint.reorder, body: body
        )
    }

    public func patchCategory(id: String, isExpanded: Bool) async throws {
        let body = ["isExpanded": isExpanded]
        // #10716 — la route rend la LIGNE de catégorie (`isExpanded`, `order`) : seul l'accusé compte.
        let _: APIResponse<EmptySuccess> = try await api.patch(
            MeEndpoint.preferencesCategoriesByCategoryId(categoryId: id), body: body
        )
    }

    // MARK: - User Preferences (all categories)

    public func getAllPreferences() async throws -> UserPreferences {
        let response: APIResponse<UserPreferences> = try await api.request(MeEndpoint.preferences)
        return response.data
    }

    public func getPreferences(_ categories: Set<PreferenceCategory>) async throws -> UserPreferences {
        let named = PreferenceCategory.allCases.filter(categories.contains)
        guard named.count < PreferenceCategory.allCases.count else { return try await getAllPreferences() }
        let response: APIResponse<UserPreferences> = try await api.request(
            MeEndpoint.preferences,
            queryItems: [URLQueryItem(name: "categories", value: named.map(\.rawValue).joined(separator: ","))]
        )
        return response.data
    }

    public func getPreferencesSnapshot() async throws -> PreferencesSnapshot {
        let response: APIResponse<PreferencesSnapshot> = try await api.request(
            MeEndpoint.preferences,
            queryItems: [URLQueryItem(
                name: "include", value: PreferencesSnapshot.Include.allCases.map(\.rawValue).joined(separator: ","))]
        )
        return response.data
    }

    public func patchPreferences<T: Encodable>(category: PreferenceCategory, body: T) async throws {
        // #10716 — la route rend la catégorie entière (booléens, nombres) : seul l'accusé compte.
        let _: APIResponse<EmptySuccess> = try await api.patch(
            category.endpoint, body: body
        )
    }

    public func resetPreferences(category: PreferenceCategory) async throws {
        let _: APIResponse<[String: Bool]> = try await api.delete(
            category.endpoint
        )
    }

    // MARK: - Category Creation

    public func createCategory(name: String, color: String? = nil, icon: String? = nil) async throws -> ConversationCategory {
        struct Body: Encodable {
            let name: String
            let color: String?
            let icon: String?
        }
        let response: APIResponse<ConversationCategory> = try await api.post(
            MeEndpoint.preferencesCategories,
            body: Body(name: name, color: color, icon: icon)
        )
        return response.data
    }

    // MARK: - User Conversation Tags
    //
    // No dedicated server endpoint exists for tag aggregation (see webapp's
    // ConversationPreferencesStore which does the same client-side). We pull
    // the user's first page of conversation preferences (limit=200, generous
    // for UX-driven autocomplete) and extract the distinct, sorted tags.
    public func getMyConversationTags() async throws -> [String] {
        let response: APIResponse<[APIConversationPreferences]> = try await api.request(
            UserPreferencesEndpoint.conversations,
            queryItems: [
                URLQueryItem(name: "offset", value: "0"),
                URLQueryItem(name: "limit", value: "200")
            ]
        )
        var set = Set<String>()
        for prefs in response.data {
            for tag in prefs.tags ?? [] {
                let trimmed = tag.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { set.insert(trimmed) }
            }
        }
        return set.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    // MARK: - Served conversation preferences (#18916)

    private static let servedPreferencesPageSize = 100
    private static let servedPreferencesMaxPages = 20

    /// Les préférences par conversation CHANGÉES depuis `watermark`, le
    /// filigrane SERVEUR (le plus récent `updatedAt` déjà lu ; `nil` : tout).
    ///
    /// La route les sert triées `updatedAt` décroissant, par pages de 100 au
    /// plus : la lecture s'arrête à la première ligne plus ancienne que le
    /// filigrane, à la dernière page, ou à la borne de pages. Une ligne SANS
    /// `updatedAt` est gardée — ne pas savoir la dater n'autorise pas à la
    /// jeter.
    public func conversationPreferences(changedSince watermark: Date?) async throws -> [APIConversationPreferences] {
        var served: [APIConversationPreferences] = []
        for page in 0..<Self.servedPreferencesMaxPages {
            let response: OffsetPaginatedAPIResponse<[APIConversationPreferences]> = try await api.request(
                UserPreferencesEndpoint.conversations,
                method: "GET",
                body: nil,
                queryItems: [
                    URLQueryItem(name: "offset", value: String(page * Self.servedPreferencesPageSize)),
                    URLQueryItem(name: "limit", value: String(Self.servedPreferencesPageSize))
                ]
            )
            let changed = Self.changed(response.data, since: watermark)
            served.append(contentsOf: changed)
            let readsOn = changed.count == Self.servedPreferencesPageSize && response.pagination?.hasMore != false
            guard readsOn else { break }
        }
        return served
    }

    /// Les premières lignes d'une page triée `updatedAt` décroissant, jusqu'à la première plus ancienne que `watermark`.
    static func changed(_ page: [APIConversationPreferences], since watermark: Date?) -> [APIConversationPreferences] {
        Array(page.prefix { isChanged($0, since: watermark) })
    }

    private static func isChanged(_ row: APIConversationPreferences, since watermark: Date?) -> Bool {
        guard let watermark, let updatedAt = row.updatedAt else { return true }
        return updatedAt >= watermark
    }

    // MARK: - Cache-first overrides

    private static let cacheKey = "list"
    private static let allPrefsKey = "all"

    public func loadCachedCategories() async -> [ConversationCategory]? {
        let result = await CacheCoordinator.shared.categories.load(for: Self.cacheKey)
        switch result {
        case .fresh(let data, _), .stale(let data, _): return data
        case .expired, .empty: return nil
        }
    }

    public func revalidateCategories() async throws -> [ConversationCategory] {
        let fresh = try await getCategories()
        await persistCategories(fresh)
        return fresh
    }

    public func persistCategories(_ categories: [ConversationCategory]) async {
        do {
            try await CacheCoordinator.shared.categories.save(categories, for: Self.cacheKey)
        } catch {
            Logger.cache.error("persistCategories failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    public func loadCachedConversationTags() async -> [String]? {
        let result = await CacheCoordinator.shared.userTags.load(for: Self.cacheKey)
        switch result {
        case .fresh(let entries, _), .stale(let entries, _):
            return entries.map(\.name).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
        case .expired, .empty:
            return nil
        }
    }

    public func revalidateConversationTags() async throws -> [String] {
        let fresh = try await getMyConversationTags()
        await persistConversationTags(fresh)
        return fresh
    }

    public func persistConversationTags(_ tags: [String]) async {
        let entries = tags.map { ConversationTagEntry(name: $0) }
        do {
            try await CacheCoordinator.shared.userTags.save(entries, for: Self.cacheKey)
        } catch {
            Logger.cache.error("persistConversationTags failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    public func loadCachedAllPreferences() async -> UserPreferences? {
        let result = await CacheCoordinator.shared.userPreferences.load(for: Self.allPrefsKey)
        switch result {
        case .fresh(let entries, _), .stale(let entries, _):
            return entries.first?.value
        case .expired, .empty:
            return nil
        }
    }

    public func revalidateAllPreferences() async throws -> UserPreferences {
        let fresh = try await getAllPreferences()
        await persistAllPreferences(fresh)
        return fresh
    }

    public func persistAllPreferences(_ prefs: UserPreferences) async {
        let wrapped = PreferenceValue(id: Self.allPrefsKey, value: prefs)
        do {
            try await CacheCoordinator.shared.userPreferences.save([wrapped], for: Self.allPrefsKey)
        } catch {
            // Encrypted store: a failure here means the user's preferences
            // were not persisted. Surface in the log so the user can be
            // warned by a higher layer once Task 1.2 wires error UX.
            Logger.cache.error("persistAllPreferences failed (encrypted store): \(error.localizedDescription, privacy: .public)")
        }
    }

    public func loadCachedConversationPreferences(conversationId: String) async -> APIConversationPreferences? {
        let result = await CacheCoordinator.shared.conversationPreferences.load(for: conversationId)
        switch result {
        case .fresh(let entries, _), .stale(let entries, _):
            return entries.first?.value
        case .expired, .empty:
            return nil
        }
    }

    public func revalidateConversationPreferences(conversationId: String) async throws -> APIConversationPreferences {
        let fresh = try await getConversationPreferences(conversationId: conversationId)
        await persistConversationPreferences(conversationId: conversationId, prefs: fresh)
        return fresh
    }

    public func persistConversationPreferences(conversationId: String, prefs: APIConversationPreferences) async {
        let wrapped = PreferenceValue(id: conversationId, value: prefs)
        do {
            try await CacheCoordinator.shared.conversationPreferences.save([wrapped], for: conversationId)
        } catch {
            Logger.cache.error("persistConversationPreferences failed (encrypted store): \(error.localizedDescription, privacy: .public)")
        }
    }
}
