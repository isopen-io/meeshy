import XCTest
import Combine
@testable import Meeshy
import MeeshySDK

@MainActor
final class StatusViewModelTests: XCTestCase {

    private var sut: StatusViewModel!
    private var mockStatusService: MockStatusService!
    private var mockSocket: MockSocialSocket!
    private var mockAuthManager: MockAuthManager!
    private var mockPostService: MockPostService!
    private var cancellables: Set<AnyCancellable>!

    override func setUp() async throws {
        try await super.setUp()
        // Clear any cached statuses from previous tests to ensure fresh state
        await CacheCoordinator.shared.statuses.invalidate(for: "statuses_friends")
        await CacheCoordinator.shared.statuses.invalidate(for: "statuses_discover")
        mockStatusService = MockStatusService()
        mockSocket = MockSocialSocket()
        mockAuthManager = MockAuthManager()
        mockPostService = MockPostService()
        cancellables = []
        sut = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            postService: mockPostService
        )
    }

    override func tearDown() async throws {
        cancellables = nil
        sut = nil
        mockStatusService = nil
        mockSocket = nil
        mockAuthManager = nil
        mockPostService = nil
        try await super.tearDown()
    }

    // MARK: - Factory Helpers

    private static func makeStatusAPIPost(
        id: String = "status-1",
        content: String? = "Feeling great",
        moodEmoji: String = "\u{1F389}",
        authorId: String = "author-1",
        authorUsername: String = "alice",
        createdAt: String = "2026-01-15T12:00:00.000Z"
    ) -> APIPost {
        let contentJSON = content.map { "\"\($0)\"" } ?? "null"
        return JSONStub.decode("""
        {
            "id": "\(id)",
            "type": "STATUS",
            "content": \(contentJSON),
            "moodEmoji": "\(moodEmoji)",
            "createdAt": "\(createdAt)",
            "author": {"id": "\(authorId)", "username": "\(authorUsername)"}
        }
        """)
    }

    private static func makeStatusesResponse(
        posts: [APIPost],
        hasMore: Bool = false,
        nextCursor: String? = nil
    ) -> PaginatedAPIResponse<[APIPost]> {
        let cursorJSON: String
        if let cursor = nextCursor {
            cursorJSON = """
            {"nextCursor":"\(cursor)","hasMore":\(hasMore),"limit":20}
            """
        } else {
            cursorJSON = "null"
        }
        let items = posts.map { p in
            let contentJSON = p.content.map { "\"\($0)\"" } ?? "null"
            let moodJSON = p.moodEmoji.map { "\"\($0)\"" } ?? "null"
            let createdAtFormatter = ISO8601DateFormatter()
            createdAtFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let createdAtStr = createdAtFormatter.string(from: p.createdAt)
            return """
            {"id":"\(p.id)","type":"STATUS","content":\(contentJSON),"moodEmoji":\(moodJSON),"createdAt":"\(createdAtStr)","author":{"id":"\(p.author.id)","username":"\(p.author.username ?? "user")"}}
            """
        }
        let postsJSON = "[\(items.joined(separator: ","))]"
        return JSONStub.decode("""
        {"success":true,"data":\(postsJSON),"pagination":\(cursorJSON),"error":null}
        """)
    }

    private func makeStatusEntry(
        id: String = "entry-1",
        userId: String = "user-1",
        username: String = "alice",
        moodEmoji: String = "\u{1F389}",
        content: String? = "Test status"
    ) -> StatusEntry {
        StatusEntry(
            id: id,
            userId: userId,
            username: username,
            avatarColor: "FF2E63",
            moodEmoji: moodEmoji,
            content: content,
            audioUrl: nil,
            createdAt: Date(),
            expiresAt: Date().addingTimeInterval(3600)
        )
    }

    // MARK: - loadStatuses() Tests

    func test_loadStatuses_success_populatesStatuses() async {
        let status1 = Self.makeStatusAPIPost(id: "s1", content: "Happy", moodEmoji: "\u{1F389}", authorId: "u1", authorUsername: "alice")
        let status2 = Self.makeStatusAPIPost(id: "s2", content: "Working", moodEmoji: "\u{1F4AA}", authorId: "u2", authorUsername: "bob")
        let response = Self.makeStatusesResponse(posts: [status1, status2])
        mockStatusService.listResult = .success(response)

        await sut.loadStatuses()

        XCTAssertEqual(sut.statuses.count, 2)
        XCTAssertFalse(sut.isLoading)
    }

    func test_loadStatuses_friendsMode_setsMyStatusToFirst() async {
        let status1 = Self.makeStatusAPIPost(id: "my-status", content: "My mood", moodEmoji: "\u{1F525}", authorId: "me", authorUsername: "me")
        let response = Self.makeStatusesResponse(posts: [status1])
        mockStatusService.listResult = .success(response)

        await sut.loadStatuses()

        XCTAssertNotNil(sut.myStatus)
        XCTAssertEqual(sut.myStatus?.id, "my-status")
    }

    func test_loadStatuses_discoverMode_doesNotSetMyStatus() async {
        let discoverVM = StatusViewModel(
            mode: .discover,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager
        )
        let status1 = Self.makeStatusAPIPost(id: "discover-status", moodEmoji: "\u{1F389}", authorId: "other")
        let response = Self.makeStatusesResponse(posts: [status1])
        mockStatusService.listResult = .success(response)

        await discoverVM.loadStatuses()

        XCTAssertNil(discoverVM.myStatus, "Discover mode should not set myStatus")
    }

    func test_loadStatuses_failure_friendsMode_setsError() async {
        mockStatusService.listResult = .failure(APIError.networkError(URLError(.notConnectedToInternet)))

        await sut.loadStatuses()

        XCTAssertTrue(sut.statuses.isEmpty, "Should not populate statuses on failure")
        XCTAssertNotNil(sut.error, "Should set error on failure")
        XCTAssertFalse(sut.isLoading)
    }

    func test_loadStatuses_failure_discoverMode_setsError() async {
        let discoverVM = StatusViewModel(
            mode: .discover,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager
        )
        mockStatusService.listResult = .failure(APIError.networkError(URLError(.notConnectedToInternet)))

        await discoverVM.loadStatuses()

        XCTAssertTrue(discoverVM.statuses.isEmpty, "Discover mode should not populate statuses on failure")
        XCTAssertNotNil(discoverVM.error, "Should set error on failure")
    }

    func test_loadStatuses_responseNotSuccess_setsError() async {
        let failResponse: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
        {"success":false,"data":[],"pagination":null,"error":"Unavailable"}
        """)
        mockStatusService.listResult = .success(failResponse)

        await sut.loadStatuses()

        XCTAssertTrue(sut.statuses.isEmpty, "Should not populate statuses on non-success response")
        XCTAssertNotNil(sut.error, "Should set error on non-success response")
    }

    func test_loadStatuses_guardsAgainstDoubleLoad() async {
        let response: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"error":null}
        """)
        mockStatusService.listResult = .success(response)

        await sut.loadStatuses()
        await sut.loadStatuses()

        XCTAssertLessThanOrEqual(mockStatusService.listCallCount, 2)
    }

    /// #26655 — deux écrans qui se montent ensemble partagent la même lecture.
    func test_loadStatuses_twoScreensAtOnce_shareOneRead() async {
        mockStatusService.listResult = .success(Self.makeStatusesResponse(posts: [Self.makeStatusAPIPost(id: "s1")]))
        mockStatusService.whileListInFlight = { try? await Task.sleep(nanoseconds: 100_000_000) }

        let moods: StatusViewModel = sut
        async let one: Void = moods.loadStatuses()
        async let two: Void = moods.loadStatuses()
        _ = await (one, two)

        XCTAssertEqual(mockStatusService.listCallCount, 1)
        XCTAssertEqual(sut.statuses.map(\.id), ["s1"])
        XCTAssertFalse(sut.isLoading)
    }

    func test_loadStatuses_passesCorrectMode() async {
        let response: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"error":null}
        """)
        mockStatusService.listResult = .success(response)

        await sut.loadStatuses()

        XCTAssertEqual(mockStatusService.lastListMode, .friends)
    }

    // MARK: - setStatus() Tests

    func test_setStatus_success_setsMyStatusAndInsertsAtIndexZero() async {
        let createdPost = Self.makeStatusAPIPost(id: "new-status", content: "New mood", moodEmoji: "\u{1F525}", authorId: "me")
        mockStatusService.createResult = .success(createdPost)

        await sut.setStatus(emoji: "\u{1F525}", content: "New mood")

        XCTAssertNotNil(sut.myStatus)
        XCTAssertEqual(sut.myStatus?.moodEmoji, "\u{1F525}")
        XCTAssertEqual(sut.statuses.count, 1)
        XCTAssertEqual(sut.statuses[0].id, "new-status")
        XCTAssertEqual(mockStatusService.createCallCount, 1)
    }

    /// L'écho socket de SA propre humeur arrive avant la réponse REST : elle
    /// était insérée deux fois, deux lignes au même id.
    func test_setStatus_ownEchoArrivingFirst_keepsASingleRow() async {
        let createdPost = Self.makeStatusAPIPost(id: "new-status", content: "New mood", moodEmoji: "\u{1F525}", authorId: "me")
        mockStatusService.createResult = .success(createdPost)
        sut.subscribeToSocketEvents()
        mockStatusService.onCreate = { [mockSocket] in
            mockSocket?.statusCreated.send(createdPost)
            await withCheckedContinuation { continuation in DispatchQueue.main.async { continuation.resume() } }
        }

        await sut.setStatus(emoji: "\u{1F525}", content: "New mood")

        XCTAssertEqual(sut.statuses.filter { $0.id == "new-status" }.count, 1)
    }

    func test_setStatus_failure_doesNotCreateLocalEntry() async {
        mockStatusService.createResult = .failure(APIError.networkError(URLError(.timedOut)))

        await sut.setStatus(emoji: "\u{2615}", content: "Coffee time")

        XCTAssertNil(sut.myStatus, "Should not create local entry on failure")
        XCTAssertTrue(sut.statuses.isEmpty, "No entry should be inserted on failure")
    }

    func test_setStatus_passesCorrectParameters() async {
        let createdPost = Self.makeStatusAPIPost(id: "param-test", moodEmoji: "\u{1F389}", authorId: "me")
        mockStatusService.createResult = .success(createdPost)
        let sut = StatusViewModel(
            mode: .friends, statusService: mockStatusService, socialSocket: mockSocket, authManager: mockAuthManager,
            postService: mockPostService, composingLanguage: { "es" }
        )

        await sut.setStatus(emoji: "\u{1F389}", content: "Party", visibility: "FRIENDS", visibilityUserIds: ["u1", "u2"])

        XCTAssertEqual(mockStatusService.lastCreateMoodEmoji, "\u{1F389}")
        XCTAssertEqual(mockStatusService.lastCreateContent, "Party")
        XCTAssertEqual(mockStatusService.lastCreateVisibility, "FRIENDS")
        XCTAssertEqual(mockStatusService.lastCreateVisibilityUserIds, ["u1", "u2"])
        XCTAssertEqual(
            mockStatusService.lastCreateOriginalLanguage, "es",
            "Sans langue déclarée, le mood part dans la langue de l'interface (#26317), jamais « fr » en dur"
        )
    }

    // MARK: - L'ANCRAGE (loi 5) — republier un mood en POST permanent

    /// **Un ancrage est un POST, jamais un mood.**
    ///
    /// Le MIROIR (`setStatus`) republie en `STATUS` — éphémère, détruit une
    /// heure plus tard par le balayage d'expiration. L'ANCRAGE part par
    /// `POST /posts/:id/repost` avec `targetType: .post`, le seul chemin qui
    /// instantanie les octets d'une source éphémère.
    ///
    /// `targetType` est mesuré ICI plutôt que laissé au serveur : le gateway a
    /// un filet (`?? POST`) qui rendrait un `nil` client invisible en
    /// production. Ce test nomme l'INTENTION, pas le résultat.
    func test_lAncrage_republieLaSourceEnPOST_etNonEnStatus() async {
        let accepte = await sut.anchorStatusAsPost(
            sourceStatusId: "mood-7", content: nil, visibility: "FRIENDS"
        )

        XCTAssertTrue(accepte, "Un serveur qui accepte doit rendre une acceptation — le meuble n'en referme pas d'autre.")
        XCTAssertEqual(mockPostService.repostCallCount, 1)
        XCTAssertEqual(mockPostService.lastRepostPostId, "mood-7")
        XCTAssertEqual(
            mockPostService.lastRepostTargetType, .post,
            "Sans `targetType: .post`, seule la valeur par défaut du gateway sauverait l'ancrage — un défaut "
                + "client invisible depuis l'app."
        )
        XCTAssertEqual(mockPostService.lastRepostVisibility, "FRIENDS")
        XCTAssertEqual(
            mockStatusService.createCallCount, 0,
            "L'ancrage n'emprunte JAMAIS le chemin du mood : `POST /statuses` produirait un contenu qui expire."
        )
    }

    /// **Republier sans un mot est un repost SIMPLE, jamais une citation.**
    ///
    /// **Ce que `isQuote` coûte ICI n'est PAS l'enracinement des réactions**, et
    /// la rédaction précédente l'invoquait à tort. C'est l'argument des deux
    /// publieurs jumeaux (`FeedViewModel.repostPost`, `StoryViewerView`), dont
    /// les sources sont des POSTS. Le gateway ajoute un troisième terme —
    /// `!post.isQuote && post.repostOfId && !repostRootIsEphemeral` — et une
    /// source `STATUS` EST éphémère : `reactionRootId` est le repost lui-même,
    /// quel que soit `isQuote`. Vérifier au bon étage compte : croire l'argument
    /// sans le descendre ferait « corriger » cette garde dans le mauvais sens.
    ///
    /// Ce qu'une fausse citation coûte réellement sur cette porte est double, et
    /// se lit dans `PostService.repostPost` : sans `content`, un reshare de
    /// `STATUS` hérite du corps de sa source ET de son `originalLanguage`
    /// DÉCLARÉ (`inheritStatusBody`) ; avec un `content`, le post affiche deux
    /// fois la même phrase — une en commentaire, une dans la carte citée — et sa
    /// langue est re-DÉTECTÉE sur ces trois mots, ce qui mal-étiquette le Prisme
    /// au rang 0.
    ///
    /// **Ce que ce test NE couvre pas, et qui vit ailleurs** : le composer
    /// PRÉREMPLIT sa saisie avec la phrase de la source, si bien que le cas
    /// nominal n'arrive jamais ici avec `content: nil`. C'est
    /// `ComposerAnchorComment.authored` qui le ramène à `nil`, et
    /// `ComposerMoodSurfaceTests` l'éprouve. Le modèle, lui, garde la règle du
    /// BLANC — deux questions distinctes, deux étages.
    func test_lAncrage_sansUnMot_estUnRepostSIMPLE_jamaisUneCitation() async {
        _ = await sut.anchorStatusAsPost(sourceStatusId: "mood-7", content: nil, visibility: "PUBLIC")

        XCTAssertNil(mockPostService.lastRepostContent)
        XCTAssertEqual(mockPostService.lastRepostIsQuote, false)

        _ = await sut.anchorStatusAsPost(sourceStatusId: "mood-7", content: "   \n ", visibility: "PUBLIC")

        XCTAssertNil(
            mockPostService.lastRepostContent,
            "Trois espaces et un retour à la ligne ne sont pas un commentaire."
        )
        XCTAssertEqual(
            mockPostService.lastRepostIsQuote, false,
            "Un blanc déclaré « citation » ferait enraciner les réactions sur le repost au lieu de l'original."
        )
    }

    /// … et republier AVEC un mot est une citation, sans quoi la garde
    /// ci-dessus serait verte sur un publieur qui ne cite jamais.
    func test_lAncrage_avecUnMot_estUneCITATION() async {
        _ = await sut.anchorStatusAsPost(sourceStatusId: "mood-7", content: "je garde", visibility: "PUBLIC")

        XCTAssertEqual(mockPostService.lastRepostContent, "je garde")
        XCTAssertEqual(mockPostService.lastRepostIsQuote, true)
    }

    /// **Un refus se DIT, et il se REMONTE.**
    ///
    /// C'est ce que la branche MIROIR ne sait pas faire : `setStatus` avale son
    /// erreur réseau dans un `catch` qui se contente d'un toast, et le meuble
    /// referme donc sur une perte. L'ancrage rend `false`, le meuble reste
    /// ouvert, et l'auteur garde sa saisie.
    func test_lAncrage_renduFalse_quandLeServeurRefuse() async {
        mockPostService.repostResult = .failure(APIError.networkError(URLError(.timedOut)))

        let accepte = await sut.anchorStatusAsPost(
            sourceStatusId: "mood-7", content: "je garde", visibility: "PUBLIC"
        )

        XCTAssertFalse(
            accepte,
            "Un `true` inconditionnel referait le défaut du miroir : le composer se referme sur un envoi perdu, "
                + "et cette fermeture-là reste PLAUSIBLE — elle ressemble à un succès."
        )
    }

    /// **L'ancrage n'écrit RIEN dans la barre de moods** — et c'est la mutation
    /// la plus tentante du lot.
    ///
    /// `setStatus` insère son entrée (`myStatus = entry ; statuses.insert(entry,
    /// at: 0)`) parce qu'un mood publié EST une humeur. Un ancrage produit un
    /// POST : recopier ces deux lignes ferait apparaître dans la barre une
    /// entrée que le prochain `loadStatuses` effacerait sans un mot.
    func test_lAncrage_nInsereRienDansLesMoods_carUnAncrageEstUnPOST() async {
        let entry = makeStatusEntry(id: "deja-la", userId: "me")
        sut.statuses = [entry]

        let accepte = await sut.anchorStatusAsPost(
            sourceStatusId: "deja-la", content: "je garde", visibility: "PUBLIC"
        )

        XCTAssertTrue(accepte)
        XCTAssertEqual(sut.statuses.map(\.id), ["deja-la"], "La barre de moods ne gagne pas une entrée pour un POST.")
        XCTAssertNil(sut.myStatus, "Un ancrage n'est pas l'humeur courante de son auteur.")
    }

    /// **Hors ligne, le refus se dit TOUT DE SUITE.**
    ///
    /// L'ancrage n'a pas de file durable — il n'enfile rien, il appelle le
    /// réseau. Le doc-comment promettait déjà « hors ligne, le refus est DIT et
    /// la saisie gardée » ; sans ce garde, il ne l'était qu'après le délai
    /// d'expiration d'`URLSession`, la flèche restant grise
    /// (`isPublishingDocument`) tout ce temps pour finir sur le même toast.
    ///
    /// Le prédicat est celui que le modèle possède DÉJÀ, injecté et doublé —
    /// celui sur lequel `setStatus` bascule vers sa file. La différence entre
    /// les deux branches n'est pas la lecture du réseau : c'est que le MIROIR a
    /// un endroit où retomber.
    func test_lAncrage_horsLigne_refuseSansToucherLeReseau() async {
        let horsLigne = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            postService: mockPostService,
            isOffline: { true }
        )

        let accepte = await horsLigne.anchorStatusAsPost(
            sourceStatusId: "mood-7", content: "je garde", visibility: "PUBLIC"
        )

        XCTAssertFalse(accepte, "Le meuble doit garder la saisie : un ancrage perdu hors ligne ne se rejoue pas.")
        XCTAssertEqual(
            mockPostService.repostCallCount, 0,
            "Hors ligne, l'ancrage ne doit pas partir sur le réseau pour y attendre son délai d'expiration."
        )
    }

    /// … et EN LIGNE il part, sans quoi la garde ci-dessus resterait verte sur
    /// un publieur qui aurait cessé de publier.
    func test_lAncrage_enLigne_partBienSurLeReseau() async {
        let enLigne = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            postService: mockPostService,
            isOffline: { false }
        )

        let accepte = await enLigne.anchorStatusAsPost(
            sourceStatusId: "mood-7", content: "je garde", visibility: "PUBLIC"
        )

        XCTAssertTrue(accepte)
        XCTAssertEqual(mockPostService.repostCallCount, 1)
    }

    // MARK: - clearStatus() Tests

    func test_clearStatus_clearsMyStatusAndRemovesFromList() async {
        let entry = makeStatusEntry(id: "to-clear", userId: "me")
        sut.myStatus = entry
        sut.statuses = [entry]

        await sut.clearStatus()

        XCTAssertNil(sut.myStatus)
        XCTAssertTrue(sut.statuses.isEmpty)
        XCTAssertEqual(mockStatusService.deleteCallCount, 1)
        XCTAssertEqual(mockStatusService.lastDeleteStatusId, "to-clear")
    }

    func test_clearStatus_noMyStatus_doesNothing() async {
        sut.myStatus = nil

        await sut.clearStatus()

        XCTAssertEqual(mockStatusService.deleteCallCount, 0, "Should not call delete when no myStatus exists")
    }

    func test_clearStatus_serviceFailure_rollsBack() async {
        let entry = makeStatusEntry(id: "fail-clear", userId: "me")
        sut.myStatus = entry
        sut.statuses = [entry]
        mockStatusService.deleteResult = .failure(APIError.networkError(URLError(.timedOut)))

        await sut.clearStatus()

        XCTAssertNotNil(sut.myStatus, "Should rollback on service failure")
        XCTAssertEqual(sut.statuses.count, 1, "Should restore status in list on service failure")
        XCTAssertEqual(sut.statuses[0].id, "fail-clear")
    }

    // MARK: - Socket.IO Tests

    func test_socketStatusCreated_insertsAtIndexZero() async {
        sut.subscribeToSocketEvents()

        let statusPost = Self.makeStatusAPIPost(
            id: "socket-status",
            content: "From socket",
            moodEmoji: "\u{1F389}",
            authorId: "someone"
        )
        mockSocket.statusCreated.send(statusPost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.statuses.count, 1)
        XCTAssertEqual(sut.statuses[0].id, "socket-status")
    }

    func test_socketStatusCreated_deduplicatesExistingStatus() async {
        let existing = makeStatusEntry(id: "dup-status")
        sut.statuses = [existing]

        sut.subscribeToSocketEvents()

        let duplicatePost = Self.makeStatusAPIPost(
            id: "dup-status",
            moodEmoji: "\u{1F389}",
            authorId: "author-1"
        )
        mockSocket.statusCreated.send(duplicatePost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.statuses.count, 1, "Duplicate status should not be added")
    }

    func test_socketStatusDeleted_removesById() async {
        let entry = makeStatusEntry(id: "delete-me-status")
        sut.statuses = [entry]

        sut.subscribeToSocketEvents()

        mockSocket.statusDeleted.send("delete-me-status")

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertTrue(sut.statuses.isEmpty, "Status should be removed after socket delete event")
    }

    func test_socketStatusUpdated_updatesExistingEntry() async {
        let existing = makeStatusEntry(id: "update-me", content: "Old content")
        sut.statuses = [existing]

        sut.subscribeToSocketEvents()

        let updatedPost = Self.makeStatusAPIPost(
            id: "update-me",
            content: "Updated content",
            moodEmoji: "\u{1F525}",
            authorId: "author-1"
        )
        mockSocket.statusUpdated.send(updatedPost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.statuses.count, 1)
        XCTAssertEqual(sut.statuses[0].content, "Updated content")
    }

    // MARK: - reactToStatus() optimistic + statusReacted reception

    func test_reactToStatus_optimisticallyIncrementsReactionSummary() async {
        let entry = StatusEntry(id: "s1", userId: "u", username: "a", avatarColor: "FFFFFF", moodEmoji: "\u{1F389}")
        sut.statuses = [entry]
        mockStatusService.reactResult = .success(())

        await sut.reactToStatus("s1", emoji: "\u{2764}")

        XCTAssertEqual(sut.statuses[0].reactionSummary?["\u{2764}"], 1)
    }

    func test_reactToStatus_failure_rollsBackReactionSummary() async {
        let entry = StatusEntry(id: "s1", userId: "u", username: "a", avatarColor: "FFFFFF",
                                moodEmoji: "\u{1F389}", reactionSummary: ["\u{2764}": 2])
        sut.statuses = [entry]
        mockStatusService.reactResult = .failure(NSError(domain: "test", code: 1))

        await sut.reactToStatus("s1", emoji: "\u{2764}")

        // L'optimisme (3) est annule : on revient a l'etat anterieur (2).
        XCTAssertEqual(sut.statuses[0].reactionSummary?["\u{2764}"], 2)
    }

    func test_socketStatusReacted_fromOtherUser_incrementsReactionSummary() async {
        let entry = StatusEntry(id: "s1", userId: "u", username: "a", avatarColor: "FFFFFF", moodEmoji: "\u{1F389}")
        sut.statuses = [entry]
        sut.subscribeToSocketEvents()

        let json = "{\"statusId\":\"s1\",\"userId\":\"other\",\"emoji\":\"\u{1F44D}\"}".data(using: .utf8)!
        let payload = try! JSONDecoder().decode(SocketStatusReactedData.self, from: json)
        mockSocket.statusReacted.send(payload)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.statuses[0].reactionSummary?["\u{1F44D}"], 1)
    }

    // MARK: - loadMoreIfNeeded() Tests

    func test_loadMoreIfNeeded_triggersWhenNearEnd() async {
        // First load with hasMore and a cursor
        let initialStatuses = (0..<5).map { i in
            Self.makeStatusAPIPost(
                id: "status-\(i)",
                content: "Status \(i)",
                moodEmoji: "\u{1F389}",
                authorId: "u\(i)",
                authorUsername: "user\(i)"
            )
        }
        let initialResponse = Self.makeStatusesResponse(
            posts: initialStatuses,
            hasMore: true,
            nextCursor: "cursor-1"
        )
        mockStatusService.listResult = .success(initialResponse)
        await sut.loadStatuses()

        XCTAssertEqual(sut.statuses.count, 5)

        // Set up the next page response
        let moreStatuses = [
            Self.makeStatusAPIPost(id: "status-5", moodEmoji: "\u{1F389}", authorId: "u5", authorUsername: "user5")
        ]
        let moreResponse = Self.makeStatusesResponse(posts: moreStatuses)
        mockStatusService.listResult = .success(moreResponse)

        // Trigger loadMore with the last item (within threshold of 3)
        let lastStatus = sut.statuses.last!
        await sut.loadMoreIfNeeded(currentStatus: lastStatus)

        XCTAssertEqual(sut.statuses.count, 6, "More statuses should be appended")
        XCTAssertFalse(sut.isLoadingMore)
    }

    func test_loadMoreIfNeeded_doesNotTriggerWhenNotNearEnd() async {
        let initialStatuses = (0..<10).map { i in
            Self.makeStatusAPIPost(
                id: "status-\(i)",
                content: "Status \(i)",
                moodEmoji: "\u{1F389}",
                authorId: "u\(i)",
                authorUsername: "user\(i)"
            )
        }
        let initialResponse = Self.makeStatusesResponse(
            posts: initialStatuses,
            hasMore: true,
            nextCursor: "cursor-1"
        )
        mockStatusService.listResult = .success(initialResponse)
        await sut.loadStatuses()

        // Reset count after initial load
        let loadCountAfterInit = mockStatusService.listCallCount

        // Trigger with the first item (not near end)
        let firstStatus = sut.statuses.first!
        await sut.loadMoreIfNeeded(currentStatus: firstStatus)

        XCTAssertEqual(mockStatusService.listCallCount, loadCountAfterInit, "Should not load more when not near end")
    }

    // MARK: - refresh() Tests

    func test_refresh_resetsStateAndReloads() async {
        let response: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"error":null}
        """)
        mockStatusService.listResult = .success(response)

        await sut.refresh()

        XCTAssertEqual(mockStatusService.listCallCount, 1)
    }

    // MARK: - Lookup Tests

    func test_statusForUser_returnsMatchingEntry() {
        let entry = makeStatusEntry(id: "lookup-entry", userId: "target-user")
        sut.statuses = [entry]

        let result = sut.statusForUser(userId: "target-user")

        XCTAssertNotNil(result)
        XCTAssertEqual(result?.id, "lookup-entry")
    }

    /// Une humeur éteinte ne se lit plus, même si la liste (servie par le cache) la porte encore.
    func test_statusForUser_ignoresAnExpiredMood() {
        let entry = makeStatusEntry(id: "mood", userId: "friend")
        sut.statuses = [entry]

        XCTAssertNotNil(sut.statusForUser(userId: "friend"), "Vivante, l'humeur se lit.")
        XCTAssertNil(sut.statusForUser(userId: "friend", now: Date().addingTimeInterval(7200)),
                     "Expirée (une heure de vie, lue deux heures plus tard), elle ne se lit plus.")
    }

    func test_statusForUser_returnsNilForUnknownUser() {
        let entry = makeStatusEntry(userId: "known-user")
        sut.statuses = [entry]

        let result = sut.statusForUser(userId: "unknown-user")

        XCTAssertNil(result)
    }

    // MARK: - Current User Info Tests

    func test_currentUserDisplayName_usesDisplayName() {
        let user = MeeshyUser(id: "me", username: "testuser", displayName: "Test Display")
        mockAuthManager.simulateLoggedIn(user: user)

        XCTAssertEqual(sut.currentUserDisplayName, "Test Display")
    }

    func test_currentUserDisplayName_fallsBackToUsername() {
        let user = MeeshyUser(id: "me", username: "testuser")
        mockAuthManager.simulateLoggedIn(user: user)

        XCTAssertEqual(sut.currentUserDisplayName, "testuser")
    }

    func test_currentUserDisplayName_fallsBackToMoi() {
        mockAuthManager.currentUser = nil

        XCTAssertEqual(sut.currentUserDisplayName, String(localized: "common.me", defaultValue: "Moi", bundle: .main))
    }

    func test_currentUserInitial_usesFirstName() {
        let user = MeeshyUser(id: "me", username: "testuser", firstName: "Alice")
        mockAuthManager.simulateLoggedIn(user: user)

        XCTAssertEqual(sut.currentUserInitial, "A")
    }

    func test_currentUserInitial_fallsBackToUsername() {
        let user = MeeshyUser(id: "me", username: "testuser")
        mockAuthManager.simulateLoggedIn(user: user)

        XCTAssertEqual(sut.currentUserInitial, "T")
    }

    func test_currentUserInitial_fallsBackToM() {
        mockAuthManager.currentUser = nil

        XCTAssertEqual(sut.currentUserInitial, "M")
    }

    // MARK: - reactToStatus() Tests

    func test_reactToStatus_callsService() async {
        await sut.reactToStatus("status-react", emoji: "\u{2764}")

        XCTAssertEqual(mockStatusService.reactCallCount, 1)
        XCTAssertEqual(mockStatusService.lastReactStatusId, "status-react")
        XCTAssertEqual(mockStatusService.lastReactEmoji, "\u{2764}")
    }

    // MARK: - Mode Tests

    func test_modeIsStoredCorrectly() {
        XCTAssertEqual(sut.mode, .friends)

        let discoverVM = StatusViewModel(
            mode: .discover,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager
        )
        XCTAssertEqual(discoverVM.mode, .discover)
    }

    // MARK: - moodTapHandler Tests

    func test_moodTapHandler_returnsHandlerWhenStatusExists() {
        let entry = makeStatusEntry(userId: "tap-user")
        sut.statuses = [entry]

        let handler = sut.moodTapHandler(for: "tap-user")

        XCTAssertNotNil(handler, "Should return a handler when a status exists for the user")
    }

    func test_moodTapHandler_returnsNilWhenNoStatus() {
        let handler = sut.moodTapHandler(for: "no-status-user")

        XCTAssertNil(handler, "Should return nil when no status exists for the user")
    }

    func test_moodSpotlightHandler_returnsNilWhenNoStatus() {
        XCTAssertNil(sut.moodSpotlightHandler(for: "no-status-user"))
    }

    func test_moodSpotlightHandler_opensTheMoodPageOfTheLiveStatus() {
        let entry = makeStatusEntry(userId: "tap-user")
        sut.statuses = [entry]
        let controller = StatusBubbleController()
        var opened: StatusEntry?
        controller.onOpenSpotlight = { opened = $0 }

        sut.moodSpotlightHandler(for: "tap-user", controller: controller)?(.zero)

        XCTAssertEqual(opened?.id, entry.id)
        XCTAssertNil(controller.currentEntry, "en conversation, aucune bulle ne s'ouvre")
    }

    // MARK: - Status Lifecycle Tests (Point 85)

    func test_publishStatus_success_addsToList() async {
        let createdPost = Self.makeStatusAPIPost(id: "new-pub", content: "Published", moodEmoji: "\u{1F60A}", authorId: "me")
        mockStatusService.createResult = .success(createdPost)

        await sut.setStatus(emoji: "\u{1F60A}", content: "Published")

        XCTAssertNotNil(sut.myStatus)
        XCTAssertEqual(sut.myStatus?.moodEmoji, "\u{1F60A}")
        XCTAssertFalse(sut.statuses.isEmpty, "Status should be added to the list")
        XCTAssertEqual(sut.statuses.first?.content, "Published")
    }

    func test_updateStatus_success_modifiesInList() async {
        // First create a status
        let initialPost = Self.makeStatusAPIPost(id: "update-target", content: "Initial", moodEmoji: "\u{1F60A}", authorId: "me")
        mockStatusService.createResult = .success(initialPost)
        await sut.setStatus(emoji: "\u{1F60A}", content: "Initial")
        XCTAssertEqual(sut.myStatus?.content, "Initial")

        // Simulate socket update modifying the status
        sut.subscribeToSocketEvents()

        let updatedPost = Self.makeStatusAPIPost(
            id: "update-target",
            content: "Modified content",
            moodEmoji: "\u{1F525}",
            authorId: "me"
        )
        mockSocket.statusUpdated.send(updatedPost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.statuses.count, 1)
        XCTAssertEqual(sut.statuses[0].content, "Modified content")
    }

    func test_deleteStatus_success_removesFromList() async {
        // First set a status
        let createdPost = Self.makeStatusAPIPost(id: "delete-target", content: "To delete", moodEmoji: "\u{1F389}", authorId: "me")
        mockStatusService.createResult = .success(createdPost)
        await sut.setStatus(emoji: "\u{1F389}", content: "To delete")
        XCTAssertEqual(sut.statuses.count, 1)

        // Set the myStatus so clearStatus works
        let entry = makeStatusEntry(id: "delete-target", userId: "me")
        sut.myStatus = entry
        sut.statuses = [entry]

        await sut.clearStatus()

        XCTAssertNil(sut.myStatus)
        XCTAssertTrue(sut.statuses.isEmpty, "Status should be removed from the list")
        XCTAssertEqual(mockStatusService.deleteCallCount, 1)
    }

    // MARK: - Offline durability + draft recovery

    func test_setStatus_whenOffline_enqueuesDurableStatusRow_notDirectCreate() async {
        let queue = MockOfflineQueue()
        let offlineSUT = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue,
            isOffline: { true },
            composingLanguage: { "es" }
        )

        await offlineSUT.setStatus(emoji: "🎉", content: "Offline mood", visibility: "PUBLIC")

        // Durable outbox path — NOT a direct statusService.create (lost offline).
        XCTAssertEqual(mockStatusService.createCallCount, 0)
        XCTAssertEqual(queue.enqueueCalls.count, 1)
        XCTAssertEqual(queue.enqueueCalls.first?.kind, .createPost)
        let payload = queue.enqueueCalls.first?.payload as? CreatePostPayload
        XCTAssertEqual(payload?.type, "STATUS")
        XCTAssertEqual(payload?.moodEmoji, "🎉")
        XCTAssertEqual(payload?.content, "Offline mood")
        XCTAssertEqual(
            payload?.originalLanguage, "es",
            "La ligne outbox porte la langue de l'interface (#26317) pour que le rejeu la transmette au gateway"
        )
    }

    /// **Republier un mood sans réseau cesse d'en couper la source — et un mood
    /// vocal cesse de partir muet.**
    ///
    /// La branche EN LIGNE passait `audioUrl` et `repostOfId` à
    /// `StatusService.create` ; la branche HORS LIGNE composait sa charge sans
    /// ni l'un ni l'autre. Un même geste produisait donc deux publications
    /// différentes selon l'état du réseau : avec réseau une republication
    /// vocale attribuée, sans réseau un mood ORIGINAL et MUET — un contenu
    /// attribué à quelqu'un d'autre par omission.
    ///
    /// **Ce que ce témoin n'assère PAS, et pourquoi.** Pas `audioDuration` :
    /// il n'existe nulle part sur ce chemin — ni sur `setStatus`, ni sur
    /// `StatusServiceProviding.create`, ni chez ses deux appelants
    /// (`ComposerMoodSurface.publishMood`, `StatusComposerView`). La branche en
    /// ligne ne le passe pas davantage. L'exiger ici obligerait à inventer un
    /// paramètre sans aucun producteur — un champ sans écrivain, testé vert.
    /// La durée d'un mood vocal REPARTAGÉ vit sur sa source, que le serveur
    /// relit par `repostOfId`.
    func test_setStatus_horsLigne_porteLaSourceDuRepost_etSaVoix() async {
        let queue = MockOfflineQueue()
        let offlineSUT = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue,
            isOffline: { true }
        )

        await offlineSUT.setStatus(
            emoji: "🎤",
            content: nil,
            visibility: "PUBLIC",
            audioUrl: "https://cdn.meeshy.me/a.m4a",
            repostOfId: "p1"
        )

        XCTAssertEqual(mockStatusService.createCallCount, 0)
        let payload = queue.enqueueCalls.first?.payload as? CreatePostPayload
        XCTAssertEqual(
            payload?.repostOfId, "p1",
            "La ligne durable perd la SOURCE de la republication : le mood repart comme un original, "
                + "attribué à celui qui republie. `repostOfId` est le seul porteur de l'attribution — il "
                + "n'y a pas de `viaUsername` sur le fil, le gateway ne l'a jamais lu."
        )
        XCTAssertEqual(
            payload?.audioUrl, "https://cdn.meeshy.me/a.m4a",
            "La ligne durable perd la VOIX : le mood vocal republié hors ligne arrive muet."
        )
    }

    /// **Le commentaire qui affirmait le contraire de ce que fait le serveur.**
    ///
    /// La branche hors ligne portait, pour justifier son absence d'insertion
    /// optimiste, la phrase « the gateway does not echo the clientMutationId on
    /// `status:created` ». Elle était vraie quand elle a été écrite ; elle a
    /// cessé de l'être quand `broadcastStatusCreated` a gagné
    /// `clientMutationId` (`SocialEventsHandler.ts`,
    /// `StatusCreatedEventData.clientMutationId`).
    ///
    /// Un commentaire faux n'est pas un détail de forme : c'est la LOI que lira
    /// la prochaine session, et celle-ci renoncerait à l'insertion optimiste
    /// d'un mood hors ligne en croyant citer le serveur.
    ///
    /// **Cette garde lit la source BRUTE, commentaires compris** — la seule du
    /// dépôt à le faire, et c'est exigé par ce qu'elle mesure : passer par
    /// `AppSourceGuard.stripComments` effacerait précisément la phrase qu'on
    /// cherche, et la garde serait verte pour la mauvaise raison, à jamais.
    func test_leModeleDeStatut_neCitePlusUnServeurQuiAChange() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/ViewModels
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy/Features/Main/ViewModels/StatusViewModel.swift")
        let brut = try String(contentsOf: url, encoding: .utf8)

        XCTAssertTrue(
            brut.contains("func setStatus("),
            "Le fichier lu n'est pas celui du modèle de statut — la garde ne mesurerait RIEN."
        )
        XCTAssertFalse(
            brut.contains("does not echo the clientMutationId"),
            "Le modèle cite encore un serveur qui a changé : `broadcastStatusCreated` échoue désormais le "
                + "`clientMutationId`. Corriger la phrase, pas la garde."
        )
        XCTAssertFalse(
            brut.contains("est donc RÉCONCILIABLE"),
            "Le modèle affirme maintenant l'INVERSE, et c'est faux du côté qui compte : `SocketStatusCreatedData` "
                + "(SDK) ne déclare pas `clientMutationId` et `statusCreated` n'émet qu'un `APIPost` — le champ "
                + "échoué par le serveur est jeté par le décodeur avant d'arriver ici. Corriger un commentaire "
                + "faux en en installant un autre laisse la même LOI fausse à lire pour la session suivante. "
                + "Cette assertion se lève le jour où le décodeur porte le champ, pas avant."
        )
    }

    func test_recoverUnsentStatus_queriesStatusTypeWithOfflineThreshold() async {
        let queue = MockOfflineQueue()
        queue.recoverLastUnsentPostResult = RecoveredOfflinePost(
            clientMutationId: "cmid_mood",
            content: "Stuck mood",
            visibility: "PUBLIC",
            originalLanguage: nil,
            type: "STATUS",
            moodEmoji: "😎",
            audioUrl: nil,
            audioDuration: nil,
            visibilityUserIds: nil,
            localMediaURLs: [],
            createdAt: Date()
        )
        let offlineSUT = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue
        )

        let draft = await offlineSUT.recoverUnsentStatus()

        XCTAssertEqual(draft?.moodEmoji, "😎")
        XCTAssertEqual(queue.recoverLastUnsentPostCalls.first?.types, ["STATUS"])
        XCTAssertEqual(queue.recoverLastUnsentPostCalls.first?.olderThan, StatusViewModel.offlineStuckThreshold)
    }

    func test_supersedeRecoveredStatus_cancelsTheStuckRow() async {
        let queue = MockOfflineQueue()
        let offlineSUT = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue
        )

        await offlineSUT.supersedeRecoveredStatus(clientMutationId: "cmid_mood")

        XCTAssertEqual(queue.cancelPendingPublicationCalls, ["cmid_mood"],
                       "la même annulation gardée que la pastille et le détail (#10331)")
        XCTAssertTrue(queue.cancelCreatePostCalls.isEmpty)
    }

    // MARK: - #10331 — une humeur encore dans la file s'annule, elle ne se supprime pas

    private func makePendingMoodSUT(queue: MockOfflineQueue) -> (StatusViewModel, StatusEntry) {
        let pending = makeStatusEntry(id: ClientMutationId.generate(), userId: "me")
        let sut = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue
        )
        sut.myStatus = pending
        sut.statuses = [pending]
        return (sut, pending)
    }

    func test_clearStatus_onPendingMood_cancelsItsRow_andNeverCallsDelete() async {
        let queue = MockOfflineQueue()
        queue.cancelPendingPublicationResult = .removed
        let (sut, pending) = makePendingMoodSUT(queue: queue)

        await sut.clearStatus()

        XCTAssertEqual(queue.cancelPendingPublicationCalls, [pending.id])
        XCTAssertEqual(mockStatusService.deleteCallCount, 0, "un cmid n'existe pas côté serveur : aucun DELETE ne part")
        XCTAssertNil(sut.myStatus)
        XCTAssertTrue(sut.statuses.isEmpty)
    }

    func test_clearStatus_onPendingMoodThatCouldNotBeStopped_restoresIt_withoutCallingDelete() async {
        let queue = MockOfflineQueue()
        queue.cancelPendingPublicationResult = .failed
        let (sut, pending) = makePendingMoodSUT(queue: queue)

        await sut.clearStatus()

        XCTAssertEqual(mockStatusService.deleteCallCount, 0)
        XCTAssertEqual(sut.myStatus?.id, pending.id, "rien n'a été arrêté : l'humeur reste à sa place")
        XCTAssertEqual(sut.statuses.map(\.id), [pending.id])
    }

    func test_clearStatus_onServerMood_neverTouchesTheOutbox() async {
        let queue = MockOfflineQueue()
        let sut = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            offlineQueue: queue
        )
        let entry = makeStatusEntry(id: "665f1c2e9b1d4a0012345678", userId: "me")
        sut.myStatus = entry
        sut.statuses = [entry]

        await sut.clearStatus()

        XCTAssertTrue(queue.cancelPendingPublicationCalls.isEmpty)
        XCTAssertEqual(mockStatusService.deleteCallCount, 1)
    }

    // MARK: - Portée du mood (impressions & vues)

    /// Un mood EST un post (`PostType.STATUS`) et porte `impressionCount` /
    /// `viewCount`, mais AUCUNE surface ne les alimentait : la barre de moods
    /// était le seul contenu du produit dont la portée restait à zéro.
    private func makeMoodReachSUT() -> (sut: StatusViewModel, service: MockPostService, cleanup: () -> Void) {
        let service = MockPostService()
        let suite = "mood-reach-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        let batcher = ImpressionBatcher(
            source: "status", surface: .moodAvatar, postService: service, flushDelay: 60,
            defaults: defaults, accountId: { "userA" }
        )
        let sut = StatusViewModel(
            mode: .friends,
            statusService: mockStatusService,
            socialSocket: mockSocket,
            authManager: mockAuthManager,
            postService: service,
            moodImpressions: batcher
        )
        return (sut, service, { defaults.removePersistentDomain(forName: suite) })
    }

    func test_trackImpression_flushesTheBatchOnTheMoodAvatarSurface() async {
        let (sut, service, cleanup) = makeMoodReachSUT()
        defer { cleanup() }

        sut.trackImpression("s1")
        sut.trackImpression("s2")
        await sut.flushImpressions()

        XCTAssertEqual(service.recordedSocialEvents, [
            .impression(postId: "s1", source: "status", surface: .moodAvatar),
            .impression(postId: "s2", source: "status", surface: .moodAvatar),
        ])
    }

    /// Une impression par APPARITION : revoir le même mood recompte, sinon le
    /// compteur plafonnerait à 1 par lancement d'app.
    func test_trackImpression_countsEveryAppearance_notOncePerStatus() async {
        let (sut, service, cleanup) = makeMoodReachSUT()
        defer { cleanup() }

        sut.trackImpression("s1")
        sut.trackImpression("s1")
        sut.trackImpression("s1")
        await sut.flushImpressions()

        XCTAssertEqual(service.recordedSocialEvents.map(\.postId), ["s1", "s1", "s1"])
    }
}
