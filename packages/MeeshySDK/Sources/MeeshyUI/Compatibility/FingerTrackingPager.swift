import SwiftUI
import Observation

// MARK: - Swipe lock preference

/// Une page qui a PRIS le doigt (média agrandi, pincement en cours) le dit au
/// pager : tant qu'elle le tient, glisser déplace le média dans la page au lieu
/// de changer de page. Plusieurs pages ⇒ il suffit d'une.
public struct PagerSwipeLockKey: PreferenceKey {
    public static let defaultValue = false
    public static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

public extension View {
    /// Retient le glissement de page du `AdaptiveHorizontalPager` (mode
    /// `.fingerTracking`) tant que `locked` est vrai.
    func pagerSwipeLocked(_ locked: Bool) -> some View {
        preference(key: PagerSwipeLockKey.self, value: locked)
    }
}

// MARK: - Drag model

/// **Le décalage du doigt vit HORS de l'état de la vue** (#21750). Écrit à
/// chaque image du geste, il n'invalide que `PagerTrackOffset` — la seule vue
/// qui le lit : ni le corps du pager, ni le constructeur de pages de l'hôte ne
/// sont réévalués pendant le glissement.
@available(iOS 17.0, *)
@MainActor
@Observable
final class PagerDragModel {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → xctest tué au
    // démontage (Swift #85663).
    nonisolated deinit {}

    var offset: CGFloat = 0
    @ObservationIgnored var axisIsHorizontal: Bool?
    @ObservationIgnored var settleToken = 0
    @ObservationIgnored var landingID: String?
}

@available(iOS 17.0, *)
private struct PagerTrackOffset<Content: View>: View {
    let model: PagerDragModel
    let content: Content

    var body: some View {
        content.offset(x: model.offset)
    }
}

// MARK: - Finger-tracking pager

/// **Le média suit le doigt, et la loi de `PagerSwipeCommit` décide au
/// relâché** (#21750).
///
/// Ce qui le distingue de la `TabView` en page (`.selection`) :
/// - la page se pose à 60 % de la largeur, pas à mi-page, et un balayage franc
///   passe à seuil NOMMÉ ;
/// - le lien n'est écrit qu'une fois le glissement POSÉ : l'hôte ne change
///   pas de page sous le doigt qui hésite, et le travail du changement de page
///   (lecture vidéo, préchauffage, réévaluation de l'hôte) ne tombe jamais
///   pendant le geste ;
/// - seules la page courante et ses deux voisines sont construites — aucune
///   autre évaluation du constructeur, quelle que soit la longueur de la
///   source ;
/// - la page se suit par son IDENTITÉ : des pièces insérées avant elle ne la
///   déplacent pas (#11162).
@available(iOS 17.0, *)
struct FingerTrackingPager<Item: Identifiable, Page: View>: View where Item.ID == String {
    let items: [Item]
    @Binding var currentPageID: String?
    let page: (Int, Item) -> Page

