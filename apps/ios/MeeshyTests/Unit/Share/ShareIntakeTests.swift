import UIKit
import UniformTypeIdentifiers
import XCTest
@testable import Meeshy

/// Une app hôte qui remet ses fichiers quand le test le décide.
private final class HeldFiles: @unchecked Sendable {
    typealias Completion = (URL?, Bool, (any Error)?) -> Void

    private let lock = NSLock()
    private let directory: URL
    private var held: [String: Completion] = [:]
    private var asked: [String] = []

    init(directory: URL) { self.directory = directory }

    var requested: [String] { lock.withLock { asked } }

    func provider(_ name: String, type: UTType = .jpeg) -> NSItemProvider {
        let provider = NSItemProvider()
        provider.suggestedName = name
        provider.registerFileRepresentation(forTypeIdentifier: type.identifier, fileOptions: [], visibility: .all) { completion in
            self.hold(name, completion)
            return nil
        }
        return provider
    }

    private func hold(_ name: String, _ completion: @escaping Completion) {
        lock.withLock {
            asked.append(name)
            held[name] = completion
        }
    }

    private func take(_ name: String) -> Completion? { lock.withLock { held.removeValue(forKey: name) } }

    func deliver(_ name: String, bytes: Int = 256) throws {
        let url = directory.appendingPathComponent("\(name).jpg")
        try Data(repeating: 7, count: bytes).write(to: url)
        take(name)?(url, false, nil)
    }

    func fail(_ name: String) { take(name)?(nil, false, CocoaError(.fileReadUnknown)) }
}

/// L'arrivée d'un partage dans l'extension (#26812) : l'écran d'abord, une tuile
/// par fichier, trois copies à la fois, et chaque pièce avance seule.
@MainActor
final class ShareIntakeTests: XCTestCase {

    private func makeDirectory() throws -> URL {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("share-intake-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// Ce que l'écran et l'envoi reçoivent, dans l'ordre.
    private final class Journal {
        nonisolated deinit {}
        var lines: [String] = []
        var pieces: [ShareIncomingMedia] = []

        func adopt(_ staged: ShareStagedMedia, _ id: String) { lines.append("fichier \(id)") }

        func note(_ update: ShareIncomingUpdate) {
            switch update {
            case .progress: return
            case .preview(let id, _): lines.append("aperçu \(id)")
            case .ready(let piece):
                pieces.append(piece)
                lines.append("prête \(piece.id)")
            case .lost(let id, let shortfalls): lines.append("perdue \(id) \(shortfalls)")
            case .text(let text): lines.append("texte \(text ?? "aucun")")
            }
        }
    }

    private func start(_ intake: ShareIntake) -> Journal {
        let journal = Journal()
        intake.start(adopt: { journal.adopt($0, $1) }, update: { journal.note($0) })
        return journal
    }

    private func wait(_ condition: @MainActor () -> Bool) async { await ShareIntakeHarness.wait(condition) }

    // MARK: - L'écran d'abord

    func test_opening_showsATilePerFile_beforeAnythingIsAsked() throws {
        let host = HeldFiles(directory: try makeDirectory())
        let intake = ShareIntakeHarness.makeIntake(
            [host.provider("a"), host.provider("b", type: .mpeg4Movie), NSItemProvider(object: "Regarde" as NSString)],
            into: try makeDirectory())

        let opening = intake.opening

        XCTAssertEqual(opening.media.map(\.id), ["share-1/0", "share-1/1"])
        XCTAssertEqual(opening.media.map(\.kind), [.image, .video])
        XCTAssertTrue(opening.media.allSatisfy { !$0.isReady && $0.fileURL == nil })
        XCTAssertTrue(opening.awaitsText)
        XCTAssertEqual(opening.shortfalls, [])
        XCTAssertEqual(host.requested, [], "l'écran s'ouvre avant la première demande")
    }

    // MARK: - Chaque pièce avance seule

    func test_aCopiedPiece_becomesReadyUnderItsTile_onceItsFileIsAdopted() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let root = try makeDirectory()
        let intake = ShareIntakeHarness.makeIntake([host.provider("a"), host.provider("b")], into: root)
        let journal = start(intake)
        await wait { host.requested.count == 2 }

        try host.deliver("b", bytes: 300)
        await wait { journal.lines.count == 2 }

        XCTAssertEqual(journal.lines, ["fichier share-1/1", "prête share-1/1"], "l'envoi connaît le fichier avant que l'écran ne le dise prêt")
        let piece = try XCTUnwrap(journal.pieces.first)
        XCTAssertTrue(piece.isReady)
        XCTAssertEqual(piece.bytes, 300)
        let file = try XCTUnwrap(piece.fileURL)
        XCTAssertEqual(file.deletingPathExtension(), root.appendingPathComponent("share-1/1"))
        XCTAssertEqual(UTType(filenameExtension: file.pathExtension), .jpeg, "`jpg` ou `jpeg` : iOS 27 nomme lui-même la copie qu'il remet")

        try host.deliver("a")
        await wait { journal.lines.count == 4 }
        XCTAssertEqual(intake.gathered.media.map { ($0.relPath as NSString).deletingPathExtension }, ["share-1/0", "share-1/1"],
                       "l'ordre des fournisseurs fait foi")
    }

    func test_aFailingPiece_saysSo_andTheOthersStillArrive() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let intake = ShareIntakeHarness.makeIntake([host.provider("a"), host.provider("b")], into: try makeDirectory())
        let journal = start(intake)
        await wait { host.requested.count == 2 }

        host.fail("a")
        await wait { journal.lines.count == 1 }
        XCTAssertEqual(journal.lines, ["perdue share-1/0 \([ShareShortfall.unprepared])"])

        try host.deliver("b")
        await wait { journal.lines.count == 3 }
        XCTAssertEqual(journal.lines.last, "prête share-1/1")
    }

