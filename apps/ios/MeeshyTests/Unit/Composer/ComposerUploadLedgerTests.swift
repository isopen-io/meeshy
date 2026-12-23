import XCTest
import Combine
import GRDB
@testable import Meeshy
@testable import MeeshySDK

/// **On compose et envoie d'autres messages pendant qu'une pièce jointe se
/// téléverse** (demande porteur 2026-11-03, #14696).
///
/// Le compositeur refusait tout envoi tant qu'un lot de pièces jointes était en
/// vol (`guard !composerState.isUploading`), et la fin d'un lot nettoyait l'état
/// PARTAGÉ du compositeur : lever la seule garde aurait effacé les fichiers des
/// pièces ajoutées pendant le téléversement. Ces témoins gardent les deux
/// moitiés : plusieurs lots vivent ensemble, et chacun ne retire que le sien.
@MainActor
final class ComposerUploadLedgerTests: XCTestCase {

    private func file(_ name: String) -> URL {
        URL(fileURLWithPath: "/tmp/\(name)")
    }

    func test_aucunLot_rienNeSeTeleverse() {
        let ledger = ComposerUploadLedger()
        XCTAssertFalse(ledger.isUploading)
    }

    func test_unSecondLot_commencePendantQueLePremierSeTeleverse() {
        var ledger = ComposerUploadLedger()
        let video = UUID(), photo = UUID()
        ledger.begin(video, mediaIds: ["video"])
        ledger.begin(photo, mediaIds: ["photo"])
        XCTAssertEqual(ledger.inFlightCount, 2)
    }

    func test_laFinDuPremierLot_laisseLeSecondEnVol() {
        var ledger = ComposerUploadLedger()
        let video = UUID(), photo = UUID()
        ledger.begin(video, mediaIds: ["video"])
        ledger.begin(photo, mediaIds: ["photo"])
        _ = ledger.finish(video)
        XCTAssertTrue(ledger.isUploading)
        XCTAssertEqual(ledger.inFlightCount, 1)
    }

    /// LE témoin de la perte : le lot vidéo finit pendant que l'utilisateur a
    /// déjà joint une photo au compositeur. Le fichier de la photo reste.
    func test_laFinDUnLot_neRetireQueSesPropresFichiers() {
        var ledger = ComposerUploadLedger()
        let video = UUID()
        ledger.begin(video, mediaIds: ["video"])
        let files = ["video": file("video.mov"), "nouvellePhoto": file("photo.jpg")]
        let released = ledger.finish(video)
        XCTAssertEqual(
            ComposerUploadLedger.remaining(files, releasing: released),
            ["nouvellePhoto": file("photo.jpg")]
        )
    }

    func test_unLotTermine_deuxFois_neRetireRienDePlus() {
        var ledger = ComposerUploadLedger()
        let video = UUID()
        ledger.begin(video, mediaIds: ["video"])
        _ = ledger.finish(video)
        XCTAssertTrue(ledger.finish(video).isEmpty)
        XCTAssertFalse(ledger.isUploading)
    }

    /// Le brouillon durable ne se purge que si le compositeur n'a plus rien à
    /// garder : une pièce jointe ajoutée pendant le téléversement y vit.
    func test_leBrouillon_seGardeTantQueLeCompositeurPorteDesPieces() {
        XCTAssertFalse(ComposerUploadLedger.purgesDraft(pendingAttachmentCount: 1, preparingCount: 0))
        XCTAssertFalse(ComposerUploadLedger.purgesDraft(pendingAttachmentCount: 0, preparingCount: 1))
        XCTAssertTrue(ComposerUploadLedger.purgesDraft(pendingAttachmentCount: 0, preparingCount: 0))
    }

    /// Le compositeur réel : la vidéo finit pendant qu'une photo attend déjà
    /// dans le plateau du message suivant — son fichier reste.
    func test_leCompositeur_neRendQueLesFichiersDuLotTermine() {
        var state = ConversationComposerState()
        let video = UUID()
        state.pendingMediaFiles = ["video": file("video.mov")]
        state.uploads.begin(video, mediaIds: ["video"])
        state.pendingMediaFiles["nouvellePhoto"] = file("photo.jpg")
        XCTAssertTrue(state.isUploading)
        _ = state.settleUpload(video)
        XCTAssertEqual(state.pendingMediaFiles, ["nouvellePhoto": file("photo.jpg")])
        XCTAssertFalse(state.isUploading)
    }

    /// Garde de forme : le tap d'envoi ne se refuse plus parce qu'un lot est en
    /// vol. Les doubles taps restent couverts par le compositeur vidé dans le
    /// même tour (texte et plateau), que `SendEligibility` lit aussitôt.
    func test_leTapDEnvoi_neSeRefusePlusPendantUnTeleversement() throws {
        let src = try String(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/ConversationView+AttachmentHandlers.swift"))
        XCTAssertFalse(src.contains("guard !composerState.isUploading"))
        XCTAssertFalse(src.contains("pendingMediaFiles.removeAll()\n                    composerState.uploadProgress"))
    }

    /// #14702 — la progression ne vit plus au-dessus du compositeur : chaque
    /// bulle porte la sienne. L'ancienne barre globale n'existe plus nulle part
    /// dans l'app (ni déclarée, ni montée), et le plateau n'en lit plus l'état.
    func test_noGlobalUploadBar_isDeclaredOrMountedAnywhereInTheApp() throws {
        let appRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("Meeshy")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: appRoot, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 100)
        let offenders = try files.filter { try String(contentsOf: $0).contains("UploadProgressBar") }
        XCTAssertEqual(offenders.map(\.lastPathComponent), [])
        let banners = try String(contentsOf: appRoot.appendingPathComponent("Features/Main/Views/ConversationView+ComposerBanners.swift"))
        XCTAssertFalse(banners.contains("composerState.uploadProgress"))
    }
}

