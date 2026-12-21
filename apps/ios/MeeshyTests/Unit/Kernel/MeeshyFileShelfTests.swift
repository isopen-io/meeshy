import XCTest
@testable import Meeshy
import MeeshySDK

/// L'étagère des fichiers déjà passés par Meeshy (#23119) : un fichier téléchargé une fois se relit sur le disque
/// avant tout téléchargement, par compte ; une image déjà dans le cache des images se réutilise.
final class MeeshyFileShelfTests: XCTestCase {

    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("shelf-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func store(_ name: String) -> DiskCacheStore {
        DiskCacheStore(policy: MeeshyFileShelf.filesPolicy, baseDirectory: root.appendingPathComponent(name, isDirectory: true))
    }

    private func shelf(images: DiskCacheStore? = nil, files: DiskCacheStore? = nil) -> MeeshyFileShelf {
        MeeshyFileShelf(images: images ?? store("images"), audio: store("audio"), video: store("video"), files: files ?? store("files"))
    }

    private func file(_ text: String, name: String = "doc.pdf") throws -> URL {
        let url = root.appendingPathComponent(UUID().uuidString + "-" + name)
        try Data(text.utf8).write(to: url)
        return url
    }

    func test_keptDocument_isReadBackFromDisk_forTheSameAccount() async throws {
        let shelf = shelf()
        let downloaded = try file("contrat")
        await shelf.keep(downloaded, address: "/api/v1/attachments/a1", mimeType: "application/pdf", owner: "me")

        let copy = await shelf.localCopy(of: ["/api/v1/attachments/a1"], mimeType: "application/pdf", owner: "me")
        XCTAssertEqual(try copy.map { try String(contentsOf: $0, encoding: .utf8) }, "contrat")
        XCTAssertTrue(FileManager.default.fileExists(atPath: downloaded.path), "garder copie : le fichier téléchargé reste à son appelant")
    }

    func test_keptDocument_isNeverServedToAnotherAccount_norWithoutAccount() async throws {
        let shelf = shelf()
        await shelf.keep(try file("contrat"), address: "/a/1", mimeType: "application/pdf", owner: "alice")

        let forBob = await shelf.localCopy(of: ["/a/1"], mimeType: "application/pdf", owner: "bob")
        XCTAssertNil(forBob)
        await shelf.keep(try file("x"), address: "/a/2", mimeType: "application/pdf", owner: nil)
        let anonymous = await shelf.localCopy(of: ["/a/2"], mimeType: "application/pdf", owner: nil)
        XCTAssertNil(anonymous, "sans compte, rien ne se garde ni ne se sert")
    }

    func test_imageAlreadyInTheImageCache_isReused_withoutDownload() async throws {
        let images = store("images")
        await images.seed(copyingLocalFile: try file("pixels", name: "p.jpg"), for: "https://gate.meeshy.me/api/v1/attachments/file/p.jpg")
        let shelf = shelf(images: images)

        let copy = await shelf.localCopy(of: ["/api/v1/attachments/p", "https://gate.meeshy.me/api/v1/attachments/file/p.jpg"],
                                         mimeType: "image/jpeg", owner: "me")
        XCTAssertEqual(try copy.map { try String(contentsOf: $0, encoding: .utf8) }, "pixels")
    }

    func test_nothingCached_answersNil() async {
        let copy = await shelf().localCopy(of: ["/a/none"], mimeType: "audio/mpeg", owner: "me")
        XCTAssertNil(copy)
    }

    func test_handOver_copiesTheCachedFileUnderItsOriginalName_andLeavesTheCacheIntact() async throws {
        let shelf = shelf()
        await shelf.keep(try file("contrat"), address: "/a/1", mimeType: "application/pdf", owner: "me")
        let folder = root.appendingPathComponent("out", isDirectory: true)

        let copy = await shelf.handOver(["/a/1"], mimeType: "application/pdf", owner: "me",
                                        to: folder.appendingPathComponent("Contrat.pdf"))
        let handed = try XCTUnwrap(copy)
        XCTAssertEqual(handed.lastPathComponent, "Contrat.pdf")
        let again = await shelf.localCopy(of: ["/a/1"], mimeType: "application/pdf", owner: "me")
        XCTAssertNotNil(again, "remettre une copie ne vide pas le cache")
    }

    func test_handOver_refusesADestinationThatLeavesItsFolder_andDeletesNothing() async throws {
        let shelf = shelf()
        await shelf.keep(try file("contrat"), address: "/a/1", mimeType: "application/pdf", owner: "me")
        let folder = root.appendingPathComponent("out", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let neighbour = root.appendingPathComponent("voisin.txt")
        try Data("reste".utf8).write(to: neighbour)

        for name in ["..", ".", ""] {
            let copy = await shelf.handOver(["/a/1"], mimeType: "application/pdf", owner: "me",
                                            to: folder.appendingPathComponent(name))
            XCTAssertNil(copy, "« \(name) » ne désigne pas un fichier du dossier remis")
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: neighbour.path), "rien hors du dossier remis ne s'efface")
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.path))
    }

    func test_sourceFileName_isReducedToALeaf_neverAPath() {
        XCTAssertEqual(ComposerFileCopier.safeName("../../Library/x.pdf"), "x.pdf")
        XCTAssertEqual(ComposerFileCopier.safeName(".."), "fichier")
    }

    func test_purgeKept_forgetsEveryKeptDocument() async throws {
        let shelf = shelf()
        await shelf.keep(try file("contrat"), address: "/a/1", mimeType: "application/pdf", owner: "me")

        await shelf.purgeKept()

        let copy = await shelf.localCopy(of: ["/a/1"], mimeType: "application/pdf", owner: "me")
        XCTAssertNil(copy, "un document gardé ne survit pas à la déconnexion")
    }
}
