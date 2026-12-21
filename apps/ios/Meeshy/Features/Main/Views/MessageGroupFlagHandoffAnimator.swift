import UIKit

/// #25179 — le CÂBLAGE de `MessageGroupFlagHandoff` sur les cellules du fil.
///
/// Avant la pose, l'image de l'ancien porteur est gardée sur SA cellule, collée
/// à sa tête ; après la pose, elle s'efface pendant que les rangées décalées
/// glissent de leur ancienne place. Les animations sont ADDITIVES sur la seule
/// translation de la couche de la cellule, comme l'escorte de l'arrivée : elles
/// se composent avec elle et ne touchent ni la hauteur ni l'offset.
struct MessageGroupFlagHandoffAnimator {

    static let slideKey = "meeshy.groupFlagHandoff.slide"
    /// Au-delà, la mémoire des porteurs repart de zéro : seules les rangées reconfigurées depuis comptent.
    static let memoryCeiling = 2_000

    typealias VisibleRow = (key: String, cell: UICollectionViewCell)

    private var carried: [String: Bool] = [:]
    private var pending: (before: [MessageGroupFlagHandoff.Row], ghosts: [String: UIView])?

    var isArmed: Bool { pending != nil }

    /// Ce que la rangée vient de recevoir à sa configuration.
    mutating func note(localId: String, carriesFlags: Bool) -> Bool {
        if carried.count >= Self.memoryCeiling { carried.removeAll(keepingCapacity: true) }
        carried[localId] = carriesFlags
        return carriesFlags
    }

    /// `rows` : les rangées visibles, la plus récente d'abord. `stillCarries`
    /// lit le porteur sur l'état que la pose va montrer.
    mutating func prepare(rows: [VisibleRow], stillCarries: (String) -> Bool) {
        discard()
        let carried = self.carried
        let before = rows.map { Self.row($0, carried: carried) }
        let departing = MessageGroupFlagHandoff.departing(watching: before, stillCarries: stillCarries)
        guard !departing.isEmpty else { return }
        let ghosts = rows.filter { departing.contains($0.key) }.reduce(into: [String: UIView]()) { ghosts, entry in
            let ghost = entry.cell.snapshotView(afterScreenUpdates: false) ?? Self.renderedImage(of: entry.cell)
            ghost.frame = entry.cell.bounds
            ghost.autoresizingMask = [.flexibleTopMargin, .flexibleWidth]
            ghost.isUserInteractionEnabled = false
            ghost.layer.zPosition = 1
            entry.cell.addSubview(ghost)
            ghosts[entry.key] = ghost
        }
        pending = (before: before, ghosts: ghosts)
    }

    mutating func finish(rows: [VisibleRow], reduceMotion: Bool) {
        guard let armed = pending else { return }
        pending = nil
        let carried = self.carried
        let after = rows.map { Self.fittedRow($0, carried: carried, before: armed.before) }
        let plan = MessageGroupFlagHandoff.plan(before: armed.before, after: after, reduceMotion: reduceMotion)
        let fading = Set(plan?.departing ?? [])
        armed.ghosts.forEach { key, ghost in
            guard fading.contains(key) else { return ghost.removeFromSuperview() }
            UIView.animate(
                withDuration: MessageArrivalMotion.duration * MessageGroupFlagHandoff.fadeShare,
                delay: 0,
                options: [.curveEaseOut, .beginFromCurrentState],
                animations: { ghost.alpha = 0 },
                completion: { _ in ghost.removeFromSuperview() }
            )
        }
        guard let plan else { return }
        rows.forEach { entry in
            guard let start = plan.slides[entry.key] else { return }
            entry.cell.layer.add(Self.slide(from: start), forKey: Self.slideKey)
        }
    }

    private mutating func discard() {
        pending?.ghosts.values.forEach { $0.removeFromSuperview() }
        pending = nil
    }

    private static func row(_ entry: VisibleRow, carried: [String: Bool]) -> MessageGroupFlagHandoff.Row {
        MessageGroupFlagHandoff.Row(key: entry.key, carriesFlags: carried[entry.key] ?? false, height: entry.cell.bounds.height)
    }

    /// Après la pose, une rangée dont le porteur a changé peut encore porter sa
    /// hauteur d'avant : sa mesure fait foi.
    private static func fittedRow(
        _ entry: VisibleRow,
        carried: [String: Bool],
        before: [MessageGroupFlagHandoff.Row]
    ) -> MessageGroupFlagHandoff.Row {
        let displayed = row(entry, carried: carried)
        let width = entry.cell.bounds.width
        guard let was = before.first(where: { $0.key == entry.key }),
              was.carriesFlags != displayed.carriesFlags,
              abs(was.height - displayed.height) <= MessageGroupFlagHandoff.tolerance,
              width > 0 else { return displayed }
        let fitted = entry.cell.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
        guard fitted.isFinite, fitted > 0 else { return displayed }
        return MessageGroupFlagHandoff.Row(key: displayed.key, carriesFlags: displayed.carriesFlags, height: fitted)
    }

    /// Hors fenêtre, le système ne rend aucun instantané : la couche se peint elle-même.
    private static func renderedImage(of cell: UICollectionViewCell) -> UIView {
        let image = UIGraphicsImageRenderer(bounds: cell.bounds).image { cell.layer.render(in: $0.cgContext) }
        return UIImageView(image: image)
    }

    private static func slide(from start: CGFloat) -> CAAnimation {
        let slide = CABasicAnimation(keyPath: "transform.translation.y")
        slide.fromValue = start
        slide.toValue = 0
        slide.isAdditive = true
        slide.duration = MessageArrivalMotion.duration
        let points = MessageArrivalMotion.timingControlPoints
        slide.timingFunction = CAMediaTimingFunction(controlPoints: points[0], points[1], points[2], points[3])
        slide.fillMode = .backwards
        return slide
    }
}