/// **Chaque bulle de pièce jointe en cours d'envoi montre sa propre
/// progression** (#14702). Le registre associe un tempId de bulle optimiste à
/// un petit objet observé par la seule pastille de cette bulle : la liste ne
/// se redessine pas à chaque octet, et une bulle ne lit jamais la fraction
/// d'une autre.
@MainActor
final class MessageUploadProgressStoreTests: XCTestCase {

    func test_report_twoBubbles_eachKeepsItsOwnPercent() {
        let store = MessageUploadProgressStore()
        store.begin(["video", "photo"])
        store.report(0.12, for: "video")
        store.report(0.87, for: "photo")
        XCTAssertEqual(store.progress(for: "video")?.percent, 12)
        XCTAssertEqual(store.progress(for: "photo")?.percent, 87)
    }

    func test_begin_beforeAnyReport_hasNoPercentYet() {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        XCTAssertNotNil(store.progress(for: "video"))
        XCTAssertNil(store.progress(for: "video")?.percent)
    }

    func test_report_unknownTempId_isIgnored() {
        let store = MessageUploadProgressStore()
        store.report(0.5, for: "inconnu")
        XCTAssertNil(store.progress(for: "inconnu"))
    }

    func test_end_removesOnlyThatBubble() {
        let store = MessageUploadProgressStore()
        store.begin(["video", "photo"])
        store.report(0.4, for: "photo")
        store.end(["video"])
        XCTAssertNil(store.progress(for: "video"))
        XCTAssertEqual(store.progress(for: "photo")?.percent, 40)
    }

    /// La fréquence est bornée : une bulle ne republie qu'à chaque point de
    /// pourcentage gagné, jamais à chaque paquet TUS.
    func test_report_subPercentSteps_publishOncePerPercent() {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        guard let progress = store.progress(for: "video") else { return XCTFail("bulle non inscrite") }
        var publishes = 0
        let watch = progress.objectWillChange.sink { publishes += 1 }
        [0.101, 0.103, 0.105, 0.109, 0.110, 0.115].forEach { store.report($0, for: "video") }
        watch.cancel()
        XCTAssertEqual(publishes, 2)
        XCTAssertEqual(progress.percent, 11)
    }

    func test_report_outOfRangeFraction_isClamped() {
        let store = MessageUploadProgressStore()
        store.begin(["a", "b"])
        store.report(1.7, for: "a")
        store.report(-0.2, for: "b")
        XCTAssertEqual(store.progress(for: "a")?.percent, 100)
        XCTAssertEqual(store.progress(for: "b")?.percent, 0)
    }

    func test_begin_twice_keepsTheSameObservedObject() {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        let first = store.progress(for: "video")
        store.report(0.3, for: "video")
        store.begin(["video"])
        XCTAssertTrue(first === store.progress(for: "video"))
        XCTAssertEqual(store.progress(for: "video")?.percent, 30)
    }

    /// Le pied de bulle réserve la largeur du plus large pourcentage : 9 % → 10 % → 100 %
    /// ne déplace plus l'heure ni les coches voisines.
    func test_reservedLabel_isTheWidestPercent() {
        let locale = Locale(identifier: "fr_FR")
        XCTAssertEqual(
            MessageUploadProgress.reservedLabel(locale: locale),
            MessageUploadProgress.accessibilityValue(percent: 100, locale: locale)
        )
    }

    func test_accessibilityValue_spellsThePercent() {
        let spoken = MessageUploadProgress.accessibilityValue(percent: 42, locale: Locale(identifier: "fr_FR"))
        XCTAssertTrue(spoken.hasPrefix("42"))
        XCTAssertTrue(spoken.hasSuffix("%"))
    }
}

/// **La progression d'une bulle appartient à l'application, pas au ViewModel** (#16275) :
/// elle survit à la sortie de la conversation, et la reprise par la file durable publie sous
/// le même identifiant que l'envoi en direct.
@MainActor
final class MessageUploadProgressReplayTests: XCTestCase {

    private func makeCollaborators() throws -> ConversationCollaborators {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return ConversationCollaborators(
            persistence: MessagePersistenceActor(dbWriter: pool),
            syncEngine: ConversationSyncEngine.shared,
            messageService: MockMessageService(),
            regimeLedger: EndToEndRegimeLedger()
        )
    }

    private func tick(sent: Int64, total: Int64) -> UploadQueueProgress {
        UploadQueueProgress(
            files: [], totalFiles: 1, completedFiles: 0, totalBytes: total, uploadedBytes: sent,
            globalPercentage: total > 0 ? Double(sent) / Double(total) * 100 : 0
        )
    }

