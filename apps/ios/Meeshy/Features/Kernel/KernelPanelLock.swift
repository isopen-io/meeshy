import Foundation
import MeeshySDK
import SwiftUI

/// K3 — la minute d'un dossier à code propre (#22450) : on en sort, il reste
/// ouvert une minute tant qu'on est encore dans le Kernel ; on y revient avant,
/// pas de code ; passé ce délai, il redemande son code.
nonisolated struct KernelCategoryGrace: Equatable, Sendable {
    static let duration: TimeInterval = 60

    private var leftAt: [KernelCategory: Date] = [:]

    mutating func left(_ category: KernelCategory, at date: Date) { leftAt[category] = date }

    mutating func entered(_ category: KernelCategory) { leftAt[category] = nil }

    func expired(at now: Date) -> Set<KernelCategory> {
        Set(leftAt.filter { now.timeIntervalSince($0.value) >= Self.duration }.keys)
    }

    mutating func drop(_ categories: Set<KernelCategory>) {
        categories.forEach { leftAt[$0] = nil }
    }

    mutating func reset() { leftAt = [:] }

    var nextDeadline: Date? { leftAt.values.min().map { $0.addingTimeInterval(Self.duration) } }
}

/// L'écho de ses propres actions (#22450) : la passerelle diffuse `kernel:state`
/// à TOUS les appareils du compte, celui qui agit compris (« created »,
/// « category-code-changed », « code-changed »). Sans cela, créer le Kernel ou
/// lui donner un code de catégorie le refermait aussitôt sur l'appareil même.
/// Chaque action attend UN écho, pendant une courte fenêtre ; au-delà, ou un
/// second événement, vient d'un autre appareil et verrouille.
nonisolated struct KernelOwnEchoes: Equatable, Sendable {
    static let window: TimeInterval = 30

    private var expected: [(reason: String, at: Date)] = []

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.expected.map(\.reason) == rhs.expected.map(\.reason) && lhs.expected.map(\.at) == rhs.expected.map(\.at)
    }

    mutating func expect(_ reason: String, at date: Date) { expected.append((reason, date)) }

    mutating func absorb(_ reason: String, at now: Date) -> Bool {
        expected.removeAll { now.timeIntervalSince($0.at) > Self.window }
        guard let index = expected.firstIndex(where: { $0.reason == reason }) else { return false }
        expected.remove(at: index)
        return true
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

/// Sortir de la page (autre onglet, panneau fermé) : `onLeave`, une fois par sortie.
struct KernelLeavesWithThePage: ViewModifier {
    let onLeave: () -> Void
    @State private var wasOnScreen = true

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { proxy in
                KernelPageVisibility.isOnScreen(proxy.frame(in: .global),
                                                in: CGRect(origin: .zero, size: DeviceLayout.windowSize))
            } action: { onScreen in
                if wasOnScreen && !onScreen { onLeave() }
                wasOnScreen = onScreen
            }
            .onDisappear(perform: onLeave)
    }
}

extension KernelVaultModel {
    /// Un `kernel:state` reçu referme-t-il le coffre ? Non s'il est l'écho d'une action de cet appareil.
    func stateEventLocks(reason: String, now: Date = Date()) -> Bool {
        !ownEchoes.absorb(reason, at: now)
    }

    /// Une action qui fera diffuser `reason` par la passerelle, à absorber ici.
    func expectOwnEcho(_ reason: String) {
        ownEchoes.expect(reason, at: Date())
    }

    /// On entre dans un dossier : sa minute, s'il en avait une, ne court plus.
    func categoryEntered(_ category: KernelCategory) {
        categoryGrace.entered(category)
    }

    /// On sort d'un dossier à code propre : il reste lisible une minute.
    /// Un dossier qui hérite du code du Kernel reste ouvert avec le Kernel.
    func categoryLeft(_ category: KernelCategory, now: Date = Date()) {
        guard mode(of: category) == .ownCode, isReadable(category) else { return }
        categoryGrace.left(category, at: now)
        scheduleGraceExpiry()
    }

    /// Les dossiers dont la minute est passée oublient leur clé ; le coffre reste ouvert.
    func expireCategoryGrace(now: Date = Date()) {
        let expired = categoryGrace.expired(at: now)
        guard !expired.isEmpty else { return }
        categoryGrace.drop(expired)
        closeCategories(expired)
    }

    /// Une tâche, réglée sur la prochaine échéance ; elle se relance tant qu'il en reste.
    private func scheduleGraceExpiry() {
        graceExpiry?.cancel()
        guard let deadline = categoryGrace.nextDeadline else { return }
        graceExpiry = Task { [weak self] in
            guard await cancellableSleep(for: .seconds(max(0, deadline.timeIntervalSinceNow))), let self else { return }
            self.expireCategoryGrace()
            self.scheduleGraceExpiry()
        }
    }
}
