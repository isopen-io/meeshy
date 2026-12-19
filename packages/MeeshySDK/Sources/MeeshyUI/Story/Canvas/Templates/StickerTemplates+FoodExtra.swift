import Foundation
import UIKit
import MeeshySDK

// MARK: - Les cartouches de NOURRITURE à mot : la carte du petit-déjeuner, l'éclat « Miam » et l'assiette « Bon appétit » (#4820)

/// Suite de `StickerTemplates+Food` : ces dessins sont déplacés tels quels
/// pour tenir le budget de taille d'un fichier ; le registre `drawers` et le
/// socle partagé restent dans le fichier d'origine.
extension FoodStickerTemplates {
    // MARK: - food.croissant — la carte du petit-déjeuner

    @MainActor
    private static var foodCroissantCaption: String {
        String(localized: "sticker.template.food.croissant.caption",
               defaultValue: "Petit-déj", bundle: .module)
    }

    @MainActor
    static func foodCroissantLayout(metrics: StickerTemplateMetrics) -> FoodStackLayout {
        let légende = foodCroissantCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.66, weight: .heavy)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        let taille = CGSize(
            width: ceil(max(metrics.fontSize * 3.2,
                            tailleTexte.width + metrics.horizontalPadding * 2)),
            height: ceil(metrics.fontSize * 1.9 + tailleTexte.height + metrics.verticalPadding * 1.6))
        return FoodStackLayout(légende: légende, police: police, tailleTexte: tailleTexte,
                               taille: taille)
    }

    /// Un croissant : UN arc épais, tracé deux fois — une fois large pour le
    /// liseré, une fois au corps pour la pâte. Deux tracés concentriques
    /// dériveraient l'un de l'autre dès que l'épaisseur change.
    @MainActor
    private static func foodCroissant(in r: CGRect, bord: CGFloat) {
        let centre = CGPoint(x: r.midX, y: r.maxY - r.height * 0.06)
        let rayon = min(r.width * 0.38, r.height * 0.60)
        let épaisseur = rayon * 0.62
        let corps = UIBezierPath(arcCenter: centre, radius: rayon,
                                 startAngle: CGFloat.pi * 1.10, endAngle: CGFloat.pi * 1.90,
                                 clockwise: true)
        corps.lineCapStyle = .round
        corps.lineWidth = épaisseur + bord * 2
        StickerTemplatePalette.pin.setStroke()
        corps.stroke()
        corps.lineWidth = épaisseur
        StickerTemplatePalette.warmBulb.setStroke()
        corps.stroke()
        // Les feuilletages : trois traits radiaux qui font la viennoiserie.
        let plis = UIBezierPath()
        for index in 0..<3 {
            let angle = CGFloat.pi * 1.28 + CGFloat(index) * CGFloat.pi * 0.17
            plis.move(to: CGPoint(x: centre.x + cos(angle) * (rayon - épaisseur * 0.34),
                                  y: centre.y + sin(angle) * (rayon - épaisseur * 0.34)))
            plis.addLine(to: CGPoint(x: centre.x + cos(angle) * (rayon + épaisseur * 0.34),
                                     y: centre.y + sin(angle) * (rayon + épaisseur * 0.34)))
        }
        plis.lineWidth = max(1, bord * 0.6)
        plis.lineCapStyle = .round
        StickerTemplatePalette.pin.withAlphaComponent(0.7).setStroke()
        plis.stroke()
    }

    @MainActor
    static func foodCroissantImage(metrics: StickerTemplateMetrics,
                                           screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = foodCroissantLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord, dy: bord)
            // La seule carte CLAIRE de la famille : le matin est clair, et une
            // viennoiserie ambre disparaîtrait sur un fond ambre.
            let carte = UIBezierPath(roundedRect: cadre, cornerRadius: metrics.fontSize * 0.42)
            StickerTemplateDrawing.fillWithOutline(carte,
                                                   gradientFrom: StickerTemplatePalette.surface,
                                                   to: StickerTemplatePalette.indigoLight,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.lilac,
                                                   width: bord)
            Self.foodCroissant(in: CGRect(x: cadre.minX, y: cadre.minY + metrics.verticalPadding * 0.5,
                                          width: cadre.width, height: metrics.fontSize * 1.5),
                               bord: bord)
            StickerTemplateDrawing.draw(
                l.légende, font: l.police, color: StickerTemplatePalette.label,
                at: CGPoint(x: cadre.midX - l.tailleTexte.width / 2,
                            y: cadre.maxY - metrics.verticalPadding * 0.8 - l.tailleTexte.height))
        }
    }

    // MARK: - food.yum — le mot dans l'éclat

    @MainActor
    static var foodYumCaption: String {
        String(localized: "sticker.template.food.yum", defaultValue: "Miam", bundle: .module)
    }

    @MainActor
    static func foodYumLayout(metrics: StickerTemplateMetrics) -> FoodStackLayout {
        let légende = foodYumCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.86, weight: .black)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        // Les pointes de l'éclat mangent la marge : sans ce supplément, le mot
        // sortirait par les creux.
        let taille = CGSize(
            width: ceil(tailleTexte.width + metrics.horizontalPadding * 3.0),
            height: ceil(max(tailleTexte.height + metrics.verticalPadding * 3.4,
                             metrics.fontSize * 2.2)))
        return FoodStackLayout(légende: légende, police: police, tailleTexte: tailleTexte,
                               taille: taille)
    }

    @MainActor
    static func foodYumImage(metrics: StickerTemplateMetrics,
                                     screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = foodYumLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord, dy: bord)
            let éclat = Self.foodBurstPath(in: cadre, points: 14, innerRatio: 0.80)
            StickerTemplateDrawing.fillWithOutline(éclat,
                                                   gradientFrom: StickerTemplatePalette.warmBulb,
                                                   to: StickerTemplatePalette.pin,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.surface,
                                                   width: bord)
            // Un second éclat rentré, en trait fin : c'est lui qui donne au
            // « Miam » son air de bulle de bande dessinée.
            let intérieur = Self.foodBurstPath(in: cadre.insetBy(dx: cadre.width * 0.09,
                                                                 dy: cadre.height * 0.11),
                                               points: 14, innerRatio: 0.82)
            Self.foodOutline(intérieur, width: max(1, bord * 0.5),
                             color: StickerTemplatePalette.surface.withAlphaComponent(0.75))
            StickerTemplateDrawing.drawCentered(l.légende, font: l.police,
                                                color: StickerTemplatePalette.label, in: cadre)
        }
    }

    // MARK: - food.bonAppetit — l'assiette ovale

    @MainActor
    static var foodBonAppetitCaption: String {
        String(localized: "sticker.template.food.bonAppetit",
               defaultValue: "Bon appétit", bundle: .module)
    }

    @MainActor
    static func foodBonAppetitLayout(metrics: StickerTemplateMetrics) -> FoodStackLayout {
        let légende = foodBonAppetitCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.62, weight: .heavy)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        // Un ovale rétrécit vers ses bords : le mot n'y tient que si la marge
        // horizontale vaut une fois et demie celle d'un cartouche droit.
        let taille = CGSize(
            width: ceil(max(metrics.fontSize * 3.6,
                            tailleTexte.width + metrics.horizontalPadding * 3.4)),
            height: ceil(metrics.fontSize * 1.5 + tailleTexte.height + metrics.verticalPadding * 3.2))
        return FoodStackLayout(légende: légende, police: police, tailleTexte: tailleTexte,
                               taille: taille)
    }

    /// Une fourchette et un couteau tracés à la main : trois dents et un
    /// manche d'un côté, une lame effilée de l'autre.
    @MainActor
    private static func foodCutlery(in r: CGRect, color couleur: UIColor) {
        let l = r.width, h = r.height
        let xFourchette = r.minX + l * 0.28
        let fourchette = StickerTemplateDrawing.pillPath(
            in: CGRect(x: xFourchette - l * 0.045, y: r.minY + h * 0.30,
                       width: l * 0.09, height: h * 0.70))
        for rang in -1...1 {
            fourchette.append(StickerTemplateDrawing.pillPath(
                in: CGRect(x: xFourchette + CGFloat(rang) * l * 0.075 - l * 0.024,
                           y: r.minY, width: l * 0.048, height: h * 0.42)))
        }
        let xCouteau = r.minX + l * 0.72
        let lame = UIBezierPath()
        lame.move(to: CGPoint(x: xCouteau - l * 0.02, y: r.minY))
        lame.addQuadCurve(to: CGPoint(x: xCouteau + l * 0.05, y: r.minY + h * 0.42),
                          controlPoint: CGPoint(x: xCouteau + l * 0.08, y: r.minY + h * 0.10))
        lame.addLine(to: CGPoint(x: xCouteau - l * 0.05, y: r.minY + h * 0.42))
        lame.close()
        lame.append(StickerTemplateDrawing.pillPath(
            in: CGRect(x: xCouteau - l * 0.045, y: r.minY + h * 0.36,
                       width: l * 0.09, height: h * 0.64)))
        couleur.setFill()
        fourchette.fill()
        lame.fill()
    }

    @MainActor
    static func foodBonAppetitImage(metrics: StickerTemplateMetrics,
                                            screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = foodBonAppetitLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord, dy: bord)
            // La FORME est l'assiette : aucune autre décoration de la famille
            // n'est un ovale, et le mot s'y lit comme gravé dans la faïence.
            let assiette = UIBezierPath(ovalIn: cadre)
            StickerTemplateDrawing.fillWithOutline(assiette,
                                                   gradientFrom: StickerTemplatePalette.surface,
                                                   to: StickerTemplatePalette.indigoLight,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.lilac,
                                                   width: bord)
            let creux = UIBezierPath(ovalIn: cadre.insetBy(dx: cadre.width * 0.07,
                                                           dy: cadre.height * 0.09))
            Self.foodOutline(creux, width: max(1, bord * 0.5), color: StickerTemplatePalette.hairline)
            Self.foodCutlery(in: CGRect(x: cadre.midX - metrics.fontSize * 0.55,
                                        y: cadre.minY + metrics.verticalPadding * 1.1,
                                        width: metrics.fontSize * 1.1, height: metrics.fontSize * 0.95),
                             color: StickerTemplatePalette.accent)
            StickerTemplateDrawing.draw(
                l.légende, font: l.police, color: StickerTemplatePalette.label,
                at: CGPoint(x: cadre.midX - l.tailleTexte.width / 2,
                            y: cadre.maxY - metrics.verticalPadding * 2.0 - l.tailleTexte.height))
        }
    }
}
