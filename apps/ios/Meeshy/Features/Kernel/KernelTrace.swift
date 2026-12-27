import MeeshySDK
import os

/// **Pourquoi un Kernel s'est refermé** (#23091) : chaque chemin de fermeture nomme sa raison, au journal du système et, quand
/// ce n'est pas le geste de l'utilisateur, au-dessus du pavé qui revient.
nonisolated enum KernelExit: String, CaseIterable, Sendable {
    /// Un geste : la page, la feuille ou l'écran s'est fermé.
    case left
    case background
    /// Le temps réglé pour les Chats est passé.
    case stayOver = "stay-over"
    /// Ce qu'il servait à garder est gardé, ou s'est arrêté.
    case keepOver = "keep-over"
    /// La session du coffre a pris fin, ici ou selon la passerelle.
    case sessionEnded = "session-ended"
    /// `kernel:state` : pause, code changé, effacement, ou une action d'un autre écran.
    case stateChanged = "state-changed"
    case erased
    case accountEnded = "account-ended"

    /// Ce que le pavé en dit ; `nil` quand l'utilisateur l'a fait lui-même ou que l'écran suivant le dit déjà.
    var notice: String? {
        switch self {
        case .sessionEnded:
            String(localized: "kernel.exit.sessionEnded", defaultValue: "Ton Kernel s'est refermé : son ouverture a expiré.")
        case .stateChanged:
            String(localized: "kernel.exit.stateChanged", defaultValue: "Ton Kernel s'est refermé : il a été modifié ailleurs.")
        case .left, .background, .stayOver, .keepOver, .erased, .accountEnded: nil
        }
    }
}

/// **Le journal des changements d'état du Kernel** (#23091), que le système horodate : l'époque, la phase, la page. Jamais un
/// code, une clé, une session, un compte, un nom de fichier ni un nom de dossier : rien que des mots écrits ici.
nonisolated enum KernelTrace {
    nonisolated enum Event: Equatable {
        case phase(from: KernelPhase, to: KernelPhase)
        case closed(KernelExit, wasOpen: Bool)
        /// Le Kernel a été quitté pendant l'essai : la session obtenue est jetée.
        case unlockDropped(startedAt: Int)
        case folderLeft
        case folderMinuteOver
        case page(Page)
    }

    nonisolated enum Page: String, CaseIterable {
        case offScreen = "off-screen"
        case anotherTab = "another-tab"
        case disappeared
    }

    static func line(_ event: Event, epoch: Int? = nil) -> String {
        let told = switch event {
        case .phase(let from, let to): "phase \(name(from)) -> \(name(to))"
        case .closed(let exit, let wasOpen): "closed: \(exit.rawValue)\(wasOpen ? "" : " (not open)")"
        case .unlockDropped(let startedAt): "unlock dropped, started at epoch \(startedAt)"
        case .folderLeft: "folder left, one minute"
        case .folderMinuteOver: "folder closed: minute over"
        case .page(let page): "page \(page.rawValue)"
        }
        return "kernel" + (epoch.map { " [epoch \($0)]" } ?? "") + " " + told
    }

    static func note(_ event: Event, epoch: Int? = nil) {
        if case .phase(let from, let to) = event, name(from) == name(to) { return }
        let line = line(event, epoch: epoch)
        log.notice("\(line, privacy: .public)")
    }

    private static let log = MeeshyLog.logger(.e2ee)

    /// Le nom d'une phase, sans ce qu'elle porte (échecs, dates, message).
    static func name(_ phase: KernelPhase) -> String {
        switch phase {
        case .loading: "loading"
        case .unavailable: "unavailable"
        case .intro: "intro"
        case .locked: "locked"
        case .pausedUntil: "paused"
        case .destroyed: "destroyed"
        case .open: "open"
        case .failed: "failed"
        }
    }
}
