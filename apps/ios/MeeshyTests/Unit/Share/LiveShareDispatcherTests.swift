import XCTest
import MeeshyE2EE
@testable import Meeshy
@testable import MeeshySDK

/// **L'envoi réel de l'écran de partage** (#10947, revue du lot iOS) — le corps
/// MIS SUR LE FIL, jamais un drapeau posé à côté :
/// - le chiffrement se décide sur la conversation RENDUE, pas sur la ligne
///   choisie (une personne dont la directe existante est chiffrée) ;
/// - vers une conversation chiffrée, tout se scelle sur l'appareil ; rien n'y
///   part en clair, ni n'attend en clair dans la file, y compris en cas d'échec
///   (#26305) ;
/// - la copie sur l'appareil ne recopie qu'un contenu dont le déchiffrement est
///   PROUVÉ, et jamais un message dont une pièce se perdrait en silence.
@MainActor
final class LiveShareDispatcherTests: XCTestCase {

    private static let source = "6a0000000000000000000099"

    private final class SpyForward: MessageForwardServiceProviding {
        private(set) var calls = 0
        func forward(message: Message, sourceConversationId: String?, to targetConversationId: String, chosenDurationSeconds: Int?, forwardedAttachmentIds: [String]?) async -> ForwardOutcome {
            calls += 1
            return .sent(conversationId: targetConversationId)
        }
        func forward(message: Message, sourceConversationId: String?, to target: ShareRecipient, chosenDurationSeconds: Int?, forwardedAttachmentIds: [String]?) async -> ForwardOutcome {
            calls += 1
            return .sent(conversationId: target.conversationId ?? "created")
        }
    }

    private struct SUT {
        let dispatcher: LiveShareDispatcher
        let api: MockAPIClientForApp
        let queue: FakeOfflineMessageQueue
        let creator: MockConversationCreator
        let forward: SpyForward
        let endToEnd: MockEndToEndMessaging
        let vault: RecordingMaterializer
        let pieces: StubPieceSealing
    }

    private func makeSUT(online: Bool = true, readableFile: URL? = nil) -> SUT {
        let api = MockAPIClientForApp()
        let queue = FakeOfflineMessageQueue()
        let creator = MockConversationCreator()
        let forward = SpyForward()
        let endToEnd = MockEndToEndMessaging()
        let vault = RecordingMaterializer()
        let pieces = StubPieceSealing()
        let destinationGuard = EndToEndDestinationGuard.isolated()
        let copier = ShareDeviceCopier(
            api: api, endToEnd: endToEnd, vault: vault, pieces: { pieces }, files: StubMediaSource(file: readableFile),
            ledger: destinationGuard.ledger, isOnline: { online }, currentUserId: { "me" }, preferredLanguages: { ["fr"] }
        )
        let dispatcher = LiveShareDispatcher(
            forwardService: forward, api: api, queue: queue, isOnline: { online },
            conversationCreator: creator, postService: MockPostService(),
            currentUserId: { "me" }, writingAccount: { "me" }, destinationGuard: destinationGuard,
            deviceCopier: copier
        )
        return SUT(dispatcher: dispatcher, api: api, queue: queue, creator: creator, forward: forward,
                   endToEnd: endToEnd, vault: vault, pieces: pieces)
    }

    private func stubSend(_ api: MockAPIClientForApp, to conversationId: String) {
        let data = SendMessageResponseData(
            id: "new-1", clientMessageId: nil, conversationId: conversationId,
            senderId: nil, content: nil, messageType: nil, createdAt: Date()
        )
        api.stub("/conversations/\(conversationId)/messages",
                 result: APIResponse<SendMessageResponseData>(success: true, data: data, error: nil))
    }

