import Foundation
import UIKit
import MeeshySDK

// MARK: - Les cartouches de NATURE & ANIMAUX : la bulle qui miaule, l'os qui aboie, le timbre du sommet et la carte de plage (#4820)

/// Suite de `StickerTemplates+Nature` : ces dessins sont déplacés tels quels
/// pour tenir le budget de taille d'un fichier ; le registre `drawers` et le
/// socle partagé restent dans le fichier d'origine.
extension NatureStickerTemplates {
    // MARK: - nature.cat — la bulle qui miaule

    /// Le nom du gabarit est « Chat » ; ce qui est DESSINÉ est le cri — d'où
    /// la seconde clé `.caption`.
    @MainActor
    private static var catCaption: String {
        String(localized: "sticker.template.nature.cat.caption", defaultValue: "Miaou", bundle: .module)
    }

    struct MeowBubbleLayout {
        let légende: String
        let cartouche: StickerTemplateDrawing.CaptionLayout
        let queue: CGFloat
    }

    @MainActor
    static func catLayout(metrics: StickerTemplateMetrics) -> MeowBubbleLayout {
        let légende = catCaption
        let queue = ceil(metrics.verticalPadding * 1.3)
        let cartouche = StickerTemplateDrawing.captionLayout(caption: légende, glyph: .custom,
                                                             metrics: metrics, extraHeight: queue)
        return MeowBubbleLayout(légende: légende, cartouche: cartouche, queue: queue)
    }

    /// Une tête de chat — un disque, deux oreilles, les yeux, le nez, six
    /// moustaches. Tracée, pas empruntée : un emoji chat change de dessin
    /// d'une version d'iOS à l'autre.
    @MainActor
    private static func catHead(in r: CGRect, bord: CGFloat) {
        let centre = CGPoint(x: r.midX, y: r.midY + r.height * 0.08)
        let rayon = r.width * 0.40
        let tête = UIBezierPath()
        for côté in Self.deuxCôtés {
            // L'oreille gauche est tracée dans l'ordre INVERSE de la droite :
            // un triangle miroir tourne à l'envers, et sous la règle du
            // nombre d'enroulements il creuserait un trou dans le disque.
            let sommets = [CGPoint(x: centre.x + côté * rayon * 0.35, y: centre.y - rayon * 0.85),
                           CGPoint(x: centre.x + côté * rayon * 0.80, y: centre.y - rayon * 1.30),
                           CGPoint(x: centre.x + côté * rayon * 0.95, y: centre.y - rayon * 0.30)]
            let ordonnés = côté > 0 ? sommets : sommets.reversed()
            let oreille = UIBezierPath()
            oreille.move(to: ordonnés[0])
            oreille.addLine(to: ordonnés[1])
            oreille.addLine(to: ordonnés[2])
            oreille.close()
            tête.append(oreille)
        }
        tête.append(UIBezierPath(arcCenter: centre, radius: rayon,
                                 startAngle: 0, endAngle: .pi * 2, clockwise: true))
        StickerTemplateDrawing.fillWithOutline(tête, fill: StickerTemplatePalette.warmBulb,
                                               outline: StickerTemplatePalette.surface, width: bord)
        StickerTemplatePalette.night.setFill()
        let œil = rayon * 0.13
        for côté in Self.deuxCôtés {
            UIBezierPath(ovalIn: CGRect(x: centre.x + côté * rayon * 0.38 - œil,
                                        y: centre.y - rayon * 0.22 - œil * 1.3,
                                        width: œil * 2, height: œil * 2.6)).fill()
        }
        let nez = UIBezierPath()
        nez.move(to: CGPoint(x: centre.x - rayon * 0.14, y: centre.y + rayon * 0.12))
        nez.addLine(to: CGPoint(x: centre.x + rayon * 0.14, y: centre.y + rayon * 0.12))
        nez.addLine(to: CGPoint(x: centre.x, y: centre.y + rayon * 0.32))
        nez.close()
        StickerTemplatePalette.pin.setFill()
        nez.fill()
        let moustaches = UIBezierPath()
        for côté in Self.deuxCôtés {
            for rang in -1...1 {
                moustaches.move(to: CGPoint(x: centre.x + côté * rayon * 0.30, y: centre.y + rayon * 0.30))
                moustaches.addLine(to: CGPoint(x: centre.x + côté * rayon * 1.05,
                                               y: centre.y + rayon * (0.20 + 0.18 * CGFloat(rang))))
            }
        }
        moustaches.lineWidth = max(1, bord * 0.4)
        moustaches.lineCapStyle = .round
        StickerTemplatePalette.night.setStroke()
        moustaches.stroke()
    }

