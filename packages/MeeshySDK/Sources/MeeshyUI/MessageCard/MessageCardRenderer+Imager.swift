import CoreImage
import Foundation
import MeeshySDK
import UIKit

/// Ce que l'atelier peint depuis #26087 : un nom masqué, un voile qui s'éteint,
/// l'icône d'un type de contenu. Aucun n'écrit un nom : le flou n'a que le mot
/// « Anonyme », la barre et les grains n'ont pas de mot.
nonisolated extension MessageCardRenderer {

    private static let blurring = CIContext(options: [.useSoftwareRenderer: false])

    static func paintMask(_ op: MessageCardMaskOp, in cg: CGContext, font: UIFont, trail: (MessageCardTextOp) -> Void) {
        let ink = UIColor(op.color)
        let frame = CGRect(x: op.x, y: op.y, width: op.width, height: op.height)
        cg.saveGState()
        switch op.mask {
        case .blur:
            if let word = op.word, let image = blurred(word, op: op, font: font, ink: ink) {
                let bleed = CGFloat(op.overflow)
                cg.clip(to: frame.insetBy(dx: -bleed, dy: -bleed))
                image.draw(in: frame.insetBy(dx: -bleed, dy: -bleed))
            }
        case .strike:
            let bar = CGRect(x: op.x, y: op.barY, width: op.width, height: op.barHeight)
            cg.setFillColor(ink.cgColor)
            cg.addPath(outline(bar, radius: MessageCardMaskOp.barRadius, corners: .all))
            cg.fillPath()
        case .particles:
            for grain in op.grains {
                cg.setFillColor(ink.withAlphaComponent(CGFloat(op.color.alpha * grain.alpha)).cgColor)
                cg.fillEllipse(in: CGRect(x: grain.x - grain.radius, y: grain.y - grain.radius, width: grain.radius * 2, height: grain.radius * 2))
            }
        }
        cg.restoreGState()
        op.trail.forEach(trail)
    }

    /// Le mot, flouté à la résolution de la carte, avec sa marge.
    private static func blurred(_ word: String, op: MessageCardMaskOp, font: UIFont, ink: UIColor) -> UIImage? {
        let bleed = CGFloat(op.overflow)
        let size = CGSize(width: CGFloat(op.width) + 2 * bleed, height: CGFloat(op.height) + 2 * bleed)
        guard size.width >= 1, size.height >= 1 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let sharp = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            let baseline = CGFloat(op.baseline - op.y) + bleed
            (word as NSString).draw(at: CGPoint(x: bleed, y: baseline - font.ascender), withAttributes: [.font: font, .foregroundColor: ink])
        }
        guard let source = sharp.cgImage.map(CIImage.init(cgImage:)) else { return nil }
        let soft = source.applyingGaussianBlur(sigma: op.blurRadius)
        return blurring.createCGImage(soft, from: source.extent).map(UIImage.init(cgImage:))
    }

    static func paintFade(_ op: MessageCardFadeOp, in cg: CGContext) {
        let rect = op.rect
        let frame = CGRect(x: rect.x, y: rect.y, width: rect.width, height: rect.height)
        let ink = UIColor(rect.color)
        let colors = [ink.cgColor, ink.withAlphaComponent(0).cgColor] as CFArray
        guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) else { return }
        cg.saveGState()
        cg.addPath(outline(frame, radius: rect.radius, corners: rect.corners))
        cg.clip()
        let top = CGPoint(x: frame.midX, y: frame.minY)
        let bottom = CGPoint(x: frame.midX, y: frame.maxY)
        cg.drawLinearGradient(gradient, start: op.fromTop ? top : bottom, end: op.fromTop ? bottom : top, options: [])
        cg.restoreGState()
    }

    /// Les icônes que l'application emploie déjà pour ces types et ces compteurs.
    static func symbol(of glyph: MessageCardGlyph) -> String? {
        switch glyph {
        case .play, .note, .chain: return nil
        case .post: return PostType.post.icon
        case .reel: return PostType.reel.icon
        case .story: return PostType.story.icon
        case .mood: return PostType.status.icon
        case .comment: return "bubble.left.fill"
        case .heart: return "heart.fill"
        case .bookmark: return "bookmark.fill"
        }
    }

    static func paintSymbol(_ name: String, op: MessageCardGlyphOp) {
        let side = CGFloat(op.size)
        let weight = UIImage.SymbolConfiguration(pointSize: side, weight: .semibold)
        guard let image = UIImage(systemName: name, withConfiguration: weight)?.withTintColor(UIColor(op.color), renderingMode: .alwaysOriginal),
              image.size.width > 0, image.size.height > 0 else { return }
        let scale = min(side / image.size.width, side / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        image.draw(in: CGRect(x: CGFloat(op.x) - size.width / 2, y: CGFloat(op.y) - size.height / 2, width: size.width, height: size.height))
    }
}

private nonisolated extension UIColor {
    convenience init(_ color: MessageCardColor) {
        self.init(red: CGFloat(color.red), green: CGFloat(color.green), blue: CGFloat(color.blue), alpha: CGFloat(color.alpha))
    }
}
