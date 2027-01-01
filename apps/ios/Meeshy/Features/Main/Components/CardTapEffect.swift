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
    /// Une pression tenue dont ni le toucher ni le lever ne sont arrivés (avant iOS 18, le lever ne se voit pas) ne
    /// doit pas avaler un toucher plus tard.
    static let staleAfter: TimeInterval = 2
    /// Le toucher du relâché lui-même arrive avec le lever ; passé ce temps, c'est un AUTRE toucher.
    static let releaseGrace: TimeInterval = 0.12

    /// Le lever s'observe-t-il ici (`ElasticPressObservation`) ?
    static var seesLift: Bool {
        if #available(iOS 18.0, *) { return true }
        return false
    }

    private(set) var heldAt: Date?
    private(set) var liftedAt: Date?

    mutating func held(at now: Date) {
        heldAt = now
        liftedAt = nil
    }

    /// Le doigt de la pression tenue se lève : iOS n'envoie alors aucun toucher, et la porte restait fermée au suivant.
    mutating func lifted(at now: Date) {
        guard heldAt != nil else { return }
        liftedAt = now
    }

    /// Le toucher relâché ouvre-t-il la carte ? La pression tenue est consommée dans tous les cas.
    /// `seesLift` : le lever s'observe ; tant qu'il n'est pas venu, c'est la MÊME pression, si longue soit-elle.
    mutating func tapOpens(at now: Date, seesLift: Bool = false) -> Bool {
        defer { (heldAt, liftedAt) = (nil, nil) }
        guard let heldAt else { return true }
        if let liftedAt { return now.timeIntervalSince(liftedAt) > Self.releaseGrace }
        return !seesLift && now.timeIntervalSince(heldAt) > Self.staleAfter
    }
}

// MARK: - Les vues

/// Le toucher franc, SIMULTANÉ : il ne retient ni le balayage ni l'appui long de l'hôte. La forme touchable est celle
/// que l'hôte a posée (`contentShape`) : ce modificateur ne l'élargit jamais.
struct CardFrankTap: ViewModifier {
    let onOpen: () -> Void
    var isEnabled: Bool = true
    /// Ce que fait l'appui tenu. La porte le prend : un `onLongPressGesture` posé derrière elle n'arrive jamais.
    var onHold: (() -> Void)?
    /// L'appui tenu est au menu du système (`contextMenu`) : celui d'ici, plus court, l'empêcherait de s'ouvrir (#26895).
    var yieldsHold = false
    @State private var gate = CardTapGate()
    /// La carte qui s'enfonce autour (`ElasticPress`) ouvre APRÈS son rebond (#25176) ; sans elle, aussitôt.
    @Environment(\.cardBounce) private var bounce

    func body(content: Content) -> some View {
        content
            .simultaneousGesture(
                // Ni `onChanged` ni `updating` ici : ils retirent le toucher franc à la carte.
                LongPressGesture(minimumDuration: CardTapGate.holdDuration).onEnded { _ in
                    gate.held(at: Date())
                    onHold?()
                },
                including: isEnabled && !yieldsHold ? .all : .subviews
            )
            .onTapGesture {
                guard isEnabled, gate.tapOpens(at: Date()) else { return }
                guard let bounce else { return onOpen() }
                bounce.run(onOpen)
            }
            .modifier(ElasticPressObservation(isEnabled: isEnabled) { isPressed in
                if !isPressed, gate.heldAt != nil { gate.lifted(at: Date()) }
            })
            .accessibilityAddTraits(isEnabled ? .isButton : [])
            .accessibilityAction {
                guard isEnabled else { return }
                onOpen()
            }
    }
}

