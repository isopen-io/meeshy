import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #23134 — l'appui long « Ajouter au Kernel » d'une pièce en attente vaut pour chaque hôte qui rend des fichiers :
/// commentaires, réponse à une story, barre de la fiche et d'un Bring, création audio. Jamais pour un invité.
@MainActor
final class KernelPendingPiecesTests: XCTestCase {

    private let photo = URL(fileURLWithPath: "/tmp/IMG_1.jpg")

    private func piece(_ type: ComposerAttachmentType, name: String, url: URL?) -> ComposerAttachment {
        ComposerAttachment(id: UUID().uuidString, type: type, name: name, url: url)
    }

    // MARK: - Ce qui se garde

    func test_aPendingFile_isKeptUnderItsOwnName() {
        let url = URL(fileURLWithPath: "/tmp/contrat.pdf")
        XCTAssertEqual(piece(.file, name: "contrat.pdf", url: url).kernelFile,
                       KernelLocalFile(url: url, name: "contrat.pdf", mimeType: "application/pdf"))
    }

    /// « Photo » est ce que la puce affiche, pas un nom de fichier : la pièce est nommée par son type et l'heure.
    func test_aPhotoShownUnderItsKind_isNamedByTypeAndTime() throws {
        let file = try XCTUnwrap(piece(.image, name: "Photo", url: photo).kernelFile)
        XCTAssertEqual(file.name, "")
        let incoming = KernelIncoming.fromLocalFile(Data([0xFF, 0xD8, 0xFF]), file: file, at: Date())
        XCTAssertEqual(incoming.category, .image)
        XCTAssertTrue(incoming.name.hasSuffix(".jpeg") || incoming.name.hasSuffix(".jpg"), incoming.name)
    }

    func test_aPlaceASticker_orAPieceStillPreparing_keepsNothing() {
        XCTAssertNil(piece(.location, name: "Ici", url: photo).kernelFile)
        XCTAssertNil(piece(.image, name: "Photo", url: nil).kernelFile)
        XCTAssertNil(piece(.image, name: "Photo", url: URL(string: "https://meeshy.me/a.jpg")).kernelFile)
    }

    func test_aSoundMadeHere_isKept_aBorrowedOneIsNot() {
        let sound = URL(fileURLWithPath: "/tmp/prise.m4a")
        XCTAssertEqual(AudioPostStatusCard.kernelFile(ofSoundAt: sound, mimeType: "audio/mp4", isBorrowed: false)?.url, sound)
        XCTAssertNil(AudioPostStatusCard.kernelFile(ofSoundAt: sound, mimeType: "audio/mp4", isBorrowed: true))
        XCTAssertNil(AudioPostStatusCard.kernelFile(ofSoundAt: nil, mimeType: "audio/mp4", isBorrowed: false))
    }

    // MARK: - Qui l'offre

    func test_withoutAnOffer_theEntryIsAbsent() {
        let file = KernelLocalFile(url: photo, name: "a.jpg", mimeType: nil)
        XCTAssertNil(KernelPieceKeep().action(for: file), "un hôte muet n'offre rien")
        XCTAssertNil(KernelPieceKeep(isOffered: false, keep: { _ in }).action(for: file))
        XCTAssertNil(KernelPieceKeep(isOffered: true, keep: { _ in }).action(for: nil))
    }

    func test_touchingTheEntry_handsOverThatFile() {
        var kept: [KernelLocalFile] = []
        let file = KernelLocalFile(url: photo, name: "a.jpg", mimeType: nil)
        KernelPieceKeep(isOffered: true, keep: { kept.append($0) }).action(for: file)?()
        XCTAssertEqual(kept, [file])
    }

    private final class Seen {
        nonisolated deinit {}
        var isOffered: Bool?
    }

    private struct Probe: View {
        let seen: Seen
        @Environment(\.kernelPieceKeep) private var pieceKeep
        var body: some View {
            seen.isOffered = pieceKeep.isOffered
            return Color.clear
        }
    }

    private func offered(_ view: some View, to seen: Seen) -> Bool? {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        window.layoutIfNeeded()
        return seen.isOffered
    }

    func test_theHost_tellsItsPieces_whetherTheKernelIsOffered() {
        let open = Seen(), closed = Seen(), mute = Seen()
        XCTAssertEqual(offered(Probe(seen: open).modifier(KernelPendingPiecesHost(isOffered: { true })), to: open), true)
        XCTAssertEqual(offered(Probe(seen: closed).modifier(KernelPendingPiecesHost(isOffered: { false })), to: closed), false)
        XCTAssertEqual(offered(Probe(seen: mute), to: mute), false)
    }

    // MARK: - Les hôtes

    private static func source(_ path: String) throws -> String {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features")
        return try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8)
    }

    /// Les trois commentaires (fil et réels, détail, story) passent par `commentMediaDoors` : elle porte l'offre pour eux.
    func test_everyHostThatPicksFiles_offersTheKernel() throws {
        for host in ["Main/Components/CommentCameraDoor.swift", "Contacts/QuickComposerBar.swift", "Main/Views/AudioPostStatusCard.swift"] {
            XCTAssertTrue(try Self.source(host).contains(".modifier(KernelPendingPiecesHost())"), host)
        }
        for host in ["Main/Views/FeedCommentsSheet+Composer.swift", "Main/Views/PostDetailView+CommentComposer.swift",
                     "Stories/Views/StoryViewerView+CanvasComposerBar.swift"] {
            XCTAssertTrue(try Self.source(host).contains(".commentMediaDoors("), host)
        }
        for piece in ["Main/Views/CommentMediaView.swift", "Main/Components/ComposerAttachmentChip.swift"] {
            XCTAssertTrue(try Self.source(piece).contains("attachment.kernelFile"), piece)
        }
    }

    /// L'invité n'a pas de compte, donc pas de Kernel : sa feuille est exclue, et doit le rester.
    func test_theGuestSheet_neverOffersTheKernel() throws {
        let guest = try Self.source("Main/Views/GuestAttachmentSheet.swift")
        for door in ["KernelPendingPiecesHost", "KernelLocalKeepPort", "KernelKeepMenu", "KernelPieceKeepMenu"] {
            XCTAssertFalse(guest.contains(door), door)
        }
        XCTAssertFalse(KernelEntryAvailability.offersKeep(kernelAvailable: true, isRegistered: false))
    }
}
