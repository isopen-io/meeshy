import SwiftUI
import UIKit
import MeeshySDK

// MARK: - La couche d'une tuile droite qui DÉRIVE (#24363)
//
// La tuile rendue UNE fois (`AppearanceTileRenderer`, cache borné) est répétée
// par Core Animation (`CAReplicatorLayer` : une seule bitmap, la tuile, jamais
// une image de la taille de l'écran). La course de la source déplace la grille
// par une transformée posée sans animation implicite : le compositeur la bouge,
// rien ne se redessine, aucun body SwiftUI ne se réévalue.

struct AppearanceDriftingTileLayer: UIViewRepresentable {
    let image: UIImage
    let source: AppearanceTileDriftSource
    /// La vitesse rapportée à la course de la source : 1 pour la tuile, `dérive / 0,25` pour une couche.
    var rate: CGFloat = 1

    func makeUIView(context: Context) -> AppearanceDriftingTileView {
        let view = AppearanceDriftingTileView()
        view.show(image)
        view.rate = rate
        view.follow(source)
        return view
    }

    func updateUIView(_ view: AppearanceDriftingTileView, context: Context) {
        view.show(image)
        view.rate = rate
        view.follow(source)
    }

    static func dismantleUIView(_ view: AppearanceDriftingTileView, coordinator: ()) {
        view.follow(nil)
    }
}

final class AppearanceDriftingTileView: UIView {
    private let rows = CAReplicatorLayer()
    private let columns = CAReplicatorLayer()
    private let tile = CALayer()
    private var shown: UIImage?
    private var tileSize: CGSize = .zero
    private var travel: CGFloat = 0
    private weak var source: AppearanceTileDriftSource?

    /// La translation verticale posée sur la grille, dans `(-période, 0]`.
    private(set) var translation: CGFloat = 0
    /// La vitesse de la grille rapportée à la course de la source.
    var rate: CGFloat = 1 {
        didSet {
            guard rate != oldValue else { return }
            drift(travel)
        }
    }
    var columnCount: Int { columns.instanceCount }
    var rowCount: Int { rows.instanceCount }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        clipsToBounds = true
        for sublayer in [rows, columns, tile] {
            sublayer.anchorPoint = .zero
            sublayer.position = .zero
        }
        columns.addSublayer(tile)
        rows.addSublayer(columns)
        layer.addSublayer(rows)
    }

    required init?(coder: NSCoder) { nil }

    nonisolated deinit {}

    func show(_ image: UIImage) {
        guard image !== shown else { return }
        shown = image
        tileSize = image.size
        withoutActions {
            tile.contents = image.cgImage
            tile.contentsScale = image.scale
            tile.bounds = CGRect(origin: .zero, size: tileSize)
        }
        setNeedsLayout()
    }

    /// Change de source : l'ancienne oublie cette couche, la nouvelle lui donne aussitôt sa course.
    func follow(_ next: AppearanceTileDriftSource?) {
        guard next !== source else { return }
        source?.detach(self)
        source = next
        next?.attach(self) { [weak self] travel in
            self?.drift(travel)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let grid = AppearanceTileDrift.replication(tile: tileSize, covering: bounds.size)
        guard grid.across > 0, grid.down > 0 else { return }
        withoutActions {
            columns.instanceCount = grid.across
            columns.instanceTransform = CATransform3DMakeTranslation(tileSize.width, 0, 0)
            columns.bounds = CGRect(x: 0, y: 0, width: tileSize.width * CGFloat(grid.across), height: tileSize.height)
            rows.instanceCount = grid.down
            rows.instanceTransform = CATransform3DMakeTranslation(0, tileSize.height, 0)
            rows.bounds = CGRect(x: 0, y: 0, width: columns.bounds.width, height: tileSize.height * CGFloat(grid.down))
        }
        drift(travel)
    }

    private func drift(_ travel: CGFloat) {
        self.travel = travel
        translation = AppearanceTileDrift.translation(travel: travel * rate, period: tileSize.height)
        let offset = translation
        withoutActions {
            rows.setAffineTransform(CGAffineTransform(translationX: 0, y: offset))
        }
    }

    private func withoutActions(_ body: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        body()
        CATransaction.commit()
    }
}
