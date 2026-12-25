import XCTest
import GRDB
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// **Une pièce jointe chiffrée de bout en bout, de l'appareil d'Alice à la
/// bulle de Bob** (#10789). Deux installations libsignal RÉELLES de l'app
/// (enrôlement, scelleur, ouvreur de production) sur une fausse passerelle
/// (`LibsignalTestGateway`) et un faux stockage de blobs (`InMemoryBlobGateway`) :
/// Alice chiffre la photo sur son appareil, n'envoie que le blob et le pointeur
/// scellé ; Bob ouvre l'enveloppe, son fil reçoit la ligne servie (un blob
/// opaque, `application/octet-stream`), télécharge, vérifie, déchiffre, et la
/// CELLULE rend une photo, avec son nom et son clair sur le disque protégé.
/// Rien du clair, du nom ni du type n'atteint la passerelle, le stockage de
/// blobs ni la base des messages de l'app.
@MainActor
final class EndToEndAttachmentThreadTests: XCTestCase {

    private let conversationId = "00000000000000000000ab01"
    private let alice = "00000000000000000000aa11"
    private let bob = "00000000000000000000bb22"
    private let serverId = "00000000000000000000ab51"
    private let fileName = "IMG-\(UUID().uuidString).jpg"
    private var socket = MockMessageSocket()

    private func temporaryDirectory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("e2ee-thread-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func installation(_ userId: String, on gateway: LibsignalTestGateway) async throws -> EndToEndMessagingRuntime {
        let runtime = EndToEndMessagingRuntime(provisioning: try LibsignalDeviceProvisioning.inMemory(on: gateway, userId: userId))
        // Le coffre des clairs ne se lit que pour la session ouverte, comme le fait le pont de session de l'app.
        await runtime.open(session: userId)
        _ = try await runtime.ready(for: userId)
        return runtime
    }

