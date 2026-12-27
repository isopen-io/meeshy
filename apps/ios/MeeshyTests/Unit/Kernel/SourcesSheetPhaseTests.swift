import XCTest
@testable import Meeshy
import MeeshySDK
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

    /// #22601 — un serveur sans la route : relancer n'aboutirait jamais.
    func test_absentRoute_neverOffersToRetry() throws {
        let absent = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.absent)))
        XCTAssertEqual(absent.primary, .browseFiles)
        XCTAssertNil(absent.secondary)
    }

    /// La pellicule a sa porte dans le (+) : la feuille n'en a plus (#22001), le vide ne mène qu'aux Fichiers.
    func test_emptyResult_leadsToFilesOnly() throws {
        let empty = try XCTUnwrap(block(SourcesBlockPlan.resolve(phase: SourcesPhase<Int>.loaded([]))))
        XCTAssertEqual(empty.kind, .empty)
        XCTAssertEqual(empty.primary, .browseFiles)
        XCTAssertNil(empty.secondary)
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

    func test_aFailedNewSearch_neverShowsThePreviousSearchResults() {
        XCTAssertEqual(SourcesPhase.loaded([1, 2]).failing(isOffline: false, keepsServed: false), .failed(isOffline: false))
        XCTAssertEqual(SourcesPhase.loaded([1, 2]).failing(isOffline: false, keepsServed: true), .loaded([1, 2]))
    }

    func test_everyBlockTheLawCanRender_isAcceptedByTheRecipe() {
        let phases: [SourcesPhase<Int>] = [.loading, .loaded([]), .loaded([1]), .failed(isOffline: true), .failed(isOffline: false), .absent]
        let queries: [String?] = [nil, "", "facture"]
        for phase in phases {
            for query in queries {
                guard case .block(let block) = SourcesBlockPlan.resolve(phase: phase, query: query) else { continue }
                XCTAssertNotNil(recipe(of: block), "\(phase) · \(String(describing: query))")
            }
        }
    }
}

/// La recherche de fichiers des conversations décodait un TABLEAU alors que la passerelle sert `{ attachments: [...] }` :
/// l'erreur était avalée et l'onglet restait vide quoi qu'on cherche (constaté sur staging le 2026-12-06).
final class ConversationSourceSearchDecodingTests: XCTestCase {

    func test_theGatewayPage_decodesItsAttachments() throws {
        let json = Data("""
        {"success":true,"data":{"attachments":[{"id":"6b142be8ac4c00d205805659","fileName":"0f97.m4a","mimeType":"audio/mp4",
        "fileSize":15264,"fileUrl":"2026/12/x/0f97.m4a","thumbnailUrl":null,"originalName":"v.m4a"}]},
        "pagination":{"limit":50,"hasMore":false,"nextCursor":null}}
        """.utf8)
        let response = try JSONDecoder().decode(APIResponse<ConversationSourceView.Page>.self, from: json)
        XCTAssertEqual(response.data.attachments.map(\.id), ["6b142be8ac4c00d205805659"])
        XCTAssertEqual(response.data.attachments.first?.originalName, "v.m4a")
    }

    /// L'adresse nue `/attachments/file/<clé>` rend 404 pour un fichier scellé au repos (#13100) : mesuré sur staging le
    /// 2026-12-06, les huit « m4a » trouvés y répondaient 404, et 200 par identifiant. Joindre un résultat passe donc
    /// par l'identifiant, que la passerelle juge puis déchiffre.
    func test_aResult_isFetchedByItsIdentifier_neverByItsBareKey() throws {
        let json = Data(#"{"id":"6b13e8df85dcfd0afcbc3f31","mimeType":"audio/mp4","fileUrl":"2026/12/u/1b34.m4a","thumbnailUrl":null,"originalName":"reunion-equipe.m4a"}"#.utf8)
        let item = try JSONDecoder().decode(ConversationSourceView.Item.self, from: json)
        XCTAssertEqual(item.fileAddress, "/api/v1/attachments/6b13e8df85dcfd0afcbc3f31")
    }
}

/// Une requête annulée (frappe suivante, changement d'onglet) n'est pas une panne : APIClient la rend en
/// `MeeshyError.network(.noConnection)`, et « Pas de connexion » clignotait ou remplaçait un vide légitime (#22098).
@MainActor
final class SourcesFetchOutcomeTests: XCTestCase {

    func test_aCancelledRequest_writesNothing_evenWhenTheTransportCallsItOffline() async {
        let started = expectation(description: "requête en vol")
        let task = Task { () -> SourcesPhase<Int>? in
            await SourcesFetch.outcome(previous: .loading, keepsServed: true) { () async throws -> [Int] in
                started.fulfill()
                while !Task.isCancelled { await Task.yield() }
                throw MeeshyError.network(.noConnection)
            }
        }
        await fulfillment(of: [started], timeout: 2)
        task.cancel()
        let written = await task.value
        XCTAssertNil(written)
    }

    func test_aCancelledRequest_thatStillSucceeds_writesNothing() async {
        let started = expectation(description: "requête en vol")
        let task = Task { () -> SourcesPhase<Int>? in
            await SourcesFetch.outcome(previous: .loading, keepsServed: true) { () async throws -> [Int] in
                started.fulfill()
                while !Task.isCancelled { await Task.yield() }
                return [7]
            }
        }
        await fulfillment(of: [started], timeout: 2)
        task.cancel()
        let written = await task.value
        XCTAssertNil(written)
    }