    @MainActor
    static func catImage(metrics: StickerTemplateMetrics,
                                 screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = catLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.cartouche.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.cartouche.taille).insetBy(dx: bord, dy: bord)
            let bulle = StickerTemplateDrawing.speechBubblePath(in: cadre, tail: l.queue)
            StickerTemplateDrawing.fillWithOutline(bulle,
                                                   gradientFrom: StickerTemplatePalette.lilac,
                                                   to: StickerTemplatePalette.accent,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.surface,
                                                   width: bord)
            let corps = CGRect(x: cadre.minX, y: cadre.minY, width: cadre.width, height: cadre.height - l.queue)
            let tête = CGRect(x: metrics.horizontalPadding, y: corps.midY - l.cartouche.glyphe / 2,
                              width: l.cartouche.glyphe, height: l.cartouche.glyphe)
            Self.catHead(in: tête, bord: bord)
            StickerTemplateDrawing.draw(
                l.légende, font: l.cartouche.police, color: StickerTemplatePalette.surface,
                at: CGPoint(x: tête.maxX + metrics.gap,
                            y: corps.midY - l.cartouche.tailleTexte.height / 2))
        }
    }

    // MARK: - nature.dog — l'os qui aboie

    @MainActor
    private static var dogCaption: String {
        String(localized: "sticker.template.nature.dog.caption", defaultValue: "Wouf", bundle: .module)
    }

    struct BoneLayout {
        let légende: String
        let cartouche: StickerTemplateDrawing.CaptionLayout
        /// Le rayon des quatre têtes de l'os, qui débordent la barre.
        let tête: CGFloat
        let taille: CGSize
    }

    @MainActor
    static func dogLayout(metrics: StickerTemplateMetrics) -> BoneLayout {
        let légende = dogCaption
        let cartouche = StickerTemplateDrawing.captionLayout(caption: légende, glyph: .custom, metrics: metrics)
        let tête = cartouche.taille.height * 0.26
        return BoneLayout(légende: légende, cartouche: cartouche, tête: tête,
                          taille: CGSize(width: ceil(cartouche.taille.width + tête * 2),
                                         height: cartouche.taille.height))
    }

    /// Un os : une barre et quatre têtes rondes, dans un seul tracé.
    private static func bonePath(in rect: CGRect, head tête: CGFloat) -> UIBezierPath {
        let chemin = UIBezierPath(
            roundedRect: CGRect(x: rect.minX + tête, y: rect.minY + rect.height * 0.18,
                                width: rect.width - tête * 2, height: rect.height * 0.64),
            cornerRadius: rect.height * 0.20)
        for x in [rect.minX + tête, rect.maxX - tête] {
            for y in [rect.minY + tête, rect.maxY - tête] {
                chemin.append(UIBezierPath(ovalIn: CGRect(x: x - tête, y: y - tête,
                                                          width: tête * 2, height: tête * 2)))
            }
        }
        return chemin
    }

    /// Une empreinte : un coussinet et quatre doigts en arc.
    @MainActor
    private static func pawPrint(in r: CGRect, color: UIColor) {
        color.setFill()
        UIBezierPath(ovalIn: CGRect(x: r.minX + r.width * 0.20, y: r.minY + r.height * 0.48,
                                    width: r.width * 0.60, height: r.height * 0.48)).fill()
        let doigt = CGSize(width: r.width * 0.22, height: r.height * 0.28)
        let positions = [CGPoint(x: 0.12, y: 0.30), CGPoint(x: 0.36, y: 0.06),
                         CGPoint(x: 0.64, y: 0.06), CGPoint(x: 0.88, y: 0.30)]
        for position in positions {
            UIBezierPath(ovalIn: CGRect(x: r.minX + r.width * position.x - doigt.width / 2,
                                        y: r.minY + r.height * position.y,
                                        width: doigt.width, height: doigt.height)).fill()
        }
    }

    @MainActor
    static func dogImage(metrics: StickerTemplateMetrics,
                                 screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = dogLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.06)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord, dy: bord)
            let os = Self.bonePath(in: cadre, head: l.tête)
            // L'os est clair : son liseré est indigo, un liseré clair n'y
            // laisserait rien à voir.
            StickerTemplateDrawing.fillWithOutline(os,
                                                   gradientFrom: StickerTemplatePalette.surface,
                                                   to: StickerTemplatePalette.indigoLight,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.lilac,
                                                   width: bord)
            let patte = CGRect(x: cadre.minX + l.tête + metrics.horizontalPadding - bord,
                               y: cadre.midY - l.cartouche.glyphe * 0.42,
                               width: l.cartouche.glyphe * 0.84, height: l.cartouche.glyphe * 0.84)
            Self.pawPrint(in: patte, color: StickerTemplatePalette.night)
            StickerTemplateDrawing.draw(
                l.légende, font: l.cartouche.police, color: StickerTemplatePalette.night,
                at: CGPoint(x: cadre.minX + l.tête + metrics.horizontalPadding - bord
                                + l.cartouche.glyphe + metrics.gap,
                            y: cadre.midY - l.cartouche.tailleTexte.height / 2))
        }
    }

    // MARK: - nature.mountain — le timbre du sommet

    @MainActor
    private static var mountainCaption: String {
        String(localized: "sticker.template.nature.mountain.caption", defaultValue: "Sommet", bundle: .module)
    }

    struct StampLayout {
        let légende: String
        let police: UIFont
        let tailleTexte: CGSize
        /// Le rayon d'une dent de la perforation.
        let dent: CGFloat
        let scène: CGRect
        let taille: CGSize
    }

    @MainActor
    static func mountainLayout(metrics: StickerTemplateMetrics) -> StampLayout {
        let légende = mountainCaption
        let police = StickerTemplateDrawing.font(size: metrics.fontSize * 0.62, weight: .heavy)
        let tailleTexte = StickerTemplateDrawing.measure(légende, font: police)
        let dent = metrics.fontSize * 0.14
        let marge = dent * 2.4
        let scèneLargeur = max(metrics.fontSize * 3.0, tailleTexte.width + metrics.horizontalPadding)
        let scèneHauteur = metrics.fontSize * 1.9
        let taille = CGSize(width: ceil(scèneLargeur + marge * 2),
                            height: ceil(marge * 2 + scèneHauteur + metrics.gap * 0.6 + tailleTexte.height))
        return StampLayout(légende: légende, police: police, tailleTexte: tailleTexte, dent: dent,
                           scène: CGRect(x: marge, y: marge,
                                         width: taille.width - marge * 2, height: scèneHauteur),
                           taille: taille)
    }

    /// Un timbre : un rectangle dont chaque bord est dentelé de demi-disques
    /// CREUX. Les arcs sont tracés dans le sens inverse des aiguilles — c'est
    /// ce qui les fait mordre vers l'intérieur plutôt que bomber dehors.
    private static func stampPath(in rect: CGRect, tooth dent: CGFloat) -> UIBezierPath {
        let pas = dent * 2.6
        let colonnes = max(2, Int(rect.width / pas))
        let rangées = max(2, Int(rect.height / pas))
        let dx = rect.width / CGFloat(colonnes)
        let dy = rect.height / CGFloat(rangées)
        let chemin = UIBezierPath()
        chemin.move(to: CGPoint(x: rect.minX, y: rect.minY))
        for index in 0..<colonnes {
            chemin.addArc(withCenter: CGPoint(x: rect.minX + dx * (CGFloat(index) + 0.5), y: rect.minY),
                          radius: dent, startAngle: .pi, endAngle: 0, clockwise: false)
        }
        chemin.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        for index in 0..<rangées {
            chemin.addArc(withCenter: CGPoint(x: rect.maxX, y: rect.minY + dy * (CGFloat(index) + 0.5)),
                          radius: dent, startAngle: -CGFloat.pi / 2, endAngle: CGFloat.pi / 2, clockwise: false)
        }
        chemin.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        for index in 0..<colonnes {
            chemin.addArc(withCenter: CGPoint(x: rect.maxX - dx * (CGFloat(index) + 0.5), y: rect.maxY),
                          radius: dent, startAngle: 0, endAngle: .pi, clockwise: false)
        }
        chemin.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        for index in 0..<rangées {
            chemin.addArc(withCenter: CGPoint(x: rect.minX, y: rect.maxY - dy * (CGFloat(index) + 0.5)),
                          radius: dent, startAngle: CGFloat.pi / 2, endAngle: -CGFloat.pi / 2, clockwise: false)
        }
        chemin.close()
        return chemin
    }

    /// Un mont sous sa neige — un triangle, et un zigzag dont les pointes
    /// tombent exactement sur les arêtes.
    @MainActor
    private static func mount(in r: CGRect, haut: UIColor, bas: UIColor) {
        let sommet = CGPoint(x: r.midX, y: r.minY)
        let mont = UIBezierPath()
        mont.move(to: CGPoint(x: r.minX, y: r.maxY))
        mont.addLine(to: sommet)
        mont.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        mont.close()
        StickerTemplateDrawing.fill(mont, gradientFrom: haut, to: bas, in: r)
        let demi = r.width / 2
        let profondeur: CGFloat = 0.30
        let neige = UIBezierPath()
        neige.move(to: sommet)
        neige.addLine(to: CGPoint(x: sommet.x + demi * profondeur, y: r.minY + r.height * profondeur))
        neige.addLine(to: CGPoint(x: sommet.x + demi * profondeur * 0.5, y: r.minY + r.height * profondeur * 0.75))
        neige.addLine(to: CGPoint(x: sommet.x, y: r.minY + r.height * profondeur * 1.05))
        neige.addLine(to: CGPoint(x: sommet.x - demi * profondeur * 0.5, y: r.minY + r.height * profondeur * 0.75))
        neige.addLine(to: CGPoint(x: sommet.x - demi * profondeur, y: r.minY + r.height * profondeur))
        neige.close()
        StickerTemplatePalette.surface.setFill()
        neige.fill()
    }

    @MainActor
    static func mountainImage(metrics: StickerTemplateMetrics,
                                      screenScale: CGFloat) -> (UIImage?, CGSize) {
        let l = mountainLayout(metrics: metrics)
        return StickerTemplateDrawing.rasterize(size: l.taille, screenScale: screenScale) {
            let bord = max(1, metrics.fontSize * 0.05)
            let cadre = CGRect(origin: .zero, size: l.taille).insetBy(dx: bord, dy: bord)
            let timbre = Self.stampPath(in: cadre, tooth: l.dent)
            StickerTemplateDrawing.fillWithOutline(timbre,
                                                   gradientFrom: StickerTemplatePalette.surface,
                                                   to: StickerTemplatePalette.indigoLight,
                                                   in: cadre,
                                                   outline: StickerTemplatePalette.hairline,
                                                   width: bord)
            // Le cadre intérieur en trait fin : c'est lui qui fait un TIMBRE
            // plutôt qu'une carte crénelée.
            let intérieur = UIBezierPath(rect: cadre.insetBy(dx: l.dent * 1.7, dy: l.dent * 1.7))
            intérieur.lineWidth = max(1, bord * 0.5)
            StickerTemplatePalette.hairline.setStroke()
            intérieur.stroke()

            let scène = l.scène
            StickerTemplateDrawing.fill(UIBezierPath(rect: scène),
                                        gradientFrom: StickerTemplatePalette.sky,
                                        to: StickerTemplatePalette.surface, in: scène)
            let soleil = scène.height * 0.24
            StickerTemplatePalette.warmBulb.setFill()
            UIBezierPath(ovalIn: CGRect(x: scène.minX + scène.width * 0.10, y: scène.minY + scène.height * 0.12,
                                        width: soleil, height: soleil)).fill()
            Self.mount(in: CGRect(x: scène.minX + scène.width * 0.30, y: scène.minY + scène.height * 0.28,
                                  width: scène.width * 0.62, height: scène.height * 0.72),
                       haut: StickerTemplatePalette.lilac, bas: StickerTemplatePalette.indigoLight)
            Self.mount(in: CGRect(x: scène.minX + scène.width * 0.02, y: scène.minY + scène.height * 0.40,
                                  width: scène.width * 0.62, height: scène.height * 0.60),
                       haut: StickerTemplatePalette.accent, bas: StickerTemplatePalette.night)
            StickerTemplateDrawing.drawCentered(
                l.légende, font: l.police, color: StickerTemplatePalette.label,
                in: CGRect(x: cadre.minX, y: scène.maxY + metrics.gap * 0.6,
                           width: cadre.width, height: l.tailleTexte.height))
        }
    }
}
