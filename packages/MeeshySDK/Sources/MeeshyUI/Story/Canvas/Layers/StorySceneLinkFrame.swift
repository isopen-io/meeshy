import CoreGraphics
import Foundation
import MeeshySDK

// MARK: - Où se touche un lien posé sur la scène (#25072)

/// **Le cadre d'un lien, mesuré comme il est DESSINÉ** — mêmes métriques que
/// `StoryStickerLayer.configure` (`StickerTemplateMetrics.sticker`), même
/// centre, même ancre. Le reader pose sa cible de toucher dessus, comme
/// `StoryLocationLayer.badgeFrame` pour un lieu.
public enum StorySceneLinkFrame {

    /// Les liens qu'une liste de stickers porte, avec l'adresse SÛRE qu'ils
    /// ouvrent ; un lien dont l'adresse n'ouvre pas le web n'en fait pas partie.
    public static func links(in stickers: [StorySticker]) -> [Posed] {
        stickers.compactMap { sticker -> Posed? in
            guard let url = SceneLink.url(of: sticker) else { return nil }
            return Posed(sticker: sticker, url: url)
        }
    }

    /// Un lien posé et l'adresse qu'il ouvre.
    public struct Posed: Identifiable {
        public let sticker: StorySticker
        public let url: URL
        public var id: String { sticker.id }

        public init(sticker: StorySticker, url: URL) {
            self.sticker = sticker
            self.url = url
        }
    }

    @MainActor
    public static func frame(for sticker: StorySticker, canvasSize: CGSize) -> CGRect {
        let geometry = CanvasGeometry(renderSize: canvasSize)
        let metrics = StickerTemplateMetrics.sticker(geometry: geometry,
                                                     baseSize: sticker.baseSize,
                                                     scale: sticker.scale)
        let size = StickerTemplateRenderer.measuredSize(templateID: sticker.templateId,
                                                        slots: sticker.slots,
                                                        metrics: metrics) ?? .zero
        let center = geometry.render(CGPoint(x: geometry.designLength(forNormalized: CGFloat(sticker.x)),
                                             y: geometry.designHeightLength(forNormalized: CGFloat(sticker.y))))
        return CGRect(x: center.x - size.width * sticker.anchor.x,
                      y: center.y - size.height * sticker.anchor.y,
                      width: size.width,
                      height: size.height)
    }
}