    // MARK: - La mémoire de l'extension

    /// Le système matérialise chaque fichier demandé : cent photos demandées
    /// ensemble crevaient le plafond de l'extension.
    func test_onlyAFewFilesAreAskedAtATime_theNextOneFollowsEachArrival() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let names = (0..<8).map { "f\($0)" }
        let intake = ShareIntakeHarness.makeIntake(names.map { host.provider($0) }, into: try makeDirectory())
        let journal = start(intake)

        await wait { host.requested.count == ShareIntake.concurrentCopies }
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(Set(host.requested), ["f0", "f1", "f2"])

        try host.deliver("f1")
        await wait { host.requested.count == 4 }
        XCTAssertEqual(host.requested.last, "f3")

        for name in names where name != "f1" {
            await wait { host.requested.contains(name) }
            try host.deliver(name)
        }
        await wait { journal.pieces.count == names.count }
        XCTAssertEqual(intake.gathered.media.count, names.count)
    }

    func test_previewsAreAskedOneAtATime_andSkipWhatIsAlreadyThere() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        var previews: [@Sendable (UIImage?) -> Void] = []
        let intake = ShareIntakeHarness.makeIntake(
            [host.provider("a"), host.provider("b"), host.provider("c")], into: try makeDirectory(),
            loadPreview: { _, deliver in previews.append(deliver) })
        let journal = start(intake)
        await wait { host.requested.count == 3 }
        XCTAssertEqual(previews.count, 1)

        try host.deliver("b")
        await wait { journal.pieces.count == 1 }
        previews[0](UIImage())
        await wait { previews.count == 2 }
        XCTAssertTrue(journal.lines.contains("aperçu share-1/0"))

        previews[1](UIImage())
        await wait { journal.lines.contains("aperçu share-1/2") }
        XCTAssertFalse(journal.lines.contains("aperçu share-1/1"), "la pièce copiée a déjà sa vignette")
        XCTAssertEqual(previews.count, 2)
    }

    // MARK: - Retirer, fermer

    func test_aRemovedPiece_leavesItsPlaceToTheNext_andKeepsNoFile() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let root = try makeDirectory()
        let names = (0..<4).map { "f\($0)" }
        let intake = ShareIntakeHarness.makeIntake(names.map { host.provider($0) }, into: root)
        let journal = start(intake)
        await wait { host.requested.count == 3 }

        intake.remove(["share-1/0"])
        await wait { host.requested.count == 4 }
        for name in names { try host.deliver(name) }
        await wait { journal.pieces.count == 3 }

        XCTAssertEqual(Set(journal.pieces.map(\.id)), ["share-1/1", "share-1/2", "share-1/3"])
        let folder = root.appendingPathComponent("share-1")
        await wait { (try? FileManager.default.contentsOfDirectory(atPath: folder.path).count) == 3 }
        let kept = try FileManager.default.contentsOfDirectory(atPath: folder.path).map { ($0 as NSString).deletingPathExtension }
        XCTAssertEqual(Set(kept), ["1", "2", "3"], "la pièce retirée ne laisse aucun fichier, quelle que soit son extension")
    }

    func test_onceTheSheetCloses_nothingIsAsked_norSaid() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let intake = ShareIntakeHarness.makeIntake((0..<5).map { host.provider("f\($0)") }, into: try makeDirectory())
        let journal = start(intake)
        await wait { host.requested.count == 3 }

        intake.stop()
        for name in ["f0", "f1", "f2"] { try host.deliver(name) }
        try? await Task.sleep(nanoseconds: 200_000_000)

        XCTAssertEqual(journal.lines, [])
        XCTAssertEqual(host.requested.count, 3)
    }

    // MARK: - Le texte joint

    func test_theTextArrivesOnItsOwn_whileTheFilesAreCopied() async throws {
        let host = HeldFiles(directory: try makeDirectory())
        let intake = ShareIntakeHarness.makeIntake(
            [host.provider("a"), NSItemProvider(object: "Regarde" as NSString)], into: try makeDirectory())
        let journal = start(intake)

        await wait { !journal.lines.isEmpty }

        XCTAssertEqual(journal.lines, ["texte Regarde"])
    }
}

