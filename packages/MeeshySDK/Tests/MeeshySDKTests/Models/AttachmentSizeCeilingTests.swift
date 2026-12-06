import XCTest
@testable import MeeshySDK

/// Un fichier trop lourd est refusé dès l'ajout (#22103) : la loi reprend les
/// plafonds de `UPLOAD_SIZE_CEILINGS` (`packages/shared/types/upload-limits.ts`),
/// que `upload-size-ceiling-swift-parity.test.ts` fige des deux côtés.
final class AttachmentSizeCeilingTests: XCTestCase {

    private let mebibyte = 1024 * 1024

    func test_ceiling_matchesTheSharedCeilings() {
        XCTAssertEqual(AttachmentSizeCeiling.ceiling(for: .image), 100 * mebibyte)
        XCTAssertEqual(AttachmentSizeCeiling.ceiling(for: .audio), 500 * mebibyte)
        XCTAssertEqual(AttachmentSizeCeiling.ceiling(for: .video), 4096 * mebibyte)
        XCTAssertEqual(AttachmentSizeCeiling.ceiling(for: .document), 500 * mebibyte)
    }

    func test_family_followsTheMimeType() {
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/heic"), .image)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "audio/webm;codecs=opus"), .audio)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "video/quicktime"), .video)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "application/pdf"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "text/plain"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "application/octet-stream"), .document)
    }

    func test_verdict_atTheCeiling_isAccepted() {
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "image/jpeg", byteCount: 100 * mebibyte), .accepted)
    }

    func test_verdict_beyondTheCeiling_isRefusedWithTheCeilingInMB() {
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "image/jpeg", byteCount: 100 * mebibyte + 1), .refused(maxMB: 100))
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "application/pdf", byteCount: 501 * mebibyte), .refused(maxMB: 500))
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "video/mp4", byteCount: 4097 * mebibyte), .refused(maxMB: 4096))
    }

    func test_verdict_aDocumentOfAHundredAndOneMB_isAccepted() {
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "application/pdf", byteCount: 101 * mebibyte), .accepted)
    }

    // MARK: - La famille est celle de la passerelle : listes fermées, jamais le préfixe

    func test_family_ofAnImageOutsideTheAcceptedList_isDocument() {
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/tiff"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/vnd.adobe.photoshop"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/x-adobe-dng"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/bmp"), .document)
        XCTAssertEqual(AttachmentSizeCeiling.family(forMimeType: "image/svg+xml"), .document)
    }

    func test_verdict_aTiffOrAPsdOfAHundredAndOneMB_isAccepted() {
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "image/tiff", byteCount: 101 * mebibyte), .accepted)
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "image/vnd.adobe.photoshop", byteCount: 101 * mebibyte), .accepted)
    }

    func test_verdict_aMatroskaVideoOfFiveHundredAndOneMB_isRefusedAtTheDocumentCeiling() {
        XCTAssertEqual(AttachmentSizeCeiling.verdict(mimeType: "video/x-matroska", byteCount: 501 * mebibyte), .refused(maxMB: 500))
    }
}
