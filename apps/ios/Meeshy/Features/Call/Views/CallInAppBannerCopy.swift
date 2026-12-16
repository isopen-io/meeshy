import Foundation

/// Les mots de la bannière d'appel (#23183) : ceux de l'écran d'appel quand ils existent, pour
/// qu'un même geste porte le même nom partout. `isOn` : le micro capte, la caméra filme — le
/// libellé dit l'action qui suit le toucher.
enum CallInAppBannerCopy {
    static func label(for control: CallInAppBannerControl, isOn: Bool) -> String {
        switch control {
        case .microphone:
            return isOn
                ? String(localized: "call.control.mute", defaultValue: "Couper le micro", bundle: .main)
                : String(localized: "call.control.unmute", defaultValue: "Réactiver le micro", bundle: .main)
        case .camera:
            return isOn
                ? String(localized: "call.control.videoOff", defaultValue: "Désactiver la vidéo", bundle: .main)
                : String(localized: "call.control.videoOn", defaultValue: "Activer la vidéo", bundle: .main)
        case .filter:
            return String(localized: "call.banner.filter", defaultValue: "Filtre", bundle: .main)
        case .message:
            return String(localized: "call.decline.open.label", defaultValue: "Refuser avec un message", bundle: .main)
        case .decline:
            return String(localized: "call.incoming.decline.label", defaultValue: "Refuser l'appel", bundle: .main)
        case .answer:
            return String(localized: "call.incoming.answer.label", defaultValue: "Répondre à l'appel", bundle: .main)
        case .fullScreen:
            return String(localized: "call.banner.fullScreen", defaultValue: "Plein écran", bundle: .main)
        case .hangUp:
            return String(localized: "call.end", defaultValue: "Raccrocher", bundle: .main)
        }
    }

    static var stow: String {
        String(localized: "call.banner.stow", defaultValue: "Ranger l'appel", bundle: .main)
    }

    static var stowHint: String {
        String(localized: "call.banner.handle.hint", defaultValue: "Glissez vers le bas pour décrocher en plein écran, vers le haut pour ranger l'appel", bundle: .main)
    }

    static var write: String {
        String(localized: "call.banner.write", defaultValue: "Écrire…", bundle: .main)
    }

    static func status(phase: CallInAppBannerPhase, isVideo: Bool, duration: String) -> String {
        switch phase {
        case .incoming:
            return isVideo
                ? String(localized: "call.incoming.video", defaultValue: "Appel vidéo entrant", bundle: .main)
                : String(localized: "call.incoming.audio", defaultValue: "Appel entrant", bundle: .main)
        case .live:
            return duration
        }
    }
}
