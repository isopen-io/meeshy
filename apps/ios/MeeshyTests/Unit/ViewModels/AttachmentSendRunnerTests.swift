import XCTest
import Combine
@testable import Meeshy
@testable import MeeshySDK

@MainActor
private final class Journal {
    var entries: [String] = []
    func add(_ entry: String) { entries.append(entry) }
}

private struct UploadBoom: LocalizedError {
    var errorDescription: String? { "boom" }
}

@MainActor
private final class MockAttachmentSendHost: AttachmentSendHosting {
    let conversationId = "conv_1"
    var messageTranscriptions: [String: MessageTranscription] = [:]
    var messageTranscriptionsByAttachment: [String: MessageTranscription] = [:]
    var sent: [OutgoingMessage] = []
    var rekeyedWhenSending: [Bool] = []
    var acceptsSend: (OutgoingMessage) -> Bool = { _ in true }
    var refusal = SendFailure.ineligible
    var endToEndPieceRefusal: EndToEndSendRefusal?
    var rowsPointingToLocalFile: Set<String> = []
    var endToEndSealsPieces = false
    var endToEndRecipientRefusal: EndToEndSendRefusal?
    let journal: Journal

    init(journal: Journal) { self.journal = journal }

    func optimisticRowPointsToLocalFile(tempId: String) -> Bool { rowsPointingToLocalFile.contains(tempId) }

    func send(_ outgoing: OutgoingMessage) async -> Result<SentMessageReceipt, SendFailure> {
        sent.append(outgoing)
        rekeyedWhenSending.append(messageTranscriptionsByAttachment["srv_voice"] != nil)
        journal.add("send:\(outgoing.reusedClientMessageId?.rawValue ?? "-")")
        guard acceptsSend(outgoing) else { return .failure(refusal) }
        return .success(SentMessageReceipt(clientMessageId: outgoing.reusedClientMessageId ?? MessageID("cid_none"), delivery: .queuedOffline))
    }

    func recordSendFailure(tempId: String, error: any Error) async {
        journal.add("recordFailure:\(tempId)")
    }

    func markOptimisticMediaFailed(tempId: String, reason: String) async {
        journal.add("markFailed:\(tempId):\(reason)")
    }
}

@MainActor
private final class MockMediaGroupUploader: MediaGroupUploading {
    var failures: [String: any Error] = [:]
    let journal: Journal

    init(journal: Journal) { self.journal = journal }

    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (String, String) -> Void
    ) async throws -> UploadedMediaGroup {
        journal.add("upload:\(send.tempId)")
        if let failure = failures[send.tempId] { throw failure }
        for item in items { didPromote(item.attachmentId, "srv_\(item.attachmentId)") }
        return UploadedMediaGroup(
            ids: items.map { "srv_\($0.attachmentId)" },
            attachments: items.map { MeeshyMessageAttachment(id: "srv_\($0.attachmentId)", uploadedBy: currentUserId) }
        )
    }
}

@MainActor
private final class MockAttachmentGroupQueue: AttachmentGroupQueueing {
    var offlineResult = true
    var requeueResult = true
    var onEnqueueOffline: () -> Void = {}
    let journal: Journal

    init(journal: Journal) { self.journal = journal }

    func enqueueOffline(_ send: OutgoingMediaGroup, mediaFiles: [String: URL]) async -> Bool {
        journal.add("enqueueOffline:\(send.tempId)")
        onEnqueueOffline()
        return offlineResult
    }

    func requeueAfterOnlineFailure(_ send: OutgoingMediaGroup, mediaFiles: [String: URL]) async -> Bool {
        journal.add("requeue:\(send.tempId)")
        return requeueResult
    }
}

@MainActor
private final class FakeVoiceTranscriber: VoiceNoteLocalTranscribing {
    var known: [String: MessageTranscription] = [:]
    var discarded: [String] = []

    func beginTranscription(attachmentId: String, audioURL: URL, durationMs: Int, languageCode: String) {}
    func transcription(for attachmentId: String) -> MessageTranscription? { known[attachmentId] }
    func awaitTranscription(for attachmentId: String) async -> MessageTranscription? { known[attachmentId] }
    func discard(attachmentId: String) { discarded.append(attachmentId) }
}

@MainActor
private final class SpyFeedback: AttachmentSendFeedbackGiving {
    let journal: Journal
    init(journal: Journal) { self.journal = journal }
    func sendSucceeded() { journal.add("succeeded") }
    func sendFailed() { journal.add("failed") }
    func showError(_ message: String) { journal.add("toast:\(message)") }
}

/// Le chiffrement sur l'appareil, simulé : il rend un pointeur par source, ou échoue.
private final class FakePieceSealer: EndToEndPieceSealing, @unchecked Sendable {
    /// Un identifiant serveur (24 hexadécimaux) dérivé de l'identifiant local.
    static func blobId(_ localId: String) -> String {
        String(localId.utf8.map { String(format: "%02x", $0) }.joined().prefix(24)).padding(toLength: 24, withPad: "0", startingAt: 0)
    }
    var failure: (any Error)?
    private(set) var sealed: [[EndToEndPieceSource]] = []

    func seal(_ sources: [EndToEndPieceSource]) async throws -> [E2EEAttachmentPointer] {
        sealed.append(sources)
        if let failure { throw failure }
        return sources.map { source in
            E2EEAttachmentPointer(
                id: Self.blobId(source.localId), key: Data(repeating: 1, count: 64), digest: Data(repeating: 2, count: 32),
                size: 10, contentType: source.contentType, fileName: source.fileName, kind: source.kind
            )
        }
    }
}

@MainActor
final class AttachmentSendRunnerTests: XCTestCase {

    private typealias Planned = MultiAttachmentSendPlanner.PlannedMessage

    private struct Fixture {
        let runner: AttachmentSendRunner
        let host: MockAttachmentSendHost
        let uploader: MockMediaGroupUploader
        let queue: MockAttachmentGroupQueue
        let network: FakeNetworkMonitor
        let transcriber: FakeVoiceTranscriber
        let journal: Journal
        let pieces: FakePieceSealer
        let unsent: UnsentPieces
    }

    private let place = SharedPlace(latitude: 48.85, longitude: 2.35, name: "Paris")
    private let failureToast = "Échec de l'envoi de la pièce jointe"

