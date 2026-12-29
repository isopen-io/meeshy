import XCTest
import GRDB
@testable import MeeshySDK

/// #26629 — un vocal envoyé pendant que la passerelle redémarre reçoit le 404 du
/// proxy. Il attend sur l'appareil, son fichier avec lui, et aucun essai n'est
/// compté : un redémarrage plus long que les cinq essais ne l'abandonne pas.
final class OutboxFlusherGatewayAbsenceTests: XCTestCase {

    func test_flush_aVoiceMessageAnsweredByTheProxy_staysPendingAndKeepsItsFile() async throws {
        let sent = try await voiceMessageAfterFlushes(answer: "404 page not found", status: 404, flushes: 6)
        defer { sent.clean() }

        XCTAssertEqual(sent.row.status, .pending)
        XCTAssertEqual(sent.row.attempts, 0)
        XCTAssertTrue(sent.isFileKept)
    }

    func test_flush_aVoiceMessageRefusedByTheGateway_isAbandonedAtOnce() async throws {
        let body = #"{"success":false,"error":"Conversation introuvable","code":"CONVERSATION_NOT_FOUND"}"#
        let sent = try await voiceMessageAfterFlushes(answer: body, status: 404, flushes: 1)
        defer { sent.clean() }

        XCTAssertEqual(sent.row.status, .exhausted)
        XCTAssertEqual(sent.row.attempts, 1)
        XCTAssertFalse(sent.isFileKept)
    }

    // MARK: - Fabrique

    private struct Sent {
        let row: OutboxRecord
        let isFileKept: Bool
        let folder: URL

        func clean() { try? FileManager.default.removeItem(at: folder) }
    }

    private func voiceMessageAfterFlushes(answer: String, status: Int, flushes: Int) async throws -> Sent {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("absence-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let voice = folder.appendingPathComponent("vocal.m4a")
        try Data(repeating: 7, count: 64).write(to: voice)

        let clientMessageId = "cid_\(UUID().uuidString.lowercased())"
        let item = OfflineQueueItem(conversationId: "c1", content: "", clientMessageId: clientMessageId, localAudioPaths: [voice.path])
        let payload = try MeeshyCoders.encoder(.persistence).encode(item)
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let now = Date()
        try await pool.write { db in
            try OutboxRecord(
                id: "vocal", kind: .sendMessage, conversationId: "c1", clientMessageId: clientMessageId,
                payload: payload, status: .pending, attempts: 0, lastError: nil,
                createdAt: now, updatedAt: now, nextAttemptAt: now
            ).insert(db)
        }

        let failure = try XCTUnwrap(Self.failure(status: status, body: answer))
        let flusher = OutboxFlusher(pool: pool, dispatcher: MockOutboxDispatcher(failure: failure))
        for _ in 0..<flushes {
            try await pool.write { db in
                try db.execute(sql: "UPDATE outbox SET nextAttemptAt = ? WHERE id = 'vocal'", arguments: [Date.distantPast])
            }
            await flusher.flush()
        }

        let row = try await pool.read { db in try XCTUnwrap(OutboxRecord.fetchOne(db, key: "vocal")) }
        return Sent(row: row, isFileKept: FileManager.default.fileExists(atPath: voice.path), folder: folder)
    }

    /// L'erreur que le transport lève vraiment pour cette réponse.
    private static func failure(status: Int, body: String) -> MeeshyError? {
        let verdict = APIFailureVerdict.classify(
            statusCode: status, data: Data(body.utf8), authKind: .bearer, rejectionPolicy: .opaque,
            dailyLimit: nil, slowMode: nil, decoder: MeeshyCoders.decoder(.api))
        guard case .thrown(let error) = verdict else { return nil }
        return error
    }
}
