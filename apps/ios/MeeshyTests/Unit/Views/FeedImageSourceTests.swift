import XCTest
import MeeshySDK
@testable import Meeshy

/// #26656 — une carte du fil télécharge UNE image, à sa taille.
final class FeedImageSourceTests: XCTestCase {

    private static let original = "https://cdn.test/photo.jpg"
    private static let thumbnail = "https://cdn.test/photo-thumb.jpg"

    private func variant(_ width: Int) -> String { "https://cdn.test/photo-\(width).webp" }

    private func photo(type: FeedMediaType = .image, thumbHash: String? = "hash", width: Int? = 4032,
                       variants: [Int] = [640, 1080], mimeType: String? = "image/jpeg",
                       thumbnailUrl: String? = FeedImageSourceTests.thumbnail) -> FeedMedia {
        FeedMedia(id: "m1", type: type, url: Self.original, thumbnailUrl: thumbnailUrl, thumbHash: thumbHash,
                  width: width, height: 3024,
                  imageVariants: variants.map { MeeshyImageVariant(width: $0, height: $0, url: variant($0), size: $0 * 40) },
                  mimeType: mimeType)
    }

    private func addresses(_ media: FeedMedia, onDevice: Set<String> = []) -> [String] {
        FeedImageSource.of(media, isOnDevice: onDevice.contains).addresses
    }

    func test_photoWithAThumbHash_asksOneImage_atTheSizeOfTheCard() {
        XCTAssertEqual(addresses(photo()), [variant(1080)])
    }

    func test_photoWithoutAThumbHash_keepsItsThumbnailWhileTheVariantArrives() {
        XCTAssertEqual(addresses(photo(thumbHash: nil)), [Self.thumbnail, variant(1080)])
    }

    func test_smallPhotoWithoutVariants_asksTheOriginalAlone() {
        XCTAssertEqual(addresses(photo(width: 600, variants: [])), [Self.original])
    }

    /// Une publication d'avant les variantes : son original est lourd, la vignette couvre l'attente.
    func test_heavyPhotoWithoutVariants_keepsItsThumbnail() {
        XCTAssertEqual(addresses(photo(variants: [])), [Self.thumbnail, Self.original])
    }

    /// L'auteur a déjà l'original qu'il vient d'envoyer : sa propre publication ne coûte rien.
    func test_originalAlreadyOnDevice_isShownWithoutAnyRequest() {
        XCTAssertEqual(addresses(photo(), onDevice: [Self.original]), [Self.original])
    }

    func test_animatedImage_keepsTheOriginal_whichIsTheOnlyOneThatMoves() {
        XCTAssertEqual(addresses(photo(width: 480, mimeType: "image/gif")), [Self.original])
    }

    func test_video_neverAsksItsFileAsAnImage() {
        XCTAssertEqual(addresses(photo(type: .video, variants: [], mimeType: "video/mp4")), [Self.thumbnail])
        XCTAssertEqual(addresses(photo(type: .video, variants: [], mimeType: "video/mp4", thumbnailUrl: nil)), [])
    }

    /// L'affichage et le préchargement demandent la MÊME adresse, sinon l'image se télécharge deux fois.
    func test_theCardAndThePrefetcher_shareTheRule() throws {
        let card = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/AnimatedAttachmentImage.swift"))
        let prefetcher = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/ViewModels/FeedMediaPrefetcher.swift"))

        XCTAssertTrue(card.contains("FeedImageSource.of(media)"))
        XCTAssertTrue(prefetcher.contains("FeedImageSource.of(media).addresses"))
    }
}