/// L'aperçu que l'app hôte remet tient dans la mémoire de l'extension (#26812).
final class ShareItemPreviewTests: XCTestCase {

    private func image(_ width: Int, _ height: Int) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
            UIColor.systemIndigo.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
    }

    private func side(_ image: UIImage) -> CGFloat { max(image.size.width, image.size.height) * image.scale }

    func test_reduced_neverKeepsMoreThanATile() throws {
        let large = try XCTUnwrap(ShareItemPreview.reduced(image(800, 400)))
        XCTAssertLessThanOrEqual(side(large), ShareItemPreview.side)
        let small = try XCTUnwrap(ShareItemPreview.reduced(image(80, 40)))
        XCTAssertEqual(side(small), 80)
        let encoded = try XCTUnwrap(image(800, 400).jpegData(compressionQuality: 0.8))
        XCTAssertLessThanOrEqual(side(try XCTUnwrap(ShareItemPreview.reduced(encoded as NSData))), ShareItemPreview.side)
    }

    /// Une image rendue en pleine taille se décoderait à elle seule sous le
    /// plafond : la vignette viendra du fichier.
    func test_reduced_leavesAnImageTooLargeToDecode() {
        XCTAssertNil(ShareItemPreview.reduced(image(2_500, 2_000)))
        XCTAssertNil(ShareItemPreview.reduced(nil))
    }

    /// Une URL venue de l'app hôte ne s'ouvre jamais (#11134).
    func test_reduced_neverOpensAURL() throws {
        let file = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("apercu-\(UUID().uuidString).jpg")
        try XCTUnwrap(image(80, 40).jpegData(compressionQuality: 0.8)).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }

        XCTAssertNil(ShareItemPreview.reduced(file as NSURL))
    }
}
