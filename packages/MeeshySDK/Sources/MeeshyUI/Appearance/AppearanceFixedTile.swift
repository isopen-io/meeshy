import SwiftUI
import UIKit

// MARK: - Une tuile répétée, FIXE (#10631, #25917)
//
// La tuile rendue une fois (`AppearanceTileRenderer`) répétée par SwiftUI sur
// tout le cadre : le motif d'un fond qui ne dérive pas, une couche de
// profondeur tournée ou à dérive nulle, et toutes sous « Réduire les
// animations ». Une rotation découvre des coins : la couche est agrandie de la
// diagonale, puis rognée.

struct AppearanceFixedTile: View {
    let image: UIImage
    let rotation: Double

    var body: some View {
        GeometryReader { geo in
            let spread = rotation == 0 ? 1 : 1.5
            Image(uiImage: image)
                .resizable(resizingMode: .tile)
                .frame(width: geo.size.width * spread, height: geo.size.height * spread)
                .rotationEffect(.degrees(rotation))
                .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
        .clipped()
    }
}
