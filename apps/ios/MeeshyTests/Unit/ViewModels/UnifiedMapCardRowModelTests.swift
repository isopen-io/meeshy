import XCTest
import MeeshySDK
@testable import Meeshy

/// La rangée de fiches (#21325, vues A2 et A3) : des fiches de même largeur dont les voisines dépassent, la fiche qui
/// s'arrête au centre, et le montage paresseux (la centrée et ses voisines).
final class UnifiedMapCardRowModelTests: XCTestCase {

    private let metrics = UnifiedMapCardRow.metrics(containerWidth: 390)
    private var stride: Double { metrics.cardWidth + metrics.spacing }

    // MARK: - La géométrie

    func test_metrics_phoneWidth_leavesNeighborsPeekingOnBothSides() {
        XCTAssertGreaterThan(metrics.inset, metrics.spacing, "la voisine dépasse du bord")
        XCTAssertEqual(metrics.inset * 2 + metrics.cardWidth, 390, accuracy: 0.001)
    }

    func test_metrics_wideContainer_capsTheCardWidth() {
        let wide = UnifiedMapCardRow.metrics(containerWidth: 1_200)

        XCTAssertEqual(wide.cardWidth, UnifiedMapCardRow.maximumCardWidth)
    }

    func test_metrics_degenerateContainer_neverGoesNegative() {
        let none = UnifiedMapCardRow.metrics(containerWidth: 0)

        XCTAssertGreaterThanOrEqual(none.cardWidth, 0)
        XCTAssertGreaterThanOrEqual(none.inset, 0)
    }

    // MARK: - La fiche qui s'arrête au centre

    func test_settledIndex_offsetAtSecondCard_returnsOne() {
        XCTAssertEqual(UnifiedMapCardRow.settledIndex(scrolled: stride, metrics: metrics, count: 3), 1)
    }

    func test_settledIndex_pastHalfway_returnsTheNextCard() {
        XCTAssertEqual(UnifiedMapCardRow.settledIndex(scrolled: stride * 0.6, metrics: metrics, count: 3), 1)
    }

    func test_settledIndex_beforeHalfway_keepsTheCurrentCard() {
        XCTAssertEqual(UnifiedMapCardRow.settledIndex(scrolled: stride * 0.4, metrics: metrics, count: 3), 0)
    }

    func test_settledIndex_overscroll_clampsToEnds() {
        XCTAssertEqual(UnifiedMapCardRow.settledIndex(scrolled: -80, metrics: metrics, count: 3), 0)
        XCTAssertEqual(UnifiedMapCardRow.settledIndex(scrolled: stride * 9, metrics: metrics, count: 3), 2)
    }

    func test_settledIndex_emptyRow_returnsNil() {
        XCTAssertNil(UnifiedMapCardRow.settledIndex(scrolled: 0, metrics: metrics, count: 0))
    }

    func test_scrolled_leftToRight_readsTheLeadingEdge() {
        let scrolled = UnifiedMapCardRow.scrolled(contentMinX: -stride, contentMaxX: 900, containerWidth: 390,
                                                  isRightToLeft: false)

        XCTAssertEqual(scrolled, stride, accuracy: 0.001)
    }

    func test_scrolled_rightToLeft_readsTheTrailingEdge() {
        let scrolled = UnifiedMapCardRow.scrolled(contentMinX: -400, contentMaxX: 390 + stride, containerWidth: 390,
                                                  isRightToLeft: true)

        XCTAssertEqual(scrolled, stride, accuracy: 0.001, "en RTL la première fiche est à droite")
    }

    func test_scrolledFromOffset_leftToRight_isTheOffset() {
        let scrolled = UnifiedMapCardRow.scrolled(contentOffsetX: stride, metrics: metrics, count: 3,
                                                  containerWidth: 390, isRightToLeft: false)

        XCTAssertEqual(scrolled, stride, accuracy: 0.001)
    }

    func test_scrolledFromOffset_rightToLeft_countsFromTheFarEnd() {
        let contentWidth = UnifiedMapCardRow.contentWidth(metrics: metrics, count: 3)

        let atStart = UnifiedMapCardRow.scrolled(contentOffsetX: contentWidth - 390, metrics: metrics, count: 3,
                                                 containerWidth: 390, isRightToLeft: true)
        let oneCardIn = UnifiedMapCardRow.scrolled(contentOffsetX: contentWidth - 390 - stride, metrics: metrics,
                                                   count: 3, containerWidth: 390, isRightToLeft: true)

        XCTAssertEqual(atStart, 0, accuracy: 0.001)
        XCTAssertEqual(oneCardIn, stride, accuracy: 0.001)
    }

    func test_contentWidth_threeCards_holdsCardsGapsAndBothInsets() {
        let width = UnifiedMapCardRow.contentWidth(metrics: metrics, count: 3)

        XCTAssertEqual(width, 3 * metrics.cardWidth + 2 * metrics.spacing + 2 * metrics.inset, accuracy: 0.001)
        XCTAssertEqual(UnifiedMapCardRow.contentWidth(metrics: metrics, count: 0), 0)
    }

    func test_settledId_secondCardCentered_namesThatPerson() {
        let id = UnifiedMapCardRow.settledId(scrolled: stride, metrics: metrics, rail: ["a", "b", "c"])

        XCTAssertEqual(id, "b")
    }

    // MARK: - Le montage paresseux

    func test_mounted_middle_returnsCenteredAndNeighbors() {
        let mounted = UnifiedMapCardRow.mounted(around: "c", in: ["a", "b", "c", "d", "e"])

        XCTAssertEqual(mounted, ["b", "c", "d"])
    }

