import MeeshyUI
import UIKit

/// #11223 — l'entrée animée du DERNIER message arrivé en temps réel, côté
/// UIKit. La DÉCISION est la loi pure `MessageArrivalMotion` ; ce type ne fait
/// que l'armer à la pose du snapshot et la jouer à la réalisation de SA cellule.
///
/// Le ROULEAU tient toujours pour le data source : la pose reste sans
/// animation d'insertion. L'entrée se joue sur la couche de la CELLULE, en
/// animation Core Animation — jamais sur ses propriétés de modèle (`alpha`,
/// `transform`), que la pose des attributs de layout réécrit en plein vol, ni
/// sur la couche du `contentView`, que la scène Focal pose. Elle ne touche ni
/// la hauteur ni l'offset : le défilement automatique est inchangé.
///
/// Un type VALEUR tenu par le contrôleur : aucune `deinit` à isoler.
struct MessageArrivalAnimator {

    static let animationKey = "meeshy.messageArrival"
    /// La clé de l'escorte des rangées voisines (#24827).
    static let escortKey = "meeshy.messageArrival.escort"

    private var pending: (item: MessageListItem, armedAt: Date, motion: MessageSendLanding.Motion, site: MessageSendLanding.Site)?

    /// `previous` vide ⇒ premier rendu. Une pose sans arrivée ne désarme pas la
    /// précédente : sa cellule n'est peut-être pas encore réalisée.
    mutating func arm(
        previous: Set<MessageListItem>,
        newestFirst items: [MessageListItem],
        store: MessageStore,
        landing site: MessageSendLanding.Site = MessageSendLanding.Site(),
        now: Date = Date()
    ) {
        arm(
            previous: previous,
            newestFirst: items,
            createdAt: { item in
                guard case .message(let localId) = item else { return nil }
                return store.message(for: localId)?.createdAt
            },
            now: now,
            reduceMotion: MeeshyMotion.shouldReduce(
                system: UIAccessibility.isReduceMotionEnabled,
                userForced: MeeshyAccessibilityPreferences.shared.reduceMotion
            ),
            isLocalSend: { item in
                guard case .message(let localId) = item, let record = store.message(for: localId) else { return false }
                return MessageSendLanding.isLocalSend(senderId: record.senderId, viewerId: site.senderId, state: record.state)
            },
            site: site
        )
    }

    /// Le même armement, ses deux lectures du monde (dates, Réduire les
    /// animations) passées en paramètres.
    mutating func arm(
        previous: Set<MessageListItem>,
        newestFirst items: [MessageListItem],
        createdAt: (MessageListItem) -> Date?,
        now: Date,
        reduceMotion: Bool,
        isLocalSend: (MessageListItem) -> Bool = { _ in false },
        site: MessageSendLanding.Site = MessageSendLanding.Site()
    ) {
        guard let arrival = MessageArrivalMotion.animated(
            previous: previous,
            newestFirst: items,
            createdAt: createdAt,
            now: now,
            reduceMotion: false
        ) else { return }
        let motion = MessageSendLanding.motion(isLocalSend: isLocalSend(arrival), reduceMotion: reduceMotion)
        guard motion != .none else { return }
        pending = (item: arrival, armedAt: now, motion: motion, site: site)
    }

    /// Joue l'arrivée armée sur SA cellule, une fois ; une réalisation hors de
    /// `MessageArrivalMotion.displayWindow` la laisse tomber.
    ///
    /// **Les rangées déjà là l'ESCORTENT** (#24827) : la pose sans animation les
    /// pousse d'un coup de la hauteur du nouveau message, pendant que lui se
    /// fond à sa place — le fil sautait, et le message ne se « rangeait » pas
    /// dans son bloc. Chaque voisine repart donc de son ANCIENNE place et
    /// glisse jusqu'à la nouvelle, sur la même durée et la même courbe que
    /// l'entrée. L'animation est ADDITIVE sur la seule translation : une pose
    /// de layout en plein vol ne la coupe pas, et elle ne touche ni la hauteur
    /// ni l'offset.
    ///
    /// **La course est la hauteur FINALE de l'arrivée** (#25132) : `estimate` est
    /// la hauteur que le layout suppose avant la mesure, `viewportHeight` celle
    /// de la fenêtre du fil (`MessageArrivalMotion.escortShift`).
    mutating func play(on cell: UICollectionViewCell, item: MessageListItem?,
                       escorting neighbors: [UICollectionViewCell] = [],
                       estimate: CGFloat = 0, viewportHeight: CGFloat = 0, now: Date = Date()) {
        guard let armed = pending, item == armed.item else { return }
        pending = nil
        guard MessageArrivalMotion.playsOnDisplay(armedAt: armed.armedAt, now: now) else { return }
        cell.layer.add(Self.entry(armed.motion, rowSize: cell.bounds.size, site: armed.site, viewportHeight: viewportHeight),
                       forKey: Self.animationKey)
        let escorted = armed.motion == .fade ? [] : neighbors.filter { $0 !== cell }
        guard !escorted.isEmpty else { return }
        let shift = MessageArrivalMotion.escortShift(
            displayedHeight: cell.bounds.height,
            estimatedHeight: estimate,
            viewportHeight: viewportHeight,
            fittedHeight: { Self.fittedHeight(of: cell) }
        )
        guard shift > 0 else { return }
        escorted.forEach { $0.layer.add(Self.escort(shift: shift), forKey: Self.escortKey) }
    }

