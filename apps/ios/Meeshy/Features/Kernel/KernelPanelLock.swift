import Foundation
import MeeshySDK
import SwiftUI

/// K3 — la minute d'un dossier à code propre (#22450) : on en sort, il reste
/// ouvert une minute tant qu'on est encore dans le Kernel ; on y revient avant,
/// pas de code ; passé ce délai, il redemande son code. L'heure du téléphone n'y change rien (D7).
nonisolated struct KernelCategoryGrace: Equatable, Sendable {
    static let duration: Duration = .seconds(60)

    private var leftAt: [KernelCategory: ContinuousClock.Instant] = [:]

    mutating func left(_ category: KernelCategory, at instant: ContinuousClock.Instant) { leftAt[category] = instant }

    func isRunning(_ category: KernelCategory) -> Bool { leftAt[category] != nil }

    mutating func entered(_ category: KernelCategory) { leftAt[category] = nil }

    func expired(at now: ContinuousClock.Instant) -> Set<KernelCategory> {
        Set(leftAt.filter { $0.value.duration(to: now) >= Self.duration }.keys)
    }

    mutating func drop(_ categories: Set<KernelCategory>) {
        categories.forEach { leftAt[$0] = nil }
    }

    mutating func reset() { leftAt = [:] }

    var nextDeadline: ContinuousClock.Instant? { leftAt.values.min().map { $0 + Self.duration } }
}

/// L'écho de ses propres actions (#22450) : la passerelle diffuse `kernel:state`
/// à TOUS les appareils du compte, celui qui agit compris (« created »,
/// « category-code-changed », « code-changed »). Chaque action tire une ORIGINE
/// aléatoire, la joint à sa requête, et la passerelle la rend dans l'événement :
/// seul un événement qui porte une origine tirée ICI, pour la même raison et
/// dans la fenêtre, est absorbé. Sans origine (ancien serveur, autre appareil,
/// action de la passerelle), tout événement verrouille. Une requête en échec
/// retire son origine.
nonisolated struct KernelOwnEchoes: Equatable, Sendable {
    static let window: TimeInterval = 30

    private struct Expected: Equatable, Sendable {
        let reason: String
        let origin: String
        let at: Date
    }

    private var expected: [Expected] = []
    /// Les dernières origines absorbées : un écho peut précéder la réponse de sa requête.
    private var absorbed: [String] = []

    /// Une origine de 22 caractères base64url (128 bits aléatoires), jamais un secret.
    static func newOrigin() -> String {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<16).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    mutating func expect(_ reason: String, origin: String, at date: Date) {
        expected.append(Expected(reason: reason, origin: origin, at: date))
    }

    mutating func cancel(origin: String) { expected.removeAll { $0.origin == origin } }

    mutating func absorb(_ reason: String, origin: String?, at now: Date) -> Bool {
        expected.removeAll { now.timeIntervalSince($0.at) > Self.window }
        guard let origin,
              let index = expected.firstIndex(where: { $0.reason == reason && $0.origin == origin }) else { return false }
        expected.remove(at: index)
        absorbed = Array((absorbed + [origin]).suffix(8))
        return true
    }

    func wasAbsorbed(_ origin: String) -> Bool { absorbed.contains(origin) }
}

/// Le passage d'une page à l'écran : `true` au seul instant où elle en sort.
nonisolated struct KernelPageDeparture: Equatable, Sendable {
    private var wasOnScreen = true
    private var isFirst = true

    /// `arriving` : la page courante, vue hors de l'écran avant d'y avoir été, y glisse encore ; elle n'en sort pas.
    mutating func observe(onScreen: Bool, arriving: Bool = false) -> Bool {
        defer { (wasOnScreen, isFirst) = (onScreen, false) }
        if isFirst, arriving { return false }
        return wasOnScreen && !onScreen
    }
}

/// La page du panneau qui porte le Kernel quitte l'écran quand on change
/// d'onglet : le panneau garde la page montée (`MeeshyAddPanelRule.isMounted`),
/// donc sa disparition ne suffit pas à dire qu'on en est sorti. Plus de la
/// moitié de la page hors de la fenêtre, c'est un autre onglet.
nonisolated enum KernelPageVisibility {
    static func isOnScreen(_ page: CGRect, in screen: CGRect) -> Bool {
        guard page.width > 0, page.height > 0 else { return false }
        let overlap = max(0, min(page.maxX, screen.maxX) - max(page.minX, screen.minX))
        return overlap >= page.width / 2
    }
}