    private func makeSUT(
        online: Bool = true, hasSession: Bool = true, localFilePoll: Duration = .seconds(5),
        journalsOrigins: Bool = false, sealsPieces: Bool = false,
        linkOrigins: @escaping @MainActor ([String: String]) -> Void = { _ in }
    ) -> Fixture {
        let journal = Journal()
        let pieces = FakePieceSealer()
        let unsent = UnsentPieces()
        let host = MockAttachmentSendHost(journal: journal)
        let uploader = MockMediaGroupUploader(journal: journal)
        let queue = MockAttachmentGroupQueue(journal: journal)
        let network = FakeNetworkMonitor(isOnline: online)
        let transcriber = FakeVoiceTranscriber()
        let session = AttachmentUploadSession(
            uploader: uploader,
            progress: Empty<UploadQueueProgress, Never>(completeImmediately: false).eraseToAnyPublisher()
        )
        let runner = AttachmentSendRunner(
            host: host,
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, sent in journal.add("restorePlace:\(sent)") },
                setProgress: { _, _, _ in },
                abortUpload: { journal.add("abort") },
                linkOrigins: { serverIds in
                    if journalsOrigins { journal.add("origins:\(serverIds.keys.sorted().joined(separator: ","))") }
                    linkOrigins(serverIds)
                },
                keepForRetry: { unsent.hold($0) }
            ),
            network: network,
            uploadSession: { _ in hasSession ? session : nil },
            outbox: { _, _ in queue },
            transcriber: transcriber,
            feedback: SpyFeedback(journal: journal),
            localFilePoll: localFilePoll,
            endToEndPieces: { hasSession ? pieces : nil }
        )
        host.endToEndSealsPieces = sealsPieces
        return Fixture(runner: runner, host: host, uploader: uploader, queue: queue, network: network, transcriber: transcriber, journal: journal, pieces: pieces, unsent: unsent)
    }

    private func attachment(_ id: String, mimeType: String = "image/jpeg") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: id, mimeType: mimeType)
    }

    private func send(
        _ tempId: String, kind: MultiAttachmentSendPlanner.Kind = .visual, attachmentIds: [String],
        carriesReply: Bool = false, text: String? = nil
    ) -> OutgoingMediaGroup {
        let mimeType = kind == .audio ? "audio/mp4" : "image/jpeg"
        let attachments = attachmentIds.map { attachment($0, mimeType: mimeType) }
        return OutgoingMediaGroup(
            group: Planned(kind: kind, attachments: attachments, text: text, carriesReply: carriesReply),
            tempId: tempId, locals: attachments
        )
    }

    private func makeBatch(
        sends: [OutgoingMediaGroup],
        textGroup: Planned? = nil,
        textTempId: String? = nil,
        place: SharedPlace? = nil,
        relation: MessageRelation = .none,
        protection: MessageProtectionIntent = .none
    ) -> AttachmentSendBatch {
        let mediaFiles = Dictionary(
            uniqueKeysWithValues: sends.flatMap(\.group.attachments).map { ($0.id, URL(fileURLWithPath: "/tmp/\($0.id).bin")) }
        )
        return AttachmentSendBatch(
            plan: sends.map(\.group) + (textGroup.map { [$0] } ?? []),
            mediaGroupSends: sends, mediaFiles: mediaFiles, thumbnails: [:],
            textGroup: textGroup, textTempId: textTempId, place: place, relation: relation,
            replyToId: relation.replyToId, protection: protection, language: "fr",
            currentUserId: "me", guestAllowedKinds: [.image]
        )
    }

    func test_run_uploadedGroup_linksLibraryPiecesToTheirServerIdsBeforeSending() async throws {
        let suite = "AttachmentSendRunnerTests.origins.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let ledger = SentMediaOriginLedger(defaults: defaults)
        let libraryAssetLinks = ["a1": "asset-A", "elsewhere": "asset-Z"]
        let fx = makeSUT(journalsOrigins: true, linkOrigins: { serverIds in
            ledger.link(GallerySaveLaw.originLinks(serverIdsByLocalId: serverIds, libraryAssetLinks: libraryAssetLinks))
        })

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a1", "a2"])]))

        XCTAssertEqual(fx.journal.entries, ["upload:t1", "origins:a1,a2", "send:t1", "succeeded"])
        XCTAssertEqual(ledger.originAssetId(forAttachment: "srv_a1"), "asset-A")
        XCTAssertNil(ledger.originAssetId(forAttachment: "srv_a2"))
        XCTAssertNil(ledger.originAssetId(forAttachment: "a1"))
    }

    func test_run_eachGroup_linksOnlyItsOwnPieces() async {
        var linked: [[String: String]] = []
        let fx = makeSUT(linkOrigins: { linked.append($0) })

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a1"]), send("t2", attachmentIds: ["b1"])]))

        XCTAssertEqual(linked, [["a1": "srv_a1"], ["b1": "srv_b1"]])
    }

    func test_run_failedUpload_linksNoOrigin() async {
        let fx = makeSUT(journalsOrigins: true)
        fx.uploader.failures["t1"] = UploadBoom()

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a1"])]))

        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("origins:") })
    }

    func test_run_offline_linksNoOrigin() async {
        let fx = makeSUT(online: false, journalsOrigins: true)

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a1"])]))

        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("origins:") })
    }

    func test_run_uploadsGroupsInPlanOrder_andSendsEachWithItsTempId() async {
        let fx = makeSUT()
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a1", "a2"]), send("t2", attachmentIds: ["b1"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t1", "t2"])
        XCTAssertEqual(fx.host.sent.map { $0.attachments.ids }, [["srv_a1", "srv_a2"], ["srv_b1"]])
        XCTAssertEqual(Array(fx.journal.entries.prefix(4)), ["upload:t1", "send:t1", "upload:t2", "send:t2"])
    }

    func test_run_relationTravelsOnlyOnTheGroupThatCarriesTheReply() async {
        let fx = makeSUT()
        let relation = MessageRelation.reply(to: MessageID("m1"), citing: nil)
        let batch = makeBatch(
            sends: [send("t1", attachmentIds: ["a"], carriesReply: true), send("t2", attachmentIds: ["b"])],
            relation: relation
        )

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map(\.relation), [relation, .none])
    }

    func test_run_protectionTravelsOnEveryMessage() async {
        let fx = makeSUT()
        let protection = MessageProtectionIntent(isViewOnce: true)
        let text = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)
        let batch = makeBatch(
            sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])],
            textGroup: text, textTempId: "cid_text", protection: protection
        )

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.count, 3)
        XCTAssertTrue(fx.host.sent.allSatisfy { $0.protection == protection })
        XCTAssertTrue(fx.host.sent.allSatisfy { $0.originalLanguage == "fr" })
    }

    func test_run_sendsTextLast_reusingTextTempId_withPlace_thenRestoresPlace() async {
        let fx = makeSUT()
        let text = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])], textGroup: text, textTempId: "cid_text", place: place)

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries.suffix(3), ["send:cid_text", "restorePlace:true", "succeeded"])
        XCTAssertEqual(fx.host.sent.last?.content, "Salut")
        XCTAssertEqual(fx.host.sent.last?.location, place)
        XCTAssertEqual(fx.host.sent.last?.attachments, OutgoingAttachments.none)
    }

    func test_run_textGroupCarryingTheReply_sendsItWithTheRelation() async {
        let fx = makeSUT()
        let relation = MessageRelation.reply(to: MessageID("m1"), citing: nil)
        let text = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: true)
        let batch = makeBatch(sends: [], textGroup: text, textTempId: "cid_text", relation: relation)

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map(\.relation), [relation])
    }

    func test_run_placeOnly_sendsEmptyContentWithNoneRelation() async {
        let fx = makeSUT()
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])], textTempId: "cid_place", place: place)

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.last?.content, "")
        XCTAssertEqual(fx.host.sent.last?.relation, MessageRelation.none)
        XCTAssertEqual(fx.host.sent.last?.reusedClientMessageId?.rawValue, "cid_place")
        XCTAssertEqual(fx.host.sent.last?.location, place)
    }

    func test_run_offline_enqueuesEachGroup_withoutUploading() async {
        let fx = makeSUT(online: false)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries.prefix(2), ["enqueueOffline:t1", "enqueueOffline:t2"])
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("upload:") })
        XCTAssertTrue(fx.host.sent.isEmpty)
    }

    func test_run_offline_kernelPiece_failsItsBubbleWithTheReason_andNeverEntersTheOutbox() async {
        let fx = makeSUT(online: false)
        var kernel = send("t1", attachmentIds: ["k"])
        kernel.carriesKernelPiece = true
        let batch = makeBatch(sends: [kernel, send("t2", attachmentIds: ["b"])])

        await fx.runner.run(batch)

        XCTAssertEqual(Array(fx.journal.entries.prefix(2)), ["markFailed:t1:\(KernelPieceCopy.onlineOnly)", "enqueueOffline:t2"])
    }

    func test_run_onlineFailure_kernelPiece_isNeverRequeued_andSaysWhatStoppedIt() async {
        let causes: [(any Error, String)] = [(UploadBoom(), failureToast), (URLError(.timedOut), String(localized: "kernel.error.serverSilent"))]
        for (cause, said) in causes {
            let fx = makeSUT()
            fx.uploader.failures["t1"] = cause
            var kernel = send("t1", attachmentIds: ["k"])
            kernel.carriesKernelPiece = true
            await fx.runner.run(makeBatch(sends: [kernel]))
            XCTAssertEqual(fx.journal.entries, ["upload:t1", "recordFailure:t1", "markFailed:t1:\(said)", "failed", "toast:\(said)"])
        }
    }

    func test_run_rereadsTheNetworkForEachGroup() async {
        let fx = makeSUT(online: false)
        fx.queue.onEnqueueOffline = { fx.network.isOnline = true }
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])])

        await fx.runner.run(batch)

        XCTAssertEqual(Array(fx.journal.entries.prefix(3)), ["enqueueOffline:t1", "upload:t2", "send:t2"])
    }

    func test_run_onlineUploadFailure_recordsFailureBeforeRequeue() async {
        let fx = makeSUT()
        fx.uploader.failures["t1"] = UploadBoom()
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries, ["upload:t1", "recordFailure:t1", "requeue:t1", "succeeded"])
    }

    func test_run_requeueImpossible_marksFailedWithUploadFailureReason() async {
        let fx = makeSUT()
        fx.uploader.failures["t1"] = UploadBoom()
        fx.queue.requeueResult = false
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries, ["upload:t1", "recordFailure:t1", "requeue:t1", "markFailed:t1:boom", "failed", "toast:\(failureToast)"])
    }

    func test_run_guestRefusal_marksFailedWithGuestCopy_andNeverRequeues() async {
        let fx = makeSUT()
        let refusal = GuestAttachmentRefusal(reason: .tooLarge)
        fx.uploader.failures["t1"] = refusal
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        let reason = GuestAttachmentCopy.serverRefusal(refusal, kinds: [.image])
        XCTAssertEqual(fx.journal.entries.prefix(3), ["upload:t1", "recordFailure:t1", "markFailed:t1:\(reason)"])
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("requeue:") })
    }

    func test_run_withoutCredential_abortsUpload_restoresPlace_showsError_sendsNothing() async {
        let fx = makeSUT(hasSession: false)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])], place: place)

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries, ["abort", "markFailed:t1:\(failureToast)", "toast:\(failureToast)", "restorePlace:false"],
                       "la bulle propose de réessayer, elle ne reste pas sur l'horloge")
        XCTAssertTrue(fx.host.sent.isEmpty)
    }

    func test_run_audioGroup_awaitsLocalTranscriptions_placesThemOnTempId_thenRekeysOnServerIdBeforeSend() async {
        let fx = makeSUT()
        let transcription = MessageTranscription(attachmentId: "voice", text: "Bonjour", language: "fr")
        fx.transcriber.known["voice"] = transcription
        let batch = makeBatch(sends: [send("t_audio", kind: .audio, attachmentIds: ["voice"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.messageTranscriptions["t_audio"], transcription)
        XCTAssertEqual(fx.host.messageTranscriptionsByAttachment["voice"], transcription)
        XCTAssertEqual(fx.host.messageTranscriptionsByAttachment["srv_voice"], transcription.rekeyed(attachmentId: "srv_voice"))
        XCTAssertEqual(fx.transcriber.discarded, ["voice"])
        XCTAssertEqual(fx.host.rekeyedWhenSending, [true])
    }

    func test_run_audioGroupWithoutLocalTranscription_placesNothing() async {
        let fx = makeSUT()
        let batch = makeBatch(sends: [send("t_audio", kind: .audio, attachmentIds: ["voice"])])

        await fx.runner.run(batch)

        XCTAssertTrue(fx.host.messageTranscriptions.isEmpty)
        XCTAssertTrue(fx.host.messageTranscriptionsByAttachment.isEmpty)
        XCTAssertTrue(fx.transcriber.discarded.isEmpty)
    }

    func test_run_allFailed_errorFeedback() async {
        let fx = makeSUT()
        fx.host.acceptsSend = { _ in false }
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries.suffix(2), ["failed", "toast:\(failureToast)"])
    }

    func test_run_anySuccess_successFeedback() async {
        let fx = makeSUT()
        fx.host.acceptsSend = { $0.reusedClientMessageId?.rawValue == "t2" }
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])])

        await fx.runner.run(batch)

        XCTAssertEqual(fx.journal.entries.last, "succeeded")
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("toast:") })
    }
    // MARK: - Conversation chiffrée de bout en bout (#11379)

    func test_run_e2ee_neTeleverseNiNeMetEnFileAucunePiece() async {
        let fx = makeSUT()
        fx.host.endToEndPieceRefusal = .contentUnsealable
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])])

        await fx.runner.run(batch)

        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("upload:") }, "le fichier partirait en clair")
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("enqueueOffline:") || $0.hasPrefix("requeue:") })
        XCTAssertTrue(fx.host.sent.isEmpty)
        let reason = EndToEndSendRefusal.contentUnsealable.userMessage
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:") }, ["markFailed:t1:\(reason)", "markFailed:t2:\(reason)"])
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("toast:") }, ["toast:\(reason)"])
    }

    func test_run_e2eeHorsLigne_rienNEntreDansLOutbox() async {
        let fx = makeSUT(online: false)
        fx.host.endToEndPieceRefusal = .contentUnsealable
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("enqueueOffline:") })
    }

    func test_run_e2ee_leTexteDuLotPassePourtantParLEnvoiScelle() async {
        let fx = makeSUT()
        fx.host.endToEndPieceRefusal = .contentUnsealable
        let textGroup = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])], textGroup: textGroup, textTempId: "t_text")

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t_text"])
        XCTAssertEqual(fx.host.sent.first?.attachments.ids, nil)
    }

    // MARK: - Pièces chiffrées sur l'appareil (#10789)

    func test_run_e2ee_chiffreChaquePieceSurLAppareil_etNEnvoieQueSesBlobsEtSesPointeurs() async {
        let fx = makeSUT(sealsPieces: true)
        fx.host.endToEndPieceRefusal = .contentUnsealable
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a1", "a2"]), send("t2", kind: .audio, attachmentIds: ["v1"])])

        await fx.runner.run(batch)

        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("upload:") }, "aucune pièce ne part par la porte en clair")
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("enqueueOffline:") || $0.hasPrefix("requeue:") })
        XCTAssertEqual(fx.pieces.sealed.map { $0.map(\.localId) }, [["a1", "a2"], ["v1"]])
        XCTAssertEqual(fx.pieces.sealed.last?.first?.contentType, "audio/mp4")
        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t1", "t2"])
        let ids = [["a1", "a2"], ["v1"]].map { $0.map(FakePieceSealer.blobId) }
        XCTAssertEqual(fx.host.sent.map { $0.attachments.ids }, ids)
        XCTAssertEqual(fx.host.sent.map { $0.attachments.sealed?.map(\.id) }, ids)
        XCTAssertTrue(fx.host.sent.allSatisfy { $0.attachments.previews == nil && $0.attachments.isFullySealed })
        XCTAssertEqual(fx.journal.entries.last, "succeeded")
    }

    func test_run_e2eeHorsLigne_rienNeSeChiffreNiNEntreDansLOutbox_etLaBulleLeDit() async {
        let fx = makeSUT(online: false, sealsPieces: true)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertTrue(fx.pieces.sealed.isEmpty)
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("enqueueOffline:") || $0.hasPrefix("upload:") })
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:") }, ["markFailed:t1:\(EndToEndSendRefusal.outboxUnsealable.userMessage)"])
        XCTAssertTrue(fx.host.sent.isEmpty)
    }

    func test_run_e2ee_unChiffrementOuUnTeleversementEnEchec_neRepartJamaisEnClair() async {
        let fx = makeSUT(sealsPieces: true)
        fx.pieces.failure = UploadBoom()
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertTrue(fx.host.sent.isEmpty)
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("upload:") || $0.hasPrefix("requeue:") || $0.hasPrefix("enqueueOffline:") })
        let reason = EndToEndSendRefusal.pieceUploadFailed.userMessage
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:") }, ["markFailed:t1:\(reason)"])
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("toast:") }, ["toast:\(reason)"])
    }

    func test_run_e2eeSansSession_rienNePart() async {
        let fx = makeSUT(hasSession: false, sealsPieces: true)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertTrue(fx.host.sent.isEmpty)
        XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("upload:") })
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:") }.count, 1)
    }

    /// D8 (#22890) — la légende d'un groupe scellé garde l'origine déclarée de son texte, comme la voie en clair :
    /// le scelleur la met dans le contenu chiffré.
    func test_run_e2eeCaption_keepsTheDeclaredTextOrigin() async {
        let fx = makeSUT(sealsPieces: true)
        var batch = makeBatch(sends: [send("t1", attachmentIds: ["a"], text: "Avec plaisir")])
        batch.textOrigin = .suggested

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map(\.origin), [.suggested])
    }

    func test_run_e2ee_leTexteDuLotPartAussi_scelle() async {
        let fx = makeSUT(sealsPieces: true)
        let textGroup = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])], textGroup: textGroup, textTempId: "t_text")

        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t1", "t_text"])
    }

    func test_run_e2eeDansUneConversationNonScellable_neChiffreNiNeTeleverseRien() async {
        let fx = makeSUT(sealsPieces: true)
        fx.host.endToEndRecipientRefusal = .recipientUnsealable
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertTrue(fx.pieces.sealed.isEmpty, "aucun blob orphelin")
        XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:") }, ["markFailed:t1:\(EndToEndSendRefusal.recipientUnsealable.userMessage)"])
    }

    func test_run_e2ee_unRefusDeLEnvoiScelle_garde_sonMotif() async {
        let fx = makeSUT(sealsPieces: true)
        fx.host.acceptsSend = { _ in false }
        let batch = makeBatch(sends: [send("t1", attachmentIds: ["a"])])

        await fx.runner.run(batch)

        XCTAssertFalse(fx.journal.entries.contains { $0.contains(EndToEndSendRefusal.pieceUploadFailed.userMessage) },
                       "le motif de l'envoi refusé n'est pas remplacé par un échec de téléversement")
    }
}

