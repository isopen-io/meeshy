import SwiftUI
import UIKit
import XCTest
import MeeshyUI
@testable import Meeshy

/// **La tuile d'abord, le fichier ensuite** (#26812) : dans la zone d'un
/// commentaire, chaque pièce choisie paraît AU MOMENT du choix, dit qu'elle se
/// prépare et montre la vignette de sa source ; les fichiers se lisent
/// plusieurs de front, et un échec ne retient pas les autres.
@MainActor
final class CommentPiecePreparationTests: XCTestCase {

    private final class Zone {
        var pieces: [ComposerAttachment] = []
        var binding: Binding<[ComposerAttachment]> {
            Binding(get: { self.pieces }, set: { self.pieces = $0 })
        }
    }

    /// Une lecture que le témoin termine quand il veut.
    @MainActor
    private final class Reading {
        private(set) var hasStarted = false
        var wasDiscarded = false
        private var waiter: CheckedContinuation<(url: URL, size: Int)?, Never>?

        func run() async -> (url: URL, size: Int)? {
            hasStarted = true
            return await withCheckedContinuation { waiter = $0 }
        }

        func finish(_ file: (url: URL, size: Int)?) {
            waiter?.resume(returning: file)
            waiter = nil
        }

        nonisolated deinit {}
    }

    private func url(_ name: String) -> URL { URL(fileURLWithPath: "/tmp/\(name)") }

    private func source(_ name: String, _ reading: Reading, preview: UIImage? = nil) -> CommentPieceSource {
        CommentPieceSource(piece: CommentAttachmentIntake.placeholder(type: .image, name: name),
                           preview: { preview }, discard: { reading.wasDiscarded = true },
                           read: { await reading.run() })
    }