    private func body(_ api: MockAPIClientForApp, at index: Int = 0) throws -> [String: Any] {
        let bodies = api.lastPostBodies
        guard bodies.indices.contains(index) else {
            XCTFail("aucun corps POST capturé à l'index \(index) (\(bodies.count) capturé(s))")
            return [:]
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: bodies[index]) as? [String: Any])
    }

    private func person(_ id: String) -> ShareRecipient {
        ShareRecipient(id: "user:\(id)", kind: .person, conversationId: nil, userId: id, title: id,
                       detail: .friendWithoutConversation, avatarURL: nil)
    }

    private func conversation(_ id: String, encrypted: Bool = false) -> ShareRecipient {
        ShareRecipient(id: "conv:\(id)", kind: .conversation, conversationId: id, userId: "peer",
                       title: id, detail: .direct, avatarURL: nil, isEncrypted: encrypted)
    }

    private func text(_ value: String, caption: String = "") -> ShareSendRequest {
        ShareSendRequest(subject: .text(value), keptMessageIds: [], caption: caption, captionPlacement: nil,
                         grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)
    }

    /// Un message de la source chiffrée ; `decryptedOnDevice` passe son texte
    /// par l'UNIQUE porte du clair déchiffré (`adoptDecryptedContent`).
    private func encryptedMessage(_ id: String, content: String, attachments: [MessageAttachment] = [],
                                  decryptedOnDevice: Bool = true) -> Message {
        var message = Message(id: id, conversationId: Self.source, senderId: "peer", content: content,
                              isEncrypted: true, encryptionMode: "e2ee", createdAt: Date(), updatedAt: Date())
        message.attachments = attachments
        if decryptedOnDevice { message.adoptDecryptedContent(content) }
        return message
    }

    private func copy(_ messages: [Message], caption: String = "", chosenDurationSeconds: Int? = nil) -> ShareSendRequest {
        ShareSendRequest(
            subject: .messages(messages, sourceConversationId: Self.source, conversationIsEncrypted: true),
            keptMessageIds: messages.map(\.id), caption: caption, captionPlacement: caption.isEmpty ? nil : .separateMessage,
            grouping: .together, chosenDurationSeconds: chosenDurationSeconds, copyOnDevice: true
        )
    }

    private func protected(_ id: String, flags: MessageEffectFlags, duration: Int? = nil) -> Message {
        var message = encryptedMessage(id, content: "Bientôt parti")
        message.effects = MessageEffects(flags: flags, ephemeralDuration: duration)
        return message
    }

    // MARK: - Un fichier venu d'une autre app garde son nom (#11531)

    /// Le partage relayé par l'extension rouvre l'écran sur des copies nommées
    /// `0.jpg` : la file reçoit le nom d'origine, aligné sur chaque fichier.
    func test_incomingMedia_queuesTheOriginalNamesAlignedWithTheFiles() async {
        let sut = makeSUT()
        let incoming = ShareIncoming(media: [
            ShareIncomingMedia(id: "s/0.jpg", mimeType: "image/jpeg", bytes: 4,
                               fileURL: URL(fileURLWithPath: "/tmp/s/0.jpg"), originalName: "IMG_0111.jpg"),
            ShareIncomingMedia(id: "s/1.mp4", mimeType: "video/mp4", bytes: 4,
                               fileURL: URL(fileURLWithPath: "/tmp/s/1.mp4")),
        ])
        let request = ShareSendRequest(subject: .incoming(incoming), keptMessageIds: [], caption: "", captionPlacement: nil,
                                       grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)

        _ = await sut.dispatcher.deliver(request, to: conversation("c1"))

        let calls = await sut.queue.enqueuedMediaCalls
        XCTAssertEqual(calls.first?.originalNames, ["IMG_0111.jpg", nil])
    }

    // MARK: - Chiffrée sur le serveur ≠ chiffrée de bout en bout (#12978)

    private func incomingPhoto() -> ShareSendRequest {
        let incoming = ShareIncoming(media: [
            ShareIncomingMedia(id: "s/0.jpg", mimeType: "image/jpeg", bytes: 4,
                               fileURL: URL(fileURLWithPath: "/tmp/s/0.jpg"), originalName: "IMG_0112.jpg"),
        ])
        return ShareSendRequest(subject: .incoming(incoming), keptMessageIds: [], caption: "", captionPlacement: nil,
                                grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)
    }

    private func served(_ id: String, mode: String?) -> ShareRecipient {
        ShareRecipient(conversation: MeeshyConversation(id: id, identifier: id, type: .group, encryptionMode: mode))
    }

    /// #26050 — le compte a changé depuis que cet envoi a commencé : la file de l'autre compte ne le reçoit pas.
    func test_incomingMedia_begunByAnotherAccount_neverLeaves() async {
        for (author, count) in [("autre", 0), ("me", 1)] {
            let sut = makeSUT()
            var request = incomingPhoto()
            request.author = author
            _ = await sut.dispatcher.deliver(request, to: served("c-1", mode: nil))
            let calls = await sut.queue.enqueuedMediaCalls
            XCTAssertEqual(calls.count, count)
        }
    }

    /// Le serveur reçoit le clair en `server` et en `hybrid`, et le chiffre lui-même :
    /// une photo venue d'une autre app y part.
    func test_incomingMedia_toAConversationEncryptedOnTheServer_leaves() async {
        for mode in ["server", "hybrid", "SERVER"] {
            let sut = makeSUT()

            let outcome = await sut.dispatcher.deliver(incomingPhoto(), to: served("c-\(mode)", mode: mode))

            XCTAssertEqual(outcome, .queued(conversationId: "c-\(mode)"), "mode \(mode)")
            let calls = await sut.queue.enqueuedMediaCalls
            XCTAssertEqual(calls.count, 1, "mode \(mode) : la photo entre dans la file d'envoi")
        }
    }

    func test_text_toAConversationEncryptedOnTheServer_leavesInClear() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-srv")

        let outcome = await sut.dispatcher.deliver(text("Salut"), to: served("c-srv", mode: "server"))

        XCTAssertEqual(outcome, .sent(conversationId: "c-srv"))
        XCTAssertEqual(try body(sut.api)["content"] as? String, "Salut")
    }

    /// Vers le bout en bout, un groupe ne se scelle pas encore : rien ne part,
    /// pas même un blob, et la photo n'entre pas dans la file.
    func test_incomingMedia_toAnEndToEndGroup_isRefusedBeforeAnyUpload() async {
        for mode in ["e2ee", "inconnu"] {
            let sut = makeSUT()

            let outcome = await sut.dispatcher.deliver(incomingPhoto(), to: served("c-\(mode)", mode: mode))

            guard case .failed(let reason) = outcome else { return XCTFail("mode \(mode) : reçu \(outcome)") }
            XCTAssertFalse(reason.isEmpty, "le refus se dit à la ligne")
            XCTAssertTrue(sut.pieces.sealed.isEmpty, "mode \(mode) : aucune pièce chiffrée pour rien")
            await assertNothingLeft(sut)
        }
    }

    func test_incomingMedia_toAnEndToEndDirect_isSealedOnTheDevice() async throws {
        let file = try temporaryFile("photo")
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-in")
        let incoming = ShareIncoming(media: [
            ShareIncomingMedia(id: "s/0.jpg", mimeType: "image/jpeg", bytes: 5, fileURL: file, originalName: "IMG_0112.jpg"),
        ])
        let request = ShareSendRequest(subject: .incoming(incoming), keptMessageIds: [], caption: "", captionPlacement: nil,
                                       grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)

        let outcome = await sut.dispatcher.deliver(request, to: conversation("dm-in", encrypted: true))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-in"))
        XCTAssertEqual(sut.pieces.sealed.first?.first?.fileURL, file)
        XCTAssertEqual(sut.endToEnd.deliveredContents.first?.attachments?.first?.fileName, "IMG_0112.jpg")
        try assertSealed(body(sut.api), hiding: ["IMG_0112.jpg"])
        let queued = await sut.queue.enqueuedMediaCalls
        XCTAssertTrue(queued.isEmpty, "la file enverrait le clair")
    }

    func test_aPersonWhoseDirectIsEncryptedOnTheServer_receivesThePlainText() async throws {
        let sut = makeSUT()
        sut.creator.result = .success(MeeshyConversation(id: "dm-7", identifier: "dm-7", type: .direct, encryptionMode: "hybrid"))
        stubSend(sut.api, to: "dm-7")

        let outcome = await sut.dispatcher.deliver(text("Salut"), to: person("eve"))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-7"))
    }

    func test_theRecipientLine_isMarkedEncryptedOnlyForEndToEnd() {
        XCTAssertFalse(served("a", mode: nil).isEncrypted)
        XCTAssertFalse(served("b", mode: "server").isEncrypted)
        XCTAssertFalse(served("c", mode: "hybrid").isEncrypted)
        XCTAssertTrue(served("d", mode: "e2ee").isEncrypted)
        XCTAssertTrue(served("e", mode: "E2EE").isEncrypted)
        XCTAssertTrue(served("f", mode: "inconnu").isEncrypted)
    }

    // MARK: - Un refus de transfert se dit dans la langue du lecteur (#12978)

    func test_aServerRefusalOfAText_isSaidByTheCatalog_whateverTheErrorType() async {
        let refusals: [any Error] = [
            MeeshyError.server(statusCode: 400, message: "Un message à vue unique ne peut pas être transféré"),
            MeeshyError.rejected(APIRejection(statusCode: 400, code: "E2EE_PLAINTEXT_REFUSED",
                                              message: "Cette conversation est chiffrée de bout en bout : le serveur n’accepte aucun message en clair")),
        ]
        let expected = [ForwardRefusalReason.viewOnce.explanation, ForwardRefusalReason.encryptedDestination.explanation]
        for (error, explanation) in zip(refusals, expected) {
            let sut = makeSUT()
            sut.api.errorToThrow = error

            let outcome = await sut.dispatcher.deliver(text("Salut"), to: conversation("c-9"))

            XCTAssertEqual(outcome, .failed(reason: explanation))
        }
    }

    // MARK: - La conversation RENDUE décide du chiffrement

    func test_aPersonWhoseDirectComesBackEncrypted_receivesASealedText() async throws {
        let sut = makeSUT()
        sut.creator.result = .success(MeeshyConversation(id: "dm-1", identifier: "dm-1", type: .direct, encryptionMode: "e2ee"))
        stubSend(sut.api, to: "dm-1")

        let outcome = await sut.dispatcher.deliver(text("Le code est 4521"), to: person("bob"))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-1"))
        XCTAssertEqual(sut.endToEnd.deliveredContents.map(\.text), ["Le code est 4521"])
        try assertSealed(body(sut.api), hiding: ["Le code"])
    }

    func test_aPersonWhoseDirectIsClear_receivesThePlainText() async throws {
        let sut = makeSUT()
        sut.creator.result = .success(MeeshyConversation(id: "dm-2", identifier: "dm-2", type: .direct))
        stubSend(sut.api, to: "dm-2")

        let outcome = await sut.dispatcher.deliver(text("Salut"), to: person("ann"))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-2"))
        let sent = try body(sut.api)
        XCTAssertEqual(sent["content"] as? String, "Salut")
        XCTAssertNil(sent["isEncrypted"], "une conversation sans chiffrement de bout en bout reçoit le clair (#9224)")
    }

    /// La passerelle ne recopie pas vers une conversation chiffrée : la copie et
    /// sa légende se scellent ici, sans dire au serveur d'où elles viennent.
    func test_aForwardToAPersonWhoseDirectIsEncrypted_sealsTheCopyAndItsCaption() async throws {
        let sut = makeSUT()
        sut.creator.result = .success(MeeshyConversation(id: "dm-6", identifier: "dm-6", type: .direct, encryptionMode: "e2ee"))
        stubSend(sut.api, to: "dm-6")
        let message = Message(id: "m6", conversationId: Self.source, senderId: "peer", content: "Regarde", createdAt: Date(), updatedAt: Date())
        let request = ShareSendRequest(
            subject: .messages([message], sourceConversationId: Self.source, conversationIsEncrypted: false),
            keptMessageIds: ["m6"], caption: "Mon code : 4521", captionPlacement: .separateMessage,
            grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false
        )

        let outcome = await sut.dispatcher.deliver(request, to: person("bob"))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-6"))
        XCTAssertEqual(sut.forward.calls, 0)
        XCTAssertEqual(sut.endToEnd.deliveredContents.map(\.text), ["Regarde", "Mon code : 4521"])
        for index in 0..<2 { try assertSealed(body(sut.api, at: index), hiding: ["Regarde", "Mon code", "m6"]) }
    }

    // MARK: - Rien en clair vers une conversation chiffrée (D7, fail-closed)

    func test_anEncryptedConversation_receivesTheSealedText_neverAClearBody() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-3")

        let outcome = await sut.dispatcher.deliver(text("Secret", caption: "pour toi"), to: conversation("dm-3", encrypted: true))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-3"))
        XCTAssertTrue(sut.endToEnd.deliveredContents.first?.text?.contains("Secret") ?? false)
        try assertSealed(body(sut.api), hiding: ["Secret", "pour toi"])
    }

    /// L'échec du scellement ne se rattrape jamais en clair.
    func test_anEncryptedConversation_whenSealingFails_receivesNothing() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-3")
        sut.endToEnd.sealError = E2EESealError.recipientHasNoDevice(userId: "peer")

        let outcome = await sut.dispatcher.deliver(text("Secret"), to: conversation("dm-3", encrypted: true))

        guard case .failed(let reason) = outcome else { return XCTFail("reçu \(outcome)") }
        XCTAssertFalse(reason.isEmpty, "le refus dit son motif à la ligne")
        XCTAssertTrue(sut.endToEnd.storedIds.isEmpty, "le clair d'un envoi refusé quitte le coffre")
        await assertNothingLeft(sut)
    }

    func test_anEncryptedConversation_offline_queuesNothing() async {
        let sut = makeSUT(online: false)

        let outcome = await sut.dispatcher.deliver(text("Secret"), to: conversation("dm-4", encrypted: true))

        guard case .failed = outcome else { return XCTFail("reçu \(outcome)") }
        let queued = await sut.queue.enqueuedItems
        XCTAssertTrue(queued.isEmpty)
    }

    // MARK: - La copie sur l'appareil ne recopie que du clair PROUVÉ

    func test_copyOnDevice_refusesAMessageWhoseDecryptionIsNotProven() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")
        let cipher = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9w"

        let outcome = await sut.dispatcher.deliver(copy([encryptedMessage("m1", content: cipher, decryptedOnDevice: false)]),
                                                   to: conversation("c-clear"))

        guard case .failed = outcome else { return XCTFail("un chiffré non déchiffré ne sort jamais comme texte, reçu \(outcome)") }
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty)
    }

    // MARK: - Le clair se reconnaît par sa PROVENANCE, jamais par un registre (#11402)

    /// Un texte que la passerelle forge dans une conversation chiffrée n'a pas
    /// de provenance : il ne sort jamais de l'appareil comme un clair déchiffré.
    func test_copyOnDevice_refusesAForgedClearWithoutProvenance() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        let outcome = await sut.dispatcher.deliver(copy([encryptedMessage("g1", content: "Texte forgé", decryptedOnDevice: false)]),
                                                   to: conversation("c-clear"))

        guard case .failed = outcome else { return XCTFail("un texte sans provenance ne se recopie pas, reçu \(outcome)") }
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty)
    }

    /// Le registre en mémoire prouvait qu'un cryptogramme de CET id avait été
    /// déchiffré un jour, pas que le texte remis en était la sortie.
    func test_copyOnDevice_refusesAContentRewrittenAfterDecryption() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")
        var rewritten = encryptedMessage("w1", content: "Rendez-vous à midi")
        rewritten.content = "Rendez-vous à minuit"

        let outcome = await sut.dispatcher.deliver(copy([rewritten]), to: conversation("c-clear"))

        guard case .failed = outcome else { return XCTFail("un texte réécrit après déchiffrement ne se recopie pas, reçu \(outcome)") }
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty)
    }

    /// Un clair réel en base64 valide, déchiffré sur l'appareil, se recopie.
    func test_copyOnDevice_postsABase64LookingClear_decryptedOnTheDevice() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")
        let base64Clear = Data(repeating: 0x78, count: 40).base64EncodedString()

        let outcome = await sut.dispatcher.deliver(copy([encryptedMessage("b64", content: base64Clear)]), to: conversation("c-clear"))

        XCTAssertEqual(outcome, .sent(conversationId: "c-clear"))
        XCTAssertEqual(try body(sut.api)["content"] as? String, base64Clear)
    }

    /// Une pièce que cet appareil n'a pas authentifiée arrête toute la copie.
    func test_copyOnDevice_refusesAPieceTheVaultDoesNotVouchFor() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")
        let photo = MeeshyMessageAttachment(id: "att-1", mimeType: "image/jpeg", fileUrl: "https://x/a.jpg", uploadedBy: "peer")

        let outcome = await sut.dispatcher.deliver(copy([encryptedMessage("m2", content: "Regarde", attachments: [photo])]), to: conversation("c-clear"))

        guard case .failed = outcome else { return XCTFail("un envoi partiel n'est jamais annoncé « Envoyé », reçu \(outcome)") }
        await assertNothingLeft(sut)
    }

    /// Une photo chiffrée ouverte ici part vers une conversation ordinaire comme
    /// un envoi neuf, par la file durable ; la légende attend derrière elle.
    func test_copyOnDevice_ofAnOpenedPhoto_queuesItsFileThenItsCaption() async throws {
        let sut = makeSUT()
        let (message, file) = try openedPhoto("m-photo", in: sut)

        let outcome = await sut.dispatcher.deliver(copy([message], caption: "Hier soir"), to: conversation("c-clear"))

        XCTAssertEqual(outcome, .queued(conversationId: "c-clear"))
        let media = await sut.queue.enqueuedMediaCalls
        XCTAssertEqual(media.map(\.sourceMediaURLs), [[file]])
        XCTAssertEqual(media.first?.kinds, ["image"])
        XCTAssertEqual(media.first?.originalNames, ["IMG_7.jpg"])
        XCTAssertEqual(media.first?.forwardedFromId, "m-photo")
        XCTAssertEqual(media.first?.deletesSourceFiles, false, "le coffre garde sa pièce")
        let captions = await sut.queue.enqueuedContents
        XCTAssertEqual(captions, ["Hier soir"])
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty, "la légende ne passe pas devant la photo")
    }

    func test_copyOnDevice_ofAPhotoMissingFromTheDisk_isRefused() async throws {
        let sut = makeSUT()
        let (message, file) = try openedPhoto("m-gone", in: sut)
        try FileManager.default.removeItem(at: file)

        let outcome = await sut.dispatcher.deliver(copy([message]), to: conversation("c-clear"))

        guard case .failed = outcome else { return XCTFail("reçu \(outcome)") }
        XCTAssertEqual(sut.vault.materialized.count, 1, "le coffre a d'abord tenté de la faire revenir")
        await assertNothingLeft(sut)
    }

    /// Une seule pièce part sans le texte de son message.
    func test_onePieceOfASealedMessage_leavesWithoutTheText() async throws {
        let sut = makeSUT()
        let (message, file) = try openedPhoto("m-piece", in: sut)
        let request = ShareSendRequest(
            subject: .piece(message, attachmentId: Self.photoId, sourceConversationId: Self.source, conversationIsEncrypted: true),
            keptMessageIds: [], caption: "", captionPlacement: nil, grouping: .together, chosenDurationSeconds: nil, copyOnDevice: true
        )

        let outcome = await sut.dispatcher.deliver(request, to: conversation("c-clear"))

        XCTAssertEqual(outcome, .queued(conversationId: "c-clear"))
        let media = await sut.queue.enqueuedMediaCalls
        XCTAssertEqual(media.first?.sourceMediaURLs, [file])
        XCTAssertNil(media.first?.content)
    }

    func test_anOpenedPhoto_towardAnEncryptedConversation_isSealedAgain() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-p")
        let (message, file) = try openedPhoto("m-again", in: sut)

        let outcome = await sut.dispatcher.deliver(copy([message]), to: conversation("dm-p", encrypted: true))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-p"))
        XCTAssertEqual(sut.pieces.sealed.map { $0.map(\.fileURL) }, [[file]])
        let sealed = try XCTUnwrap(sut.endToEnd.deliveredContents.first)
        XCTAssertNotEqual(sealed.attachments?.first?.id, Self.photoId, "une NOUVELLE pièce, sous une clé neuve")
        try assertSealed(body(sut.api), hiding: ["Regarde", "IMG_7.jpg", "m-again"])
        let queued = await sut.queue.enqueuedMediaCalls
        XCTAssertTrue(queued.isEmpty)
    }

    func test_aPieceThatFailsToSeal_sendsNothingAtAll() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-p")
        let (message, _) = try openedPhoto("m-fail", in: sut)
        sut.pieces.fail(with: URLError(.networkConnectionLost))

        let outcome = await sut.dispatcher.deliver(copy([message], caption: "Légende"), to: conversation("dm-p", encrypted: true))

        guard case .failed = outcome else { return XCTFail("reçu \(outcome)") }
        XCTAssertEqual(sut.endToEnd.deliverCallCount, 0, "ni le texte seul, ni la légende")
        await assertNothingLeft(sut)
    }

    /// Une photo que le serveur garde en clair se relit et se scelle ici.
    func test_aReadablePhoto_towardAnEncryptedConversation_isSealedFromTheDevice() async throws {
        let file = try temporaryFile("photo")
        let sut = makeSUT(readableFile: file)
        stubSend(sut.api, to: "dm-r")
        var message = Message(id: "m-clear", conversationId: Self.source, senderId: "peer", content: "Regarde", createdAt: Date(), updatedAt: Date())
        message.attachments = [MeeshyMessageAttachment(id: "att-c", mimeType: "image/jpeg", fileUrl: "https://x/a.jpg", uploadedBy: "peer")]

        let outcome = await sut.dispatcher.deliver(copy([message]), to: conversation("dm-r", encrypted: true))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-r"))
        XCTAssertEqual(sut.pieces.sealed.first?.first?.fileURL, file)
        XCTAssertEqual(sut.forward.calls, 0)
        try assertSealed(body(sut.api), hiding: ["Regarde", "x/a.jpg", "m-clear"])
    }

    func test_copyOnDevice_postsTheProvenPlaintext_withItsProvenance() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        let outcome = await sut.dispatcher.deliver(copy([encryptedMessage("m3", content: "Bonjour")]), to: conversation("c-clear"))

        XCTAssertEqual(outcome, .sent(conversationId: "c-clear"))
        let sent = try body(sut.api)
        XCTAssertEqual(sent["content"] as? String, "Bonjour")
        XCTAssertEqual(sent["forwardedFromId"] as? String, "m3")
        XCTAssertNil(sent["isEncrypted"])
        XCTAssertEqual(sut.forward.calls, 0, "la passerelle ne recopie rien d'une source chiffrée")
    }

    // MARK: - La copie sur l'appareil garde la protection de la source (#10958)

    func test_copyOnDevice_ofATimedFlame_carriesTheSourceDuration() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        _ = await sut.dispatcher.deliver(copy([protected("f1", flags: .ephemeral, duration: 30)]), to: conversation("c-clear"))

        XCTAssertEqual(try body(sut.api)["ephemeralDuration"] as? Int, 30, "une flamme copiée sur l'appareil reste une flamme")
    }

    func test_copyOnDevice_ofATimedFlame_neverOutlivesItsSource() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        _ = await sut.dispatcher.deliver(copy([protected("f2", flags: .ephemeral, duration: 30)], chosenDurationSeconds: 3_600), to: conversation("c-clear"))
        _ = await sut.dispatcher.deliver(copy([protected("f3", flags: .ephemeral, duration: 30)], chosenDurationSeconds: 10), to: conversation("c-clear"))

        XCTAssertEqual(try body(sut.api, at: 0)["ephemeralDuration"] as? Int, 30, "une durée choisie plus longue est ramenée à la source")
        XCTAssertEqual(try body(sut.api, at: 1)["ephemeralDuration"] as? Int, 10, "une durée choisie plus courte est gardée")
    }

    func test_copyOnDevice_ofABlurredMessage_staysBlurred() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        _ = await sut.dispatcher.deliver(copy([protected("b1", flags: .blurred)]), to: conversation("c-clear"))

        XCTAssertEqual(try body(sut.api)["isBlurred"] as? Bool, true, "un flouté copié sur l'appareil reste flouté")
    }

    func test_copyOnDevice_ofAnOrdinaryMessage_carriesNoProtection() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        _ = await sut.dispatcher.deliver(copy([encryptedMessage("o1", content: "Bonjour")]), to: conversation("c-clear"))

        let sent = try body(sut.api)
        XCTAssertNil(sent["ephemeralDuration"])
        XCTAssertNil(sent["isBlurred"])
    }

    func test_copyOnDevice_refusesAViewOnceOrAfterReadMessage() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        let viewOnce = await sut.dispatcher.deliver(copy([protected("v1", flags: .viewOnce)]), to: conversation("c-clear"))
        let afterRead = await sut.dispatcher.deliver(copy([protected("r1", flags: .ephemeralAfterRead)]), to: conversation("c-clear"))

        guard case .failed = viewOnce, case .failed = afterRead else {
            return XCTFail("un contenu qui ne se transfère pas ne se copie pas davantage, reçu \(viewOnce) / \(afterRead)")
        }
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty)
    }

    func test_copyOnDevice_offline_queuesTheFlameWithItsProtection() async throws {
        let sut = makeSUT(online: false)

        let outcome = await sut.dispatcher.deliver(copy([protected("q1", flags: [.ephemeral, .blurred], duration: 30)]), to: conversation("c-clear"))

        XCTAssertEqual(outcome, .queued(conversationId: "c-clear"))
        let queued = await sut.queue.enqueuedItems
        let item = try XCTUnwrap(queued.first)
        XCTAssertEqual(item.replayProtection.ephemeralDurationSeconds, 30, "le rejeu hors ligne garde la durée")
        XCTAssertTrue(item.replayProtection.isBlurred, "le rejeu hors ligne garde le flou")
        XCTAssertEqual(item.forwardedFromId, "q1")
    }

    func test_theCaptionOfACopiedFlame_carriesTheSameProtection() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-clear")

        _ = await sut.dispatcher.deliver(copy([protected("c1", flags: [.ephemeral, .blurred], duration: 30)], caption: "Regarde vite"),
                                         to: conversation("c-clear"))

        let caption = try body(sut.api, at: 1)
        XCTAssertEqual(caption["content"] as? String, "Regarde vite")
        XCTAssertEqual(caption["ephemeralDuration"] as? Int, 30, "la légende ne survit pas à ce qu'elle légende")
        XCTAssertEqual(caption["isBlurred"] as? Bool, true, "la légende d'un flouté est floutée")
    }

    func test_theCaptionOfACopy_isSealedForAnEncryptedConversation() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-8")

        _ = await sut.dispatcher.deliver(copy([encryptedMessage("e1", content: "Bonjour")], caption: "Mon code : 4521"),
                                         to: conversation("dm-8", encrypted: true))

        XCTAssertEqual(sut.endToEnd.deliveredContents.map(\.text), ["Bonjour", "Mon code : 4521"])
        for index in 0..<2 { try assertSealed(body(sut.api, at: index), hiding: ["Bonjour", "Mon code"]) }
        let queued = await sut.queue.enqueuedItems
        XCTAssertTrue(queued.isEmpty)
    }

    func test_aFlame_towardAnEncryptedConversation_keepsItsProtection() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-5")

        let outcome = await sut.dispatcher.deliver(copy([protected("s1", flags: [.ephemeral, .blurred], duration: 30)]),
                                                   to: conversation("dm-5", encrypted: true))

        XCTAssertEqual(outcome, .sent(conversationId: "dm-5"))
        let sent = try body(sut.api)
        XCTAssertEqual(sent["ephemeralDuration"] as? Int, 30)
        XCTAssertEqual(sent["isBlurred"] as? Bool, true)
        try assertSealed(sent, hiding: ["Bientôt parti", "s1"])
    }

    func test_aViewOnce_neverLeaves_andNoConversationIsCreatedForIt() async {
        let sut = makeSUT()

        let outcome = await sut.dispatcher.deliver(copy([protected("v2", flags: .viewOnce)]), to: person("bob"))

        guard case .failed = outcome else { return XCTFail("reçu \(outcome)") }
        XCTAssertEqual(sut.endToEnd.deliverCallCount, 0)
        await assertNothingLeft(sut)
    }

    // MARK: - « Réessayer » n'envoie rien deux fois (#26305)

    /// Une réponse perdue peut cacher un envoi arrivé : l'essai suivant porte le
    /// même identifiant, que la passerelle dédoublonne.
    func test_retry_afterALostAnswer_keepsTheSameIdentifier() async throws {
        for encrypted in [true, false] {
            let sut = makeSUT()
            stubSend(sut.api, to: "c-retry")
            let request = copy([encryptedMessage("m-lost", content: "Bonjour")])
            sut.api.errorToThrow = URLError(.timedOut)
            let lost = await sut.dispatcher.deliver(request, to: conversation("c-retry", encrypted: encrypted))
            sut.api.errorToThrow = nil
            let resent = await sut.dispatcher.deliver(request, to: conversation("c-retry", encrypted: encrypted))

            guard case .failed = lost else { return XCTFail("reçu \(lost)") }
            XCTAssertEqual(resent, .sent(conversationId: "c-retry"))
            let first = try body(sut.api, at: 0)["clientMessageId"] as? String
            XCTAssertNotNil(first)
            XCTAssertEqual(try body(sut.api, at: 1)["clientMessageId"] as? String, first)
        }
    }

    func test_retry_ofAPhotoWhoseAnswerWasLost_doesNotSealItAgain() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "dm-retry")
        let (message, _) = try openedPhoto("m-photo-lost", in: sut)
        let request = copy([message])
        sut.api.errorToThrow = URLError(.networkConnectionLost)
        _ = await sut.dispatcher.deliver(request, to: conversation("dm-retry", encrypted: true))
        sut.api.errorToThrow = nil

        let resent = await sut.dispatcher.deliver(request, to: conversation("dm-retry", encrypted: true))

        XCTAssertEqual(resent, .sent(conversationId: "dm-retry"))
        XCTAssertEqual(sut.pieces.sealed.count, 1)
    }

    /// Le premier message est parti, le second a échoué : seul le second repart.
    func test_retry_skipsWhatIsAlreadyAccepted() async throws {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-part")
        let sent = encryptedMessage("m-1", content: "Un")
        let (photo, file) = try openedPhoto("m-2", in: sut)
        let bytes = try Data(contentsOf: file)
        try FileManager.default.removeItem(at: file)
        let request = copy([sent, photo], caption: "Deux")
        let first = await sut.dispatcher.deliver(request, to: conversation("c-part"))
        try bytes.write(to: file)

        let second = await sut.dispatcher.deliver(request, to: conversation("c-part"))

        guard case .failed = first else { return XCTFail("reçu \(first)") }
        XCTAssertEqual(second, .queued(conversationId: "c-part"))
        XCTAssertEqual(sut.api.lastPostBodies.count, 1, "« Un » n'est posté qu'une fois")
        let captions = await sut.queue.enqueuedContents
        XCTAssertEqual(captions, ["Deux"])
    }

    /// La légende refusée se dit à la ligne, et « Réessayer » ne renvoie qu'elle.
    func test_aLostCaption_isSaid_andRetriedAlone() async throws {
        let sut = makeSUT()
        let message = Message(id: "m-cap", conversationId: Self.source, senderId: "peer", content: "Regarde", createdAt: Date(), updatedAt: Date())
        let request = ShareSendRequest(
            subject: .messages([message], sourceConversationId: Self.source, conversationIsEncrypted: false),
            keptMessageIds: ["m-cap"], caption: "Lis ça", captionPlacement: .separateMessage,
            grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false
        )
        let first = await sut.dispatcher.deliver(request, to: conversation("c-cap"))
        stubSend(sut.api, to: "c-cap")
        let second = await sut.dispatcher.deliver(request, to: conversation("c-cap"))

        guard case .failed = first else { return XCTFail("une légende perdue ne s'annonce pas « Envoyé », reçu \(first)") }
        XCTAssertEqual(second, .sent(conversationId: "c-cap"))
        XCTAssertEqual(sut.forward.calls, 1, "le message transféré ne repart pas")
        XCTAssertEqual(try body(sut.api, at: 1)["content"] as? String, "Lis ça")
    }

    func test_anotherGesture_sendsAgain() async {
        let sut = makeSUT()
        stubSend(sut.api, to: "c-twice")
        _ = await sut.dispatcher.deliver(text("Salut"), to: conversation("c-twice"))
        _ = await sut.dispatcher.deliver(text("Salut"), to: conversation("c-twice"))
        XCTAssertEqual(sut.api.lastPostBodies.count, 2, "deux gestes, deux messages")
    }

    // MARK: - Rien ne se perd, rien ne se lit ailleurs (#26305)

    func test_copyOnDevice_ofAPhotoWithAPlace_sendsThePlaceBehindThePhoto() async throws {
        let sut = makeSUT()
        var (message, _) = try openedPhoto("m-place", in: sut)
        let place = SharedPlace(latitude: 4.05, longitude: 9.7, name: "Douala")
        message.location = place

        let outcome = await sut.dispatcher.deliver(copy([message]), to: conversation("c-place"))

        XCTAssertEqual(outcome, .queued(conversationId: "c-place"))
        let media = await sut.queue.enqueuedMediaCalls
        let items = await sut.queue.enqueuedItems
        XCTAssertEqual(media.count, 1)
        XCTAssertEqual(items.map(\.location), [place])
    }

    /// Une adresse `file://` servie par le réseau ne fait pas partir un fichier de l'app.
    func test_aServedAddressOfALocalFile_neverLeaves() async throws {
        let secret = try temporaryFile("secret")
        let sut = makeSUT(readableFile: secret)
        var message = Message(id: "m-cage", conversationId: Self.source, senderId: "peer", content: "", createdAt: Date(), updatedAt: Date())
        message.attachments = [MeeshyMessageAttachment(id: "att-l", mimeType: "image/jpeg", fileUrl: secret.absoluteString, uploadedBy: "peer")]

        let outcome = await sut.dispatcher.deliver(copy([message]), to: conversation("dm-cage", encrypted: true))

        guard case .failed = outcome else { return XCTFail("reçu \(outcome)") }
        XCTAssertTrue(sut.pieces.sealed.isEmpty)
        await assertNothingLeft(sut)
    }

    /// Un son transféré garde son type : annoncé MP4, un MP3 ne se lirait plus.
    func test_aForwardedSound_keepsItsType() async throws {
        let file = try temporaryFile("son")
        let sut = makeSUT(readableFile: file)
        stubSend(sut.api, to: "dm-mp3")
        var message = Message(id: "m-mp3", conversationId: Self.source, senderId: "peer", content: "", createdAt: Date(), updatedAt: Date())
        message.attachments = [MeeshyMessageAttachment(id: "att-s", mimeType: "audio/mpeg", fileUrl: "https://x/a.mp3", uploadedBy: "peer")]

        _ = await sut.dispatcher.deliver(copy([message]), to: conversation("dm-mp3", encrypted: true))

        XCTAssertEqual(sut.pieces.sealed.first?.map(\.contentType), ["audio/mpeg"])
    }

    // MARK: - Ce que le serveur reçoit

    private static let photoId = "6add00000000000000000a01"

    private func temporaryFile(_ content: String) throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("share-copy-\(UUID().uuidString).jpg")
        try Data(content.utf8).write(to: file)
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        return file
    }

    /// Un message chiffré ouvert dont la photo est au coffre, pointeur compris.
    private func openedPhoto(_ id: String, in sut: SUT) throws -> (Message, URL) {
        let pointer = E2EEAttachmentPointer(
            id: Self.photoId, key: Data(UUID().uuidString.utf8), digest: Data(repeating: 2, count: 32), size: 5,
            contentType: "image/jpeg", fileName: "IMG_7.jpg", kind: .image
        )
        let file = sut.vault.paths.file(for: pointer)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("photo".utf8).write(to: file)
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        sut.endToEnd.store(.readable(E2EEContent(
            text: "Regarde", language: "fr", replyTo: nil, conversationId: Self.source, clientMessageId: nil,
            sentAt: Date(), attachments: [pointer]
        ), senderUserId: "peer"), for: id)
        let photo = MeeshyMessageAttachment(id: Self.photoId, messageId: id, fileName: "IMG_7.jpg", originalName: "IMG_7.jpg",
                                            mimeType: "image/jpeg", fileUrl: file.absoluteString, uploadedBy: "peer",
                                            isEncrypted: true, encryptionMode: "e2ee")
        return (encryptedMessage(id, content: "Regarde", attachments: [photo]), file)
    }

    /// Le corps posté vers une conversation chiffrée : ni clair, ni nom de
    /// fichier, ni origine.
    private func assertSealed(_ sent: [String: Any], hiding secrets: [String], file: StaticString = #filePath, line: UInt = #line) throws {
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: sent, options: .withoutEscapingSlashes), as: UTF8.self)
        for secret in secrets { XCTAssertFalse(raw.contains(secret), "« \(secret) » part en clair", file: file, line: line) }
        XCTAssertEqual(sent["encryptionMode"] as? String, "e2ee", file: file, line: line)
        XCTAssertNil(sent["forwardedFromId"], "le serveur n'apprend pas d'où vient la copie", file: file, line: line)
    }

    private func assertNothingLeft(_ sut: SUT, file: StaticString = #filePath, line: UInt = #line) async {
        XCTAssertTrue(sut.api.lastPostBodies.isEmpty, "aucun POST ne part", file: file, line: line)
        let items = await sut.queue.enqueuedItems
        let media = await sut.queue.enqueuedMediaCalls
        XCTAssertTrue(items.isEmpty && media.isEmpty, "rien n'attend dans la file", file: file, line: line)
    }
}
