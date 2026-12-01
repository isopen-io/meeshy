import XCTest
@testable import MeeshySDK

/// **#21179 — un fichier mis en file redéclare sa provenance au rejeu.** Une copie de talkie, un partage ou un
/// envoi échoué partent par la file durable : sans la provenance PERSISTÉE avec la ligne, le rejeu téléversait
/// la pièce sans origine ni nature d'audio. Les lignes écrites avant ce champ décodent toujours.
final class OfflineQueueItemProvenanceTests: XCTestCase {

    private var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }

    private var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }

    private func row(provenances: [UploadProvenance]?) -> OfflineQueueItem {
        OfflineQueueItem(
            id: "x", clientMessageId: "cid_talkie", conversationId: "c1", content: "", originalLanguage: nil,
            replyToId: nil, forwardedFromId: nil, forwardedFromConversationId: nil, attachmentIds: nil,
            localAudioPath: nil, localMediaPaths: ["pending-media/cid_talkie/0.m4a", "pending-media/cid_talkie/1.jpg"],
            mediaProvenances: provenances, createdAt: Date(timeIntervalSince1970: 1_800_000_000)
        )
    }

    func test_roundTrip_keepsEachFilesProvenanceByIndex() throws {
        let item = row(provenances: [.talkieCopy, .imported(mimeType: "image/jpeg")])

        let decoded = try decoder.decode(OfflineQueueItem.self, from: encoder.encode(item))

        XCTAssertEqual(decoded.mediaProvenance(at: 0), UploadProvenance(origin: .captured, audioKind: .talkie))
        XCTAssertEqual(decoded.mediaProvenance(at: 1), UploadProvenance(origin: .imported))
        XCTAssertEqual(decoded.mediaProvenance(at: 2), .none, "un index hors de la ligne ne déclare rien")
    }

    func test_legacyRow_withoutTheKey_decodesAndDeclaresNothing() throws {
        let legacyJSON = """
        {"id":"x","clientMessageId":"cid_legacy","conversationId":"c1","content":"","createdAt":"2026-05-30T00:00:00Z"}
        """

        let item = try decoder.decode(OfflineQueueItem.self, from: Data(legacyJSON.utf8))

        XCTAssertNil(item.mediaProvenances)
        XCTAssertEqual(item.mediaProvenance(at: 0), .none)
    }

    func test_unknownValues_readAsAbsent_andNeverBreakTheRow() throws {
        let futureJSON = """
        {"id":"x","clientMessageId":"cid_future","conversationId":"c1","content":"","createdAt":"2026-05-30T00:00:00Z",
         "mediaProvenances":[{"origin":"teleported","audioKind":"hologram"},{"origin":"pasted","audioKind":"file"}]}
        """

        let item = try decoder.decode(OfflineQueueItem.self, from: Data(futureJSON.utf8))

        XCTAssertEqual(item.mediaProvenance(at: 0), .none)
        XCTAssertEqual(item.mediaProvenance(at: 1), UploadProvenance(origin: .pasted, audioKind: .file))
    }

    func test_forwarded_isNeverPersistedAsADeclaration() throws {
        let item = row(provenances: [UploadProvenance(origin: .forwarded, audioKind: .voice)])

        let decoded = try decoder.decode(OfflineQueueItem.self, from: encoder.encode(item))

        XCTAssertEqual(decoded.mediaProvenance(at: 0), UploadProvenance(audioKind: .voice))
    }

    func test_voicemail_keepsTheCallItFollows_acrossTheQueue() throws {
        let item = row(provenances: [UploadProvenance(origin: .captured, audioKind: .voicemail, voicemailCallId: "call_42")])

        let decoded = try decoder.decode(OfflineQueueItem.self, from: encoder.encode(item))

        XCTAssertEqual(decoded.mediaProvenance(at: 0).voicemailCallId, "call_42",
                       "une messagerie rejouée doit rester rattachée à son appel")
    }

    func test_importedFile_declaresAudioOnlyForAnAudio() {
        XCTAssertEqual(UploadProvenance.imported(mimeType: "audio/mpeg"), UploadProvenance(origin: .imported, audioKind: .file))
        XCTAssertEqual(UploadProvenance.imported(mimeType: "AUDIO/MP4").audioKind, .file)
        XCTAssertNil(UploadProvenance.imported(mimeType: "video/mp4").audioKind)
        XCTAssertNil(AudioKind.declared(forPickedMimeType: "application/pdf"))
    }
}
