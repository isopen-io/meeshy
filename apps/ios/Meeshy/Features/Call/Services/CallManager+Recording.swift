import Foundation

// #8064 — `CallManager` vu de l'enregistrement d'appel. Dans son propre
// fichier : `CallManager.swift` est hors budget de taille, il n'y porte que la
// propriété et la remise à zéro de fin d'appel.

extension CallManager: CallRecordingHosting {
    var recordingCallId: String? { callState.isActive ? currentCallId : nil }

    /// Le bouton ne s'offre qu'une fois l'appel établi : avant, il n'y a personne à qui demander son accord.
    var mayRequestRecording: Bool { callState == .connected && currentCallId != nil }

    /// #24194 — l'appel établi écoute les demandes d'accord, même réduit en vignette.
    func listenForRecordingRequests() { _ = recording }

    func makeRecordingController() -> CallRecordingController {
        let controller = CallRecordingController()
        controller.host = self
        controller.forwardChanges(to: objectWillChange)
        CallRecordingConsentNotifier.live.attach(to: controller, participantName: { [weak self] in self?.participantName(for: $0) ?? "" })
        return controller
    }
}
