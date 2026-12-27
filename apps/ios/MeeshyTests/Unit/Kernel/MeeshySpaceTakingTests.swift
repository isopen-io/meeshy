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

    private func mark(_ postId: String) -> KernelPublicationMark {
        KernelPublicationMark(postId: postId, type: "STORY", author: "awa", excerpt: nil)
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
        XCTAssertEqual(MeeshySpaceTaking().exits(offersKernel: true, keepsLinks: true), [])
    }

    func test_exits_oneStoryPhoto_offersTheFourDestinations() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", mark: mark("p1"))
        taking.take([try file(.scene("a"), name: "a.jpg")])
        XCTAssertEqual(taking.exits(offersKernel: true, keepsLinks: true), [.send, .publish, .keep, .save])
        XCTAssertEqual(taking.keep, .link(mark("p1")), "le lien de la story, jamais une copie (#26059)")
    }

    /// `nil` nomme l'utilisateur connecté ; « "" » ne nomme personne.
    func test_saveRequest_copyOfAnotherOnesStory_isNotSignedWithMyName() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", mark: KernelPublicationMark(postId: "p1", type: "STORY", author: "", excerpt: nil))
        taking.note("scene.b", mark: mark("p2"))
        taking.take([try file(.scene("a"), name: "a.jpg"), try file(.scene("b"), name: "b.jpg")])
        XCTAssertEqual(taking.pieces.map(\.saveRequest.authorUsername), ["", nil])
    }

    func test_exits_withoutAKernel_orAGatewayThatKeepsLinks_dropsKeep() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", mark: mark("p1"))
        taking.take([try file(.scene("a"), name: "a.jpg")])
        XCTAssertFalse(taking.exits(offersKernel: false, keepsLinks: true).contains(.keep))
        XCTAssertFalse(taking.exits(offersKernel: true, keepsLinks: false).contains(.keep))
    }

    /// Deux médias d'une même publication : un seul lien.
    func test_keep_severalScenesOfOnePublication_isItsLink() throws {
        let taking = MeeshySpaceTaking()
        taking.note("scene.a", mark: mark("p1"))
        taking.note("scene.b", mark: mark("p1"))
        taking.take([try file(.scene("a"), name: "a.jpg"), try file(.scene("b"), name: "b.jpg")])
        XCTAssertEqual(taking.keep, .link(mark("p1")))
    }

    /// Deux publications, une scène mêlée à un média de conversation, ou une scène sans publication connue : rien ne se garde.
    func test_exits_aSelectionThatIsNeitherOneLinkNorFiles_dropsKeep() throws {
        let selections: [(what: String, keys: [SourcePieceKey])] = [
            ("deux publications", [.scene("a"), .scene("b")]),
            ("mélange", [.scene("a"), .attachment("c")]),
            ("mélange inversé", [.attachment("c"), .scene("a")]),
            ("publication inconnue", [.scene("x")])
        ]
        for selection in selections {
            let taking = MeeshySpaceTaking()
            taking.note("scene.a", mark: mark("p1"))
            taking.note("scene.b", mark: mark("p2"))
            for key in selection.keys { taking.take([try file(key, name: "photo.jpg")]) }
            XCTAssertNil(taking.keep, selection.what)
            XCTAssertFalse(taking.exits(offersKernel: true, keepsLinks: true).contains(.keep), selection.what)
        }
    }

    func test_exits_severalPieces_dropsPublish_theStudioSeedsOneMedia() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.attachment("a"), name: "a.jpg"), try file(.attachment("b"), name: "b.mp4")])
        XCTAssertEqual(taking.exits(offersKernel: true, keepsLinks: false), [.send, .keep, .save])
        guard case .files(let requests) = taking.keep else { return XCTFail("un média de conversation se garde en fichier") }
        XCTAssertEqual(requests.count, 2)
    }

    /// #22950 — ce que la tuile disait d'un média de conversation suit son fichier.
    func test_keep_aConversationMedia_carriesItsAuthorAndDate() throws {
        let taking = MeeshySpaceTaking()
        let provenance = KernelProvenance(author: "Awa", date: Date(timeIntervalSince1970: 1_000))
        taking.note("attachment.a", provenance: provenance)
        taking.take([try file(.attachment("a"), name: "a.jpg"), try file(.attachment("b"), name: "b.jpg")])
        guard case .files(let requests) = taking.keep else { return XCTFail("un média de conversation se garde en fichier") }
        XCTAssertEqual(requests.map(\.provenance), [provenance, nil])
    }

    func test_exits_severalSounds_dropsSave_theAlbumTakesNone() throws {
        let taking = MeeshySpaceTaking()
        taking.take([try file(.attachment("a"), name: "a.mp3"), try file(.attachment("b"), name: "b.mp3")])
        XCTAssertFalse(taking.exits(offersKernel: true, keepsLinks: true).contains(.save))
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
