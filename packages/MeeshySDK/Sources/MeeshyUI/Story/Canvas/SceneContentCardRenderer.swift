import Foundation
import UIKit
import MeeshySDK

// MARK: - Le dessin de la carte (#26806)

/// **Une carte de publication, en une image.**
///
/// Tout se dessine en points de la scène de 1080 (`SceneContentCardLayout`,
/// commun aux trois clients), puis se projette : la carte garde les mêmes
/// lignes à toutes les tailles. Une image posée sur la couche, plutôt qu'un
/// arbre de vues, survit à la couverture, à la miniature et à l'export.
@MainActor
enum SceneContentCardRenderer {

    /// Les mesures communes, dans le type que CoreGraphics parle.
    private enum Layout {
        static let designSide = CGFloat(SceneContentCardLayout.designSide)
        static let width = CGFloat(SceneContentCardLayout.width)
        static let height = CGFloat(SceneContentCardLayout.height)
        static let coverHeight = CGFloat(SceneContentCardLayout.coverHeight)
        static let cornerRadius = CGFloat(SceneContentCardLayout.cornerRadius)
        static let padding = CGFloat(SceneContentCardLayout.padding)
        static let textFont = CGFloat(SceneContentCardLayout.descriptionFontSize)
        static let textLine = CGFloat(SceneContentCardLayout.descriptionLineHeight)
        static let textLines = CGFloat(SceneContentCardLayout.descriptionLines)
        static let countFont = CGFloat(SceneContentCardLayout.countFontSize)
        static let countLine = CGFloat(SceneContentCardLayout.countLineHeight)
        static let countSpacing: CGFloat = 32
        static let iconGap: CGFloat = 10
    }

    static let designSize = CGSize(width: Layout.width, height: Layout.height)