// MARK: - Chaque bulle en cours d'envoi montre SA progression (#14702)

/// Une session TUS par bulle : son téléverseur publie, pendant la montée, la
/// fraction propre à CE groupe sur le flux de SA session.
@MainActor
private final class ProgressEmittingUploader: MediaGroupUploading {
    let subject: PassthroughSubject<UploadQueueProgress, Never>
    let percents: [Double]

    init(subject: PassthroughSubject<UploadQueueProgress, Never>, percents: [Double]) {
        self.subject = subject
        self.percents = percents
    }

    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (String, String) -> Void
    ) async throws -> UploadedMediaGroup {
        for percent in percents {
            subject.send(UploadQueueProgress(
                files: [], totalFiles: 1, completedFiles: 0,
                totalBytes: 100, uploadedBytes: Int64(percent), globalPercentage: percent
            ))
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        return UploadedMediaGroup(
            ids: items.map { "srv_\($0.attachmentId)" },
            attachments: items.map { MeeshyMessageAttachment(id: "srv_\($0.attachmentId)", uploadedBy: currentUserId) }
        )
    }
}

extension AttachmentSendRunnerTests {

    private func progressRunner(
        store: MessageUploadProgressStore,
        percentsBySession: [[Double]]
    ) -> (runner: AttachmentSendRunner, sessionsOpened: () -> Int) {
        let journal = Journal()
        var opened = 0
        let runner = AttachmentSendRunner(
            host: MockAttachmentSendHost(journal: journal),
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in },
                setProgress: { tempId, sent, total in store.report(sent: sent, total: total, for: tempId) },
                abortUpload: {}
            ),
            network: FakeNetworkMonitor(isOnline: true),
            uploadSession: { _ in
                let percents = percentsBySession[min(opened, percentsBySession.count - 1)]
                opened += 1
                let subject = PassthroughSubject<UploadQueueProgress, Never>()
                return AttachmentUploadSession(
                    uploader: ProgressEmittingUploader(subject: subject, percents: percents),
                    progress: subject.eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in MockAttachmentGroupQueue(journal: journal) },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: journal)
        )
        return (runner, { opened })
    }

    /// LE témoin de la correspondance tempId → progression : deux bulles d'un
    /// même lot, deux sessions, deux progressions qui ne se mélangent pas.
    func test_run_twoGroupsInOneBatch_eachBubbleReceivesItsOwnSessionProgress() async {
        let store = MessageUploadProgressStore()
        store.begin(["t_video", "t_photo"])
        let sut = progressRunner(store: store, percentsBySession: [[10, 35], [80]])
        let batch = makeBatch(sends: [send("t_video", attachmentIds: ["v"]), send("t_photo", attachmentIds: ["p"])])

        await sut.runner.run(batch)

        XCTAssertEqual(sut.sessionsOpened(), 2)
        XCTAssertEqual(store.progress(for: "t_video")?.percent, 35)
        XCTAssertEqual(store.progress(for: "t_photo")?.percent, 80)
    }

    /// Deux lots EN VOL ensemble (#14696) : chaque bulle avance à son rythme.
    func test_run_twoBatchesInFlight_eachBubbleShowsItsOwnProgress() async {
        let store = MessageUploadProgressStore()
        store.begin(["t_long_video", "t_photo"])
        let first = progressRunner(store: store, percentsBySession: [[5, 12, 20]])
        let second = progressRunner(store: store, percentsBySession: [[60, 100]])

        let videoBatch = makeBatch(sends: [send("t_long_video", attachmentIds: ["v"])])
        let photoBatch = makeBatch(sends: [send("t_photo", attachmentIds: ["p"])])
        let video = Task { await first.runner.run(videoBatch) }
        let photo = Task { await second.runner.run(photoBatch) }
        await video.value
        await photo.value

        XCTAssertEqual(store.progress(for: "t_long_video")?.percent, 20)
        XCTAssertEqual(store.progress(for: "t_photo")?.percent, 100)
    }

    /// Une session qui ne se crée pas (plus d'identifiant de requête) ne prête PAS la
    /// progression de la précédente : la 2e bulle garde son horloge, pas le 100 % de la 1re.
    func test_run_secondSessionMissing_secondBubbleKeepsItsClock() async {
        let store = MessageUploadProgressStore()
        store.begin(["t_video", "t_photo"])
        let journal = Journal()
        var opened = 0
        let runner = AttachmentSendRunner(
            host: MockAttachmentSendHost(journal: journal),
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in },
                setProgress: { tempId, sent, total in store.report(sent: sent, total: total, for: tempId) },
                abortUpload: {}
            ),
            network: FakeNetworkMonitor(isOnline: true),
            uploadSession: { _ in
                opened += 1
                guard opened == 1 else { return nil }
                let subject = PassthroughSubject<UploadQueueProgress, Never>()
                return AttachmentUploadSession(
                    uploader: ProgressEmittingUploader(subject: subject, percents: [60, 100]),
                    progress: subject.eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in MockAttachmentGroupQueue(journal: journal) },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: journal)
        )

        await runner.run(makeBatch(sends: [send("t_video", attachmentIds: ["v"]), send("t_photo", attachmentIds: ["p"])]))

        XCTAssertEqual(store.progress(for: "t_video")?.percent, 100)
        XCTAssertNil(store.progress(for: "t_photo")?.percent)
    }

    /// Hors ligne, rien ne monte : aucune bulle ne prétend avancer.
    func test_run_offline_reportsNoProgress() async {
        let store = MessageUploadProgressStore()
        store.begin(["t1"])
        let journal = Journal()
        let runner = AttachmentSendRunner(
            host: MockAttachmentSendHost(journal: journal),
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in },
                setProgress: { tempId, sent, total in store.report(sent: sent, total: total, for: tempId) },
                abortUpload: {}
            ),
            network: FakeNetworkMonitor(isOnline: false),
            uploadSession: { _ in
                let subject = PassthroughSubject<UploadQueueProgress, Never>()
                return AttachmentUploadSession(
                    uploader: ProgressEmittingUploader(subject: subject, percents: [50]),
                    progress: subject.eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in MockAttachmentGroupQueue(journal: journal) },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: journal)
        )

        await runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a"])]))

        XCTAssertNil(store.progress(for: "t1")?.percent)
    }

    // MARK: - Le fichier local survit tant que la ligne le pointe (#25135)

    private func realFile(_ name: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)-\(UUID().uuidString).bin")
        try Data([1, 2, 3]).write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func batch(pointing url: URL, tempId: String, attachmentId: String) -> AttachmentSendBatch {
        let group = send(tempId, attachmentIds: [attachmentId])
        return AttachmentSendBatch(
            plan: [group.group], mediaGroupSends: [group], mediaFiles: [attachmentId: url], thumbnails: [:],
            textGroup: nil, textTempId: nil, place: nil, relation: .none, replyToId: nil,
            protection: .none, language: "fr", currentUserId: "me", guestAllowedKinds: [.image]
        )
    }

    private func waitUntilGone(_ url: URL) async -> Bool {
        for _ in 0..<200 {
            if !FileManager.default.fileExists(atPath: url.path) { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    func test_run_visualFile_isKeptWhileTheRowStillPointsToIt_thenRemovedOnceItPointsTheServer() async throws {
        let fx = makeSUT(localFilePoll: .milliseconds(10))
        let url = try realFile("photo")
        fx.host.rowsPointingToLocalFile = ["t1"]

        await fx.runner.run(batch(pointing: url, tempId: "t1", attachmentId: "a1"))
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path),
                      "la ligne pointe encore file:// : supprimer le fichier viderait l'aperçu et le lecteur")

        fx.host.rowsPointingToLocalFile = []
        let removed = await waitUntilGone(url)
        XCTAssertTrue(removed, "la ligne pointe l'URL serveur : le fichier local peut partir")
    }

    func test_run_visualFile_isRemovedAtOnceWhenNoRowPointsToIt() async throws {
        let fx = makeSUT(localFilePoll: .milliseconds(10))
        let url = try realFile("photo")

        await fx.runner.run(batch(pointing: url, tempId: "t1", attachmentId: "a1"))

        let removed = await waitUntilGone(url)
        XCTAssertTrue(removed)
    }

    // MARK: - « Réessayer » sous une pièce du Kernel (#26581)

    private func kernelBatch(_ url: URL, kind: MultiAttachmentSendPlanner.Kind = .visual) -> AttachmentSendBatch {
        var kernel = send("t1", kind: kind, attachmentIds: ["k"])
        kernel.carriesKernelPiece = true
        let other = send("t2", attachmentIds: ["b"])
        let text = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)
        return AttachmentSendBatch(
            plan: [kernel.group, other.group, text], mediaGroupSends: [kernel, other],
            mediaFiles: ["k": url, "b": URL(fileURLWithPath: "/tmp/b.bin")], thumbnails: [:],
            textGroup: text, textTempId: "cid_text", place: place, relation: .none, replyToId: nil,
            protection: .none, language: "fr", currentUserId: "me", guestAllowedKinds: nil
        )
    }

    private func held(_ taken: UnsentPieces.Taken) -> AttachmentSendBatch? {
        guard case .batch(let batch) = taken else { return nil }
        return batch
    }

    func test_run_offlineKernelPiece_isKeptAlone_andLeavesOnceUnderTheSameIdentifier() async throws {
        let fx = makeSUT(online: false)
        fx.host.rowsPointingToLocalFile = ["t1", "t2"]
        let url = try realFile("kernel")
        await fx.runner.run(kernelBatch(url))

        let batch = try XCTUnwrap(held(fx.unsent.take("t1")))
        XCTAssertEqual(batch.mediaGroupSends.map(\.tempId), ["t1"])
        XCTAssertEqual(batch.mediaFiles, ["k": url], "la même copie, aucune autre")
        XCTAssertNil(batch.textGroup, "le texte est déjà parti")
        XCTAssertNil(batch.place)
        fx.network.isOnline = true
        fx.host.sent = []
        await fx.runner.run(batch)

        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t1"])
        XCTAssertFalse(fx.journal.entries.contains("enqueueOffline:t1"), "rien ne s'écrit dans la file durable")
    }

    func test_run_offlineKernelPiece_aSecondTapWhileItLeaves_sendsNothingMore() async throws {
        let fx = makeSUT(online: false)
        fx.host.rowsPointingToLocalFile = ["t1", "t2"]
        await fx.runner.run(kernelBatch(try realFile("kernel")))

        XCTAssertNotNil(held(fx.unsent.take("t1")))
        guard case .leaving = fx.unsent.take("t1") else { return XCTFail("la pièce repart déjà") }
        fx.unsent.settle("t1")
        guard case .gone = fx.unsent.take("t1") else { return XCTFail("une pièce repartie n'est plus tenue") }
    }

    func test_run_offlineKernelPieceAlone_saysItNeedsTheNetwork() async {
        let fx = makeSUT(online: false)
        var kernel = send("t1", attachmentIds: ["k"])
        kernel.carriesKernelPiece = true

        await fx.runner.run(makeBatch(sends: [kernel]))

        XCTAssertEqual(fx.journal.entries.last, "toast:\(KernelPieceCopy.onlineOnly)")
    }

    func test_run_offlineKernelSound_keepsItsFileWhileItsBubbleShowsIt() async throws {
        let fx = makeSUT(online: false, localFilePoll: .milliseconds(10))
        fx.host.rowsPointingToLocalFile = ["t1"]
        let url = try realFile("kernel-sound")

        await fx.runner.run(kernelBatch(url, kind: .audio))
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))

        fx.host.rowsPointingToLocalFile = []
        let removed = await waitUntilGone(url)
        XCTAssertTrue(removed, "la bulle partie, son fichier part aussi")
    }

    /// Les pièces sont téléversées, puis le serveur refuse le message sans que la file durable ne le reprenne.
    func test_run_sendRefusedAfterUpload_keepsTheGroup_andLeavesItsReasonAlone() async throws {
        let refusals: [SendFailure] = [
            .slowMode(NewcomerSlowMode(retryAfterSeconds: 30)), .attachmentRightRefused, .recipientBlocked,
            .retryEnqueueFailed(reason: "disque plein"),
        ]
        for refusal in refusals {
            let fx = makeSUT()
            fx.host.rowsPointingToLocalFile = ["t1"]
            fx.host.acceptsSend = { _ in false }
            fx.host.refusal = refusal
            let url = try realFile("photo")

            await fx.runner.run(batch(pointing: url, tempId: "t1", attachmentId: "a1"))

            XCTAssertEqual(held(fx.unsent.take("t1"))?.mediaFiles, ["a1": url], "\(refusal)")
            XCTAssertFalse(fx.journal.entries.contains { $0.hasPrefix("markFailed:") }, "le motif posé par l'envoi reste : \(refusal)")
        }
    }

    /// « Réessaie dans 30 s » se lit : le message d'échec général ne vient pas le remplacer.
    func test_run_sendRefusedWithItsOwnReason_isNotCoveredByTheGeneralFailure() async {
        let fx = makeSUT()
        fx.host.acceptsSend = { _ in false }
        fx.host.refusal = .slowMode(NewcomerSlowMode(retryAfterSeconds: 30))

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a"])]))

        XCTAssertEqual(fx.journal.entries.last, "failed")
    }

    func test_run_sendTakenOverByTheOutbox_keepsNothing() async throws {
        let fx = makeSUT()
        fx.host.rowsPointingToLocalFile = ["t1"]
        fx.host.acceptsSend = { _ in false }
        fx.host.refusal = .queuedForRetry(reason: "délai dépassé")

        await fx.runner.run(batch(pointing: try realFile("photo"), tempId: "t1", attachmentId: "a1"))

        guard case .gone = fx.unsent.take("t1") else { return XCTFail("la file durable la renvoie déjà") }
    }

    /// Un vocal refusé suit sa bulle, pas l'horloge des vocaux partis : la bulle l'offre encore à « Réessayer ».
    func test_run_refusedVoice_keepsItsFileWhileItsBubbleShowsIt() async throws {
        let fx = makeSUT(localFilePoll: .milliseconds(10))
        fx.host.rowsPointingToLocalFile = ["t1"]
        fx.host.acceptsSend = { $0.reusedClientMessageId?.rawValue != "t1" }
        fx.host.refusal = .slowMode(NewcomerSlowMode(retryAfterSeconds: 30))
        let url = try realFile("voice")

        await fx.runner.run(kernelBatch(url, kind: .audio))
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))

        fx.host.rowsPointingToLocalFile = []
        let removed = await waitUntilGone(url)
        XCTAssertTrue(removed, "le fichier suit la bulle, et non les dix secondes d'un vocal parti")
    }

    /// La file durable refuse le groupe (disque plein) : « Réessayer » le tient, en ligne comme hors ligne.
    func test_run_queueRefusesTheGroup_keepsItForRetry() async throws {
        for online in [true, false] {
            let fx = makeSUT(online: online)
            fx.host.rowsPointingToLocalFile = ["t1"]
            fx.uploader.failures["t1"] = UploadBoom()
            fx.queue.requeueResult = false
            fx.queue.offlineResult = false
            let url = try realFile("photo")

            await fx.runner.run(batch(pointing: url, tempId: "t1", attachmentId: "a1"))

            XCTAssertEqual(held(fx.unsent.take("t1"))?.mediaFiles, ["a1": url], "en ligne : \(online)")
            XCTAssertEqual(fx.journal.entries.filter { $0.hasPrefix("markFailed:t1") }.count, 1, "en ligne : \(online)")
        }
    }

    func test_unsentPieces_forgetsTheFileWithItsBubble() async throws {
        let fx = makeSUT(online: false)
        fx.host.rowsPointingToLocalFile = ["t1", "t2"]
        let url = try realFile("kernel")
        await fx.runner.run(kernelBatch(url))

        fx.unsent.forget("t1")

        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
        guard case .gone = fx.unsent.take("t1") else { return XCTFail("une bulle supprimée ne se renvoie pas") }
    }

    func test_unsentPieces_withoutItsFile_isNoLongerHeld() async throws {
        let fx = makeSUT(online: false)
        fx.host.rowsPointingToLocalFile = ["t1", "t2"]
        let url = try realFile("kernel")
        await fx.runner.run(kernelBatch(url))
        try FileManager.default.removeItem(at: url)

        guard case .gone = fx.unsent.take("t1") else { return XCTFail("sans fichier, rien à renvoyer") }
    }
}