/// Les dernières actions faites ici, quel que soit l'écran qui les a faites : leur écho n'est pas un autre appareil.
@MainActor
final class KernelSentOrigins {
    nonisolated deinit {}
    static let shared = KernelSentOrigins()
    private var origins: [String] = []
    func add(_ origin: String) { origins = Array((origins + [origin]).suffix(8)) }
    func contains(_ origin: String?) -> Bool { origin.map(origins.contains) ?? false }
}

/// Sortir de la page (autre onglet, panneau fermé) : `onLeave`, une fois par sortie.
struct KernelLeavesWithThePage: ViewModifier {
    let onLeave: () -> Void
    @State private var departure = KernelPageDeparture()
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { proxy in
                let window = MainActor.assumeIsolated { DeviceLayout.windowSize }
                return KernelPageVisibility.isOnScreen(proxy.frame(in: .global),
                                                       in: CGRect(origin: .zero, size: window))
            } action: { onScreen in
                if departure.observe(onScreen: onScreen, arriving: isCurrentPage) { leave(.offScreen) }
            }
            .adaptiveOnChange(of: isCurrentPage) { _, isCurrent in if !isCurrent { leave(.anotherTab) } }
            .onDisappear { leave(.disappeared) }
    }

    private func leave(_ page: KernelTrace.Page) {
        KernelTrace.note(.page(page))
        onLeave()
    }
}

extension KernelVaultModel {
    /// Un `kernel:state` reçu referme-t-il le coffre ? Non s'il est l'écho d'une action de cet appareil.
    /// L'écho de NOTRE création prouve qu'une création non confirmée était la nôtre.
    func stateEventLocks(_ event: KernelStateEvent, now: Date = Date()) -> Bool {
        guard ownEchoes.absorb(event.reason, origin: event.origin, at: now) else { return true }
        if event.reason == "created" { creationUnconfirmed = false }
        return false
    }

    /// `kernel:state` reçu (hôte : `KernelRootView`) : l'écho d'une action d'ici ne
    /// referme rien ; tout le reste, ou un objet illisible, verrouille. Les clés
    /// s'effacent sur-le-champ ; la tâche rendue relit l'état.
    @discardableResult
    func stateChanged(_ event: KernelStateEvent?, now: Date = Date()) -> Task<Void, Never>? {
        if let event, !stateEventLocks(event, now: now) { return nil }
        forgetKeys(.stateChanged)
        return Task { await self.refresh() }
    }

    /// Une action qui fera diffuser `reason` par la passerelle : son origine, à joindre à la requête.
    func expectOwnEcho(_ reason: String) -> String {
        let origin = KernelOwnEchoes.newOrigin()
        KernelSentOrigins.shared.add(origin)
        ownEchoes.expect(reason, origin: origin, at: Date())
        return origin
    }

    /// La requête a échoué : son écho n'est plus attendu.
    func cancelOwnEcho(_ origin: String) {
        ownEchoes.cancel(origin: origin)
    }

    /// On entre dans un dossier : sa minute, s'il en avait une, ne court plus.
    func categoryEntered(_ category: KernelCategory) {
        categoryGrace.entered(category)
    }

    /// On sort d'un dossier à code propre : il reste lisible une minute.
    /// Un dossier qui hérite du code du Kernel reste ouvert avec le Kernel.
    func categoryLeft(_ category: KernelCategory, now: ContinuousClock.Instant = .now) {
        guard mode(of: category) == .ownCode, isReadable(category) else { return }
        KernelTrace.note(.folderLeft, epoch: epoch)
        categoryGrace.left(category, at: now)
        scheduleGraceExpiry()
    }

    /// Sortir vers les Chats vaut quitter le dossier à code propre encore ouvert : sa minute court dehors aussi (D7).
    func ownCodeFoldersLeft(now: ContinuousClock.Instant) {
        for category in openedCategories where !categoryGrace.isRunning(category) { categoryLeft(category, now: now) }
    }

    /// Les dossiers dont la minute est passée oublient leur clé ; le coffre reste ouvert.
    func expireCategoryGrace(now: ContinuousClock.Instant = .now) {
        let expired = categoryGrace.expired(at: now)
        guard !expired.isEmpty else { return }
        KernelTrace.note(.folderMinuteOver, epoch: epoch)
        categoryGrace.drop(expired)
        closeCategories(expired)
    }

    /// Une tâche, réglée sur la prochaine échéance ; elle se relance tant qu'il en reste.
    private func scheduleGraceExpiry() {
        graceExpiry?.cancel()
        guard let deadline = categoryGrace.nextDeadline else { return }
        graceExpiry = Task { [weak self] in
            guard await cancellableSleep(for: ContinuousClock.now.duration(to: deadline)), let self else { return }
            self.expireCategoryGrace()
            self.scheduleGraceExpiry()
        }
    }
}
