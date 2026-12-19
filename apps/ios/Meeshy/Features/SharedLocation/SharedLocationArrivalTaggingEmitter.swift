import Foundation
import MeeshySDK

/// L'ARRIVÉE PART AVEC MA POSITION (#24709). Posé devant l'émetteur du partage, comme le mouvement (#19887) : tant
/// qu'un trajet court (`SharedLocationJourneyStore`), chaque relevé emporte le temps et la distance qui restent jusqu'à
/// la destination, calculés sur l'appareil. La destination ne part jamais ; la passerelle ne sert l'arrivée qu'au
/// lecteur en précision exacte.
///
/// - Une passerelle d'avant #24706 refuse la clé (`INVALID`) : le même relevé repart aussitôt sans elle et, s'il passe,
///   aucune arrivée ne part plus jusqu'à l'arrêt du partage.
/// - Un relevé PRÉCIS à moins de `SharedLocationJourney.reachedWithinMeters` de la destination, après un relevé vu hors
///   de ce rayon, clôt le trajet et ARRÊTE le partage (`onArrived`), après l'envoi de ce dernier relevé.
/// - Un trajet de plus de huit heures, l'arrêt du partage, ou une passerelle qui ne sert plus de partage le clôt.
/// - Une liste seule et un point choisi à la main partent tels quels : ni l'une ni l'autre ne suit l'appareil.
@MainActor
final class SharedLocationArrivalTaggingEmitter: SharedLocationEmitting {
    private nonisolated let inner: SharedLocationEmitting
    private let journeys: SharedLocationJourneyStore
    private let estimator: SharedLocationArrivalEstimating
    private let now: () -> Date
    private let onArrived: @MainActor () -> Void
    private var attachesArrival = true
    /// Un relevé a déjà été vu HORS du rayon d'arrivée : seule une arrivée VÉCUE arrête le partage, jamais une
    /// destination choisie là où l'on se trouve déjà.
    private var hasBeenAway = false

    nonisolated deinit {}

    init(
        inner: SharedLocationEmitting,
        journeys: SharedLocationJourneyStore,
        estimator: SharedLocationArrivalEstimating,
        now: @escaping () -> Date = Date.init,
        onArrived: @escaping @MainActor () -> Void
    ) {
        self.inner = inner
        self.journeys = journeys
        self.estimator = estimator
        self.now = now
        self.onArrived = onArrived
    }

    nonisolated var isConnected: Bool { inner.isConnected }

    nonisolated func start(_ request: SharedLocationStartRequest) async -> SharedLocationStartVerdict {
        await startTagged(request)
    }

    nonisolated func update(_ fix: SharedLocationFix) async -> SharedLocationStartVerdict {
        await updateTagged(fix)
    }

    nonisolated func stop() async -> Bool {
        await endJourney()
        return await inner.stop()
    }

    // MARK: - Sur le main, où vit le trajet

    private func startTagged(_ request: SharedLocationStartRequest) async -> SharedLocationStartVerdict {
        let plain = request.withArrival(nil)
        guard let fix = request.fix, request.source == .device, let journey = activeJourney,
              let estimate = await estimate(from: fix, to: journey) else { return await inner.start(plain) }
        let verdict = await inner.start(request.withArrival(estimate))
        guard verdict == .refused(.invalid) else { return verdict }
        return settleRetry(await inner.start(plain))
    }

    private func updateTagged(_ fix: SharedLocationFix) async -> SharedLocationStartVerdict {
        let plain = fix.withArrival(nil)
        guard let journey = activeJourney else { return await inner.update(plain) }
        guard !(hasBeenAway && journey.isReached(by: fix)) else { return await arrive(sending: plain) }
        if !journey.isNear(fix) { hasBeenAway = true }
        guard let estimate = await estimate(from: fix, to: journey) else { return await settle(inner.update(plain)) }
        let verdict = await inner.update(fix.withArrival(estimate))
        guard verdict == .refused(.invalid) else { return settle(verdict) }
        return settle(settleRetry(await inner.update(plain)))
    }

    /// Le dernier relevé part sans arrivée, puis le partage s'arrête : arrivé, il n'y a plus rien à suivre.
    private func arrive(sending fix: SharedLocationFix) async -> SharedLocationStartVerdict {
        let verdict = await inner.update(fix)
        endJourney()
        onArrived()
        return verdict
    }

    /// La passerelle ne sert plus de partage : le trajet n'a plus personne à qui dire l'heure d'arrivée.
    private func settle(_ verdict: SharedLocationStartVerdict) -> SharedLocationStartVerdict {
        if verdict == .refused(.notSharing) { endJourney() }
        return verdict
    }

    private func estimate(from fix: SharedLocationFix, to journey: SharedLocationJourney) async -> SharedLocationArrivalEstimate? {
        guard attachesArrival else { return nil }
        return await estimator.estimate(from: fix, to: journey)
    }

    private var activeJourney: SharedLocationJourney? {
        guard let journey = journeys.current else { return nil }
        guard !journey.isOver(now: now()) else {
            endJourney()
            return nil
        }
        return journey
    }

    private func endJourney() {
        journeys.end()
        attachesArrival = true
        hasBeenAway = false
    }

    /// Le relevé sans arrivée est ACCEPTÉ là où celui avec arrivée était refusé : la passerelle ne lit pas la clé. Tout
    /// autre verdict ne prouve rien, et l'arrivée reste jointe.
    private func settleRetry(_ verdict: SharedLocationStartVerdict) -> SharedLocationStartVerdict {
        if case .started = verdict { attachesArrival = false }
        return verdict
    }
}
