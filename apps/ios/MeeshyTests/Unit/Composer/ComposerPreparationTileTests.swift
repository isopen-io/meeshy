import SwiftUI
import UIKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **Dans la zone d'un message, la tuile paraît au choix** (#26812) : avant la
/// lecture d'une image déposée, avant la copie d'un fichier importé. Une tuile
/// retirée (✕) pendant sa préparation ne revient pas.
@MainActor
final class ComposerPreparationTileTests: XCTestCase {

    private final class Zone {
        var preparing: [PreparingAttachment] = []
        var attachments: [MessageAttachment] = []
        var files: [String: URL] = [:]
        var thumbnails: [String: UIImage] = [:]

        var preparingBinding: Binding<[PreparingAttachment]> {
            Binding(get: { self.preparing }, set: { self.preparing = $0 })
        }
        var attachmentsBinding: Binding<[MessageAttachment]> {
            Binding(get: { self.attachments }, set: { self.attachments = $0 })
        }
        var filesBinding: Binding<[String: URL]> {
            Binding(get: { self.files }, set: { self.files = $0 })
        }
        var thumbnailsBinding: Binding<[String: UIImage]> {
            Binding(get: { self.thumbnails }, set: { self.thumbnails = $0 })
        }
    }

    private func track(_ prep: PreparingAttachment, in zone: Zone) {
        PreparationTracking.track(prep, preparing: zone.preparingBinding, attachments: zone.attachmentsBinding,
                                  mediaFiles: zone.filesBinding, thumbnails: zone.thumbnailsBinding)
    }

    private static func pixels() -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { context in
            UIColor.systemIndigo.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
    }

    private func write(_ data: Data, named name: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString)-\(name)")
        try data.write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    // MARK: - Une image déposée ou collée

    func test_prepareImageFile_givesItsTileBeforeReadingTheFile_thenThePiece() async throws {
        let source = try write(try XCTUnwrap(Self.pixels().pngData()), named: "depot.png")

        let prep = AttachmentPreparationService.shared.prepareImageFile(at: source, named: "depot.png")
        XCTAssertEqual(prep.stage, .loading, "La tuile existe avant toute lecture.")

        guard case .success(let prepared) = await prep.awaitCompletion() else { return XCTFail("L'image est lisible.") }
        XCTAssertNotNil(prep.thumbnail)
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path), "La copie déposée est consommée.")
        try? FileManager.default.removeItem(at: prepared.fileURL)
    }

    func test_prepareImageFile_unreadable_saysWhichFile() async throws {
        let source = try write(Data("pas une image".utf8), named: "faux.png")

        let outcome = await AttachmentPreparationService.shared.prepareImageFile(at: source, named: "faux.png").awaitCompletion()

        guard case .failure(.preparationFailed(let message)) = outcome else { return XCTFail("Une fausse image échoue.") }
        XCTAssertTrue(message.contains("faux.png"), "Le message nomme le fichier : \(message)")
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
    }

    // MARK: - Des fichiers importés

    func test_importFiles_showsOneTilePerFile_atOnce() {
        var state = ConversationComposerState()

        state.importFiles([URL(fileURLWithPath: "/tmp/a.jpg"), URL(fileURLWithPath: "/tmp/b.pdf")])

        XCTAssertEqual(state.preparingAttachments.map(\.kind), [.image, .file])
        XCTAssertEqual(state.pendingFileImports.map(\.awaitedTileIds), state.preparingAttachments.map { [$0.id] },
                       "Chaque copie remplace sa tuile, sans attendre les autres.")
    }

    func test_settle_removesOnlyTheTileOfTheCopiedFile() throws {
        var state = ConversationComposerState()
        state.importFiles([URL(fileURLWithPath: "/tmp/a.jpg"), URL(fileURLWithPath: "/tmp/b.pdf")])

        state.settleKernelArrivals(of: try XCTUnwrap(state.pendingFileImports.first))

        XCTAssertEqual(state.preparingAttachments.map(\.kind), [.file])
    }

    func test_aTileRemovedDuringItsCopy_isNoLongerAwaited() throws {
        var state = ConversationComposerState()
        state.importFiles([URL(fileURLWithPath: "/tmp/a.jpg")])
        let request = try XCTUnwrap(state.pendingFileImports.first)
        XCTAssertTrue(state.awaitsKernelArrivals(of: request))

        _ = state.detach(Set(state.preparingAttachments.map(\.id)))

        XCTAssertFalse(state.awaitsKernelArrivals(of: request))
    }

    // MARK: - Une tuile retirée

    func test_withdraw_resumesWhoeverWaits_withoutAPiece() async {
        let prep = PreparingAttachment(kind: .file, accentColor: "4338CA")
        Task { @MainActor in prep.withdraw() }

        guard case .failure(.withdrawn) = await prep.awaitCompletion() else {
            return XCTFail("Attendre une tuile partie bloquerait l'envoi.")
        }
    }

    func test_track_aTileRemovedDuringThePreparation_neverComesBack() async {
        let zone = Zone()
        let prep = AttachmentPreparationService.shared.prepareImage(Self.pixels())
        track(prep, in: zone)
        XCTAssertEqual(zone.preparing.map(\.id), [prep.id])

        prep.withdraw()
        for _ in 0..<200 where !zone.preparing.isEmpty { try? await Task.sleep(nanoseconds: 5_000_000) }
        try? await Task.sleep(nanoseconds: 300_000_000)

        XCTAssertTrue(zone.preparing.isEmpty)
        XCTAssertTrue(zone.attachments.isEmpty, "La pièce retirée ne rejoint pas le message.")
        XCTAssertTrue(zone.files.isEmpty)
    }

    // MARK: - L'affiche d'une vidéo

    /// La compression est l'étape la plus longue : l'affiche se tire de la
    /// source AVANT elle, qui peut être supprimée ensuite.
    func test_videoPoster_comesFromTheSource_beforeTheCompression() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let service = AppSourceGuard.stripComments(try String(
            contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Services/AttachmentPreparationService.swift"),
            encoding: .utf8))
        let start = try XCTUnwrap(service.range(of: "private func runVideoPreparation"))
        let body = service[start.upperBound...]
        let poster = try XCTUnwrap(body.range(of: "generateVideoThumbnail(url: sourceURL)"))
        let compression = try XCTUnwrap(body.range(of: "compressVideo("))
        XCTAssertLessThan(poster.lowerBound, compression.lowerBound)
    }
}
