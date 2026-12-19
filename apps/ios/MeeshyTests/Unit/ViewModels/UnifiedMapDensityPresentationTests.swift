import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// La couche Publications telle qu'elle se peint (#21324, vues P1, P2, P5) : une teinte par type mêlée selon les parts,
/// vive selon la quantité ; des seaux de teinte en nombre borné ; une cellule masquée qui ne s'ouvre jamais.
@MainActor
final class UnifiedMapDensityPresentationTests: XCTestCase {

    private typealias Palette = UnifiedMapDensityPalette

    private func cell(_ latitude: Double, _ longitude: Double = 0, post: Int = 0, reel: Int = 0,
                      story: Int = 0) -> UnifiedMapDensityCell {
        UnifiedMapDensityCell(latitude: latitude, longitude: longitude,
                              counts: [.post: post, .reel: reel, .story: story], total: post + reel + story)
    }

    private func masked(_ latitude: Double, _ longitude: Double = 0) -> UnifiedMapDensityCell {
        UnifiedMapDensityCell(latitude: latitude, longitude: longitude, counts: nil, total: 1)
    }

    private let all = Set(PublicationKind.allCases)

    // MARK: - La teinte

    func test_tint_singleKind_returnsKindColorAtVividness() {
        let tint = Palette.tint(.typed(shares: [.reel: 1], intensity: 0.5))
        let reel = Palette.color(of: .reel)

        XCTAssertEqual(tint.red, reel.red, accuracy: 0.0001)
        XCTAssertEqual(tint.green, reel.green, accuracy: 0.0001)
        XCTAssertEqual(tint.blue, reel.blue, accuracy: 0.0001)
        XCTAssertEqual(tint.alpha, UnifiedMapDensity.vividness(intensity: 0.5), accuracy: 0.0001)
    }

    func test_tint_mixedShares_blendsByShare() {
        let tint = Palette.tint(.typed(shares: [.post: 0.25, .story: 0.75], intensity: 1))
        let post = Palette.color(of: .post), story = Palette.color(of: .story)

        XCTAssertEqual(tint.red, post.red * 0.25 + story.red * 0.75, accuracy: 0.0001)
        XCTAssertEqual(tint.green, post.green * 0.25 + story.green * 0.75, accuracy: 0.0001)
        XCTAssertEqual(tint.blue, post.blue * 0.25 + story.blue * 0.75, accuracy: 0.0001)
    }

    func test_tint_neutral_isGreyWithoutKindHue() {
        let tint = Palette.tint(.neutral)

        XCTAssertEqual(tint.red, tint.green, accuracy: 0.08, "le neutre ne penche vers aucun type")
        XCTAssertEqual(tint.green, tint.blue, accuracy: 0.08)
        XCTAssertEqual(tint.alpha, Palette.neutralAlpha, accuracy: 0.0001)
        PublicationKind.allCases.forEach { kind in
            XCTAssertNotEqual(tint, Palette.tint(.typed(shares: [kind: 1], intensity: 0)))
        }
    }

    func test_color_ofEachKind_matchesTheThemeTokens() {
        XCTAssertEqual(Palette.color(of: .post), Palette.components(hex: MeeshyColors.publicationPostHex))
        XCTAssertEqual(Palette.color(of: .reel), Palette.components(hex: MeeshyColors.publicationReelHex))
        XCTAssertEqual(Palette.color(of: .story), Palette.components(hex: MeeshyColors.publicationStoryHex))
        XCTAssertEqual(Set(PublicationKind.allCases.map(Palette.color(of:))).count, 3, "trois types, trois teintes")
    }

    func test_bucket_nearbyPaints_shareOneBucket() {
        let first = Palette.bucket(.typed(shares: [.post: 0.52, .reel: 0.48], intensity: 0.81))
        let second = Palette.bucket(.typed(shares: [.post: 0.48, .reel: 0.52], intensity: 0.94))

        XCTAssertEqual(first, second, "deux cellules presque pareilles tombent dans le même seau")
    }