    private func wait(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        for _ in 0..<500 where !condition() { try await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertTrue(condition(), "La condition n'est jamais devenue vraie.", file: file, line: line)
    }

    func test_prepare_showsEveryPieceAtOnce_beforeAnyFileIsRead() {
        let zone = Zone()
        let entered = CommentAttachmentIntake.prepare(
            [source("a", Reading()), source("b", Reading())], into: zone.binding)

        XCTAssertEqual(entered.map(\.name), ["a", "b"])
        XCTAssertEqual(zone.pieces.map(\.name), ["a", "b"], "Les tuiles paraissent au choix, sans attendre une lecture.")
        XCTAssertTrue(zone.pieces.allSatisfy { $0.url == nil && $0.preparation != nil }, "Chaque tuile dit qu'elle se prépare.")
    }

    func test_prepare_showsTheSourcePreview_beforeTheFile_thenTheFile() async throws {
        let zone = Zone()
        let reading = Reading()
        let thumbnail = UIImage()
        CommentAttachmentIntake.prepare([source("a", reading, preview: thumbnail)], into: zone.binding)

        try await wait { zone.pieces.first?.preview === thumbnail }
        XCTAssertNil(zone.pieces.first?.url, "La vignette n'attend pas le fichier.")

        try await wait { reading.hasStarted }
        reading.finish((url("a.jpg"), 12))
        try await wait { zone.pieces.first?.url != nil }
        XCTAssertNil(zone.pieces.first?.preparation, "Une pièce prête ne montre plus d'anneau.")
        XCTAssertEqual(zone.pieces.first?.size, 12)
    }

    func test_prepare_showsThePartICloudHasSent_andNeverGoesBack() async throws {
        let zone = Zone()
        let reading = Reading()
        var say: PickedMedia.Received?
        CommentAttachmentIntake.prepare([CommentPieceSource(
            piece: CommentAttachmentIntake.placeholder(isVideo: true),
            read: { received in
                say = received
                return await reading.run()
            })], into: zone.binding)
        try await wait { reading.hasStarted }
        XCTAssertNil(zone.pieces.first?.preparation?.fraction, "Rien de mesuré : l'anneau tourne.")

        say?(0.42)
        XCTAssertEqual(zone.pieces.first?.preparation?.fraction, 0.42)
        say?(0.3)
        XCTAssertEqual(zone.pieces.first?.preparation?.fraction, 0.42)

        reading.finish((url("film.mov"), 9))
        try await wait { zone.pieces.first?.url != nil }
        say?(0.9)
        XCTAssertNil(zone.pieces.first?.preparation, "Une part en retard ne remet pas un anneau sur une pièce prête.")
    }

    func test_prepare_readsSeveralAtOnce_andKeepsTheChosenOrder() async throws {
        let zone = Zone()
        let slow = Reading(), quick = Reading()
        CommentAttachmentIntake.prepare([source("lente", slow), source("rapide", quick)], into: zone.binding)

        try await wait { slow.hasStarted && quick.hasStarted }
        quick.finish((url("rapide.jpg"), 1))
        try await wait { zone.pieces.last?.url != nil }
        XCTAssertNil(zone.pieces.first?.url, "Une pièce lente ne retient pas la suivante.")
        slow.finish((url("lente.jpg"), 1))
        try await wait { zone.pieces.first?.url != nil }
        XCTAssertEqual(zone.pieces.map(\.name), ["lente", "rapide"])
    }

    func test_prepare_anUnreadablePiece_leavesTheZone_withoutTheOthers() async throws {
        let zone = Zone()
        let broken = Reading(), sound = Reading()
        CommentAttachmentIntake.prepare([source("illisible", broken), source("bonne", sound)], into: zone.binding)

        try await wait { broken.hasStarted && sound.hasStarted }
        broken.finish(nil)
        try await wait { zone.pieces.count == 1 }
        sound.finish((url("bonne.jpg"), 1))
        try await wait { zone.pieces.first?.url != nil }
        XCTAssertEqual(zone.pieces.map(\.name), ["bonne"])
    }

    func test_prepare_aPieceWithoutRoom_isDiscarded_neverRead() async throws {
        let zone = Zone()
        let refused = Reading(), kept = Reading()
        CommentAttachmentIntake.prepare(
            [source("première", refused), source("dernière", kept)], into: zone.binding, limit: 1)

        XCTAssertEqual(zone.pieces.map(\.name), ["dernière"])
        XCTAssertTrue(refused.wasDiscarded, "Ce qui n'entre pas ne laisse rien derrière lui.")
        try await wait { kept.hasStarted }
        XCTAssertFalse(refused.hasStarted)
        kept.finish(nil)
    }

    func test_stageFiles_theDroppedFileShowsAtOnce_thenGetsItsCopy() async throws {
        let zone = Zone()
        let dropped = FileManager.default.temporaryDirectory.appendingPathComponent("depot-\(UUID().uuidString).m4a")
        try Data([1, 2, 3]).write(to: dropped)

        CommentComposerIngestion.stageFiles([(url: dropped, name: "note.m4a", mime: "audio/mp4")],
                                            into: zone.binding, accentColor: "4338CA")
        XCTAssertEqual(zone.pieces.map(\.name), ["note.m4a"])
        XCTAssertEqual(zone.pieces.first?.type, .voice)
        XCTAssertNil(zone.pieces.first?.url, "La tuile paraît avant la copie.")

        try await wait { zone.pieces.first?.url != nil }
        let copy = try XCTUnwrap(zone.pieces.first?.url)
        defer { try? FileManager.default.removeItem(at: copy) }
        XCTAssertEqual(try Data(contentsOf: copy), Data([1, 2, 3]))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dropped.path), "La source du dépôt nous appartient : consommée.")
    }

    func test_stageFiles_aDocument_isRefused_andItsSourceErased() throws {
        let zone = Zone()
        let dropped = FileManager.default.temporaryDirectory.appendingPathComponent("depot-\(UUID().uuidString).pdf")
        try Data([1]).write(to: dropped)

        CommentComposerIngestion.stageFiles([(url: dropped, name: "contrat.pdf", mime: "application/pdf")],
                                            into: zone.binding, accentColor: "4338CA")
        XCTAssertTrue(zone.pieces.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dropped.path))
    }

    func test_stageFiles_anUnreadableChoice_leavesTheZone() async throws {
        let zone = Zone()
        CommentAttachmentIntake.stage(files: [url("absent-\(UUID().uuidString).m4a")], into: zone.binding)
        XCTAssertEqual(zone.pieces.count, 1, "La tuile paraît au choix.")
        try await wait { zone.pieces.isEmpty }
    }
}
