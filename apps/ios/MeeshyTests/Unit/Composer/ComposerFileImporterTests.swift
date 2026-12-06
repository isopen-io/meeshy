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
        let report = ComposerFileImporter.importFiles(urls)
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }
        return (report.copies, !report.copies.isEmpty)
    }

    /// Un fichier CREUX : sa taille déclarée dépasse le plafond sans occuper le disque.
    private func writeSparseFile(named name: String, byteCount: UInt64) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-\(name)")
        XCTAssertTrue(FileManager.default.createFile(atPath: url.path, contents: nil))
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: byteCount)
        try handle.close()
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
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

    // MARK: - #22103 : un fichier trop lourd est refusé avant toute copie

    func test_importFiles_fileBeyondItsCeiling_isRefusedByName_andNotCopied() throws {
        let source = try writeSparseFile(named: "archive.pdf", byteCount: 501 * 1024 * 1024)

        let report = ComposerFileImporter.importFiles([source])

        XCTAssertTrue(report.copies.isEmpty)
        XCTAssertEqual(report.issues, [.tooLarge(fileName: source.lastPathComponent, maxMB: 500)])
    }

    func test_importFiles_mixedSelection_keepsTheFileUnderItsCeiling() throws {
        let heavy = try writeSparseFile(named: "photo.jpg", byteCount: 101 * 1024 * 1024)
        let light = try writeLooseFile(named: "recette.pdf")

        let result = ComposerFileImporter.importFiles([heavy, light])
        result.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        XCTAssertEqual(result.copies.map(\.fileName), [light.lastPathComponent])
        XCTAssertEqual(result.issues, [.tooLarge(fileName: heavy.lastPathComponent, maxMB: 100)])
    }

    func test_importFiles_missingFile_isReportedUnreadable() {
        let ghost = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-absent.pdf")

        let report = ComposerFileImporter.importFiles([ghost])

        XCTAssertTrue(report.copies.isEmpty)
        XCTAssertEqual(report.issues, [.unreadable(fileName: ghost.lastPathComponent)])
    }

    func test_importFilesInBackground_returnsTheSameReport() async throws {
        let source = try writeLooseFile(named: "dossier.pdf")

        let report = await ComposerFileImporter.importFilesInBackground([source])
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        XCTAssertEqual(report.copies.map(\.fileName), [source.lastPathComponent])
        XCTAssertTrue(report.issues.isEmpty)
    }

    func test_issueMessage_namesTheFile_inAnyLanguage() {
        let tooLarge = FileImportIssue.tooLarge(fileName: "archive.pdf", maxMB: 500)
        let unreadable = FileImportIssue.unreadable(fileName: "scan.pdf")

        XCTAssertTrue(tooLarge.message.contains("archive.pdf"))
        XCTAssertTrue(unreadable.message.contains("scan.pdf"))
        XCTAssertFalse(tooLarge.title.isEmpty)
        XCTAssertNotEqual(tooLarge.title, unreadable.title)
    }
}
