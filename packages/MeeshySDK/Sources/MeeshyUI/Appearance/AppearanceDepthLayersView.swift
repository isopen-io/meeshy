import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Les couches de profondeur d'un fond (#25915, #25917)
//
// Les couches, de la plus LOINTAINE à la plus proche, chacune une tuile rendue
// une fois (transparente, plafond @2x, cache borné). Une couche droite suit la
// source de dérive à SA vitesse (`dérive / 0,25` de la course de la tuile) par
// la même couche UIKit que le motif : le compositeur la bouge, aucun body ne se
// réévalue au défilement. Sans source, ou tournée : fixe.

struct AppearanceDepthLayersView: View {
    let design: AppearanceDesign
    let layers: [AppearanceDepthLayer]
    let isDark: Bool
    let accentHex: String
    let drift: AppearanceTileDriftSource?

    @Environment(\.displayScale) private var displayScale

    var body: some View {
        ZStack {
            ForEach(Array(layers.enumerated()), id: \.offset) { _, layer in
                if let image = AppearanceTileRenderer.layerImage(design: design, layer: layer, isDark: isDark, accentHex: accentHex, displayScale: displayScale) {
                    if let drift, AppearanceTileDrift.drifts(layer) {
                        AppearanceDriftingTileLayer(image: image, source: drift, rate: AppearanceTileDrift.relativeRate(ofDrift: layer.drift))
                    } else {
                        AppearanceFixedTile(image: image, rotation: layer.tile.rotation)
                    }
                }
            }
        }
    }
}
