import SwiftUI

/// La recherche d'un onglet du panneau d'ajout (#26246) : l'onglet qui sait chercher la déclare, le panneau pose le
/// champ. Le texte appartient à l'hôte et s'AJOUTE au filtre choisi ; un onglet sans recherche n'est pas déclaré.
public struct MeeshyAddPanelSearch {
    public let label: String
    public let prompt: String
    public let text: Binding<String>
    public let onFocusChange: ((Bool) -> Void)?

    public init(label: String, prompt: String, text: Binding<String>, onFocusChange: ((Bool) -> Void)? = nil) {
        self.label = label
        self.prompt = prompt
        self.text = text
        self.onFocusChange = onFocusChange
    }
}

/// Le champ de l'onglet courant, que la mise en page ouvre avec le panneau. Il ne connaît que la hauteur qu'elle lui
/// donne : fermé, il ne se touche pas et VoiceOver ne le lit pas.
struct MeeshyAddPanelSearchField: View {
    let search: MeeshyAddPanelSearch
    let surface: MeeshyChipRowSurface
    @Binding var height: CGFloat
    @Binding var isFocused: Bool

    /// L'encre du champ suit celle des filtres : sans ton, `MeeshyField` écrit en blanc, illisible sur un panneau clair.
    static func tone(on surface: MeeshyChipRowSurface) -> MeeshyGlassTone {
        surface == .onMedia ? .plain : .theme
    }

    var body: some View {
        GeometryReader { slot in
            let share = height > 0 ? min(1, slot.size.height / height) : 0
            MeeshyField(search.label, text: search.text.wrappedValue, input: .search, prompt: search.prompt,
                        leading: .icon(systemImage: "magnifyingglass"),
                        tone: Self.tone(on: surface),
                        onChange: { search.text.wrappedValue = $0 },
                        onFocusChange: { focused in
                            isFocused = focused
                            search.onFocusChange?(focused)
                        })
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xs)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                .frame(width: slot.size.width, height: slot.size.height, alignment: .bottom)
                .opacity(share)
                .allowsHitTesting(MeeshyAddPanelRule.searchIsReachable(share: share, isFocused: isFocused))
                .accessibilityHidden(!MeeshyAddPanelRule.searchIsReachable(share: share, isFocused: isFocused))
        }
        .clipped()
        .contentShape(Rectangle())
        .meeshyPanelTitleHandle()
        .onDisappear {
            guard isFocused else { return }
            isFocused = false
            search.onFocusChange?(false)
        }
    }
}

/// **La colonne du panneau** : tête, champ, pages, onglets. La part ouverte du champ se calcule ICI, dans la passe de
/// mise en page qui reçoit la hauteur du panneau : elle suit le doigt à l'image près, sans état ni page reconstruite.
/// Le panneau grandit vers le haut d'autant que le champ s'ouvre : la liste, dessous, ne bouge pas.
struct MeeshyAddPanelColumn: Layout {
    enum Part { case fixed, search, pages }

    struct PartKey: LayoutValueKey {
        static let defaultValue = Part.fixed
    }

    let restingHeight: CGFloat
    /// Les filtres flottent dans la case des pages : ils comptent dans ce qui n'est pas la liste.
    let filtersHeight: CGFloat
    let searchHeight: CGFloat
    /// 1 quand un texte ou le focus tient le champ ouvert ; animé, il se referme sans saut quand on le quitte.
    var hold: CGFloat

    var animatableData: CGFloat {
        get { hold }
        set { hold = newValue }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: max(restingHeight, 320)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
        let width = bounds.width
        let heights = subviews.map { view in
            view[PartKey.self] == .fixed ? view.sizeThatFits(ProposedViewSize(width: width, height: nil)).height : 0
        }
        let fixed = heights.reduce(0, +)
        let grown = MeeshyAddPanelRule.searchReveal(panelHeight: bounds.height, restingHeight: restingHeight,
                                                    bandHeight: fixed + filtersHeight, searchHeight: searchHeight,
                                                    hasText: false)
        let reveal = max(grown, min(1, max(0, hold)))
        let hasSearch = subviews.contains { $0[PartKey.self] == .search }
        let search = hasSearch ? reveal * searchHeight : 0
        let pages = max(0, bounds.height - fixed - search)
        var y = bounds.minY
        for (view, fixedHeight) in zip(subviews, heights) {
            let height: CGFloat
            switch view[PartKey.self] {
            case .fixed: height = fixedHeight
            case .search: height = search
            case .pages: height = pages
            }
            view.place(at: CGPoint(x: bounds.minX, y: y), anchor: .topLeading,
                       proposal: ProposedViewSize(width: width, height: height))
            y += height
        }
    }
}
