import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les bords du contenu de la rangée dans son cadre : de quoi lire le chemin défilé, dans les deux sens d'écriture.
nonisolated struct UnifiedMapCardRowEdges: Equatable, Sendable {
    let minX: Double
    let maxX: Double
}

/// Le calme de la rangée : chaque mouvement repousse l'échéance, et seul le dernier chemin défilé, une fois posé, est
/// rendu. Rien n'est publié pendant le défilement : la rangée ne se redessine pas à chaque image.
@MainActor
final class UnifiedMapCardRowCalm: ObservableObject {
    private var pending: Task<Void, Never>?

    nonisolated deinit {}

    func moved(_ scrolled: Double, settled: @escaping @MainActor (Double) -> Void) {
        pending?.cancel()
        pending = Task {
            do {
                try await Task.sleep(for: UnifiedMapCardRow.settleCalm)
            } catch {
                return
            }
            settled(scrolled)
        }
    }
}

/// LA RANGÉE DE FICHES QUI DÉFILE PAR-DESSUS LA CARTE (#21325, vues A2 et A3 ; ma fiche en tête par #24116). Des
/// fiches de même largeur et de même hauteur, les voisines dépassant des bords : MA fiche d'abord, puis celle de chaque
/// personne localisée dans l'ordre du rail. La page qui s'arrête au centre choisit (`onSettle`) : une personne — la
/// carte vole vers elle —, ou ma fiche quand on balaie au-delà du premier ami. Un choix fait ailleurs (rail, épingle)
/// y amène sa page. Seules la page centrée et ses voisines sont montées ; les autres gardent leur place. Tirer vers le
/// bas rend la main (`onDismiss`).
struct UnifiedMapPersonCardRow<MyCard: View, KnownCard: View>: View {
    let cards: [UnifiedMapPersonCardModel]
    /// Les amis dont je connais la dernière position, dans l'ordre du rail : leurs pages suivent celles des localisés.
    let known: [String]
    let faces: [String: UnifiedMapPersonFace]
    /// La page au centre : une personne, ou ma fiche (`UnifiedMapCardPages.me`).
    let selectedId: String
    /// La page arrêtée au centre : l'hôte ouvre ma fiche, ou choisit la personne.
    let onSettle: (UnifiedMapCardSettle) -> Void
    let onDismiss: () -> Void
    /// Les fiches de personnes montées ont changé : l'hôte suit leurs signaux servis, et ne géocode qu'elles.
    let onMounted: (Set<String>) -> Void
    let handlers: (String) -> UnifiedMapCardHandlers
    /// Le talkie de l'écran, partagé avec les épingles : un seul pour toute la carte.
    @ObservedObject var talkie: TalkieSender
    /// Ma fiche, la première page.
    @ViewBuilder let myCard: () -> MyCard
    /// La fiche d'un ami dont je connais la dernière position.
    @ViewBuilder let knownCard: (String) -> KnownCard

    @StateObject private var calm = UnifiedMapCardRowCalm()
    /// La hauteur commune : celle de la plus haute fiche montée (elle suit Dynamic Type).
    @State private var measuredHeight: CGFloat = 0
    /// La rangée tirée vers le bas : elle suit le doigt, et revient si on relâche avant les trois quarts.
    @State private var pull: Double = 0
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// La moitié de l'ancienne fiche (196 pt, #24114) : deux rangées, l'en-tête et les boutons. Dynamic Type la grandit.
    static var minimumHeight: CGFloat { CGFloat(UnifiedMapCardRow.minimumCardHeight) }
    private static var space: String { "unifiedMap.cards" }

