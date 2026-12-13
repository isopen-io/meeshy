import Foundation
import UIKit

// MARK: - L'export vectoriel des gabarits (#23144, lot C3)

/// Ce que l'export des gabarits en pack (`StickerTemplateExportTests`) demande
/// au dessin, et RIEN en production : tant qu'aucune capture n'est posée,
/// chaque gabarit se dessine exactement comme avant.
///
/// Une capture posée change deux choses :
///
/// - le dessin va DROIT dans le contexte courant au lieu d'une image bitmap
///   (`StickerTemplateDrawing.rasterize`) : dans une page PDF, il reste
///   vectoriel, et `pdftocairo` en tire un SVG ;
/// - un texte égal à la valeur d'un emplacement (`slotValues`) n'est PAS
///   dessiné : il est relevé comme ZONE — sa boîte, sa police, sa couleur, son
///   alignement — que le client remplira lui-même. Le dessin publié porte le
///   cadre, jamais la valeur de l'expéditeur.
///
/// Les valeurs témoins sont choisies distinctes l'une de l'autre : un texte qui
/// en CONTIENT une sans lui être égal (« à 14:32 ») est relevé comme égaré, et
/// l'export le dit au lieu de graver une heure fixe dans un sticker.
@MainActor
final class StickerTemplateExportCapture {
    // MeeshyUI compile sous isolation MainActor par défaut : la deinit
    // synthétisée y est ISOLÉE et tue xctest au démontage (iOS 18.4+/26,
    // Swift #85663). Garde : MeeshyUIDeinitSourceGuardTests + passe binaire.
    nonisolated deinit {}

    struct Zone: Equatable {
        let slot: String
        let rect: CGRect
        let font: UIFont
        let color: UIColor
        let alignment: NSTextAlignment
        let wrapped: Bool
    }

    let slotValues: [String: String]
    /// Vrai pour la page PDF (le dessin y va droit) ; faux pour le rendu ordinaire SANS les valeurs : la voie
    /// bitmap de l'écran est gardée — `.clear`, `.sourceIn`, ombres compris —, seules les valeurs sont relevées.
    let vector: Bool
    private(set) var zones: [Zone] = []
    private(set) var strays: [String] = []

    init(slotValues: [String: String], vector: Bool = true) {
        self.slotValues = slotValues
        self.vector = vector
    }

    /// La capture en cours ; `nil` hors de l'export, donc en production.
    private(set) static var current: StickerTemplateExportCapture?

    /// Pose la capture le temps de `dessin`, puis la retire — même si le
    /// dessin lève, une capture oubliée changerait tous les dessins suivants.
    static func capturing<T>(_ capture: StickerTemplateExportCapture, _ dessin: () throws -> T) rethrows -> T {
        let précédente = current
        current = capture
        defer { current = précédente }
        return try dessin()
    }

    /// Vrai si `texte` est la valeur d'un emplacement : il est relevé et ne doit pas être dessiné.
    func claims(_ texte: String, in rect: CGRect, attributes: [NSAttributedString.Key: Any],
                alignment: NSTextAlignment, wrapped: Bool) -> Bool {
        let slot = slotValues.first(where: { $0.value == texte || $0.value.uppercased() == texte })?.key
        guard let slot else {
            let capitales = texte.uppercased()
            if slotValues.values.contains(where: { !$0.isEmpty && capitales.contains($0.uppercased()) }) { strays.append(texte) }
            return false
        }
        let font = attributes[.font] as? UIFont ?? UIFont.systemFont(ofSize: UIFont.systemFontSize)
        let color = attributes[.foregroundColor] as? UIColor ?? .black
        zones.append(Zone(slot: slot, rect: rect, font: font, color: color, alignment: alignment, wrapped: wrapped))
        return true
    }
}