    private func drainMainQueue() async {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { continuation.resume() }
        }
    }

    func test_collaborators_conversationReopened_readsTheRunningProgress() throws {
        let cmid = ClientMessageId.generate()
        let leftConversation = try makeCollaborators()
        leftConversation.uploadProgress.begin([cmid])
        leftConversation.uploadProgress.report(sent: 40, total: 100, for: cmid)

        let reopened = try makeCollaborators()

        XCTAssertEqual(reopened.uploadProgress.progress(for: cmid)?.percent, 40)
        leftConversation.uploadProgress.end([cmid])
    }

    func test_reportBytes_servesThePercentOfTheBubble() {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        store.report(sent: 25, total: 200, for: "video")
        XCTAssertEqual(store.progress(for: "video")?.percent, 12)
    }

    func test_reportBytes_unknownTotal_keepsTheClock() {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        store.report(sent: 0, total: 0, for: "video")
        XCTAssertNil(store.progress(for: "video")?.percent)
    }

    /// La cellule d'une bulle en attente se configure AVANT que la file ne la reprenne, et
    /// rien ne la reconfigure ensuite : l'objet qu'elle a reçu est celui que la reprise nourrit.
    func test_progress_pendingBubbleConfiguredBeforeTheReplay_receivesItsTicks() {
        let store = MessageUploadProgressStore()
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        XCTAssertNil(heldByTheCell?.percent)

        store.begin([cmid])
        store.report(sent: 30, total: 100, for: cmid)

        XCTAssertEqual(heldByTheCell?.percent, 30)
    }

    func test_progress_serverMessageId_hasNoObject() {
        XCTAssertNil(MessageUploadProgressStore().progress(for: "507f1f77bcf86cd799439011"))
    }

    /// Le registre vit autant que l'application : une bulle de texte vue une fois n'y reste pas.
    func test_progress_idleObjectNobodyHolds_isNotRetained() {
        let store = MessageUploadProgressStore()
        weak var idle: MessageUploadProgress?
        autoreleasepool { idle = store.progress(for: ClientMessageId.generate()) }
        XCTAssertNil(idle)
    }

    /// Une reprise qui échoue rend l'horloge à la bulle : elle ne reste pas figée à 97 %.
    func test_end_objectStillHeldByTheCell_goesBackToTheClock() {
        let store = MessageUploadProgressStore()
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        store.begin([cmid])
        store.report(sent: 97, total: 100, for: cmid)

        store.end([cmid])

        XCTAssertNil(heldByTheCell?.percent)
    }

    func test_relayWatch_replayTicks_reachTheBubbleOfThatCmid() async {
        let store = MessageUploadProgressStore()
        let relay = ReplayUploadProgressRelay(store: store)
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        let ticks = PassthroughSubject<UploadQueueProgress, Never>()

        relay.watch(ticks.eraseToAnyPublisher(), for: cmid)
        ticks.send(tick(sent: 512, total: 1024))
        await drainMainQueue()

        XCTAssertEqual(heldByTheCell?.percent, 50)
    }

    func test_relayStop_lateTickChangesNothing() async {
        let store = MessageUploadProgressStore()
        let relay = ReplayUploadProgressRelay(store: store)
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        let ticks = PassthroughSubject<UploadQueueProgress, Never>()
        relay.watch(ticks.eraseToAnyPublisher(), for: cmid)
        ticks.send(tick(sent: 10, total: 100))
        await drainMainQueue()

        relay.stop(cmid)
        ticks.send(tick(sent: 90, total: 100))
        await drainMainQueue()

        XCTAssertNil(heldByTheCell?.percent)
    }

    /// Un groupe en échec rejoint la file pendant que le reste de son lot monte encore : la fin
    /// du lot en direct ne fait pas taire la reprise déjà partie.
    func test_relayWatch_liveBatchSettlesDuringTheReplay_keepsPublishing() async {
        let store = MessageUploadProgressStore()
        let relay = ReplayUploadProgressRelay(store: store)
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        let ticks = PassthroughSubject<UploadQueueProgress, Never>()
        store.begin([cmid])
        relay.watch(ticks.eraseToAnyPublisher(), for: cmid)

        store.end([cmid])
        ticks.send(tick(sent: 60, total: 100))
        await drainMainQueue()

        XCTAssertEqual(heldByTheCell?.percent, 60)
        relay.stop(cmid)
    }

    /// Plusieurs pistes montent l'une après l'autre : sans le lot déclaré, la bulle oscillerait
    /// à 100 % à chaque fin de piste.
    func test_relayUploader_declaresTheWholeBatchAndReachesTheBubble() async throws {
        let store = MessageUploadProgressStore()
        let relay = ReplayUploadProgressRelay(store: store)
        let cmid = ClientMessageId.generate()
        let heldByTheCell = store.progress(for: cmid)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(cmid).bin")
        try Data(repeating: 1, count: 2_048).write(to: file)
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        let baseURL = try XCTUnwrap(URL(string: "https://staging.meeshy.me"))

        _ = await relay.uploader(baseURL: baseURL, for: cmid, stored: [file.path])
        await drainMainQueue()

        XCTAssertEqual(heldByTheCell?.percent, 0)
        relay.stop(cmid)
    }

    /// Le téléverseur d'un rejeu ne se construit qu'au relais : une troisième branche de
    /// `dispatchSendMessage` qui en créerait un à la main remonterait sans progression.
    func test_replayBranches_buildTheirUploaderThroughTheRelay() throws {
        let source = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Services/OutboxDispatcher+Messages.swift")
        let text = try String(contentsOf: source, encoding: .utf8)

        XCTAssertFalse(text.contains("TusUploadManager(baseURL:"))
        XCTAssertEqual(text.components(separatedBy: "ReplayUploadProgressRelay.shared.uploader(").count - 1, 1)
        XCTAssertEqual(text.components(separatedBy: "await replayUploader(").count - 1, 2)
    }

    /// Reprise en échec comme reprise réussie : la bulle ne garde pas un anneau sans envoi derrière.
    func test_dispatchSendMessage_replayEnds_relayStops() async throws {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let persistence = MessagePersistenceActor(dbWriter: pool)
        let dispatcher = OutboxDispatcher(messageService: MockMessageService(), persistence: { persistence })
        let cmid = ClientMessageId.generate()
        let heldByTheCell = MessageUploadProgressStore.shared.progress(for: cmid)
        let ticks = PassthroughSubject<UploadQueueProgress, Never>()
        ReplayUploadProgressRelay.shared.watch(ticks.eraseToAnyPublisher(), for: cmid)
        ticks.send(tick(sent: 70, total: 100))
        await drainMainQueue()
        XCTAssertEqual(heldByTheCell?.percent, 70)

        let unreadable = OutboxRecord(
            kind: .sendMessage, conversationId: "conv", clientMessageId: cmid, payload: Data("pas du json".utf8)
        )
        try? await dispatcher.dispatchSendMessageRecordingFailure(unreadable)
        await drainMainQueue()
        await Task.yield()
        await drainMainQueue()

        XCTAssertNil(heldByTheCell?.percent)
    }
}

