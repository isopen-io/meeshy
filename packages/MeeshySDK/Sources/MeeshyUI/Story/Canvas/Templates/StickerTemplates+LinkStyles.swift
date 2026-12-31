import Foundation
import UIKit
import MeeshySDK

// MARK: - Les formes d'un lien au-delà de la carte et de la pastille (#26804)

/// Le contenu commun aux quatre formes : un glyphe, le titre de la page quand la
/// forme le montre, l'hôte. Seul le fond change d'une forme à l'autre.
@MainActor
struct LinkStickerFace {

    enum Glyph {
        case leading(String)
        case trailing(String)
    }

    let title: String?
    let host: String
    let titleFont: UIFont
    let hostFont: UIFont
    let glyph: Glyph
    let glyphSide: CGFloat
    let padding: CGSize
    let gap: CGFloat
    let textSize: CGSize

    var size: CGSize {
        CGSize(width: ceil(padding.width * 2 + glyphSide + gap + textSize.width),
               height: ceil(padding.height * 2 + max(glyphSide, textSize.height)))
    }

    /// - Parameter showsTitle: la carte sombre et la note lisent la page ; le
    ///   bouton et le contour lisent où l'on va.
    init(slots: [String: String], metrics: StickerTemplateMetrics, showsTitle: Bool, glyph: Glyph) {
        let host = LinkStickerTemplates.host(slots)
        let pageTitle = LinkStickerTemplates.title(slots)
        let title = showsTitle && !pageTitle.isEmpty && pageTitle != host ? pageTitle : nil
        let titleFont = StickerTemplateDrawing.font(size: metrics.fontSize * 0.7, weight: .bold)
        let hostFont = StickerTemplateDrawing.font(size: metrics.fontSize * (title == nil ? 0.7 : 0.48),
                                                   weight: title == nil ? .bold : .medium)
        let hostSize = StickerTemplateDrawing.measure(host, font: hostFont)
        let titleWidth = title.map { StickerTemplateDrawing.measure($0, font: titleFont).width } ?? 0
        let titleHeight = title == nil ? 0 : titleFont.lineHeight + metrics.gap * 0.2
        self.host = host
        self.title = title
        self.glyph = glyph
        self.titleFont = titleFont
        self.hostFont = hostFont
        glyphSide = metrics.fontSize * (title == nil ? 0.66 : 0.9)
        padding = CGSize(width: metrics.horizontalPadding * 1.1, height: metrics.verticalPadding * 1.1)
        gap = metrics.gap
        textSize = CGSize(width: max(titleWidth, hostSize.width), height: titleHeight + hostFont.lineHeight)
    }

    func draw(titleColor: UIColor, hostColor: UIColor, glyphColor: UIColor) {
        let glyphY = (size.height - glyphSide) / 2
        let textX: CGFloat
        switch glyph {
        case .leading(let symbol):
            StickerTemplateDrawing.drawSymbol(symbol, in: CGRect(x: padding.width, y: glyphY, width: glyphSide, height: glyphSide),
                                              color: glyphColor, weight: .bold)
            textX = padding.width + glyphSide + gap
        case .trailing(let symbol):
            textX = padding.width
            StickerTemplateDrawing.drawSymbol(symbol, in: CGRect(x: textX + textSize.width + gap, y: glyphY,
                                                                 width: glyphSide, height: glyphSide),
                                              color: glyphColor, weight: .bold)
        }
        let top = (size.height - textSize.height) / 2
        if let title {
            StickerTemplateDrawing.draw(title, font: titleFont, color: titleColor, at: CGPoint(x: textX, y: top))
        }
        StickerTemplateDrawing.draw(host, font: hostFont, color: hostColor,
                                    at: CGPoint(x: textX, y: top + textSize.height - hostFont.lineHeight))
    }
}

/// Bouton, contour, carte sombre et note de papier — quatre fonds pour le même
/// contenu. Les couleurs sont celles de la loi partagée des variantes.
@MainActor
enum LinkStickerStyles {