    /// Pixels par point de scène : une carte à l'échelle 1 occupe 616 points de
    /// 1080, donc 690 pixels sur un téléphone à 3x.
    private static let density: CGFloat = 1.5

    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 24
        cache.totalCostLimit = 48 * 1024 * 1024
        return cache
    }()

    /// La taille de la carte pour un sticker dont le côté vaut `side`.
    static func size(side: CGFloat) -> CGSize {
        let ratio = side / Layout.designSide
        return CGSize(width: designSize.width * ratio, height: designSize.height * ratio)
    }

    /// La carte rasterisée, mémoïsée par ce qu'elle montre.
    static func image(_ face: SceneContentCardFace) -> CGImage? {
        let key = face.renderKey as NSString
        if let known = cache.object(forKey: key) { return known.cgImage }
        let format = UIGraphicsImageRendererFormat()
        format.scale = density
        format.opaque = false
        let image = UIGraphicsImageRenderer(size: designSize, format: format).image { draw(face, in: $0.cgContext) }
        cache.setObject(image, forKey: key, cost: Int(designSize.width * designSize.height * density * density * 4))
        return image.cgImage
    }

    // MARK: - Les étages

    /// Dessine la carte à l'origine de `context`, en points de scène.
    static func draw(_ face: SceneContentCardFace, in context: CGContext) {
        let frame = CGRect(origin: .zero, size: designSize)
        let body = UIBezierPath(roundedRect: frame, cornerRadius: Layout.cornerRadius)
        context.saveGState()
        body.addClip()
        StickerTemplatePalette.surface.withAlphaComponent(1).setFill()
        context.fill(frame)
        let cover = CGRect(x: 0, y: 0, width: Layout.width, height: Layout.coverHeight)
        drawCover(face, in: cover, context: context)
        drawKind(face, in: cover)
        drawAuthor(face, in: cover, context: context)
        drawDescription(face)
        drawCounts(face)
        context.restoreGState()
    }

    private static func drawCover(_ face: SceneContentCardFace, in rect: CGRect, context: CGContext) {
        context.saveGState()
        defer { context.restoreGState() }
        context.clip(to: rect)
        guard let cover = face.cover, cover.size.width > 0, cover.size.height > 0 else {
            StickerTemplateDrawing.fill(UIBezierPath(rect: rect), gradientFrom: StickerTemplatePalette.accent,
                                        to: StickerTemplatePalette.label, in: rect)
            let side = rect.height * 0.3
            StickerTemplateDrawing.drawSymbol(face.state == .unavailable ? "eye.slash" : face.kind.icon,
                                              in: CGRect(x: rect.midX - side / 2, y: rect.midY - side / 2,
                                                         width: side, height: side),
                                              color: UIColor.white.withAlphaComponent(0.85))
            return
        }
        let ratio = max(rect.width / cover.size.width, rect.height / cover.size.height)
        let size = CGSize(width: cover.size.width * ratio, height: cover.size.height * ratio)
        cover.draw(in: CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2,
                              width: size.width, height: size.height))
    }

    /// Le type de la publication, toujours lisible : c'est ce qui dit qu'on
    /// regarde un réel et non une photo.
    private static func drawKind(_ face: SceneContentCardFace, in cover: CGRect) {
        let font = StickerTemplateDrawing.font(size: Layout.countFont, weight: .bold)
        let text = StickerTemplateDrawing.measure(face.kindTitle, font: font)
        let icon = Layout.countFont
        let inset = Layout.padding
        let height = text.height + 20
        let width = height + icon + Layout.iconGap + text.width
        let pill = CGRect(x: isRightToLeft ? cover.maxX - inset - width : cover.minX + inset, y: cover.minY + inset,
                          width: width, height: height)
        UIColor.black.withAlphaComponent(0.55).setFill()
        UIBezierPath(roundedRect: pill, cornerRadius: height / 2).fill()
        StickerTemplateDrawing.drawSymbol(face.kind.icon, in: CGRect(x: pill.minX + height / 2, y: pill.midY - icon / 2,
                                                                    width: icon, height: icon), color: .white)
        StickerTemplateDrawing.draw(face.kindTitle, font: font, color: .white,
                                    at: CGPoint(x: pill.minX + height / 2 + icon + Layout.iconGap, y: pill.midY - text.height / 2))
    }

    private static func drawAuthor(_ face: SceneContentCardFace, in cover: CGRect, context: CGContext) {
        guard let author = face.author, !author.isEmpty else { return }
        let font = StickerTemplateDrawing.font(size: Layout.textFont, weight: .bold)
        let line = CGRect(x: Layout.padding, y: cover.maxY - Layout.padding - font.lineHeight,
                          width: cover.width - Layout.padding * 2, height: font.lineHeight)
        let scrim = CGRect(x: cover.minX, y: line.minY - 48, width: cover.width, height: cover.maxY - line.minY + 48)
        StickerTemplateDrawing.fill(UIBezierPath(rect: scrim), gradientFrom: UIColor.black.withAlphaComponent(0),
                                    to: UIColor.black.withAlphaComponent(0.7), in: scrim)
        (author as NSString).draw(in: line, withAttributes: [
            .font: font, .foregroundColor: UIColor.white, .paragraphStyle: paragraph(lineHeight: font.lineHeight, mode: .byTruncatingTail),
        ])
    }

    private static func drawDescription(_ face: SceneContentCardFace) {
        let text = description(of: face)
        guard !text.isEmpty else { return }
        let rect = CGRect(x: Layout.padding, y: Layout.coverHeight + Layout.padding,
                          width: Layout.width - Layout.padding * 2,
                          height: Layout.textLine * Layout.textLines)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: StickerTemplateDrawing.font(size: Layout.textFont, weight: .medium),
            .foregroundColor: StickerTemplatePalette.label,
            .paragraphStyle: paragraph(lineHeight: Layout.textLine, mode: .byWordWrapping),
        ]
        (text as NSString).draw(with: rect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
                                attributes: attributes, context: nil)
    }

    /// Une carte indisponible le DIT ; une carte qui charge nomme son type.
    private static func description(of face: SceneContentCardFace) -> String {
        switch face.state {
        case .ready:
            return face.text ?? ""
        case .unavailable:
            return String(localized: "scene.content.unavailable",
                          defaultValue: "Ce contenu n'est plus disponible", bundle: .module)
        case .loading:
            return "meeshy.me"
        }
    }

    private static func drawCounts(_ face: SceneContentCardFace) {
        guard let counts = face.counts else { return }
        let font = StickerTemplateDrawing.font(size: Layout.countFont, weight: .semibold)
        let ink = StickerTemplatePalette.label.withAlphaComponent(0.72)
        let icon = Layout.countFont
        let midY = Layout.height - Layout.padding - Layout.countLine / 2
        let entries = [("eye.fill", counts.views), ("heart.fill", counts.likes), ("bubble.left.fill", counts.comments)]
        var x = Layout.padding
        for (symbol, value) in entries {
            let text = CompactCountLabel.text(value)
            let size = StickerTemplateDrawing.measure(text, font: font)
            let width = icon + Layout.iconGap + size.width
            let origin = isRightToLeft ? designSize.width - x - width : x
            StickerTemplateDrawing.drawSymbol(symbol, in: CGRect(x: origin, y: midY - icon / 2, width: icon, height: icon),
                                              color: ink)
            StickerTemplateDrawing.draw(text, font: font, color: ink,
                                        at: CGPoint(x: origin + icon + Layout.iconGap, y: midY - size.height / 2))
            x += width + Layout.countSpacing
        }
    }

    // MARK: - Mesures

    private static var isRightToLeft: Bool { UITraitCollection.current.layoutDirection == .rightToLeft }

    private static func paragraph(lineHeight: CGFloat, mode: NSLineBreakMode) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
        style.lineBreakMode = mode
        style.alignment = .natural
        style.baseWritingDirection = .natural
        return style
    }
}
