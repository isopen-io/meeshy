import Foundation
import Testing
@testable import MeeshySDK

/// **Les pièces chiffrées ouvertes et les documents dans Imager** (#26305) : une pièce chiffrée ne se peint que si CET
/// appareil l'a ouverte et que son adresse est dans la cage du coffre ; un document montre sa première page.
struct MessageCardOpenedPieceTests {

    private static func vault() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("imager-vault-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        LocalMediaReadCage.allowReads(under: root)
        return root
    }

    private static func message(_ piece: MeeshyMessageAttachment, opened: Bool) -> MeeshyMessage {
        var message = MeeshyMessage(id: "m", conversationId: "c", senderId: "u-awa", content: "Regarde", isEncrypted: true,
                                    encryptionMode: "e2ee", createdAt: Date(), updatedAt: Date())
        message.attachments = [piece]
        if opened { message.adoptDecryptedContent("Regarde") }
        return message
    }

    private static func piece(_ url: String, mimeType: String = "image/jpeg") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: "p", mimeType: mimeType, fileUrl: url, isEncrypted: true)
    }

    @Test func aPieceThisDeviceOpened_isPainted_evenBeforeItsFileIsThere() throws {
        let root = try Self.vault()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appendingPathComponent("photo.jpg").absoluteString
        let media = MessageCardSubject.paintableMedia(of: Self.message(Self.piece(url), opened: true))
        #expect(media.map(\.fileURL) == [url])
    }

    @Test func aPieceOfAMessageNotOpenedHere_isNeverPainted() throws {
        let root = try Self.vault()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appendingPathComponent("photo.jpg").absoluteString
        #expect(MessageCardSubject.paintableMedia(of: Self.message(Self.piece(url), opened: false)).isEmpty)
    }

    @Test func aPieceServedFromElsewhere_isNeverPainted() throws {
        let root = try Self.vault()
        defer { try? FileManager.default.removeItem(at: root) }
        let outside = root.deletingLastPathComponent().appendingPathComponent("other.jpg").absoluteString
        let climbing = "file://\(root.path)/../other.jpg"
        for url in [outside, climbing, "https://x/photo.jpg", "photo.jpg", ""] {
            #expect(MessageCardSubject.paintableMedia(of: Self.message(Self.piece(url), opened: true)).isEmpty, "\(url)")
        }
    }

    @Test func aServedAddress_neverReadsAFileOfTheAppOutsideTheVault() throws {
        let root = try Self.vault()
        defer { try? FileManager.default.removeItem(at: root) }
        #expect(LocalMediaReadCage.admits(root.appendingPathComponent("photo.jpg").absoluteString))
        #expect(LocalMediaReadCage.admits("https://x/photo.jpg"))
        #expect(!LocalMediaReadCage.admits(root.deletingLastPathComponent().appendingPathComponent("other.jpg").absoluteString))
        #expect(!LocalMediaReadCage.admits("file://\(root.path)/../other.jpg"))
    }

    @Test func aThumbnailServedBesideAnOpenedPiece_isDropped() throws {
        let root = try Self.vault()
        defer { try? FileManager.default.removeItem(at: root) }
        let piece = MeeshyMessageAttachment(id: "p", mimeType: "video/mp4", fileUrl: root.appendingPathComponent("clip.mp4").absoluteString,
                                            thumbnailUrl: "https://x/poster.jpg", isEncrypted: true)
        let media = MessageCardSubject.paintableMedia(of: Self.message(piece, opened: true))
        #expect(media.count == 1)
        #expect(media.first?.posterURL == nil)
    }

    @Test func aDocumentThatReadsWithoutAnotherApp_showsItsPage() {
        for type in ["application/pdf", "text/plain", "text/plain; charset=utf-8", "text/csv", "application/json"] {
            let media = MessageCardSubject.paintableMedia(of: [MeeshyMessageAttachment(id: "d", mimeType: type, fileUrl: "https://x/d")])
            #expect(media.map(\.documentMimeType) == [type])
            #expect(media.first?.media.kind == .image)
            #expect(media.first?.media.aspect == MessageCardDocument.pageAspect)
        }
    }

    @Test func aDocumentThatNeedsAnotherApp_isNotPainted() {
        for type in ["application/msword", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip", "application/octet-stream", "text/vcard", "text/rtf"] {
            #expect(MessageCardSubject.paintableMedia(of: [MeeshyMessageAttachment(id: "d", mimeType: type, fileUrl: "https://x/d")]).isEmpty, "\(type)")
        }
    }

    @Test func aProtectedDocument_isNotPainted() {
        let blurred = MeeshyMessageAttachment(id: "d", mimeType: "application/pdf", fileUrl: "https://x/d", isBlurred: true)
        #expect(MessageCardSubject.paintableMedia(of: [blurred]).isEmpty)
    }

    @Test func aPhotoCarriesNoDocumentType() {
        let photo = MeeshyMessageAttachment(id: "i", mimeType: "image/png", fileUrl: "https://x/i.png")
        #expect(MessageCardSubject.paintableMedia(of: [photo]).first?.documentMimeType == nil)
    }

    @Test func theTextOfAPage_dropsACharacterCutInTwo_andRefusesBinary() {
        #expect(MessageCardDocument.text(of: Data("Voilà".utf8).dropLast()) == "Voil")
        #expect(MessageCardDocument.text(of: Data("Voilà".utf8)) == "Voilà")
        #expect(MessageCardDocument.text(of: Data([0x50, 0x4B, 0x00, 0x01])) == nil)
        #expect(MessageCardDocument.text(of: Data()) == nil)
    }
}
