import UIKit
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #21921 — sur la fiche d'un membre, écrire et joindre se fait sur place. Le message part par le chemin unique du
/// partage : notre directe dès Connaissance, sa boîte de demandes en dessous — sans aucune demande d'ami. Les pièces
/// jointes ne s'offrent que vers une directe : la passerelle refuse tout média à l'expéditeur d'une demande.
@MainActor
final class ProfileQuickComposerModelTests: XCTestCase {

    private func makeSUT(
        writesARequest: Bool?,
        outcome: ShareDeliveryOutcome = .sent(conversationId: "c-1")
    ) -> (ProfileQuickComposerModel, QuickComposerDispatcherSpy) {
        let spy = QuickComposerDispatcherSpy(outcome: outcome)
        let sut = ProfileQuickComposerModel(
            userId: "u-rui",
            writesARequest: { _ in writesARequest },
            dispatcher: { spy }
        )
        return (sut, spy)
    }

    private func makePiece(id: String = "p-1") -> ProfileQuickPiece {
        ProfileQuickPiece(id: id, fileURL: URL(fileURLWithPath: "/tmp/\(id).pdf"), mimeType: "application/pdf",
                          bytes: 2_048, name: "\(id).pdf")
    }

    // MARK: - La route

    func test_resolveRoute_belowAcquaintance_writesARequest_andOffersNoAttachment() async {
        let (sut, _) = makeSUT(writesARequest: true)

        await sut.resolveRoute()

        XCTAssertEqual(sut.route, .request)
        XCTAssertFalse(sut.offersAttachments)
    }

    func test_resolveRoute_fromAcquaintance_writesInOurDirect_andOffersAttachments() async {
        let (sut, _) = makeSUT(writesARequest: false)

        await sut.resolveRoute()

        XCTAssertEqual(sut.route, .direct)
        XCTAssertTrue(sut.offersAttachments)
    }

    func test_resolveRoute_unknown_staysUnknown_andOffersNoAttachment() async {
        let (sut, _) = makeSUT(writesARequest: nil)

        await sut.resolveRoute()

        XCTAssertEqual(sut.route, .unknown)
        XCTAssertFalse(sut.offersAttachments)
    }

    func test_request_holdsIn300Signs_andOurDirectHasNoOwnLimit() async {
        let (request, spy) = makeSUT(writesARequest: true)
        let (direct, _) = makeSUT(writesARequest: false)
        await request.resolveRoute()
        await direct.resolveRoute()

        await request.send(text: String(repeating: "a", count: 340))

        XCTAssertEqual(request.maxLength, 300)
        XCTAssertNil(direct.maxLength)
        guard case .text(let text)? = spy.delivered.first?.request.subject else { return XCTFail("un texte part") }
        XCTAssertEqual(text.count, 300)
    }

    func test_add_beforeTheRouteIsKnown_isRefused() {
        let (sut, _) = makeSUT(writesARequest: nil)

        sut.add(makePiece())

        XCTAssertTrue(sut.pieces.isEmpty)
    }

    // MARK: - Le dépôt et le collage (onIngest)

    private func makeIngestedFile(named name: String = "note.pdf", mime: String = "application/pdf") throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("profile-ingest-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(name)
        try Data(repeating: 7, count: 512).write(to: url)
        return url
    }

    func test_ingest_aDroppedFile_towardOurDirect_becomesAPiece() async throws {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let url = try makeIngestedFile()

        sut.ingest([.file(url: url, name: "note.pdf", mime: "application/pdf")])

        XCTAssertEqual(sut.pieces.map(\.name), ["note.pdf"])
        XCTAssertEqual(sut.pieces.first?.mimeType, "application/pdf")
        XCTAssertEqual(sut.pieces.first?.bytes, 512)
        XCTAssertEqual(sut.pieces.first?.fileURL, url)
    }

