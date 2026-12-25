import XCTest
import MeeshySDK
@testable import Meeshy

/// #9617 — une capture d'un contenu qui disparaît s'annonce au fil : ce que
/// chaque surface déclare, ce que le rapporteur envoie, et la phrase de l'avis
/// dans les quatre modes.
@MainActor
final class ContentCaptureReporterTests: XCTestCase {

    private static let flameId = String(repeating: "a", count: 24)
    private static let onceId = String(repeating: "b", count: 24)
    private static let plainId = String(repeating: "c", count: 24)
    private static let mineId = String(repeating: "d", count: 24)

    // MARK: - Fabriques

    private func message(
        _ id: String,
        flags: MessageEffectFlags = [],
        duration: Int? = nil,
        isMe: Bool = false,
        source: MeeshyMessage.MessageSource = .user
    ) -> Message {
        var message = Message(id: id, conversationId: "conv-1", senderId: isMe ? "p-me" : "p-bob", content: "secret")
        message.effects = MessageEffects(flags: flags, ephemeralDuration: duration)
        message.isMe = isMe
        message.messageSource = source
        return message
    }

    @MainActor
    private final class RecordingDeclarer: ContentCaptureDeclaring {
        nonisolated deinit {}
        private(set) var reports: [ContentCaptureReport] = []
        func declare(_ reports: [ContentCaptureReport]) { self.reports += reports }
    }

    @MainActor
    private final class StubSource: ContentCaptureSource {
        nonisolated deinit {}
        let isCaptureCover: Bool
        var candidates: [ContentCaptureCandidate]
        var threads: Set<String>
        private(set) var acknowledgements = 0

        init(isCaptureCover: Bool = false, candidates: [ContentCaptureCandidate], threads: Set<String> = []) {
            self.isCaptureCover = isCaptureCover
            self.candidates = candidates
            self.threads = threads
        }

        func captureSight() -> ContentCaptureSight { ContentCaptureSight(candidates: candidates, threads: threads) }
        func acknowledgeVisibleReads() { acknowledgements += 1 }
    }

    @MainActor
    private final class IdQueue {
        nonisolated deinit {}
        var ids: [String]
        init(_ ids: [String]) { self.ids = ids }
        func next() -> String { ids.isEmpty ? "cap_exhausted0" : ids.removeFirst() }
    }

    private func makeSUT(
        covered: Bool = false,
        inCallScreen: Bool = false,
        ids: [String] = ["cap_first00001", "cap_second0002"]
    ) -> (sut: ContentCaptureReporter, sender: RecordingDeclarer) {
        let sender = RecordingDeclarer()
        let queue = IdQueue(ids)
        let sut = ContentCaptureReporter(
            declarer: sender,
            isConversationCovered: { covered },
            isCallScreenShown: { inCallScreen },
            isScreenCaptured: { false },
            now: { Date(timeIntervalSince1970: 1_000) },
            newCaptureId: { queue.next() }
        )
        return (sut, sender)
    }

    // MARK: - Ce qu'une rangée montre

