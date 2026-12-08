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

    // MARK: - Ce que reçoit l'hôte de la feuille Sources

    private final class HostRecord {
        var files: [[URL]] = []
        var kernelItems: [KernelPickedItem] = []
        var closes = 0
        var shown: [SourcesSheet.Source] = []
    }

    private func delivery(_ record: HostRecord) -> SourcesDelivery {
        SourcesDelivery(onPick: { record.files.append($0) }, onKernelPick: { record.kernelItems.append($0) },
                        close: { record.closes += 1 }, show: { record.shown.append($0) })
    }

    func test_kernelItem_reachesTheHostInMemory_andNeverAsAFile() {
        let record = HostRecord()
        let item = KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf")

        delivery(record).kernelItem(item)

        XCTAssertEqual(record.kernelItems.map(\.name), ["contrat.pdf"])
        XCTAssertEqual(record.kernelItems.first?.data, Data("secret".utf8))
        XCTAssertTrue(record.files.isEmpty, "un élément du Kernel est arrivé à l'hôte comme fichier")
        XCTAssertEqual(record.closes, 1)
    }

    func test_cancellingTheKernel_returnsToScenes_withoutClosingTheHost() {
        let record = HostRecord()

        delivery(record).leaveKernel()

        XCTAssertEqual(record.shown, [.scenes])
        XCTAssertEqual(record.closes, 0)
    }

    /// L'attendu est lu dans le CATALOGUE de la langue courante : une clé
    /// retirée ou renommée fait tomber le témoin, le `defaultValue` du code ne le sauve pas.
    func test_exitNotice_saysTheServerCanRead_theOnlyCaseTheSourcesDoorOpensFor() {
        let absent = "§absent§"
        let catalogued = Bundle.main.localizedString(forKey: "kernel.leave.body.server", value: absent, table: nil)

        XCTAssertNotEqual(catalogued, absent, "la clé de l'avertissement S7 manque au catalogue")
        XCTAssertEqual(KernelExitNotice().body, catalogued)
    }

    /// Le mode que la feuille remet à `KernelRootView` : choisir un élément le
    /// remet EN MÉMOIRE à l'hôte, jamais comme fichier.
    func test_kernelMode_picksInMemory_andNeverAsAFile() throws {
        let record = HostRecord()
        guard case .pick(_, let pick) = delivery(record).kernelMode else { return XCTFail("le Kernel de la feuille n'est pas en mode choix") }

        pick(KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf"))

        XCTAssertEqual(record.kernelItems.map(\.name), ["contrat.pdf"])
        XCTAssertTrue(record.files.isEmpty, "un élément du Kernel est arrivé à l'hôte comme fichier")
    }

    /// Garde de SOURCE, réduite à la LIAISON : chaque branche Kernel de la vue
    /// passe par `kernelRoot` (le titre localisé de l'onglet excepté, et lui
    /// seul), et `kernelRoot` monte le mode testé ci-dessus — rien d'autre.
    func test_sourcesSheet_bindsTheKernelTab_toTheInMemoryDelivery_neverToFiles() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Kernel/SourcesSheet.swift"),
            encoding: .utf8
        )
        let kernelCases = source.components(separatedBy: "case .kernel:").dropFirst()
            .map { $0.prefix { $0 != "\n" }.trimmingCharacters(in: .whitespaces) }
        XCTAssertFalse(kernelCases.isEmpty)
        let tabTitle = #"return String(localized: "sources.kernel", defaultValue: "Kernel")"#
        XCTAssertTrue(kernelCases.allSatisfy { $0 == "kernelRoot" || $0 == tabTitle },
                      "chaque branche Kernel de la feuille passe par kernelRoot : \(kernelCases)")
        let root = try XCTUnwrap(source.range(of: "private var kernelRoot: some View {\n"))
        let end = try XCTUnwrap(source.range(of: "\n    }\n", range: root.upperBound..<source.endIndex))
        let branch = source[root.upperBound..<end.lowerBound]

        XCTAssertTrue(branch.contains("mode: delivery.kernelMode,"))
        XCTAssertFalse(branch.contains("kernelItem"))
        XCTAssertFalse(branch.contains("onPick"))
        XCTAssertFalse(branch.contains("delivery.files"))
    }

    // MARK: - N4 : la pause finie rend le pavé

    func test_pauseOver_asksTheHostToReread_afterWaitingTheRemainingTime() async {
        let now = Date(timeIntervalSince1970: 1_000)
        var slept: [Duration] = []
        var elapsed = 0

        await KernelLockoutView.waitOut(now.addingTimeInterval(90), now: now, sleep: { slept.append($0) }, onElapsed: { elapsed += 1 })

        XCTAssertEqual(slept, [.seconds(90)])
        XCTAssertEqual(elapsed, 1)
    }

    func test_pauseLeftBeforeItsEnd_rereadsNothing() async {
        var elapsed = 0

        await KernelLockoutView.waitOut(Date().addingTimeInterval(90), sleep: { _ in throw CancellationError() }, onElapsed: { elapsed += 1 })

        XCTAssertEqual(elapsed, 0)
    }
}

/// #22449 N11 — un élément de la pellicule porte un nom lisible, jamais un UUID,
/// et deux éléments ne portent jamais le même nom, même choisis dans la même seconde.
final class KernelIncomingNameTests: XCTestCase {

    private let instant = ISO8601DateFormatter().date(from: "2026-12-07T15:33:12Z")!
    private let paris = TimeZone(identifier: "Europe/Paris")!

    func test_libraryPhoto_isNamedByKindAndInstant() {
        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "image/heic", fileExtension: "heic", at: instant, taken: [], timeZone: paris),
                       "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12.heic")
    }

    func test_aSecondSelection_inTheSameSecond_isNumbered_notRepeated() {
        let first = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [], timeZone: paris)
        let second = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [first], timeZone: paris)
        let third = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [first, second], timeZone: paris)

        XCTAssertEqual(second, "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12 (2).jpeg")
        XCTAssertEqual(third, "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12 (3).jpeg")
    }

    func test_aVideo_doesNotTakeTheNumberOfAPhoto_ofTheSameInstant() {
        let photo = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [], timeZone: paris)

        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "video/quicktime", fileExtension: "mov", at: instant, taken: [photo], timeZone: paris),
                       "\(KernelIncomingName.videoWord) 2026-12-07 16.33.12.mov")
    }
}