// MARK: - L'état de transfert se lit SUR chaque pièce (#25138)

/// **La loi pure qui dit, pour UNE pièce, où en est son transfert** — préparation, envoi,
/// téléchargement, échec, repos — à partir des deux registres (envoi, téléchargement).
final class PieceTransferLawTests: XCTestCase {

    private func bytes(_ done: Int64, _ total: Int64) -> TransferBytes { TransferBytes(done: done, total: total) }

    private func facts(
        piece: TransferBytes? = nil, message: TransferBytes? = nil, cancellable: Bool = true
    ) -> PieceUploadFacts {
        PieceUploadFacts(piece: piece, message: message, isCancellable: cancellable)
    }

    func test_state_servedPieceWithNothingInFlight_isIdle() {
        XCTAssertEqual(PieceTransferLaw.state(isLocalFile: false, sendFailed: false, upload: nil, download: nil), .idle)
    }

    func test_state_servedPieceBeingFetched_isDownloadingWithItsBytes() {
        let state = PieceTransferLaw.state(isLocalFile: false, sendFailed: false, upload: nil, download: bytes(410, 850))
        XCTAssertEqual(state, .downloading(bytes(410, 850)))
    }

    /// Une pièce servie ne monte jamais : le registre d'envoi de sa bulle ne la concerne plus.
    func test_state_servedPiece_ignoresTheUploadRegistry() {
        let state = PieceTransferLaw.state(
            isLocalFile: false, sendFailed: true, upload: facts(piece: bytes(5, 10)), download: nil)
        XCTAssertEqual(state, .idle)
    }

    func test_state_localPieceOfABubbleThatJustLeft_isPreparing() {
        XCTAssertEqual(
            PieceTransferLaw.state(isLocalFile: true, sendFailed: false, upload: facts(), download: nil), .preparing)
    }

    func test_state_localPieceWithItsOwnBytes_isUploadingThoseBytes() {
        let state = PieceTransferLaw.state(
            isLocalFile: true, sendFailed: false,
            upload: facts(piece: bytes(30, 100), message: bytes(130, 300)), download: nil)
        XCTAssertEqual(state, .uploading(bytes(30, 100)))
    }

    /// Dans une grille, la case dont le fichier n'a pas commencé ne prête pas l'avance des autres.
    func test_state_knownPieceAtZero_staysPreparingWhateverItsBubbleHasSent() {
        let state = PieceTransferLaw.state(
            isLocalFile: true, sendFailed: false,
            upload: facts(piece: bytes(0, 100), message: bytes(200, 300)), download: nil)
        XCTAssertEqual(state, .preparing)
    }

    /// Un transport qui ne nomme pas ses pièces laisse à chacune l'agrégat de sa bulle.
    func test_state_unnamedPiece_fallsBackOnItsBubbleAggregate() {
        let state = PieceTransferLaw.state(
            isLocalFile: true, sendFailed: false, upload: facts(message: bytes(40, 100)), download: nil)
        XCTAssertEqual(state, .uploading(bytes(40, 100)))
    }

    func test_state_failedSend_winsOverARegistryStillOpen() {
        let state = PieceTransferLaw.state(
            isLocalFile: true, sendFailed: true, upload: facts(piece: bytes(30, 100)), download: nil)
        XCTAssertEqual(state, .failed)
    }

    /// En file hors ligne, rien ne monte : c'est l'accusé du pied qui parle, pas la pièce.
    func test_state_localPieceWhoseBubbleIsNotUploading_isIdle() {
        XCTAssertEqual(PieceTransferLaw.state(isLocalFile: true, sendFailed: false, upload: nil, download: nil), .idle)
    }

    func test_isCancellable_uploadFollowsTheOfferOfItsPath_downloadAlwaysIs() {
        let live = facts(cancellable: true)
        let replay = facts(cancellable: false)
        XCTAssertTrue(PieceTransferLaw.isCancellable(.preparing, upload: live))
        XCTAssertTrue(PieceTransferLaw.isCancellable(.uploading(bytes(1, 2)), upload: live))
        XCTAssertFalse(PieceTransferLaw.isCancellable(.preparing, upload: replay))
        XCTAssertFalse(PieceTransferLaw.isCancellable(.uploading(bytes(1, 2)), upload: replay))
        XCTAssertTrue(PieceTransferLaw.isCancellable(.downloading(bytes(1, 2)), upload: nil))
        XCTAssertFalse(PieceTransferLaw.isCancellable(.failed, upload: live))
        XCTAssertFalse(PieceTransferLaw.isCancellable(.idle, upload: live))
    }