// MARK: - Toucher l'anneau d'une pièce annule l'envoi de sa bulle (#25138)

/// Un téléversement qui ne finit que si on l'annule : il rend alors l'erreur que `URLSession`
/// rend pour une requête annulée, qui n'est PAS `CancellationError`.
@MainActor
private final class HangingUploader: MediaGroupUploading {
    var onStart: @MainActor () -> Void = {}
    private(set) var wasCancelled = false

    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (String, String) -> Void
    ) async throws -> UploadedMediaGroup {
        onStart()
        while !Task.isCancelled { try? await Task.sleep(nanoseconds: 2_000_000) }
        wasCancelled = true
        throw URLError(.cancelled)
    }
}

/// Publie, pendant la montée, une ligne étiquetée par pièce du groupe.
@MainActor
private final class PieceEmittingUploader: MediaGroupUploading {
    let subject: PassthroughSubject<UploadQueueProgress, Never>
    let sentByPiece: [Int64]

    init(subject: PassthroughSubject<UploadQueueProgress, Never>, sentByPiece: [Int64]) {
        self.subject = subject
        self.sentByPiece = sentByPiece
    }

    func upload(
        _ send: OutgoingMediaGroup,
        items: [MediaGroupUploadItem],
        currentUserId: String,
        didPromote: @MainActor (String, String) -> Void
    ) async throws -> UploadedMediaGroup {
        let files = zip(items, sentByPiece).map { item, sent in
            FileUploadProgress(
                fileId: item.attachmentId, fileName: item.attachmentId, fileSize: 100, status: .uploading,
                percentage: Double(sent), bytesUploaded: sent, error: nil, attachmentId: nil,
                tag: PieceTransferLaw.uploadKey(ofFile: item.fileURL)
            )
        }
        let uploaded = sentByPiece.reduce(0, +)
        subject.send(UploadQueueProgress(
            files: files, totalFiles: items.count, completedFiles: 0,
            totalBytes: Int64(items.count) * 100, uploadedBytes: uploaded, globalPercentage: 0
        ))
        try? await Task.sleep(nanoseconds: 20_000_000)
        return UploadedMediaGroup(ids: [], attachments: [])
    }
}

