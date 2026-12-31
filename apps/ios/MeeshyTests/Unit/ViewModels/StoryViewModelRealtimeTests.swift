import XCTest
import Combine
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// `StoryViewModel` — suppression et TEMPS RÉEL : événements socket,
/// mises à jour, réactions, reconnexion.
@MainActor
final class StoryViewModelRealtimeTests: StoryViewModelTestCase {

    // MARK: - deleteStory() Tests

    func test_deleteStory_removesStoryFromGroup() async {
        let item1 = makeStoryItem(id: "keep-me")
        let item2 = makeStoryItem(id: "delete-me")
        let group = makeStoryGroup(userId: "u1", stories: [item1, item2])
        sut.storyGroups = [group]

        let result = await sut.deleteStory(storyId: "delete-me")

        XCTAssertTrue(result)
        XCTAssertEqual(sut.storyGroups[0].stories.count, 1)
        XCTAssertEqual(sut.storyGroups[0].stories[0].id, "keep-me")
    }

    func test_deleteStory_removesEmptyGroupAfterLastStoryDeleted() async {
        let item = makeStoryItem(id: "only-story")
        let group = makeStoryGroup(userId: "u1", stories: [item])
        sut.storyGroups = [group]

        let result = await sut.deleteStory(storyId: "only-story")

        XCTAssertTrue(result)
        XCTAssertTrue(sut.storyGroups.isEmpty, "Empty group should be removed")
    }

    func test_deleteStory_serviceFailure_returnsFalse() async {
        let item = makeStoryItem(id: "fail-delete")
        let group = makeStoryGroup(userId: "u1", stories: [item])
        sut.storyGroups = [group]
        mockStoryService.deleteResult = .failure(APIError.networkError(URLError(.timedOut)))

        let result = await sut.deleteStory(storyId: "fail-delete")

        XCTAssertFalse(result)
        XCTAssertEqual(sut.storyGroups[0].stories.count, 1, "Story should remain on failure")
    }

    // MARK: - #15127 — une story en attente n'a pas d'id serveur