    func test_transferBytes_readsDifferently_onlyAtAStepTheEyeCanRead() {
        let megabyte: Int64 = 1_000_000
        let base = bytes(40 * megabyte, 1_000 * megabyte)
        XCTAssertTrue(base.readsDifferently(from: nil))
        XCTAssertFalse(bytes(40 * megabyte + 64_000, 1_000 * megabyte).readsDifferently(from: base),
                       "un écho de 64 Kio ne change ni le pourcentage ni le libellé d'octets")
        XCTAssertTrue(bytes(40 * megabyte + 100_000, 1_000 * megabyte).readsDifferently(from: base))
        XCTAssertTrue(bytes(50 * megabyte, 1_000 * megabyte).readsDifferently(from: base))
        XCTAssertTrue(bytes(40 * megabyte, 2_000 * megabyte).readsDifferently(from: base))
    }

    func test_transferBytes_fraction_isBoundedAndSurvivesAnUnknownTotal() {
        XCTAssertEqual(bytes(0, 0).fraction, 0)
        XCTAssertEqual(bytes(150, 100).fraction, 1)
        XCTAssertEqual(bytes(25, 200).percent, 12)
    }

    func test_uploadKey_isTheSameForTheLivePieceAndItsReplayedFile() {
        let file = URL(fileURLWithPath: "/tmp/outbox/photo.jpg")
        let piece = MeeshyMessageAttachment(id: "local", fileUrl: file.absoluteString)
        XCTAssertEqual(PieceTransferLaw.uploadKey(of: piece), PieceTransferLaw.uploadKey(ofFile: file))
        XCTAssertTrue(PieceTransferLaw.isLocalFile(piece))
        XCTAssertFalse(PieceTransferLaw.isLocalFile(MeeshyMessageAttachment(id: "srv", fileUrl: "/api/v1/attachments/file/x.jpg")))
    }

    private func line(_ tag: String?, _ status: UploadFileStatus, _ sent: Int64, of size: Int64 = 100) -> FileUploadProgress {
        FileUploadProgress(
            fileId: UUID().uuidString, fileName: "f", fileSize: size, status: status,
            percentage: 0, bytesUploaded: sent, error: nil, attachmentId: nil, tag: tag
        )
    }

    func test_tickPieces_oneLinePerTag_untaggedFilesLeftToTheAggregate() {
        let pieces = PieceUploadTick.pieces(in: [line("b", .uploading, 10), line(nil, .uploading, 99), line("a", .complete, 100)])
        XCTAssertEqual(pieces, [
            PieceUploadTick.Piece(key: "a", sent: 100, total: 100),
            PieceUploadTick.Piece(key: "b", sent: 10, total: 100),
        ])
    }

    /// Un HEIC refusé repart en JPEG sous la même étiquette : l'anneau suit le fichier qui monte.
    func test_tickPieces_sameTagTwice_theLineStillInFlightWins() {
        let pieces = PieceUploadTick.pieces(in: [line("p", .error, 100), line("p", .uploading, 20, of: 80)])
        XCTAssertEqual(pieces, [PieceUploadTick.Piece(key: "p", sent: 20, total: 80)])
    }
}

/// **Dans une grille, chaque case a SA progression** (#25138) : le registre d'envoi tient,
/// sous la bulle, une ligne par pièce, et le chemin d'annulation de l'envoi.
@MainActor
final class MessageUploadPieceProgressTests: XCTestCase {

    func test_begin_marksTheBubbleActive_beforeAnyByte() {
        let store = MessageUploadProgressStore()
        let heldByTheCell = store.progress(for: ClientMessageId.generate())
        XCTAssertEqual(heldByTheCell?.isActive, false)

        store.begin(["bubble"])

        XCTAssertEqual(store.progress(for: "bubble")?.isActive, true)
        XCTAssertNotNil(store.progress(for: "bubble")?.facts(forPiece: "file:///a.jpg"))
        XCTAssertNil(store.progress(for: "bubble")?.facts(forPiece: "file:///a.jpg")?.piece)
    }

    func test_reportPiece_twoPiecesOfOneBubble_eachKeepsItsOwnBytes() throws {
        let store = MessageUploadProgressStore()
        store.begin(["grid"])
        let bubble = try XCTUnwrap(store.progress(for: "grid"))
        let first = bubble.piece(for: "file:///a.jpg")
        let second = bubble.piece(for: "file:///b.jpg")

        store.report(piece: "file:///a.jpg", sent: 30, total: 100, for: "grid")
        store.report(sent: 30, total: 300, for: "grid")

        XCTAssertEqual(first.bytes, TransferBytes(done: 30, total: 100))
        XCTAssertNil(second.bytes, "la case voisine n'a rien envoyé : elle ne lit pas l'avance de la première")
        XCTAssertEqual(bubble.bytes, TransferBytes(done: 30, total: 300))
        XCTAssertEqual(bubble.percent, 10)
        XCTAssertTrue(first === bubble.piece(for: "file:///a.jpg"))
    }

    func test_reportPiece_unknownBubbleOrTotal_isIgnored() throws {
        let store = MessageUploadProgressStore()
        store.report(piece: "k", sent: 1, total: 2, for: "nobody")
        store.begin(["bubble"])
        store.report(piece: "k", sent: 1, total: 0, for: "bubble")
        XCTAssertNil(try XCTUnwrap(store.progress(for: "bubble")).piece(for: "k").bytes)
    }

