import XCTest
@testable import Meeshy
import MeeshyUI

/// La feuille Sources (#22098) : un chargement, une erreur qui se rattrape, un vide qui mène aux Fichiers — et
/// jamais un bloc d'état que la recette refuserait (le crash de l'ajout d'un fichier).
final class SourcesSheetPhaseTests: XCTestCase {

    private func recipe(of block: SourcesBlock) -> MeeshyStateBlockRecipe? {
        MeeshyStateBlockRecipe.resolve(
            kind: block.kind, size: block.size, hasPrimary: true, hasSecondary: block.secondary != nil,
            hasMessage: false, isPending: false, isOverContent: false, isDark: false, reduceTransparency: false)
    }

    private func block(_ plan: SourcesBlockPlan, file: StaticString = #filePath, line: UInt = #line) -> SourcesBlock? {
        guard case .block(let block) = plan else {
            XCTFail("un bloc d'état était attendu, reçu \(plan)", file: file, line: line)
            return nil
        }
        return block
    }

    func test_initialPhase_isLoading_neverEmpty() {
        XCTAssertEqual(SourcesPhase<Int>.initial, .loading)
        XCTAssertEqual(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.initial), .skeleton)
    }

    func test_failure_rendsErrorWithRetry() throws {
        let failed = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.failed(isOffline: false))))
        XCTAssertEqual(failed.kind, .error)
        XCTAssertEqual(failed.primary, .retry)
        XCTAssertNotNil(recipe(of: failed))
    }

    func test_offlineFailure_rendsOfflineWithRetry() throws {
        let offline = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.failed(isOffline: true))))
        XCTAssertEqual(offline.kind, .offline)
        XCTAssertEqual(offline.primary, .retry)
        XCTAssertNotNil(recipe(of: offline))
    }

    func test_emptyResult_leadsToFiles_thenCameraRoll() throws {
        let empty = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.loaded([]))))
        XCTAssertEqual(empty.kind, .empty)
        XCTAssertEqual(empty.primary, .browseFiles)
        XCTAssertEqual(empty.secondary, .cameraRoll)
        XCTAssertNotNil(recipe(of: empty))
    }

    func test_servedItems_areContent() {
        XCTAssertEqual(SourcesBlockPlan.resolve(phase: SourcesPhase.loaded([1, 2])), .content)
    }

    func test_searchNotStarted_invitesCompactlyToFiles() throws {
        let invite = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.loaded([]), query: "  ")))
        XCTAssertEqual(invite.size, .compact)
        XCTAssertEqual(invite.primary, .browseFiles)
        XCTAssertNotNil(recipe(of: invite))
    }

    func test_searchWithoutResult_isEmptyWithTheSameExit() throws {
        let empty = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.loaded([]), query: "facture")))
        XCTAssertEqual(empty.kind, .empty)
        XCTAssertEqual(empty.primary, .browseFiles)
        XCTAssertNotNil(recipe(of: empty))
    }

    func test_searchFailure_rendsErrorWithRetry() throws {
        let failed = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.failed(isOffline: false), query: "facture")))
        XCTAssertEqual(failed.kind, .error)
        XCTAssertEqual(failed.primary, .retry)
    }

    func test_searchInFlight_isSkeleton() {
        XCTAssertEqual(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.loading, query: "facture"), .skeleton)
    }

    func test_failure_keepsItemsAlreadyServed() {
        XCTAssertEqual(SourcesPhase.loaded([1, 2]).failing(isOffline: true), .loaded([1, 2]))
        XCTAssertEqual(SourcesPhase<Int>.loaded([]).failing(isOffline: true), .failed(isOffline: true))
        XCTAssertEqual(SourcesPhase<Int>.loading.failing(isOffline: false), .failed(isOffline: false))
    }

    func test_everyBlockTheLawCanRender_isAcceptedByTheRecipe() {
        let phases: [SourcesPhase<Int>] = [.loading, .loaded([]), .loaded([1]), .failed(isOffline: true), .failed(isOffline: false)]
        let queries: [String?] = [nil, "", "facture"]
        for phase in phases {
            for query in queries {
                guard case .block(let block) = SourcesBlockPlan.resolve(phase: phase, query: query) else { continue }
                XCTAssertNotNil(recipe(of: block), "\(phase) · \(String(describing: query))")
            }
        }
    }
}
