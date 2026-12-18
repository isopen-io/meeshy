import SwiftUI
import MeeshySDK
import MeeshyUI

/// Lightweight, presentation-only view of an attached media item for the edit
/// sheet — maps from the SDK `FeedMedia` to just what the thumbnail strip needs.
struct EditablePostMedia: Identifiable, Equatable {
    enum Kind { case image, video, audio, document }
    let id: String
    let kind: Kind
    let previewURL: URL?
    /// Durée serveur-autoritaire, convertie en MILLISECONDES, quand connue — alimente le plancher de
    /// 3s de `ReelComposition` pour les vidéos/audios. `nil` pour les images
    /// et documents (jamais soumis à cette condition).
    let durationMs: Int?

    /// Pont vers le moteur de classification SDK (`ReelComposition`), pour que
    /// la sheet évalue la règle produit (video >=3s || audio >=3s || >= 2
    /// images) sur la même échelle de types que les composers.
    var feedMediaType: FeedMediaType {
        switch kind {
        case .image: return .image
        case .video: return .video
        case .audio: return .audio
        case .document: return .document
        }
    }

    init(_ media: FeedMedia) {
        self.id = media.id
        switch media.type {
        case .image: self.kind = .image
        case .video: self.kind = .video
        case .audio: self.kind = .audio
        case .document: self.kind = .document
        }
        let raw = media.thumbnailUrl ?? media.url
        self.previewURL = raw.flatMap { MeeshyConfig.resolveMediaURL($0) }
        // `FeedMedia.duration` est en SECONDES (`APIPost` divise par 1 000) :
        // la lire en millisecondes pesait une vidéo de 30 s « 30 ms », sous le
        // plancher de 3 s — et rouvrir un réel le rebasculait en POST (#9178).
        self.durationMs = media.duration.map { $0 * 1000 }
    }
}