/// **Le point d'entrée** : `.modifier(OpensCard { … })` — la vue répond au toucher comme la carte d'une publication :
/// elle s'enfonce, rebondit, puis ouvre (#25176). Le toucher vit DANS la carte qui s'enfonce, pour lire son rebond.
/// `onHold` : ce que fait l'appui tenu, quand la carte en fait quelque chose. `yieldsHold` : la carte porte un `contextMenu`.
/// `isEnabled` faux ⇒ ni enfoncement ni ouverture, l'identité de la vue restant la même. Un modificateur nommé
/// plutôt qu'une extension de `View`, déjà hors budget de cohésion.
struct OpensCard: ViewModifier {
    let isEnabled: Bool
    let onHold: (() -> Void)?
    let yieldsHold: Bool
    let onOpen: () -> Void

    init(isEnabled: Bool = true, onHold: (() -> Void)? = nil, yieldsHold: Bool = false, onOpen: @escaping () -> Void) {
        self.isEnabled = isEnabled
        self.onHold = onHold
        self.yieldsHold = yieldsHold
        self.onOpen = onOpen
    }

    func body(content: Content) -> some View {
        content
            .modifier(CardFrankTap(onOpen: onOpen, isEnabled: isEnabled, onHold: onHold, yieldsHold: yieldsHold))
            .modifier(ElasticPress(isEnabled: isEnabled))
    }
}

/// La même réponse pour la carte d'un lieu du SDK, dont la vignette porte son propre toucher : la face se touche
/// par-dessus (`LocationCardFaceTarget`), toute la carte s'enfonce. La face vit DANS la carte qui s'enfonce : posée
/// par-dessus elle, elle prenait le toucher sans que la carte le voie, et la carte de lieu ne rebondissait pas (#25176).
struct OpensLocationCard: ViewModifier {
    let onOpen: () -> Void

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) { LocationCardFaceTarget(onOpen: onOpen) }
            .modifier(ElasticPress())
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

// MARK: - Les vignettes (#25231)

extension CardBounceAction {
    /// Agir à travers le rebond de la vignette qui enveloppe le geste, ou aussitôt sans elle.
    @MainActor
    static func perform(_ action: @escaping () -> Void, through bounce: CardBounceAction?) {
        guard let bounce else { return action() }
        bounce.run(action)
    }
}

/// **Le bouton d'une vignette** (#25231) : son action part APRÈS le rebond de la vignette qui l'enveloppe
/// (`ElasticPress`), comme le toucher franc d'une carte. Le style du bouton reste celui que l'hôte pose.
struct CardBounceButton<Label: View>: View {
    let action: () -> Void
    @ViewBuilder let label: () -> Label
    @Environment(\.cardBounce) private var bounce

    var body: some View {
        Button { CardBounceAction.perform(action, through: bounce) } label: { label() }
    }
}

/// Le rebond de la vignette, remis à un composant qui porte son propre geste (lecteur vidéo, carte de document) :
/// il agit à travers lui.
struct CardBounceReader<Content: View>: View {
    @ViewBuilder let content: (CardBounceAction?) -> Content
    @Environment(\.cardBounce) private var bounce

    var body: some View {
        content(bounce)
    }
}

/// **La porte d'un composant qui porte son propre BOUTON** (carte de document, de code, de visite). Un bouton agit au
/// lever même après une pression tenue : le document s'ouvrait par-dessus le menu que l'appui long venait de montrer.
/// `openGate` reçoit l'ouverture et ne la laisse passer qu'au toucher franc, après le rebond de la carte.
struct CardButtonGateReader<Content: View>: View {
    @ViewBuilder let content: (_ openGate: @escaping (@escaping () -> Void) -> Void) -> Content
    @State private var gate = CardTapGate()
    @Environment(\.cardBounce) private var bounce

    var body: some View {
        content { open in
            guard gate.tapOpens(at: Date(), seesLift: CardTapGate.seesLift) else { return }
            CardBounceAction.perform(open, through: bounce)
        }
        .simultaneousGesture(LongPressGesture(minimumDuration: CardTapGate.holdDuration).onEnded { _ in
            gate.held(at: Date())
        })
        .modifier(ElasticPressObservation(isEnabled: true) { isPressed in
            if !isPressed, gate.heldAt != nil { gate.lifted(at: Date()) }
        })
    }
}
