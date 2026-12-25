import Foundation
import MeeshySDK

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
            return .locked(KernelLockInfo(status))
        }
    }

    /// La pause qu'un refus vient de servir : elle se montre même si la relecture de l'état échoue.
    static func served(by error: KernelServiceError, now: Date = Date()) -> KernelPhase? {
        switch error {
        case .wrongCode(let failure):
            guard !failure.destroyed, let until = failure.lockedUntil, until > now else { return nil }
            return .pausedUntil(until, failures: failure.consecutiveFailures)
        case .locked(let until?, let failures) where until > now:
            return .pausedUntil(until, failures: failures)
        default:
            return nil
        }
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