    /// Un tick sous le pas lisible ne republie pas : la vignette ne se redessine pas pour rien.
    func test_reportPiece_belowTheReadableStep_doesNotRepublish() throws {
        let store = MessageUploadProgressStore()
        store.begin(["video"])
        let piece = try XCTUnwrap(store.progress(for: "video")).piece(for: "k")
        var publications = 0
        let watch = piece.objectWillChange.sink { _ in publications += 1 }
        let total: Int64 = 1_000_000_000

        store.report(piece: "k", sent: 40_000_000, total: total, for: "video")
        store.report(piece: "k", sent: 40_064_000, total: total, for: "video")
        store.report(piece: "k", sent: 40_100_000, total: total, for: "video")

        XCTAssertEqual(publications, 2)
        watch.cancel()
    }

    func test_end_piecesReturnToRest_andTheCellKeepsTheSameObjects() throws {
        let store = MessageUploadProgressStore()
        store.begin(["bubble"])
        let bubble = try XCTUnwrap(store.progress(for: "bubble"))
        let piece = bubble.piece(for: "k")
        store.report(piece: "k", sent: 5, total: 10, for: "bubble")
        store.offerCancel(for: "bubble") {}

        store.end(["bubble"])

        XCTAssertNil(piece.bytes)
        XCTAssertNil(bubble.bytes)
        XCTAssertFalse(bubble.isActive)
        XCTAssertFalse(bubble.isCancellable)
        XCTAssertNil(bubble.facts(forPiece: "k"))
        XCTAssertTrue(piece === bubble.piece(for: "k"), "la reprise nourrira l'objet que la vignette observe déjà")
    }

    func test_offerCancel_touchingTheRingRunsThePath_andWithdrawingDisarmsIt() throws {
        let store = MessageUploadProgressStore()
        store.begin(["bubble"])
        let bubble = try XCTUnwrap(store.progress(for: "bubble"))
        var cancelled = 0
        XCTAssertFalse(bubble.isCancellable)

        store.offerCancel(for: "bubble") { cancelled += 1 }
        XCTAssertTrue(bubble.isCancellable)
        XCTAssertEqual(bubble.facts(forPiece: "k")?.isCancellable, true)
        bubble.cancel()
        XCTAssertEqual(cancelled, 1)

        store.offerCancel(for: "bubble", nil)
        bubble.cancel()
        XCTAssertFalse(bubble.isCancellable)
        XCTAssertEqual(cancelled, 1)
    }

    /// La reprise par la file durable nomme ses pièces comme l'envoi en direct, et n'offre pas d'annulation.
    func test_replayRelay_publishesEachTaggedPiece_withoutACancelPath() async throws {
        let store = MessageUploadProgressStore()
        let relay = ReplayUploadProgressRelay(store: store)
        let ticks = PassthroughSubject<UploadQueueProgress, Never>()
        relay.watch(ticks.eraseToAnyPublisher(), for: "cmid")
        let bubble = try XCTUnwrap(store.progress(for: "cmid"))

        ticks.send(UploadQueueProgress(
            files: [FileUploadProgress(
                fileId: "f", fileName: "v.mp4", fileSize: 200, status: .uploading, percentage: 25,
                bytesUploaded: 50, error: nil, attachmentId: nil, tag: "file:///v.mp4"
            )],
            totalFiles: 1, completedFiles: 0, totalBytes: 200, uploadedBytes: 50, globalPercentage: 25
        ))
        await withCheckedContinuation { continuation in DispatchQueue.main.async { continuation.resume() } }

        XCTAssertEqual(bubble.piece(for: "file:///v.mp4").bytes, TransferBytes(done: 50, total: 200))
        XCTAssertFalse(bubble.isCancellable)
        relay.stop("cmid")
        XCTAssertFalse(bubble.isActive)
    }
}

/// **Le pied garde l'accusé ; la progression vit sur la pièce** (#25138).
final class PieceTransferMountingGuardTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
        let text = try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
        XCTAssertFalse(text.isEmpty, "la garde lit une source vide : chemin faux (\(path))")
        return AppSourceGuard.stripComments(text)
    }

    func test_footerGlyph_drawsNoProgress() throws {
        let footer = try source("Meeshy/Features/Main/Views/Bubble/BubbleDeliveryCheck.swift")
        XCTAssertFalse(footer.contains(".trim("), "le pied ne dessine plus d'anneau de progression")
        XCTAssertFalse(footer.contains("@ObservedObject"), "le pied n'observe plus le registre d'envoi")
        XCTAssertFalse(footer.contains("MessageUploadProgress.accessibilityValue"), "le pied ne dit plus de pourcentage")
        XCTAssertTrue(footer.contains("SendingClockGlyph(sendStartedAt: sendStartedAt, tint: tint)"))
    }

    /// UNE vue dessine l'anneau : le badge de téléchargement n'en garde pas une copie.
    func test_downloadBadge_drawsItsRingThroughTheSharedBadge() throws {
        let badge = try source("Meeshy/Features/Main/Views/DownloadBadgeView.swift")
        XCTAssertTrue(badge.contains("PieceTransferBadge("))
        XCTAssertTrue(badge.contains("PieceTransferLaw.state("))
        XCTAssertFalse(badge.contains(".trim("))
    }

    func test_everyPieceHost_mountsTheUploadBadge_inBubblesAndFocal() throws {
        let hosts = [
            "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift",
            "Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift",
            "Meeshy/Features/Main/Views/Bubble/BubbleCarouselView.swift",
            "Meeshy/Features/Main/Views/ConversationMediaViews.swift",
            "Meeshy/Features/Main/Views/Bubble/BubbleAttachmentView.swift",
        ]
        for host in hosts {
            let text = try source(host)
            XCTAssertTrue(text.contains("PieceUploadBadge(") || text.contains(".modifier(PieceUploadOverlay(")
                            || text.contains(".modifier(PieceUploadOnPlayControl("),
                          "\(host) ne pose pas l'anneau d'envoi de ses pièces")
        }
    }

    func test_bothUploadPaths_nameTheirPieces() throws {
        let live = try source("Meeshy/Features/Main/Views/MediaGroupUploader.swift")
        XCTAssertTrue(live.contains("progressTag: PieceTransferLaw.uploadKey(ofFile: item.fileURL)"))
        let replay = try source("Meeshy/Features/Main/Services/OutboxDispatcher+Messages.swift")
        XCTAssertEqual(replay.components(separatedBy: "progressTag: PieceTransferLaw.uploadKey(ofFile:").count - 1, 2)
    }
}

