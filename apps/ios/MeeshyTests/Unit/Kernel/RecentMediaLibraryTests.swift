import MeeshySDK
import MeeshyUI
import Photos
import XCTest
@testable import Meeshy

/// #22961 — « Favori » et « Supprimer de Photos » sous « Ajouter au Kernel », sur une tuile de la Galerie.
@MainActor
final class RecentMediaLibraryTests: XCTestCase {

    func test_withoutWriteAccess_theLibraryIsNotEdited() {
        XCTAssertTrue(RecentMediaLibrary.mayEdit(.authorized))
        XCTAssertTrue(RecentMediaLibrary.mayEdit(.limited))
        for status in [PHAuthorizationStatus.denied, .restricted, .notDetermined] { XCTAssertFalse(RecentMediaLibrary.mayEdit(status)) }
    }

    func test_theFavorite_changesAtTheTouch_andComesBackWhenRefused() {
        var favorite = RecentMediaFavorite()
        XCTAssertFalse(favorite.shown(false))
        XCTAssertTrue(favorite.shown(true))
        favorite.choose(true)
        XCTAssertTrue(favorite.shown(false), "le geste se voit avant la réponse")
        favorite.forget()
        XCTAssertFalse(favorite.shown(false))
    }

    /// Dire non à la question du système n'est pas une erreur à annoncer.
    func test_decliningTheSystemQuestion_isNotAFailure() {
        XCTAssertTrue(RecentMediaLibrary.isDeclined(PHPhotosError(.userCancelled)))
        XCTAssertFalse(RecentMediaLibrary.isDeclined(PHPhotosError(.accessUserDenied)))
        XCTAssertFalse(RecentMediaLibrary.isDeclined(CancellationError()))
    }

    // MARK: - #22776 — l'original, une fois gardé

    private final class Offers: KernelKeepAnnouncing {
        nonisolated deinit {}
        private(set) var plain: [FeedbackToast] = []
        private(set) var offers: [(toast: FeedbackToast, originals: [String])] = []
        private(set) var stops = 0
        func adding() {}
        func kept(_ toast: FeedbackToast) { plain.append(toast) }
        func kept(_ toast: FeedbackToast, originals: [String]) { offers.append((toast, originals)) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops += 1 }
        func retryWithdrawn() {}
        func refused(_ message: String) {}
    }

    private func photo(_ name: String, original: String?) -> KernelIncoming {
        var incoming = KernelIncoming(data: Data([1]), name: name, mimeType: "image/jpeg", category: .image, source: nil)
        incoming.photoAssetId = original
        return incoming
    }

    func test_mediaFromTheGallery_onceKept_offerToDeleteTheirOriginals() {
        let offers = Offers()
        let keeper = KernelBackgroundKeep(announcer: offers, sessionEnding: nil, sessionSuspending: nil, revocations: KernelRevocations())
        keeper.announce([photo("a", original: "A"), photo("b", original: "B")], rest: [], reason: "")
        XCTAssertEqual(offers.offers.map(\.originals), [["A", "B"]])
        XCTAssertEqual(offers.offers.first?.toast.message, KernelKeepCopy.kept(count: 2))
        XCTAssertEqual(offers.offers.first?.toast.actionLabel, KernelKeepCopy.deleteOriginals(2))
        XCTAssertTrue(offers.plain.isEmpty)
    }

    /// Rien ne se propose pour un média venu d'ailleurs, ni tant que tout n'est pas gardé.
    func test_nothingIsOffered_forAnotherSource_orWhenSomethingIsLeftToKeep() {
        let offers = Offers()
        let keeper = KernelBackgroundKeep(announcer: offers, sessionEnding: nil, sessionSuspending: nil, revocations: KernelRevocations())
        keeper.announce([photo("a", original: nil)], rest: [], reason: "")
        XCTAssertEqual(offers.plain.count, 1)
        let kept = photo("a", original: "A"), left = photo("b", original: "B")
        keeper.announce([kept, left], rest: [left], reason: "réseau")
        XCTAssertEqual(offers.stops, 1)
        XCTAssertTrue(offers.offers.isEmpty)
    }

    func test_theGallery_tellsTheKernelWhichOriginalsItReads() async throws {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A1", payload: .imageData(Data([0xFF, 0xD8, 0xFF, 0xE0])))], for: KernelKeptVaultTests.account)
        XCTAssertEqual(coordinator.kernelBatch?.items.map(\.photoAssetId), ["A1"])
    }

    /// G5 : Ajouter au Kernel, Favori, puis Supprimer de Photos.
    func test_theMenu_ranksTheLibraryActionsAfterTheKernel() throws {
        let cell = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaCell.swift"))
        let kernel = try XCTUnwrap(cell.range(of: "if let onKeepInKernel"))
        let library = try XCTUnwrap(cell.range(of: "if editsLibrary { libraryActions }"))
        let favorite = try XCTUnwrap(cell.range(of: "RecentMediaLibraryCopy.favorite"))
        let delete = try XCTUnwrap(cell.range(of: "RecentMediaLibraryCopy.delete"))
        XCTAssertLessThan(kernel.lowerBound, library.lowerBound)
        XCTAssertLessThan(favorite.lowerBound, delete.lowerBound, "la suppression en dernier")
    }
}
