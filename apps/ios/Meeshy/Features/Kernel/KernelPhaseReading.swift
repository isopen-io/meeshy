import Foundation
import MeeshySDK

/// L'issue d'un code tapé, pour le coffre comme pour un dossier à code propre.
nonisolated enum KernelUnlockOutcome: Equatable {
    case opened
    case wrong(KernelLockInfo)
    case paused(Date)
    case destroyed
    /// Un échec de plus effacerait le Kernel et personne ne l'a accepté : le code n'est pas parti (#26547).
    case lastTry
    case error(String)
}

/// Ce que la passerelle a servi, lu comme une phase de l'écran. Les échéances sont déjà en heure de l'appareil (#24587).
nonisolated extension KernelPhase {
    static func of(_ status: KernelStatus, isOpen: Bool, now: Date) -> KernelPhase {
        switch status.state {
        case .noVault:
            return .intro
        case .destroyed:
            return .destroyed(at: status.destroyedAt, cause: KernelErasureCause(reason: status.reason))
        case .active:
            if status.ready != true { return .intro }
            if let until = status.lockedUntil, until > now {
                return .pausedUntil(until, failures: status.consecutiveFailures ?? 0)
            }
            if isOpen { return .open }
            if let until = status.unlockRetryAt, until > now {
                return .pausedUntil(until, failures: status.consecutiveFailures ?? 0, interrupted: true)
            }
            return .locked(KernelLockInfo(status))
        }
    }

    /// La pause ou l'effacement qu'un refus vient de servir : ils se montrent même si la relecture de l'état échoue.
    /// Une attente due à des ouvertures interrompues ne ferme pas un Kernel déjà ouvert.
    static func served(by error: KernelServiceError, isOpen: Bool, now: Date = Date()) -> KernelPhase? {
        switch error {
        case .wrongCode(let failure):
            if failure.destroyed { return .destroyed(at: now, cause: .failures) }
            guard let until = failure.lockedUntil, until > now else { return nil }
            return .pausedUntil(until, failures: failure.consecutiveFailures)
        case .locked(let until?, let failures) where until > now:
            return .pausedUntil(until, failures: failures)
        case .attemptInProgress(let until?, interrupted: true) where until > now && !isOpen:
            return .pausedUntil(until, failures: 0, interrupted: true)
        case .destroyed:
            return .destroyed(at: nil, cause: .unknown)
        default:
            return nil
        }
    }
}

/// Ce que le Kernel dit d'une erreur : une phrase par cause, jamais le nom de l'erreur.
enum KernelErrorWords {
    /// Une lecture annulée ne se dit pas.
    nonisolated static func isCancellation(_ error: Error) -> Bool {
        error is CancellationError || (error as? URLError)?.code == .cancelled
    }

    static func message(for error: Error) -> String {
        switch error {
        case KernelServiceError.unavailable:
            return String(localized: "kernel.error.unavailable", defaultValue: "My Kernel n'est pas disponible pour le moment.")
        case KernelServiceError.sessionRequired:
            return String(localized: "kernel.error.locked", defaultValue: "Ton Kernel s'est verrouillé. Ouvre-le à nouveau.")
        case KernelServiceError.attemptInProgress(let until, let interrupted):
            return wait(until: until, interrupted: interrupted)
        case KernelServiceError.invalidPassword:
            return String(localized: "kernel.error.password", defaultValue: "Mot de passe du compte incorrect.")
        case is KernelCodeNotProven:
            return String(localized: "kernel.error.codeNotProven", defaultValue: "Ce code n'a pas pu être vérifié. Rien n'a changé : réessaie.")
        case is KernelCategoryClosed:
            return String(localized: "kernel.error.categoryClosed", defaultValue: "Cette catégorie a son propre code.")
        case KernelServiceError.tooManyPasswordAttempts(let retryAfter?) where retryAfter > 0:
            let wait = MediaFormat.duration(retryAfter, style: .approximate)
            return String(localized: "kernel.error.passwordAttempts", defaultValue: "Trop d'essais. Rien n'a été effacé. Réessaie dans \(wait).")
        case KernelServiceError.tooManyPasswordAttempts:
            return String(localized: "kernel.error.passwordAttempts.later", defaultValue: "Trop d'essais. Rien n'a été effacé. Réessaie plus tard.")
        case KernelServiceError.tooManyCodeChanges:
            return String(localized: "kernel.error.codeChanges", defaultValue: "Trop de changements de code. Rien n'a changé. Réessaie plus tard.")
        case KernelServiceError.destroyUnavailable:
            return String(localized: "kernel.error.destroyUnavailable", defaultValue: "Rien n'a été effacé. Réessaie dans quelques minutes.")
        case KernelServiceError.quotaExceeded:
            return String(localized: "kernel.error.full", defaultValue: "Ton Kernel est plein. Retire des éléments avant d'en ajouter.")
        case KernelServiceError.destroyed:
            return String(localized: "kernel.error.destroyed", defaultValue: "Ce Kernel a été détruit.")
        default:
            return String(localized: "kernel.error.generic", defaultValue: "Une erreur est survenue. Réessaie.")
        }
    }

    /// Une ouverture attend son tour (#26535) : dire pourquoi, et combien de temps. Arrondie vers le haut, l'attente annoncée
    /// n'est jamais trop courte.
    static func wait(until: Date?, interrupted: Bool, now: Date = Date()) -> String {
        guard let until, until > now else {
            return String(localized: "kernel.error.attemptPending.later", defaultValue: "Une ouverture précédente n'est pas terminée. Réessaie un peu plus tard.")
        }
        let left = until.timeIntervalSince(now), unit: TimeInterval = left > 3_600 ? 3_600 : 60
        let wait = MediaFormat.duration((left / unit).rounded(.up) * unit, style: .approximate)
        return interrupted
            ? String(localized: "kernel.error.interrupted", defaultValue: "Plusieurs ouvertures ont été interrompues. Réessaie dans \(wait).")
            : String(localized: "kernel.error.attemptPending", defaultValue: "Une ouverture précédente n'est pas terminée. Réessaie dans \(wait).")
    }
}

nonisolated extension KernelLockInfo {
    init(_ status: KernelStatus) {
        self.init(failures: status.consecutiveFailures ?? 0,
                  attemptsBeforeNextConsequence: status.attemptsBeforeNextConsequence ?? 0,
                  nextConsequenceIsDestroy: status.nextConsequence == "destroy",
                  nextPause: (status.nextPauseMs ?? 0) / 1000,
                  nextFailureDestroys: status.nextFailureDestroys ?? false)
    }
}
