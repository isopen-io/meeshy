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

    private func stage(mode: UnifiedMapPublicationMode = .density, focus: UnifiedMapFocus = .friends,
                       selected: String? = nil, rail: [String] = ["awa", "lina"],
                       opening: UnifiedMapOpening = .people, people: LoadState = .loaded,
                       absentDismissed: Bool = false) -> UnifiedMapStage {
        UnifiedMapStage.make(mode: mode, focus: focus, selectedPersonId: selected, rail: rail, opening: opening,
                             peopleState: people, absentDismissed: absentDismissed)
    }

    private func pin(_ id: String, _ name: String) -> SharedLocationPin {
        SharedLocationPin(id: id, latitude: 48.85, longitude: 2.35, radiusMeters: 0, precision: .exact, name: name,
                          initials: "", presence: nil, deadline: Date(), circle: .close)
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

    /// #21397 — un cache frais qui ne sert personne EST la réponse : E1 se dit sans attendre le réseau.
    func test_notices_freshCacheNoOne_showsEmptyFriends() {
        XCTAssertTrue(notices(people: .cachedFresh, railCount: 0).showsEmptyFriends)
    }

    func test_notices_staleCacheNoOne_waitsForTheReading() {
        XCTAssertFalse(notices(people: .cachedStale, railCount: 0).showsEmptyFriends,
                       "un cache périmé se revalide : dire « personne » puis peindre quelqu'un clignoterait")
    }

    // MARK: - Les sorties de E1 (#21397)

    func test_emptyFriendsExits_noOneRecent_offersMyCircles_neverNoButton() {
        let exits = UnifiedMapEmptyFriendsExits<String>.resolve(shareMine: nil, reask: nil, circles: "circles")
        XCTAssertEqual(exits.primary, "circles", "E1 n'est jamais sans sortie")
        XCTAssertNil(exits.secondary)
    }

    func test_emptyFriendsExits_someoneJustStopped_sharesMine_thenReasks() {
        let exits = UnifiedMapEmptyFriendsExits<String>.resolve(shareMine: "share", reask: "reask", circles: "circles")
        XCTAssertEqual(exits.primary, "share")
        XCTAssertEqual(exits.secondary, "reask")
    }

    func test_emptyFriendsExits_reaskOnly_keepsAWayToShare() {
        let exits = UnifiedMapEmptyFriendsExits<String>.resolve(shareMine: nil, reask: "reask", circles: "circles")
        XCTAssertEqual(exits.primary, "reask")
        XCTAssertEqual(exits.secondary, "circles")
    }

    // MARK: - La couche Publications vide (#21397)

    private func emptiness(focus: UnifiedMapFocus = .publications, state: LoadState = .loaded,
                           enabled: Set<PublicationKind> = Set(PublicationKind.allCases),
                           hasPublications: Bool = false) -> UnifiedMapPublicationsEmptiness? {
        UnifiedMapPublicationsEmptiness.resolve(focus: focus, state: state, enabledKinds: enabled,
                                                hasPublications: hasPublications)
    }

    func test_publicationsEmptiness_servedFrameWithNothing_saysNothingHere() {
        XCTAssertEqual(emptiness(), .nothingHere)
        XCTAssertEqual(emptiness(state: .cachedFresh), .nothingHere)
    }

    func test_publicationsEmptiness_everyKindOff_saysSo_whateverIsServed() {
        XCTAssertEqual(emptiness(enabled: [], hasPublications: true), .everyKindOff)
        XCTAssertEqual(emptiness(state: .loading, enabled: []), .everyKindOff)
    }

    func test_publicationsEmptiness_somethingShown_saysNothing() {
        XCTAssertNil(emptiness(hasPublications: true))
    }

    func test_publicationsEmptiness_beforeTheAnswerOrOnFailure_saysNothing() {
        XCTAssertNil(emptiness(state: .loading), "la couche charge : rien n'est encore vide")
        XCTAssertNil(emptiness(state: .idle))
        XCTAssertNil(emptiness(state: .error("publications")), "l'échec a sa propre bannière, avec Réessayer")
        XCTAssertNil(emptiness(state: .offline))
    }

    func test_publicationsEmptiness_onFriendsFocus_staysQuiet() {
        XCTAssertNil(emptiness(focus: .friends), "côté amis, la densité n'est qu'un décor atténué")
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

    /// Le mode liste se retient d'une ouverture à l'autre : une personne choisie (rail, épingle, notification) garde sa
    /// fiche, sinon « Lina est tout près » ouvrirait une liste de zones.
    func test_stage_listMode_personChosenOnFriendsFocus_showsHerCard_notTheList() {
        let shown = stage(mode: .list, focus: .friends, selected: "lina")

        XCTAssertTrue(shown.showsCards)
        XCTAssertFalse(shown.showsZoneList)
    }

    func test_stage_listMode_publicationsFocus_listWinsOverTheCards() {
        let shown = stage(mode: .list, focus: .publications, selected: "lina")

        XCTAssertTrue(shown.showsZoneList)
        XCTAssertFalse(shown.showsCards)
    }

    func test_stage_listMode_friendsFocusNoOneChosen_showsTheList() {
        XCTAssertTrue(stage(mode: .list, focus: .friends, selected: nil).showsZoneList)
    }

    func test_stage_listMode_absentPersonOnFriendsFocus_saysSo_notTheList() {
        let shown = stage(mode: .list, focus: .friends, opening: .person(userId: "zoe", displayName: "Zoé"))

        XCTAssertEqual(shown.absentPersonId, "zoe")
        XCTAssertFalse(shown.showsZoneList)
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

    // MARK: - La capsule ouvre le partage de CEUX QUI ME VOIENT

    /// Une seule personne me voit : la feuille s'ouvre sur elle, donc « Arrêter » est à un geste, même si d'autres sont
    /// sur la carte.
    func test_viewerRecipients_singleViewer_isAloneEvenWithOthersOnTheMap() {
        let recipients = UnifiedMapViewerRecipients.make(viewerIds: ["lina"], pins: [pin("awa", "Awa"), pin("lina", "Lina")],
                                                         ended: [], someone: "Quelqu'un")

        XCTAssertEqual(recipients.map(\.userId), ["lina"])
        XCTAssertEqual(recipients.first?.name, "Lina")
        XCTAssertEqual(recipients.first?.circle, .close)
    }

    /// Qui me voit sans me partager sa position n'a pas d'épingle : elle reste dans la feuille, nommée si on la connaît.
    func test_viewerRecipients_viewerNotOnTheMap_isKept() {
        let ended = SharedLocationEndedPin(id: "sofia", name: "Sofia", initials: "S", avatarURL: nil, circle: .friend,
                                           endedAt: Date())

        let recipients = UnifiedMapViewerRecipients.make(viewerIds: ["sofia", "zoe"], pins: [pin("awa", "Awa")],
                                                         ended: [ended], someone: "Quelqu'un")

        XCTAssertEqual(recipients.map(\.userId), ["sofia", "zoe"])
        XCTAssertEqual(recipients.map(\.name), ["Sofia", "Quelqu'un"])
    }

    func test_viewerRecipients_noViewer_offersThePeopleOnTheMap() {
        let recipients = UnifiedMapViewerRecipients.make(viewerIds: [], pins: [pin("awa", "Awa")], ended: [],
                                                         someone: "Quelqu'un")

        XCTAssertEqual(recipients.map(\.userId), ["awa"])
    }
}
