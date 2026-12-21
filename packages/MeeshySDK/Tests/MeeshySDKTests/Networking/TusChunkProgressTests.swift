import XCTest
import Combine
@testable import MeeshySDK

/// **La progression d'un envoi se lit à l'octet, par pièce** (#25138). Un `PATCH` de 10 Mo ne
/// remontait rien avant son `204` : une photo de 8 Mo passait de 0 à 100 %.
final class TusChunkProgressTests: XCTestCase {

    // MARK: - La cadence d'un tronçon en vol

    func test_throttle_stepsUnderTheGranularity_areNotAdmitted() {
        let throttle = TusChunkProgressThrottle()
        let expected: Int64 = 10 * 1024 * 1024

        XCTAssertTrue(throttle.admits(sent: TusChunkProgressThrottle.granularity, expected: expected))
        XCTAssertFalse(throttle.admits(sent: TusChunkProgressThrottle.granularity + 1_000, expected: expected))
        XCTAssertTrue(throttle.admits(sent: TusChunkProgressThrottle.granularity * 2, expected: expected))
    }

    func test_throttle_theLastByte_isAlwaysAdmitted() {
        let throttle = TusChunkProgressThrottle()

        XCTAssertTrue(throttle.admits(sent: 900, expected: 900), "un petit fichier remonte au moins sa fin")
    }

    func test_throttle_aStaleOrRepeatedEcho_isNotAdmitted() {
        let throttle = TusChunkProgressThrottle()
        let expected: Int64 = 1024 * 1024
        XCTAssertTrue(throttle.admits(sent: 500_000, expected: expected))

        XCTAssertFalse(throttle.admits(sent: 500_000, expected: expected))
        XCTAssertFalse(throttle.admits(sent: 200_000, expected: expected))
    }

    func test_delegate_forwardsTheBytesWrittenOfItsChunk() {
        let forwarded = Locked([Int64]())
        let delegate = TusChunkProgressDelegate { sent in forwarded.mutate { $0.append(sent) } }
        let session = URLSession(configuration: .ephemeral)
        let task = session.dataTask(with: URL(string: "https://127.0.0.1:9")!)
        let expected = TusChunkProgressThrottle.granularity * 3

        [1_000, TusChunkProgressThrottle.granularity, TusChunkProgressThrottle.granularity + 10, expected].forEach {
            delegate.urlSession(session, task: task, didSendBodyData: 0, totalBytesSent: $0, totalBytesExpectedToSend: expected)
        }

        XCTAssertEqual(forwarded.read { $0 }, [TusChunkProgressThrottle.granularity, expected])
        task.cancel()
    }

    // MARK: - Les octets d'une pièce pendant son tronçon

    func test_inFlightBytes_addsTheChunkInFlightToTheAcceptedOffset() {
        XCTAssertEqual(TusUploadManager.inFlightBytes(chunkOffset: 10_000_000, sent: 2_500_000, fileSize: 40_000_000), 12_500_000)
    }

    func test_inFlightBytes_neverExceedsTheFile() {
        XCTAssertEqual(TusUploadManager.inFlightBytes(chunkOffset: 900, sent: 500, fileSize: 1_000), 1_000)
        XCTAssertEqual(TusUploadManager.inFlightBytes(chunkOffset: 900, sent: -5, fileSize: 1_000), 900)
    }

    // MARK: - L'étiquette de la pièce

    func test_fileUploadProgress_withoutTag_staysUntagged() {
        let line = FileUploadProgress(
            fileId: "f", fileName: "a.jpg", fileSize: 10, status: .queued,
            percentage: 0, bytesUploaded: 0, error: nil, attachmentId: nil
        )
        XCTAssertNil(line.tag)
    }

    /// La ligne de l'envoi porte l'étiquette de l'appelant dès sa mise en file : c'est par elle que la
    /// bulle retrouve SA pièce parmi les fichiers d'un même lot.
    func test_uploadFile_progressTag_travelsOnTheFileLine() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("tus-tag-\(UUID().uuidString).bin")
        try Data(repeating: 7, count: 64).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let manager = TusUploadManager(baseURL: URL(string: "https://127.0.0.1:9")!)
        let tags = Locked([String]())
        let watch = manager.progressPublisher.sink { progress in
            tags.mutate { $0.append(contentsOf: progress.files.compactMap(\.tag)) }
        }
        defer { watch.cancel() }

        let upload = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await manager.uploadFile(
                fileURL: file, mimeType: "application/octet-stream",
                credential: MeeshyRequestCredential(header: "Authorization", value: "Bearer test"),
                progressTag: "piece-42"
            )
        }
        _ = try? await upload.value

        XCTAssertFalse(tags.read { $0 }.isEmpty, "la mise en file publie la ligne de l'envoi")
        XCTAssertTrue(tags.read { $0 }.allSatisfy { $0 == "piece-42" })
    }
}