    func test_candidates_flameOfSomeoneElse_isAnnounced() {
        let flame = message(Self.flameId, flags: .ephemeral, duration: 30)
        XCTAssertEqual(ContentCaptureVisibility.candidates(for: flame, serverId: Self.flameId), [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
    }

    func test_candidates_sealedViewOnce_showsNothing_revealedViewOnce_isBlocked() {
        var once = message(Self.onceId, flags: .viewOnce)
        XCTAssertEqual(ContentCaptureVisibility.candidates(for: once, serverId: Self.onceId), [],
                       "une bulle scellée ne montre rien : la capture de l'écran qui la porte n'est pas une tentative")
        once.isViewOnceRevealed = true
        XCTAssertEqual(ContentCaptureVisibility.candidates(for: once, serverId: Self.onceId).map(\.capture), [.blocked])
    }

    func test_candidates_systemNotice_andOrdinary_areNotDeclared() {
        XCTAssertEqual(ContentCaptureVisibility.candidates(for: message(Self.plainId, source: .system), serverId: nil), [])
        let ordinary = ContentCaptureVisibility.candidates(for: message(Self.plainId), serverId: Self.plainId)
        XCTAssertEqual(ordinary.filter(\.isDeclared), [])
    }

    func test_candidates_ordinaryReplyQuotingAFlame_declaresTheQuotedFlame() {
        var reply = message(Self.plainId)
        var quote = ReplyReference(messageId: Self.flameId, authorName: "Bob", previewText: "Le code est 4521")
        quote.quotedExpiresAt = Date(timeIntervalSince1970: 2_000_000_000)
        reply.replyTo = quote
        let declared = ContentCaptureVisibility.candidates(for: reply, serverId: Self.plainId).filter(\.isDeclared)
        XCTAssertEqual(declared.map(\.messageId), [Self.flameId])
        XCTAssertEqual(declared.map(\.capture), [.announced])
    }

    /// Une citation dont la nature n'est pas déclarée (flamme après lecture pas
    /// encore consommée : ni échéance, ni drapeau) se déclare quand même — la
    /// passerelle juge sur le cité réel.
    func test_candidates_quoteOfUndeclaredNature_isDeclaredAnyway() {
        var reply = message(Self.plainId)
        reply.replyTo = ReplyReference(messageId: Self.flameId, authorName: "Bob", previewText: "…")
        let declared = ContentCaptureVisibility.candidates(for: reply, serverId: Self.plainId).filter(\.isDeclared)
        XCTAssertEqual(declared.map(\.messageId), [Self.flameId])
    }

    /// Une réponse encore en vol montre sa citation : la citation se déclare.
    func test_candidates_inFlightReply_stillDeclaresItsQuote() {
        var reply = message("cid_0f3c0b9e-1b2a-4c5d-8e7f-001122334455", isMe: true)
        var quote = ReplyReference(messageId: Self.flameId, authorName: "Bob", previewText: "secret")
        quote.quotedExitNature = .timedFlame
        reply.replyTo = quote
        let declared = ContentCaptureVisibility.candidates(for: reply, serverId: nil).filter(\.isDeclared)
        XCTAssertEqual(declared.map(\.messageId), [Self.flameId])
    }

    /// Annoncé OU noir : une flamme d'autrui sans identifiant serveur ne peut
    /// pas s'annoncer — la peau la rend noire.
    func test_renderedVerdict_flameWithoutServerId_isBlack_untilResolved() {
        let unresolved = message("cid_0f3c0b9e-1b2a-4c5d-8e7f-001122334455", flags: .ephemeral, duration: 30)
        XCTAssertEqual(ContentCaptureVisibility.renderedVerdict(for: unresolved), .blocked)
        XCTAssertTrue(ContentCaptureVisibility.renderedVerdict(for: unresolved).shieldsCapture(surfaceAnnounces: true))
        let resolved = message(Self.flameId, flags: .ephemeral, duration: 30)
        XCTAssertEqual(ContentCaptureVisibility.renderedVerdict(for: resolved), .announced)
        let mine = message("cid_0f3c0b9e-1b2a-4c5d-8e7f-001122334455", flags: .ephemeral, duration: 30, isMe: true)
        XCTAssertEqual(ContentCaptureVisibility.renderedVerdict(for: mine), .announced)
    }

    func test_candidates_presentedViewOnceMedia_isATry() {
        let once = message(Self.onceId, flags: .viewOnce)
        XCTAssertEqual(ContentCaptureVisibility.candidates(forPresented: once).map(\.capture), [.blocked])
    }

    // MARK: - Le fil lui-même (#26335)

    func test_sight_ofAnOrdinaryMessage_showsItsThread() {
        let sight = ContentCaptureVisibility.sight(of: message(Self.plainId), serverId: Self.plainId)
        XCTAssertEqual(sight.threads, ["conv-1"])
        XCTAssertEqual(sight.candidates.filter(\.isDeclared), [])
    }

    func test_sight_ofASealedViewOnce_showsItsThread_butNoMessage() {
        let sight = ContentCaptureVisibility.sight(of: message(Self.onceId, flags: .viewOnce), serverId: Self.onceId)
        XCTAssertEqual(sight, ContentCaptureSight(candidates: [], threads: ["conv-1"]))
    }

    func test_sight_ofANoticeOrADeletedMessage_showsNothing() {
        var gone = message(Self.plainId)
        gone.deletedAt = Date(timeIntervalSince1970: 1)
        XCTAssertEqual(ContentCaptureVisibility.sight(of: gone, serverId: Self.plainId), ContentCaptureSight())
        XCTAssertEqual(ContentCaptureVisibility.sight(of: message(Self.plainId, source: .system), serverId: nil), ContentCaptureSight())
    }

    func test_screenshot_ofAThreadOfOrdinaryMessages_declaresTheThread_withoutForcingAnyRead() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.plainId, capture: .free, isMine: false),
        ], threads: ["conv-1"])
        sut.register(source)

        sut.screenshotTaken()

        XCTAssertEqual(sender.reports, [
            ContentCaptureReport(
                conversationId: "conv-1", messageIds: [], kind: .screenshot, captureId: "cap_first00001", threadVisible: true
            ),
        ])
        XCTAssertEqual(source.acknowledgements, 0, "la trace d'un fil ne demande aucune lecture")
    }

    /// Le même fil, vu puis caché : un plein écran ou l'écran d'appel le
    /// recouvrent, la capture ne le montre pas.
    func test_screenshot_ofWhatHidesTheThread_doesNotDeclareIt() async {
        let source = StubSource(candidates: [], threads: ["conv-1"])
        for (covered, inCallScreen, expected) in [(false, false, 1), (true, false, 0), (false, true, 0)] {
            let (sut, sender) = makeSUT(covered: covered, inCallScreen: inCallScreen)
            sut.register(source)
            sut.screenshotTaken()
            XCTAssertEqual(sender.reports.count, expected, "plein écran \(covered), écran d'appel \(inCallScreen)")
        }
        XCTAssertEqual(source.acknowledgements, 0)
    }

    func test_recording_declaresTheThreadOnce() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [], threads: ["conv-1"])
        sut.register(source)
        sut.screenCaptureChanged(isCaptured: true)
        sut.recordingBeat()
        sut.screenCaptureChanged(isCaptured: false)
        XCTAssertEqual(sender.reports, [
            ContentCaptureReport(
                conversationId: "conv-1", messageIds: [], kind: .recording, captureId: "cap_first00001", threadVisible: true
            ),
        ])
        XCTAssertEqual(source.acknowledgements, 0)
    }

    // MARK: - Le rapporteur

    func test_screenshot_declaresTheVisibleFlames_notOwnNorOrdinary() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.mineId, capture: .announced, isMine: true),
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.plainId, capture: .free, isMine: false),
        ])
        sut.register(source)

        sut.screenshotTaken()

        XCTAssertEqual(sender.reports, [
            ContentCaptureReport(conversationId: "conv-1", messageIds: [Self.flameId], kind: .screenshot, captureId: "cap_first00001"),
        ])
    }

    /// La passerelle n'annonce qu'un message LU : la surface pose l'accusé de
    /// ce qu'elle montre avant la déclaration — sinon une flamme laissée en
    /// clair serait capturée en silence.
    func test_screenshot_acknowledgesTheVisibleReads_beforeDeclaring() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
        sut.register(source)
        sut.screenshotTaken()
        XCTAssertEqual(source.acknowledgements, 1)
        XCTAssertEqual(sender.reports.count, 1)
    }

    func test_screenshot_withNothingDeclarable_sendsNothing() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.plainId, capture: .free, isMine: false),
        ])
        sut.register(source)
        sut.screenshotTaken()
        XCTAssertEqual(sender.reports, [])
    }

    func test_screenshot_underACover_declaresOnlyWhatTheCoverShows() async {
        let (sut, sender) = makeSUT(covered: true)
        let thread = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
        let gallery = StubSource(isCaptureCover: true, candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.onceId, capture: .blocked, isMine: false),
        ])
        sut.register(thread)
        sut.register(gallery)

        sut.screenshotTaken()

        XCTAssertEqual(sender.reports.flatMap(\.messageIds), [Self.onceId], "le fil sous un plein écran n'est pas à l'écran")
    }

    func test_twoScreenshots_haveTwoCaptureIds() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
        sut.register(source)
        sut.screenshotTaken()
        sut.screenshotTaken()
        XCTAssertEqual(Set(sender.reports.map(\.captureId)), ["cap_first00001", "cap_second0002"])
    }

    func test_recording_keepsOneCaptureId_andDeclaresANewcomerOnce() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
        sut.register(source)

        sut.screenCaptureChanged(isCaptured: true)
        source.candidates.append(
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.onceId, capture: .blocked, isMine: false)
        )
        sut.screenCaptureChanged(isCaptured: false)

        XCTAssertEqual(sender.reports.map(\.kind), [.recording, .recording])
        XCTAssertEqual(Set(sender.reports.map(\.captureId)), ["cap_first00001"], "UN identifiant pour tout l'enregistrement")
        XCTAssertEqual(sender.reports.first?.messageIds, [Self.flameId], "le début déclare ce qu'il voit")
        XCTAssertNil(sender.reports.first?.recordingSeconds)
        XCTAssertEqual(sender.reports.last?.messageIds, [Self.flameId, Self.onceId], "la fin redit tout ce que l'enregistrement a vu")
        XCTAssertNotNil(sender.reports.last?.recordingSeconds, "et sa durée (#18830)")
    }

    func test_unregisteredSource_isNoLongerAsked() async {
        let (sut, sender) = makeSUT()
        let source = StubSource(candidates: [
            ContentCaptureCandidate(conversationId: "conv-1", messageId: Self.flameId, capture: .announced, isMine: false),
        ])
        sut.register(source)
        sut.unregister(source)
        sut.screenshotTaken()
        XCTAssertEqual(sender.reports, [])
    }

    // MARK: - La phrase de l'avis, dans les quatre modes

    private func captureNotice(guest: Bool = false) throws -> CaptureNoticeMetadata {
        let actor = guest
            ? #"{"participantId":"p-2","displayName":"Bob","isAnonymous":true}"#
            : #"{"participantId":"p-1","displayName":"Alice","isAnonymous":false}"#
        let json = #"{"kind":"content-capture","actor":\#(actor),"capturedMessageId":"\#(Self.flameId)","nature":"timed-flame","outcome":"announced","captureKind":"screenshot","sentAt":"2026-10-07T12:05:00.000Z"}"#
        return try JSONDecoder().decode(CaptureNoticeMetadata.self, from: Data(json.utf8))
    }

    func test_captureNoticeText_composesForTheReader_notTheStoredFallback() throws {
        var notice = message(Self.plainId, source: .system)
        notice.content = "Alice a capturé l’éphémère du 07/10/2026 à 12:05 (UTC)"
        notice.captureNotice = try captureNotice()
        XCTAssertEqual(
            BubbleContent.captureNoticeText(for: notice, language: "fr", timeZone: TimeZone(identifier: "Europe/Paris")!),
            "Alice a capturé l’éphémère du 07/10/2026 à 14:05"
        )
        XCTAssertTrue(BubbleContent.captureNoticeText(for: notice, language: "en", timeZone: TimeZone(identifier: "UTC")!)?
            .hasPrefix("Alice took a screenshot") == true)
    }

    func test_captureNoticeText_guestIsNamedAsGuest() throws {
        var notice = message(Self.plainId, source: .system)
        notice.captureNotice = try captureNotice(guest: true)
        XCTAssertEqual(
            BubbleContent.captureNoticeText(for: notice, language: "fr", timeZone: TimeZone(identifier: "UTC")!),
            "Bob (invité) a capturé l’éphémère du 07/10/2026 à 12:05"
        )
    }

    func test_captureNoticeText_withoutReadableMetadata_fallsBackToContent() {
        let unreadable = message(Self.plainId, source: .system)
        XCTAssertNil(BubbleContent.captureNoticeText(for: unreadable))
    }

    /// #24124 — l'avis d'une action d'appel se compose chez le lecteur ; sans
    /// métadonnée lisible, la bulle garde son `content`.
    func test_callActionNoticeText_composesForTheReader_andFeedsTheSystemNotice() {
        var notice = message(Self.plainId, source: .system)
        notice.content = "Karim a fait une capture d’écran de l’appel"
        notice.callActionNotice = CallActionNoticeMetadata(
            actor: .init(participantId: "p-karim", displayName: "Karim"), action: .screenRecording, callId: "call-1"
        )

        XCTAssertEqual(BubbleContent.callActionNoticeText(for: notice, language: "en"), "Karim started a screen recording of the call")
        XCTAssertEqual(BubbleContent.callActionNoticeText(for: notice, language: "fr"), "Karim a lancé un enregistrement d’écran de l’appel")
        XCTAssertEqual(BubbleContent.systemNoticeText(for: notice), BubbleContent.callActionNoticeText(for: notice))
        XCTAssertNil(BubbleContent.callActionNoticeText(for: message(Self.plainId, source: .system)))
    }

    /// Bulles, Focal et Script lisent `text.raw` du builder ; la Rivière
    /// appelle `systemNotice` : les quatre disent la même phrase.
    func test_allFourModes_renderTheComposedSentence() throws {
        var notice = message(Self.plainId, source: .system)
        notice.content = "repli"
        notice.captureNotice = try captureNotice()
        let expected = BubbleContent.captureNoticeText(for: notice)

        let bubble = BubbleContent(message: notice, translations: [], preferredTranslation: nil, currentUserId: "p-me")
        XCTAssertEqual(bubble.kind, .system)
        XCTAssertEqual(bubble.text?.raw, expected)

        let river = RiverConversationMapping.systemNotice(for: notice, viewerId: "p-me", timeString: "12:06") { $0.content }
        guard case .plain(let text)? = river else { return XCTFail("un avis de capture se rend en ligne simple") }
        XCTAssertEqual(text, expected)
    }

    // MARK: - La ligne d'arrivées de Meeshy Global (#7759)

    private func arrivalsNotice(_ names: [String], count: Int) throws -> ArrivalsNoticeMetadata {
        let arrivals = names.enumerated()
            .map { #"{"participantId":"p-\#($0.offset)","displayName":"\#($0.element)"}"# }
            .joined(separator: ",")
        let json = #"{"kind":"members-arrived","arrivals":[\#(arrivals)],"count":\#(count),"windowStartedAt":"2026-09-28T09:00:00.000Z"}"#
        return try JSONDecoder().decode(ArrivalsNoticeMetadata.self, from: Data(json.utf8))
    }

    /// Le `content` stocké est le repli FRANÇAIS ; un lecteur anglais lit la
    /// phrase composée depuis la métadonnée, avec les clés de la ligne de liste.
    func test_arrivalsNoticeText_composesInTheReadersLanguage_notTheFrenchFallback() throws {
        var line = message(Self.plainId, source: .system)
        line.content = "Aïcha, Tom et 12 autres viennent d’arriver — dis-leur salut"
        line.arrivalsNotice = try arrivalsNotice(["Aïcha", "Tom", "Léa"], count: 14)
        let english = ConversationPreviewStrings(language: "en") { key in
            key == .systemMembersArrivedMany ? "{first}, {second} and {others} others just arrived — say hi" : key.rawValue
        }
        XCTAssertEqual(
            BubbleContent.arrivalsNoticeText(for: line, strings: english),
            "Aïcha, Tom and 12 others just arrived — say hi"
        )
    }

    func test_arrivalsNoticeText_withoutReadableMetadata_fallsBackToContent() {
        XCTAssertNil(BubbleContent.arrivalsNoticeText(for: message(Self.plainId, source: .system)))
    }

    /// Bulles, Focal et Script lisent `text.raw` ; la Rivière appelle
    /// `systemNotice` : les quatre disent la phrase composée, jamais le repli.
    func test_arrivalsLine_allFourModes_renderTheComposedSentence() throws {
        var line = message(Self.plainId, source: .system)
        line.content = "repli"
        line.arrivalsNotice = try arrivalsNotice(["Tom", "Aïcha"], count: 2)
        let expected = try XCTUnwrap(BubbleContent.arrivalsNoticeText(for: line))
        XCTAssertNotEqual(expected, "repli")

        let bubble = BubbleContent(message: line, translations: [], preferredTranslation: nil, currentUserId: "p-me")
        XCTAssertEqual(bubble.kind, .system)
        XCTAssertEqual(bubble.text?.raw, expected)

        let river = RiverConversationMapping.systemNotice(for: line, viewerId: "p-me", timeString: "09:04") { $0.content }
        guard case .plain(let text)? = river else { return XCTFail("une ligne d'arrivées se rend en ligne simple") }
        XCTAssertEqual(text, expected)
    }

    /// Une ligne COMPLÉTÉE en direct (`message:edited`) emporte sa métadonnée
    /// avec son contenu — sinon la bulle dirait l'ancien compte.
    func test_openConversation_completedArrivalsLine_persistsItsNoticeWithTheContent() throws {
        let handler = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/ViewModels/ConversationSocketHandler+EventApplication.swift"),
            encoding: .utf8
        )
        XCTAssertTrue(handler.contains("arrivalsNotice: apiMsg.arrivalsNotice"))
    }
}