    /// La hauteur que le contenu de la cellule demande à SA largeur — la mesure
    /// qu'UIKit prend pour le self-sizing, lue sur la cellule réelle : ni jumelle
    /// hors écran, ni cache à périmer quand la largeur ou le mode change.
    private static func fittedHeight(of cell: UICollectionViewCell) -> CGFloat {
        let width = cell.bounds.width
        guard width > 0 else { return 0 }
        return cell.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
    }

    /// Le fil est renversé : une voisine qu'on vient de pousser VERS LE HAUT de
    /// l'écran repart de `-shift` dans son repère, c'est-à-dire de sa place d'avant.
    private static func escort(shift: CGFloat) -> CAAnimation {
        let slide = CABasicAnimation(keyPath: "transform.translation.y")
        slide.fromValue = -shift
        slide.toValue = 0
        slide.isAdditive = true
        slide.duration = MessageArrivalMotion.duration
        let points = MessageArrivalMotion.timingControlPoints
        slide.timingFunction = CAMediaTimingFunction(controlPoints: points[0], points[1], points[2], points[3])
        slide.fillMode = .backwards
        return slide
    }

    private static func entry(
        _ motion: MessageSendLanding.Motion,
        rowSize: CGSize,
        site: MessageSendLanding.Site,
        viewportHeight: CGFloat
    ) -> CAAnimation {
        switch motion {
        case .fade:
            return timed([fade()])
        case .flight:
            return flight(MessageSendLanding.launch(rowSize: rowSize, site: site, viewportHeight: viewportHeight))
        case .entrance, .none:
            return entrance()
        }
    }

    private static func flight(_ launch: MessageSendLanding.Launch) -> CAAnimation {
        let start = CATransform3DConcat(
            CATransform3DMakeScale(launch.scale, launch.scale, 1),
            CATransform3DMakeTranslation(launch.dx, -launch.drop, 0)
        )
        let reveal = CAKeyframeAnimation(keyPath: "opacity")
        reveal.values = [0.0, 1.0, 1.0]
        reveal.keyTimes = [0, NSNumber(value: MessageSendLanding.fadeShare), 1]
        let lift = CABasicAnimation(keyPath: "transform")
        lift.fromValue = NSValue(caTransform3D: start)
        lift.toValue = NSValue(caTransform3D: CATransform3DIdentity)
        return timed([reveal, lift])
    }

    private static func fade() -> CAAnimation {
        let animation = CABasicAnimation(keyPath: "opacity")
        animation.fromValue = 0.0
        animation.toValue = 1.0
        return animation
    }

    private static func timed(_ animations: [CAAnimation]) -> CAAnimation {
        let group = CAAnimationGroup()
        group.animations = animations
        group.duration = MessageArrivalMotion.duration
        let points = MessageArrivalMotion.timingControlPoints
        group.timingFunction = CAMediaTimingFunction(controlPoints: points[0], points[1], points[2], points[3])
        group.fillMode = .backwards
        return group
    }

    /// Le fil est renversé (`scaleY: -1`) : un décalage NÉGATIF dans son repère
    /// place la cellule plus BAS à l'écran, d'où elle monte.
    private static func entrance() -> CAAnimation {
        let start = CATransform3DConcat(
            CATransform3DMakeScale(MessageArrivalMotion.startScale, MessageArrivalMotion.startScale, 1),
            CATransform3DMakeTranslation(0, -MessageArrivalMotion.rise, 0)
        )
        let lift = CABasicAnimation(keyPath: "transform")
        lift.fromValue = NSValue(caTransform3D: start)
        lift.toValue = NSValue(caTransform3D: CATransform3DIdentity)
        return timed([fade(), lift])
    }
}

extension MessageSendLanding.Site {

    @MainActor
    init(senderId: String, list: UIScrollView, usesFlatRow: Bool) {
        self.init(
            senderId: senderId,
            composerHeight: list.contentInset.top,
            edge: MessageSendLanding.edge(
                usesFlatRow: usesFlatRow,
                isRightToLeft: list.effectiveUserInterfaceLayoutDirection == .rightToLeft
            )
        )
    }
}
