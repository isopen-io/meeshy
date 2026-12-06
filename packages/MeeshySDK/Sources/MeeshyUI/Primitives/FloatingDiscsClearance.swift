import Combine
import SwiftUI

// MARK: - Une liste commence sous les disques flottants (#22115)

/// La loi qui garde le haut d'une liste hors des disques flottants au repos.
///
/// Les disques (Flux, Menu) flottent au-dessus des écrans de premier niveau, à
/// la place que l'utilisateur leur a choisie. Sur la liste des conversations,
/// leur place par défaut tombe dans la bande des stories ; sur les autres
/// listes, elle tombait sur l'en-tête de la première section et sa première
/// ligne, que rien ne pouvait plus dégager. La liste réserve donc, en tête de
/// son contenu défilant, la hauteur qui la fait commencer sous eux.
///
/// Seuls comptent les disques qui mordent le DÉBUT de la liste (`leadZone`) :
/// un disque posé bas flotte sur la liste défilée, il ne vide pas son haut.
public nonisolated enum FloatingDiscsClearance {
    /// L'écart entre le bas d'un disque et le haut du contenu.
    public static let gap: CGFloat = 8
    /// La hauteur du début de liste qu'un disque ne doit pas recouvrir : un
    /// en-tête de section et sa première ligne.
    public static let leadZone: CGFloat = 120

    /// La réserve à poser en tête d'une liste dont le haut est à `listTop`
    /// (global), sous les disques `discs` (globaux). Zéro si aucun ne la mord.
    ///
    /// La réserve DESCEND la zone de tête : un disque qu'elle atteint une fois
    /// descendue la repousse à son tour, sinon la première ligne quitterait un
    /// disque pour tomber sous le suivant.
    public static func topInset(listTop: CGFloat, discs: [CGRect], leadZone: CGFloat = leadZone) -> CGFloat {
        let clearTop = discs
            .sorted { $0.minY < $1.minY }
            .reduce(listTop) { top, disc in
                disc.maxY > top && disc.minY < top + leadZone ? disc.maxY + gap : top
            }
        return max(0, (clearTop - listTop).rounded(.up))
    }

    /// Le haut de liste que la réserve retient. Il ne se lit qu'AU REPOS : l'en-tête repliable rétrécit
    /// pendant le défilement et fait remonter la liste, ce qui ferait grossir la réserve et redescendre
    /// le contenu sous le doigt. Arrondi au point, pour qu'un frémissement ne refasse aucune mise en page.
    public static func restingListTop(kept: CGFloat?, measured: CGFloat, isAtRest: Bool) -> CGFloat? {
        guard isAtRest || kept == nil else { return kept }
        let rounded = measured.rounded()
        guard let kept, abs(kept - measured) < 0.5 else { return rounded }
        return kept
    }

    /// La liste est au repos : ni défilée, ni tirée pour rafraîchir.
    public static func isAtRest(scrollOffset: CGFloat) -> Bool {
        abs(scrollOffset) < 0.5
    }

    /// Hors du repos, les lignes défilent SOUS les disques : aucune réserve ne les évite plus. Les disques
    /// cèdent alors la place, et reviennent quand la liste revient en haut, où la réserve la dégage.
    public static func discsYield(listIsAtRest: Bool, discs: [CGRect]) -> Bool {
        !listIsAtRest && !discs.isEmpty
    }
}

// MARK: - Les disques cèdent la place à une liste défilée

/// Ce que la racine lit pour effacer ses disques : vrai tant qu'au moins une liste active est défilée
/// sous eux (`FloatingDiscsClearance.discsYield`). Chaque liste parle sous son identifiant, et se retire
/// en quittant l'écran, pour qu'une liste fermée en cours de défilement ne garde pas les disques cachés.
@MainActor
public final class FloatingDiscsYield: ObservableObject {
    @Published public private(set) var isYielding = false
    private var awayLists: Set<UUID> = []

    public init() {}

    /// Une deinit isolée au MainActor tue xctest au démontage (Swift #85663).
    nonisolated deinit {}

    public func list(_ id: UUID, yields: Bool) {
        if yields { awayLists.insert(id) } else { awayLists.remove(id) }
        let next = !awayLists.isEmpty
        if next != isYielding { isYielding = next }
    }
}

// MARK: - Les disques au repos, publiés par la racine

private struct FloatingDiscFramesKey: EnvironmentKey {
    static let defaultValue: [CGRect] = []
}

private struct FloatingDiscsReserveKey: EnvironmentKey {
    static let defaultValue: CGFloat = 0
}

private struct FloatingDiscsYieldKey: EnvironmentKey {
    static let defaultValue: FloatingDiscsYield? = nil
}

public extension EnvironmentValues {
    /// Les disques flottants au repos, en coordonnées globales. La racine iPhone les publie dès qu'elle
    /// connaît sa géométrie, y compris sous un écran profond, un réel ou l'onboarding (au retour, la
    /// liste ne saute pas pendant la transition) ; vide sur iPad et avant la première mise en page.
    /// Une feuille qui recouvre la racine les retire (`coversFloatingDiscs()`).
    var floatingDiscFrames: [CGRect] {
        get { self[FloatingDiscFramesKey.self] }
        set { self[FloatingDiscFramesKey.self] = newValue }
    }

