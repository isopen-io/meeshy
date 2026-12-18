import Foundation

/// #24364 — qui demande l'autorisation de transcrire sa voix, et quand. L'utilisateur qui ouvre ses
/// propres sous-titres attend l'alerte système ; celui dont seul l'interlocuteur lit les sous-titres
/// la reçoit d'abord dans LA PLAQUE, en contexte. Un appareil qui ne sait pas transcrire sur place
/// ne demande rien : il ne transcrira jamais (pas de repli serveur pendant un appel privé).
enum TranscriptionPermissionRoute: Equatable {
    case capture
    case unsupported
    case askSystem
    case askInPlaque
    case none

    static func route(permission: TranscriptionPermission, localPanelOpen: Bool, onDeviceSupported: Bool) -> Self {
        guard onDeviceSupported else { return localPanelOpen ? .unsupported : .none }
        switch permission {
        case .authorized: return .capture
        case .denied, .restricted: return .none
        case .notDetermined: return localPanelOpen ? .askSystem : .askInPlaque
        }
    }
}

extension CallPlaque {
    static func transcriptionPermission() -> CallPlaque {
        CallPlaque(
            id: "transcription.permission",
            text: String(localized: "call.transcription.permission.peer", defaultValue: "L'autre personne lit les sous-titres. Transcrire votre voix ?", bundle: .main),
            symbol: "captions.bubble",
            kind: .request(
                accept: String(localized: "call.transcription.permission.accept", defaultValue: "Transcrire", bundle: .main),
                decline: String(localized: "call.transcription.permission.decline", defaultValue: "Pas maintenant", bundle: .main)
            )
        )
    }
}

extension TranscriptionPermissionRoute {
    static func settle(
        localLanguage: String,
        service: CallTranscriptionService,
        controls: CallControlsController,
        retry: @escaping @MainActor () -> Void
    ) async -> Bool {
        switch route(
            permission: service.permission,
            localPanelOpen: service.isShowingOverlay,
            onDeviceSupported: CallTranscriptionService.supportsOnDeviceRecognition(language: localLanguage)
        ) {
        case .capture:
            return true
        case .none:
            return false
        case .unsupported:
            service.reportOnDeviceUnsupported(language: localLanguage)
            return false
        case .askInPlaque:
            controls.post(.transcriptionPermission()) { accepted in
                guard accepted else { return }
                Task { @MainActor in
                    _ = await service.requestPermission()
                    retry()
                }
            }
            return false
        case .askSystem:
            _ = await service.requestPermission()
            return true
        }
    }
}
