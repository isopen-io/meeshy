import XCTest
@testable import Meeshy

@MainActor
final class CallSummaryTranscriptSectionTests: XCTestCase {

    private func source(_ path: String = "Meeshy/Features/Main/Views/Bubble/BubbleCallNoticeView.swift") throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(path)
        return try String(contentsOf: url, encoding: .utf8)
    }

    private func sectionSource() throws -> String {
        try source("Meeshy/Features/Call/Views/CallTranscriptSection.swift")
    }

    func test_callSummaryDetailSheet_looksUpTranscript_bySummaryCallId() throws {
        let view = try source()
        guard let range = view.range(of: "struct CallSummaryDetailSheet: View {") else {
            XCTFail("CallSummaryDetailSheet not found"); return
        }
        let end = view.index(range.lowerBound, offsetBy: 3000, limitedBy: view.endIndex) ?? view.endIndex
        let body = String(view[range.lowerBound..<end])
        XCTAssertTrue(
            body.contains("CallTranscriptLoader.load(callId: summary.callId)"),
            "The sheet must look up the transcript keyed by the call's own callId."
        )
        XCTAssertTrue(
            try sectionSource().contains("CallTranscriptStore.shared.transcript(for: callId)"),
            "The loader must read the local encrypted cache before the server replay."
        )
    }

    func test_transcriptSection_hasDeleteAction_notOnlyMessageDeletion() throws {
        let view = try sectionSource()
        XCTAssertTrue(
            view.contains("CallTranscriptStore.shared.invalidate(for:"),
            "The detail sheet must offer a direct, discoverable delete action for the transcript " +
            "— independent of deleting the call message itself (privacy review finding)."
        )
    }

    /// #26346 — où la transcription est gardée se lit dans les conditions d'utilisation (« Appels »), jamais sous le journal.
    func test_transcriptSection_doesNotSayWhereTheTranscriptIsKept() throws {
        let view = try sectionSource()
        XCTAssertFalse(view.contains("call.transcript.disclaimer"))
        XCTAssertFalse(view.contains("MeeshyInfoNoted"))
        for language in ["fr", "en"] {
            let title = language == "fr" ? "Appels" : "Calls"
            XCTAssertEqual(TermsOfServiceView.sections[language]?.filter { $0.title == title }.count, 1, language)
        }
    }

    /// A1.6 — un replay lu jusqu'au bout se range au cache ; un replay que la borne de pages a coupé
    /// s'affiche sans s'y ranger, sinon le cache-first ne relirait jamais la suite.
    func test_replayCache_keepsACompleteRead_andSkipsAReadCutByThePageCeiling() {
        XCTAssertTrue(CallTranscriptLoader.cachesReplay(hasMore: false))
        XCTAssertTrue(CallTranscriptLoader.cachesReplay(hasMore: nil), "une passerelle antérieure rend tout d'une page")
        XCTAssertFalse(CallTranscriptLoader.cachesReplay(hasMore: true))
    }
}
