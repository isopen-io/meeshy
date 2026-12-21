import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #25225 — la fiche d'un autre montre aussitôt nos médias en commun déjà sur l'iPhone : la tuile élit son adresse par
/// la loi de la bulle (la variante que la conversation a mise en cache d'abord), la grille s'arrête à quatre lignes et
/// défile dedans, et chaque puce de type dit combien elle porte.
final class ProfileInCommonMediaSourceTests: XCTestCase {

    private let small = MeeshyImageVariant(width: 640, height: 480, url: "https://x/m1-640.webp", size: 21_000)
    private let large = MeeshyImageVariant(width: 1080, height: 810, url: "https://x/m1-1080.webp", size: 60_000)

    private func image(variants: [MeeshyImageVariant]? = nil, thumbnail: String? = "https://x/m1-thumb.jpg") -> InCommonMedia {
        InCommonMedia(id: "m1", kind: .image, fileUrl: "https://x/m1.jpg", thumbnailUrl: thumbnail,
                      width: 4032, height: 3024, imageVariants: variants)
    }

    // MARK: - L'adresse de la tuile

    func test_tileURL_aVariantTheBubbleCachedIsPaintedWithoutNetwork() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small, large]), targetWidthPx: 360,
                                                isOnDevice: { $0 == self.large.url })

        XCTAssertEqual(url, large.url)
    }

    /// Mesuré au simulateur le 2026-12-20 : la tuile élisait l'original de 4032 × 3024 déjà sur l'iPhone, son décodage
    /// échouait (`CVPixelBufferCreate` -6680) et la case restait sur son flou. Une tuile ne décode jamais 12 Mpx.
    func test_tileURL_aBigOriginalOnTheIPhoneNeverPaintsATile_theLightThumbnailDoes() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small]), targetWidthPx: 360,
                                                isOnDevice: { $0 == "https://x/m1.jpg" })

        XCTAssertEqual(url, "https://x/m1-thumb.jpg")
    }

    func test_tileURL_withoutThumbnailNorVariant_theOriginalStaysTheLastResort() {
        let url = ProfileInCommonTileSource.url(for: image(variants: nil, thumbnail: nil), targetWidthPx: 360,
                                                isOnDevice: { _ in false })

        XCTAssertEqual(url, "https://x/m1.jpg")
    }

    func test_tileURL_aCoveringVariantOnTheIPhoneWinsOverANetworkThumbnail() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small, large]), targetWidthPx: 360,
                                                isOnDevice: { $0 == self.small.url })

        XCTAssertEqual(url, small.url)
    }

    func test_tileURL_aThumbnailAlreadyOnTheIPhoneIsKept() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small]), targetWidthPx: 360,
                                                isOnDevice: { $0 == "https://x/m1-thumb.jpg" })

        XCTAssertEqual(url, "https://x/m1-thumb.jpg")
    }

    func test_tileURL_nothingOnTheIPhone_theLightThumbnailIsFetched() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small]), targetWidthPx: 360, isOnDevice: { _ in false })

        XCTAssertEqual(url, "https://x/m1-thumb.jpg")
    }

    func test_tileURL_nothingOnTheIPhoneAndNoThumbnail_theCoveringVariantIsFetched() {
        let url = ProfileInCommonTileSource.url(for: image(variants: [small, large], thumbnail: nil), targetWidthPx: 360,
                                                isOnDevice: { _ in false })

        XCTAssertEqual(url, small.url)
    }

    /// La tuile annonçait la taille de l'ORIGINAL (4,2 Mo) en chargeant une vignette de quelques Ko : sur réseau
    /// mobile, l'exemption des petits médias ne jouait jamais. La taille dite est celle de ce qu'on charge.
    func test_tileByteSize_isTheSizeOfWhatIsLoaded_neverTheOriginalsForAThumbnail() {
        let media = InCommonMedia(id: "m1", kind: .image, fileSize: 4_222_970, fileUrl: "https://x/m1.jpg",
                                  thumbnailUrl: "https://x/m1-thumb.jpg", width: 4032, height: 3024, imageVariants: [small])

        XCTAssertNil(ProfileInCommonTileSource.byteSize(of: media, loading: "https://x/m1-thumb.jpg"))
        XCTAssertEqual(ProfileInCommonTileSource.byteSize(of: media, loading: small.url), 21_000)
        XCTAssertEqual(ProfileInCommonTileSource.byteSize(of: media, loading: "https://x/m1.jpg"), 4_222_970)
    }

    /// Mesuré au simulateur le 2026-12-20 : les QUATRE cases restées floues étaient exactement les quatre médias de
    /// plus de 100 Ko (deux cœurs de 219 Ko, un sticker de 105 Ko, un GIF de 177 Ko). La règle des gros fichiers
    /// gardait leur tuile sur l'aperçu flouté. Une vignette ou une variante est un APERÇU, légère par construction :
    /// elle se charge toujours ; seul l'original reste soumis à la règle.
    func test_tileAlwaysLoads_aPreview_butLeavesTheOriginalToTheDownloadRule() {
        let media = InCommonMedia(id: "m1", kind: .image, fileSize: 218_907, fileUrl: "https://x/m1.png",
                                  thumbnailUrl: "https://x/m1-thumb.webp", width: 1002, height: 930, imageVariants: [small])

        XCTAssertTrue(ProfileInCommonTileSource.alwaysLoads(media, loading: "https://x/m1-thumb.webp"))
        XCTAssertTrue(ProfileInCommonTileSource.alwaysLoads(media, loading: small.url))
        XCTAssertFalse(ProfileInCommonTileSource.alwaysLoads(media, loading: "https://x/m1.png"))
        XCTAssertFalse(ProfileInCommonTileSource.alwaysLoads(media, loading: nil))
    }

    func test_tileURL_aVideoShowsItsPosterNeverItsFile() {
        let video = InCommonMedia(id: "v1", kind: .video, fileUrl: "https://x/v1.mp4", thumbnailUrl: "https://x/v1.jpg")

        let url = ProfileInCommonTileSource.url(for: video, targetWidthPx: 360, isOnDevice: { $0 == "https://x/v1.mp4" })

        XCTAssertEqual(url, "https://x/v1.jpg")
    }

    // MARK: - La grille bornée

    func test_grid_twelveTilesTakeTheirNaturalHeight() {
        XCTAssertFalse(ProfileInCommonMediaGrid.scrolls(count: 12))
        XCTAssertNil(ProfileInCommonMediaGrid.frameHeight(count: 12, width: 360))
    }

    func test_grid_beyondFourLinesTheFrameStopsAtFourSquareLinesAndScrollsInside() {
        let width = 360.0
        let gap = MeeshyMediaGridRecipe.spacingValue(.regular, width: width)
        let side = MeeshyMediaGridPlacement.columnWidth(columns: 3, spacing: gap, width: width)

        XCTAssertTrue(ProfileInCommonMediaGrid.scrolls(count: 13))
        XCTAssertEqual(ProfileInCommonMediaGrid.frameHeight(count: 13, width: width) ?? 0, 4 * side + 3 * gap, accuracy: 0.001)
    }

    func test_grid_anUnmeasuredWidthKeepsTheScrollingContainer_atZeroHeight() {
        XCTAssertEqual(ProfileInCommonMediaGrid.frameHeight(count: 40, width: 0), 0)
    }

    // MARK: - Les comptes en tête

    @MainActor
    func test_filterTitle_carriesTheCountOfItsKind() {
        XCTAssertEqual(ProfileInCommonCopy.filterTitle(.image, count: 200),
                       "\(ProfileInCommonCopy.filter(.image)) · \(200.formatted())")
    }

    func test_list_fiveRowsAtMost_thenItScrollsInsideItsFrame() {
        XCTAssertNil(ProfileInCommonMediaList.frameHeight(count: 5, rowHeight: 60))
        let gap = ProfileInCommonMediaList.gap
        let estimated = ProfileInCommonMediaList.estimatedRowHeight
        XCTAssertEqual(ProfileInCommonMediaList.frameHeight(count: 9, rowHeight: 0), 5 * estimated + 4 * gap)
        XCTAssertEqual(ProfileInCommonMediaList.frameHeight(count: 9, rowHeight: 60), 5 * 60 + 4 * gap)
    }

    func test_list_theNextPageIsAskedNearTheEnd_notBefore() {
        XCTAssertFalse(ProfileInCommonMediaList.reachesEnd(index: 10, count: 30))
        XCTAssertTrue(ProfileInCommonMediaList.reachesEnd(index: 27, count: 30))
        XCTAssertTrue(ProfileInCommonMediaList.reachesEnd(index: 0, count: 1))
    }

    @MainActor
    func test_fileLine_saysTheSizeAndNothingWithout() {
        XCTAssertNil(ProfileInCommonCopy.fileDetail(size: nil))
        XCTAssertEqual(ProfileInCommonCopy.fileDetail(size: 2_048_000), MediaFormat.bytes(Int64(2_048_000)))
    }

    @MainActor
    func test_mediaTotal_saysTheCountInFrontOfTheTitleLikePublications() {
        let total = ProfileInCommonCopy.mediaTotal(118)

        XCTAssertTrue(total.contains(118.formatted()))
        XCTAssertNotEqual(total, 118.formatted())
    }

    @MainActor
    func test_conversationsTotal_saysTheConversationsInFrontOfEnCommon_andNothingWithoutOne() {
        XCTAssertEqual(ProfileInCommonCopy.conversationsTotal(4), ProfileInCommonCopy.figure(.conversations(4)))
        XCTAssertNil(ProfileInCommonCopy.conversationsTotal(0))
    }

    @MainActor
    func test_filterTitle_anUncountedKindKeepsItsBareName() {
        XCTAssertEqual(ProfileInCommonCopy.filterTitle(.file, count: nil), ProfileInCommonCopy.filter(.file))
    }

    // MARK: - Le plan des tuiles, calculé une fois et hors du fil principal (#25254)

    /// Avant : chaque tuile cherchait son média dans toute la liste et interrogeait le disque, à CHAQUE rendu de la
    /// section (dix par seconde pendant un vocal). Le plan se calcule une fois par jeu de médias et par largeur.
    func test_tilePlan_givesEachTileTheSameChoiceAsTheTileRule() {
        let photo = InCommonMedia(id: "m1", kind: .image, fileSize: 4_222_970, fileUrl: "https://x/m1.jpg",
                                  thumbnailUrl: "https://x/m1-thumb.jpg", thumbHash: "h1", width: 4032, height: 3024, imageVariants: [small, large])
        let video = InCommonMedia(id: "v1", kind: .video, fileUrl: "https://x/v1.mp4", thumbnailUrl: "https://x/v1.jpg")
        let probe: (String) -> Bool = { $0 == self.large.url }

        let plan = ProfileInCommonTilePlan.make(items: [photo, video], targetWidthPx: 700, isOnDevice: probe)

        XCTAssertEqual(plan["m1"], ProfileInCommonTilePlan.Tile(url: large.url, thumbHash: "h1", autoLoad: true, byteSize: 60_000))
        XCTAssertEqual(plan["v1"]?.url, "https://x/v1.jpg")
        XCTAssertEqual(plan["m1"]?.url, ProfileInCommonTileSource.url(for: photo, targetWidthPx: 700, isOnDevice: probe))
    }

    func test_tilePlan_asksTheDiskOnlyForCoveringVariants_onceEach() {
        var asked: [String] = []
        let photo = InCommonMedia(id: "m1", kind: .image, fileUrl: "https://x/m1.jpg", thumbnailUrl: "https://x/m1-thumb.jpg",
                                  width: 4032, height: 3024, imageVariants: [small, large])

        _ = ProfileInCommonTilePlan.make(items: [photo], targetWidthPx: 700, isOnDevice: { asked.append($0); return false })

        XCTAssertEqual(asked, [large.url])
    }

    func test_tilePlanKey_changesWithTheMediaOrTheWidth_notOtherwise() {
        let a = ProfileInCommonTilePlan.Key(ids: ["m1", "m2"], targetWidthPx: 350)

        XCTAssertEqual(a, ProfileInCommonTilePlan.Key(ids: ["m1", "m2"], targetWidthPx: 350))
        XCTAssertNotEqual(a, ProfileInCommonTilePlan.Key(ids: ["m1", "m2", "m3"], targetWidthPx: 350))
        XCTAssertNotEqual(a, ProfileInCommonTilePlan.Key(ids: ["m1", "m2"], targetWidthPx: 700))
    }

    /// Le conteneur (cadre qui défile ou non) se choisit d'après le NOMBRE seul : décidé avant toute mesure, il ne
    /// change plus de forme à la première largeur connue, et la grille n'est plus reconstruite (#25254).
    func test_containerChoice_dependsOnTheCountOnly() {
        XCTAssertFalse(ProfileInCommonMediaGrid.scrolls(count: 12))
        XCTAssertTrue(ProfileInCommonMediaGrid.scrolls(count: 13))
        XCTAssertFalse(ProfileInCommonMediaList.scrolls(count: 5))
        XCTAssertTrue(ProfileInCommonMediaList.scrolls(count: 6))
        XCTAssertEqual(ProfileInCommonMediaGrid.frameHeight(count: 13, width: 0), 0)
        XCTAssertNotNil(ProfileInCommonMediaList.frameHeight(count: 6, rowHeight: 0))
    }
}