    /// Le signal par lequel une liste défilée efface les disques de la racine ; `nil` hors de la racine iPhone.
    var floatingDiscsYield: FloatingDiscsYield? {
        get { self[FloatingDiscsYieldKey.self] }
        set { self[FloatingDiscsYieldKey.self] = newValue }
    }

    /// La réserve que `clearsFloatingDiscs(isAtRest:)` calcule pour son contenu ; lue par
    /// `FloatingDiscsReserve`.
    var floatingDiscsReserve: CGFloat {
        get { self[FloatingDiscsReserveKey.self] }
        set { self[FloatingDiscsReserveKey.self] = newValue }
    }
}

// MARK: - Le modificateur des listes

/// La réserve, à poser EN TÊTE du contenu défilant d'une liste marquée `clearsFloatingDiscs(isAtRest:)`.
/// Elle vit dans le contenu, jamais dans l'encart de la liste : l'offset de défilement reste 0 au repos,
/// et l'en-tête repliable se replie dès le premier point.
public struct FloatingDiscsReserve: View {
    @Environment(\.floatingDiscsReserve) private var reserve

    public init() {}

    public var body: some View {
        Color.clear
            .frame(height: reserve)
            .accessibilityHidden(true)
    }
}

private struct FloatingDiscsListTopKey: PreferenceKey {
    static let defaultValue: CGFloat? = nil
    static func reduce(value: inout CGFloat?, nextValue: () -> CGFloat?) {
        value = nextValue() ?? value
    }
}

/// La dernière mesure du haut de liste, gardée HORS de l'état : la lire à chaque image ne refait aucun rendu.
private final class FloatingDiscsListTopProbe {
    var measured: CGFloat?

    nonisolated deinit {}
}

private struct FloatingDiscsClearanceModifier: ViewModifier {
    let isAtRest: Bool
    let isActive: Bool
    @Environment(\.floatingDiscFrames) private var discs
    @Environment(\.floatingDiscsYield) private var yieldSignal
    @State private var listId = UUID()
    /// La liste est à l'écran. Recouverte par un écran poussé, elle peut encore rapporter un défilement
    /// (la transition la déplace) : elle ne parle alors plus aux disques, qui appartiennent à l'écran du dessus.
    @State private var isOnScreen = false
    @ScaledMetric(relativeTo: .body) private var leadZone = FloatingDiscsClearance.leadZone
    @State private var listTop: CGFloat?
    @State private var probe = FloatingDiscsListTopProbe()

    func body(content: Content) -> some View {
        let reserve = listTop.map { FloatingDiscsClearance.topInset(listTop: $0, discs: discs, leadZone: leadZone) } ?? 0
        content
            .environment(\.floatingDiscsReserve, reserve)
            .background(
                GeometryReader { proxy in
                    Color.clear.preference(key: FloatingDiscsListTopKey.self, value: proxy.frame(in: .global).minY)
                }
            )
            .onPreferenceChange(FloatingDiscsListTopKey.self) { measured in
                probe.measured = measured
                settle()
            }
            .adaptiveOnChange(of: isAtRest) { _, _ in settle(); reportYield() }
            .adaptiveOnChange(of: isActive) { _, _ in reportYield() }
            .adaptiveOnChange(of: discs.isEmpty) { _, _ in reportYield() }
            .onAppear { isOnScreen = true; reportYield() }
            .onDisappear { isOnScreen = false; reportYield() }
    }

    private func reportYield() {
        let yields = isOnScreen && isActive && FloatingDiscsClearance.discsYield(listIsAtRest: isAtRest, discs: discs)
        yieldSignal?.list(listId, yields: yields)
    }

    private func settle() {
        guard let measured = probe.measured else { return }
        let next = FloatingDiscsClearance.restingListTop(kept: listTop, measured: measured, isAtRest: isAtRest)
        if next != listTop { listTop = next }
    }
}

public extension View {
    /// La racine publie ses disques au repos et le signal par lequel une liste défilée les efface.
    func publishesFloatingDiscs(_ frames: [CGRect], yield: FloatingDiscsYield) -> some View {
        environment(\.floatingDiscFrames, frames)
            .environment(\.floatingDiscsYield, yield)
    }

    /// Une feuille (ou tout ce qui recouvre la racine) cache les disques : ses listes ne réservent rien.
    func coversFloatingDiscs() -> some View {
        environment(\.floatingDiscFrames, [])
    }

    /// Fait commencer le contenu défilant de cette liste sous les disques flottants au repos
    /// (`FloatingDiscsClearance`). À poser sur le `ScrollView` d'un écran de premier niveau dont le contenu
    /// commence par `FloatingDiscsReserve()`. `isAtRest` : la liste n'est ni défilée ni tirée — le haut de
    /// liste ne se relit qu'à ce moment, pour que l'en-tête qui se replie ne déplace pas le contenu.
    /// Hors du repos, la liste ACTIVE efface les disques (`floatingDiscsYield`) jusqu'à son retour en haut.
    func clearsFloatingDiscs(isAtRest: Bool, isActive: Bool = true) -> some View {
        modifier(FloatingDiscsClearanceModifier(isAtRest: isAtRest, isActive: isActive))
    }
}
