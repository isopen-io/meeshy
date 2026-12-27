import XCTest
@testable import MeeshySDK

/// #26651 — une fenêtre demandée pour les langues du lecteur ne retire pas de l'appareil la piste qu'il a demandée
/// dans une autre langue, et ne ressuscite rien de ce que la passerelle a retiré.
final class APIMessageUpsertHeldTracksTests: XCTestCase {

    private typealias Track = MeeshyMessageAttachment.EmbeddedAudioTranslation

    private func piece(_ id: String = "att1", says text: String?, tracks: [String: String]) -> MeeshyMessageAttachment {
        var piece = MeeshyMessageAttachment(id: id, mimeType: "audio/mp4", createdAt: Date(timeIntervalSince1970: 0))
        piece.transcription = text.map { .init(text: $0, language: "ko") }
        piece.audioTranslations = tracks.isEmpty ? nil : tracks.mapValues { Track(url: $0) }
        return piece
    }

    private func json(_ pieces: [MeeshyMessageAttachment]) throws -> Data { try JSONEncoder().encode(pieces) }

    private func tracks(_ data: Data?) throws -> [String: String] {
        let pieces = try JSONDecoder().decode([MeeshyMessageAttachment].self, from: XCTUnwrap(data))
        return (pieces.first?.audioTranslations ?? [:]).mapValues(\.url)
    }

    func test_aFilteredPage_keepsTheHeldTrackOfAnotherLanguage_andAdoptsTheServedOnes() throws {
        let held = try json([piece(says: "annyeong", tracks: ["es": "es-old", "fr": "fr-old"])])
        let served = try json([piece(says: "annyeong", tracks: ["fr": "fr-new"])])

        let merged = APIMessageUpsert.attachmentsJson(served, keepingTracksOf: held, id: "m1")

        XCTAssertEqual(try tracks(merged), ["es": "es-old", "fr": "fr-new"])
    }

    func test_aPageThatChangesNothing_returnsTheHeldColumnUntouched() throws {
        let held = try json([piece(says: "annyeong", tracks: ["es": "es", "fr": "fr"])])
        let served = try json([piece(says: "annyeong", tracks: ["fr": "fr"])])

        XCTAssertEqual(APIMessageUpsert.attachmentsJson(served, keepingTracksOf: held, id: "m1"), held)
    }

    /// Une vue unique consommée, une pièce expirée ou effacée arrive sans transcription : rien n'en reste.
    func test_aWithheldTranscription_keepsNoTrack() throws {
        let held = try json([piece(says: "annyeong", tracks: ["es": "es"])])
        let served = try json([piece(says: nil, tracks: [:])])

        XCTAssertEqual(APIMessageUpsert.attachmentsJson(served, keepingTracksOf: held, id: "m1"), served)
    }

    func test_aRewrittenTranscription_dropsTheTracksOfTheOldOne() throws {
        let held = try json([piece(says: "annyeong", tracks: ["es": "es"])])
        let served = try json([piece(says: "annyeonghaseyo", tracks: ["fr": "fr"])])

        XCTAssertEqual(try tracks(APIMessageUpsert.attachmentsJson(served, keepingTracksOf: held, id: "m1")), ["fr": "fr"])
    }

    func test_aTrackNeverMovesToAnotherPiece() throws {
        let held = try json([piece("att1", says: "annyeong", tracks: ["es": "es"])])
        let served = try json([piece("att2", says: "annyeong", tracks: [:])])

        XCTAssertEqual(APIMessageUpsert.attachmentsJson(served, keepingTracksOf: held, id: "m1"), served)
    }

    func test_aPageWithoutAttachments_keepsTheHeldOnes() throws {
        let held = try json([piece(says: "annyeong", tracks: [:])])

        XCTAssertEqual(APIMessageUpsert.attachmentsJson(nil, keepingTracksOf: held, id: "m1"), held)
    }
}