    @State private var drag = PagerDragModel()
    @State private var swipeLocked = false
    /// Vrai tant qu'un doigt tient le geste. Un geste ANNULÉ (système, appel
    /// entrant) n'appelle pas `onEnded` : sa remise à faux ramène la page.
    @GestureState private var touching = false

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let current = currentIndex
            PagerTrackOffset(model: drag, content: track(around: current, size: size))
                .frame(width: size.width, height: size.height)
                .contentShape(Rectangle())
                .clipped()
                .simultaneousGesture(swipe(width: size.width),
                                     including: swipeLocked ? .none : .all)
                .accessibilityScrollAction { edge in
                    accessibilityStep(edge: edge, current: current)
                }
        }
        .onPreferenceChange(PagerSwipeLockKey.self) { locked in
            swipeLocked = locked
            if locked { cancelDrag() }
        }
        .onChange(of: touching) { _, isTouching in
            guard !isTouching, drag.axisIsHorizontal != nil else { return }
            cancelDrag()
        }
        .onChange(of: currentPageID) { _, newID in
            guard newID != drag.landingID else { return }
            interruptSettle()
        }
    }

    private var currentIndex: Int {
        guard let currentPageID,
              let index = items.firstIndex(where: { $0.id == currentPageID })
        else { return 0 }
        return index
    }

    private struct Slot {
        let index: Int
        let item: Item
    }

    private func track(around current: Int, size: CGSize) -> some View {
        let window = items.indices
            .filter { abs($0 - current) <= 1 }
            .map { Slot(index: $0, item: items[$0]) }
        return ZStack {
            ForEach(window, id: \.item.id) { slot in
                page(slot.index, slot.item)
                    .frame(width: size.width, height: size.height)
                    .offset(x: CGFloat(slot.index - current) * size.width)
            }
        }
    }

    private func swipe(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: PagerSwipeCommit.minimumDistance)
            .updating($touching) { _, isTouching, _ in isTouching = true }
            .onChanged { value in
                if drag.axisIsHorizontal == nil {
                    finishPendingSettle()
                    drag.axisIsHorizontal = PagerSwipeCommit.isHorizontal(value.translation)
                }
                guard drag.axisIsHorizontal == true else { return }
                drag.offset = PagerSwipeCommit.displayedOffset(translation: value.translation.width,
                                                               current: currentIndex,
                                                               count: items.count,
                                                               pageWidth: width)
            }
            .onEnded { value in
                defer { drag.axisIsHorizontal = nil }
                guard drag.axisIsHorizontal == true else { return }
                let from = currentIndex
                let target = PagerSwipeCommit.targetIndex(current: from, count: items.count,
                                                          translation: value.translation.width,
                                                          velocity: value.velocity.width,
                                                          pageWidth: width)
                settle(from: from, to: target, width: width, velocity: value.velocity.width)
            }
    }

    /// La vitesse du relâché est REPRISE par le ressort : le média continue le
    /// mouvement du doigt au lieu de repartir de zéro.
    private func settle(from: Int, to target: Int, width: CGFloat, velocity: CGFloat) {
        let destination = -CGFloat(target - from) * width
        let remaining = destination - drag.offset
        let carried = abs(remaining) > 1 ? max(0, min(velocity / remaining, 30)) : 0
        drag.settleToken += 1
        let token = drag.settleToken
        drag.landingID = target == from ? nil : items[target].id
        withAnimation(MeeshyAnimation.pagerSettle(initialVelocity: carried),
                      completionCriteria: .logicallyComplete) {
            drag.offset = destination
        } completion: {
            guard token == drag.settleToken else { return }
            land()
        }
    }

    /// Le lien et le décalage changent dans la MÊME transaction : la page
    /// posée est rendue exactement là où l'animation l'a laissée.
    private func land() {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            if let landing = drag.landingID { currentPageID = landing }
            drag.offset = 0
        }
        drag.landingID = nil
    }

    /// Un nouveau geste pendant que la page se pose : on la pose tout de suite.
    private func finishPendingSettle() {
        guard drag.landingID != nil || drag.offset != 0 else { return }
        drag.settleToken += 1
        land()
    }

    private func cancelDrag() {
        drag.axisIsHorizontal = nil
        drag.settleToken += 1
        drag.landingID = nil
        withAnimation(MeeshyAnimation.pagerSettle()) {
            drag.offset = 0
        }
    }

    /// Le lien a changé d'AILLEURS (rail, croissance de la source) : la page
    /// liée s'affiche, sans glissement en suspens.
    private func interruptSettle() {
        drag.settleToken += 1
        drag.landingID = nil
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { drag.offset = 0 }
    }

    private func accessibilityStep(edge: Edge, current: Int) {
        let step: Int
        switch edge {
        case .trailing: step = 1
        case .leading: step = -1
        default: return
        }
        let target = min(max(current + step, 0), items.count - 1)
        guard target != current else { return }
        currentPageID = items[target].id
    }
}