/// **Le téléchargement d'une pièce se décide par des valeurs, et passe par le registre** (#25139).
@MainActor
final class PieceDownloadLawTests: XCTestCase {

    func test_bytes_fallsBackOnTheDeclaredSizeUntilTheServerAnswers() {
        XCTAssertEqual(PieceDownloadLaw.bytes(downloaded: 10, total: 0, declaredSize: 200), TransferBytes(done: 10, total: 200))
        XCTAssertEqual(PieceDownloadLaw.bytes(downloaded: 10, total: 80, declaredSize: 200), TransferBytes(done: 10, total: 80))
        XCTAssertEqual(PieceDownloadLaw.bytes(downloaded: -5, total: 0, declaredSize: -1), TransferBytes(done: 0, total: 0))
    }

    func test_downloadBytes_makeAnInFlightDownloadingState_thatCancels() {
        let download = PieceDownloadLaw.bytes(downloaded: 40, total: 100, declaredSize: 0)
        let state = PieceTransferLaw.state(isLocalFile: false, sendFailed: false, upload: nil, download: download)
        XCTAssertEqual(state, .downloading(download))
        XCTAssertTrue(PieceTransferLaw.isCancellable(state, upload: nil))
    }

    func test_automaticImageURL_followsThePolicy() {
        XCTAssertNil(PieceDownloadLaw.automaticImageURL(policyAllows: false, fileUrl: "https://m/o.jpg", displayedURL: nil))
        XCTAssertEqual(PieceDownloadLaw.automaticImageURL(policyAllows: true, fileUrl: "https://m/o.jpg", displayedURL: nil), "https://m/o.jpg")
    }

    func test_automaticImageURL_prefersTheFormTheTileDisplays() {
        XCTAssertEqual(
            PieceDownloadLaw.automaticImageURL(policyAllows: true, fileUrl: "https://m/o.jpg", displayedURL: "https://m/v.jpg"),
            "https://m/v.jpg"
        )
        XCTAssertEqual(
            PieceDownloadLaw.automaticImageURL(policyAllows: true, fileUrl: "https://m/o.jpg", displayedURL: ""),
            "https://m/o.jpg"
        )
    }

    func test_automaticImageURL_neverDownloadsALocalOrEmptyPiece() {
        XCTAssertNil(PieceDownloadLaw.automaticImageURL(policyAllows: true, fileUrl: "file:///a.jpg", displayedURL: nil))
        XCTAssertNil(PieceDownloadLaw.automaticImageURL(policyAllows: true, fileUrl: "", displayedURL: nil))
    }

    func test_documentTap_startsOnlyAMissingIdleServedDocument() {
        func starts(_ url: String = "https://m/d.pdf", onDevice: Bool = false, cached: Bool = false, busy: Bool = false) -> Bool {
            PieceDownloadLaw.documentTapStartsDownload(fileUrl: url, isOnDevice: onDevice, isCached: cached, isDownloading: busy)
        }
        XCTAssertTrue(starts())
        XCTAssertFalse(starts(onDevice: true))
        XCTAssertFalse(starts(cached: true))
        XCTAssertFalse(starts(busy: true))
        XCTAssertFalse(starts("file:///d.pdf"))
        XCTAssertFalse(starts(""))
    }

    func test_saveMayProceed_onlyAfterAFinishedOrAbsentDownload() {
        XCTAssertTrue(PieceDownloadLaw.saveMayProceed(afterDownloadEnded: true))
        XCTAssertTrue(PieceDownloadLaw.saveMayProceed(afterDownloadEnded: nil))
        XCTAssertFalse(PieceDownloadLaw.saveMayProceed(afterDownloadEnded: false))
    }

    func test_downloadAndWait_withNothingToDownload_rendersNil() async {
        let center = AttachmentDownloadCenter(haptics: { _ in })
        let outcome = await center.downloadAndWait(urlString: "", cacheStore: .document)
        XCTAssertNil(outcome)
    }

    func test_documentKind_isReadFromItsOwnStore() {
        XCTAssertTrue(AttachmentDownloadCenter.isOnDevice(
            urlString: "https://m/d.pdf", kind: .document, stat: { _, kind in kind == .document }, fileExists: { _ in false }))
        XCTAssertFalse(AttachmentDownloadCenter.isOnDevice(
            urlString: "https://m/d.pdf", kind: .document, stat: { _, kind in kind == .image }, fileExists: { _ in false }))
    }
}