    private var rail: [String] { UnifiedMapCardPages.ids(people: cards.map(\.id), known: known) }
    /// Les pages d'amis connus : ni la mienne, ni celle d'une personne localisée.
    private var knownPages: [String] { rail.filter { $0 != UnifiedMapCardPages.me && byId[$0] == nil } }
    private var byId: [String: UnifiedMapPersonCardModel] {
        Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
    private var cardHeight: CGFloat { max(Self.minimumHeight, measuredHeight) }
    private var mounted: Set<String> { UnifiedMapCardRow.mounted(around: selectedId, in: rail) }

    var body: some View {
        GeometryReader { container in
            let width = Double(container.size.width)
            let metrics = UnifiedMapCardRow.metrics(containerWidth: width)
            let pages = rail
            let people = byId
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: CGFloat(metrics.spacing)) {
                        ForEach(pages, id: \.self) { id in
                            slot(id, card: people[id], width: CGFloat(metrics.cardWidth)).id(id)
                        }
                    }
                    .padding(.horizontal, CGFloat(metrics.inset))
                    .background(edgesReader(containerWidth: width, metrics: metrics, proxy: proxy))
                }
                .coordinateSpace(name: Self.space)
                .trackScrollContentOffsetX { offset in
                    moved(UnifiedMapCardRow.scrolled(contentOffsetX: Double(offset), metrics: metrics, count: pages.count,
                                                     containerWidth: width, isRightToLeft: isRightToLeft),
                          metrics: metrics, proxy: proxy)
                }
                .adaptiveOnChange(of: selectedId) { _, selected in center(selected, with: proxy, animated: true) }
                .onAppear { center(selectedId, with: proxy, animated: false) }
            }
        }
        .frame(height: cardHeight)
        .offset(y: CGFloat(pull))
        .opacity(1 - 0.4 * UnifiedMapPull.progress(offset: pull))
        .onPreferenceChange(UnifiedMapCardHeightKey.self) { measuredHeight = $0 }
        .simultaneousGesture(dismissGesture)
        .adaptiveOnChange(of: mounted, initial: true) { _, now in
            onMounted(UnifiedMapCardPages.people(in: now).subtracting(knownPages))
        }
        .accessibilityIdentifier("unifiedMap.cards")
    }

    // MARK: - Une place de la rangée

    @ViewBuilder
    private func slot(_ id: String, card: UnifiedMapPersonCardModel?, width: CGFloat) -> some View {
        if !mounted.contains(id) {
            RoundedRectangle(cornerRadius: MeeshyRadius.xl)
                .fill(Color.clear)
                .frame(width: width, height: cardHeight)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme, isInteractive: true)
                .accessibilityHidden(true)
        } else if let card {
            UnifiedMapPersonCard(model: card, face: faces[card.id] ?? UnifiedMapPersonFace(name: card.name),
                                 talkie: talkie, handlers: handlers(card.id))
                .equatable()
                .modifier(UnifiedMapCardSlot(width: width, minimumHeight: cardHeight))
                .background { spectrum(card) }
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme, isInteractive: true)
        } else if id == UnifiedMapCardPages.me {
            myCard()
                .modifier(UnifiedMapCardSlot(width: width, minimumHeight: cardHeight))
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme, isInteractive: true)
        } else {
            knownCard(id)
                .modifier(UnifiedMapCardSlot(width: width, minimumHeight: cardHeight))
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme, isInteractive: true)
        }
    }

    /// Pendant que je parle à la personne, le spectre de ma voix occupe toute sa fiche, derrière son contenu
    /// (#24075). Seule une fiche qui offre le talkie le monte.
    @ViewBuilder
    private func spectrum(_ card: UnifiedMapPersonCardModel) -> some View {
        if card.actions.contains(.talkie) {
            TalkieSpectrumField(userId: card.id, tint: LocationMapTint.color(for: card.circle), anchor: .bottom)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xl))
        }
    }

    // MARK: - La fiche qui s'arrête au centre

    /// iOS 16 et 17 : le chemin se lit sur les bords du contenu. À partir d'iOS 18 ce lecteur ne se redéclenche plus au
    /// défilement, et `trackScrollContentOffsetX` prend le relais ; les deux disent le même chemin.
    private func edgesReader(containerWidth: Double, metrics: UnifiedMapCardRowMetrics,
                             proxy: ScrollViewProxy) -> some View {
        GeometryReader { content in
            let frame = content.frame(in: .named(Self.space))
            Color.clear.adaptiveOnChange(of: UnifiedMapCardRowEdges(minX: Double(frame.minX), maxX: Double(frame.maxX))) { _, edges in
                moved(UnifiedMapCardRow.scrolled(contentMinX: edges.minX, contentMaxX: edges.maxX,
                                                 containerWidth: containerWidth, isRightToLeft: isRightToLeft),
                      metrics: metrics, proxy: proxy)
            }
        }
    }

    private var isRightToLeft: Bool { layoutDirection == .rightToLeft }

    private func moved(_ scrolled: Double, metrics: UnifiedMapCardRowMetrics, proxy: ScrollViewProxy) {
        calm.moved(scrolled) { rested in settled(rested, metrics: metrics, proxy: proxy) }
    }

    private func settled(_ scrolled: Double, metrics: UnifiedMapCardRowMetrics, proxy: ScrollViewProxy) {
        guard let id = UnifiedMapCardRow.settledId(scrolled: scrolled, metrics: metrics, rail: rail) else { return }
        center(id, with: proxy, animated: true)
        guard id != selectedId else { return }
        onSettle(UnifiedMapCardPages.settled(on: id, known: knownPages))
    }

    /// Amène la fiche au centre ; « Réduire les animations » la pose sans glissement.
    private func center(_ id: String, with proxy: ScrollViewProxy, animated: Bool) {
        guard rail.contains(id) else { return }
        guard animated, !reduceMotion else {
            proxy.scrollTo(id, anchor: .center)
            return
        }
        meeshyWithMotion(.travel, reduceMotion: reduceMotion) { proxy.scrollTo(id, anchor: .center) }
    }

    /// Tirer vers le bas : la rangée suit le doigt ; relâchée au-delà des trois quarts, elle rend la main, sinon elle
    /// revient.
    private var dismissGesture: some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .global)
            .onChanged { value in
                pull = UnifiedMapPull.offset(translationX: Double(value.translation.width),
                                             translationY: Double(value.translation.height))
            }
            .onEnded { _ in
                let commits = UnifiedMapPull.commits(offset: pull)
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { pull = 0 }
                guard commits else { return }
                onDismiss()
            }
    }
}

/// Une page montée : ses marges, sa largeur, sa hauteur mesurée (la plus haute fait celle de toutes), et au moins la
/// hauteur commune.
private struct UnifiedMapCardSlot: ViewModifier {
    let width: CGFloat
    let minimumHeight: CGFloat

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, UnifiedMapSizing.cardPadding)
            .padding(.vertical, UnifiedMapSizing.cardVerticalPadding)
            .frame(width: width, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true)
            .background(GeometryReader { measured in
                Color.clear.preference(key: UnifiedMapCardHeightKey.self, value: measured.size.height)
            })
            .frame(minHeight: minimumHeight, alignment: .top)
    }
}

/// La hauteur de la plus haute fiche montée.
private struct UnifiedMapCardHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}
