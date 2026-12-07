import XCTest
import MeeshySDK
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
        let source = try XCTUnwrap(SourceFiles.move(try writeLooseFile(named: "scene.jpg"), name: "scene.jpg"))

        let result = importCopies([source])

        XCTAssertTrue(result.importedAny)
        XCTAssertEqual(result.copies.count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.deletingLastPathComponent().path))
    }

    func test_importFiles_sourcesSheetFile_keepsItsOriginalName() throws {
        let source = try XCTUnwrap(SourceFiles.move(try writeLooseFile(named: "vacances.jpg"), name: "vacances.jpg"))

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

    func test_importFilesInBackground_copiesOffTheMainThread() async throws {
        let source = try writeLooseFile(named: "lourd.mov")
        let probe = MainThreadProbe()

        let report = await ComposerFileImporter.importFilesInBackground([source]) { urls in
            probe.record(Thread.isMainThread)
            return ComposerFileImporter.importFiles(urls)
        }
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        XCTAssertEqual(probe.observations, [false])
    }

    // MARK: - La conversation partie pendant la copie ne garde rien en tmp

    func test_settle_whenTheConversationLeftDuringTheCopy_removesTheCopies() throws {
        let report = ComposerFileImporter.importFiles([try writeLooseFile(named: "film.mp4")])
        let copy = try XCTUnwrap(report.copies.first)

        let settled = ComposerFileImporter.settle(report, isCancelled: true)

        XCTAssertNil(settled)
        XCTAssertFalse(FileManager.default.fileExists(atPath: copy.tempURL.path))
    }

    func test_settle_whenTheConversationIsStillThere_handsTheCopiesOver() throws {
        let report = ComposerFileImporter.importFiles([try writeLooseFile(named: "film.mp4")])
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        let settled = ComposerFileImporter.settle(report, isCancelled: false)

        XCTAssertEqual(settled?.copies.map(\.tempURL), report.copies.map(\.tempURL))
        XCTAssertTrue(report.copies.allSatisfy { FileManager.default.fileExists(atPath: $0.tempURL.path) })
    }

    // MARK: - Le refus se dit dans les sept langues du catalogue

    private static let catalogLanguages = ["fr", "en", "es", "de", "it", "pt-BR", "ar"]

    private func bundle(for language: String) throws -> Bundle {
        let path = try XCTUnwrap(
            Bundle.main.path(forResource: language, ofType: "lproj"),
            "localisation « \(language) » absente du bundle"
        )
        return try XCTUnwrap(Bundle(path: path))
    }

    func test_issueMessage_namesTheFileAndTheCeiling_inEachCatalogLanguage() throws {
        let tooLarge = FileImportIssue.tooLarge(fileName: "archive.pdf", maxMB: 500)
        let unreadable = FileImportIssue.unreadable(fileName: "scan.pdf")
        let pickerFailed = FileImportIssue.unreadable(fileName: nil)

        for language in Self.catalogLanguages {
            let bundle = try bundle(for: language)
            let locale = Locale(identifier: language)
            let tooLargeMessage = tooLarge.message(bundle: bundle, locale: locale)
            XCTAssertTrue(tooLargeMessage.contains("archive.pdf"), language)
            XCTAssertTrue(tooLargeMessage.contains(500.formatted(.number.locale(locale))), language)
            XCTAssertTrue(unreadable.message(bundle: bundle, locale: locale).contains("scan.pdf"), language)
            XCTAssertFalse(pickerFailed.message(bundle: bundle, locale: locale).isEmpty, language)
            XCTAssertNotEqual(tooLarge.title(bundle: bundle), unreadable.title(bundle: bundle), language)
            XCTAssertFalse(tooLargeMessage.contains("%"), language)
        }
    }

    // MARK: - « Choisir un autre fichier » repasse par la porte Fichier

    func test_chooseAnotherFile_forAnAccount_opensTheSystemPicker() {
        var state = ConversationComposerState()
        state.fileImportIssue = .unreadable(fileName: "scan.pdf")

        state.chooseAnotherFile()
        state.alertHasLeft(allowance: .unrestricted)

        XCTAssertNil(state.fileImportIssue)
        XCTAssertTrue(state.showFilePicker)
        XCTAssertFalse(state.showGuestAttachmentSheet)
    }

    /// Recette du 2026-12-06 : le sélecteur demandé PENDANT la fermeture de
    /// l'alerte était créé puis retiré par UIKit (« our presentation was
    /// delayed, and we were never presented »). La porte attend l'alerte.
    func test_chooseAnotherFile_waitsForTheAlertToLeave_beforeOpeningTheDoor() {
        var state = ConversationComposerState()
        state.fileImportIssue = .tooLarge(fileName: "archive.pdf", maxMB: 500)

        state.chooseAnotherFile()

        XCTAssertNil(state.fileImportIssue)
        XCTAssertFalse(state.showFilePicker, "le sélecteur ne se présente pas sous une alerte qui se ferme")
        XCTAssertTrue(state.fileDoorAfterAlert)
    }

    func test_cancel_closesTheAlert_andRetainsNoDoor() {
        var state = ConversationComposerState()
        state.fileImportIssue = .tooLarge(fileName: "archive.pdf", maxMB: 500)

        state.dismissFileImportIssue()
        state.alertHasLeft(allowance: .unrestricted)

        XCTAssertNil(state.fileImportIssue)
        XCTAssertFalse(state.fileDoorAfterAlert)
        XCTAssertFalse(state.showFilePicker)
    }

    func test_alertHasLeft_withoutAPendingDoor_opensNothing() {
        var state = ConversationComposerState()

        state.alertHasLeft(allowance: .unrestricted)

        XCTAssertFalse(state.showFilePicker)
        XCTAssertFalse(state.showGuestAttachmentSheet)
    }

    func test_alertHasLeft_opensTheDoorOnce() {
        var state = ConversationComposerState()
        state.chooseAnotherFile()
        state.alertHasLeft(allowance: .unrestricted)
        state.showFilePicker = false

        state.alertHasLeft(allowance: .unrestricted)

        XCTAssertFalse(state.fileDoorAfterAlert)
        XCTAssertFalse(state.showFilePicker)
    }

    func test_chooseAnotherFile_forARestrictedGuest_reopensTheScreeningSheet_neverTheUnfilteredPicker() {
        for allowance in [GuestAttachmentAllowance(kinds: [.image]), GuestAttachmentAllowance.closed] {
            var state = ConversationComposerState()
            state.fileImportIssue = .unreadable(fileName: "scan.pdf")

            state.chooseAnotherFile()
            state.alertHasLeft(allowance: allowance)

            XCTAssertFalse(state.showFilePicker)
            XCTAssertTrue(state.showGuestAttachmentSheet)
        }
    }

    // MARK: - L'alerte ne se présente jamais sous une feuille encore à l'écran

    func test_presentedIssue_waitsForTheAttachmentSheetToFinishClosing() {
        var state = ConversationComposerState()
        state.fileImportIssue = .unreadable(fileName: "scan.pdf")
        state.attachmentSheetOnScreen = true
        state.showSourcesSheet = false

        XCTAssertNil(state.presentedFileImportIssue(on: .conversation))
        XCTAssertNil(state.presentedFileImportIssue(on: .attachmentSheet))

        state.attachmentSheetOnScreen = false

        XCTAssertEqual(state.presentedFileImportIssue(on: .conversation), .unreadable(fileName: "scan.pdf"))
    }

    func test_presentedIssue_whileTheGuestSheetStaysOpen_isPresentedOnIt() {
        var state = ConversationComposerState()
        state.fileImportIssue = .tooLarge(fileName: "clip.mov", maxMB: 500)
        state.showGuestAttachmentSheet = true
        state.attachmentSheetOnScreen = true

        XCTAssertEqual(state.presentedFileImportIssue(on: .attachmentSheet), .tooLarge(fileName: "clip.mov", maxMB: 500))
        XCTAssertNil(state.presentedFileImportIssue(on: .conversation))
    }
}

private final class MainThreadProbe: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [Bool] = []

    func record(_ isMainThread: Bool) {
        lock.withLock { recorded.append(isMainThread) }
    }

    var observations: [Bool] { lock.withLock { recorded } }
}
