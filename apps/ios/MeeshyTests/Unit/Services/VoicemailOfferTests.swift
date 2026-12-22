import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#21180 — la messagerie d'appel manqué, côté appelant.** Planche
/// `docs/product/planche-origine-et-audios.html` § 5 : quand personne ne répond,
/// « Laisser un message » remplace l'écran de fin d'appel pendant 10 s ; le vocal,
/// plafonné à 1:15, part dans la conversation directe déclaré `voicemail` avec
/// l'appel qu'il suit. La passerelle juge la déclaration (`voicemailRefusal`).
@MainActor
final class VoicemailOfferTests: XCTestCase {

    private static let callId = "6ab16c0b67c87be0efa9a51f"
    private static let conversationId = "6ab16c0b67c87be0efa9a51e"

    private static func facts(
        reason: CallEndReason = .missed, wasOutgoing: Bool = true, isGroup: Bool = false,
        answeredSeconds: TimeInterval = 0, callId: String? = callId, conversationId: String? = conversationId
    ) -> VoicemailOfferFacts {
        VoicemailOfferFacts(
            reason: reason, wasOutgoing: wasOutgoing, isGroup: isGroup, answeredSeconds: answeredSeconds,
            callId: callId, conversationId: conversationId, peerName: "Zoé"
        )
    }

    // MARK: - Quand l'offre paraît

    func test_offer_unansweredOutgoingDirectCall_isOffered_forMissedRejectedAndUnreachable() {
        for reason in [CallEndReason.missed, .rejected, .failed("unreachable")] {
            XCTAssertEqual(
                VoicemailOfferPolicy.offer(for: Self.facts(reason: reason)),
                VoicemailOffer(callId: Self.callId, conversationId: Self.conversationId, peerName: "Zoé"),
                "\(reason)"
            )
        }
    }

