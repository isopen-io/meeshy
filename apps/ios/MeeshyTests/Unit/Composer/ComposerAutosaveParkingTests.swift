import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #13415 — un post accepté par la FILE n'efface pas son brouillon : il passe
/// dans le tiroir de sa publication, d'où « Rouvrir en brouillon » le rend au
/// meuble, et qui ne part qu'avec la ligne.
@MainActor
final class ComposerAutosaveParkingTests: XCTestCase {

    private func makeStore() -> ComposerAutosaveStore {
        let racine = FileManager.default.temporaryDirectory
            .appendingPathComponent("autosave-parking-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: racine) }
        return ComposerAutosaveStore(root: racine.appendingPathComponent("drafts"),
                                     sessionRoot: racine.appendingPathComponent("session"))
    }

    private let account = ComposerAutosaveAccount(userId: "u1", serverOrigin: "https://staging.meeshy.me")!

    private func makeState(text: String) -> ComposerAutosaveState {
        var slide = StorySlide(id: "s1")
        slide.content = text
        return ComposerAutosaveState(
            format: .post, text: text, background: nil,
            visibility: PostVisibility.public.rawValue, visibilityUserIds: [],
            language: "fr", location: nil, references: [],
            editingPostId: nil, slides: [slide], currentSlideIndex: 0, porters: .empty,
            images: [:], slideImages: [:], videos: [:], audios: [:], stickerAnimations: [:])
    }

    func test_park_movesTheCreationIntoThePublicationsDrawer_andNothingWritesAfter() throws {
        let store = makeStore()
        let controller = ComposerAutosaveController(store: store, debounceNanoseconds: 10_000_000)
        _ = controller.bind(account: account, opening: .restores)
        controller.flushNow { self.makeState(text: "Mon post") }

        controller.park(publicationId: "cmid_1")
        controller.flushNow { self.makeState(text: "écriture tardive") }
        store.waitForPendingWrites()

        XCTAssertFalse(store.hasDraft(account: account, slot: .creation))
        let gardé = try XCTUnwrap(store.load(account: account, slot: .publication("cmid_1")))
        XCTAssertEqual(ComposerAutosaveCodec.state(from: gardé)?.text, "Mon post")
        XCTAssertEqual(store.publicationSlots(account: account).compactMap(\.publicationId), ["cmid_1"])
    }

    func test_resume_givesTheKeptDraftBackToTheCreation() async throws {
        let store = makeStore()
        store.save(ComposerAutosaveCodec.write(from: makeState(text: "Repris")), account: account,
                   slot: .publication("cmid_2"))
        let drafts = ComposerUnsentPublicationDrafts(store: store, account: { self.account })

        drafts.resume(.publication("cmid_2"))

        let repris = try XCTUnwrap(store.load(account: account, slot: .creation))
        XCTAssertEqual(ComposerAutosaveCodec.state(from: repris)?.text, "Repris")
        let drawers = await drafts.drawers()
        XCTAssertTrue(drawers.parkedIds.isEmpty)
    }

    /// #26958 — reprendre une publication range ce qui se composait, sans l'écraser.
    func test_resume_putsTheDraftInProgressAside_neverOverIt() async throws {
        let store = makeStore()
        store.save(ComposerAutosaveCodec.write(from: makeState(text: "En cours")), account: account, slot: .creation)
        store.save(ComposerAutosaveCodec.write(from: makeState(text: "Refusée")), account: account, slot: .publication("cmid_3"))
        let drafts = ComposerUnsentPublicationDrafts(store: store, account: { self.account })

        drafts.resume(.publication("cmid_3"))

        let drawers = await drafts.drawers()
        XCTAssertEqual(Set(drawers.drafts.map(\.text)), ["En cours", "Refusée"])
        XCTAssertEqual(drawers.drafts.first { $0.slot == .creation }?.text, "Refusée")
    }

    /// #26958 — un envoi arrêté laisse sa composition parmi les brouillons.
    func test_keepAsDraft_turnsAPublicationIntoADraft() async {
        let store = makeStore()
        store.save(ComposerAutosaveCodec.write(from: makeState(text: "Gardée")), account: account, slot: .publication("cmid_4"))
        let drafts = ComposerUnsentPublicationDrafts(store: store, account: { self.account })
        let before = await drafts.drawers()
        XCTAssertTrue(before.drafts.isEmpty, "une publication en file n'est pas un brouillon")

        drafts.keepAsDraft("cmid_4")

        let after = await drafts.drawers()
        XCTAssertEqual(after.drafts.map(\.text), ["Gardée"])
        XCTAssertTrue(after.parkedIds.isEmpty)
    }

    func test_handoff_isTakenOnce() {
        ComposerPublicationHandoff.record("cmid_3")
        XCTAssertEqual(ComposerPublicationHandoff.take(), "cmid_3")
        XCTAssertNil(ComposerPublicationHandoff.take())
    }
}