@MainActor
private final class CancelOffers {
    var handlers: [String: @MainActor () -> Void] = [:]
    var log: [String] = []

    func record(_ tempId: String, _ cancel: (@MainActor () -> Void)?) {
        handlers[tempId] = cancel
        log.append("\(cancel == nil ? "withdraw" : "offer"):\(tempId)")
    }

    func touchRing(of tempId: String) { handlers[tempId]?() }
}

extension AttachmentSendRunnerTests {

    private struct CancelFixture {
        let runner: AttachmentSendRunner
        let host: MockAttachmentSendHost
        let offers: CancelOffers
        let journal: Journal
        let unsent: UnsentPieces
    }

    private func cancelSUT(uploader: any MediaGroupUploading) -> CancelFixture {
        let journal = Journal()
        let host = MockAttachmentSendHost(journal: journal)
        let offers = CancelOffers()
        let unsent = UnsentPieces()
        let runner = AttachmentSendRunner(
            host: host,
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in },
                setProgress: { _, _, _ in },
                abortUpload: {},
                offerCancel: { tempId, cancel in offers.record(tempId, cancel) },
                keepForRetry: { unsent.hold($0) }
            ),
            network: FakeNetworkMonitor(isOnline: true),
            uploadSession: { _ in
                AttachmentUploadSession(
                    uploader: uploader,
                    progress: Empty<UploadQueueProgress, Never>(completeImmediately: false).eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in MockAttachmentGroupQueue(journal: journal) },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: journal)
        )
        return CancelFixture(runner: runner, host: host, offers: offers, journal: journal, unsent: unsent)
    }

    /// LE témoin de l'annulation : l'envoi s'arrête, la bulle rejoint « non envoyé » par le
    /// chemin des envois échoués, et rien ne la renvoie tout seul.
    func test_run_ringTouchedWhileUploading_stopsTheUpload_andLeavesTheBubbleUnsent() async {
        let uploader = HangingUploader()
        let fx = cancelSUT(uploader: uploader)
        uploader.onStart = { fx.offers.touchRing(of: "t1") }

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a1"])]))

        XCTAssertTrue(uploader.wasCancelled)
        XCTAssertEqual(fx.journal.entries, ["markFailed:t1:\(PieceTransferCopy.sendCancelled)"],
                       "ni file durable, ni échec enregistré, ni toast : l'auteur a choisi")
        XCTAssertTrue(fx.host.sent.isEmpty)
        XCTAssertNil(fx.offers.handlers["t1"], "une bulle annulée n'offre plus d'annulation")
    }

    /// « Non envoyé » propose de renvoyer : la bulle annulée garde donc de quoi le faire (#26581).
    func test_run_ringTouched_keepsThePieceForRetry() async throws {
        let uploader = HangingUploader()
        let fx = cancelSUT(uploader: uploader)
        fx.host.rowsPointingToLocalFile = ["t1"]
        uploader.onStart = { fx.offers.touchRing(of: "t1") }

        await fx.runner.run(batch(pointing: try realFile("photo"), tempId: "t1", attachmentId: "a1"))

        guard case .batch(let kept) = fx.unsent.take("t1") else { return XCTFail("rien à renvoyer") }
        XCTAssertEqual(kept.mediaGroupSends.map(\.tempId), ["t1"])
    }

    /// Une bulle du lot annulée AVANT son tour ne monte jamais ; les autres partent.
    func test_run_ringTouchedBeforeItsTurn_skipsThatBubble_andSendsTheOthers() async {
        let journal = Journal()
        let fx = cancelSUT(uploader: MockMediaGroupUploader(journal: journal))
        fx.host.acceptsSend = { outgoing in
            if outgoing.reusedClientMessageId?.rawValue == "t1" { fx.offers.touchRing(of: "t2") }
            return true
        }

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])]))

        XCTAssertEqual(journal.entries, ["upload:t1"])
        XCTAssertEqual(fx.host.sent.map { $0.reusedClientMessageId?.rawValue }, ["t1"])
        XCTAssertEqual(fx.journal.entries, ["send:t1", "markFailed:t2:\(PieceTransferCopy.sendCancelled)", "succeeded"])
    }

    /// Une fois le message remis au serveur, l'anneau n'annule plus rien.
    func test_run_messageHandedToTheServer_noLongerOffersCancel() async {
        let fx = cancelSUT(uploader: MockMediaGroupUploader(journal: Journal()))
        fx.host.acceptsSend = { _ in
            fx.offers.log.append("send")
            return true
        }

        await fx.runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a"])]))

        XCTAssertEqual(Array(fx.offers.log.prefix(3)), ["offer:t1", "withdraw:t1", "send"])
        XCTAssertNil(fx.offers.handlers["t1"])
    }

    /// Un vrai échec dans le même lot garde son toast : seul un lot ENTIÈREMENT annulé se tait.
    func test_run_oneBubbleCancelledAndOneFailed_stillTellsTheFailure() async {
        let journal = Journal()
        let uploader = MockMediaGroupUploader(journal: journal)
        uploader.failures["t1"] = UploadBoom()
        let fx = cancelSUT(uploader: uploader)
        let queue = MockAttachmentGroupQueue(journal: fx.journal)
        queue.requeueResult = false
        let runner = AttachmentSendRunner(
            host: fx.host,
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in }, setProgress: { _, _, _ in }, abortUpload: {},
                offerCancel: { tempId, cancel in
                    fx.offers.handlers[tempId] = cancel
                    if tempId == "t2", cancel != nil { cancel?() }
                }
            ),
            network: FakeNetworkMonitor(isOnline: true),
            uploadSession: { _ in
                AttachmentUploadSession(
                    uploader: uploader,
                    progress: Empty<UploadQueueProgress, Never>(completeImmediately: false).eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in queue },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: fx.journal)
        )

        await runner.run(makeBatch(sends: [send("t1", attachmentIds: ["a"]), send("t2", attachmentIds: ["b"])]))

        XCTAssertTrue(fx.journal.entries.contains("recordFailure:t1"))
        XCTAssertTrue(fx.journal.entries.contains("markFailed:t2:\(PieceTransferCopy.sendCancelled)"))
        XCTAssertEqual(Array(fx.journal.entries.suffix(2)), ["failed", "toast:Échec de l'envoi de la pièce jointe"])
    }

    /// Dans une grille, chaque pièce reçoit SES octets, sous la clé de son fichier local.
    func test_run_taggedTransportLines_reachEachPieceOfTheBubble() async throws {
        let store = MessageUploadProgressStore()
        store.begin(["t_grid"])
        let subject = PassthroughSubject<UploadQueueProgress, Never>()
        let journal = Journal()
        let runner = AttachmentSendRunner(
            host: MockAttachmentSendHost(journal: journal),
            callbacks: AttachmentSendCallbacks(
                restorePlace: { _, _ in },
                setProgress: { tempId, sent, total in store.report(sent: sent, total: total, for: tempId) },
                abortUpload: {},
                setPieceProgress: { tempId, piece, sent, total in
                    store.report(piece: piece, sent: sent, total: total, for: tempId)
                }
            ),
            network: FakeNetworkMonitor(isOnline: true),
            uploadSession: { _ in
                AttachmentUploadSession(
                    uploader: PieceEmittingUploader(subject: subject, sentByPiece: [70, 20]),
                    progress: subject.eraseToAnyPublisher()
                )
            },
            outbox: { _, _ in MockAttachmentGroupQueue(journal: journal) },
            transcriber: FakeVoiceTranscriber(),
            feedback: SpyFeedback(journal: journal)
        )
        let batch = makeBatch(sends: [send("t_grid", attachmentIds: ["p1", "p2"])])

        await runner.run(batch)

        let bubble = try XCTUnwrap(store.progress(for: "t_grid"))
        let first = PieceTransferLaw.uploadKey(ofFile: try XCTUnwrap(batch.mediaFiles["p1"]))
        let second = PieceTransferLaw.uploadKey(ofFile: try XCTUnwrap(batch.mediaFiles["p2"]))
        XCTAssertEqual(bubble.piece(for: first).bytes, TransferBytes(done: 70, total: 100))
        XCTAssertEqual(bubble.piece(for: second).bytes, TransferBytes(done: 20, total: 100))
        XCTAssertEqual(bubble.bytes, TransferBytes(done: 90, total: 200))
    }
}