    func test_deleteStory_onPendingStory_sendsNoDelete() async {
        let pendingId = "\(StoryViewModel.pendingStoryIdPrefix)\(UUID().uuidString)#0"
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: pendingId)])]

        let result = await sut.deleteStory(storyId: pendingId)

        XCTAssertFalse(result, "une story en attente s'annule par la file, jamais par un DELETE")
        XCTAssertEqual(mockStoryService.deleteCallCount, 0)
        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.id), [pendingId])
    }

    func test_applyVisibility_onPendingStory_sendsNoUpdate() async {
        let pendingId = "\(StoryViewModel.pendingStoryIdPrefix)\(UUID().uuidString)#0"
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: pendingId)])]

        let result = await sut.applyVisibility(storyId: pendingId, visibility: "FRIENDS", userIds: [])

        XCTAssertFalse(result)
        XCTAssertEqual(mockPostService.updateCallCount, 0)
    }

    func test_deleteStory_callsServiceDelete() async {
        let item = makeStoryItem(id: "tracked-delete")
        let group = makeStoryGroup(userId: "u1", stories: [item])
        sut.storyGroups = [group]

        _ = await sut.deleteStory(storyId: "tracked-delete")

        XCTAssertEqual(mockStoryService.deleteCallCount, 1)
        XCTAssertEqual(mockStoryService.lastDeleteStoryId, "tracked-delete")
    }

    /// **Plantage TestFlight build 1890** — « j'ai supprimé une story ça a
    /// planté » : `deleteStory` repris sur un fil coopératif, `purgeDeadStories`
    /// trappait à la vérification d'exécuteur de sa fermeture `.filter`. La
    /// suppression traverse désormais une frontière `@concurrent` : la purge
    /// retombe sur le main quelle que soit la file où le réseau reprend.
    func test_deleteStory_networkResumingOnABackgroundQueue_purgesOnTheMainThread() async {
        let item = makeStoryItem(id: "bg-delete")
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "keep"), item])]
        mockStoryService.deleteResumesOnBackgroundQueue = true
        var purgedOnMain: Bool?
        sut.$storyGroups.dropFirst()
            .sink { _ in purgedOnMain = pthread_main_np() != 0 }
            .store(in: &cancellables)

        let result = await sut.deleteStory(storyId: "bg-delete")

        XCTAssertTrue(result)
        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.id), ["keep"])
        XCTAssertEqual(purgedOnMain, true, "la purge du tray doit s'exécuter sur le main")
    }

    /// Garde de source : l'appel réseau de `deleteStory` passe par la frontière
    /// `@concurrent` — un appel direct à `storyService.delete` (nonsending) ne
    /// réémet aucun saut vers le MainActor au retour.
    func test_deleteStory_source_goesThroughTheConcurrentBoundary() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.storyViewModelSource())
        let body = try XCTUnwrap(
            source.range(of: "func deleteStory(storyId: String, reason: String? = nil) async -> Bool").map { String(source[$0.lowerBound...].prefix(500)) },
            "deleteStory a disparu de StoryViewModel"
        )
        XCTAssertTrue(body.contains("Self.deleteRemotely(storyId: storyId, reason: reason, with: storyService)"),
                      "deleteStory doit appeler la frontière @concurrent, motif de modération compris (#11151)")
        XCTAssertFalse(body.contains("storyService.delete("), "aucun appel nonsending direct dans deleteStory")
        XCTAssertTrue(
            source.contains("@concurrent\n    nonisolated static func deleteRemotely("),
            "deleteRemotely doit rester @concurrent"
        )
    }

    // MARK: - Socket.IO Tests

    func test_socketStoryCreated_addsToExistingGroup() async {
        let existingItem = makeStoryItem(id: "existing-story")
        let existingGroup = makeStoryGroup(userId: "author-1", username: "alice", stories: [existingItem])
        sut.storyGroups = [existingGroup]

        sut.subscribeToSocketEvents()

        let newStoryPost = Self.makeStoryAPIPost(
            id: "socket-story-new",
            content: "New story from socket",
            authorId: "author-1",
            authorUsername: "alice"
        )
        mockSocket.storyCreated.send(newStoryPost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups.count, 1, "Should still have one group for same author")
        XCTAssertEqual(sut.storyGroups[0].stories.count, 2, "New story should be appended to existing group")
    }

    func test_socketStoryCreated_createsNewGroupForNewAuthor() async {
        // Anchor both timestamps explicitly so the test asserts ordering by
        // the Instagram-style sort (hasUnviewed → latestStory desc), not by
        // the legacy "always insert at 0" rule. Bob posts a story timestamped
        // AFTER alice's existing one — so Bob must land at index 0.
        let existingItem = makeStoryItem(
            id: "existing-story",
            createdAt: Date(timeIntervalSince1970: 1_000_000)
        )
        let existingGroup = makeStoryGroup(userId: "author-1", username: "alice", stories: [existingItem])
        sut.storyGroups = [existingGroup]

        sut.subscribeToSocketEvents()

        let newStoryPost = Self.makeStoryAPIPost(
            id: "new-author-story",
            content: "From new author",
            authorId: "author-2",
            authorUsername: "bob",
            createdAt: "2026-12-01T12:00:00.000Z"
        )
        mockSocket.storyCreated.send(newStoryPost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups.count, 2, "New author should create a new group")
        XCTAssertEqual(
            sut.storyGroups[0].id, "author-2",
            "Bob's group sits at index 0 because his latest story (Dec 2026) is more recent than alice's (Jan 1970)"
        )
    }

    func test_socketStoryCreated_deduplicatesExistingStory() async {
        let existingItem = makeStoryItem(id: "dup-story")
        let existingGroup = makeStoryGroup(userId: "author-1", username: "alice", stories: [existingItem])
        sut.storyGroups = [existingGroup]

        sut.subscribeToSocketEvents()

        let duplicatePost = Self.makeStoryAPIPost(
            id: "dup-story",
            authorId: "author-1",
            authorUsername: "alice"
        )
        mockSocket.storyCreated.send(duplicatePost)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups[0].stories.count, 1, "Duplicate story should not be added")
    }

    // MARK: - socket storyUpdated tests

    func test_socketStoryUpdated_preservesLocalViewedState() async {
        // Local-first : la story s1 a été vue localement (markViewed optimiste,
        // fire-and-forget). Un event story:updated (ex: bump de reactionCount)
        // arrive avec isViewedByMe absent (→ false, serveur pas encore synchronisé).
        // L'anneau « vu » ne doit PAS reverter — viewed est monotone.
        let viewed = makeStoryItem(id: "s1", isViewed: true)
        let group = makeStoryGroup(userId: "u1", username: "alice", stories: [viewed])
        sut.storyGroups = [group]

        sut.subscribeToSocketEvents()

        let event: SocketStoryUpdatedData = JSONStub.decode("""
        {"story":{"id":"s1","type":"STORY","content":"reaction bump","createdAt":"2026-01-15T12:00:00.000Z","author":{"id":"u1","username":"alice"}}}
        """)
        mockSocket.storyUpdated.send(event)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertTrue(
            sut.storyGroups[0].stories[0].isViewed,
            "story:updated avec isViewedByMe stale ne doit pas reverter l'état vu local (monotone)"
        )
    }

    func test_socketStoryViewed_appliesAuthoritativeViewCount() async {
        // L'event story:viewed porte le viewCount autoritatif. Avant le fix il était
        // ignoré → le compteur de vues (StoryViewerView lit currentStory?.viewCount)
        // restait stale chez l'auteur pendant que des viewers arrivent en temps réel.
        let item = makeStoryItem(id: "v1")
        let group = makeStoryGroup(userId: "u1", stories: [item])
        sut.storyGroups = [group]

        sut.subscribeToSocketEvents()

        let event: SocketStoryViewedData = JSONStub.decode("""
        {"storyId":"v1","viewerId":"viewer","viewerUsername":"bob","viewCount":9}
        """)
        mockSocket.storyViewed.send(event)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups[0].stories[0].viewCount, 9,
                       "le viewCount realtime autoritatif doit être appliqué au temps réel")
    }

    func test_socketCommentDeleted_appliesAuthoritativeCommentCount() async {
        // comment:deleted porte le commentCount autoritatif (comme comment:added).
        // Avant le fix, le sink faisait `-1` → dérive sur events manqués/hors-ordre +
        // asymétrie avec commentAdded. Ici la story a 5 commentaires, l'event annonce 3
        // (suppression concurrente de 2) → on doit afficher 3, pas 4 (= 5-1).
        let item = StoryItem(id: "c1", commentCount: 5)
        let group = makeStoryGroup(userId: "u1", stories: [item])
        sut.storyGroups = [group]

        sut.subscribeToSocketEvents()

        let event: SocketCommentDeletedData = JSONStub.decode("""
        {"postId":"c1","commentId":"cm9","commentCount":3}
        """)
        mockSocket.commentDeleted.send(event)

        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups[0].stories[0].commentCount, 3,
                       "comment:deleted doit appliquer le commentCount autoritatif (pas un -1 qui dérive)")
    }

    // MARK: - didReconnect Tests (rts-02)

    /// Après un flap réseau, des stories ont pu être créées/supprimées pendant
    /// la coupure : le reconnect social doit rattraper le tray par un delta
    /// depuis le curseur max(updatedAt) des stories affichées.
    func test_didReconnect_fetchesStoriesDeltaFromTrayCursor() async {
        let t1 = Date(timeIntervalSinceNow: -600)
        let t2 = Date(timeIntervalSinceNow: -300)
        sut.storyGroups = [
            makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: t1)]),
            makeStoryGroup(userId: "u2", stories: [makeStoryItem(id: "s2", updatedAt: t2)]),
        ]
        mockStoryService.listResult = .success(Self.makeDeltaResponse())
        sut.trayReads.fullSettled()
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(mockStoryService.listCallCount, 1,
                       "le reconnect social déclenche un fetch stories")
        XCTAssertEqual(mockStoryService.lastListUpdatedSince, t2,
                       "le curseur delta = max(updatedAt) du tray, calculé au moment de l'événement")
    }

    /// Un fetch déjà en vol ne doit pas être doublé par le reconnect.
    func test_didReconnect_whileLoading_skipsFetch() async {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        sut.isLoading = true
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(mockStoryService.listCallCount, 0,
                       "un chargement en vol absorbe le rattrapage du reconnect")
    }

    /// Vérifie le CÂBLAGE didReconnect → fetchStoriesFromNetwork : la purge
    /// par tombstones est une logique existante déjà testée par ailleurs.
    func test_didReconnect_deltaWithTombstones_purgesDeletedStories() async {
        let kept = makeStoryItem(id: "s1", updatedAt: Date())
        let deleted = makeStoryItem(id: "s2", updatedAt: Date())
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [kept, deleted])]
        mockStoryService.listResult = .success(Self.makeDeltaResponse(deletedStoryIds: ["s2"]))
        sut.trayReads.fullSettled()
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try? await Task.sleep(nanoseconds: 100_000_000)

        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.id), ["s1"],
                       "la story tombstonée pendant la coupure sort du tray au reconnect")
    }

    // MARK: - Un delta du tray par fenêtre de fraîcheur (#26655)

    /// Un delta ne réarme pas la fraîcheur du cache : sans mémoire, chaque écran qui se monte relançait le même.
    func test_revalidateTray_severalScreens_askOneDeltaPerFreshnessWindow() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        mockStoryService.listResult = .success(Self.makeDeltaResponse())
        sut.trayReads.fullSettled()

        sut.revalidateTray()
        sut.revalidateTray()
        try await waitForCondition { self.sut.trayReads.settledAt != nil && !self.sut.trayReads.isReadingDelta }
        sut.revalidateTray()
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(mockStoryService.listCallCount, 1, "un delta abouti vaut pour toute la fenêtre")

        sut.trayReads.deltaSettled(at: Date(timeIntervalSinceNow: -3_600))
        sut.revalidateTray()
        try await waitForCondition { self.mockStoryService.listCallCount == 2 }
    }

    /// Une relecture en panne n'est pas une relecture : la suivante repart.
    func test_revalidateTray_afterAFailure_asksAgain() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        mockStoryService.listResult = .failure(URLError(.notConnectedToInternet))

        sut.revalidateTray()
        try await waitForCondition { !self.sut.trayReads.isReadingDelta }
        let refused = mockStoryService.listCallCount
        sut.revalidateTray()
        try await waitForCondition { !self.sut.trayReads.isReadingDelta }

        XCTAssertGreaterThan(mockStoryService.listCallCount, refused)
        XCTAssertNil(sut.trayReads.settledAt)
    }

    /// Le retour de la socket relit toujours, même juste après un delta : la coupure a pu taire des stories.
    func test_didReconnect_rightAfterADelta_stillCatchesUp() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        mockStoryService.listResult = .success(Self.makeDeltaResponse())
        sut.trayReads.fullSettled()
        sut.subscribeToSocketEvents()
        mockStoryService.whileListInFlight = { [weak self] in
            self?.mockStoryService.whileListInFlight = nil
            self?.mockSocket.didReconnect.send(())
            try? await Task.sleep(nanoseconds: 100_000_000)
        }

        sut.revalidateTray()

        try await waitForCondition { self.mockStoryService.listCallCount == 2 && !self.sut.trayReads.isReadingDelta }
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(mockStoryService.listCallCount, 2, "le rattrapage suit le delta en cours, une seule fois")
    }

    /// Un réseau qui bagotte : le premier retour lit tout de suite, les autres partagent une lecture en fin de fenêtre.
    func test_catchUp_fiveReconnectionsInTenSeconds_readTwice() async throws {
        var instant = Date(timeIntervalSince1970: 1_800_000_000)
        var asked: [TimeInterval] = []
        var windowEnds = false
        let reads = StoryTrayReads(now: { instant }, wait: { remaining in
            asked.append(remaining)
            while !windowEnds { await Task.yield() }
            return true
        })
        var readCount = 0

        for _ in 0..<5 {
            reads.catchUp { readCount += 1 }
            try await waitForCondition { !reads.isReadingDelta }
            instant.addTimeInterval(2)
        }
        XCTAssertEqual(readCount, 1, "la première reconnexion lit sans attendre")

        windowEnds = true
        try await waitForCondition { readCount == 2 }
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(readCount, 2)
        XCTAssertEqual(asked, [StoryTrayReads.catchUpFloor - 2])

        instant.addTimeInterval(StoryTrayReads.catchUpFloor)
        reads.catchUp { readCount += 1 }
        try await waitForCondition { readCount == 3 }
    }

    /// Deux lectures complètes demandées ensemble n'en font qu'une, et chacune attend son résultat.
    func test_loadStories_twoFullReadsAtOnce_shareOne() async {
        mockStoryService.listResult = .success(Self.makeStoriesResponse(posts: [Self.makeStoryAPIPost(id: "s1")]))
        mockStoryService.whileListInFlight = { try? await Task.sleep(nanoseconds: 100_000_000) }

        let tray: StoryViewModel = sut
        async let one: Void = tray.loadStories(forceNetwork: true)
        async let two: Void = tray.loadStories(forceNetwork: true)
        _ = await (one, two)

        XCTAssertEqual(mockStoryService.listCallCount, 1)
        XCTAssertEqual(sut.storyGroups.count, 1)
        XCTAssertFalse(sut.isLoading)
    }

    // MARK: - Par différence au geste comme au retour, en entier une fois par fenêtre (#26655)

    func test_loadStories_forced_withinTheFullReadWindow_readsADelta() async {
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s1", author: "u1")))
        await sut.loadStories(forceNetwork: true)
        XCTAssertNil(mockStoryService.lastListUpdatedSince, "au lancement, rien n'a encore été relu : lecture entière")
        let cursor = StoryViewModel.deltaSince(for: sut.storyGroups)
        XCTAssertNotNil(cursor)

        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s2", author: "u2")))
        await sut.loadStories(forceNetwork: true)

        XCTAssertEqual(mockStoryService.listCallCount, 2)
        XCTAssertEqual(mockStoryService.lastListUpdatedSince, cursor, "le geste ne demande que ce qui a changé")
        XCTAssertEqual(trayIds(), ["s1", "s2"], "la story neuve rejoint celles déjà lues")
    }

    func test_loadStories_forced_pastTheWindow_readsTheFullTray() async {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -StoryTrayReads.fullReadInterval))
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s1", author: "u1")))

        await sut.loadStories(forceNetwork: true)
        XCTAssertNil(mockStoryService.lastListUpdatedSince)

        await sut.loadStories(forceNetwork: true)
        XCTAssertNotNil(mockStoryService.lastListUpdatedSince, "la lecture entière vaut pour toute la fenêtre")
        XCTAssertEqual(mockStoryService.listCallCount, 2)
    }

    /// Une audience resserrée, un blocage, une amitié finie : le delta n'en dit rien.
    func test_didReconnect_pastTheWindow_aStoryTheReaderLost_leavesTheTrayAndTheCache() async throws {
        sut.storyGroups = [
            makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "kept", updatedAt: Date())]),
            makeStoryGroup(userId: "u2", stories: [makeStoryItem(id: "lost", updatedAt: Date())]),
        ]
        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -StoryTrayReads.fullReadInterval))
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("kept", author: "u1")))
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try await waitForCondition { self.mockStoryService.listCallCount == 1 && !self.sut.trayReads.isReadingDelta }

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(trayIds(), ["kept"])
        let cached = await cachedTrayIds()
        XCTAssertEqual(cached, ["kept"])
    }

    /// Le repli d'un delta en panne est LA lecture entière : le geste posé pendant qu'elle vole l'attend.
    func test_loadStories_duringADeltaFallback_sharesOneFullRead() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        sut.trayReads.fullSettled()
        mockStoryService.listResults = [.failure(URLError(.badServerResponse))]
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s2", author: "u2")))
        mockStoryService.whileListInFlight = { [weak self] in
            guard self?.mockStoryService.listCallCount == 2 else { return }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }

        sut.revalidateTray()
        try await waitForCondition(pollingInterval: 0.02) { self.mockStoryService.listCallCount == 2 }
        await sut.loadStories(forceNetwork: true)

        XCTAssertEqual(mockStoryService.listCallCount, 2, "un delta en panne, une lecture entière, rien de plus")
        XCTAssertEqual(trayIds(), ["s2"], "le geste rend la main sur le tray relu")
    }

    func test_loadStories_forcedTwiceAtOnce_withinTheWindow_shareOneDelta() async {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        sut.trayReads.fullSettled()
        mockStoryService.listResult = .success(Self.servedTray())
        mockStoryService.whileListInFlight = { try? await Task.sleep(nanoseconds: 100_000_000) }

        let tray: StoryViewModel = sut
        async let one: Void = tray.loadStories(forceNetwork: true)
        async let two: Void = tray.loadStories(forceNetwork: true)
        _ = await (one, two)

        XCTAssertEqual(mockStoryService.listCallCount, 1)
        XCTAssertEqual(trayIds(), ["s1"])
    }

    /// Le cache est resté périmé et un delta vient d'aboutir : la purge n'attend pas une fenêtre de plus.
    func test_revalidateTray_pastTheWindow_readsInFull_evenAfterARecentDelta() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "lost", updatedAt: Date())])]
        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -StoryTrayReads.fullReadInterval))
        sut.trayReads.deltaSettled()
        mockStoryService.listResult = .success(Self.servedTray())

        sut.revalidateTray()
        try await waitForCondition { self.mockStoryService.listCallCount == 1 && !self.sut.trayReads.isReadingDelta }

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(trayIds(), [])
    }

    /// Une vue ne date pas la story : le compte de vues de la mienne ne revient que par la lecture entière.
    func test_loadStories_forced_withMyStoryOnline_rereadsItsViewsAfterAMinute() async {
        let previous = AuthManager.shared.currentUser
        defer { AuthManager.shared.currentUser = previous }
        AuthManager.shared.currentUser = MeeshyUser(id: "me-id", username: "me", displayName: "Moi")
        sut.storyGroups = [makeStoryGroup(userId: "me-id", stories: [makeStoryItem(id: "mine", updatedAt: Date())])]
        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -30))
        mockStoryService.listResult = .success(Self.servedTray())
        await sut.loadStories(forceNetwork: true)
        XCTAssertNotNil(mockStoryService.lastListUpdatedSince)

        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -StoryTrayReads.ownCountsInterval))
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("mine", author: "me-id", views: 9)))
        await sut.loadStories(forceNetwork: true)

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(sut.storyGroups.first?.stories.first?.viewCount, 9)
    }

    /// Une story ouverte par lien vit hors du tray servi : la remplacer fermerait le lecteur au retour dans l'app.
    func test_didReconnect_whileTheReaderIsOpen_keepsTheStoryItShows() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u-link", stories: [makeStoryItem(id: "linked", updatedAt: Date())])]
        sut.trayReads.isReaderOpen = true
        mockStoryService.listResult = .success(Self.servedTray())
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try await waitForCondition { self.mockStoryService.listCallCount == 1 && !self.sut.trayReads.isReadingDelta }
        XCTAssertNotNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(trayIds(), ["linked"])

        sut.trayReads.isReaderOpen = false
        await sut.loadStories(forceNetwork: true)
        XCTAssertNil(mockStoryService.lastListUpdatedSince, "le lecteur refermé, la lecture entière due a lieu")
    }

    /// Le plateau servi ne porte ni ce qui attend de partir, ni mes stories de plus de sept jours (leur archive).
    func test_loadStories_fullRead_keepsMyArchiveAndWhatWaitsToBeSent() async {
        let previous = AuthManager.shared.currentUser
        defer { AuthManager.shared.currentUser = previous }
        AuthManager.shared.currentUser = MeeshyUser(id: "me-id", username: "me", displayName: "Moi")
        let day: TimeInterval = 24 * 60 * 60
        let waiting = "\(StoryViewModel.pendingStoryIdPrefix)\(UUID().uuidString)#0"
        sut.storyGroups = [makeStoryGroup(userId: "me-id", stories: [
            makeStoryItem(id: "archived", createdAt: Date(timeIntervalSinceNow: -10 * day)),
            makeStoryItem(id: "deleted-elsewhere", createdAt: Date(timeIntervalSinceNow: -3 * day)),
            makeStoryItem(id: waiting),
        ])]
        sut.myStoriesArchiveDrained = true
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("live", author: "me-id")))

        await sut.loadStories(forceNetwork: true)

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(sut.storyGroups.first?.stories.map(\.id), ["archived", "live", waiting])
    }

    /// Une passerelle qui ne dit rien des disparitions : la lecture entière les rattrape à la fenêtre suivante.
    func test_loadStories_gatewaySilentAboutRemovals_theNextFullReadRemovesThem() async {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [
            makeStoryItem(id: "kept", updatedAt: Date()), makeStoryItem(id: "gone", updatedAt: Date()),
        ])]
        sut.trayReads.fullSettled()
        mockStoryService.listResult = .success(Self.makeDeltaResponse(postsJSON: ""))
        await sut.loadStories(forceNetwork: true)
        XCTAssertEqual(trayIds(), ["gone", "kept"])

        sut.trayReads.fullSettled(at: Date(timeIntervalSinceNow: -StoryTrayReads.fullReadInterval))
        mockStoryService.listResult = .success(Self.makeDeltaResponse(postsJSON: Self.servedStory("kept", author: "u1")))
        await sut.loadStories(forceNetwork: true)
        XCTAssertEqual(trayIds(), ["kept"])
    }

    func test_loadStories_forced_aDeltaAfterAFailure_forgetsTheFailure() async {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        sut.trayReads.fullSettled()
        mockStoryService.listResult = .failure(URLError(.notConnectedToInternet))
        await sut.loadStories(forceNetwork: true)
        XCTAssertNotNil(sut.loadFailure)

        mockStoryService.listResult = .success(Self.servedTray())
        await sut.loadStories(forceNetwork: true)

        XCTAssertNotNil(mockStoryService.lastListUpdatedSince)
        XCTAssertNil(sut.loadFailure)
    }

    /// Un tray qui tient des stories se relit sans se dire « en chargement » : l'écran suivant n'attend pas le réseau.
    func test_revalidateTray_fullReadOverAHeldTray_isSilent() async throws {
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "s1", updatedAt: Date())])]
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s1", author: "u1")))
        var announcedLoading: Bool?
        mockStoryService.whileListInFlight = { [weak self] in announcedLoading = self?.sut.isLoading }

        sut.revalidateTray()
        try await waitForCondition { self.mockStoryService.listCallCount == 1 && !self.sut.trayReads.isReadingDelta }

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(announcedLoading, false)
    }

    /// L'app revient par un lien vers une story : la lecture entière du retour est déjà partie quand le lecteur s'ouvre.
    func test_didReconnect_pastTheWindow_theReaderOpensMeanwhile_keepsTheStoryItShows() async throws {
        sut.storyGroups = [
            makeStoryGroup(userId: "u1", stories: [makeStoryItem(id: "kept", updatedAt: Date())]),
            makeStoryGroup(userId: "u2", stories: [makeStoryItem(id: "lost", updatedAt: Date())]),
        ]
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("kept", author: "u1", views: 4)))
        mockStoryService.whileListInFlight = { [weak self] in
            guard let self else { return }
            self.mockStoryService.whileListInFlight = nil
            self.sut.trayReads.isReaderOpen = true
            self.sut.storyGroups.append(self.makeStoryGroup(userId: "u-link", stories: [self.makeStoryItem(id: "linked")]))
        }
        sut.subscribeToSocketEvents()

        mockSocket.didReconnect.send(())
        try await waitForCondition { self.mockStoryService.listCallCount == 1 && !self.sut.trayReads.isReadingDelta }

        XCTAssertNil(mockStoryService.lastListUpdatedSince)
        XCTAssertEqual(trayIds(), ["kept", "linked", "lost"], "rien ne sort sous le lecteur")
        XCTAssertEqual(sut.storyGroups.first { $0.id == "u1" }?.stories.first?.viewCount, 4, "ce qui est servi se lit quand même")

        sut.trayReads.isReaderOpen = false
        await sut.loadStories(forceNetwork: true)
        XCTAssertNil(mockStoryService.lastListUpdatedSince, "la lecture entière reste due")
        XCTAssertEqual(trayIds(), ["kept"])
    }

    /// Le cache du tray n'a qu'une clé : une lecture partie sous un compte n'y entre pas une fois ce compte quitté.
    func test_loadStories_theAccountChangesMeanwhile_neverReachesTheNextTrayCache() async throws {
        let previous = AuthManager.shared.currentUser
        defer { AuthManager.shared.currentUser = previous }
        for since in [nil, Date(timeIntervalSinceNow: -60)] {
            await CacheCoordinator.shared.stories.invalidate(for: StoryViewModel.storiesCacheKey)
            AuthManager.shared.currentUser = MeeshyUser(id: "left-id", username: "left", displayName: "Parti")
            mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("private", author: "u1")))
            mockStoryService.whileListInFlight = {
                AuthManager.shared.currentUser = MeeshyUser(id: "next-id", username: "next", displayName: "Suivant")
            }

            await sut.fetchStoriesFromNetwork(deltaSince: since)
            try await Task.sleep(nanoseconds: 100_000_000)

            let cached = await cachedTrayIds()
            XCTAssertEqual(cached, [])
            XCTAssertEqual(trayIds(), [])
        }
    }

    // Le geste de la liste des conversations relit la liste ET le bandeau : c'est le tirer le plus courant.

    func test_pullingTheConversationList_withinTheWindow_readsOneDelta_andKeepsTheTrayInCache() async {
        await CacheCoordinator.shared.stories.invalidate(for: StoryViewModel.storiesCacheKey)
        mockStoryService.listResult = .success(Self.servedTray(Self.servedStory("s1", author: "u1")))
        await sut.loadStories(forceNetwork: true)
        mockStoryService.listResult = .success(Self.servedTray())
        let conversations = makeConversationList()

        let tray: StoryViewModel = sut
        async let listRefresh: Void = conversations.pullToRefresh()
        async let trayRefresh: Void = tray.loadStories(forceNetwork: true)
        _ = await (listRefresh, trayRefresh)
        await conversations.storyPrefetchTask?.value

        XCTAssertFalse(conversations.loadFailed)
        XCTAssertEqual(mockStoryService.listCallCount, 2, "le lancement en entier, puis le geste par différence")
        XCTAssertNotNil(mockStoryService.lastListUpdatedSince)
        let cached = await cachedTrayIds()
        XCTAssertEqual(cached, ["s1"], "vidé, le cache repartirait en entier au prochain écran")
    }

    private func makeConversationList() -> ConversationListViewModel {
        ConversationListViewModel(
            conversationService: MockConversationService(),
            preferenceService: MockPreferenceService(),
            messageSocket: MockMessageSocket(),
            messageService: MockMessageService(),
            authManager: MockAuthManager(),
            storyService: mockStoryService,
            syncEngine: MockConversationSyncEngine(),
            messageNotificationPublisher: PassthroughSubject<MessageActivitySignal, Never>().eraseToAnyPublisher(),
            draftStore: DraftStore(userDefaults: defaults),
            store: ConversationListViewModelTests.makeTestStore(),
            categoryStore: UserCategoryStore(service: ConvListTestCategoryWriter())
        )
    }

    private func trayIds() -> [String] {
        sut.storyGroups.flatMap(\.stories).map(\.id).sorted()
    }

    private func cachedTrayIds() async -> [String] {
        switch await CacheCoordinator.shared.stories.load(for: StoryViewModel.storiesCacheKey) {
        case .fresh(let groups, _), .stale(let groups, _): return groups.flatMap(\.stories).map(\.id).sorted()
        case .expired, .empty: return []
        }
    }

    /// `GET /posts/feed/stories` tel que la passerelle le sert, `meta` des disparitions comprise.
    private static func servedTray(_ storiesJSON: String = "") -> PaginatedAPIResponse<[APIPost]> {
        JSONStub.decode("""
        {"success":true,"data":[\(storiesJSON)],"pagination":{"limit":50,"hasMore":false,"nextCursor":null},
         "error":null,"meta":{"deletedStoryIds":[],"deletedStoryIdsTruncated":false}}
        """)
    }

    private static func servedStory(_ id: String, author: String, views: Int = 0) -> String {
        """
        {"id":"\(id)","type":"STORY","content":"\(id)","createdAt":"\(iso(-3_600))","updatedAt":"\(iso(-1_800))",
         "expiresAt":"\(iso(72_000))","viewCount":\(views),"author":{"id":"\(author)","username":"\(author)"}}
        """
    }

    // MARK: - Realtime story reactions (it.23 — story:reacted/unreacted wiring)

    func test_applyStoryReactionDelta_reacted_incrementsCount() {
        var item = makeStoryItem(id: "react-me")
        item.reactionCount = 2
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [item])]

        sut.applyStoryReactionDelta(storyId: "react-me", userId: "other", emoji: "❤️", delta: +1)
        XCTAssertEqual(sut.storyGroups[0].stories[0].reactionCount, 3,
                       "story:reacted doit +1 le compteur en temps réel")
    }

    func test_applyStoryReactionDelta_unreacted_decrementsCount() {
        var item = makeStoryItem(id: "react-me")
        item.reactionCount = 2
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [item])]

        sut.applyStoryReactionDelta(storyId: "react-me", userId: "other", emoji: "❤️", delta: -1)
        XCTAssertEqual(sut.storyGroups[0].stories[0].reactionCount, 1,
                       "story:unreacted doit -1 le compteur en temps réel")
    }

    func test_applyStoryReactionDelta_clampsAtZero() {
        var item = makeStoryItem(id: "react-me")
        item.reactionCount = 0
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [item])]

        sut.applyStoryReactionDelta(storyId: "react-me", userId: "other", emoji: "❤️", delta: -1)
        XCTAssertEqual(sut.storyGroups[0].stories[0].reactionCount, 0,
                       "le compteur ne descend jamais sous 0")
    }

    func test_storyUnreacted_socketEvent_decrementsCount() {
        var item = makeStoryItem(id: "react-me")
        item.reactionCount = 3
        sut.storyGroups = [makeStoryGroup(userId: "u1", stories: [item])]
        sut.subscribeToSocketEvents()  // câble les sinks (la View l'appelle au onAppear)

        // Vérifie le câblage complet : sink `storyUnreacted` → applyStoryReactionDelta.
        let exp = expectation(description: "story:unreacted applied")
        mockSocket.storyUnreacted.send(
            SocketStoryUnreactedData(storyId: "react-me", userId: "other", emoji: "❤️"))
        DispatchQueue.main.async { exp.fulfill() }  // après le hop receive(on:.main) du sink
        wait(for: [exp], timeout: 1.0)

        XCTAssertEqual(sut.storyGroups[0].stories[0].reactionCount, 2,
                       "le sink story:unreacted doit décrémenter via applyStoryReactionDelta")
    }
}
