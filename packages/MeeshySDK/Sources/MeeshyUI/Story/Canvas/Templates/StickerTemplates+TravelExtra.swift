import Foundation
import UIKit
import MeeshySDK

// MARK: - Les cartouches de VOYAGE à légende : le billet à encoches et le panneau fléché (#4820)

/// Suite de `StickerTemplates+Travel` : ces dessins sont déplacés tels quels
/// pour tenir le budget de taille d'un fichier ; le registre `drawers` et le
/// socle partagé restent dans le fichier d'origine.
extension TravelStickerTemplates {
    // MARK: - travel.boardingPass — le billet à encoches

    @MainActor
    static var travelBoardingPassCaption: String {
        String(localized: "sticker.template.travel.boardingPass",
               defaultValue: "Embarquement", bundle: .module)
    }

    struct TravelTicketLayout {
        let légende: String
        let police: UIFont
        let tailleTexte: CGSize
        let talon: CGFloat
        let taille: CGSize
    }

    @MainActor
    static func travelTicketLayout(metrics: StickerTemplateMetrics) -> TravelTicketLayout {
        let légende = travelBoardingPassCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.62, weight: .heavy)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        let talon = ceil(metrics.fontSize * 1.7)
        let taille = CGSize(
            width: ceil(metrics.horizontalPadding * 2 + tailleTexte.width + metrics.gap + talon),
            height: ceil(metrics.verticalPadding * 2
                         + max(tailleTexte.height + metrics.fontSize * 0.55, metrics.fontSize * 1.5)))
        return TravelTicketLayout(légende: légende, police: police, tailleTexte: tailleTexte,
                                  talon: talon, taille: taille)
    }

    @MainActor
    static func travelBoardingPassImage(metrics: StickerTemplateMetrics,
                                                screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = travelTicketLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1.5, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord * 1.5, dy: bord * 1.5)
            let perforation = cadre.maxX - l.talon
            let billet = Self.travelTicketPath(in: cadre, notch: metrics.fontSize * 0.24,
                                               at: perforation, corner: cadre.height * 0.24)
            StickerTemplateDrawing.fillWithOutline(billet,
                                                   gradientFrom: StickerTemplatePalette.sky,
                                                   to: StickerTemplatePalette.accent,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.surface,
                                                   width: bord)
            // Des TIRETS, jamais un trait plein : c'est la perforation qui
            // fait lire « billet » plutôt que « carte ».
            let tiret = metrics.fontSize * 0.17
            StickerTemplatePalette.surface.withAlphaComponent(0.75).setFill()
            var y = cadre.minY + tiret
            while y < cadre.maxY - tiret {
                UIBezierPath(roundedRect: CGRect(x: perforation - bord * 0.6, y: y,
                                                 width: bord * 1.2, height: tiret),
                             cornerRadius: bord * 0.6).fill()
                y += tiret * 1.9
            }
            let origineTexte = CGPoint(x: cadre.minX + metrics.horizontalPadding,
                                       y: cadre.midY - l.tailleTexte.height / 2
                                          - metrics.fontSize * 0.14)
            StickerTemplateDrawing.draw(l.légende, font: l.police,
                                        color: StickerTemplatePalette.surface, at: origineTexte)
            StickerTemplatePalette.surface.withAlphaComponent(0.55).setFill()
            UIBezierPath(roundedRect: CGRect(x: origineTexte.x,
                                             y: origineTexte.y + l.tailleTexte.height
                                                + metrics.fontSize * 0.12,
                                             width: l.tailleTexte.width * 0.62,
                                             height: max(1, bord * 0.7)),
                         cornerRadius: bord * 0.35).fill()
            // Le talon porte l'avion, incliné comme au décollage.
            let centreTalon = CGPoint(x: perforation + l.talon / 2, y: cadre.midY)
            let côté = min(l.talon * 0.66, cadre.height * 0.66)
            let avion = Self.travelPlanePath(in: CGRect(x: centreTalon.x - côté / 2,
                                                        y: centreTalon.y - côté / 2,
                                                        width: côté, height: côté))
            Self.travelRotate(avion, by: 0.55, around: centreTalon)
            StickerTemplatePalette.warmBulb.setFill()
            avion.fill()
        }
    }

    // MARK: - travel.onMyWay — le panneau fléché

    @MainActor
    static var travelOnMyWayCaption: String {
        String(localized: "sticker.template.travel.onMyWay",
               defaultValue: "En route", bundle: .module)
    }

    struct TravelSignLayout {
        let légende: String
        let police: UIFont
        let tailleTexte: CGSize
        let plaque: CGRect
        let pointe: CGFloat
        let rivets: CGFloat
        let taille: CGSize
    }

    @MainActor
    static func travelSignLayout(metrics: StickerTemplateMetrics) -> TravelSignLayout {
        let légende = travelOnMyWayCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.72, weight: .heavy)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        let pointe = ceil(metrics.fontSize * 0.85)
        let rivets = ceil(metrics.fontSize * 0.50)
        let largeur = ceil(metrics.horizontalPadding * 2 + rivets + metrics.gap
                           + tailleTexte.width + pointe)
        let hauteurPlaque = ceil(tailleTexte.height + metrics.verticalPadding * 1.7)
        let taille = CGSize(width: largeur, height: ceil(hauteurPlaque + metrics.fontSize * 1.0))
        return TravelSignLayout(légende: légende, police: police, tailleTexte: tailleTexte,
                                plaque: CGRect(x: 0, y: 0, width: largeur, height: hauteurPlaque),
                                pointe: pointe, rivets: rivets, taille: taille)
    }

    @MainActor
    static func travelSignImage(metrics: StickerTemplateMetrics,
                                        screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = travelSignLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1.5, metrics.fontSize * 0.06)
            let plaque = l.plaque.insetBy(dx: bord * 1.5, dy: bord * 1.5)
            // Le poteau d'abord : la plaque le coiffe, et la jonction se voit
            // moins qu'un poteau collé sous un bord déjà tracé.
            let poteau = UIBezierPath(roundedRect: CGRect(x: plaque.minX + metrics.fontSize * 0.75,
                                                          y: plaque.midY,
                                                          width: metrics.fontSize * 0.26,
                                                          height: l.taille.height - plaque.midY
                                                                  - bord * 1.5),
                                      cornerRadius: metrics.fontSize * 0.10)
            StickerTemplateDrawing.fillWithOutline(poteau,
                                                   fill: StickerTemplatePalette.neutral,
                                                   outline: StickerTemplatePalette.surface,
                                                   width: bord * 0.7)
            let c = plaque.height * 0.26
            let flèche = UIBezierPath()
            flèche.move(to: CGPoint(x: plaque.minX + c, y: plaque.minY))
            flèche.addLine(to: CGPoint(x: plaque.maxX - l.pointe, y: plaque.minY))
            flèche.addLine(to: CGPoint(x: plaque.maxX, y: plaque.midY))
            flèche.addLine(to: CGPoint(x: plaque.maxX - l.pointe, y: plaque.maxY))
            flèche.addLine(to: CGPoint(x: plaque.minX + c, y: plaque.maxY))
            flèche.addQuadCurve(to: CGPoint(x: plaque.minX, y: plaque.maxY - c),
                                controlPoint: CGPoint(x: plaque.minX, y: plaque.maxY))
            flèche.addLine(to: CGPoint(x: plaque.minX, y: plaque.minY + c))
            flèche.addQuadCurve(to: CGPoint(x: plaque.minX + c, y: plaque.minY),
                                controlPoint: CGPoint(x: plaque.minX, y: plaque.minY))
            flèche.close()
            StickerTemplateDrawing.fillWithOutline(flèche,
                                                   gradientFrom: StickerTemplatePalette.leaf,
                                                   to: StickerTemplatePalette.accent,
                                                   in: plaque,
                                                   outline: StickerTemplatePalette.surface,
                                                   width: bord)
            StickerTemplatePalette.surface.withAlphaComponent(0.85).setFill()
            let rivet = l.rivets * 0.30
            for y in [CGFloat(0.34), CGFloat(0.66)] {
                Self.travelDisc(center: CGPoint(x: plaque.minX + metrics.horizontalPadding
                                                   + l.rivets / 2,
                                                y: plaque.minY + plaque.height * y),
                                radius: rivet).fill()
            }
            StickerTemplateDrawing.draw(
                l.légende, font: l.police, color: StickerTemplatePalette.surface,
                at: CGPoint(x: plaque.minX + metrics.horizontalPadding + l.rivets + metrics.gap,
                            y: plaque.midY - l.tailleTexte.height / 2))
        }
    }
}
