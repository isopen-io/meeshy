import XCTest
@testable import MeeshySDK

/// #23301 — les messages, le fil et les commentaires servis à un client qui annonce leur capacité réduisent une
/// personne connue à `{ id, identityVersion }` (#23294). Chaque page se complète depuis `KnownPeopleCache` AVANT toute
/// conversion ou écriture en cache ; ce qui manque se demande par lot ; une page qu'on ne sait pas compléter se relit
/// entière, et un nom ou un avatar connu n'est jamais remplacé par du vide.
final class SurfaceIdentityHydrationTests: XCTestCase {

    private let aurora = ServedProfileDecorItem(pack: "meeshy-rings", item: "aurora", origin: .builtin)

    override func tearDown() {
        for capability in [ClientCapability.identityRefMessages, .identityRefFeed, .identityRefComments] {
            ClientCapabilities.setEnabled(capability, false)
        }
        super.tearDown()
    }

    private func makeCache(_ people: [KnownPerson] = []) -> KnownPeopleCache {
        let cache = KnownPeopleCache(fileURL: nil, capacity: 100)
        cache.waitUntilRestored()
        cache.remember(people)
        return cache
    }

    private func ada(version: String = "v-ada") -> KnownPerson {
        KnownPerson(id: "ada", name: "Ada Lovelace", username: "ada", avatarURL: "ada.jpg", ring: aurora, identityVersion: version)
    }

