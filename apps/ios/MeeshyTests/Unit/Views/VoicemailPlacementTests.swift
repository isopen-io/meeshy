import XCTest
import GRDB
@testable import MeeshySDK
@testable import Meeshy

/// **#21265 — le vocal laissé après un appel manqué se range sous le résumé de cet appel.**
/// Planche `docs/product/planche-origine-et-audios.html` § 5 : la passerelle sert `voicemailCallId` sur la pièce
/// qu'elle a gardée `voicemail` (cc862e30b0) ; iOS le décode avec tolérance, le garde dans son cache, et le fil pose
/// la messagerie juste sous la ligne de son appel. Sans résumé chargé, ou rétrogradée en vocal, elle reste à son heure.
/// Même loi que le web (`voicemailsUnderTheirCall`, 73b98354f6) et Android.
@MainActor
final class VoicemailPlacementTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa9a51e"
    private static let messageId = "6ab37099918d1dc34001a95d"
    private static let callId = "65a0c0ffee0000000000abcd"
    private static let caller = "6a9e11d7c2b84f0193ac56e1"
    private static let callee = "6a9e11d7c2b84f0193ac56e2"

    private static func payload(audioKind: String?, voicemailCallIdField: String?) -> String {
        let fields = [
            audioKind.map { "\"audioKind\":\"\($0)\"" },
            voicemailCallIdField.map { "\"voicemailCallId\":\($0)" }
        ].compactMap { $0 }
        let extra = fields.isEmpty ? "" : "," + fields.joined(separator: ",")
        return """
        {"id":"\(messageId)","conversationId":"\(conversationId)","senderId":"\(caller)",
         "messageType":"audio","messageSource":"user",
         "attachments":[{"id":"6ab37099918d1dc34001a95e","fileName":"vm.m4a","mimeType":"audio/mp4","fileSize":12,"fileUrl":"https://x/vm.m4a"\(extra)}],
         "isEncrypted":false,"createdAt":"2026-12-01T10:01:30.000Z","updatedAt":"2026-12-01T10:01:30.000Z"}
        """
    }

    private func decode(_ json: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    // MARK: - Décodage tolérant

    func test_decode_servedVoicemailCallId_reachesTheAttachment() throws {
        let api = try decode(Self.payload(audioKind: "voicemail", voicemailCallIdField: "\"\(Self.callId)\""))

        XCTAssertEqual(api.attachments?.first?.voicemailCallId, Self.callId)
        let message = api.toMessage(currentUserId: Self.callee)
        XCTAssertEqual(message.attachments.first?.voicemailCallId, Self.callId)
        XCTAssertEqual(message.attachments.first?.followedCallId, Self.callId)
    }

    func test_decode_absentVoicemailCallId_isNil() throws {
        let api = try decode(Self.payload(audioKind: "voice", voicemailCallIdField: nil))

        XCTAssertNil(api.attachments?.first?.voicemailCallId)
    }

    func test_decode_malformedVoicemailCallId_isNil_andTheAttachmentStillDecodes() throws {
        for malformed in ["42", "\"\"", "\"   \"", "{\"id\":\"x\"}", "null", "true"] {
            let api = try decode(Self.payload(audioKind: "voicemail", voicemailCallIdField: malformed))

            XCTAssertEqual(api.attachments?.count, 1, "la pièce survit à \(malformed)")
            XCTAssertNil(api.attachments?.first?.voicemailCallId, "\(malformed) vaut absent")
        }
    }

    func test_followedCallId_onlyForAVoicemail() {
        let voice = MeeshyMessageAttachment(mimeType: "audio/mp4", audioKind: .voice, voicemailCallId: Self.callId)

        XCTAssertNil(voice.followedCallId, "un vocal rétrogradé ne suit aucun appel")
    }

    // MARK: - Le cache

    func test_upsert_voicemailCallId_survivesTheCache() async throws {
        let dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        let actor = MessagePersistenceActor(dbWriter: dbQueue)

        try await actor.upsertFromAPIMessages([try decode(Self.payload(audioKind: "voicemail", voicemailCallIdField: "\"\(Self.callId)\""))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        let attachment = try XCTUnwrap(row.toMessage(currentUserId: Self.callee).attachments.first)
        XCTAssertEqual(attachment.audioKind, .voicemail)
        XCTAssertEqual(attachment.voicemailCallId, Self.callId)
    }

    func test_cachedBlobWrittenBeforeTheField_decodesWithoutIt() throws {
        let blob = try JSONEncoder().encode([MeeshyMessageAttachment(mimeType: "audio/mp4", audioKind: .voice)])
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: blob) as? [[String: Any]])
        json[0].removeValue(forKey: "voicemailCallId")
        let legacy = try JSONSerialization.data(withJSONObject: json)

        let decoded = try JSONDecoder().decode([MeeshyMessageAttachment].self, from: legacy)

        XCTAssertNil(decoded.first?.voicemailCallId)
    }

    // MARK: - Le rangement dans le fil

    private func at(_ seconds: TimeInterval) -> Date {
        Date(timeIntervalSince1970: 1_796_119_200 + seconds)
    }

    private func record(_ localId: String, at seconds: TimeInterval, sender: String = caller) -> MessageRecord {
        MessageRecord(
            localId: localId, serverId: localId,
            conversationId: Self.conversationId, senderId: sender,
            content: nil, originalLanguage: "fr",
            messageType: "text", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: nil, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: nil,
            pinnedAt: nil, pinnedBy: nil,
            senderName: nil, senderUsername: nil,
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: at(seconds), sentAt: nil,
            deliveredAt: nil, readAt: nil, updatedAt: at(seconds),
            attachmentsJson: nil, reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil,
            changeVersion: 0
        )
    }

    private func callNotice(_ localId: String, at seconds: TimeInterval, callId: String = callId) throws -> MessageRecord {
        var notice = record(localId, at: seconds)
        notice.messageType = "system"
        notice.messageSource = "system"
        notice.callSummaryJson = try JSONEncoder().encode(CallSummaryMetadata(
            callId: callId, initiatorId: Self.caller, callType: .audio, outcome: .missed,
            durationSeconds: 0, bytesTotal: nil, bytesEstimated: false, networkQuality: nil
        ))
        return notice
    }

    private func voice(_ localId: String, at seconds: TimeInterval, kind: AudioKind, callId: String? = callId) throws -> MessageRecord {
        var message = record(localId, at: seconds)
        message.messageType = "audio"
        message.attachmentsJson = try JSONEncoder().encode([
            MeeshyMessageAttachment(id: "\(localId)-a", mimeType: "audio/mp4", audioKind: kind, voicemailCallId: callId)
        ])
        return message
    }

    func test_placement_aMessageBetweenTheCallAndItsVoicemail_goesAfterIt() throws {
        let window = [
            try callNotice("call", at: 0),
            record("other", at: 20, sender: Self.callee),
            try voice("vm", at: 90, kind: .voicemail),
        ]

        XCTAssertEqual(VoicemailPlacement.underTheirCall(window).map(\.localId), ["call", "vm", "other"])
    }

    func test_placement_withoutItsCallSummary_stayAtItsTime() throws {
        let window = [
            try callNotice("call", at: 0, callId: "65a0c0ffee0000000000ffff"),
            record("other", at: 20, sender: Self.callee),
            try voice("vm", at: 90, kind: .voicemail),
        ]

        XCTAssertEqual(VoicemailPlacement.underTheirCall(window).map(\.localId), ["call", "other", "vm"])
    }

    func test_placement_demotedToAVoice_staysAtItsTime() throws {
        let window = [
            try callNotice("call", at: 0),
            record("other", at: 20, sender: Self.callee),
            try voice("vm", at: 90, kind: .voice),
        ]

        XCTAssertEqual(VoicemailPlacement.underTheirCall(window).map(\.localId), ["call", "other", "vm"])
    }

    func test_placement_anOrdinaryWindow_isReturnedUnchanged() throws {
        let window = [
            record("a", at: 0),
            try voice("v", at: 10, kind: .voice, callId: nil),
            record("b", at: 20, sender: Self.callee),
        ]

        XCTAssertEqual(VoicemailPlacement.underTheirCall(window).map(\.localId), ["a", "v", "b"])
    }

    func test_placement_twoSummariesOfTheSameCall_theVoicemailFollowsTheLast_once() throws {
        let window = [
            try callNotice("live", at: 0),
            record("other", at: 20, sender: Self.callee),
            try callNotice("call", at: 40),
            record("later", at: 60, sender: Self.callee),
            try voice("vm", at: 90, kind: .voicemail),
        ]

        XCTAssertEqual(VoicemailPlacement.underTheirCall(window).map(\.localId), ["live", "other", "call", "vm", "later"])
    }

    func test_snapshotPrep_laysTheVoicemailUnderItsCall_andGroupsByTheDisplayedOrder() throws {
        let window = [
            try callNotice("call", at: 0),
            record("other", at: 20, sender: Self.callee),
            try voice("vm", at: 90, kind: .voicemail),
        ]
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!

        let prep = MessageListSnapshotPrep(records: window, calendar: calendar)

        XCTAssertEqual(prep.messageItems, [
            .message(localId: "other"), .message(localId: "vm"), .message(localId: "call"),
        ])
        XCTAssertEqual(prep.displayedRecords.map(\.localId), ["call", "vm", "other"])
        XCTAssertEqual(prep.displayedIndex(of: "vm"), 1)
    }
}
