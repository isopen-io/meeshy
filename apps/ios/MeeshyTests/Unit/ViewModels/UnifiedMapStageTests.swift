import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce que l'écran de la carte unifiée monte (#21326) : les états E1 à E4 (planche), la liste des zones, la rangée de
/// fiches, la personne attendue qui ne partage pas, et la disposition (rail, ou colonne libellée sur grand écran).
@MainActor
final class UnifiedMapStageTests: XCTestCase {

    private func notices(people: LoadState = .loaded, publications: LoadState = .loaded, isOffline: Bool = false,
                         isLocationRefused: Bool = false, railCount: Int = 2) -> UnifiedMapNotices {
        UnifiedMapNotices.make(peopleState: people, publicationsState: publications, isOffline: isOffline,
                               isLocationRefused: isLocationRefused, railCount: railCount)
    }

    private func stage(mode: UnifiedMapPublicationMode = .density, selected: String? = nil, rail: [String] = ["awa", "lina"],
                       opening: UnifiedMapOpening = .people, people: LoadState = .loaded,
                       absentDismissed: Bool = false) -> UnifiedMapStage {
        UnifiedMapStage.make(mode: mode, selectedPersonId: selected, rail: rail, opening: opening, peopleState: people,
                             absentDismissed: absentDismissed)
    }

    // MARK: - Les états (E1 à E4)

    func test_notices_allGood_nothingShown() {
        let shown = notices()

        XCTAssertTrue(shown.banners.isEmpty)
        XCTAssertFalse(shown.showsRailSkeleton)
        XCTAssertFalse(shown.showsEmptyFriends)
    }

    func test_notices_offline_singleOfflineBanner() {
        let shown = notices(people: .offline, publications: .error("publications"), isOffline: true)

        XCTAssertEqual(shown.banners, [.offline])
    }

    func test_notices_peopleErrorOnly_namesThatLayerAlone() {
        XCTAssertEqual(notices(people: .error("people")).banners, [.layerFailed(.people)])
    }

    func test_notices_publicationsErrorOnly_namesThatLayerAlone() {
        XCTAssertEqual(notices(publications: .error("publications")).banners, [.layerFailed(.publications)])
    }

    func test_notices_bothLayersFail_eachHasItsBanner() {
        XCTAssertEqual(notices(people: .error("people"), publications: .error("publications")).banners,
                       [.layerFailed(.people), .layerFailed(.publications)])
    }

    func test_notices_locationRefused_isSaidWithoutHidingTheRest() {
        let shown = notices(publications: .error("publications"), isLocationRefused: true)

        XCTAssertEqual(shown.banners, [.layerFailed(.publications), .locationRefused])
    }

    func test_notices_loadedNoOne_showsEmptyFriends() {
        let shown = notices(railCount: 0)

        XCTAssertTrue(shown.showsEmptyFriends)
        XCTAssertFalse(shown.showsRailSkeleton)
    }

    func test_notices_loadingColdCache_showsSkeleton_notEmpty() {
        let shown = notices(people: .loading, railCount: 0)

        XCTAssertTrue(shown.showsRailSkeleton)
        XCTAssertFalse(shown.showsEmptyFriends)
    }

    func test_notices_refreshingWithCache_noSkeleton() {
        XCTAssertFalse(notices(people: .cachedStale, railCount: 3).showsRailSkeleton)
        XCTAssertFalse(notices(people: .loading, railCount: 3).showsRailSkeleton)
    }

    func test_notices_offlineNoOne_neitherSkeletonNorEmpty() {
        let shown = notices(people: .offline, isOffline: true, railCount: 0)

        XCTAssertFalse(shown.showsRailSkeleton)
        XCTAssertFalse(shown.showsEmptyFriends, "hors ligne, on ne sait pas que personne ne partage")
    }

    // MARK: - Ce qui se monte

    func test_stage_listMode_showsTheZoneList() {
        XCTAssertTrue(stage(mode: .list).showsZoneList)
        XCTAssertFalse(stage(mode: .density).showsZoneList)
        XCTAssertFalse(stage(mode: .pins).showsZoneList)
    }

    func test_stage_noOneChosen_noCards() {
        XCTAssertFalse(stage(selected: nil).showsCards)
    }

    func test_stage_someoneChosen_showsCards() {
        XCTAssertTrue(stage(selected: "lina").showsCards)
    }

    func test_stage_chosenPersonNotLocated_noCards() {
        XCTAssertFalse(stage(selected: "zoe").showsCards)
    }

    func test_stage_listMode_cardsYieldToTheList() {
        XCTAssertFalse(stage(mode: .list, selected: "lina").showsCards)
    }

    // MARK: - La personne attendue qui ne partage pas

    func test_stage_personOpening_notSharingAfterTheReading_saysSo() {
        let opening = UnifiedMapOpening.person(userId: "zoe", displayName: "Zoé")

        XCTAssertEqual(stage(opening: opening).absentPersonId, "zoe")
    }

    func test_stage_personOpening_beforeTheReading_saysNothingYet() {
        let opening = UnifiedMapOpening.person(userId: "zoe", displayName: "Zoé")

        XCTAssertNil(stage(opening: opening, people: .loading).absentPersonId)
        XCTAssertNil(stage(opening: opening, people: .cachedStale).absentPersonId)
    }

    func test_stage_personOpening_located_saysNothing() {
        XCTAssertNil(stage(opening: .person(userId: "lina", displayName: "Lina")).absentPersonId)
    }

    func test_stage_personOpening_dismissed_staysGone() {
        let opening = UnifiedMapOpening.person(userId: "zoe", displayName: "Zoé")

        XCTAssertNil(stage(opening: opening, absentDismissed: true).absentPersonId)
    }

    func test_stage_otherOpenings_neverAbsent() {
        XCTAssertNil(stage(rail: [], opening: .people).absentPersonId)
        XCTAssertNil(stage(rail: [], opening: .feed).absentPersonId)
    }

    // MARK: - La disposition

    func test_layout_phoneWidth_compact() {
        XCTAssertEqual(UnifiedMapLayout.make(width: 393), .compact)
    }

    func test_layout_narrowTabletPanel_compact() {
        XCTAssertEqual(UnifiedMapLayout.make(width: 520), .compact)
    }

    func test_layout_wide_column() {
        XCTAssertEqual(UnifiedMapLayout.make(width: 1024), .column)
    }

    // MARK: - Qui voit ma position

    func test_viewers_none_noCapsule() {
        XCTAssertNil(UnifiedMapViewers.count(recipients: 0))
    }

    func test_viewers_some_countsThem() {
        XCTAssertEqual(UnifiedMapViewers.count(recipients: 3), 3)
    }
}
