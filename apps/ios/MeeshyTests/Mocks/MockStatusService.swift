import Foundation
import MeeshySDK
import XCTest

nonisolated(unsafe) private let emptyPaginatedPosts: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
{"success":true,"data":[],"pagination":null,"error":null}
""")

private let stubStatusPost: APIPost = JSONStub.decode("""
{"id":"status-stub","type":"STATUS","content":"stub","moodEmoji":"\u{1F60A}","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"a1","username":"stub"}}
""")

final class MockStatusService: StatusServiceProviding, @unchecked Sendable {

    // MARK: - Stubbing

    var listResult: Result<PaginatedAPIResponse<[APIPost]>, Error> = .success(emptyPaginatedPosts)
    /// Joué pendant qu'une lecture est en vol.
    var whileListInFlight: (@MainActor () async -> Void)?
    var createResult: Result<APIPost, Error> = .success(stubStatusPost)
    var deleteResult: Result<Void, Error> = .success(())
    var reactResult: Result<Void, Error> = .success(())

    // MARK: - Call Tracking

    var listCallCount = 0
    var lastListMode: StatusService.Mode?
    var lastListCursor: String?
    var lastListLimit: Int?

    var createCallCount = 0
    var lastCreateMoodEmoji: String?
    var lastCreateContent: String?
    var lastCreateOriginalLanguage: String?
    var lastCreateVisibility: String?
    var lastCreateVisibilityUserIds: [String]?
    var lastCreateAudioUrl: String?
    var lastCreateRepostOfId: String?
    /// Références DÉCLARÉES du dernier mood publié. `nil` = aucune, ce qui
    /// n'est PAS `[]`.
    var lastCreateMentions: [PostMentionInput]?
    /// La ville jointe au dernier mood publié — `nil` : aucune.
    var lastCreateOriginPosition: PostOriginPosition?

    var deleteCallCount = 0
    var lastDeleteStatusId: String?

    var reactCallCount = 0
    var lastReactStatusId: String?
    var lastReactEmoji: String?

    // MARK: - Protocol Conformance

    func list(mode: StatusService.Mode, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        listCallCount += 1
        lastListMode = mode
        lastListCursor = cursor
        lastListLimit = limit
        await whileListInFlight?()
        return try listResult.get()
    }

    func create(moodEmoji: String, content: String?, originalLanguage: String?,
                visibility: String,
                visibilityUserIds: [String]?,
                audioUrl: String? = nil, repostOfId: String? = nil,
                mentions: [PostMentionInput]? = nil,
                originPosition: PostOriginPosition? = nil) async throws -> APIPost {
        lastCreateMentions = mentions
        lastCreateOriginPosition = originPosition
        createCallCount += 1
        lastCreateMoodEmoji = moodEmoji
        lastCreateContent = content
        lastCreateOriginalLanguage = originalLanguage
        lastCreateVisibility = visibility
        lastCreateVisibilityUserIds = visibilityUserIds
        lastCreateAudioUrl = audioUrl
        lastCreateRepostOfId = repostOfId
        let result = createResult
        if let onCreate { await onCreate() }
        return try result.get()
    }

    /// Joué PENDANT l'appel de création : l'écho socket qui la précède.
    var onCreate: (@MainActor () async -> Void)?

    func delete(statusId: String) async throws {
        deleteCallCount += 1
        lastDeleteStatusId = statusId
        try deleteResult.get()
    }

    func react(statusId: String, emoji: String) async throws {
        reactCallCount += 1
        lastReactStatusId = statusId
        lastReactEmoji = emoji
        try reactResult.get()
    }

    // MARK: - Reset

    func reset() {
        listResult = .success(emptyPaginatedPosts)
        listCallCount = 0
        lastListMode = nil
        lastListCursor = nil
        lastListLimit = nil

        createResult = .success(stubStatusPost)
        createCallCount = 0
        lastCreateMoodEmoji = nil
        lastCreateContent = nil
        lastCreateOriginalLanguage = nil
        lastCreateVisibility = nil
        lastCreateVisibilityUserIds = nil
        lastCreateAudioUrl = nil
        lastCreateRepostOfId = nil
        lastCreateOriginPosition = nil

        deleteResult = .success(())
        deleteCallCount = 0
        lastDeleteStatusId = nil

        reactResult = .success(())
        reactCallCount = 0
        lastReactStatusId = nil
        lastReactEmoji = nil
    }
}
