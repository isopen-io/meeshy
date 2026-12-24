import XCTest
import UIKit
import MeeshySDK
@testable import Meeshy

/// **« Envoyer » dans Imager, et la page d'un document** (#26305) — l'image part comme un média neuf, sans lien avec le
/// message qu'elle montre, et son fichier en clair ne reste pas sur le disque.
@MainActor
final class ImagerSendingTests: XCTestCase {

    private func file(_ bytes: Data = Data("carte".utf8), ext: String = "png") throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("imager-\(UUID().uuidString).\(ext)")
        try bytes.write(to: file)
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        return file
    }

    func test_send_handsOverANewMedia_withoutAnySource() throws {
        let card = try file()
        var subjects: [ShareSubject] = []
        let sending = ImagerSending(file: card, output: .image) { subject in
            subjects.append(subject)
            return ShareSheetViewModel(subject: subject)
        }
        guard case .incoming(let incoming)? = subjects.first else { return XCTFail("un média venu de l'appareil est attendu") }
        XCTAssertEqual(subjects.count, 1)
        XCTAssertNil(incoming.text)
        XCTAssertEqual(incoming.media.map(\.fileURL), [card])
        XCTAssertEqual(incoming.media.map(\.mimeType), ["image/png"])
        XCTAssertEqual(incoming.media.map(\.bytes), [5])
        XCTAssertFalse(sending.hasLeft, "rien n'est parti tant qu'aucun destinataire n'est touché")
    }

    /// Le destinataire lit un nom clair ; le fichier provisoire garde le nom que l'app sait balayer.
    func test_send_showsAReadableName_notTheTemporaryOne() throws {
        var subjects: [ShareSubject] = []
        _ = ImagerSending(file: try file(), name: "Meeshy 24-12.png", output: .image) { subject in
            subjects.append(subject)
            return ShareSheetViewModel(subject: subject)
        }
        guard case .incoming(let incoming)? = subjects.first else { return XCTFail("un média est attendu") }
        XCTAssertEqual(incoming.media.map(\.originalName), ["Meeshy 24-12.png"])
    }

    func test_send_saysTheTypeOfWhatItProduced() {
        XCTAssertEqual(ImagerSending.mimeType(of: .image), "image/png")
        XCTAssertEqual(ImagerSending.mimeType(of: .gif), "image/gif")
        XCTAssertEqual(ImagerSending.mimeType(of: .video), "video/mp4")
    }

    func test_send_closedWithoutSending_leavesNoFile() async throws {
        let card = try file()
        ImagerSending(file: card, output: .image).discardFile()
        for _ in 0..<50 where FileManager.default.fileExists(atPath: card.path) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(FileManager.default.fileExists(atPath: card.path))
    }

    // MARK: - La première page

    func test_page_ofAPDF_keepsItsProportions() throws {
        let bounds = CGRect(x: 0, y: 0, width: 400, height: 200)
        let bytes = UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
            context.beginPage()
            UIColor.red.setFill()
            context.fill(bounds)
        }
        let page = try XCTUnwrap(MessageCardDocumentPage.image(of: try file(bytes, ext: "pdf"), mimeType: "application/pdf"))
        XCTAssertEqual(Double(page.width) / Double(page.height), 2, accuracy: 0.02)
    }

    func test_page_ofAText_isASheetOfPaper() throws {
        let page = try XCTUnwrap(MessageCardDocumentPage.image(of: try file(Data("Bonjour".utf8), ext: "txt"), mimeType: "text/plain"))
        XCTAssertEqual(Double(page.width) / Double(page.height), MessageCardDocument.pageAspect, accuracy: 0.01)
    }

    func test_page_ofAnUnreadableFile_isAbsent() throws {
        XCTAssertNil(MessageCardDocumentPage.image(of: try file(Data([0, 1, 2]), ext: "pdf"), mimeType: "application/pdf"))
        XCTAssertNil(MessageCardDocumentPage.image(of: try file(Data([0, 1, 2]), ext: "txt"), mimeType: "text/plain"))
        XCTAssertNil(MessageCardDocumentPage.image(of: URL(fileURLWithPath: "/absent.txt"), mimeType: "text/plain"))
    }

    // MARK: - Ouvrir avant de lire

    func test_opening_isAbsentWhenNothingIsSealed() {
        let clear = Message(id: "m", conversationId: "c", senderId: "s", content: "Bonjour", createdAt: Date(), updatedAt: Date())
        XCTAssertNil(MessageCardExportRequest.opening([clear]))
    }

    func test_opening_neverTouchesAMessageNotOpenedHere() {
        var sealed = Message(id: "m", conversationId: "c", senderId: "s", content: "?", isEncrypted: true, encryptionMode: "e2ee",
                             createdAt: Date(), updatedAt: Date())
        sealed.attachments = [MeeshyMessageAttachment(id: "p", mimeType: "image/jpeg", fileUrl: "https://x/p.jpg", isEncrypted: true)]
        XCTAssertNil(MessageCardExportRequest.opening([sealed]))
        sealed.adoptDecryptedContent("Bonjour")
        XCTAssertNotNil(MessageCardExportRequest.opening([sealed]))
    }
}
