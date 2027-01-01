import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #13415 — une publication non envoyée ne quitte la liste (et l'appareil)
/// que par le geste « Supprimer » ; « Réessayer » la remet en attente.
@MainActor
final class UnsentPublicationsViewModelTests: XCTestCase {

    /// Les VRAIS signaux, reçus depuis la file où ils naissent : la sauvegarde
    /// automatique écrit sur la sienne, et l'application s'arrêtait à la
    /// première lettre tapée.
    func test_liveChanges_announcedFromTheAutosaveQueue_reachTheList() async {
        let received = expectation(description: "le signal arrive")
        received.assertForOverFulfill = false
        let subscription = UnsentPublicationsLive.changes.sink { @Sendable _ in received.fulfill() }

        DispatchQueue(label: "test.autosave", qos: .utility).async {
            NotificationCenter.default.post(name: ComposerAutosaveStore.didChange, object: nil)
        }

        await fulfillment(of: [received], timeout: 5)
        subscription.cancel()
    }

    func test_load_listsWhatTheQueueStillHolds() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: FakeDrafts())

        await viewModel.load()

        XCTAssertEqual(viewModel.publications.map(\.id), ["a"])
        XCTAssertTrue(viewModel.hasLoaded)
    }

    func test_delete_isTheAuthorsGesture_andCancelsTheRow() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: FakeDrafts())
        await viewModel.load()

        await viewModel.delete("a")

        XCTAssertTrue(viewModel.publications.isEmpty)
        let cancelled = await source.cancelled
        XCTAssertEqual(cancelled, ["a"])
    }

    func test_delete_whenTheQueueRefusesTheWrite_putsThePublicationBack() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)], cancellation: .failed)
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: FakeDrafts())
        await viewModel.load()

        await viewModel.delete("a")

        XCTAssertEqual(viewModel.publications.map(\.id), ["a"])
    }

    func test_retry_rearmsTheRow_andRereadsTheQueue() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: FakeDrafts())
        await viewModel.load()

        await viewModel.retry("a")

        let retried = await source.retried
        XCTAssertEqual(retried, ["a"])
        XCTAssertEqual(viewModel.publications.first?.state, .waiting)
    }

    func test_load_discardsTheKeptDraftOfAPublicationWhoseRowIsGone() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let drafts = FakeDrafts(parked: ["a", "confirmed"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)

        await viewModel.load()

        XCTAssertEqual(drafts.discarded, ["confirmed"], "le serveur a confirmé : son brouillon part, celui de « a » reste")
        XCTAssertTrue(viewModel.canReopen("a"))
    }

    func test_delete_alsoDiscardsItsKeptDraft() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let drafts = FakeDrafts(parked: ["a"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)
        await viewModel.load()

        await viewModel.delete("a")

        XCTAssertEqual(drafts.discarded, ["a"])
    }

    func test_reopen_withdrawsTheRow_andHandsItsDraftToTheComposer() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let drafts = FakeDrafts(parked: ["a"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)
        await viewModel.load()

        let outcome = await viewModel.reopen("a")

        XCTAssertEqual(outcome, .reopened)
        XCTAssertEqual(drafts.resumed, [.publication("a")])
        let cancelled = await source.cancelled
        XCTAssertEqual(cancelled, ["a"])
        XCTAssertTrue(viewModel.publications.isEmpty)
    }

    /// #26958 — l'envoi s'arrête, la composition reste : elle attend parmi les brouillons.
    func test_reopen_ofAPublicationBeingSent_keepsItAsADraft() async {
        let source = FakeSource(publications: [Self.publication("a", state: .sending)], cancellation: .cancelRequested)
        let drafts = FakeDrafts(parked: ["a"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)
        await viewModel.load()

        let outcome = await viewModel.reopen("a")

        XCTAssertEqual(outcome, .keptAsDraft)
        XCTAssertEqual(drafts.kept, ["a"])
        XCTAssertTrue(drafts.discarded.isEmpty, "rien de ce qui était composé ne s'efface")
    }

    /// #26958 — une panne de lecture n'est pas une file vide.
    func test_load_whenTheQueueCannotBeRead_erasesNothing() async {
        let source = FakeSource(publications: [Self.publication("a", state: .failed)])
        let drafts = FakeDrafts(parked: ["a"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)
        await viewModel.load()
        await source.breakReading()

        await viewModel.load()

        XCTAssertTrue(drafts.discarded.isEmpty)
        XCTAssertEqual(viewModel.publications.map(\.id), ["a"], "ce qui se lisait reste affiché")
    }

    /// #26958 — une ligne annulée encore en vol n'est pas listée, mais la file la tient.
    func test_load_keepsTheDraftOfAnUnlistedRowStillInTheQueue() async {
        let source = FakeSource(publications: [], queuedIds: ["a"])
        let drafts = FakeDrafts(parked: ["a"])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)

        await viewModel.load()

        XCTAssertTrue(drafts.discarded.isEmpty)
    }

    func test_drafts_areCountedResumedAndDeleted() async {
        let draft = Self.draft("draft-1")
        let drafts = FakeDrafts(drafts: [draft, Self.draft("creation")])
        let source = FakeSource(publications: [Self.publication("a", state: .waiting)])
        let viewModel = UnsentPublicationsViewModel(source: source, drafts: drafts)
        await viewModel.load()
        XCTAssertEqual(viewModel.count, 3)

        viewModel.resume(draft)
        viewModel.delete(draft)

        XCTAssertEqual(drafts.resumed, [draft.slot])
        XCTAssertEqual(drafts.discardedSlots, [draft.slot])
        XCTAssertEqual(viewModel.count, 2)
    }

    /// #26958 — la zone de création dit d'abord ce qui part.
    func test_headline_saysWhatIsBeingSentFirst_thenWhatFailed() async {
        let all = [Self.publication("w", state: .waiting), Self.publication("f", state: .failed), Self.publication("s", state: .sending)]
        func headline(_ rows: [UnsentPublication]) async -> String? {
            let viewModel = UnsentPublicationsViewModel(source: FakeSource(publications: rows), drafts: FakeDrafts())
            await viewModel.load()
            return viewModel.headline?.id
        }
        let sending = await headline(all)
        let failed = await headline(Array(all.prefix(2)))
        let none = await headline([])
        XCTAssertEqual(sending, "s")
        XCTAssertEqual(failed, "f")
        XCTAssertNil(none)
    }

    func test_statusLine_saysTheTypeTheStateAndTheShareSent() {
        let sending = Self.publication("a", state: .sending)
        let percent = 0.37.formatted(.percent.precision(.fractionLength(0)))
        XCTAssertEqual(PublicationStatusCopy.line(sending, fraction: 0.37),
                       "\(UnsentPublicationsCopy.typeLabel("POST")) · \(UnsentPublicationsCopy.sending) · \(percent)")
        XCTAssertFalse(PublicationStatusCopy.line(Self.publication("a", state: .failed), fraction: 0.37).contains(percent),
                       "un envoi arrêté n'annonce aucune progression")
    }

    static func draft(_ name: String) -> ComposerAutosaveSummary {
        ComposerAutosaveSummary(slot: ComposerAutosaveSlot(directoryName: name), format: .reel, text: "texte",
                                savedAt: Date(timeIntervalSince1970: 1_790_000_000), previewURL: nil)
    }

    func test_typeLabel_ofAStatus_saysMood_neverPost() {
        XCTAssertEqual(
            UnsentPublicationsCopy.typeLabel("STATUS"),
            String(localized: "content.kind.mood", defaultValue: "Humeur", bundle: .main)
        )
        XCTAssertNotEqual(UnsentPublicationsCopy.typeLabel("STATUS"), UnsentPublicationsCopy.typeLabel("POST"))
    }

    func test_failureReason_saysTheCauseInWords_neverTheTrace() {
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "UnsupportedImageFormatRefusal()"), .unsupportedFormat)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "server(statusCode: 415, message: nil)"), .unsupportedFormat)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "Error Domain=NSURLErrorDomain Code=-1009"), .offline)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "auth(MeeshySDK.AuthError.sessionExpired)"), .sessionExpired)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: nil), .other)
    }

    /// #13824 — le serveur refuse la publication TELLE QU'ELLE EST (400, 413,
    /// 422) : la dire « échouée » invitait à réessayer sans fin le même refus.
    func test_failureReason_definitiveServerRefusal_saysThePublicationIsRefused() {
        let refusal = String(describing: MeeshyError.server(statusCode: 400, message: "Invalid request"))
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: refusal), .refusedByServer)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "server(statusCode: 413, message: \"too large\")"), .refusedByServer)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "server(statusCode: 422, message: \"x\")"), .refusedByServer)
        XCTAssertEqual(UnsentPublicationFailureReason(lastError: "server(statusCode: 500, message: \"x\")"), .other)
    }

    @MainActor
    final class FakeDrafts: UnsentPublicationDrafts {
        var parked: Set<String>
        private let drafts: [ComposerAutosaveSummary]
        private(set) var discarded: [String] = []
        private(set) var discardedSlots: [ComposerAutosaveSlot] = []
        private(set) var resumed: [ComposerAutosaveSlot] = []
        private(set) var kept: [String] = []

        init(parked: Set<String> = [], drafts: [ComposerAutosaveSummary] = []) {
            self.parked = parked
            self.drafts = drafts
        }

        nonisolated deinit {}

        func drawers() async -> UnsentPublicationDrawers { UnsentPublicationDrawers(parkedIds: parked, drafts: drafts) }
        func discardDraft(of publicationId: String) {
            discarded.append(publicationId)
            parked.remove(publicationId)
        }
        func discard(_ slot: ComposerAutosaveSlot) { discardedSlots.append(slot) }
        func resume(_ slot: ComposerAutosaveSlot) {
            resumed.append(slot)
            if let id = slot.publicationId { parked.remove(id) }
        }
        func keepAsDraft(_ publicationId: String) {
            kept.append(publicationId)
            parked.remove(publicationId)
        }
    }

    static func publication(_ id: String, state: UnsentPublication.State) -> UnsentPublication {
        UnsentPublication(
            draft: RecoveredOfflinePost(clientMutationId: id, content: "texte", visibility: "PUBLIC",
                                        originalLanguage: "fr", type: "POST", moodEmoji: nil, audioUrl: nil,
                                        audioDuration: nil, visibilityUserIds: nil, localMediaURLs: [],
                                        createdAt: Date(timeIntervalSince1970: 1_790_000_000)),
            state: state, lastError: state == .failed ? "415" : nil)
    }

    actor FakeSource: UnsentPublicationsSource {
        private var rows: [UnsentPublication]
        private let cancellation: PublicationCancellation
        private(set) var cancelled: [String] = []
        private(set) var retried: [String] = []

        private let queuedIds: Set<String>?
        private var isReadable = true

        init(publications: [UnsentPublication], cancellation: PublicationCancellation = .removed, queuedIds: Set<String>? = nil) {
            rows = publications
            self.queuedIds = queuedIds
            self.cancellation = cancellation
        }

        func breakReading() { isReadable = false }

        func unsentPublicationsSnapshot() async -> UnsentPublicationsSnapshot? {
            guard isReadable else { return nil }
            return UnsentPublicationsSnapshot(publications: rows, queuedIds: queuedIds ?? Set(rows.map(\.id)))
        }

        func retryPublication(clientMutationId: String) async throws {
            retried.append(clientMutationId)
            rows = rows.map { $0.id == clientMutationId ? UnsentPublication(draft: $0.draft, state: .waiting, lastError: nil) : $0 }
        }

        func cancelPendingPublication(clientMutationId: String) async -> PublicationCancellation {
            cancelled.append(clientMutationId)
            if cancellation == .removed { rows.removeAll { $0.id == clientMutationId } }
            return cancellation
        }
    }
}
