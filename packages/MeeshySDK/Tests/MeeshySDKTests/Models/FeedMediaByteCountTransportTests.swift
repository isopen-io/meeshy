import Foundation
import Testing
@testable import MeeshySDK

/// **La taille d'un média de publication voyage jusqu'au bouton** (#21831, règle 9 de #21517) : `FeedMedia` ne
/// gardait que sa taille FORMATÉE (« 2,4 Mo »), et `toMessageAttachment()` posait `fileSize: 0` — aucun son ni
/// aucune vidéo de publication, commentaire, réel ou carte ne pouvait écrire sa taille sur son bouton.
@Suite("La taille en octets d'un média de publication")
struct FeedMediaByteCountTransportTests {

    @Test("APIPostMedia.toFeedMedia garde les octets, et le pont vers la pièce jointe les remet")
    func apiPostMedia_transportsTheByteCount() throws {
        let json = """
        {"id":"pm1","mimeType":"audio/mpeg","fileUrl":"https://cdn.meeshy.me/x.mp3","fileSize":2400000}
        """
        let api = try JSONDecoder().decode(APIPostMedia.self, from: Data(json.utf8))
        #expect(api.toFeedMedia().byteCount == 2_400_000)
        #expect(api.toFeedMedia().toMessageAttachment().fileSize == 2_400_000)
    }

    @Test("sans taille servie, la pièce jointe garde zéro")
    func withoutAServedSize_theAttachmentKeepsZero() {
        #expect(FeedMedia(type: .audio, url: "https://cdn.meeshy.me/x.mp3").toMessageAttachment().fileSize == 0)
    }

    @Test("aller-retour Codable conserve les octets, et un blob d'avant le champ se décode")
    func codable_roundTripAndLegacyBlob() throws {
        let media = FeedMedia(type: .audio, url: "https://cdn.meeshy.me/x.mp3", byteCount: 512)
        let data = try JSONEncoder().encode(media)
        #expect(try JSONDecoder().decode(FeedMedia.self, from: data).byteCount == 512)
        let legacy = """
        {"id":"m1","type":"audio","url":"https://cdn.meeshy.me/x.mp3","thumbnailColor":"4ECDC4","fileSize":"2,4 Mo"}
        """
        #expect(try JSONDecoder().decode(FeedMedia.self, from: Data(legacy.utf8)).byteCount == nil)
    }
}
