import MeeshySDK
import MeeshyUI
import SwiftUI

/// D'où un plein écran grandit, et ce qu'il feuillette.
struct MediaZoomRoute<Item> {
    /// La vignette touchée ; `nil` : aucune, donc pas de zoom.
    let source: (Item) -> String?
    /// La famille où chercher la pièce montrée ; `nil` : rien ne se feuillette.
    var surface: MediaZoomLaw.Surface?
    /// La pièce montrée appartient-elle au lot de la vignette touchée ?
    var sharesLot: (Item, String) -> Bool = { _, _ in true }
    /// La vignette vit dans une cellule : une doublure la représente dans l'hôte.
    var standsIn = false
    /// L'espace de noms, quand la racine présente hors de son propre environnement.
    var namespace: Namespace.ID?
}

/// **Le plein écran qui grandit depuis ce qu'on a touché** (#25934).
///
/// iOS 18 et plus : la transition zoom du système, interruptible et refermable
/// au doigt. iOS 16-17 : la montée habituelle. « Réduire les animations » : un
/// fondu à l'entrée et à la sortie, sur toutes les versions.
///
/// L'élément demandé est RELAYÉ (`shown`) : la doublure d'une vignette de
/// cellule est posée au rendu qui précède la présentation, et le fondu garde le
/// contenu le temps de sa sortie.
struct ZoomCover<Item: Identifiable, Cover: View>: ViewModifier {
    @Binding private var item: Item?
    private let route: MediaZoomRoute<Item>
    private let onDismiss: (() -> Void)?
    private let cover: (Item) -> Cover

    @State private var shown: Item?
    /// L'élément dont la doublure tient encore la place, retour compris.
    @State private var standing: Item?
    @State private var isLeaving = false
    @State private var leave: Task<Void, Never>?
    @StateObject private var box = MediaZoomFocusBox()
    @Namespace private var standInNamespace
    @Environment(\.mediaZoomNamespace) private var surfaceNamespace
    @Environment(\.zoomTransitionNamespace) private var rootNamespace
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    init(item: Binding<Item?>, route: MediaZoomRoute<Item>, onDismiss: (() -> Void)? = nil,
         @ViewBuilder cover: @escaping (Item) -> Cover) {
        _item = item
        self.route = route
        self.onDismiss = onDismiss
        self.cover = cover
    }

    private var focus: MediaZoomFocus { box.focus }

    private var namespace: Namespace.ID? { route.namespace ?? surfaceNamespace ?? rootNamespace }

    /// Où chercher les vignettes : là où le système les trouvera, ou partout quand une doublure les représente.
    private var searched: Namespace.ID? { route.standsIn ? nil : namespace }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    func body(content: Content) -> some View {
        content
            .overlay { standIn }
            .fullScreenCover(item: reduceMotion ? fadingItem : $shown, onDismiss: settle) { value in
                cover(latest(value))
                    .environment(\.mediaZoomFocus, focus)
                    .modifier(ZoomArrival(opening: opening(value), target: route.standsIn ? MediaZoomStandIn.sourceID : nil,
                                          namespace: route.standsIn ? standInNamespace : namespace,
                                          focus: focus, fades: reduceMotion, isLeaving: isLeaving))
            }
            .adaptiveOnChange(of: item?.id, initial: true) { _, _ in follow() }
            // Le geste du système referme `shown` ; l'hôte l'apprend ici.
            .adaptiveOnChange(of: shown?.id) { _, id in if id == nil, item != nil { item = nil } }
    }

