import XCTest
import MeeshySDK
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