    private func makeSUT(cache: KnownPeopleCache, api: MockAPIClient = MockAPIClient()) -> SurfaceIdentityHydrator {
        SurfaceIdentityHydrator(cache: cache, resolver: IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache))
    }

    private func identities(_ people: [PersonIdentity]) -> APIResponse<PersonIdentitiesPayload> {
        APIResponse(success: true, data: PersonIdentitiesPayload(people: people), error: nil)
    }

    private func announced() -> [String] {
        ClientCapabilities.headerValue().split(separator: ",").map(String.init)
    }

    // MARK: - Charges telles que la passerelle les sert (mesurées sur staging le 2026-12-11)

    private let reducedMessage = #"""
    {"id":"m1","conversationId":"c1","senderId":"p-ada","content":"Salut","createdAt":"2026-12-01T10:00:00.000Z",
     "sender":{"id":"p-ada","userId":"ada","isOnline":false,"identityVersion":"v-ada","type":"user"}}
    """#

    private let fullMessage = #"""
    {"id":"m1","conversationId":"c1","senderId":"p-ada","content":"Salut","createdAt":"2026-12-01T10:00:00.000Z",
     "sender":{"id":"p-ada","userId":"ada","username":"ada","displayName":"Ada Lovelace","avatar":"ada.jpg","isOnline":false,"identityVersion":"v-ada","type":"user"}}
    """#

    private let localNameMessage = #"""
    {"id":"m2","conversationId":"c1","senderId":"p-bob","content":"Yo","createdAt":"2026-12-01T10:00:00.000Z",
     "sender":{"id":"p-bob","userId":"bob","username":"bob","displayName":"Bob (voisin)","avatar":null,"identityVersion":"v-bob","type":"user"}}
    """#

    private let reducedPost = #"""
    {"id":"post1","type":"POST","content":"Bonjour","createdAt":"2026-12-01T10:00:00.000Z",
     "author":{"id":"ada","identityVersion":"v-ada"},
     "comments":[{"id":"k1","content":"Bravo","createdAt":"2026-12-01T10:01:00.000Z","author":{"id":"bob","identityVersion":"v-bob"}}],
     "repostOf":{"id":"post0","createdAt":"2026-11-30T10:00:00.000Z","author":{"id":"cy","username":"cy","displayName":"Cy","avatar":null,"identityVersion":"v-cy"}}}
    """#

    private let reducedComment = #"""
    {"id":"k1","content":"Bravo","createdAt":"2026-12-01T10:01:00.000Z","author":{"id":"ada","identityVersion":"v-ada"}}
    """#

    private func message(_ json: String) async throws -> APIMessage {
        try await APIClient.decodeOffMain(APIMessage.self, from: Data(json.utf8))
    }

    private func post(_ json: String) async throws -> APIPost {
        try await APIClient.decodeOffMain(APIPost.self, from: Data(json.utf8))
    }

    private func comment(_ json: String) async throws -> APIPostComment {
        try await APIClient.decodeOffMain(APIPostComment.self, from: Data(json.utf8))
    }

    // MARK: - Décodage : qui est réduit

    func test_decode_reducedSender_isAnIdentityRefOnItsAccount() async throws {
        let served = try await message(reducedMessage)
        XCTAssertEqual(served.sender?.identityRef, IdentityRef(id: "ada", identityVersion: "v-ada"))
        let whole = try await message(fullMessage)
        XCTAssertNil(whole.sender?.identityRef)
    }

    func test_decode_reducedPost_listsAuthorAndPreviewCommentAuthor() async throws {
        let served = try await post(reducedPost)
        XCTAssertEqual(served.identityRefs, [IdentityRef(id: "ada", identityVersion: "v-ada"),
                                             IdentityRef(id: "bob", identityVersion: "v-bob")])
    }

    // MARK: - Messages

    func test_hydrateMessages_knownPerson_fillsTheSenderWithoutNetwork() async throws {
        let api = MockAPIClient()
        let sut = makeSUT(cache: makeCache([ada()]), api: api)

        let hydrated = try await sut.hydrate([message(reducedMessage)])

        XCTAssertEqual(api.requestCount, 0)
        XCTAssertEqual(hydrated[0].sender?.name, "Ada Lovelace")
        XCTAssertEqual(hydrated[0].sender?.username, "ada")
        XCTAssertEqual(hydrated[0].sender?.resolvedAvatar, "ada.jpg")
        XCTAssertEqual(hydrated[0].sender?.profileDecor?.avatarRing, aurora)
    }

    func test_hydrateMessages_localNameServedWhole_isKeptAndNotLearnedAsTheAccount() async throws {
        let cache = makeCache()
        let sut = makeSUT(cache: cache)

        let hydrated = try await sut.hydrate([message(localNameMessage)])

        XCTAssertEqual(hydrated[0].sender?.name, "Bob (voisin)")
        XCTAssertNil(cache.person(for: "bob")?.identityVersion)
    }

    func test_hydrateMessages_unknownPerson_resolvesItByBatch() async throws {
        let cache = makeCache()
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([
            PersonIdentity(id: "ada", username: "ada", displayName: "Ada Lovelace", avatar: "ada.jpg",
                           profileDecor: nil, identityVersion: "v-ada"),
        ]))
        let sut = makeSUT(cache: cache, api: api)

        let hydrated = try await sut.hydrate([message(reducedMessage), message(reducedMessage)])

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(hydrated.map { $0.sender?.name }, ["Ada Lovelace", "Ada Lovelace"])
    }

    func test_hydrateMessages_resolverFailsAndPersonUnknown_throwsInsteadOfServingAnEmptyName() async throws {
        let api = MockAPIClient()
        api.errorToThrow = URLError(.timedOut)
        let sut = makeSUT(cache: makeCache(), api: api)
        let served = try await message(reducedMessage)

        do {
            _ = try await sut.hydrate([served])
            XCTFail("une personne inconnue ne doit pas partir vide vers le cache")
        } catch {
            XCTAssertTrue(error is IdentityResolutionError)
        }
    }

    func test_hydrateMessages_answeredWithoutThePerson_throwsRatherThanLeavingAHole() async throws {
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([]))
        let sut = makeSUT(cache: makeCache(), api: api)
        let served = try await message(reducedMessage)

        do {
            _ = try await sut.hydrate([served])
            XCTFail("une personne absente de la réponse ne doit pas rester réduite")
        } catch {
            XCTAssertTrue(error is IdentityResolutionError)
        }
    }

    // MARK: - Fil

    func test_hydratePosts_fillsAuthorAndPreviewComments_andLearnsTheWholeRepostAuthor() async throws {
        let cache = makeCache([ada(), KnownPerson(id: "bob", name: "Bob", username: "bob", avatarURL: nil, ring: nil,
                                                  identityVersion: "v-bob")])
        let api = MockAPIClient()
        let sut = makeSUT(cache: cache, api: api)

        let hydrated = try await sut.hydrate([post(reducedPost)])

        XCTAssertEqual(api.requestCount, 0)
        XCTAssertEqual(hydrated[0].author.name, "Ada Lovelace")
        XCTAssertEqual(hydrated[0].author.avatar, "ada.jpg")
        XCTAssertEqual(hydrated[0].author.profileDecor?.avatarRing, aurora)
        XCTAssertEqual(hydrated[0].comments?.first?.author.name, "Bob")
        XCTAssertEqual(hydrated[0].repostOf?.author.name, "Cy")
        XCTAssertEqual(cache.person(for: "cy")?.identityVersion, "v-cy")
        XCTAssertEqual(hydrated[0].toFeedPost(preferredLanguages: ["fr"]).author, "Ada Lovelace")
    }

    // MARK: - Commentaires

    func test_hydrateComments_knownPerson_fillsTheAuthor() async throws {
        let sut = makeSUT(cache: makeCache([ada()]))

        let hydrated = try await sut.hydrate([comment(reducedComment)])

        XCTAssertEqual(hydrated[0].author.name, "Ada Lovelace")
        XCTAssertEqual(hydrated[0].author.username, "ada")
    }

    // MARK: - La capacité ne part qu'avec une lecture qui sait compléter

    func test_announced_surfaceCapabilityEnabled_isNotSentOutsideItsReads() {
        ClientCapabilities.setEnabled(.identityRefMessages, true)

        XCTAssertFalse(announced().contains("identity-ref-messages"))
    }

    func test_readMessages_capabilityEnabled_announcesItForThatReadOnly() async throws {
        ClientCapabilities.setEnabled(.identityRefMessages, true)
        let sut = makeSUT(cache: makeCache([ada()]))
        var seen: [String] = []

        _ = try await sut.messages {
            seen = self.announced()
            return MessagesAPIResponse(success: true, data: [try await self.message(self.reducedMessage)],
                                       pagination: nil, cursorPagination: nil, hasNewer: nil, meta: nil)
        }

        XCTAssertTrue(seen.contains("identity-ref-messages"))
        XCTAssertFalse(seen.contains("identity-ref-feed"))
        XCTAssertFalse(announced().contains("identity-ref-messages"))
    }

    func test_readMessages_capabilityNotEnabled_neverAnnouncesIt() async throws {
        let sut = makeSUT(cache: makeCache())
        var seen: [String] = []

        _ = try await sut.messages {
            seen = self.announced()
            return MessagesAPIResponse(success: true, data: [try await self.message(self.fullMessage)],
                                       pagination: nil, cursorPagination: nil, hasNewer: nil, meta: nil)
        }

        XCTAssertFalse(seen.contains("identity-ref-messages"))
    }

    func test_readMessages_identityUnresolved_refetchesThePageWithoutTheCapability() async throws {
        ClientCapabilities.setEnabled(.identityRefMessages, true)
        let api = MockAPIClient()
        api.errorToThrow = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: PersonIdentitiesService.budgetRefusalCode, message: "budget"
        ))
        let sut = makeSUT(cache: makeCache(), api: api)
        var announcedPerFetch: [[String]] = []

        let page = try await sut.messages {
            announcedPerFetch.append(self.announced())
            let json = announcedPerFetch.count == 1 ? self.reducedMessage : self.fullMessage
            return MessagesAPIResponse(success: true, data: [try await self.message(json)],
                                       pagination: nil, cursorPagination: nil, hasNewer: nil, meta: nil)
        }

        XCTAssertEqual(announcedPerFetch.count, 2)
        XCTAssertTrue(announcedPerFetch[0].contains("identity-ref-messages"))
        XCTAssertFalse(announcedPerFetch[1].contains("identity-ref-messages"))
        XCTAssertEqual(page.data.first?.sender?.name, "Ada Lovelace")
    }

    // MARK: - Chaque lecture des services complète ses personnes

    func test_messageServiceList_reducedPage_servesTheKnownSender() async throws {
        let api = MockAPIClient()
        api.stubWire("/conversations/c1/messages", json: "{\"success\":true,\"data\":[\(reducedMessage)]}")
        let service = MessageService(api: api, identities: makeSUT(cache: makeCache([ada()])))

        let page = try await service.list(conversationId: "c1")

        XCTAssertEqual(page.data.first?.sender?.name, "Ada Lovelace")
    }

    func test_postServiceGetFeed_reducedPage_servesTheKnownAuthor() async throws {
        let api = MockAPIClient()
        api.stubWire("/social/posts", json: "{\"success\":true,\"data\":[\(reducedPost)]}")
        let cache = makeCache([ada(), KnownPerson(id: "bob", name: "Bob", username: "bob", avatarURL: nil, ring: nil,
                                                  identityVersion: "v-bob")])
        let service = PostService(api: api, identities: makeSUT(cache: cache))

        let page = try await service.getFeed()

        XCTAssertEqual(page.data.first?.author.name, "Ada Lovelace")
    }

    /// #26655 — les réponses servies avec leur racine arrivent complétées, elles aussi, et sans requête de plus.
    func test_postServiceGetComments_withReplies_servesThePreviewsAndTheirKnownAuthors() async throws {
        let api = MockAPIClient()
        api.stubWire("/posts/post1/comments", json: #"""
        {"success":true,"data":[
          {"id":"k1","content":"Bravo","replyCount":4,"createdAt":"2026-12-01T10:01:00.000Z","author":{"id":"cy","username":"cy"},
           "repliesPreview":{"items":[{"id":"r1","parentId":"k1","content":"Merci","createdAt":"2026-12-01T10:02:00.000Z",
                                       "author":{"id":"ada","identityVersion":"v-ada"}}],"hasMore":true,"nextCursor":"suite"}},
          {"id":"k2","content":"Oui","createdAt":"2026-12-01T10:00:00.000Z","author":{"id":"cy","username":"cy"}}]}
        """#)
        let service = PostService(api: api, identities: makeSUT(cache: makeCache([ada()])))

        let page = try await service.getComments(postId: "post1", cursor: "c0", limit: 20, replies: 2)

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.queryItems, [URLQueryItem(name: "limit", value: "20"),
                                                     URLQueryItem(name: "replies", value: "2"),
                                                     URLQueryItem(name: "cursor", value: "c0")])
        let preview = try XCTUnwrap(page.data.first?.repliesPreview)
        XCTAssertEqual(preview.items.map(\.author.name), ["Ada Lovelace"])
        XCTAssertTrue(preview.hasMore)
        XCTAssertEqual(preview.nextCursor, "suite")
        XCTAssertNil(page.data.last?.repliesPreview, "une racine sans réponse, ou une passerelle antérieure")
    }

    func test_postServiceGetComments_reducedPage_servesTheKnownAuthor() async throws {
        let api = MockAPIClient()
        api.stubWire("/posts/post1/comments", json: "{\"success\":true,\"data\":[\(reducedComment)]}")
        let service = PostService(api: api, identities: makeSUT(cache: makeCache([ada()])))

        let page = try await service.getComments(postId: "post1")

        XCTAssertEqual(page.data.first?.author.name, "Ada Lovelace")
    }
}
