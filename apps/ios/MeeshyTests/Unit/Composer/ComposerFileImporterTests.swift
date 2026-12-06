import XCTest
@testable import Meeshy

/// Un fichier remis par la feuille Sources vit dans NOTRE bac à sable : il n'a pas de portée de sécurité,
/// et l'import doit pourtant le joindre (#22102).
@MainActor
final class ComposerFileImporterTests: XCTestCase {

    private func writeLooseFile(named name: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-\(name)")
        try Data("contenu".utf8).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func importCopies(_ urls: [URL]) -> (copies: [ImportedFileCopy], importedAny: Bool) {
        var copies: [ImportedFileCopy] = []
        let importedAny = ComposerFileImporter.importFiles(urls) { copies.append($0) }
        copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }
        return (copies, importedAny)
    }

    func test_importFiles_fileWithoutSecurityScope_isImported() throws {
        let source = try writeLooseFile(named: "note.txt")

        let result = importCopies([source])

        XCTAssertTrue(result.importedAny)
        XCTAssertEqual(result.copies.count, 1)
        let copy = try XCTUnwrap(result.copies.first)
        XCTAssertEqual(copy.fileName, source.lastPathComponent)
        XCTAssertEqual(copy.fileSize, 7)
        XCTAssertTrue(FileManager.default.fileExists(atPath: copy.tempURL.path))
    }

    func test_importFiles_sourcesSheetFile_isRemovedAfterCopy() throws {
        let source = try XCTUnwrap(SourceFiles.write(Data("scène".utf8), name: "scene.jpg"))

        let result = importCopies([source])

        XCTAssertTrue(result.importedAny)
        XCTAssertEqual(result.copies.count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.deletingLastPathComponent().path))
    }

    func test_importFiles_sourcesSheetFile_keepsItsOriginalName() throws {
        let source = try XCTUnwrap(SourceFiles.write(Data("scène".utf8), name: "vacances.jpg"))

        let result = importCopies([source])

        XCTAssertEqual(result.copies.first?.fileName, "vacances.jpg")
    }

    func test_importFiles_fileOutsideSourcesSheet_isKept() throws {
        let source = try writeLooseFile(named: "garde.pdf")

        _ = importCopies([source])

        XCTAssertTrue(FileManager.default.fileExists(atPath: source.path))
    }
}