    static let drawers: [StickerTemplateDrawer] = [
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkButton,
            name: { String(localized: "sticker.template.link.button", defaultValue: "Bouton de lien", bundle: .module) },
            measure: { slots, metrics in Self.button(slots, metrics).size },
            draw: { slots, metrics, scale in Self.buttonImage(slots: slots, metrics: metrics, screenScale: scale) }),
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkOutline,
            name: { String(localized: "sticker.template.link.outline", defaultValue: "Lien en contour", bundle: .module) },
            measure: { slots, metrics in Self.outline(slots, metrics).size },
            draw: { slots, metrics, scale in Self.outlineImage(slots: slots, metrics: metrics, screenScale: scale) }),
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkDark,
            name: { String(localized: "sticker.template.link.dark", defaultValue: "Lien sur fond sombre", bundle: .module) },
            measure: { slots, metrics in Self.dark(slots, metrics).size },
            draw: { slots, metrics, scale in Self.darkImage(slots: slots, metrics: metrics, screenScale: scale) }),
        StickerTemplateDrawer(
            id: StickerTemplateCatalog.ID.linkNote,
            name: { String(localized: "sticker.template.link.note", defaultValue: "Lien sur une note", bundle: .module) },
            measure: { slots, metrics in Self.note(slots, metrics).size },
            draw: { slots, metrics, scale in Self.noteImage(slots: slots, metrics: metrics, screenScale: scale) }),
    ]

    private static func color(_ hex: String, _ fallback: UIColor) -> UIColor {
        StoryTextLayer.parseHexColorNonisolated(hex) ?? fallback
    }

    private static let night = color("111827", .black)
    private static let paper = color("FBBF24", .systemYellow)
    private static let paperInk = color("1F2937", .black)
    private static let buttonEnd = color(MeeshyColors.purple500Hex, .systemPurple)

    // MARK: - link.button

    private static func button(_ slots: [String: String], _ metrics: StickerTemplateMetrics) -> LinkStickerFace {
        LinkStickerFace(slots: slots, metrics: metrics, showsTitle: false, glyph: .trailing("arrow.up.right"))
    }

    private static func buttonImage(slots: [String: String], metrics: StickerTemplateMetrics,
                                    screenScale: CGFloat) -> (UIImage?, CGSize) {
        let face = button(slots, metrics)
        return StickerTemplateDrawing.rasterize(size: face.size, screenScale: screenScale) {
            let frame = CGRect(origin: .zero, size: face.size)
            StickerTemplateDrawing.fill(UIBezierPath(roundedRect: frame, cornerRadius: face.size.height * 0.32),
                                        gradientFrom: StickerTemplatePalette.accent, to: buttonEnd, in: frame)
            face.draw(titleColor: .white, hostColor: .white, glyphColor: .white)
        }
    }

    // MARK: - link.outline

    private static func outline(_ slots: [String: String], _ metrics: StickerTemplateMetrics) -> LinkStickerFace {
        LinkStickerFace(slots: slots, metrics: metrics, showsTitle: false, glyph: .leading("link"))
    }

    private static func outlineImage(slots: [String: String], metrics: StickerTemplateMetrics,
                                     screenScale: CGFloat) -> (UIImage?, CGSize) {
        let face = outline(slots, metrics)
        let stroke = max(1.5, metrics.fontSize * 0.07)
        return StickerTemplateDrawing.rasterize(size: face.size, screenScale: screenScale) {
            let frame = CGRect(origin: .zero, size: face.size).insetBy(dx: stroke / 2, dy: stroke / 2)
            let path = UIBezierPath(roundedRect: frame, cornerRadius: frame.height / 2)
            path.lineWidth = stroke
            UIColor.white.setStroke()
            path.stroke()
            face.draw(titleColor: .white, hostColor: .white, glyphColor: .white)
        }
    }

    // MARK: - link.dark

    private static func dark(_ slots: [String: String], _ metrics: StickerTemplateMetrics) -> LinkStickerFace {
        LinkStickerFace(slots: slots, metrics: metrics, showsTitle: true, glyph: .leading("link"))
    }

    private static func darkImage(slots: [String: String], metrics: StickerTemplateMetrics,
                                  screenScale: CGFloat) -> (UIImage?, CGSize) {
        let face = dark(slots, metrics)
        return StickerTemplateDrawing.rasterize(size: face.size, screenScale: screenScale) {
            night.setFill()
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: face.size), cornerRadius: metrics.fontSize * 0.4).fill()
            face.draw(titleColor: .white, hostColor: StickerTemplatePalette.hairline,
                      glyphColor: StickerTemplatePalette.hairline)
        }
    }

    // MARK: - link.note

    private static func note(_ slots: [String: String], _ metrics: StickerTemplateMetrics) -> LinkStickerFace {
        LinkStickerFace(slots: slots, metrics: metrics, showsTitle: true, glyph: .leading("link"))
    }

    /// Un papier au coin plié : la feuille ne s'incline pas, l'auteur la tourne.
    private static func noteImage(slots: [String: String], metrics: StickerTemplateMetrics,
                                  screenScale: CGFloat) -> (UIImage?, CGSize) {
        let face = note(slots, metrics)
        let fold = min(face.padding.width, face.padding.height * 1.4)
        return StickerTemplateDrawing.rasterize(size: face.size, screenScale: screenScale) {
            let (width, height) = (face.size.width, face.size.height)
            let sheet = UIBezierPath()
            sheet.move(to: .zero)
            sheet.addLine(to: CGPoint(x: width, y: 0))
            sheet.addLine(to: CGPoint(x: width, y: height - fold))
            sheet.addLine(to: CGPoint(x: width - fold, y: height))
            sheet.addLine(to: CGPoint(x: 0, y: height))
            sheet.close()
            paper.setFill()
            sheet.fill()
            let corner = UIBezierPath()
            corner.move(to: CGPoint(x: width, y: height - fold))
            corner.addLine(to: CGPoint(x: width - fold, y: height - fold))
            corner.addLine(to: CGPoint(x: width - fold, y: height))
            corner.close()
            paperInk.withAlphaComponent(0.22).setFill()
            corner.fill()
            face.draw(titleColor: paperInk, hostColor: paperInk, glyphColor: paperInk)
        }
    }
}
