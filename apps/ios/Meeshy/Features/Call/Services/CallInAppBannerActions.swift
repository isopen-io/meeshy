import Foundation

/// Ce que la bannière d'appel (#23183) demande à l'appel — une couture pour que le témoin joue
/// chaque contrôle sans pile WebRTC.
@MainActor
protocol CallInAppBannerCallProviding: AnyObject {
    var callState: CallState { get }
    var displayMode: CallDisplayMode { get set }
    var videoFilterConfig: VideoFilterConfig { get set }
    func toggleMicrophone()
    func toggleCamera()
    func declineCall()
    func hangUp()
    func declineCall(withReply text: String, originalLanguage: String?) -> Bool
}

/// Les contrôles de la bannière. Ranger ne touche qu'à la forme de l'appel : il continue (ou
/// sonne encore) dans le bandeau réduit.
@MainActor
struct CallInAppBannerActions {
    let call: CallInAppBannerCallProviding

    static let filterChoices: [VideoFilterPreset] = CallEffectsModeRule.colors

    func stow() {
        call.displayMode = CallInAppBannerRule.stowedMode
    }

    func expand() {
        call.displayMode = .fullScreen
    }

    func toggleMicrophone() {
        call.toggleMicrophone()
    }

    func toggleCamera() {
        call.toggleCamera()
    }

    func decline() {
        call.declineCall()
    }

    @discardableResult
    func decline(replying text: String, language: String?) -> Bool {
        call.declineCall(withReply: text, originalLanguage: language)
    }

    func hangUp() {
        call.hangUp()
    }

    var selectedFilter: VideoFilterPreset {
        CallEffectsModeRule.colorSelection(of: call.videoFilterConfig)
    }

    func applyFilter(_ preset: VideoFilterPreset) {
        call.videoFilterConfig = CallEffectsModeRule.applying(color: preset, to: call.videoFilterConfig)
    }
}

/// L'appel réel derrière la couture. Un adaptateur plutôt qu'une conformance de `CallManager` :
/// le type de l'appel est déjà hors budget de cohésion, il ne grandit pas.
@MainActor
final class CallInAppBannerLiveCall: CallInAppBannerCallProviding {
    nonisolated deinit {}
    private let manager: CallManager

    init(_ manager: CallManager) {
        self.manager = manager
    }

    var callState: CallState { manager.callState }

    var displayMode: CallDisplayMode {
        get { manager.displayMode }
        set { manager.displayMode = newValue }
    }

    var videoFilterConfig: VideoFilterConfig {
        get { manager.videoFilters.config }
        set { manager.videoFilters.config = newValue }
    }

    func toggleMicrophone() { manager.toggleMute() }
    func toggleCamera() { manager.cameraActuator.toggleVideo() }
    func declineCall() { manager.rejectCall() }
    func hangUp() { manager.endCall() }

    func declineCall(withReply text: String, originalLanguage: String?) -> Bool {
        manager.rejectCall(withReply: text, originalLanguage: originalLanguage)
    }
}