    @ViewBuilder
    private var standIn: some View {
        if route.standsIn, !reduceMotion, #available(iOS 18.0, *) {
            MediaZoomStandIn(opening: (item ?? standing).flatMap(route.source), isOpen: item != nil,
                             focus: focus, namespace: standInNamespace)
        }
    }

    private func settle() {
        if item == nil { standing = nil }
        onDismiss?()
    }

    /// Le même élément, à sa dernière valeur : un réel qu'on réessaie garde son
    /// identité et change de contenu.
    private func latest(_ value: Item) -> Item {
        guard let item, item.id == value.id else { return value }
        return item
    }

    private func opening(_ value: Item) -> String? {
        MediaZoomLaw.opening(from: route.source(value), isOnScreen: { MediaZoomAnchors.shared.isOnScreen($0, in: searched) },
                             reduceMotion: reduceMotion)
    }

    private func follow() {
        guard let item else { return close() }
        leave?.cancel()
        isLeaving = false
        standing = item
        focus.begin(surface: route.surface, in: searched, sharesLot: { [route] piece in route.sharesLot(item, piece) })
        present(item)
    }

    private func present(_ value: Item?) {
        guard reduceMotion else { return shown = value }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { shown = value }
    }

    private func close() {
        guard shown != nil, !isLeaving else { return }
        guard reduceMotion else { return shown = nil }
        meeshyWithAnimation(nil, reduced: MeeshyMotion.reducedFade, reduceMotion: true) { isLeaving = true }
        leave = Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(180)) else { return }
            present(nil)
            isLeaving = false
        }
    }

    /// Sous « Réduire les animations », fermer passe par le fondu de sortie.
    private var fadingItem: Binding<Item?> {
        Binding(get: { shown }, set: { value in
            if value == nil { item = nil; close() } else { shown = value }
        })
    }
}

/// Ce que le contenu présenté joue : le zoom vers la pièce montrée, ou le fondu.
///
/// La source d'OUVERTURE est figée à la naissance du contenu : la relire
/// changerait de branche en plein écran, et recréerait ce qu'il montre — donc
/// couperait la lecture.
struct ZoomArrival: ViewModifier {
    @State private var opening: String?
    /// L'identité fixe à viser (la doublure) ; `nil` : la pièce montrée.
    let target: String?
    let namespace: Namespace.ID?
    @ObservedObject var focus: MediaZoomFocus
    @State private var fades: Bool
    let isLeaving: Bool
    @State private var hasArrived = false

    init(opening: String?, target: String?, namespace: Namespace.ID?, focus: MediaZoomFocus, fades: Bool, isLeaving: Bool) {
        _opening = State(initialValue: opening)
        self.target = target
        self.namespace = namespace
        self.focus = focus
        _fades = State(initialValue: fades)
        self.isLeaving = isLeaving
    }

    func body(content: Content) -> some View {
        if fades {
            content
                .background(Color(uiColor: .systemBackground).ignoresSafeArea())
                .opacity(hasArrived && !isLeaving ? 1 : 0)
                .modifier(ZoomCoverSeeThrough())
                .onAppear {
                    meeshyWithAnimation(nil, reduced: MeeshyMotion.reducedFade, reduceMotion: true) { hasArrived = true }
                }
        } else if let opening {
            content.zoomTransitionDestination(sourceID: target ?? focus.closing(opening: opening), in: namespace)
        } else {
            content
        }
    }
}

private struct ZoomCoverSeeThrough: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackground(.clear)
        } else {
            content
        }
    }
}

/// Un plein écran que son hôte ouvre par un booléen.
nonisolated struct ZoomCoverFlag: Identifiable {
    let id = "shown"

    @MainActor
    static func binding(_ isPresented: Binding<Bool>) -> Binding<ZoomCoverFlag?> {
        Binding(get: { isPresented.wrappedValue ? ZoomCoverFlag() : nil }, set: { isPresented.wrappedValue = $0 != nil })
    }
}

extension ZoomCover where Item == ZoomCoverFlag {
    init(isPresented: Binding<Bool>, route: MediaZoomRoute<ZoomCoverFlag>, onDismiss: (() -> Void)? = nil,
         @ViewBuilder cover: @escaping () -> Cover) {
        self.init(item: ZoomCoverFlag.binding(isPresented), route: route, onDismiss: onDismiss) { _ in cover() }
    }
}

extension View {
    /// Le plein écran de la conversation, qui grandit depuis la vignette touchée.
    func conversationCover<Item: Identifiable, Content: View>(
        item: Binding<Item?>, zoom: MediaZoomRoute<Item>, onDismiss: (() -> Void)? = nil,
        @ViewBuilder content: @escaping (Item) -> Content
    ) -> some View {
        modifier(ZoomCover(item: item, route: zoom, onDismiss: onDismiss) { presented in
            content(presented).coversConversationViewing().closesForConversationOpening(.conversationCover)
        })
    }
}
