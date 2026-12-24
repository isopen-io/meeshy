import Testing
import Foundation
@testable import MeeshySDK

/// #26335 — la capture d'un FIL se déclare aussi, que ses messages
/// disparaissent ou non : une fois par capture, une fois par enregistrement.
@Suite("ContentCapture — déclarer le fil lui-même (#26335)")
struct ContentCaptureThreadTests {

    private static let flameId = String(repeating: "a", count: 24)
    private static let onceId = String(repeating: "b", count: 24)
    private static let plainId = String(repeating: "c", count: 24)
    private static let start = Date(timeIntervalSince1970: 1_000)

    private static func candidate(
        _ messageId: String,
        _ capture: ContentExitLaw.CaptureVerdict = .announced,
        conversation: String = "conv-1"
    ) -> ContentCaptureCandidate {
        ContentCaptureCandidate(conversationId: conversation, messageId: messageId, capture: capture, isMine: false)
    }

    private static func json(_ value: some Encodable) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    // MARK: - Une capture d'écran

    @Test("un fil de messages ordinaires se déclare seul, sans message, sous l'identifiant de la capture")
    func ordinaryThreadIsDeclaredAlone() {
        let reports = ContentCaptureTracker().screenshot(
            visible: [Self.candidate(Self.plainId, .free)], threads: ["conv-1"], captureId: "cap_0123456789"
        )
        #expect(reports == [
            ContentCaptureReport(conversationId: "conv-1", messageIds: [], kind: .screenshot, captureId: "cap_0123456789", threadVisible: true),
        ])
    }

    @Test("un fil qui montre un éphémère ne part qu'une fois : le lot du message dit aussi le fil")
    func threadTravelsWithItsMessages() {
        let reports = ContentCaptureTracker().screenshot(
            visible: [Self.candidate(Self.flameId)], threads: ["conv-1"], captureId: "cap_0123456789"
        )
        #expect(reports.map(\.messageIds) == [[Self.flameId]])
        #expect(reports.map(\.threadVisible) == [true])
    }

    @Test("sous un plein écran, le fil n'est pas à l'écran : seule la pièce montrée se déclare")
    func coveredThreadIsNotDeclared() {
        let reports = ContentCaptureTracker().screenshot(visible: [Self.candidate(Self.onceId, .blocked)], captureId: "cap_0123456789")
        #expect(reports.map(\.threadVisible) == [false])
        #expect(ContentCaptureTracker().screenshot(visible: [], captureId: "cap_0123456789").isEmpty)
    }

    // MARK: - Un enregistrement

    @Test("un enregistrement dit le fil à son début, puis ne le redit pas seul")
    func recordingDeclaresTheThreadOnce() {
        var tracker = ContentCaptureTracker()
        let begun = tracker.recordingStarted(visible: [], threads: ["conv-1"], captureId: "rec_0123456789", at: Self.start)
        #expect(begun == [
            ContentCaptureReport(conversationId: "conv-1", messageIds: [], kind: .recording, captureId: "rec_0123456789", threadVisible: true),
        ])
        #expect(tracker.note(visible: [], threads: ["conv-1"], at: Self.start.addingTimeInterval(30)).isEmpty)
        #expect(tracker.recordingEnded(visible: [], threads: ["conv-1"], at: Self.start.addingTimeInterval(60)).isEmpty,
                "la trace d'un fil n'a pas de durée : sa fin n'a rien à ajouter")
    }

    @Test("un autre fil ouvert pendant l'enregistrement se déclare à son tour, sous le même identifiant")
    func recordingDeclaresTheNextThread() {
        var tracker = ContentCaptureTracker()
        _ = tracker.recordingStarted(visible: [], threads: ["conv-1"], captureId: "rec_0123456789", at: Self.start)
        let next = tracker.note(visible: [], threads: ["conv-2"], at: Self.start.addingTimeInterval(1))
        #expect(next.map(\.conversationId) == ["conv-2"])
        #expect(next.map(\.captureId) == ["rec_0123456789"])
    }

    @Test("un éphémère qui paraît ensuite redit le fil avec lui ; la fin redit les deux avec la durée")
    func laterMessagesCarryTheThread() {
        var tracker = ContentCaptureTracker()
        _ = tracker.recordingStarted(visible: [], threads: ["conv-1"], captureId: "rec_0123456789", at: Self.start)
        let flame = [Self.candidate(Self.flameId)]
        #expect(tracker.note(visible: flame, threads: ["conv-1"], at: Self.start.addingTimeInterval(2)).isEmpty,
                "au plus une déclaration par conversation et par intervalle")
        let later = tracker.note(visible: flame, threads: ["conv-1"], at: Self.start.addingTimeInterval(ContentCaptureTracker.recordingFlushInterval))
        #expect(later.map(\.messageIds) == [[Self.flameId]])
        #expect(later.map(\.threadVisible) == [true])
        let end = tracker.recordingEnded(visible: [], at: Self.start.addingTimeInterval(65))
        #expect(end == [ContentCaptureReport(
            conversationId: "conv-1", messageIds: [Self.flameId], kind: .recording,
            captureId: "rec_0123456789", recordingSeconds: 65, threadVisible: true
        )])
    }

    @Test("un fil paru à la dernière seconde n'est pas perdu")
    func lastSecondThreadLeavesWithTheEnd() {
        var tracker = ContentCaptureTracker()
        _ = tracker.recordingStarted(visible: [], captureId: "rec_0123456789", at: Self.start)
        let end = tracker.recordingEnded(visible: [], threads: ["conv-1"], at: Self.start.addingTimeInterval(3))
        #expect(end.map(\.conversationId) == ["conv-1"])
        #expect(end.map(\.threadVisible) == [true])
        #expect(!tracker.isRecording)
    }

    @Test("une déclaration de fil qui n'est pas partie se rejoue sous le même identifiant")
    func failedThreadReportIsRetried() {
        var tracker = ContentCaptureTracker()
        let begun = tracker.recordingStarted(visible: [], threads: ["conv-1"], captureId: "rec_0123456789", at: Self.start)
        begun.forEach { tracker.reportFailed($0) }
        #expect(tracker.note(visible: [], threads: ["conv-1"], at: Self.start.addingTimeInterval(10)) == begun)
    }

    // MARK: - Ce qui voyage

    @Test("le fil ne voyage que lorsqu'il est à l'écran : une passerelle antérieure reçoit la forme qu'elle connaît")
    func threadVisibleTravelsOnlyWhenTrue() throws {
        let shown = ContentCaptureReport(conversationId: "conv-1", messageIds: [], kind: .screenshot, captureId: "cap_0123456789", threadVisible: true)
        let hidden = ContentCaptureReport(conversationId: "conv-1", messageIds: [Self.flameId], kind: .screenshot, captureId: "cap_0123456789")
        #expect(shown.socketPayload["threadVisible"] as? Bool == true)
        #expect(shown.socketPayload["messageIds"] as? [String] == [])
        #expect(hidden.socketPayload.keys.contains("threadVisible") == false)
        #expect(try Self.json(shown.body)["threadVisible"] as? Bool == true)
        #expect(try Self.json(hidden.body).keys.sorted() == ["captureId", "kind", "messageIds"])
    }

    @Test("la ligne durable garde le fil ; une ligne écrite avant lui se relit sans lui")
    func durableLineKeepsTheThread() throws {
        let report = ContentCaptureReport(conversationId: "conv-1", messageIds: [], kind: .recording, captureId: "rec_0123456789", threadVisible: true)
        let line = ReportContentCapturePayload(clientMutationId: "cmid_1", report: report)
        #expect(try JSONDecoder().decode(ReportContentCapturePayload.self, from: JSONEncoder().encode(line)).report == report)
        let old = #"{"clientMutationId":"cmid_1","conversationId":"conv-1","messageIds":["\#(Self.flameId)"],"kind":"screenshot","captureId":"cap_0123456789"}"#
        #expect(try JSONDecoder().decode(ReportContentCapturePayload.self, from: Data(old.utf8)).report.threadVisible == false)
    }

    // MARK: - Ce que l'écran montre

    @Test("ce que montrent deux surfaces s'ajoute")
    func sightsAddUp() {
        let bubbles = ContentCaptureSight(candidates: [Self.candidate(Self.flameId)], threads: ["conv-1"])
        let river = ContentCaptureSight(candidates: [Self.candidate(Self.onceId, .blocked)], threads: ["conv-1", "conv-2"])
        #expect(bubbles + river == ContentCaptureSight(
            candidates: [Self.candidate(Self.flameId), Self.candidate(Self.onceId, .blocked)], threads: ["conv-1", "conv-2"]
        ))
        #expect(bubbles + ContentCaptureSight() == bubbles)
    }
}
