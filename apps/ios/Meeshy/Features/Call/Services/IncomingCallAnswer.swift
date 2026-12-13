import Foundation

/// **Décrocher un appel entrant depuis l'app** — l'écran d'appel (`IncomingCallView`) et la
/// bannière (`CallInAppBannerView`, #23183) passent par ce site unique.
///
/// Les permissions se tranchent AVANT de laisser `CallManager` répondre : c'est le seul chemin
/// où l'on peut demander avant l'acceptation (sur CallKit, l'UI système répond pour nous).
/// Micro refusé ⇒ on raccroche : un appel accepté sans micro se connecte muet. Caméra refusée ⇒
/// on répond en audio. Le micro coupé avant le décroché se pose juste après la réponse, par le
/// même chemin que la pilule (#8434).
@MainActor
enum IncomingCallAnswer {
    static func answer(_ call: CallManager, choice: IncomingPreAnswer, withoutVideo: Bool = false) {
        Task { @MainActor in
            guard await MediaPermissionCoordinator.ensureMicrophone() else {
                call.endCall()
                return
            }
            let route: IncomingPreAnswer.Route = withoutVideo ? .withoutVideo : choice.route(isVideoCall: call.isVideoEnabled)
            switch route {
            case .asOffered:
                if call.isVideoEnabled {
                    await MediaPermissionCoordinator.ensureCamera(announcesRefusal: false)
                }
                call.answerCall()
            case .withoutVideo:
                CallAnswerWithoutVideo(call: call).answer()
            }
            applyMicrophoneChoice(choice, to: call)
        }
    }

    private static func applyMicrophoneChoice(_ choice: IncomingPreAnswer, to call: CallManager) {
        guard choice.answersMuted, !call.isMuted, call.callState == .connecting else { return }
        call.toggleMute()
    }
}