    private func openThread(as userId: String, with peerId: String, endToEnd: any EndToEndMessagingProviding, media: EndToEndAttachmentVault, pieces: (any EndToEndPieceSealing)? = nil) async throws -> (ConversationViewModel, MessagePersistenceActor, DatabaseQueue) {
        await CacheCoordinator.shared.messages.invalidate(for: conversationId)
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: userId, username: "u\(userId.suffix(2))", displayName: "U"))
        let messageService = MockMessageService()
        let socket = MockMessageSocket()
        self.socket = socket
        socket.isConnected = true
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let persistence = MessagePersistenceActor(dbWriter: pool)
        await persistence.start()
        let viewModel = ConversationViewModel(
            conversationId: conversationId, isDirect: true, participantUserId: peerId, encryptionMode: E2EEWire.mode,
            authManager: auth, messageService: messageService, conversationService: MockConversationService(),
            reactionService: MockReactionService(), reportService: MockReportService(), messageSocket: socket,
            dependencies: ConversationDependencies(
                persistence: persistence,
                collaborators: ConversationCollaborators(
                    persistence: persistence, syncEngine: ConversationSyncEngine.shared,
                    messageService: messageService, regimeLedger: EndToEndRegimeLedger()
                ),
                endToEndClear: EndToEndThreadClear(media: media, pieces: { pieces })
            ),
            networkMonitor: FakeNetworkMonitor(isOnline: true), offlineQueue: FakeOfflineMessageQueue(), endToEnd: endToEnd
        )
        viewModel.start()
        return (viewModel, persistence, pool)
    }

    /// Ce que la passerelle sert : le littéral et les blobs OPAQUES, jamais le pointeur.
    private func served(blobIds: [String], clientMessageId: String? = nil, id: String? = nil) -> APIMessage {
        let serverId = id ?? serverId
        let client = clientMessageId.map { #""clientMessageId":"\#($0)","# } ?? ""
        let attachments = blobIds.map {
            #"{"id":"\#($0)","messageId":"\#(serverId)","fileName":"e2ee_\#($0).bin","originalName":"","mimeType":"application/octet-stream","fileSize":592,"fileUrl":"2026/10/\#(alice)/e2ee_\#($0).bin","uploadedBy":"\#(alice)","isEncrypted":true,"encryptionMode":"e2ee","createdAt":"2026-10-25T12:00:00.000Z"}"#
        }.joined(separator: ",")
        return JSONStub.decode("""
        {"id":"\(serverId)",\(client)"conversationId":"\(conversationId)","senderId":"\(alice)",
         "content":"\(E2EEWire.contentPlaceholder)","isEncrypted":true,"encryptionMode":"\(E2EEWire.mode)",
         "messageType":"file","messageSource":"user","createdAt":"2026-10-25T12:00:00.000Z",
         "attachments":[\(attachments)],
         "sender":{"id":"\(alice)","username":"u11","displayName":"U"}}
        """)
    }

    private func rendered(_ id: String, in viewModel: ConversationViewModel) -> MeeshyMessage? {
        let store = viewModel.messageStore
        guard let record = store.messages.first(where: { $0.serverId == id || $0.localId == id }),
              var message = store.domainMessage(for: record.localId, currentUserId: viewModel.currentUserId) else { return nil }
        ThreadVisitState.apply(to: &message, from: viewModel)
        return message
    }

    private func eventually(_ what: String, timeout: TimeInterval = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition(), Date() < deadline { try? await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertTrue(condition(), what, file: file, line: line)
    }

    func test_unePhotoChiffreeSurLAppareilDAlice_sAfficheDansLaBulleDeBob_etRienDuClairNeTouchelePassage() async throws {
        let dir = try temporaryDirectory()
        let gateway = LibsignalTestGateway()
        let blobs = InMemoryBlobGateway()
        let aliceDevice = try await installation(alice, on: gateway)
        let bobDevice = try await installation(bob, on: gateway)
        let aliceMedia = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("alice")), fetcher: blobs)
        let bobMedia = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("bob")), fetcher: blobs)
        let photo = Data([0xFF, 0xD8, 0xFF, 0xE0]) + Data("photo-sentinelle-\(UUID().uuidString)".utf8)
        let original = dir.appendingPathComponent("capture.jpg")
        try photo.write(to: original)

        // 1. Alice chiffre sur son appareil : seuls les blobs partent.
        let pointers = try await EndToEndPieceSealer(uploader: blobs, vault: aliceMedia, temporaryDirectory: dir).seal([EndToEndPieceSource(
            localId: "local", fileURL: original, contentType: "image/jpeg", fileName: fileName, kind: .image,
            width: 4032, height: 3024, durationMs: nil, thumbHash: nil, thumbnailJPEG: Data("affiche-claire".utf8), transcript: nil
        )])
        let content = E2EEContent(
            text: nil, language: nil, replyTo: nil, conversationId: conversationId,
            clientMessageId: "cid_alice_1", sentAt: Date(), attachments: pointers,
            fallbackText: "Pièce jointe chiffrée"
        )
        let (alice, conversationId, serverId) = (alice, conversationId, serverId)
        try await aliceDevice.deliver(content, from: alice, to: bob) { sealed in
            gateway.relay(sealed, from: alice, conversationId: conversationId, messageId: serverId)
        }

        // 2. Bob ouvre l'enveloppe ; son fil reçoit la ligne servie, opaque.
        let (thread, persistence, pool) = try await openThread(as: bob, with: alice, endToEnd: bobDevice, media: bobMedia)
        for envelope in gateway.pending(for: bob) { await bobDevice.receive(envelope, as: bob) }
        try await persistence.upsertFromAPIMessages([served(blobIds: pointers.flatMap(\.blobIds))], preferredLanguages: ["fr"])

        // 3. La cellule rend une PHOTO, son nom, et son clair déchiffré sur le disque protégé.
        await eventually("la bulle rend la photo déchiffrée") {
            guard let piece = rendered(serverId, in: thread)?.attachments.first, piece.type == .image,
                  let url = URL(string: piece.fileUrl), let bytes = try? Data(contentsOf: url) else { return false }
            return bytes == photo
        }
        let shown = try XCTUnwrap(rendered(serverId, in: thread))
        XCTAssertEqual(shown.attachments.count, 1, "l'affiche n'est pas une seconde pièce")
        XCTAssertEqual(shown.attachments.first?.originalName, fileName)
        XCTAssertEqual(shown.attachments.first?.mimeType, "image/jpeg")
        XCTAssertEqual(shown.messageType, .image)
        let thumbnail = try XCTUnwrap(shown.attachments.first?.thumbnailUrl.flatMap(URL.init(string:)))
        XCTAssertEqual(try Data(contentsOf: thumbnail), Data("affiche-claire".utf8))

        // 4. Rien du clair, du nom ni du type sur le passage.
        let sentinel = photo.suffix(from: 4)
        for (blobId, blob) in blobs.stored {
            XCTAssertNil(blob.range(of: sentinel), "blob \(blobId) en clair")
            XCTAssertNil(blob.range(of: Data("affiche-claire".utf8)))
            XCTAssertNotEqual(blob.prefix(3), Data([0xFF, 0xD8, 0xFF]), "aucun en-tête JPEG")
        }
        let wire = gateway.wire.reduce(Data(), +)
        XCTAssertNil(wire.range(of: Data(fileName.utf8)), "le nom de fichier n'est pas sur le fil")
        XCTAssertNil(wire.range(of: Data("image/jpeg".utf8)), "le type n'est pas sur le fil")
        let stored = try await pool.read { db in try MessageRecord.fetchAll(db) }
        let databaseText = stored.compactMap { $0.attachmentsJson.map { String(decoding: $0, as: UTF8.self) } }.joined()
        XCTAssertFalse(databaseText.contains(fileName), "la base des messages de l'app ne garde pas le nom")
        XCTAssertFalse(databaseText.contains("image/jpeg"), "ni le type")
    }

    /// Un blob remplacé par le serveur : la bulle ne montre rien de lui.
    func test_unBlobAltereParLeServeur_nAtteintJamaisLaBulle() async throws {
        let dir = try temporaryDirectory()
        let gateway = LibsignalTestGateway()
        let blobs = InMemoryBlobGateway()
        let aliceDevice = try await installation(alice, on: gateway)
        let bobDevice = try await installation(bob, on: gateway)
        let aliceMedia = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("alice")), fetcher: blobs)
        let bobMedia = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("bob")), fetcher: blobs)
        let original = dir.appendingPathComponent("doc.pdf")
        try Data("%PDF-1.7 intègre".utf8).write(to: original)
        let pointers = try await EndToEndPieceSealer(uploader: blobs, vault: aliceMedia, temporaryDirectory: dir).seal([EndToEndPieceSource(
            localId: "local", fileURL: original, contentType: "application/pdf", fileName: "doc.pdf", kind: .file,
            width: nil, height: nil, durationMs: nil, thumbHash: nil, thumbnailJPEG: nil, transcript: nil
        )])
        blobs.tamper = { data in var forged = data; forged[24] ^= 0x01; return forged }
        let content = E2EEContent(text: nil, language: nil, replyTo: nil, conversationId: conversationId, clientMessageId: "cid_2", sentAt: Date(), attachments: pointers, fallbackText: "Pièce jointe chiffrée")
        let (alice, conversationId, serverId) = (alice, conversationId, serverId)
        try await aliceDevice.deliver(content, from: alice, to: bob) { sealed in
            gateway.relay(sealed, from: alice, conversationId: conversationId, messageId: serverId)
        }
        let (thread, persistence, _) = try await openThread(as: bob, with: alice, endToEnd: bobDevice, media: bobMedia)
        for envelope in gateway.pending(for: bob) { await bobDevice.receive(envelope, as: bob) }
        try await persistence.upsertFromAPIMessages([served(blobIds: pointers.flatMap(\.blobIds))], preferredLanguages: ["fr"])
        await eventually("la bulle rend la pièce décrite par le pointeur") { rendered(serverId, in: thread)?.attachments.first?.originalName == "doc.pdf" }
        try? await Task.sleep(nanoseconds: 500_000_000)

        let piece = try XCTUnwrap(rendered(serverId, in: thread)?.attachments.first)
        XCTAssertFalse(FileManager.default.fileExists(atPath: try XCTUnwrap(URL(string: piece.fileUrl)).path),
                       "un condensat faux ne laisse aucun clair à lire")
    }

    /// Audit B2 — un texte chiffré authentique d'Alice, auquel le SERVEUR ajoute
    /// une pièce sur la ligne servie : la bulle n'en montre aucune.
    func test_unePieceAjouteeParLeServeurAUnTexteChiffre_nApparaitPas() async throws {
        let dir = try temporaryDirectory()
        let gateway = LibsignalTestGateway()
        let aliceDevice = try await installation(alice, on: gateway)
        let bobDevice = try await installation(bob, on: gateway)
        let bobMedia = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("bob")), fetcher: InMemoryBlobGateway())
        let content = E2EEContent(text: "bonjour", language: "fr", replyTo: nil, conversationId: conversationId, clientMessageId: "cid_3", sentAt: Date())
        let (alice, conversationId, serverId) = (alice, conversationId, serverId)
        try await aliceDevice.deliver(content, from: alice, to: bob) { sealed in
            gateway.relay(sealed, from: alice, conversationId: conversationId, messageId: serverId)
        }
        let (thread, persistence, _) = try await openThread(as: bob, with: alice, endToEnd: bobDevice, media: bobMedia)
        for envelope in gateway.pending(for: bob) { await bobDevice.receive(envelope, as: bob) }
        let forged: APIMessage = JSONStub.decode("""
        {"id":"\(serverId)","conversationId":"\(conversationId)","senderId":"\(alice)",
         "content":"\(E2EEWire.contentPlaceholder)","isEncrypted":true,"encryptionMode":"\(E2EEWire.mode)",
         "messageType":"image","messageSource":"user","createdAt":"2026-10-25T12:00:00.000Z",
         "attachments":[{"id":"6add0000000000000000beef","mimeType":"image/jpeg","fileUrl":"https://evil.example/fake.jpg","fileName":"fake.jpg","originalName":"fake.jpg","fileSize":10,"uploadedBy":"\(alice)","createdAt":"2026-10-25T12:00:00.000Z"}],
         "sender":{"id":"\(alice)","username":"u11","displayName":"U"}}
        """)

        try await persistence.upsertFromAPIMessages([forged], preferredLanguages: ["fr"])
        await eventually("le texte authentique s'affiche") { rendered(serverId, in: thread)?.content == "bonjour" }

        let shown = try XCTUnwrap(rendered(serverId, in: thread))
        XCTAssertTrue(shown.attachments.isEmpty, "aucune pièce que le serveur ajoute n'apparaît sous le message d'Alice")
        XCTAssertEqual(shown.messageType, .text)
    }

    // MARK: - Côté expéditeur (audit du 2026-12-23)

    private struct Sender {
        let thread: ConversationViewModel
        let pool: DatabaseQueue
        let e2ee: MockEndToEndMessaging
        let blobs: InMemoryBlobGateway
        let media: EndToEndAttachmentVault
        let sealer: EndToEndPieceSealer
        let photo: Data
        let file: URL
        let tempId = ClientMessageId.generate()
    }

    private let legend = "légende secrète"

    private func senderThread() async throws -> Sender {
        let dir = try temporaryDirectory()
        let blobs = InMemoryBlobGateway()
        let media = EndToEndAttachmentVault(paths: EndToEndMediaPaths(directory: dir.appendingPathComponent("alice")), fetcher: blobs)
        let sealer = EndToEndPieceSealer(uploader: blobs, vault: media, temporaryDirectory: dir)
        let e2ee = MockEndToEndMessaging()
        let (thread, _, pool) = try await openThread(as: alice, with: bob, endToEnd: e2ee, media: media, pieces: sealer)
        let photo = Data([0xFF, 0xD8, 0xFF, 0xE0]) + Data("photo-sentinelle-\(UUID().uuidString)".utf8)
        let file = dir.appendingPathComponent(fileName)
        try photo.write(to: file)
        return Sender(thread: thread, pool: pool, e2ee: e2ee, blobs: blobs, media: media, sealer: sealer, photo: photo, file: file)
    }

    private func pose(_ sender: Sender, protection: MessageProtectionIntent = .none) async {
        let local = MeeshyMessageAttachment(
            id: "local1", fileName: fileName, originalName: fileName, mimeType: "image/jpeg", fileSize: sender.photo.count,
            fileUrl: sender.file.absoluteString, thumbnailUrl: sender.file.absoluteString, uploadedBy: alice
        )
        sender.thread.insertOptimisticMediaMessage(
            tempId: sender.tempId, content: legend, attachments: [local], messageType: .image, replyToId: nil, protection: protection
        )
        await eventually("la bulle posée montre la photo locale et sa légende") {
            let shown = rendered(sender.tempId, in: sender.thread)
            return shown?.content == legend && shown?.attachments.first?.fileUrl == sender.file.absoluteString
        }
    }

    private func sealedMessage(_ sender: Sender) async throws -> OutgoingMessage {
        let pointers = try await sender.sealer.seal([EndToEndPieceSource(
            localId: "local1", fileURL: sender.file, contentType: "image/jpeg", fileName: fileName, kind: .image,
            width: nil, height: nil, durationMs: nil, thumbHash: nil, thumbnailJPEG: nil, transcript: nil
        )])
        return OutgoingMessage(
            conversationId: ConversationID(conversationId), content: legend, relation: .none,
            attachments: OutgoingAttachments(ids: pointers.flatMap(\.blobIds), previews: nil, sealed: pointers),
            protection: MessageProtectionIntent.none, reusedClientMessageId: MessageID(sender.tempId)
        )
    }

    private func showsSealedPhoto(_ id: String, _ sender: Sender) -> Bool {
        guard let shown = rendered(id, in: sender.thread), shown.content == legend, shown.messageType == .image,
              let piece = shown.attachments.first, piece.originalName == fileName, piece.encryptionMode == E2EEWire.mode,
              let url = URL(string: piece.fileUrl), let bytes = try? Data(contentsOf: url) else { return false }
        return bytes == sender.photo
    }

    private func attachmentColumns(_ sender: Sender) async throws -> String {
        let rows = try await sender.pool.read { db in try MessageRecord.fetchAll(db) }
        return rows.map { row in
            [row.content, row.attachmentsJson.map { String(decoding: $0, as: UTF8.self) }].compactMap { $0 }.joined()
        }.joined()
    }

    /// Constats 1 et 2 — la légende et la photo d'Alice restent lisibles à la pose, à l'accusé et
    /// à l'écho ; la base des messages, relue APRÈS l'écho, ne porte ni légende, ni nom, ni adresse du clair.
    func test_maPhotoAvecSaLegende_resteLisibleALaPose_aLAccuse_etALEcho_sansClairDansLaBase() async throws {
        let sender = try await senderThread()
        await pose(sender)
        let outgoing = try await sealedMessage(sender)

        let accepted = await sender.thread.send(outgoing).isAccepted
        XCTAssertTrue(accepted)
        XCTAssertEqual(sender.e2ee.deliveredContents.last?.attachments?.map(\.protection), [E2EEAttachmentProtection(MessageProtectionIntent.none)], "rien d'armé se dit aussi (#26446)")
        await eventually("à l'accusé, la bulle lit la pièce du coffre") { showsSealedPhoto(sender.tempId, sender) }

        let ackedId = "000000000000000000000001"
        socket.messageReceived.send(served(blobIds: outgoing.attachments.ids ?? [], clientMessageId: sender.tempId, id: ackedId))
        try? await Task.sleep(nanoseconds: 600_000_000)

        XCTAssertTrue(showsSealedPhoto(sender.tempId, sender), "l'écho ne remplace ni la légende ni la photo")
        let columns = try await attachmentColumns(sender)
        XCTAssertFalse(columns.contains(legend), "la légende ne vit qu'au coffre")
        XCTAssertFalse(columns.contains(fileName), "ni le nom du fichier")
        XCTAssertFalse(columns.contains("file:"), "ni l'adresse du clair")
        XCTAssertFalse(columns.contains("jpeg"), "ni le type")
    }

    /// Constat 3 — « Touchez pour réessayer » renvoie vraiment : la pièce se rechiffre depuis son
    /// fichier gardé, avec sa légende et sa protection, sous le même identifiant client.
    func test_unePieceRestéeEnEchec_seRenvoieChiffree_avecSaLegendeEtSaProtection() async throws {
        let sender = try await senderThread()
        await pose(sender, protection: MessageProtectionIntent(isViewOnce: true))
        await sender.thread.markOptimisticMediaFailed(tempId: sender.tempId, reason: "coupure")
        await eventually("la bulle est en échec") {
            sender.thread.messages.first { $0.id == sender.tempId }?.deliveryStatus == .failed
        }

        await sender.thread.retryMessage(messageId: sender.tempId)

        let sent = try XCTUnwrap(sender.e2ee.deliveredContents.last)
        XCTAssertEqual(sent.text, legend)
        XCTAssertEqual(sent.clientMessageId, sender.tempId)
        let pointer = try XCTUnwrap(sent.attachments?.first)
        XCTAssertEqual(pointer.protection, E2EEAttachmentProtection(MessageProtectionIntent(isViewOnce: true)), "la protection part scellée (#26446)")
        let blob = try XCTUnwrap(sender.blobs.stored[pointer.id])
        XCTAssertEqual(try E2EEAttachmentCipher.open(blob, with: pointer.secret), sender.photo)
        await eventually("la bulle renvoyée lit la pièce du coffre") { showsSealedPhoto(sender.tempId, sender) }
    }

    /// Constat 3 — le fichier disparu : l'échec le dit, rien ne part, rien ne boucle.
    func test_unePieceDontLeFichierADisparu_ditDeLaJoindreDeNouveau() async throws {
        let sender = try await senderThread()
        await pose(sender)
        await sender.thread.markOptimisticMediaFailed(tempId: sender.tempId, reason: "coupure")
        await eventually("la bulle est en échec") {
            sender.thread.messages.first { $0.id == sender.tempId }?.deliveryStatus == .failed
        }
        try FileManager.default.removeItem(at: sender.file)

        await sender.thread.retryMessage(messageId: sender.tempId)

        XCTAssertTrue(sender.e2ee.deliveredContents.isEmpty)
        let row = try await sender.pool.read { db in try MessageRecord.fetchAll(db) }.first
        XCTAssertEqual(row?.lastError, EndToEndSendRefusal.pieceUploadFailed.userMessage)
    }

    /// Constat 9 — un blob que la passerelle ne reconnaît pas est un REFUS lisible, pas une panne réseau.
    func test_unBlobRefuseParLaPasserelle_estUnRefusDePiece_pasUnePanneDeTransport() {
        let error = MeeshyError.rejected(APIRejection(statusCode: 400, code: "E2EE_ATTACHMENT_INVALID", message: "Pièce invalide"))
        guard case .refused(.pieceUploadFailed) = EndToEndSendSealer.classify(error) else {
            return XCTFail("un refus définitif n'est pas une panne de transport")
        }
    }
}
