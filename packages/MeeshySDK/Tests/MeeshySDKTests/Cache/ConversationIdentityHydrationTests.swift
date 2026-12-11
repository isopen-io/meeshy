import XCTest
@testable import MeeshySDK

/// #23276 — `GET /conversations` servi à un client `identity-ref` réduit une personne à `{ id, identityVersion }`.
/// La ligne se complète depuis `KnownPeopleCache` AVANT `toConversation` ; ce qui manque se demande par lot ; et une
/// réponse réduite qu'on ne sait pas compléter ne remplace jamais un nom ou un avatar connu par du vide.
final class ConversationIdentityHydrationTests: XCTestCase {

    private let aurora = ServedProfileDecorItem(pack: "meeshy-rings", item: "aurora", origin: .builtin)

    private func makeCache(_ people: [KnownPerson] = []) -> KnownPeopleCache {
        let cache = KnownPeopleCache(fileURL: nil, capacity: 100)
        cache.waitUntilRestored()
        cache.remember(people)
        return cache
    }

    private func ada(version: String = "v-ada", name: String = "Ada Lovelace") -> KnownPerson {
        KnownPerson(id: "ada", name: name, username: "ada", avatarURL: "ada.jpg", ring: aurora, identityVersion: version)
    }

    private func makeSUT(cache: KnownPeopleCache, api: MockAPIClient = MockAPIClient()) -> ConversationIdentityHydrator {
        ConversationIdentityHydrator(
            cache: cache,
            resolver: IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)
        )
    }

    /// La ligne d'un direct telle que la passerelle la sert à un client `identity-ref` (#23242).
    private let reducedDirect = #"""
    {"id":"c1","type":"direct","createdAt":"2026-12-01T10:00:00.000Z",
     "participants":[
       {"id":"p-me","userId":"me","displayName":"Moi","user":{"id":"me","username":"moi","displayName":"Moi","avatar":null,"identityVersion":"v-me"}},
       {"id":"p-ada","userId":"ada","role":"member","user":{"id":"ada","isOnline":false,"identityVersion":"v-ada"}}
     ],
     "lastMessage":{"id":"m1","content":"Salut","createdAt":"2026-12-01T10:00:00.000Z",
       "sender":{"id":"p-ada","userId":"ada","firstName":null,"lastName":null,"isOnline":false,"identityVersion":"v-ada"}}}
    """#

    private func decode(_ json: String) async throws -> APIConversation {
        try await APIClient.decodeOffMain(APIConversation.self, from: Data(json.utf8))
    }

    private func identities(_ people: [PersonIdentity]) -> APIResponse<PersonIdentitiesPayload> {
        APIResponse(success: true, data: PersonIdentitiesPayload(people: people), error: nil)
    }

    // MARK: - Décodage

    func test_decode_reducedPerson_readsItsIdentityVersion() async throws {
        let conversation = try await decode(reducedDirect)
        XCTAssertEqual(conversation.participants?.last?.user?.identityVersion, "v-ada")
        XCTAssertEqual(conversation.lastMessage?.sender?.identityVersion, "v-ada")
        XCTAssertEqual(conversation.identityRefs, [IdentityRef(id: "ada", identityVersion: "v-ada")])
    }

    // MARK: - Cache d'abord

    func test_hydrate_knownPerson_fillsInterlocutorAndAuthorWithoutNetwork() async throws {
        let api = MockAPIClient()
        let sut = makeSUT(cache: makeCache([ada()]), api: api)

        let hydrated = try await sut.hydrate([decode(reducedDirect)])
        let row = hydrated[0].toConversation(currentUserId: "me")

        XCTAssertEqual(api.requestCount, 0)
        XCTAssertEqual(row.title, "Ada Lovelace")
        XCTAssertEqual(row.participantUsername, "ada")
        XCTAssertEqual(row.participantAvatarURL, "ada.jpg")
        XCTAssertEqual(row.participantRing, aurora)
        XCTAssertEqual(hydrated[0].lastMessage?.sender?.name, "Ada Lovelace")
        XCTAssertEqual(hydrated[0].lastMessage?.sender?.resolvedAvatar, "ada.jpg")
    }

    func test_hydrate_participantLocalName_isKeptOverTheAccountName() async throws {
        let json = reducedDirect.replacingOccurrences(
            of: #""userId":"ada","role":"member""#, with: #""userId":"ada","role":"member","displayName":"Ada (travail)""#
        )
        let sut = makeSUT(cache: makeCache([ada()]))

        let hydrated = try await sut.hydrate([decode(json)])

        XCTAssertEqual(hydrated[0].participants?.last?.displayName, "Ada (travail)")
        XCTAssertEqual(hydrated[0].participants?.last?.user?.displayName, "Ada Lovelace")
    }

    // MARK: - Ce qui manque se demande par lot

    func test_hydrate_unknownPerson_resolvesItByBatchBeforeReturning() async throws {
        let cache = makeCache()
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([
            PersonIdentity(id: "ada", username: "ada", displayName: "Ada Lovelace", avatar: "ada.jpg",
                           profileDecor: PersonIdentityDecor(avatarRing: aurora), identityVersion: "v-ada"),
        ]))
        let sut = makeSUT(cache: cache, api: api)

        let hydrated = try await sut.hydrate([decode(reducedDirect)])

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.queryItems?.first(where: { $0.name == "ids" })?.value, "ada")
        XCTAssertEqual(hydrated[0].toConversation(currentUserId: "me").title, "Ada Lovelace")
        XCTAssertEqual(cache.person(for: "ada")?.identityVersion, "v-ada")
    }

    func test_hydrate_staleVersion_servesTheNewIdentity() async throws {
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([
            PersonIdentity(id: "ada", username: "ada", displayName: "Ada King", avatar: "ada2.jpg",
                           profileDecor: nil, identityVersion: "v-ada"),
        ]))
        let sut = makeSUT(cache: makeCache([ada(version: "v-old")]), api: api)

        let row = try await sut.hydrate([decode(reducedDirect)])[0].toConversation(currentUserId: "me")

        XCTAssertEqual(row.title, "Ada King")
        XCTAssertEqual(row.participantAvatarURL, "ada2.jpg")
        XCTAssertNil(row.participantRing)
    }

    // MARK: - Une réponse réduite n'efface jamais ce qu'on connaît

    func test_hydrate_resolverFailsAndPersonUnknown_throwsInsteadOfServingAnEmptyIdentity() async throws {
        let api = MockAPIClient()
        api.errorToThrow = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: PersonIdentitiesService.budgetRefusalCode, message: "budget"
        ))
        let sut = makeSUT(cache: makeCache(), api: api)
        let served = try await decode(reducedDirect)

        do {
            _ = try await sut.hydrate([served])
            XCTFail("une identité inconnue ne doit pas partir vide vers le cache")
        } catch {
            XCTAssertTrue(error is IdentityResolutionError)
        }
    }

    func test_hydrate_resolverFailsButOlderVersionKnown_servesTheKnownIdentity() async throws {
        let api = MockAPIClient()
        api.errorToThrow = URLError(.timedOut)
        let sut = makeSUT(cache: makeCache([ada(version: "v-old")]), api: api)

        let row = try await sut.hydrate([decode(reducedDirect)])[0].toConversation(currentUserId: "me")

        XCTAssertEqual(row.title, "Ada Lovelace")
        XCTAssertEqual(row.participantAvatarURL, "ada.jpg")
    }

    func test_hydrate_budgetUnavailable503_keepsTheKnownIdentityInTheCache() async throws {
        let api = MockAPIClient()
        api.errorToThrow = APIError.serverError(503, "IDENTITY_LOOKUP_BUDGET_UNAVAILABLE")
        let cache = makeCache([ada(version: "v-old")])
        let sut = makeSUT(cache: cache, api: api)

        _ = try await sut.hydrate([decode(reducedDirect)])

        XCTAssertEqual(cache.person(for: "ada")?.name, "Ada Lovelace")
        XCTAssertEqual(cache.person(for: "ada")?.identityVersion, "v-old")
    }

    func test_hydrate_resolverFailsAndOnlyAPartialObservationKnown_throws() async throws {
        let api = MockAPIClient()
        api.errorToThrow = URLError(.timedOut)
        let partial = KnownPerson(id: "ada", name: nil, username: "ada", avatarURL: "ada.jpg", ring: nil)
        let sut = makeSUT(cache: makeCache([partial]), api: api)
        let served = try await decode(reducedDirect)

        do {
            _ = try await sut.hydrate([served])
            XCTFail("un pseudo seul ne remplace pas un nom affiché")
        } catch {
            XCTAssertTrue(error is IdentityResolutionError)
        }
    }

    func test_hydrate_resolvedButPersonAbsentFromTheAnswer_doesNotThrow() async throws {
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([]))
        let sut = makeSUT(cache: makeCache(), api: api)

        let hydrated = try await sut.hydrate([decode(reducedDirect)])

        XCTAssertEqual(hydrated.count, 1)
    }

    // MARK: - Une identité qui ne se résout pas fait relire la page entière (#23296)

    private let fullDirect = #"""
    {"id":"c1","type":"direct","createdAt":"2026-12-01T10:00:00.000Z",
     "participants":[
       {"id":"p-me","userId":"me","displayName":"Moi","user":{"id":"me","username":"moi","displayName":"Moi","avatar":null,"identityVersion":"v-me"}},
       {"id":"p-ada","userId":"ada","role":"member","user":{"id":"ada","username":"ada","displayName":"Ada Lovelace","avatar":"ada.jpg","identityVersion":"v-ada"}}
     ]}
    """#

    private final class ServedPages: @unchecked Sendable {
        private(set) var announcedPerFetch: [String] = []
        let pages: [String]
        init(_ pages: [String]) { self.pages = pages }
        func next() -> String {
            announcedPerFetch.append(ClientCapabilities.headerValue())
            return pages[min(announcedPerFetch.count - 1, pages.count - 1)]
        }
    }

    func test_hydrate_identityBudgetRefused_refetchesThePageWithoutIdentityRef() async throws {
        ClientCapabilities.setEnabled(.identityRef, true)
        defer { ClientCapabilities.setEnabled(.identityRef, false) }
        let api = MockAPIClient()
        api.errorToThrow = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: PersonIdentitiesService.budgetRefusalCode, message: "budget"
        ))
        let sut = makeSUT(cache: makeCache(), api: api)
        let pages = ServedPages([reducedDirect, fullDirect])

        let (_, conversations) = try await sut.hydrate(fetching: { try await self.decode(pages.next()) },
                                                       conversations: { [$0] })

        XCTAssertEqual(pages.announcedPerFetch.count, 2)
        XCTAssertTrue(pages.announcedPerFetch[0].contains("identity-ref"))
        XCTAssertFalse(pages.announcedPerFetch[1].contains("identity-ref"))
        XCTAssertEqual(conversations.first?.toConversation(currentUserId: "me").title, "Ada Lovelace")
    }

    func test_hydrate_identitiesResolved_readsThePageOnce() async throws {
        let sut = makeSUT(cache: makeCache([ada()]))
        let pages = ServedPages([reducedDirect, fullDirect])

        _ = try await sut.hydrate(fetching: { try await self.decode(pages.next()) }, conversations: { [$0] })

        XCTAssertEqual(pages.announcedPerFetch.count, 1)
    }

    // MARK: - Chaque lecture de la route complète ses personnes

    func test_listPage_reducedPayload_convertsWithTheKnownIdentity() async throws {
        let api = MockAPIClient()
        api.stubWire("/conversations", json: "{\"success\":true,\"data\":[\(reducedDirect)]}")
        let service = ConversationService(api: api, identities: makeSUT(cache: makeCache([ada()])))

        let page = try await service.listPage(currentUserId: "me")

        XCTAssertEqual(page.items.first?.title, "Ada Lovelace")
        XCTAssertEqual(page.items.first?.participantAvatarURL, "ada.jpg")
        XCTAssertEqual(page.rawItems.first?.participants?.last?.user?.displayName, "Ada Lovelace")
    }

    func test_listPage_identitiesUnavailableForAnUnknownPerson_throwsLikeANetworkFailure() async throws {
        let api = MockAPIClient()
        api.stubWire("/conversations", json: "{\"success\":true,\"data\":[\(reducedDirect)]}")
        api.stubError("/users/identities", error: URLError(.notConnectedToInternet))
        let service = ConversationService(api: api, identities: makeSUT(cache: makeCache(), api: api))

        do {
            _ = try await service.listPage(currentUserId: "me")
            XCTFail("la page ne doit pas partir avec une personne vide")
        } catch {
            XCTAssertTrue(error is IdentityResolutionError)
        }
    }

    // MARK: - Une charge entière apprend la version servie

    func test_hydrate_fullPayload_remembersTheServedAccountVersion() async throws {
        let full = #"""
        {"id":"c2","type":"direct","createdAt":"2026-12-01T10:00:00.000Z",
         "participants":[{"id":"p-bob","userId":"bob","displayName":"Bob","profileDecor":{"avatarRing":{"pack":"meeshy-rings","item":"aurora","origin":"builtin"}},
           "user":{"id":"bob","username":"bob","displayName":"Bob","avatar":"bob.jpg","identityVersion":"v-bob"}}]}
        """#
        let cache = makeCache()
        let api = MockAPIClient()
        let sut = makeSUT(cache: cache, api: api)

        _ = try await sut.hydrate([decode(full)])

        XCTAssertEqual(api.requestCount, 0)
        XCTAssertEqual(cache.person(for: "bob")?.identityVersion, "v-bob")
        XCTAssertEqual(cache.person(for: "bob")?.name, "Bob")
        XCTAssertEqual(cache.ring(for: "bob"), aurora)
    }

    func test_hydrate_noReducedPerson_returnsTheConversationsUnchanged() async throws {
        let full = #"{"id":"c3","type":"group","title":"Club","createdAt":"2026-12-01T10:00:00.000Z"}"#
        let sut = makeSUT(cache: makeCache())

        let hydrated = try await sut.hydrate([decode(full)])

        XCTAssertEqual(hydrated.map(\.id), ["c3"])
        XCTAssertEqual(hydrated[0].toConversation(currentUserId: "me").title, "Club")
    }
}
