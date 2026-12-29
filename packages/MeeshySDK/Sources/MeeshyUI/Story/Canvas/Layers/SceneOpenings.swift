import CoreGraphics
import Foundation
import QuartzCore
import MeeshySDK

// MARK: - Ce qu'une scène LUE laisse ouvrir (#25072, #25084, #26805, #26806)

/// **Les objets d'une scène qui répondent au toucher en lecture** : un lieu
/// ouvre sa carte, un lien sa page, la carte d'une publication cette
/// publication, une mention le profil de la personne.
///
/// Une lecture du document et rien d'autre : l'app décide comment chacun
/// s'ouvre et ce qui se compte.
public struct SceneOpenings {
    public let locations: [StoryLocationObject]
    public let links: [StorySceneLinkFrame.Posed]
    public let cards: [Card]
    public let mentions: [StorySceneMentionFrame.Posed]

    /// La carte d'une publication posée, et l'adresse qu'elle ouvre.
    public struct Card: Identifiable {
        public let posed: StorySceneLinkFrame.Posed
        public let publication: SceneContentRef
        public var id: String { posed.id }
    }

    public init(effects: StoryEffects) {
        let addresses = StorySceneLinkFrame.links(in: effects.stickerObjects ?? [])
        locations = effects.locationObjects
        cards = addresses.compactMap { posed in
            SceneContentRef(sticker: posed.sticker).map { Card(posed: posed, publication: $0) }
        }
        links = addresses.filter { SceneContentRef(sticker: $0.sticker) == nil }
        mentions = StorySceneMentionFrame.mentions(in: effects.textObjects)
    }

    /// `nil` : la scène n'a rien à ouvrir. La plupart n'ont que des médias et du
    /// texte : elles se lisent sans convertir le document.
    public init?(document: CanvasV3, sceneIndex: Int) {
        guard document.scenes.indices.contains(sceneIndex),
              document.scenes[sceneIndex].objects.contains(where: Self.mayOpen) else { return nil }
        self.init(effects: StoryEffects(rendering: document, sceneIndex: sceneIndex))
        guard !isEmpty else { return nil }
    }

    public var isEmpty: Bool { locations.isEmpty && links.isEmpty && cards.isEmpty && mentions.isEmpty }

    private static func mayOpen(_ object: ObjectV3) -> Bool {
        switch object.kind {
        case .sticker, .place: return true
        case .text: return object.payload["referenceUserId"] != nil
        default: return false
        }
    }
}

// MARK: - Où se touche une mention

/// **Le cadre d'une mention, mesuré comme elle est DESSINÉE** : la couche de
/// texte elle-même, posée hors écran, avec son cadre, son échelle et sa rotation.
public enum StorySceneMentionFrame {

    /// Une mention posée et la personne qu'elle nomme.
    public struct Posed: Identifiable {
        public let text: StoryTextObject
        public let userId: String
        public var id: String { text.id }

        /// Le pseudo écrit sur le badge ; `nil` si l'auteur a changé ses mots.
        public var handle: String? {
            let label = text.text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard label.hasPrefix("@"), label.count > 1, !label.contains(where: \.isWhitespace) else { return nil }
            return String(label.dropFirst())
        }
    }

    public static func mentions(in texts: [StoryTextObject]) -> [Posed] {
        texts.compactMap { text in
            guard let userId = text.referenceUserId, !userId.isEmpty else { return nil }
            return Posed(text: text, userId: userId)
        }
    }

    @MainActor
    public static func frame(for text: StoryTextObject, canvasSize: CGSize) -> CGRect {
        guard canvasSize.width > 0, canvasSize.height > 0 else { return .zero }
        let layer = StoryTextLayer()
        layer.configure(with: text, geometry: CanvasGeometry(renderSize: canvasSize), mode: .edit, renderScale: 1)
        return layer.frame
    }
}
