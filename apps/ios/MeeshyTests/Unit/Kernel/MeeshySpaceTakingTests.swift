import XCTest
@testable import Meeshy
import MeeshySDK

/// **L'espace Meeshy en plein écran** (planche K4, #22820) : une sélection numérotée finit par Envoyer, Publier,
/// Garder ou Enregistrer ; une destination qui ne peut pas l'emporter est absente.
@MainActor
final class MeeshySpaceTakingTests: XCTestCase {
    private var folders: [URL] = []

    override func tearDown() async throws {
        folders.forEach { SourceFiles.discard($0) }
        folders = []
    }

    /// Un fichier tel qu'une tuile le remet : sa clé voyage dans le nom de son dossier.
    private func file(_ key: SourcePieceKey, name: String) throws -> URL {
        let raw = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("octets".utf8).write(to: raw)
        let url = try XCTUnwrap(SourceFiles.move(raw, name: name, key: key.rawValue))
        folders.append(url)
        return url
    }

    private func keepRequest(_ id: String) -> MediaSaveRequest {
        MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "/f/\(id)")
    }

    func test_take_numbersThePiecesInTheOrderOfTheTouches() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.scene("b"), name: "b.jpg")])
        taking.take([try file(.attachment("a"), name: "a.mp4")])
        XCTAssertEqual(taking.attached, ["scene.b", "attachment.a"])
        XCTAssertTrue(taking.isChoosing, "toucher un média commence la sélection")
        taking.remove("scene.b")
        XCTAssertEqual(SourcesTileTap.number(of: "attachment.a", attached: taking.attached), 1)
    }

    func test_exits_emptySelection_offersNothing() {
        XCTAssertEqual(MeeshySpaceTaking().exits(offersKernel: true), [])
    }

    func test_exits_oneStoryPhoto_offersTheFourDestinations() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", keep: keepRequest("a"))
        taking.take([try file(.scene("a"), name: "a.jpg")])
        XCTAssertEqual(taking.exits(offersKernel: true), [.send, .publish, .keep, .save])
        XCTAssertEqual(taking.keepRequests.map(\.remoteURLString), ["/f/a"])
        XCTAssertEqual(taking.keepSource, .publication)
    }

    func test_exits_withoutAKernel_dropsKeep() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", keep: keepRequest("a"))
        taking.take([try file(.scene("a"), name: "a.jpg")])
        XCTAssertFalse(taking.exits(offersKernel: false).contains(.keep))
    }

    /// La copie de la story d'un autre n'entre pas au Kernel, même parmi d'autres médias.
    func test_exits_aSceneTheKernelRefuses_dropsKeepForTheWholeSelection() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", keep: keepRequest("a"))
        taking.note("scene.b", keep: nil)
        taking.take([try file(.scene("a"), name: "a.jpg"), try file(.scene("b"), name: "b.jpg")])
        XCTAssertFalse(taking.exits(offersKernel: true).contains(.keep))
    }

    func test_exits_severalPieces_dropsPublish_theStudioSeedsOneMedia() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.attachment("a"), name: "a.jpg"), try file(.attachment("b"), name: "b.mp4")])
        XCTAssertEqual(taking.exits(offersKernel: true), [.send, .keep, .save])
        XCTAssertEqual(taking.keepSource, .conversation)
        XCTAssertEqual(taking.keepRequests.count, 2)
    }

    func test_exits_severalSounds_dropsSave_theAlbumTakesNone() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.attachment("a"), name: "a.mp3"), try file(.attachment("b"), name: "b.mp3")])
        XCTAssertFalse(taking.exits(offersKernel: true).contains(.save))
    }

    func test_incoming_carriesEachFileWithItsNameAndSize() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.scene("a"), name: "plage.jpg")])
        let media = try XCTUnwrap(taking.incoming.media.first)
        XCTAssertEqual(media.originalName, "plage.jpg")
        XCTAssertEqual(media.mimeType, "image/jpeg")
        XCTAssertEqual(media.bytes, 6)
    }

    func test_cancel_erasesTheFiles_unlessAnExitStillReadsThem() throws {
        var erased: [URL] = []
        let taking = MeeshySpaceTaking(discard: { erased.append($0) })
        let first = try file(.scene("a"), name: "a.jpg")
        taking.take([first])
        taking.cancel()
        XCTAssertEqual(erased, [first])
        XCTAssertFalse(taking.isChoosing)
        taking.take([try file(.scene("b"), name: "b.jpg")])
        taking.handOver()
        taking.cancel()
        XCTAssertEqual(erased, [first], "un envoi en cours lit encore le fichier")
    }

    func test_filters_areThoseOfThePlanche_andFollowTheServer() {
        XCTAssertEqual(MeeshySpaceScreen.filters(mediaLibrary: .served), [.scenes, .stories, .posts, .media, .audios])
        XCTAssertEqual(MeeshySpaceScreen.filters(mediaLibrary: .absent), [.media, .audios])
    }
}