    func test_ingest_aDroppedFile_towardARequest_isRefused_andItsCopyRemoved() async throws {
        let (sut, _) = makeSUT(writesARequest: true)
        await sut.resolveRoute()
        let url = try makeIngestedFile()

        sut.ingest([.file(url: url, name: "note.pdf", mime: "application/pdf")])

        XCTAssertTrue(sut.pieces.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path),
                       "la copie déposée appartient à l'hôte : refusée, elle ne reste pas dans le conteneur")
    }

    func test_ingest_pastedTexts_joinTheFieldOnALineEach() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        sut.text = "Bonjour"

        sut.ingest([.text("première"), .text("seconde")])

        XCTAssertEqual(sut.text, "Bonjour\npremière\nseconde")
    }

    // MARK: - L'envoi

    func test_send_text_goesToThePerson_asText_withoutAnyFriendRequest() async {
        let (sut, spy) = makeSUT(writesARequest: true)
        await sut.resolveRoute()

        await sut.send(text: "Bonjour Rui")

        XCTAssertEqual(spy.delivered.count, 1)
        XCTAssertEqual(spy.delivered.first?.recipient.userId, "u-rui")
        XCTAssertEqual(spy.delivered.first?.recipient.kind, .person)
        guard case .text(let text)? = spy.delivered.first?.request.subject else {
            return XCTFail("un texte seul part comme un texte")
        }
        XCTAssertEqual(text, "Bonjour Rui")
        XCTAssertEqual(sut.notice, .requested)
    }

    func test_send_withPieces_inOurDirect_carriesTextAndFiles_together() async {
        let (sut, spy) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        sut.add(makePiece(id: "p-1"))
        sut.add(makePiece(id: "p-2"))

        await sut.send(text: "Le contrat")

        guard case .incoming(let incoming)? = spy.delivered.first?.request.subject else {
            return XCTFail("des pièces partent comme un partage de fichiers")
        }
        XCTAssertEqual(incoming.media.map(\.id), ["p-1", "p-2"])
        XCTAssertEqual(incoming.text, "Le contrat")
        XCTAssertEqual(sut.notice, .sent)
    }

    func test_send_emptiesTheComposer_beforeTheNetworkAnswers() async {
        let (sut, spy) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        sut.add(makePiece())
        spy.onDeliver = { [weak sut] in
            XCTAssertEqual(sut?.pieces.isEmpty, true, "optimiste : la barre est vidée avant la réponse")
        }

        await sut.send(text: "Salut")

        XCTAssertTrue(sut.pieces.isEmpty)
    }

    func test_send_refused_givesTheTextAndPiecesBack() async {
        let (sut, _) = makeSUT(writesARequest: false, outcome: .failed(reason: "hors service"))
        await sut.resolveRoute()
        sut.add(makePiece())

        await sut.send(text: "Salut")

        XCTAssertEqual(sut.text, "Salut")
        XCTAssertEqual(sut.pieces.map(\.id), ["p-1"])
        XCTAssertEqual(sut.notice, .failed(reason: "hors service"))
    }

    func test_send_queuedOffline_isNotAFailure() async {
        let (sut, _) = makeSUT(writesARequest: false, outcome: .queued(conversationId: "c-1"))
        await sut.resolveRoute()

        await sut.send(text: "Salut")

        XCTAssertEqual(sut.notice, .queued)
        XCTAssertEqual(sut.text, "")
    }

    /// #25932 — l'issue sort par la pilule, une fois, même si la fiche s'est fermée entre-temps.
    func test_send_handsItsOutcomeOnce() async {
        let spy = QuickComposerDispatcherSpy(outcome: .sent(conversationId: "c-1"))
        var outcomes: [ProfileQuickNotice] = []
        let sut = ProfileQuickComposerModel(userId: "u-rui", writesARequest: { _ in false }, dispatcher: { spy },
                                            onOutcome: { outcomes.append($0) })
        await sut.resolveRoute()

        await sut.send(text: "Salut")

        XCTAssertEqual(outcomes, [.sent])
    }

    func test_send_nothing_sendsNothing() async {
        let (sut, spy) = makeSUT(writesARequest: false)
        await sut.resolveRoute()

        await sut.send(text: "   ")

        XCTAssertTrue(spy.delivered.isEmpty)
    }

    func test_remove_dropsOnlyThatPiece() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        sut.add(makePiece(id: "p-1"))
        sut.add(makePiece(id: "p-2"))

        sut.remove(id: "p-1")

        XCTAssertEqual(sut.pieces.map(\.id), ["p-2"])
    }

    // MARK: - La préparation (#26812)

    /// Une lecture que le test termine quand il veut.
    @MainActor
    private final class Reading {
        private var answer: CheckedContinuation<ProfileQuickPiece?, Never>?
        private(set) var hasStarted = false

        nonisolated deinit {}

        func wait() async -> ProfileQuickPiece? {
            hasStarted = true
            return await withCheckedContinuation { answer = $0 }
        }

        func finish(with piece: ProfileQuickPiece?) {
            answer?.resume(returning: piece)
            answer = nil
        }
    }

    private func makeChoice(_ reading: Reading, name: String = "Photo", preview: UIImage? = nil) -> ProfileQuickChoice {
        ProfileQuickChoice(type: .image, name: name, preview: { preview }, read: { await reading.wait() })
    }

    private func until(_ condition: () -> Bool) async {
        for _ in 0..<500 where !condition() { await Task.yield() }
    }

    func test_prepare_showsEveryChosenPieceAtOnce_beforeAnyFileIsRead() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let first = Reading(), second = Reading()

        let run = Task { await sut.prepare([makeChoice(first, name: "Photo"), makeChoice(second, name: "Vidéo")]) }
        await until { second.hasStarted }

        XCTAssertEqual(sut.slots.map(\.name), ["Photo", "Vidéo"])
        XCTAssertTrue(sut.pieces.isEmpty)
        XCTAssertEqual(sut.slots.map(\.composerAttachment.preparation), [ComposerPiecePreparation(), ComposerPiecePreparation()])

        first.finish(with: nil)
        second.finish(with: nil)
        await run.value
    }

    func test_prepare_showsTheSourcePreview_whileTheFileIsRead() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let reading = Reading()
        let preview = UIImage()

        let run = Task { await sut.prepare([makeChoice(reading, preview: preview)]) }
        await until { sut.slots.first?.preview != nil }

        XCTAssertTrue(sut.slots.first?.composerAttachment.preview === preview)
        XCTAssertTrue(sut.pieces.isEmpty)

        reading.finish(with: nil)
        await run.value
    }

    func test_prepare_showsThePartICloudHasSent_andNeverGoesBack() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let reading = Reading()
        var say: PickedMedia.Received?
        let choice = ProfileQuickChoice(type: .video, name: "Vidéo", preview: { nil }, read: { received in
            say = received
            return await reading.wait()
        })
        let run = Task { await sut.prepare([choice]) }
        await until { reading.hasStarted }

        say?(0.42)
        say?(0.3)
        XCTAssertEqual(sut.slots.first?.composerAttachment.preparation, ComposerPiecePreparation(fraction: 0.42))

        reading.finish(with: makePiece())
        await run.value
        XCTAssertNil(sut.slots.first?.composerAttachment.preparation)
    }

    func test_prepare_keepsTheChosenOrder_whenTheSecondIsReadyFirst() async {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let first = Reading(), second = Reading()
        let run = Task { await sut.prepare([makeChoice(first), makeChoice(second)]) }
        await until { second.hasStarted }

        second.finish(with: makePiece(id: "deux"))
        await until { sut.pieces.count == 1 }
        first.finish(with: makePiece(id: "un"))
        await run.value

        XCTAssertEqual(sut.pieces.map(\.name), ["un.pdf", "deux.pdf"])
        XCTAssertEqual(sut.slots.map(\.composerAttachment.preparation), [nil, nil])
    }

    func test_prepare_anUnreadablePiece_leavesTheBar_andSaysSo_withoutStoppingTheOthers() async {
        var unreadable: [String] = []
        let sut = ProfileQuickComposerModel(userId: "u-rui", writesARequest: { _ in false },
                                            onUnreadable: { unreadable.append($0) })
        await sut.resolveRoute()
        let broken = ProfileQuickChoice(type: .image, name: "Photo", read: { nil })
        let sound = ProfileQuickChoice(type: .file, name: "p-1.pdf", read: { self.makePiece() })

        await sut.prepare([broken, sound])

        XCTAssertEqual(unreadable, ["Photo"])
        XCTAssertEqual(sut.pieces.map(\.name), ["p-1.pdf"])
        XCTAssertEqual(sut.slots.count, 1)
    }

    func test_prepare_aPieceRemovedMeanwhile_doesNotComeBack_andItsFileGoes() async throws {
        let (sut, _) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let reading = Reading()
        let run = Task { await sut.prepare([makeChoice(reading)]) }
        await until { reading.hasStarted }
        let url = try makeIngestedFile()

        sut.remove(id: try XCTUnwrap(sut.slots.first?.id))
        reading.finish(with: ProfileQuickPiece(id: "p", fileURL: url, mimeType: "image/jpeg", bytes: 512, name: "a.jpg"))
        await run.value

        XCTAssertTrue(sut.slots.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    }

    func test_send_waitsForThePiecesInPreparation() async {
        let (sut, spy) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let reading = Reading()
        let run = Task { await sut.prepare([makeChoice(reading)]) }
        await until { reading.hasStarted }

        let sending = Task { await sut.send(text: "Regarde") }
        await until { sut.text.isEmpty && !spy.delivered.isEmpty }
        XCTAssertTrue(spy.delivered.isEmpty, "rien ne part sans la pièce choisie")
        XCTAssertEqual(sut.slots.count, 1, "la tuile garde son anneau pendant l'attente")

        reading.finish(with: makePiece())
        await run.value
        await sending.value

        guard case .incoming(let incoming)? = spy.delivered.first?.request.subject else {
            return XCTFail("le message part avec sa pièce")
        }
        XCTAssertEqual(incoming.media.map(\.originalName), ["p-1.pdf"])
        XCTAssertEqual(incoming.text, "Regarde")
        XCTAssertTrue(sut.slots.isEmpty)
    }

    func test_send_again_whileWaiting_sendsOnce_andGivesTheTextBack() async {
        let (sut, spy) = makeSUT(writesARequest: false)
        await sut.resolveRoute()
        let reading = Reading()
        let run = Task { await sut.prepare([makeChoice(reading)]) }
        await until { reading.hasStarted }
        sut.text = "Regarde"
        let sending = Task { await sut.send(text: "Regarde") }
        await until { sut.text.isEmpty }

        await sut.send(text: "Et aussi")
        XCTAssertEqual(sut.text, "Et aussi")

        reading.finish(with: makePiece())
        await run.value
        await sending.value
        XCTAssertEqual(spy.delivered.count, 1)
        XCTAssertEqual(sut.text, "Et aussi")
    }
}

@MainActor
private final class QuickComposerDispatcherSpy: ShareDispatching {
    nonisolated deinit {}

    let outcome: ShareDeliveryOutcome
    let createsGroups = false
    var onDeliver: (() -> Void)?
    private(set) var delivered: [(recipient: ShareRecipient, request: ShareSendRequest)] = []

    init(outcome: ShareDeliveryOutcome) {
        self.outcome = outcome
    }

    func deliver(_ request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        onDeliver?()
        delivered.append((recipient, request))
        return outcome
    }

    func createGroup(with people: [ShareRecipient]) async -> ShareRecipient? { nil }

    func publish(attachment: MessageAttachment, to target: PublicationTarget) async -> Bool { false }

    func resolvedLink(for card: ShareCard) async -> URL? { nil }

    func republish(card: ShareCard, to target: PublicationTarget) async -> ShareRepublishOutcome { .published }
}
