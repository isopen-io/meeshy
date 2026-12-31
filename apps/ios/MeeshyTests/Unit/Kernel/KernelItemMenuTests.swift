import XCTest
@testable import Meeshy
import MeeshySDK
@testable import MeeshyUI

/// #26895 — ce que l'appui long propose sur un élément du Kernel.
@MainActor
final class KernelItemMenuTests: XCTestCase {

    func test_managing_aPhoto_isEditedSentPosedSelectedSavedExportedOrDeleted() {
        XCTAssertEqual(KernelItemMenuLaw.actions(picking: false, mimeType: "image/jpeg", exports: true),
                       [.edit, .send, .scene, .select, .savePhotos, .export, .delete])
    }

    func test_picking_posesWhereThePanelIsOpen_insteadOfAskingWhere() {
        XCTAssertEqual(KernelItemMenuLaw.actions(picking: true, mimeType: "video/mp4", exports: true),
                       [.place, .edit, .select, .savePhotos, .export, .delete])
    }

    func test_aDocument_isNeitherEditedNorPosedNorSavedToTheGallery() {
        XCTAssertEqual(KernelItemMenuLaw.actions(picking: false, mimeType: "application/pdf", exports: true), [.send, .select, .export, .delete])
    }

    func test_anAnimatedImage_isNotRetouched_butStaysSavable() {
        let actions = KernelItemMenuLaw.actions(picking: false, mimeType: "image/gif", exports: true)
        XCTAssertFalse(actions.contains(.edit))
        XCTAssertTrue(actions.contains(.savePhotos))
    }

    /// Comme dans la galerie : trois ou quatre actions en rangée, puis le menu, et rien deux fois.
    func test_theMainActions_leadTheMenu_andNothingIsLost() {
        for picking in [true, false] {
            for type in ["image/jpeg", "image/gif", "video/mp4", "audio/m4a", "application/pdf"] {
                let (head, items) = KernelItemMenuLaw.arranged(picking: picking, mimeType: type, exports: true)
                XCTAssertTrue((3...4).contains(head.count), "\(type) \(head)")
                XCTAssertEqual(Set(head + items), Set(KernelItemMenuLaw.actions(picking: picking, mimeType: type, exports: true)))
                XCTAssertEqual(Set(head + items).count, head.count + items.count)
                XCTAssertEqual(items.last, .delete, "ce qui détruit reste en bas")
            }
        }
        XCTAssertEqual(KernelItemMenuLaw.arranged(picking: false, mimeType: "image/jpeg", exports: true).head, [.edit, .send, .scene, .select])
        XCTAssertEqual(KernelItemMenuLaw.arranged(picking: true, mimeType: "image/jpeg", exports: true).head, [.place, .edit, .select])
    }

    /// Encore en route (#26945) : il se modifie, s'envoie et s'exporte ; il ne se coche ni ne se supprime.
    func test_anItemStillOnItsWay_isNeitherSelectedNorDeleted() {
        XCTAssertEqual(KernelItemMenuLaw.actions(picking: false, mimeType: "image/jpeg", exports: true, isUnderWay: true), [.edit, .send, .scene, .savePhotos, .export])
    }

    /// #26949 — sans le droit d'exporter, aucune sortie n'est proposée ; le reste du menu ne bouge pas.
    func test_withoutTheExportRight_nothingLeavesTheKernel_andTheRestStays() {
        for picking in [true, false] {
            for type in ["image/jpeg", "image/gif", "video/mp4", "audio/m4a", "application/pdf"] {
                let allowed = KernelItemMenuLaw.actions(picking: picking, mimeType: type, exports: true)
                let kept = allowed.filter { $0 != .export && $0 != .savePhotos }
                XCTAssertEqual(KernelItemMenuLaw.actions(picking: picking, mimeType: type, exports: false), kept)
                let (head, items) = KernelItemMenuLaw.arranged(picking: picking, mimeType: type, exports: false)
                XCTAssertEqual(Set(head + items), Set(kept))
                XCTAssertEqual(head.count + items.count, kept.count)
            }
        }
    }

    func test_place_saysWhereItGoes() {
        let said = [ComposerAddPanelSeed.Destination.conversation, .comment, .scene, .publication].map { KernelItemCopy.label(.place, place: $0) }
        XCTAssertEqual(Set(said).count, 4)
    }

    /// Ce qui peut appartenir à quelqu'un d'autre s'enlève du Kernel, et ne se supprime pas.
    func test_takingOut_isNotSaidLikeDeleting() {
        XCTAssertNotEqual(KernelItemCopy.takeOut, KernelHomeCopy.delete)
    }

    func test_retouchedImage_leavesAsAJPEG_underItsName() throws {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4)) }
        let retouched = try XCTUnwrap(KernelRetouched(.image(image), name: "plage.heic"))
        XCTAssertEqual(retouched.name, "plage.jpg")
        XCTAssertEqual(retouched.mimeType, "image/jpeg")
    }

    func test_copies_areErased_unlessHandedOver() throws {
        let copies = KernelItemCopies()
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let kept = folder.appendingPathComponent("a"), gone = folder.appendingPathComponent("b")
        for url in [kept, gone] {
            try Data("x".utf8).write(to: url)
            copies.adopt(url)
        }
        copies.handOver(kept)
        copies.erase()
        XCTAssertTrue(FileManager.default.fileExists(atPath: kept.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: gone.path))
    }

    /// Le studio reçoit la pièce, et sa copie s'efface quand il se ferme.
    func test_studio_receivesThePiece_andCleansUpOnClosing() throws {
        let consumer = ShareComposeHandoffConsumer(directory: { nil }, mediaRoot: { nil }, currentUserId: { "u1" })
        var cleaned = 0
        let seed = try XCTUnwrap(StoryComposerSeed.text("bonjour"))
        consumer.hand(seed, id: "a") { cleaned += 1 }
        XCTAssertEqual(consumer.presentable?.shareId, "a")
        XCTAssertEqual(cleaned, 0)
        consumer.hand(seed, id: "b") { cleaned += 10 }
        XCTAssertEqual(consumer.presentable?.shareId, "a", "une pièce en attente garde sa place")
        XCTAssertEqual(cleaned, 10)
        consumer.finish("a")
        XCTAssertNil(consumer.pending)
        XCTAssertEqual(cleaned, 11)
    }
}
