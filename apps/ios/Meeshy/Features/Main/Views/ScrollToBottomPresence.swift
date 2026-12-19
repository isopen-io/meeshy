import SwiftUI
import QuartzCore

// MARK: - La bulle « revenir en bas » ne paraît que pendant un défilement franc (#24961)

/// **LA LOI DE VISIBILITÉ de la bulle « revenir en bas »** — pure, hors de la vue.
///
/// Demande du porteur (2026-12-19) : la bulle disparaît « lorsqu'on ne bouge
/// pas la conversation avec vélocité ». Elle paraît pendant un geste FRANC qui
/// éloigne du bas, et s'efface `linger` secondes après le dernier mouvement
/// rapide. Deux faits la gardent au repos, parce qu'elle porte alors une
/// information actionnable (décisions par défaut tracées sur #24961) : des
/// non-lus sous le viewport, et une fenêtre détachée du présent (citation
/// sautée, recherche de citation en cours — #8001). Jamais au bas.
nonisolated enum ScrollToBottomPresenceLaw {

    /// La vitesse, en points par seconde, à partir de laquelle un défilement
    /// est un geste franc. Un lecteur qui remonte du doigt reste sous ~600 pt/s ;
    /// un lancer en dépasse 2 000.
    static let flingVelocity: CGFloat = 1_000

    /// Le temps pendant lequel la bulle reste après le dernier mouvement rapide.
    static let linger: TimeInterval = 1.5

    /// « Au bas » se dit une fois : c'est le seuil de la liste
    /// (`MessageListViewController.nearBottomFollowThreshold`).
    static let atBottomDistance: CGFloat = 200

    struct Input: Equatable, Sendable {
        let distanceToBottom: CGFloat
        /// Positive quand le fil s'éloigne du bas, négative quand il y revient.
        let velocityAwayFromBottom: CGFloat
        /// Secondes écoulées depuis le dernier mouvement rapide ; `nil` : aucun.
        let sinceLastFling: TimeInterval?
        let unreadBelow: Int
        /// Fenêtre sautée ou recherche de citation en cours : le bas de la
        /// fenêtre n'est pas le bas du fil.
        let isDetachedFromPresent: Bool
    }

    static func isFling(velocityAwayFromBottom: CGFloat) -> Bool {
        velocityAwayFromBottom >= flingVelocity
    }

    static func isVisible(_ input: Input) -> Bool {
        if input.isDetachedFromPresent { return true }
        guard input.distanceToBottom >= atBottomDistance else { return false }
        if input.unreadBelow > 0 { return true }
        if isFling(velocityAwayFromBottom: input.velocityAwayFromBottom) { return true }
        guard let since = input.sinceLastFling else { return false }
        return since < linger
    }
}

/// La vitesse du fil, mesurée sur ses propres positions (et non sur le doigt :
/// la décélération d'un lancer continue sans lui). Lissée d'une image à
/// l'autre ; un écart de plus de `maxSampleGap` entre deux positions remet le
/// compteur au repos — ce n'est plus un même mouvement.
nonisolated struct ScrollVelocityMeter: Sendable {
    static let maxSampleGap: TimeInterval = 0.1
    static let smoothing: CGFloat = 0.6

    private var lastDistance: CGFloat?
    private var lastTime: TimeInterval?
    private(set) var velocity: CGFloat = 0

    mutating func sample(distanceFromBottom: CGFloat, at time: TimeInterval) -> CGFloat {
        let previousDistance = lastDistance
        let previousTime = lastTime
        lastDistance = distanceFromBottom
        lastTime = time
        guard let previousDistance, let previousTime, time > previousTime,
              time - previousTime <= Self.maxSampleGap else {
            velocity = 0
            return 0
        }
        let instant = (distanceFromBottom - previousDistance) / CGFloat(time - previousTime)
        velocity = velocity == 0 ? instant : velocity + Self.smoothing * (instant - velocity)
        return velocity
    }

    mutating func reset() {
        lastDistance = nil
        lastTime = nil
        velocity = 0
    }
}

