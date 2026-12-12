import CoreGraphics
import CoreText
import Foundation
import MeeshySDK

// MARK: - La police d'un dessin du catalogue, et ce qu'elle écrit (#23591)

/// **La police d'un dessin, prête à écrire.** Le fichier est servi tel quel
/// (licence OFL : une version modifiée ne garde pas son nom), lu depuis ses
/// octets sans être inscrit au système ; une police variable reçoit sa graisse
/// par l'axe `wght`.
public struct StickerCatalogueInstantFace {
    let graphics: CGFont

    public init?(data: Data, weight: Double?) {
        guard let provider = CGDataProvider(data: data as CFData), let font = CGFont(provider) else { return nil }
        self.graphics = weight.flatMap { Self.weighted(font, $0) } ?? font
    }

    init(graphics: CGFont) {
        self.graphics = graphics
    }

    func font(size: CGFloat) -> CTFont {
        CTFontCreateWithGraphicsFont(graphics, size, nil, nil)
    }

    /// L'axe des graisses s'identifie par son étiquette `wght` ; Core Graphics
    /// le désigne par son NOM, que Core Text lit dans la police.
    static let weightAxisTag: UInt32 = 0x7767_6874

    private static func weighted(_ font: CGFont, _ weight: Double) -> CGFont? {
        let probe = CTFontCreateWithGraphicsFont(font, 12, nil, nil)
        let axes = (CTFontCopyVariationAxes(probe) as? [[String: Any]]) ?? []
        let axis = axes.first { ($0[kCTFontVariationAxisIdentifierKey as String] as? NSNumber)?.uint32Value == weightAxisTag }
        guard let name = axis?[kCTFontVariationAxisNameKey as String] as? String else { return nil }
        return font.copy(withVariations: [name: weight] as CFDictionary)
    }
}

/// **Ce qu'une ligne écrit, en contours** : le texte composé dans la police du
/// dessin, à sa taille ajustée, centré sur la ligne et posé sur sa ligne de
/// base — dans le repère de la ligne, axe vertical vers le bas comme le SVG.
enum StickerCatalogueInstantTypesetter {

    static func path(_ text: String, line: StickerCatalogueInstantLine, face: StickerCatalogueInstantFace) -> CGPath? {
        guard !text.isEmpty else { return nil }
        let natural = width(of: set(text, in: face.font(size: CGFloat(line.size)), kern: CGFloat(line.letterSpacing)),
                            kern: CGFloat(line.letterSpacing))
        let size = CGFloat(line.fittedSize(natural: Double(natural)))
        let kern = CGFloat(line.letterSpacing) * size / CGFloat(line.size)
        let composed = set(text, in: face.font(size: size), kern: kern)
        let left = CGFloat(line.centreX) - width(of: composed, kern: kern) / 2
        let path = CGMutablePath()
        for run in (CTLineGetGlyphRuns(composed) as? [CTRun]) ?? [] {
            append(run, to: path, origin: CGPoint(x: left, y: CGFloat(line.baseline)))
        }
        return path.isEmpty ? nil : path
    }

    /// La largeur que la ligne occupe, sans l'interlettrage qui suit la dernière lettre.
    static func width(of composed: CTLine, kern: CGFloat) -> CGFloat {
        let advance = CGFloat(CTLineGetTypographicBounds(composed, nil, nil, nil))
        return max(0, advance - (CTLineGetGlyphCount(composed) > 0 ? kern : 0))
    }

    static func set(_ text: String, in font: CTFont, kern: CGFloat) -> CTLine {
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTKernAttributeName as String): kern,
        ]
        return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    }

    /// Chaque glyphe d'un passage, dans la police que Core Text a choisie pour
    /// lui : une lettre absente de la police du dessin s'écrit dans celle qui l'a.
    private static func append(_ run: CTRun, to path: CGMutablePath, origin: CGPoint) {
        let count = CTRunGetGlyphCount(run)
        guard count > 0, let font = runFont(run) else { return }
        var glyphs = [CGGlyph](repeating: 0, count: count)
        var positions = [CGPoint](repeating: .zero, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: 0), &positions)
        for (glyph, position) in zip(glyphs, positions) {
            guard let outline = CTFontCreatePathForGlyph(font, glyph, nil) else { continue }
            let placed = CGAffineTransform(a: 1, b: 0, c: 0, d: -1,
                                           tx: origin.x + position.x, ty: origin.y - position.y)
            path.addPath(outline, transform: placed)
        }
    }

    private static func runFont(_ run: CTRun) -> CTFont? {
        let attributes = CTRunGetAttributes(run) as NSDictionary
        guard let value = attributes[kCTFontAttributeName as String],
              CFGetTypeID(value as CFTypeRef) == CTFontGetTypeID() else { return nil }
        return (value as! CTFont)
    }
}

extension StickerCatalogueInstantLine {
    /// La transformation du repère de la ligne vers celui du dessin.
    var transform: CGAffineTransform {
        CGAffineTransform(a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], tx: matrix[4], ty: matrix[5])
    }
}
