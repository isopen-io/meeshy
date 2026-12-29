import Foundation
import UIKit
import MeeshySDK

// MARK: - Les liens (#25072)

/// **Un lien se lit par son titre et son hôte, il s'ouvre par son adresse.**
/// L'adresse (`SceneLink.urlSlot`) ne se dessine jamais : une URL entière sur
/// la scène serait illisible, et un hôte dit déjà où l'on va.
@MainActor
enum LinkStickerTemplates: StickerTemplateFamilyDrawing {
    static let family: StickerTemplateFamily = .link
    static let drawers: [StickerTemplateDrawer] = [
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkCard,
            name: { String(localized: "sticker.template.link.card", defaultValue: "Carte de lien", bundle: .module) },
            measure: { s, m in Self.cardSize(slots: s, metrics: m) },
            draw: { s, m, échelle in Self.cardImage(slots: s, metrics: m, screenScale: échelle) }),
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkPill,
            name: { String(localized: "sticker.template.link.pill", defaultValue: "Pastille de lien", bundle: .module) },
            measure: { s, m in Self.pillSize(slots: s, metrics: m) },
            draw: { s, m, échelle in Self.pillImage(slots: s, metrics: m, screenScale: échelle) }),
    ] + LinkStickerStyles.drawers

    static let titleLimit = 48

    static func host(_ slots: [String: String]) -> String {
        slots[SceneLink.hostSlot] ?? ""
    }

    /// Le titre de la page, borné : un titre de cent caractères ferait une carte
    /// plus large que la scène.
    static func title(_ slots: [String: String]) -> String {
        let titre = slots[SceneLink.titleSlot] ?? ""
        guard titre.count > titleLimit else { return titre }
        return String(titre.prefix(titleLimit - 1)) + "\u{2026}"
    }

    // MARK: - link.card

    private struct CardLayout {
        let titre: String
        let hôte: String
        let policeTitre: UIFont
        let policeHôte: UIFont
        let tuile: CGFloat
        let taille: CGSize
    }

    private static func cardLayout(slots: [String: String], metrics: StickerTemplateMetrics) -> CardLayout {
        let hôte = host(slots)
        let titre = title(slots).isEmpty ? hôte : title(slots)
        let policeTitre = StickerTemplateDrawing.font(size: metrics.fontSize * 0.72, weight: .bold)
        let policeHôte = StickerTemplateDrawing.font(size: metrics.fontSize * 0.5, weight: .medium)
        let tuile = metrics.fontSize * 1.5
        let texte = max(StickerTemplateDrawing.measure(titre, font: policeTitre).width,
                        StickerTemplateDrawing.measure(hôte, font: policeHôte).width)
        let hauteurTexte = policeTitre.lineHeight + metrics.gap * 0.3 + policeHôte.lineHeight
        let taille = CGSize(width: ceil(metrics.horizontalPadding * 2 + tuile + metrics.gap + texte),
                            height: ceil(metrics.verticalPadding * 2 + max(tuile, hauteurTexte)))
        return CardLayout(titre: titre, hôte: hôte, policeTitre: policeTitre, policeHôte: policeHôte,
                          tuile: tuile, taille: taille)
    }

    /// Une publication Meeshy a sa carte à elle (#26806) : même gabarit, même
    /// geste, une taille fixe que tous les lecteurs connaissent d'avance.
    static func cardSize(slots: [String: String], metrics: StickerTemplateMetrics) -> CGSize {
        if SceneContentRef(slots: slots) != nil { return SceneContentCardRenderer.size(side: metrics.fontSize) }
        return cardLayout(slots: slots, metrics: metrics).taille
    }

    /// La carte NEUTRE d'une publication : son type, et rien d'elle. La couche
    /// de scène la remplace par la carte vivante (`StoryStickerLayer`).
    private static func contentImage(_ ref: SceneContentRef, metrics: StickerTemplateMetrics,
                                     screenScale: CGFloat) -> (UIImage?, CGSize) {
        let taille = SceneContentCardRenderer.size(side: metrics.fontSize)
        return StickerTemplateDrawing.rasterize(size: taille, screenScale: screenScale) {
            guard let contexte = UIGraphicsGetCurrentContext() else { return }
            let rapport = taille.width / SceneContentCardRenderer.designSize.width
            contexte.saveGState()
            contexte.scaleBy(x: rapport, y: rapport)
            SceneContentCardRenderer.draw(.neutral(ref), in: contexte)
            contexte.restoreGState()
        }
    }

    static func cardImage(slots: [String: String], metrics: StickerTemplateMetrics,
                          screenScale: CGFloat) -> (UIImage?, CGSize) {
        if let ref = SceneContentRef(slots: slots) {
            return contentImage(ref, metrics: metrics, screenScale: screenScale)
        }
        let l = cardLayout(slots: slots, metrics: metrics)
        let trait = max(1, metrics.fontSize * 0.05)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: trait / 2, dy: trait / 2)
            let fond = UIBezierPath(roundedRect: cadre, cornerRadius: metrics.fontSize * 0.4)
            StickerTemplatePalette.surface.setFill()
            fond.fill()
            StickerTemplatePalette.hairline.setStroke()
            fond.lineWidth = trait
            fond.stroke()

            let tuile = CGRect(x: cadre.minX + metrics.horizontalPadding, y: (l.taille.height - l.tuile) / 2,
                               width: l.tuile, height: l.tuile)
            StickerTemplatePalette.accent.setFill()
            UIBezierPath(roundedRect: tuile, cornerRadius: l.tuile * 0.28).fill()
            StickerTemplateDrawing.drawSymbol("link", in: tuile.insetBy(dx: l.tuile * 0.24, dy: l.tuile * 0.24),
                                              color: StickerTemplatePalette.surface, weight: .bold)

            let x = tuile.maxX + metrics.gap
            let hauteurTexte = l.policeTitre.lineHeight + metrics.gap * 0.3 + l.policeHôte.lineHeight
            let y = (l.taille.height - hauteurTexte) / 2
            StickerTemplateDrawing.draw(l.titre, font: l.policeTitre, color: StickerTemplatePalette.label,
                                        at: CGPoint(x: x, y: y))
            StickerTemplateDrawing.draw(l.hôte, font: l.policeHôte,
                                        color: StickerTemplatePalette.accent,
                                        at: CGPoint(x: x, y: y + l.policeTitre.lineHeight + metrics.gap * 0.3))
        }
    }

    // MARK: - link.pill

    private struct PillLayout {
        let hôte: String
        let police: UIFont
        let glyphe: CGFloat
        let taille: CGSize
    }

    private static func pillLayout(slots: [String: String], metrics: StickerTemplateMetrics) -> PillLayout {
        let hôte = host(slots)
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.7, weight: .semibold)
        let glyphe = metrics.fontSize * 0.7
        let texte = StickerTemplateDrawing.measure(hôte, font: police)
        let hauteur = max(texte.height, glyphe) + metrics.verticalPadding * 1.4
        let taille = CGSize(width: ceil(hauteur / 2 + glyphe + metrics.gap * 0.6 + texte.width + hauteur / 2),
                            height: ceil(hauteur))
        return PillLayout(hôte: hôte, police: police, glyphe: glyphe, taille: taille)
    }

    static func pillSize(slots: [String: String], metrics: StickerTemplateMetrics) -> CGSize {
        pillLayout(slots: slots, metrics: metrics).taille
    }

    static func pillImage(slots: [String: String], metrics: StickerTemplateMetrics,
                          screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = pillLayout(slots: slots, metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let cadre = CGRect(origin: .zero, size: l.taille)
            StickerTemplatePalette.accent.setFill()
            UIBezierPath(roundedRect: cadre, cornerRadius: l.taille.height / 2).fill()
            let glyphe = CGRect(x: l.taille.height / 2, y: (l.taille.height - l.glyphe) / 2,
                                width: l.glyphe, height: l.glyphe)
            StickerTemplateDrawing.drawSymbol("link", in: glyphe, color: StickerTemplatePalette.surface, weight: .bold)
            let texte = StickerTemplateDrawing.measure(l.hôte, font: l.police)
            StickerTemplateDrawing.draw(l.hôte, font: l.police, color: StickerTemplatePalette.surface,
                                        at: CGPoint(x: glyphe.maxX + metrics.gap * 0.6,
                                                    y: (l.taille.height - texte.height) / 2))
        }
    }
}