    func test_bucket_differentDominantKind_separatesBuckets() {
        let reels = Palette.bucket(.typed(shares: [.reel: 0.9, .post: 0.1], intensity: 1))
        let posts = Palette.bucket(.typed(shares: [.post: 0.9, .reel: 0.1], intensity: 1))

        XCTAssertNotEqual(reels, posts)
    }

    func test_bucket_faintCell_staysVisible() {
        let faint = Palette.bucket(.typed(shares: [.story: 1], intensity: 0.01))

        XCTAssertGreaterThanOrEqual(faint.alpha, UnifiedMapDensity.vividness(intensity: 0))
    }

    // MARK: - Le dégradé diffus (#21420)

    func test_diffusion_fadesToNothingAtItsEdge() {
        let stops = UnifiedMapDensityDiffusion.stops(alpha: 0.8)

        XCTAssertEqual(stops.first?.location, 0)
        XCTAssertEqual(stops.first?.alpha ?? 0, 0.8, accuracy: 0.0001)
        XCTAssertEqual(stops.last?.location, 1)
        XCTAssertEqual(stops.last?.alpha, 0, "un halo qui ne s'éteint pas à son bord dessine un disque net")
    }

    func test_diffusion_onlyEverFades_fromCentreToEdge() {
        let alphas = UnifiedMapDensityDiffusion.stops(alpha: 0.6).map(\.alpha)

        XCTAssertEqual(alphas, alphas.sorted(by: >))
        XCTAssertGreaterThan(alphas.count, 2, "un seul palier ferait un cône, pas une nappe")
    }

    func test_diffusion_reachesPastTheCell_soNeighboursMerge() {
        XCTAssertGreaterThan(UnifiedMapDensityDiffusion.reachInCells, 0.5,
                             "à une demi-cellule, deux voisines se touchent sans se fondre : une mosaïque")
        XCTAssertLessThanOrEqual(UnifiedMapDensityDiffusion.reachInCells, 1.5)
    }

    func test_diffusion_holdsItsTintAcrossTheCore_soTheZoneReadsAsAPlace() {
        let stops = UnifiedMapDensityDiffusion.stops(alpha: 1)
        let core = stops.filter { $0.location <= 0.4 }

        XCTAssertTrue(core.allSatisfy { $0.alpha >= 0.9 },
                      "un cœur qui pâlit dès le centre ne laisse qu'un voile sans contour (retour porteur 2026-12-04)")
    }

    func test_diffusion_reach_staysCloseToTheCell_soZonesStaySeparate() {
        XCTAssertLessThanOrEqual(UnifiedMapDensityDiffusion.reachInCells, 0.8,
                                 "à presque une cellule, toutes les zones se fondent en une seule nappe")
    }

    func test_diffusion_reach_scalesWithTheCell() {
        XCTAssertEqual(UnifiedMapDensityDiffusion.reachDegrees(cellDegrees: 0.1),
                       0.1 * UnifiedMapDensityDiffusion.reachInCells, accuracy: 0.000001)
    }

    // MARK: - Les seaux

    func test_patches_manyCells_groupIntoABoundedNumberOfBuckets() {
        let cells: [UnifiedMapDensityCell] = (0..<400).map { (index: Int) -> UnifiedMapDensityCell in
            let posts: Int = 3 + index % 17
            let reels: Int = 3 + index % 11
            let stories: Int = 3 + index % 7
            return cell(Double(index), post: posts, reel: reels, story: stories)
        }

        let patches = UnifiedMapDensityLayout.patches(cells, enabled: all, peak: UnifiedMapDensity.peak(cells, enabled: all))

        XCTAssertEqual(patches.flatMap(\.cells).count, 400, "aucune cellule peinte ne se perd")
        XCTAssertLessThanOrEqual(patches.count, 64, "le nombre de calques reste borné quel que soit le nombre de cellules")
        XCTAssertEqual(Set(patches.map(\.tint)).count, patches.count, "un seau par teinte")
    }