    func test_offer_callerHungUpOrPeerEndedOrLinkLost_isNotOffered() {
        for reason in [CallEndReason.local, .remote, .connectionLost] {
            XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(reason: reason)), "\(reason)")
        }
    }

    func test_offer_calleeSide_isNotOffered() {
        XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(wasOutgoing: false)))
    }

    func test_offer_groupCall_isNotOffered() {
        XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(isGroup: true)))
    }

    func test_offer_answeredThenFailed_isNotOffered() {
        XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(reason: .failed("ice"), answeredSeconds: 4)))
    }

    func test_offer_withoutCallOrConversation_isNotOffered() {
        XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(callId: nil)))
        XCTAssertNil(VoicemailOfferPolicy.offer(for: Self.facts(conversationId: "")))
    }

    // MARK: - Combien de temps l'écran de fin reste

    func test_endedHold_offerHoldsTenSeconds_retryTwelve_otherwiseTheUsualSettle() {
        XCTAssertEqual(VoicemailOfferPolicy.offerSeconds, 10)
        XCTAssertEqual(CallEndedHold.seconds(settleDelay: 1.5, offersVoicemail: true), 10)
        XCTAssertEqual(CallEndedHold.seconds(settleDelay: 12, offersVoicemail: true), 12)
        XCTAssertEqual(CallEndedHold.seconds(settleDelay: 12, offersVoicemail: false), 12)
        XCTAssertEqual(CallEndedHold.seconds(settleDelay: 1.5, offersVoicemail: false), 1.5)
    }

    // MARK: - Le plafond de l'enregistreur

    func test_budget_countsDownTheLastTenSeconds_andStopsAtOneFifteen() {
        XCTAssertEqual(VoicemailRecordingBudget.limit, 75)
        XCTAssertNil(VoicemailRecordingBudget.secondsLeftToShow(after: 64.9))
        XCTAssertEqual(VoicemailRecordingBudget.secondsLeftToShow(after: 65), 10)
        XCTAssertEqual(VoicemailRecordingBudget.secondsLeftToShow(after: 70.2), 5)
        XCTAssertEqual(VoicemailRecordingBudget.secondsLeftToShow(after: 80), 0)
        XCTAssertFalse(VoicemailRecordingBudget.isExhausted(after: 74.9))
        XCTAssertTrue(VoicemailRecordingBudget.isExhausted(after: 75))
    }

    // MARK: - La déclaration téléversée

    func test_provenance_voicemailDeclaresItsCall_inTheTusMetadata() throws {
        let provenance = UploadProvenance(origin: .captured, audioKind: .voicemail, voicemailCallId: Self.callId)
        let metadata = TusUploadManager.creationMetadata(
            fileName: "voicemail.m4a", mimeType: "audio/mp4", uploadContext: nil, thumbHash: nil,
            transcription: nil, capturedInApp: true, provenance: provenance
        )

        let encodedCall = Data(Self.callId.utf8).base64EncodedString()
        XCTAssertTrue(metadata.contains("voicemailcallid \(encodedCall)"))
        XCTAssertTrue(metadata.contains("audiokind \(Data("voicemail".utf8).base64EncodedString())"))
    }

    func test_provenance_callIdWithoutVoicemail_isNeverDeclared() {
        let provenance = UploadProvenance(origin: .captured, audioKind: .voice, voicemailCallId: Self.callId)

        XCTAssertNil(provenance.voicemailCallId)
        XCTAssertEqual(provenance, UploadProvenance(origin: .captured, audioKind: .voice))
    }

    // MARK: - L'envoi

    private final class Recorded {
        var uploads: [(URL, UploadProvenance)] = []
        var posts: [(String, SendMessageRequest)] = []
    }

    private func sender(sealed: Bool = false, uploadFails: Bool = false, recorded: Recorded) -> VoicemailSender {
        VoicemailSender(
            seals: { _ in sealed },
            upload: { url, provenance in
                recorded.uploads.append((url, provenance))
                if uploadFails { throw URLError(.notConnectedToInternet) }
                return "6ab37099918d1dc34001a95e"
            },
            post: { conversationId, request in recorded.posts.append((conversationId, request)) }
        )
    }

    private static let offer = VoicemailOffer(callId: callId, conversationId: conversationId, peerName: "Zoé")
    private static let file = URL(fileURLWithPath: "/tmp/voicemail.m4a")

    func test_send_uploadsTheVoicemailDeclaredWithItsCall_thenPostsItToTheDirectConversation() async {
        let recorded = Recorded()

        let outcome = await sender(recorded: recorded).send(Self.file, for: Self.offer)

        XCTAssertEqual(outcome, .sent)
        XCTAssertEqual(recorded.uploads.first?.1,
                       UploadProvenance(origin: .captured, audioKind: .voicemail, voicemailCallId: Self.callId))
        XCTAssertEqual(recorded.posts.first?.0, Self.conversationId)
        XCTAssertEqual(recorded.posts.first?.1.attachmentIds, ["6ab37099918d1dc34001a95e"])
        XCTAssertNil(recorded.posts.first?.1.content)
    }

    func test_send_endToEndConversation_refusesBeforeAnyUpload() async {
        let recorded = Recorded()

        let outcome = await sender(sealed: true, recorded: recorded).send(Self.file, for: Self.offer)

        XCTAssertEqual(outcome, .refusedEndToEnd)
        XCTAssertTrue(recorded.uploads.isEmpty)
        XCTAssertTrue(recorded.posts.isEmpty)
    }

    func test_send_uploadFailure_isAFailure_andPostsNothing() async {
        let recorded = Recorded()

        let outcome = await sender(uploadFails: true, recorded: recorded).send(Self.file, for: Self.offer)

        XCTAssertEqual(outcome, .failed)
        XCTAssertTrue(recorded.posts.isEmpty)
    }

    // MARK: - L'enregistreur

    private final class FakeRecorder: ObservableObject, AudioRecordingProviding {
        var isRecording = false
        var duration: TimeInterval = 0
        var audioLevels: [CGFloat] = []
        var recordedFileURL: URL?
        var stops = 0
        var cancels = 0
        func configure(with settings: AudioRecordingSettings) {}
        func startRecording() { isRecording = true }
        @discardableResult func stopRecording() -> URL? {
            stops += 1
            isRecording = false
            recordedFileURL = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("vm-\(UUID().uuidString).m4a")
            return recordedFileURL
        }
        func cancelRecording() { cancels += 1; isRecording = false }
    }

    private final class FakeSender: VoicemailSending {
        var outcome: VoicemailSendOutcome
        var sent: [(URL, VoicemailOffer)] = []
        init(_ outcome: VoicemailSendOutcome) { self.outcome = outcome }
        func send(_ recording: URL, for offer: VoicemailOffer) async -> VoicemailSendOutcome {
            sent.append((recording, offer))
            return outcome
        }
    }

    func test_recorder_stopsByItselfAtOneFifteen_andKeepsTheTakeReadyToSend() {
        let fake = FakeRecorder()
        let recorder = CallVoicemailRecorder(recorder: fake, sender: FakeSender(.sent), refused: { _ in })
        recorder.start()

        recorder.tick(66)
        XCTAssertEqual(recorder.secondsLeftToShow, 9)
        XCTAssertEqual(recorder.phase, .recording)

        recorder.tick(75.1)

        XCTAssertEqual(fake.stops, 1)
        XCTAssertEqual(recorder.phase, .recorded)
        XCTAssertEqual(recorder.elapsed, 75)
    }

    func test_recorder_sendsTheTakeForTheOfferedCall() async {
        let sender = FakeSender(.sent)
        let recorder = CallVoicemailRecorder(recorder: FakeRecorder(), sender: sender, refused: { _ in })
        recorder.start()
        recorder.tick(12)
        recorder.stop()

        let done = await recorder.send(for: Self.offer)

        XCTAssertTrue(done)
        XCTAssertEqual(sender.sent.first?.1, Self.offer)
    }

    func test_recorder_failedSend_staysToRetry() async {
        let recorder = CallVoicemailRecorder(recorder: FakeRecorder(), sender: FakeSender(.failed), refused: { _ in })
        recorder.start()
        recorder.stop()

        let done = await recorder.send(for: Self.offer)

        XCTAssertFalse(done)
        XCTAssertEqual(recorder.phase, .failed)
    }

    func test_recorder_endToEndRefusal_saysSo_andLetsTheScreenGo() async {
        var refusals: [EndToEndSendRefusal] = []
        let recorder = CallVoicemailRecorder(
            recorder: FakeRecorder(), sender: FakeSender(.refusedEndToEnd), refused: { refusals.append($0) }
        )
        recorder.start()
        recorder.stop()

        let done = await recorder.send(for: Self.offer)

        XCTAssertTrue(done)
        XCTAssertEqual(refusals, [.contentUnsealable])
    }

    func test_recorder_discardWhileRecording_cancelsTheTake() {
        let fake = FakeRecorder()
        let recorder = CallVoicemailRecorder(recorder: fake, sender: FakeSender(.sent), refused: { _ in })
        recorder.start()

        recorder.discard()

        XCTAssertEqual(fake.cancels, 1)
        XCTAssertEqual(recorder.phase, .offered)
    }

    // MARK: - #24212 — toute fin d'appel offre une sortie nommée

    func test_endedChoices_retryableFailure_offersRetryThenClose() {
        XCTAssertEqual(CallEndedChoices.resolve(canRetry: true, offersVoicemail: false), [.retry, .close])
    }

    func test_endedChoices_unanswered_offersLeaveMessageThenClose() {
        XCTAssertEqual(CallEndedChoices.resolve(canRetry: false, offersVoicemail: true), [.leaveMessage, .close])
        XCTAssertEqual(CallEndedChoices.resolve(canRetry: true, offersVoicemail: true), [.leaveMessage, .close], "le message prime : une seule rangée")
    }

    func test_endedChoices_plainEnd_offersNothing_theScreenSettlesAlone() {
        XCTAssertEqual(CallEndedChoices.resolve(canRetry: false, offersVoicemail: false), [])
    }

    func test_endedChoices_everyRowEndsWithClose() {
        for (retry, voicemail) in [(true, false), (false, true), (true, true)] {
            XCTAssertEqual(CallEndedChoices.resolve(canRetry: retry, offersVoicemail: voicemail).last, .close)
        }
    }

    func test_endedActions_drawTheRetryRowWithAClose() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallVoicemailPanel.swift"))
        XCTAssertTrue(source.contains("CallEndedChoices.resolve("))
        XCTAssertTrue(source.contains("call.action.close"))
        XCTAssertFalse(source.contains("defaultValue: \"Raccrocher\""), "un appel fini se FERME, il ne se raccroche plus")
    }

    // MARK: - #25705 — l'envoi se lit SUR « Envoyer », la rangée reste

    func test_sendRow_recorded_offersSendAndDiscard() {
        let row = CallVoicemailSendRule.row(for: .recorded)
        XCTAssertEqual(row, CallVoicemailSendRule.Row(sendsAgain: false, isSending: false))
        XCTAssertEqual(row?.discardEnabled, true)
    }

    func test_sendRow_sending_keepsTheRow_sendWaitsOnItself_discardDisabled() {
        let row = CallVoicemailSendRule.row(for: .sending)
        XCTAssertEqual(row?.isSending, true)
        XCTAssertEqual(row?.discardEnabled, false)
    }

    func test_sendRow_failed_keepsRetryOnTheButton() {
        let row = CallVoicemailSendRule.row(for: .failed)
        XCTAssertEqual(row, CallVoicemailSendRule.Row(sendsAgain: true, isSending: false))
    }

    func test_sendRow_beforeTheTake_isAbsent() {
        XCTAssertNil(CallVoicemailSendRule.row(for: .offered))
        XCTAssertNil(CallVoicemailSendRule.row(for: .recording))
    }

    func test_panel_neverSwapsTheRowForASpinnerLine() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallVoicemailPanel.swift"))
        XCTAssertFalse(source.contains("sendingRow"), "pendant l'envoi, la rangée Jeter · Envoyer reste")
        XCTAssertTrue(source.contains("CallVoicemailSendRule.row(for: recorder.phase)"))
        XCTAssertTrue(source.contains("isPending: row.isSending"), "Envoyer montre son attente sur lui-même")
    }
}