/// **Aucun téléchargement de média du fil ne contourne le registre** (#25139).
final class PieceDownloadRoutingGuardTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
        let text = try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
        XCTAssertFalse(text.isEmpty, "la garde lit une source vide : chemin faux (\(path))")
        return AppSourceGuard.stripComments(text)
    }

    func test_prefetch_sendsFullImagesAndAudioThroughTheCenter() throws {
        let handler = try source("Meeshy/Features/Main/ViewModels/Conversation/ConversationMediaHandler.swift")
        XCTAssertTrue(handler.contains("prefetchThroughCenter(resolved, size: size, kind: .image)"))
        XCTAssertTrue(handler.contains("prefetchThroughCenter(resolved, size: size, kind: .audio)"))
        XCTAssertFalse(handler.contains("CacheCoordinator.shared.audio.data(for:"), "l'audio ne contourne plus le registre")
    }

    func test_downloadBadge_startsTheAutomaticImageThroughTheCenter() throws {
        let badge = try source("Meeshy/Features/Main/Views/DownloadBadgeView.swift")
        XCTAssertTrue(badge.contains("startAutomaticImage("))
        XCTAssertTrue(badge.contains("PieceDownloadLaw.automaticImageURL("))
    }

    func test_documentCard_mountsTheDownloadRing() throws {
        let host = try source("Meeshy/Features/Main/Views/Bubble/BubbleAttachmentView.swift")
        XCTAssertTrue(host.contains(".modifier(PieceDownloadOverlay("))
        let overlay = try source("Meeshy/Features/Main/Views/PieceDownloadBadge.swift")
        XCTAssertTrue(overlay.contains("PieceTransferBadge("))
        XCTAssertTrue(overlay.contains("layout: .inline"))
    }

    func test_manualSave_downloadsAnAbsentMediaThroughTheCenter() throws {
        let coordinator = try source("Meeshy/Features/Main/Services/MediaSaveCoordinator.swift")
        for kind in ["image", "video", "audio"] {
            XCTAssertTrue(coordinator.contains("through: .\(kind))"), "l'enregistrement d'un \(kind) absent doit passer par le registre")
        }
        XCTAssertTrue(coordinator.contains("downloadAndWait("))
    }
}

/// **L'envoi d'une pièce se lit à UN endroit** (#25460) : sur le bouton lecture
/// d'une pièce qui se joue, sinon à la place du téléchargement.
final class PieceUploadPlacementTests: XCTestCase {

    private let control = CGRect(x: 40, y: 30, width: 64, height: 64)

    func test_resolve_videoWithItsPlayButton_sitsOnTheButton() {
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .video, playControl: control), .playControl(control))
    }

    func test_resolve_audioWithItsPlayButton_sitsOnTheButton() {
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .audio, playControl: control), .playControl(control))
    }

    func test_resolve_playableWithoutAVisibleButton_keepsTheDownloadSpot() {
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .video, playControl: nil), .downloadSpot)
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .video, playControl: .zero), .downloadSpot)
    }

    func test_resolve_imageOrFile_neverLeavesTheDownloadSpot_evenNearAPlayButton() {
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .image, playControl: control), .downloadSpot)
        XCTAssertEqual(PieceUploadPlacement.resolve(type: .file, playControl: control), .downloadSpot)
    }

    func test_ringDiameter_surroundsTheButtonWithoutTouchingIt() {
        XCTAssertEqual(PieceUploadPlacement.ringDiameter(control: control), 64 + 2 * PieceUploadPlacement.ringGap)
        XCTAssertGreaterThan(PieceUploadPlacement.ringGap, 0)
    }

    /// Une pièce qui se joue ne monte QU'UN anneau : celui qui suit le bouton lecture.
    func test_playableHosts_mountOnlyThePlayControlRing() throws {
        let hosts = [
            "Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift",
            "Meeshy/Features/Main/Views/Bubble/BubbleCarouselView.swift",
            "Meeshy/Features/Main/Views/ConversationMediaViews.swift",
        ]
        for host in hosts {
            let text = try source(host)
            XCTAssertTrue(text.contains(".modifier(PieceUploadOnPlayControl("), "\(host) ne pose pas l'envoi sur le bouton lecture")
            XCTAssertFalse(text.contains("PieceUploadBadge("), "\(host) monte un second anneau d'envoi")
            XCTAssertFalse(text.contains("PieceUploadOverlay("), "\(host) monte un second anneau d'envoi")
        }
        let grid = try source("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertEqual(grid.components(separatedBy: ".modifier(PieceUploadOnPlayControl(").count - 1, 1,
                       "la case vidéo de la grille pose l'envoi sur le bouton lecture")
    }

    /// L'anneau posé sur le bouton ne lui prend pas le toucher : la pièce reste lisible pendant l'envoi.
    func test_playControlRing_letsThePlayButtonTakeTheTouch() throws {
        let badge = try source("Meeshy/Features/Main/Views/PieceTransferBadge.swift")
        let ring = try XCTUnwrap(badge.components(separatedBy: "struct PlayControlUploadRing").last)
        XCTAssertTrue(ring.contains(".allowsHitTesting(false)"))
        XCTAssertTrue(ring.contains("accessibilityActions"), "VoiceOver garde l'annulation")
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
        let text = try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
        XCTAssertFalse(text.isEmpty, "la garde lit une source vide : chemin faux (\(path))")
        return AppSourceGuard.stripComments(text)
    }
}
