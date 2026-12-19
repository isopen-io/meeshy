import XCTest
@testable import Meeshy

/// Les contrôles de la bannière d'appel (#23183) agissent sur l'APPEL : ranger ne coupe rien,
/// refuser avec un message refuse et envoie, micro, caméra et filtre changent l'appel.
@MainActor
final class CallInAppBannerActionsTests: XCTestCase {

    private func makeSUT(
        state: CallState = .ringing(isOutgoing: false),
        mode: CallDisplayMode = .banner
    ) -> (sut: CallInAppBannerActions, call: MockCallInAppBannerCall) {
        let call = MockCallInAppBannerCall(callState: state, displayMode: mode)
        return (CallInAppBannerActions(call: call), call)
    }

    // MARK: - Ranger

    func test_stow_ringingBanner_reducesToPillWithoutRejecting() {
        let (sut, call) = makeSUT()

        sut.stow()

        XCTAssertEqual(call.displayMode, .pip)
        XCTAssertEqual(call.declineCallCount, 0)
        XCTAssertEqual(call.hangUpCallCount, 0)
        XCTAssertEqual(call.callState, .ringing(isOutgoing: false))
    }

    func test_stow_connectedBanner_reducesToPillWithoutHangingUp() {
        let (sut, call) = makeSUT(state: .connected)

        sut.stow()

        XCTAssertEqual(call.displayMode, .pip)
        XCTAssertEqual(call.hangUpCallCount, 0)
    }

    func test_expand_setsFullScreen() {
        let (sut, call) = makeSUT(state: .connected)

        sut.expand()

        XCTAssertEqual(call.displayMode, .fullScreen)
    }

    // MARK: - Refuser

    func test_decline_ringing_rejectsTheCall() {
        let (sut, call) = makeSUT()

        sut.decline()

        XCTAssertEqual(call.declineCallCount, 1)
    }

    func test_declineReplying_ringing_rejectsAndSendsTheMessage() {
        let (sut, call) = makeSUT()

        let sent = sut.decline(replying: "Je te rappelle.", language: "fr")

        XCTAssertTrue(sent)
        XCTAssertEqual(call.lastReplyText, "Je te rappelle.")
        XCTAssertEqual(call.lastReplyLanguage, "fr")
    }

    func test_declineReplying_refusedByTheCall_reportsFailure() {
        let (sut, call) = makeSUT()
        call.declineWithReplyResult = false

        XCTAssertFalse(sut.decline(replying: "   ", language: "fr"))
    }

    func test_hangUp_connected_endsTheCall() {
        let (sut, call) = makeSUT(state: .connected)

        sut.hangUp()

        XCTAssertEqual(call.hangUpCallCount, 1)
    }

    // MARK: - Micro, caméra, filtre

    func test_toggleMicrophone_live_togglesTheCallMute() {
        let (sut, call) = makeSUT(state: .connected)

        sut.toggleMicrophone()

        XCTAssertEqual(call.toggleMicrophoneCallCount, 1)
    }

    func test_toggleCamera_live_togglesTheCallVideo() {
        let (sut, call) = makeSUT(state: .connected)

        sut.toggleCamera()

        XCTAssertEqual(call.toggleCameraCallCount, 1)
    }

    func test_applyFilter_setsTheLookOnTheCallVideo() {
        let (sut, call) = makeSUT(state: .connected)

        sut.applyFilter(.golden)

        XCTAssertEqual(call.videoFilterConfig.activePreset, .golden)
        XCTAssertEqual(sut.selectedFilter, .golden)
    }

    func test_applyFilter_natural_clearsTheLook() {
        let (sut, call) = makeSUT(state: .connected)
        sut.applyFilter(.film)

        sut.applyFilter(.natural)

        XCTAssertNil(call.videoFilterConfig.activePreset)
        XCTAssertEqual(sut.selectedFilter, .natural)
    }

    func test_filterChoices_areTheMeeshyLooks() {
        XCTAssertEqual(CallInAppBannerActions.filterChoices, VideoFilterPreset.catalog)
    }
}

@MainActor
final class MockCallInAppBannerCall: CallInAppBannerCallProviding {
    nonisolated deinit {}
    var callState: CallState
    var displayMode: CallDisplayMode
    var videoFilterConfig = VideoFilterConfig()
    var declineWithReplyResult = true
    private(set) var declineCallCount = 0
    private(set) var hangUpCallCount = 0
    private(set) var toggleMicrophoneCallCount = 0
    private(set) var toggleCameraCallCount = 0
    private(set) var lastReplyText: String?
    private(set) var lastReplyLanguage: String?

    init(callState: CallState, displayMode: CallDisplayMode) {
        self.callState = callState
        self.displayMode = displayMode
    }

    func toggleMicrophone() { toggleMicrophoneCallCount += 1 }
    func toggleCamera() { toggleCameraCallCount += 1 }
    func declineCall() { declineCallCount += 1 }
    func hangUp() { hangUpCallCount += 1 }

    func declineCall(withReply text: String, originalLanguage: String?) -> Bool {
        lastReplyText = text
        lastReplyLanguage = originalLanguage
        return declineWithReplyResult
    }

    func reset() {
        declineCallCount = 0
        hangUpCallCount = 0
        toggleMicrophoneCallCount = 0
        toggleCameraCallCount = 0
        lastReplyText = nil
        lastReplyLanguage = nil
    }
}
