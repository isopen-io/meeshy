import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La retouche rouverte au relancement** (OPUS-16) : la prise gardée dans le
/// brouillon revient dans le montage de la caméra (`ComposerCaptureMount`),
/// en retouche, avec les mêmes outils. « Terminé » la remet comme une prise
/// (la porte qui la présente en sème le composer) ; « Abandonner » ou la croix
/// referment. Le guet de la session efface la copie gardée dans les deux cas.
struct ComposerPendingTakeCover: View {
    let take: ComposerPendingTake
    let onCapture: (CameraResult) -> Void

    @Environment(\.dismiss) private var dismiss
    @StateObject private var session: ComposerCaptureSession
    @State private var size = ComposerSceneCameraSize.card
    @State private var life = ComposerCaptureCoverLife()

    init(take: ComposerPendingTake, onCapture: @escaping (CameraResult) -> Void) {
        self.take = take
        self.onCapture = onCapture
        let session = ComposerCaptureSession(stage: .armed)
        ComposerPendingTakeWatch.attach(to: session)
        _session = StateObject(wrappedValue: session)
    }

    var body: some View {
        ComposerCaptureMount(session: session, size: $size, offersSizeToggle: false,
                             onDisarm: { close() }, onDeliver: { deliver($0) }) {
            Color.black
                .ignoresSafeArea()
                .anchorPreference(key: ComposerSceneCameraFrameKey.self, value: .bounds) { $0 }
        }
        // Une disparition n'est pas une fermeture (#11347) : rattachée, la
        // session désarmée se réarme ; la retouche, encore ouverte, ne se rouvre pas.
        .task {
            if life.attach() { ComposerCaptureCoverLife.reattach(session) }
            guard !life.settled, !session.phase.isEditing else { return }
            let ouverte = await ComposerPendingTakeResume.open(take, in: session,
                                                               account: ComposerPendingTakeWatch.currentAccount())
            guard ouverte, !Task.isCancelled else { return close() }
            UIAccessibility.post(notification: .announcement, argument: ComposerPendingTakeResume.announcement)
        }
        .adaptiveOnChange(of: session.phase.isEditing) { avant, apres in
            guard life.abandoned(wasEditing: avant, isEditing: apres) else { return }
            close()
        }
        .onDisappear {
            life.detach()
            session.disarm()
        }
        .coversScenePlayback()
        .statusBarHidden()
    }

    private func deliver(_ result: CameraResult) {
        guard life.settle() else { return }
        session.finishCapture()
        HapticFeedback.success()
        onCapture(result)
        dismiss()
    }

    private func close() {
        guard life.settle() else { return }
        dismiss()
    }
}