/// Ce que l'hôte sait et que le fil ne mesure pas.
nonisolated struct ScrollToBottomHostFacts: Equatable, Sendable {
    let unreadBelow: Int
    let isDetachedFromPresent: Bool

    static let none = ScrollToBottomHostFacts(unreadBelow: 0, isDetachedFromPresent: false)
}

/// **L'état de vélocité, isolé dans la vue du bouton.** Le contrôleur de la
/// liste y verse chaque position ; seule `ConversationScrollToBottomBranch`
/// l'observe, et l'objet ne publie qu'UN booléen, à ses seuls changements :
/// le fil et ses cellules ne sont jamais réévalués par la vitesse.
@MainActor
final class ScrollToBottomPresence: ObservableObject {
    // Deinit synthétisée isolée (SE-0466) : voir `MainActorDeinitSourceGuardTests`.
    nonisolated deinit {}
    @Published private(set) var isShown = false

    private let clock: () -> TimeInterval
    private var meter = ScrollVelocityMeter()
    private var distanceToBottom: CGFloat = 0
    private var lastFlingAt: TimeInterval?
    private var facts = ScrollToBottomHostFacts.none
    private var settleTask: Task<Void, Never>?

    init(clock: @escaping () -> TimeInterval = { CACurrentMediaTime() }) {
        self.clock = clock
    }

    /// L'instant où la bulle s'efface si rien ne la retient : `linger` après
    /// le dernier mouvement rapide.
    var hideDeadline: TimeInterval? {
        lastFlingAt.map { $0 + ScrollToBottomPresenceLaw.linger }
    }

    /// Une position du fil. Seul un geste (doigt posé ou décélération) mesure
    /// une vitesse : un inset de clavier ou un défilement programmé déplace
    /// le fil sans être un lancer.
    func noteScroll(distanceFromBottom: CGFloat, isUserDriven: Bool) {
        let now = clock()
        distanceToBottom = distanceFromBottom
        let velocity: CGFloat
        if isUserDriven {
            velocity = meter.sample(distanceFromBottom: distanceFromBottom, at: now)
        } else {
            meter.reset()
            velocity = 0
        }
        if ScrollToBottomPresenceLaw.isFling(velocityAwayFromBottom: velocity) { lastFlingAt = now }
        evaluate(now: now, velocity: velocity)
    }

    func update(_ facts: ScrollToBottomHostFacts) {
        guard facts != self.facts else { return }
        self.facts = facts
        evaluate(now: clock(), velocity: 0)
    }

    /// Réévalue la bulle une fois le fil immobile.
    func settle() {
        evaluate(now: clock(), velocity: 0)
    }

    private func evaluate(now: TimeInterval, velocity: CGFloat) {
        let shown = ScrollToBottomPresenceLaw.isVisible(ScrollToBottomPresenceLaw.Input(
            distanceToBottom: distanceToBottom,
            velocityAwayFromBottom: velocity,
            sinceLastFling: lastFlingAt.map { now - $0 },
            unreadBelow: facts.unreadBelow,
            isDetachedFromPresent: facts.isDetachedFromPresent
        ))
        if shown != isShown { isShown = shown }
        scheduleSettle(isShown: shown, now: now)
    }

    private func remainingLinger() -> TimeInterval? {
        hideDeadline.map { $0 - clock() }
    }

    private func scheduleSettle(isShown: Bool, now: TimeInterval) {
        guard isShown, let deadline = hideDeadline, deadline > now else {
            settleTask?.cancel()
            settleTask = nil
            return
        }
        guard settleTask == nil else { return }
        settleTask = Task { [weak self] in
            while let wait = self?.remainingLinger(), wait > 0 {
                do { try await Task.sleep(for: .seconds(wait)) } catch { return }
            }
            self?.settleTask = nil
            self?.settle()
        }
    }
}
