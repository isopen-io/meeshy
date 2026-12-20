import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La loi

/// **LE TOUCHER D'UNE CARTE, un seul pour toutes les surfaces** (#25071).
///
/// La carte d'une publication répond au toucher en deux temps : elle s'enfonce à l'appui et rebondit au relâché
/// (`ElasticPress`, #22421), puis elle n'ouvre qu'au toucher FRANC (`CardTapGate`, #21175) — un balayage va au fil,
/// une pression tenue jusqu'au délai de l'appui long ouvre le menu du message et n'ouvre rien au relâché. Le fil, le
/// focal, les posts, les réels, les commentaires de post et de scène passent par ce site, et un objet de scène lu
/// (une carte posée sur une story) y passera aussi : `.modifier(OpensCard { … })`.
nonisolated enum CardTapEffect {

    /// La face touchable d'une carte de lieu (`LocationMessageView`), en coordonnées de la carte : la vignette, puis la
    /// barre du nom SANS le carré « Ouvrir dans Plans » à son bout, qui garde son propre effet. Le pied (heure, arrêt
    /// d'un partage en direct) reste hors de la face.
    static func locationFaceRects(width: CGFloat) -> [CGRect] {
        let map = LocationCardMetrics.mapHeight
        let bar = LocationCardMetrics.infoBarHeight
        return [
            CGRect(x: 0, y: 0, width: width, height: map),
            CGRect(x: 0, y: map, width: max(0, width - bar), height: bar),
        ]
    }

    /// La carte d'une conversation n'ouvre au toucher que là où « Ouvrir » existe : chez un membre. Ailleurs, ses
    /// boutons (Rejoindre, Anonyme) disent seuls ce qu'elle offre, et la carte ne s'enfonce pas pour rien.
    static func opensConversationCard(_ actions: ConversationCardActions) -> Bool {
        guard case .leaveOrOpen = actions else { return false }
        return true
    }
}

/// **La porte du toucher franc** : une pression tenue jusqu'au délai de l'appui long le plus court du fil n'ouvre rien
/// au relâché ; elle est consommée dans tous les cas.
nonisolated struct CardTapGate: Equatable {
    /// Le délai de l'appui long d'une pièce (`MessagePressClaim.pieceMinimumDuration`), le plus court du fil.
    static let holdDuration: TimeInterval = 0.3
    /// Une pression tenue dont le toucher n'est jamais arrivé ne doit pas avaler un toucher bien plus tard.
    static let staleAfter: TimeInterval = 30

    private(set) var heldAt: Date?

    mutating func held(at now: Date) {
        heldAt = now
    }

    /// Le toucher relâché ouvre-t-il la carte ? La pression tenue est consommée dans tous les cas.
    mutating func tapOpens(at now: Date) -> Bool {
        defer { heldAt = nil }
        guard let heldAt else { return true }
        return now.timeIntervalSince(heldAt) > Self.staleAfter
    }
}

// MARK: - Les vues

/// Le toucher franc, SIMULTANÉ : il ne retient ni le balayage ni l'appui long de l'hôte. La forme touchable est celle
/// que l'hôte a posée (`contentShape`) : ce modificateur ne l'élargit jamais.
struct CardFrankTap: ViewModifier {
    let onOpen: () -> Void
    var isEnabled: Bool = true
    @State private var gate = CardTapGate()

    func body(content: Content) -> some View {
        content
            .simultaneousGesture(
                LongPressGesture(minimumDuration: CardTapGate.holdDuration).onEnded { _ in
                    gate.held(at: Date())
                },
                including: isEnabled ? .all : .subviews
            )
            .onTapGesture {
                guard isEnabled, gate.tapOpens(at: Date()) else { return }
                onOpen()
            }
            .accessibilityAddTraits(isEnabled ? .isButton : [])
            .accessibilityAction {
                guard isEnabled else { return }
                onOpen()
            }
    }
}

/// **Le point d'entrée** : `.modifier(OpensCard { … })` — la vue répond au toucher comme la carte d'une publication.
/// `isEnabled` faux ⇒ ni enfoncement ni ouverture, l'identité de la vue restant la même. Un modificateur nommé
/// plutôt qu'une extension de `View`, déjà hors budget de cohésion.
struct OpensCard: ViewModifier {
    let isEnabled: Bool
    let onOpen: () -> Void

    init(isEnabled: Bool = true, onOpen: @escaping () -> Void) {
        self.isEnabled = isEnabled
        self.onOpen = onOpen
    }

    func body(content: Content) -> some View {
        content
            .modifier(ElasticPress(isEnabled: isEnabled))
            .modifier(CardFrankTap(onOpen: onOpen, isEnabled: isEnabled))
    }
}

/// La même réponse pour la carte d'un lieu du SDK, dont la vignette porte son propre toucher : la face se touche
/// par-dessus (`LocationCardFaceTarget`), toute la carte s'enfonce.
struct OpensLocationCard: ViewModifier {
    let onOpen: () -> Void

    func body(content: Content) -> some View {
        content
            .modifier(ElasticPress())
            .overlay(alignment: .top) { LocationCardFaceTarget(onOpen: onOpen) }
    }
}

/// La face touchable d'une carte de lieu, posée PAR-DESSUS l'atome du SDK : elle prend le toucher avant la vignette,
/// laisse « Ouvrir dans Plans » et le pied à eux, et se tait pour VoiceOver — l'atome porte déjà l'action d'ouverture.
struct LocationCardFaceTarget: View {
    let onOpen: () -> Void

    var body: some View {
        Color.clear
            .frame(height: LocationCardMetrics.height)
            .frame(maxWidth: .infinity)
            .contentShape(LocationCardFaceShape())
            .modifier(CardFrankTap(onOpen: onOpen))
            .accessibilityHidden(true)
    }
}

/// La forme de la face : celle que `CardTapEffect.locationFaceRects` décrit.
nonisolated struct LocationCardFaceShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        CardTapEffect.locationFaceRects(width: rect.width).forEach { path.addRect($0) }
        return path
    }
}
