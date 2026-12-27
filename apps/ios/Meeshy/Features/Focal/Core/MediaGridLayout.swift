import CoreGraphics
import MeeshySDK

// MARK: - MediaGridCell

/// Une case de la grille : sa position depuis le coin haut-gauche de la grille,
/// et sa taille, en points. Aucun arrondi — la plateforme arrondit au pixel
/// qu'elle peint, jamais avant.
nonisolated struct MediaGridCell: Equatable, Sendable {
    let x: CGFloat
    let y: CGFloat
    let width: CGFloat
    let height: CGFloat

    /// La case d'une grille qui n'a pas de place : rien à dessiner, mais une case.
    static let zero = MediaGridCell(x: 0, y: 0, width: 0, height: 0)
}

// MARK: - MediaGridLayout

/// **LA GRILLE DE MÉDIAS d'une bulle et d'une rangée du Fil** — le miroir iOS
/// de la loi partagée `packages/shared/utils/media-grid.ts` (#25144, décision du
/// porteur : « les grilles de médias suivent les ratios de leurs pièces »).
///
/// L'ancienne géométrie posait des hauteurs FIXES (180 pour deux pièces, 240
/// pour trois et quatre) : un portrait 9:16 y était rogné en paysage, un
/// panorama en carré. Chaque pièce garde désormais le RAPPORT de son média
/// (largeur ÷ hauteur), borné à [0,6 ; 1,8] — au-delà, un média n'est plus une
/// vignette mais une bande — et 4/3 quand il est inconnu :
///
/// - **2 pièces** : une rangée justifiée — hauteur commune `(largeur utile) ÷ (r0 + r1)`,
///   largeurs au prorata des rapports, jamais plus basse que 0,3 × largeur ;
/// - **3 pièces** : un héros à gauche (60 % de la largeur utile) dont la hauteur
///   suit son rapport (au moins 0,55 × largeur), deux cases empilées à droite ;
/// - **4 pièces et plus** : deux rangées justifiées de deux, chacune entre 0,3 et
///   0,5 × largeur. Au-delà de quatre, seules les quatre premières comptent : le
///   « +N » appartient à l'appelant (`hiddenCount(pieces:)`).
///
/// Une pièce seule, aucune, ou une largeur nulle : `nil` — le solo a ses propres
/// lois (`BubbleSoloImageFrame`, `FocalMediaGridLayout.soloVideoSlot`).
///
/// **UNE fonction, deux surfaces** : la bulle (`BubbleStandardLayout+Media`) et
/// la rangée plate (`FocalMediaGridLayout.slots` → `FocalAttachmentBlock`) lisent
/// `make(width:ratios:spacing:)` avec les rapports de `ratios(of:)`. Les cotes
/// ne s'écrivent nulle part ailleurs. Les trois plateformes la rejouent sur les
/// mêmes vecteurs (`fixtures/reading-modes/media-grid.vectors.json`,
/// `MediaGridLayoutVectorTests`) ; toute évolution touche les TROIS miroirs.
///
/// `nonisolated` : loi pure, lisible hors du MainActor (comme `FocalMediaGridLayout`).
nonisolated struct MediaGridLayout: Equatable, Sendable {
    let height: CGFloat
    let cells: [MediaGridCell]

    // MARK: Constantes de la loi

    /// L'interstice entre deux cases.
    static let defaultSpacing: CGFloat = 2
    /// Le rapport d'un média dont les dimensions sont inconnues : celui d'une photo d'appareil.
    static let fallbackRatio: CGFloat = 4.0 / 3.0
    static let minRatio: CGFloat = 0.6
    static let maxRatio: CGFloat = 1.8
    /// Au-delà, les pièces ne se dessinent plus dans la grille.
    static let maxCells = 4

    /// Une rangée n'est jamais plus basse (× largeur) : en dessous, une vignette devient une bande.
    private static let rowMinHeight: CGFloat = 0.3
    private static let heroShare: CGFloat = 0.6
    private static let heroMinHeight: CGFloat = 0.55
    /// Le plafond d'une rangée de quatre pièces (× largeur) : pas une bulle de quatre portraits haute de deux écrans.
    private static let quadRowMaxHeight: CGFloat = 0.5

    // MARK: Le rapport retenu pour une pièce

    /// Celui du média, borné à [`minRatio`, `maxRatio`] ; `fallbackRatio` quand il
    /// est inconnu, nul, négatif ou non fini — l'infini n'est pas « très large », il est inconnu.
    static func retainedRatio(_ ratio: CGFloat?) -> CGFloat {
        guard let ratio, ratio.isFinite, ratio > 0 else { return fallbackRatio }
        return clamp(ratio, minRatio, maxRatio)
    }

    // MARK: La grille

    /// La grille de 2 pièces ou plus, `nil` sinon (une pièce seule, aucune, ou
    /// une largeur nulle : le solo a ses propres lois). `ratios` porte UN rapport
    /// par pièce, dans l'ordre (`nil` = inconnu) ; seules les quatre premières comptent.
    static func make(width: CGFloat, ratios: [CGFloat?], spacing: CGFloat = defaultSpacing) -> MediaGridLayout? {
        guard width > 0, ratios.count >= 2 else { return nil }
        let kept = ratios.prefix(maxCells).map { retainedRatio($0) }
        switch kept.count {
        case 2: return pair(kept, width: width, spacing: spacing)
        case 3: return hero(kept, width: width, spacing: spacing)
        default: return quad(kept, width: width, spacing: spacing)
        }
    }

    /// Le nombre de pièces qui ne se dessinent pas : le « +N » de la dernière case.
    static func hiddenCount(pieces: Int) -> Int {
        max(0, pieces - maxCells)
    }

    // MARK: Le pont depuis les pièces jointes

    /// Le rapport déclaré de chaque pièce (largeur ÷ hauteur), dans l'ordre, TOUTES
    /// les pièces (le nombre de pièces dit le « +N ») ; `nil` quand la taille est
    /// inconnue, nulle ou négative — c'est la loi qui lui donne 4/3.
    static func ratios(of attachments: [MessageAttachment]) -> [CGFloat?] {
        attachments.map { attachment -> CGFloat? in
            guard let width = attachment.width, let height = attachment.height, width > 0, height > 0 else { return nil }
            return CGFloat(width) / CGFloat(height)
        }
    }

    // MARK: Les trois dispositions

    private static func clamp(_ value: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat {
        min(max(value, low), high)
    }

    /// Deux pièces sur une rangée : hauteur commune, largeurs au prorata des rapports.
    private static func justifiedRow(
        _ first: CGFloat,
        _ second: CGFloat,
        width: CGFloat,
        spacing: CGFloat,
        minHeight: CGFloat,
        maxHeight: CGFloat
    ) -> (height: CGFloat, first: CGFloat, second: CGFloat) {
        let usable = width - spacing
        let firstWidth = usable * first / (first + second)
        let height = clamp(usable / (first + second), minHeight * width, maxHeight * width)
        return (height, firstWidth, usable - firstWidth)
    }

    private static func pair(_ ratios: [CGFloat], width: CGFloat, spacing: CGFloat) -> MediaGridLayout {
        let row = justifiedRow(ratios[0], ratios[1], width: width, spacing: spacing,
                               minHeight: rowMinHeight, maxHeight: .infinity)
        return MediaGridLayout(height: row.height, cells: [
            MediaGridCell(x: 0, y: 0, width: row.first, height: row.height),
            MediaGridCell(x: row.first + spacing, y: 0, width: row.second, height: row.height)
        ])
    }

    private static func hero(_ ratios: [CGFloat], width: CGFloat, spacing: CGFloat) -> MediaGridLayout {
        let usable = width - spacing
        let heroWidth = usable * heroShare
        let height = max(heroWidth / ratios[0], heroMinHeight * width)
        let cellHeight = (height - spacing) / 2
        let columnX = heroWidth + spacing
        return MediaGridLayout(height: height, cells: [
            MediaGridCell(x: 0, y: 0, width: heroWidth, height: height),
            MediaGridCell(x: columnX, y: 0, width: usable - heroWidth, height: cellHeight),
            MediaGridCell(x: columnX, y: cellHeight + spacing, width: usable - heroWidth, height: cellHeight)
        ])
    }

    private static func quad(_ ratios: [CGFloat], width: CGFloat, spacing: CGFloat) -> MediaGridLayout {
        let top = justifiedRow(ratios[0], ratios[1], width: width, spacing: spacing,
                               minHeight: rowMinHeight, maxHeight: quadRowMaxHeight)
        let bottom = justifiedRow(ratios[2], ratios[3], width: width, spacing: spacing,
                                  minHeight: rowMinHeight, maxHeight: quadRowMaxHeight)
        let bottomY = top.height + spacing
        return MediaGridLayout(height: bottomY + bottom.height, cells: [
            MediaGridCell(x: 0, y: 0, width: top.first, height: top.height),
            MediaGridCell(x: top.first + spacing, y: 0, width: top.second, height: top.height),
            MediaGridCell(x: 0, y: bottomY, width: bottom.first, height: bottom.height),
            MediaGridCell(x: bottom.first + spacing, y: bottomY, width: bottom.second, height: bottom.height)
        ])
    }
}
