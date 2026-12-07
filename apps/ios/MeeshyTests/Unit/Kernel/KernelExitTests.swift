import XCTest
@testable import Meeshy

/// #22449 — un élément qui quitte le Kernel n'est écrit qu'UNE fois, comme la
/// pièce jointe qui part ; rien ne passe par `tmp/sources/`, et l'avertissement
/// S7 dit si la conversation est chiffrée de bout en bout.
@MainActor
final class KernelExitTests: XCTestCase {

    private var sourcesFolder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sources", isDirectory: true)
    }

    private func sourcesEntries() -> Set<String> {
        Set((try? FileManager.default.contentsOfDirectory(atPath: sourcesFolder.path)) ?? [])
    }

    func test_kernelExit_isAdmittedAsOneCopy_withItsName_andNothingInSources() throws {
        let before = sourcesEntries()
        let item = KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf")

        let report = ComposerFileImporter.importKernelExits([item])
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        let copy = try XCTUnwrap(report.copies.first)
        XCTAssertEqual(report.copies.count, 1)
        XCTAssertEqual(copy.fileName, "contrat.pdf")
        XCTAssertEqual(copy.mimeType, "application/pdf")
        XCTAssertEqual(copy.fileSize, 6)
        XCTAssertEqual(try Data(contentsOf: copy.tempURL), Data("secret".utf8))
        XCTAssertEqual(sourcesEntries(), before)
    }

    func test_kernelExit_beyondItsCeiling_isRefusedByName_andNotWritten() {
        let item = KernelPickedItem(data: Data(count: 1), name: "lourd.pdf", mimeType: "application/pdf")

        let report = ComposerFileImporter.importKernelExits([item], byteCount: { _ in 501 * 1024 * 1024 })

        XCTAssertTrue(report.copies.isEmpty)
        guard case .tooLarge(let name, _) = report.issues.first else { return XCTFail("refus attendu, reçu \(report.issues)") }
        XCTAssertEqual(name, "lourd.pdf")
    }

    func test_exitNotice_toAnEndToEndConversation_saysTheServerCannotRead() {
        XCTAssertNotEqual(KernelExitNotice(isEndToEnd: true).body, KernelExitNotice(isEndToEnd: false).body)
        XCTAssertTrue(KernelExitNotice(isEndToEnd: false).body.contains("Meeshy"))
    }
}

/// #22449 N11 — un élément de la pellicule porte un nom lisible, jamais un UUID,
/// et deux éléments du même instant ne se confondent pas.
final class KernelIncomingNameTests: XCTestCase {

    private let instant = ISO8601DateFormatter().date(from: "2026-12-07T15:33:12Z")!
    private let paris = TimeZone(identifier: "Europe/Paris")!

    func test_libraryPhoto_isNamedByKindAndInstant() {
        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "image/heic", fileExtension: "heic", at: instant, index: 0, timeZone: paris),
                       "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12.heic")
    }

    func test_libraryVideo_ofTheSameInstant_isNumbered() {
        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "video/quicktime", fileExtension: "mov", at: instant, index: 2, timeZone: paris),
                       "\(KernelIncomingName.videoWord) 2026-12-07 16.33.12 (3).mov")
    }
}