    func test_mounted_firstCard_returnsItAndTheNext() {
        XCTAssertEqual(UnifiedMapCardRow.mounted(around: "a", in: ["a", "b", "c"]), ["a", "b"])
    }

    func test_mounted_unknownSelection_returnsTheFirstTwo() {
        XCTAssertEqual(UnifiedMapCardRow.mounted(around: "gone", in: ["a", "b", "c"]), ["a", "b"])
        XCTAssertEqual(UnifiedMapCardRow.mounted(around: nil, in: ["a", "b", "c"]), ["a", "b"])
    }

    func test_mounted_emptyRail_returnsNothing() {
        XCTAssertTrue(UnifiedMapCardRow.mounted(around: "a", in: []).isEmpty)
    }

    // MARK: - Un glissement suit le doigt et s'annule jusqu'aux trois quarts (directive gestes progressifs)

    func test_pull_followsTheFingerDownward() {
        XCTAssertEqual(UnifiedMapPull.offset(translationX: 4, translationY: 30), 30)
    }

    func test_pull_horizontalOrUpward_doesNotMove() {
        XCTAssertEqual(UnifiedMapPull.offset(translationX: 120, translationY: 40), 0, "un balayage de la rangée")
        XCTAssertEqual(UnifiedMapPull.offset(translationX: 0, translationY: -40), 0)
    }

    func test_pull_releasedBeforeThreeQuarters_isCancelled() {
        XCTAssertFalse(UnifiedMapPull.commits(offset: UnifiedMapPull.travel * 0.7))
    }

    func test_pull_releasedPastThreeQuarters_commits() {
        XCTAssertTrue(UnifiedMapPull.commits(offset: UnifiedMapPull.travel * 0.8))
    }

    func test_pull_progress_isBoundedBetweenNothingAndAll() {
        XCTAssertEqual(UnifiedMapPull.progress(offset: 0), 0)
        XCTAssertEqual(UnifiedMapPull.progress(offset: UnifiedMapPull.travel * 3), 1)
    }

    // MARK: - Ma fiche en tête de la rangée (#24116)

    private let me = UnifiedMapRailModel.meId

    func test_pages_myCardLeads_thenThePeopleInRailOrder() {
        XCTAssertEqual(UnifiedMapCardPages.ids(people: ["awa", "lina"]), [me, "awa", "lina"])
    }

    func test_pages_nobodyLocated_myCardAlone() {
        XCTAssertEqual(UnifiedMapCardPages.ids(people: []), [me])
    }

    func test_centered_isTheChosenPerson_elseMyCard() {
        let pages = UnifiedMapCardPages.ids(people: ["awa"])

        XCTAssertEqual(UnifiedMapCardPages.centered(selected: "awa", in: pages), "awa")
        XCTAssertEqual(UnifiedMapCardPages.centered(selected: nil, in: pages), me)
        XCTAssertEqual(UnifiedMapCardPages.centered(selected: "gone", in: pages), me, "une personne sans fiche")
    }

    func test_settled_onMyCard_opensIt_onAPerson_choosesHer() {
        XCTAssertEqual(UnifiedMapCardPages.settled(on: me), .me)
        XCTAssertEqual(UnifiedMapCardPages.settled(on: "awa"), .person("awa"))
    }

    /// Balayer tout à gauche, au-delà du premier ami : il n'y a plus personne, ma fiche s'affiche.
    func test_swipingPastTheFirstFriend_landsOnMyCard() {
        let pages = UnifiedMapCardPages.ids(people: ["awa", "lina"])

        XCTAssertEqual(UnifiedMapCardRow.settledId(scrolled: -60, metrics: metrics, rail: pages), me)
        XCTAssertEqual(UnifiedMapCardRow.settledId(scrolled: stride, metrics: metrics, rail: pages), "awa")
    }

    func test_followedPeople_areTheMountedPersonPages_neverMyCard() {
        XCTAssertEqual(UnifiedMapCardPages.people(in: [me, "awa", "lina"]), ["awa", "lina"])
    }

    // MARK: - Les amis dont je connais la dernière position ont leur page (#25070)

    func test_pages_knownFriendsFollowTheLocatedOnes_inRailOrder() {
        XCTAssertEqual(UnifiedMapCardPages.ids(people: ["awa"], known: ["noe", "ines"]), [me, "awa", "noe", "ines"])
    }

    /// Depuis ma fiche, glisser à gauche mène à l'ami suivant du rail, même s'il n'est pas localisé en direct.
    func test_swipingLeftFromMyCard_reachesAKnownFriend_whenNobodyIsLive() {
        let pages = UnifiedMapCardPages.ids(people: [], known: ["noe"])

        XCTAssertEqual(UnifiedMapCardRow.settledId(scrolled: stride, metrics: metrics, rail: pages), "noe")
    }

    func test_pages_aFriendLiveAndKnown_hasOnePage_andMyIdNeverRepeats() {
        XCTAssertEqual(UnifiedMapCardPages.ids(people: ["awa"], known: ["awa", me, "noe", "noe"]), [me, "awa", "noe"])
    }

    func test_settled_onAKnownFriend_asksForHisLastPosition() {
        XCTAssertEqual(UnifiedMapCardPages.settled(on: "noe", known: ["noe"]), .known("noe"))
        XCTAssertEqual(UnifiedMapCardPages.settled(on: "awa", known: ["noe"]), .person("awa"))
        XCTAssertEqual(UnifiedMapCardPages.settled(on: me, known: ["noe"]), .me)
    }

    func test_centered_aKnownFriendShownInTheRow_staysCentered() {
        let pages = UnifiedMapCardPages.ids(people: ["awa"], known: ["noe"])

        XCTAssertEqual(UnifiedMapCardPages.centered(selected: "noe", in: pages), "noe")
    }
}
