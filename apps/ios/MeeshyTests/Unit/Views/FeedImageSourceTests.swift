import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #26656 — une carte, un réel, un commentaire ou une case de message télécharge UNE image, à sa taille.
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

    private func piece(thumbHash: String? = "hash", width: Int? = 4032, variants: [Int] = [640, 1080, 1920],
                       mimeType: String = "image/jpeg", fileUrl: String = FeedImageSourceTests.original,
                       thumbnailUrl: String? = FeedImageSourceTests.thumbnail) -> MessageAttachment {
        MessageAttachment(id: "a1", mimeType: mimeType, fileUrl: fileUrl, width: width, height: 3024,
                          thumbnailUrl: thumbnailUrl, thumbHash: thumbHash,
                          imageVariants: variants.map { MeeshyImageVariant(width: $0, height: $0, url: variant($0), size: $0 * 40) })
    }

    private func addresses(_ piece: MessageAttachment, targetWidthPx: Int, onDevice: Set<String> = []) -> [String] {
        FeedImageSource.of(piece, targetWidthPx: targetWidthPx, isOnDevice: onDevice.contains).addresses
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

    // MARK: - Les réels et les commentaires

    /// Un réel est aussi large qu'une carte : il montre l'image de la carte, déjà téléchargée, et rien d'autre.
    func test_aReel_asksTheImageOfTheCard() {
        let shown = variant(1080)
        XCTAssertEqual(addresses(photo(variants: [640, 1080, 1920])), [shown])
        XCTAssertEqual(addresses(photo(variants: [640, 1080, 1920]), onDevice: [shown]), [shown])
    }

    /// Un commentaire est plus étroit : la variante au-dessous de celle du fil lui suffit.
    func test_aComment_asksOneImage_atItsOwnWidth() {
        let source = CommentMediaView.imageSource(for: photo(variants: [640, 1080, 1920]), isOnDevice: { _ in false })
        XCTAssertEqual(source.addresses, [variant(640)])
    }

    /// La photo que le fil vient de montrer ressert dans le commentaire : aucune variante de plus.
    func test_aComment_reusesTheWiderImageAlreadyOnDevice() {
        let source = CommentMediaView.imageSource(for: photo(), isOnDevice: { $0 == self.variant(1080) })
        XCTAssertEqual(source.addresses, [variant(1080)])
    }

    func test_anAnimatedComment_keepsTheOriginal() {
        let source = CommentMediaView.imageSource(for: photo(width: 480, mimeType: "image/gif"), isOnDevice: { _ in false })
        XCTAssertEqual(source.addresses, [Self.original])
    }

    // MARK: - Les pièces de message

    func test_aMessagePhoto_asksOneImage_atTheWidthOfItsCell() {
        XCTAssertEqual(addresses(piece(), targetWidthPx: 390), [variant(640)])
        XCTAssertEqual(addresses(piece(), targetWidthPx: 780), [variant(1080)])
    }

    func test_aMessagePhotoWithoutAThumbHash_keepsItsThumbnail() {
        XCTAssertEqual(addresses(piece(thumbHash: nil), targetWidthPx: 390), [Self.thumbnail, variant(640)])
    }

    /// Une image chiffrée ou ancienne n'a que son original : la vignette ne couvre l'attente que s'il est lourd.
    func test_aMessagePhotoWithoutVariants_keepsItsThumbnailOnlyWhenHeavy() {
        XCTAssertEqual(addresses(piece(variants: []), targetWidthPx: 780), [Self.thumbnail, Self.original])
        XCTAssertEqual(addresses(piece(width: 700, variants: []), targetWidthPx: 780), [Self.original])
    }

    func test_aMessageVideo_showsItsThumbnail_neverItsFile() {
        XCTAssertEqual(addresses(piece(variants: [], mimeType: "video/mp4"), targetWidthPx: 780), [Self.thumbnail])
        XCTAssertEqual(addresses(piece(variants: [], mimeType: "video/mp4", thumbnailUrl: nil), targetWidthPx: 780), [])
    }

    /// La case de la grille élit sa forme elle-même : l'étage d'attente suit la même règle.
    func test_showing_keepsTheThumbnailOfAHeavyOriginalAlone() {
        let waiting = { (shown: String, piece: MessageAttachment) in
            FeedImageSource.showing(shown, of: piece, targetWidthPx: 780, isOnDevice: { _ in false }).thumbnailURL
        }
        XCTAssertNil(waiting(variant(1080), piece()))
        XCTAssertNil(waiting(Self.original, piece(width: 700, variants: [])))
        XCTAssertEqual(waiting(Self.original, piece(variants: [])), Self.thumbnail)
    }

    /// Une case plus étroite que la miniature la montre seule ; l'original n'y vient que faute de mieux.
    func test_miniature_isTheThumbnailAlone() {
        XCTAssertEqual(FeedImageSource.miniature(of: piece()), Self.thumbnail)
        XCTAssertEqual(FeedImageSource.miniature(of: piece(thumbnailUrl: nil)), Self.original)
        XCTAssertNil(FeedImageSource.miniature(of: piece(mimeType: "video/mp4", thumbnailUrl: nil)))
    }

    /// Agrandir une case repart de l'image que la case montrait : elle est sur l'appareil, donc sans requête.
    func test_coveredFromDevice_waitsOnTheImageAlreadyThere() {
        let source = { (onDevice: Set<String>) in
            FeedImageSource.of(self.piece(), targetWidthPx: 1170, isOnDevice: onDevice.contains)
                .coveredFromDevice(self.piece(), isOnDevice: onDevice.contains).addresses
        }
        XCTAssertEqual(source([]), [variant(1920)])
        XCTAssertEqual(source([variant(640)]), [variant(640), variant(1920)])
        XCTAssertEqual(source([Self.thumbnail]), [Self.thumbnail, variant(1920)])
        XCTAssertEqual(source([variant(1920), variant(640)]), [variant(1920)])
    }

    // MARK: - L'image qui n'arrive pas

    /// La vignette dispensée par le ThumbHash reste connue sans être demandée : ni affichée d'avance, ni préchargée.
    func test_aPhotoWithAThumbHash_keepsItsThumbnailInReserve_withoutAskingIt() {
        for source in [FeedImageSource.of(photo(), isOnDevice: { _ in false }),
                       CommentMediaView.imageSource(for: photo(), isOnDevice: { _ in false }),
                       FeedImageSource.of(piece(), targetWidthPx: 780, isOnDevice: { _ in false })] {
            XCTAssertNil(source.thumbnailURL)
            XCTAssertEqual(source.reserveThumbnailURL, Self.thumbnail)
            XCTAssertFalse(source.addresses.contains(Self.thumbnail))
        }
    }

    /// Une vignette déjà demandée, déjà montrée ou jamais servie ne se garde pas en réserve.
    func test_theReserve_isEmpty_whenTheThumbnailIsAskedShownOrMissing() {
        let source = { (media: FeedMedia) in FeedImageSource.of(media, isOnDevice: { _ in false }).reserveThumbnailURL }
        XCTAssertNil(source(photo(thumbHash: nil)))
        XCTAssertNil(source(photo(type: .video, variants: [], mimeType: "video/mp4")))
        XCTAssertNil(source(photo(thumbnailUrl: nil)))
        XCTAssertNil(source(photo(width: 600, variants: [], thumbnailUrl: Self.original)))
    }

    /// Un plein format en échec laisse la place à la vignette, au lieu d'un flou sans fin : l'image reçoit les deux, et
    /// ne demande la seconde que faute de la première.
    @MainActor
    func test_theImage_receivesTheReserve_asAFallbackAlone() {
        let image = { (media: FeedMedia) in
            ProgressiveCachedImage(thumbHash: media.thumbHash, source: FeedImageSource.of(media, isOnDevice: { _ in false })) { Color.clear }
        }
        let covered = image(photo())
        XCTAssertEqual(covered.fullUrl, variant(1080))
        XCTAssertEqual(covered.thumbnailUrl, Self.thumbnail)
        XCTAssertEqual(covered.thumbnailStage, .whenUncovered)

        let heavy = image(photo(variants: []))
        XCTAssertEqual(heavy.thumbnailUrl, Self.thumbnail)
        XCTAssertEqual(heavy.thumbnailStage, .elected)
    }

    // MARK: - La vue visiteur

    /// Elle lit la fiche de la publication, qui sert l'empreinte ET les variantes : une photo coûte une image.
    func test_aServedPost_asksOneImage() throws {
        let served = """
        {"id":"pm1","mimeType":"image/jpeg","fileUrl":"\(Self.original)","width":4032,"height":3024,
         "thumbnailUrl":"\(Self.thumbnail)","thumbHash":"hash",
         "imageVariants":[{"width":640,"height":480,"url":"\(variant(640))","size":40000,"format":"webp"},
                          {"width":1080,"height":810,"url":"\(variant(1080))","size":120000,"format":"webp"}]}
        """
        let media = try JSONDecoder().decode(APIPostMedia.self, from: Data(served.utf8)).toFeedMedia()

        XCTAssertEqual(addresses(media), [variant(1080)])
    }

    // MARK: - Une passerelle plus ancienne (#9223)

    /// La réponse d'une ligne d'avant les variantes et le ThumbHash : l'original, sous sa vignette. Rien ne disparaît.
    func test_aResponseWithoutVariantsNorThumbHash_stillShowsItsImage() throws {
        let served = """
        {"id":"pm1","mimeType":"image/jpeg","fileUrl":"\(Self.original)","width":4032,"height":3024,
         "thumbnailUrl":"\(Self.thumbnail)"}
        """
        let media = try JSONDecoder().decode(APIPostMedia.self, from: Data(served.utf8)).toFeedMedia()

        XCTAssertEqual(addresses(media), [Self.thumbnail, Self.original])
        XCTAssertEqual(CommentMediaView.imageSource(for: media, isOnDevice: { _ in false }).addresses, [Self.thumbnail, Self.original])
    }

    /// Une photo d'avant l'empreinte, déjà déclinée en variantes : la vignette couvre l'attente, l'original ne part jamais.
    func test_aResponseWithoutThumbHash_asksItsThumbnailAndItsVariant() throws {
        let served = """
        {"id":"pm1","mimeType":"image/jpeg","fileUrl":"\(Self.original)","width":4032,"height":3024,
         "thumbnailUrl":"\(Self.thumbnail)",
         "imageVariants":[{"width":1080,"height":810,"url":"\(variant(1080))","size":120000,"format":"webp"}]}
        """
        let media = try JSONDecoder().decode(APIPostMedia.self, from: Data(served.utf8)).toFeedMedia()

        XCTAssertEqual(addresses(media), [Self.thumbnail, variant(1080)])
    }

    // MARK: - Un seul préchargement

    /// L'affichage et le préchargement demandent la MÊME adresse, sinon l'image se télécharge deux fois.
    func test_theCardAndThePrefetcher_shareTheRule() throws {
        let card = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/AnimatedAttachmentImage.swift"))
        let prefetcher = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/ViewModels/FeedMediaPrefetcher.swift"))

        XCTAssertTrue(card.contains("FeedImageSource.of(media)"))
        XCTAssertTrue(prefetcher.contains("FeedImageSource.of(media).addresses"))
    }

    // MARK: - Le son du post visible seulement (#26656)

    func test_nineAudioPosts_prefetchOneSound() {
        let posts = (0..<9).map { index in
            FeedPost(id: "p\(index)", author: "Zoe", content: "",
                     media: [FeedMedia(id: "m\(index)", type: .audio, url: "https://cdn.test/\(index).m4a")])
        }

        XCTAssertEqual(FeedMediaPrefetcher.audioToPrefetch(in: posts, center: "p2"), ["https://cdn.test/2.m4a"])
        XCTAssertEqual(FeedMediaPrefetcher.audioToPrefetch(in: posts, center: nil), [])
    }

    func test_theVisiblePostWithoutSound_prefetchesNone() {
        let posts = [FeedPost(id: "p0", author: "Zoe", content: ""),
                     FeedPost(id: "p1", author: "Zoe", content: "",
                              media: [FeedMedia(id: "m1", type: .audio, url: "https://cdn.test/1.m4a")])]

        XCTAssertEqual(FeedMediaPrefetcher.audioToPrefetch(in: posts, center: "p0"), [])
    }

    // MARK: - Les lectures du fil partent ensemble (#26655)

    /// L'une après l'autre, la seconde paie l'aller-retour de la première.
    func test_theFeedReads_leaveTogether() throws {
        let home = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/RootViewComponents.swift"))
        for reads in ["async let feedRefresh: Void = viewModel.refresh()",
                      "async let storyRefresh: Void = storyViewModel.loadStories(forceNetwork: true)",
                      "async let statusRefresh: Void = statusViewModel.loadStatuses()",
                      "async let storiesLoad: Void = storyViewModel.loadStories()",
                      "async let statusesLoad: Void = statusViewModel.loadStatuses()"] {
            XCTAssertTrue(home.contains(reads), reads)
        }

        let feed = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedView.swift"))
        XCTAssertTrue(feed.contains("async let feedRefresh: Void = viewModel.refresh()"))
        XCTAssertTrue(feed.contains("async let storyRefresh: Void = storyViewModel.loadStories(forceNetwork: true)"))
        for source in [home, feed] {
            XCTAssertFalse(source.contains("await viewModel.refresh()"), "le rafraîchissement ne bloque plus les stories")
        }
    }

    /// Aucun écran de publication ne nomme plus l'original et sa vignette lui-même.
    func test_reelsCommentsAndVisitors_shareTheRuleToo() throws {
        for (file, rule) in [("ReelsPlayerView+Carousel", "FeedImageSource.of(media)"),
                             ("ReelPrewarm", "FeedImageSource.of(media).url"),
                             ("CommentMediaView", "FeedImageSource.of(media, targetWidthPx: FeedImageSource.widthPx(points: imageMaxWidth)"),
                             ("VisitorContentView", "FeedImageSource.of(media)")] {
            let screen = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/\(file).swift"))
            XCTAssertTrue(screen.contains(rule), file)
            XCTAssertFalse(screen.contains("fullUrl: media.url"), "\(file) demande encore l'original")
        }
    }
}
