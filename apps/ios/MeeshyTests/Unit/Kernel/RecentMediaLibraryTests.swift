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