    func test_patches_kindSwitchedOff_dropsCellsOfThatKindOnly() {
        let cells = [cell(0, reel: 9), cell(1, story: 9)]

        let patches = UnifiedMapDensityLayout.patches(cells, enabled: [.story], peak: 9)

        XCTAssertEqual(patches.flatMap(\.cells).map(\.latitude), [1])
    }

    func test_patches_maskedCell_isPaintedNeutralOnlyWhenEveryKindIsOn() {
        let cells = [masked(0)]

        let allOn = UnifiedMapDensityLayout.patches(cells, enabled: all, peak: 0)
        let filtered = UnifiedMapDensityLayout.patches(cells, enabled: [.post, .reel], peak: 0)

        XCTAssertEqual(allOn.map(\.tint), [Palette.tint(.neutral)])
        XCTAssertTrue(filtered.isEmpty)
    }

    // MARK: - Le toucher d'une zone

    func test_hit_pointInsideCell_returnsThatCell() {
        let cells = [cell(0, 0, post: 5), cell(1, 0, reel: 5)]

        let hit = UnifiedMapDensityLayout.hit(UnifiedMapPoint(latitude: 0.9, longitude: 0.2), cells: cells,
                                              cellSize: .region, enabled: all)

        XCTAssertEqual(hit?.latitude, 1)
    }

    func test_hit_pointOnSharedEdge_returnsTheNorthernCellOnly() {
        let cells = [cell(0, 0, post: 5), cell(1, 0, reel: 5)]

        let hit = UnifiedMapDensityLayout.hit(UnifiedMapPoint(latitude: 0.5, longitude: 0), cells: cells,
                                              cellSize: .region, enabled: all)

        XCTAssertEqual(hit?.latitude, 1, "le bord sud appartient à la cellule, le bord nord à sa voisine")
    }

    func test_hit_pointOutsideEveryCell_returnsNil() {
        let cells = [cell(0, 0, post: 5)]

        XCTAssertNil(UnifiedMapDensityLayout.hit(UnifiedMapPoint(latitude: 3, longitude: 0), cells: cells,
                                                 cellSize: .region, enabled: all))
    }

    func test_hit_unpaintedCell_returnsNil() {
        let cells = [cell(0, 0, reel: 5)]

        XCTAssertNil(UnifiedMapDensityLayout.hit(UnifiedMapPoint(latitude: 0, longitude: 0), cells: cells,
                                                 cellSize: .region, enabled: [.post]),
                     "un type éteint ne laisse pas de zone fantôme à toucher")
    }

    func test_hit_countlessCell_opensItsZone() {
        let cells = [masked(0)]

        XCTAssertEqual(UnifiedMapDensityLayout.hit(UnifiedMapPoint(latitude: 0, longitude: 0), cells: cells,
                                                   cellSize: .region, enabled: all)?.latitude, 0,
                       "toucher une zone qui contient des publications l'ouvre, même servie sans compte (#21598)")
    }

    func test_corners_cell_spanOneMeshAroundItsCenter() {
        let corners = UnifiedMapDensityLayout.corners(of: cell(10, 20, post: 3), cellSize: .region)

        XCTAssertEqual(corners.count, 4)
        XCTAssertEqual(corners.map(\.latitude).min(), 9.5)
        XCTAssertEqual(corners.map(\.latitude).max(), 10.5)
        XCTAssertEqual(corners.map(\.longitude).min(), 19.5)
        XCTAssertEqual(corners.map(\.longitude).max(), 20.5)
    }

    // MARK: - Le cadre lu depuis la carte

    func test_frame_fromViewport_takesCenterAndHalfTheWidestSpan() {
        let viewport = LocationMapViewport(centerLatitude: 0, centerLongitude: 2, latitudeDelta: 0.2,
                                           longitudeDelta: 0.1, width: 390, height: 780)

        let frame = UnifiedMapFrame(viewport: viewport)

        XCTAssertEqual(frame.center, UnifiedMapPoint(latitude: 0, longitude: 2))
        XCTAssertEqual(frame.radiusKm, 0.1 * 111.32, accuracy: 0.01)
    }
}