    func test_aLiveFailure_isOfflineOnlyWhenTheNetworkIsGone() async {
        let offline = await SourcesFetch.outcome(previous: SourcesPhase<Int>.loading, keepsServed: true) { () async throws -> [Int] in
            throw URLError(.notConnectedToInternet)
        }
        XCTAssertEqual(offline, .failed(isOffline: true))
        let down = await SourcesFetch.outcome(previous: SourcesPhase<Int>.loading, keepsServed: true) { () async throws -> [Int] in
            throw MeeshyError.network(.serverUnreachable)
        }
        XCTAssertEqual(down, .failed(isOffline: false))
    }

    func test_aLiveSuccess_isServed_evenEmpty() async {
        let empty = await SourcesFetch.outcome(previous: SourcesPhase<Int>.loading, keepsServed: true) { () async throws -> [Int] in [] }
        XCTAssertEqual(empty, .loaded([]))
    }

    func test_aFailureOfAnotherRequest_dropsTheServedItems() async {
        let next = await SourcesFetch.outcome(previous: SourcesPhase.loaded([1]), keepsServed: false) { () async throws -> [Int] in
            throw URLError(.badServerResponse)
        }
        XCTAssertEqual(next, .failed(isOffline: false))
    }
}

/// Joindre un résultat téléchargé : une page d'erreur du serveur n'est jamais remise comme le fichier choisi.
final class SourceFilesDownloadTests: XCTestCase {

    private func response(_ status: Int) -> URLResponse {
        HTTPURLResponse(url: URL(string: "https://example.invalid/f")!, statusCode: status, httpVersion: nil, headerFields: nil)!
    }

    func test_onlyASuccessfulAnswer_isAFile() {
        XCTAssertTrue(SourceFiles.isServed(response(200)))
        XCTAssertTrue(SourceFiles.isServed(response(206)))
        XCTAssertFalse(SourceFiles.isServed(response(404)))
        XCTAssertFalse(SourceFiles.isServed(response(401)))
        XCTAssertFalse(SourceFiles.isServed(response(500)))
        XCTAssertFalse(SourceFiles.isServed(URLResponse(url: URL(string: "https://example.invalid/f")!, mimeType: nil,
                                                        expectedContentLength: 0, textEncodingName: nil)))
    }
}

/// Joindre un média distant depuis la feuille Sources (#22116) : la tuile dit qu'elle télécharge et combien, un seul
/// téléchargement à la fois, et un échec se dit sans jamais remettre de pièce.
final class SourcesJoinTests: XCTestCase {

    private let file = URL(fileURLWithPath: "/tmp/sources/x/photo.jpg")

    func test_aTile_goesFromIdleToDownloading_thenDone_andHandsItsPiece() throws {
        let downloading = try XCTUnwrap(SourcesJoin.idle.starting("a"))
        XCTAssertEqual(downloading, .downloading(id: "a", fraction: nil))
        XCTAssertTrue(downloading.isDownloading("a"))
        XCTAssertFalse(downloading.isDownloading("b"))
        let end = downloading.finishing("a", with: file)
        XCTAssertEqual(end.join, .done(id: "a"))
        XCTAssertEqual(end.pieces, [file])
    }

    func test_aFailure_isSaid_andNeverHandsAPiece() throws {
        let downloading = try XCTUnwrap(SourcesJoin.idle.starting("a"))
        let end = downloading.finishing("a", with: nil)
        XCTAssertEqual(end.join, .failed(id: "a"))
        XCTAssertTrue(end.join.announcesFailure)
        XCTAssertEqual(end.pieces, [])
    }

    func test_oneDownloadAtATime() throws {
        let downloading = try XCTUnwrap(SourcesJoin.idle.starting("a"))
        XCTAssertNil(downloading.starting("b"))
        XCTAssertTrue(downloading.isBusy)
        XCTAssertFalse(SourcesJoin.failed(id: "a").isBusy)
        XCTAssertNotNil(SourcesJoin.failed(id: "a").starting("a"), "un échec se retente")
        XCTAssertNotNil(SourcesJoin.done(id: "a").starting("b"))
    }

    func test_progress_advancesOnlyTheTileThatDownloads() throws {
        let downloading = try XCTUnwrap(SourcesJoin.idle.starting("a"))
        XCTAssertEqual(downloading.progressing("a", 0.42), .downloading(id: "a", fraction: 0.42))
        XCTAssertEqual(downloading.progressing("a", 0.42).fraction, 0.42)
        XCTAssertEqual(downloading.progressing("a", 1.7).fraction, 1)
        XCTAssertEqual(downloading.progressing("b", 0.5), downloading, "un écho d'un autre téléchargement n'écrit rien")
        XCTAssertEqual(SourcesJoin.failed(id: "a").progressing("a", 0.9), .failed(id: "a"), "un écho tardif ne ranime pas un échec")
    }

    func test_aLateEnd_ofAnotherTile_handsNothing() {
        let end = SourcesJoin.downloading(id: "b", fraction: nil).finishing("a", with: file)
        XCTAssertEqual(end.join, .downloading(id: "b", fraction: nil))
        XCTAssertEqual(end.pieces, [])
    }
}
