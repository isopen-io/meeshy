import Foundation
import UIKit
import MeeshySDK

// MARK: - La carte de lieu (#25072)

/// **La carte qu'on partage en conversation, posée sur la scène** : un fond de
/// plan, son épingle, puis le nom et le détail du lieu. Le plan est DESSINÉ
/// (rues, îlot, parc), jamais une capture : le moteur de gabarits est
/// synchrone et rend la même image partout, vignette comprise.
extension LocationStickerTemplates {

    private struct CardLayout {
        let nom: String
        let détail: String
        let policeNom: UIFont
        let policeDétail: UIFont
        let plan: CGSize
        let taille: CGSize
    }

    @MainActor
    private static func cardLayout(slots: [String: String], metrics: StickerTemplateMetrics) -> CardLayout {
        let nom = placeName(slots)
        let détail = placeDetail(slots)
        let policeNom = StickerTemplateDrawing.font(size: metrics.fontSize * 0.8, weight: .bold)
        let policeDétail = StickerTemplateDrawing.font(size: metrics.fontSize * 0.52, weight: .medium)
        let largeurNom = StickerTemplateDrawing.measure(nom, font: policeNom).width
        let largeurDétail = détail.isEmpty ? 0 : StickerTemplateDrawing.measure(détail, font: policeDétail).width
        let largeur = max(metrics.fontSize * 5.2, largeurNom, largeurDétail) + metrics.horizontalPadding * 2
        let plan = CGSize(width: largeur, height: metrics.fontSize * 2.6)
        let lignes = policeNom.lineHeight + (détail.isEmpty ? 0 : metrics.gap * 0.3 + policeDétail.lineHeight)
        let taille = CGSize(width: ceil(largeur),
                            height: ceil(plan.height + metrics.verticalPadding * 2 + lignes))
        return CardLayout(nom: nom, détail: détail, policeNom: policeNom, policeDétail: policeDétail,
                          plan: plan, taille: taille)
    }

    @MainActor
    static func cardSize(slots: [String: String], metrics: StickerTemplateMetrics) -> CGSize {
        cardLayout(slots: slots, metrics: metrics).taille
    }

    @MainActor
    static func cardImage(slots: [String: String], metrics: StickerTemplateMetrics,
                          screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = cardLayout(slots: slots, metrics: metrics)
        let trait = max(1, metrics.fontSize * 0.05)
        let rayon = metrics.fontSize * 0.45
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: trait / 2, dy: trait / 2)
            let fond = UIBezierPath(roundedRect: cadre, cornerRadius: rayon)
            StickerTemplatePalette.surface.setFill()
            fond.fill()

            let plan = CGRect(x: cadre.minX, y: cadre.minY, width: cadre.width, height: l.plan.height)
            UIGraphicsGetCurrentContext()?.saveGState()
            fond.addClip()
            Self.drawStreetMap(in: plan, lineWidth: trait)
            UIGraphicsGetCurrentContext()?.restoreGState()

            let épingle = CGRect(x: plan.midX - metrics.fontSize * 0.32, y: plan.midY - metrics.fontSize * 0.78,
                                 width: metrics.fontSize * 0.64, height: metrics.fontSize * 0.92)
            Self.drawCardPin(in: épingle)

            StickerTemplatePalette.hairline.setStroke()
            fond.lineWidth = trait
            fond.stroke()

            let x = cadre.minX + metrics.horizontalPadding
            let y = plan.maxY + metrics.verticalPadding * 0.8
            StickerTemplateDrawing.draw(l.nom, font: l.policeNom, color: StickerTemplatePalette.label,
                                        at: CGPoint(x: x, y: y))
            guard !l.détail.isEmpty else { return }
            StickerTemplateDrawing.draw(l.détail, font: l.policeDétail,
                                        color: StickerTemplatePalette.label.withAlphaComponent(0.62),
                                        at: CGPoint(x: x, y: y + l.policeNom.lineHeight + metrics.gap * 0.3))
        }
    }

    /// Un îlot de verdure, deux avenues qui se croisent, une rue en biais.
    @MainActor
    private static func drawStreetMap(in r: CGRect, lineWidth: CGFloat) {
        StickerTemplatePalette.accent.withAlphaComponent(0.10).setFill()
        UIBezierPath(rect: r).fill()
        StickerTemplatePalette.accent.withAlphaComponent(0.16).setFill()
        UIBezierPath(roundedRect: CGRect(x: r.minX + r.width * 0.62, y: r.minY + r.height * 0.12,
                                         width: r.width * 0.26, height: r.height * 0.34),
                     cornerRadius: lineWidth * 3).fill()
        let rues = UIBezierPath()
        rues.move(to: CGPoint(x: r.minX, y: r.minY + r.height * 0.62))
        rues.addLine(to: CGPoint(x: r.maxX, y: r.minY + r.height * 0.55))
        rues.move(to: CGPoint(x: r.minX + r.width * 0.34, y: r.minY))
        rues.addLine(to: CGPoint(x: r.minX + r.width * 0.42, y: r.maxY))
        rues.move(to: CGPoint(x: r.minX + r.width * 0.05, y: r.minY + r.height * 0.1))
        rues.addLine(to: CGPoint(x: r.minX + r.width * 0.3, y: r.maxY))
        StickerTemplatePalette.surface.setStroke()
        rues.lineWidth = lineWidth * 3.2
        rues.lineCapStyle = .round
        rues.stroke()
        StickerTemplatePalette.hairline.withAlphaComponent(0.55).setStroke()
        rues.lineWidth = lineWidth * 0.8
        rues.stroke()
    }

    /// L'épingle : la goutte RETOURNÉE, pointe en bas sur le lieu, un disque clair au cœur.
    @MainActor
    private static func drawCardPin(in r: CGRect) {
        let goutte = StickerTemplateDrawing.dropPath(in: r)
        goutte.apply(CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: r.minY + r.maxY))
        StickerTemplatePalette.pin.setFill()
        goutte.fill()
        StickerTemplatePalette.surface.setFill()
        UIBezierPath(arcCenter: CGPoint(x: r.midX, y: r.minY + r.height * 0.38),
                     radius: r.width * 0.2,
                     startAngle: 0, endAngle: .pi * 2, clockwise: true).fill()
    }

    static let locationCardDrawers: [StickerTemplateDrawer] = [
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.locationCard,
            name: { String(localized: "sticker.template.location.card", defaultValue: "Carte", bundle: .module) },
            measure: { s, m in Self.cardSize(slots: s, metrics: m) },
            draw: { s, m, échelle in Self.cardImage(slots: s, metrics: m, screenScale: échelle) }),
    ]
}
