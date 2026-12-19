import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce que l'écran de la carte unifiée monte (#21326, #21420) : les bannières E2 à E4, et rien d'autre que ce qui existe
/// — le rail toujours, mon profil en tête (#24115), pas de liste sans zone, aucun état vide ; ma carte de configuration ouverte d'office ; la
/// densité pleine tant qu'aucun ami n'est localisé ; la disposition (rail, ou colonne libellée sur grand écran).
@MainActor
final class UnifiedMapStageTests: XCTestCase {

    private func notices(people: LoadState = .loaded, publications: LoadState = .loaded, isOffline: Bool = false,
                         isLocationRefused: Bool = false) -> UnifiedMapNotices {
        UnifiedMapNotices.make(peopleState: people, publicationsState: publications, isOffline: isOffline,
                               isLocationRefused: isLocationRefused)
    }

    private func stage(mode: UnifiedMapPublicationMode = .density, focus: UnifiedMapFocus = .friends,
                       selected: String? = nil, rail: [String] = ["awa", "lina"],
                       zones: Int = 3, publications: Int = 0,
                       selfPanel: UnifiedMapSelfPanel = .folded) -> UnifiedMapStage {
        UnifiedMapStage.make(mode: mode, focus: focus, selectedPersonId: selected, rail: rail,
                             zoneCount: zones,
                             publicationCount: publications, selfPanel: selfPanel)
    }

    private func pin(_ id: String, _ name: String) -> SharedLocationPin {
        SharedLocationPin(id: id, latitude: 48.85, longitude: 2.35, radiusMeters: 0, precision: .exact, name: name,
                          initials: "", presence: nil, deadline: Date(), circle: .close)
    }

    // MARK: - Les bannières (E2 à E4)

    func test_notices_allGood_nothingShown() {
        XCTAssertTrue(notices().banners.isEmpty)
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

    // MARK: - Aucun état vide : ce qui n'existe pas ne se monte pas (#21420)

    func test_stage_noOneLocatedNorEnded_stillMountsTheRail_myProfileLeadsIt() {
        XCTAssertTrue(stage(rail: []).showsRail, "mon profil se touche toujours dans le rail (#24115)")
    }

    func test_stage_someoneLocated_mountsTheRail() {
        XCTAssertTrue(stage(rail: ["lina"]).showsRail)
    }

    func test_stage_noOneLocated_mountsNothingAtTheBottom() {
        let shown = stage(rail: [])

        XCTAssertFalse(shown.showsCards)
        XCTAssertFalse(shown.showsZoneList)
        XCTAssertFalse(shown.showsSelfCard)
    }

    func test_stage_listModeWithoutAnyZone_mountsNoList() {
        XCTAssertFalse(stage(mode: .list, zones: 0).showsZoneList)
        XCTAssertTrue(stage(mode: .list, zones: 0, publications: 2).showsZoneList,
                      "sans zone au-dessus du seuil, la liste montre encore les publications proches")
    }

    // MARK: - La densité, pleine tant qu'aucun ami ne la recouvre

    func test_stage_noOneLocated_densityStaysFull_evenOnFriendsFocus() {
        XCTAssertEqual(stage(focus: .friends, rail: []).densityOpacity, 1)
    }

    func test_stage_friendsLocatedOnFriendsFocus_densityYields() {
        XCTAssertEqual(stage(focus: .friends, rail: ["lina"]).densityOpacity, UnifiedMapFocus.friends.densityOpacity)
        XCTAssertLessThan(stage(focus: .friends, rail: ["lina"]).densityOpacity, 1)
    }

    func test_stage_publicationsFocus_densityIsFull() {
        XCTAssertEqual(stage(focus: .publications, rail: ["lina"]).densityOpacity, 1)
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

    // MARK: - Ma fiche

    /// Ma carte ouverte passe devant la liste ; une personne choisie la fait céder sans la replier (#22199).
    func test_stage_myCardOpen_coversTheList_aChosenPersonHoldsTheBottom() {
        let overList = stage(mode: .list, selfPanel: .open)
        let withPerson = stage(mode: .list, selected: "lina", selfPanel: .open)

        XCTAssertTrue(overList.showsSelfCard)
        XCTAssertFalse(overList.showsZoneList)
        XCTAssertTrue(withPerson.showsCards)
        XCTAssertFalse(withPerson.showsSelfCard)
    }

    /// Directive porteur 2026-12-06 (#22199) : ma carte de configuration ne dépend plus de ma position — sans elle,
    /// c'est la carte qui propose de l'activer.
    func test_stage_myCard_doesNotNeedMyPosition() {
        XCTAssertTrue(stage(rail: [], selfPanel: .open).showsSelfCard)
    }

    /// Ma fiche et celles de mes proches sont les pages d'UNE rangée (#24116) : l'une ou l'autre la monte.
    func test_stage_myCardOrAPersonCard_mountTheSameRow_foldedAndNoOneChosen_neither() {
        XCTAssertTrue(stage(rail: [], selfPanel: .open).showsCardRow)
        XCTAssertTrue(stage(selected: "lina", selfPanel: .folded).showsCardRow)
        XCTAssertFalse(stage(selfPanel: .folded).showsCardRow)
        XCTAssertFalse(stage(mode: .list, selfPanel: .folded).showsCardRow, "la liste des zones tient le bas")
    }

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func share(_ id: String, _ precision: SharedLocationPrecision = .city, minutes: Double? = 60) -> UnifiedMapSelfShare {
        UnifiedMapSelfShare(userId: id, precision: precision, until: minutes.map { now.addingTimeInterval($0 * 60) })
    }

    private func known(_ id: String, _ name: String, _ circle: RelationLevel?) -> ShareMyLocationRecipient {
        ShareMyLocationRecipient(userId: id, name: name, circle: circle)
    }

    private func selfCard(_ shares: [UnifiedMapSelfShare], known: [ShareMyLocationRecipient] = [],
                          battery: Bool = false, fixedPoint: Bool = false, bloods: [String] = [],
                          ghost: Bool = false) -> UnifiedMapSelfCardModel {
        UnifiedMapSelfCardModel.make(shares: shares, known: known, someone: "Quelqu'un", sharesBattery: battery,
                                     isFixedPoint: fixedPoint, bloods: bloods, isGhost: ghost, now: now)
    }

    func test_selfCard_sharedWithNoOne_saysSo_andShowsNoData() {
        let card = selfCard([], battery: true, fixedPoint: true)

        XCTAssertFalse(card.isShared)
        XCTAssertTrue(card.viewers.isEmpty)
        XCTAssertNil(card.finestPrecision)
        XCTAssertNil(card.soonestEnd)
        XCTAssertFalse(card.sharesBattery, "sans personne qui me voit, rien ne part")
        XCTAssertFalse(card.isFixedPoint)
    }

    func test_selfCard_viewers_closestCircleFirst_thenByName() {
        let card = selfCard([share("a"), share("b"), share("c"), share("d")],
                            known: [known("a", "Zoé", .friend), known("b", "Awa", .blood), known("c", "Lina", .close),
                                    known("d", "Bob", .friend)])

        XCTAssertEqual(card.viewers.map(\.name), ["Awa", "Lina", "Bob", "Zoé"])
    }

    func test_selfCard_viewerNotOnTheMap_isKeptUnderAGenericName() {
        let card = selfCard([share("x")])

        XCTAssertEqual(card.viewers.map(\.name), ["Quelqu'un"])
        XCTAssertNil(card.viewers.first?.circle)
    }

    func test_selfCard_finestPrecision_isTheMostExactAnyoneSees() {
        XCTAssertEqual(selfCard([share("a", .city), share("b", .exact), share("c", .neighborhood)]).finestPrecision, .exact)
        XCTAssertEqual(selfCard([share("a", .city), share("c", .neighborhood)]).finestPrecision, .neighborhood)
    }

    func test_selfCard_soonestEnd_isTheFirstShareToStop() {
        let card = selfCard([share("a", minutes: 240), share("b", minutes: 42), share("c", minutes: nil)])

        XCTAssertEqual(card.soonestEnd, now.addingTimeInterval(42 * 60))
    }

    func test_selfCard_onlyOpenEndedShares_haveNoEnd() {
        XCTAssertNil(selfCard([share("a", minutes: nil)]).soonestEnd)
    }

    func test_selfCard_expiredShare_isNoLongerAViewer() {
        let card = selfCard([share("a", minutes: -1), share("b", minutes: 5)])

        XCTAssertEqual(card.viewers.map(\.id), ["b"])
    }

    func test_selfCard_showsWhatLeavesWithMyPosition() {
        let card = selfCard([share("a")], battery: true, fixedPoint: true)

        XCTAssertTrue(card.sharesBattery)
        XCTAssertTrue(card.isFixedPoint)
    }

    // MARK: - Mes Sangs me voient en direct, sauf en fantôme (#24113)

    func test_selfCard_myBloods_seeMeLive_evenWithoutAnyShare() {
        let card = selfCard([], bloods: ["s1", "s2"])

        XCTAssertEqual(card.bloods, 2)
        XCTAssertEqual(card.seenBy, 2, "« personne » serait faux : mes Sangs me voient")
        XCTAssertFalse(card.isShared, "aucun partage à gérer")
    }

    func test_selfCard_aBloodIAlsoShareWith_isCountedOnce() {
        let card = selfCard([share("s1"), share("a")], bloods: ["S1", "s2", "s2"])

        XCTAssertEqual(card.bloods, 2)
        XCTAssertEqual(card.seenBy, 3)
    }

    func test_selfCard_ghost_nobodySeesMe_SangIncluded_andNothingLeaves() {
        let card = selfCard([share("a")], battery: true, fixedPoint: true, bloods: ["s1"], ghost: true)

        XCTAssertTrue(card.isGhost)
        XCTAssertEqual(card.seenBy, 0)
        XCTAssertEqual(card.bloods, 0)
        XCTAssertFalse(card.sharesBattery)
        XCTAssertFalse(card.isFixedPoint)
        XCTAssertEqual(card.viewers.map(\.id), ["a"], "le partage reste à gérer, il reprend en quittant le fantôme")
    }

    // MARK: - La couche Amis atténuée côté publications (#22640)

    func test_stage_friendsFocus_friendsPinsAreFull() {
        XCTAssertEqual(stage(focus: .friends, rail: ["lina"]).peopleOpacity, 1)
    }

    func test_stage_publicationsFocus_friendsPinsYield_neverVanish() {
        let opacity = stage(focus: .publications, rail: ["lina"]).peopleOpacity

        XCTAssertEqual(opacity, UnifiedMapFocus.publications.peopleOpacity)
        XCTAssertGreaterThan(opacity, 0)
        XCTAssertLessThan(opacity, 1)
    }

    // MARK: - L'avatar complet : le contour de story vient de l'hôte, sinon du rail de stories (#21406)

    func test_storyState_hostGivesNone_theStoryTrayDecides() {
        let state = UnifiedMapPersonFace.storyState(given: { _ in .none }, tray: { $0 == "lina" ? .unread : .none })

        XCTAssertEqual(state("lina"), .unread)
        XCTAssertEqual(state("awa"), .none)
    }

    func test_storyState_hostGivesARing_itWins() {
        let state = UnifiedMapPersonFace.storyState(given: { _ in .read }, tray: { _ in .unread })

        XCTAssertEqual(state("lina"), .read)
    }

    func test_storyState_noTray_staysAsGiven() {
        XCTAssertEqual(UnifiedMapPersonFace.storyState(given: { _ in .none }, tray: nil)("lina"), .none)
    }

    func test_faces_carryTheServedDecorOfEachPin() {
        let ring = ServedProfileDecorItem(pack: "pack", item: "aurore", origin: .builtin)
        var decorated = pin("lina", "Lina")
        decorated.ring = ring

        let faces = UnifiedMapPersonFace.faces(pins: [decorated, pin("awa", "Awa")], ended: [], spoken: [:],
                                               storyState: { _ in .none }, ring: UnifiedMapPersonFace.servedRing(of: [decorated]))

        XCTAssertEqual(faces["lina"]?.ring, ring)
        XCTAssertNil(faces["awa"]?.ring)
    }

    // MARK: - Moi et mes amis habillés sur toute carte (#24950)

    func test_mine_portsMyPhotoMyNameAndTheDecorIWear() {
        let ring = ServedProfileDecorItem(pack: "pack", item: "aurore", origin: .builtin)
        let user = MeeshyUser(id: "moi", username: "carla", displayName: "Carla", avatar: "https://a/b.jpg",
                              profileDecor: ServedProfileDecor(avatarRing: ring))

        let face = UnifiedMapPersonFace.mine(user, storyState: .unread)

        XCTAssertEqual(face?.name, "Carla")
        XCTAssertEqual(face?.avatarURL, "https://a/b.jpg")
        XCTAssertEqual(face?.ring, ring)
        XCTAssertEqual(face?.storyState, .unread)
        XCTAssertNil(UnifiedMapPersonFace.mine(nil))
    }

    func test_servedDress_prefersTheDecorServedWithThePin() {
        let ring = ServedProfileDecorItem(pack: "pack", item: "aurore", origin: .builtin)
        var decorated = pin("lina-\(UUID().uuidString)", "Lina")
        decorated.ring = ring

        let dress = LocationMapPinDress.served([decorated])

        XCTAssertEqual(dress.ring(decorated.id), ring)
        XCTAssertEqual(dress.storyState(decorated.id), .none)
        XCTAssertNil(dress.ring("inconnu-\(UUID().uuidString)"))
    }

    // MARK: - Le clavier sur grand écran et la phrase du rail (#22642)

    func test_keys_digitsChooseTheDisplay() {
        XCTAssertEqual(UnifiedMapKeys.mode(digit: 1), .density)
        XCTAssertEqual(UnifiedMapKeys.mode(digit: 2), .pins)
        XCTAssertEqual(UnifiedMapKeys.mode(digit: 3), .list)
        XCTAssertNil(UnifiedMapKeys.mode(digit: 4))
    }

    func test_railSpoken_saysTheWholeCardSentence_notTheNameAlone() {
        let card = UnifiedMapPersonCardModel.make(pin: pin("lina", "Lina"), place: "Bastille",
                                                  me: UnifiedMapPoint(latitude: 48.84, longitude: 2.35),
                                                  isOffline: false, served: UnifiedMapCardServed())

        let spoken = UnifiedMapPeopleCopy.railSpoken([card], now: Date(), locale: Locale(identifier: "fr_FR"))

        XCTAssertTrue(spoken["lina"]?.contains("Lina") == true)
        XCTAssertTrue(spoken["lina"]?.contains("Bastille") == true)
        XCTAssertNotEqual(spoken["lina"], "Lina")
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

    // MARK: - La zone : une feuille, ou un panneau à droite quand la carte garde sa place (#22663)

    func test_zone_phone_isASheet() {
        XCTAssertEqual(UnifiedMapLayout.zonePlacement(width: 393), .sheet)
    }

    func test_zone_wideLandscape_isAPanel() {
        XCTAssertEqual(UnifiedMapLayout.zonePlacement(width: 1194), .panel)
    }

    func test_zone_columnWithoutRoomForTheMap_staysASheet() {
        XCTAssertEqual(UnifiedMapLayout.make(width: 834), .column)
        XCTAssertEqual(UnifiedMapLayout.zonePlacement(width: 834), .sheet, "la carte garderait moins que sa largeur minimale")
    }

    func test_zone_panelLeavesTheMapItsMinimumWidth() {
        let narrowest = UnifiedMapLayout.columnWidth + UnifiedMapLayout.zonePanelWidth + UnifiedMapLayout.mapMinimumWidth
        XCTAssertEqual(UnifiedMapLayout.zonePlacement(width: narrowest), .panel)
        XCTAssertEqual(UnifiedMapLayout.zonePlacement(width: narrowest - 1), .sheet)
    }

    // MARK: - Qui voit ma position

    func test_viewers_none_noCapsule() {
        XCTAssertNil(UnifiedMapViewers.count(recipients: 0, isGhost: false))
    }

    func test_viewers_some_countsThem() {
        XCTAssertEqual(UnifiedMapViewers.count(recipients: 3, isGhost: false), 3)
    }

    /// En fantôme, personne ne me voit : la capsule « N voient ta position » mentirait (#24113).
    func test_viewers_ghost_noCapsule() {
        XCTAssertNil(UnifiedMapViewers.count(recipients: 3, isGhost: true))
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

    /// Qui me voit hors de la carte se nomme par l'annuaire de mes cercles, avec son avatar et son cercle : plus jamais
    /// « Quelqu'un » pour une personne que je connais (retour porteur 2026-12-04, #21560).
    func test_viewerRecipients_viewerOffTheMap_isNamedByTheCircleDirectory() {
        let directory = ["zoe": CirclePerson(id: "zoe", name: "Zoé", username: "zoe", avatarURL: "https://a/zoe.jpg")]

        let recipients = UnifiedMapViewerRecipients.make(viewerIds: ["zoe", "inconnu"], pins: [pin("awa", "Awa")],
                                                         ended: [], someone: "Quelqu'un", directory: directory,
                                                         circle: { $0 == "zoe" ? .close : nil })

        XCTAssertEqual(recipients.map(\.name), ["Zoé", "Quelqu'un"])
        XCTAssertEqual(recipients.first?.avatarURL, "https://a/zoe.jpg")
        XCTAssertEqual(recipients.first?.circle, .close)
    }

    func test_viewerRecipients_viewerOnTheMap_keepsTheMapName_overTheDirectory() {
        let directory = ["lina": CirclePerson(id: "lina", name: "Lina D.", username: nil, avatarURL: nil)]

        let recipients = UnifiedMapViewerRecipients.make(viewerIds: ["lina"], pins: [pin("lina", "Lina")], ended: [],
                                                         someone: "Quelqu'un", directory: directory, circle: { _ in nil })

        XCTAssertEqual(recipients.first?.name, "Lina")
        XCTAssertEqual(recipients.first?.circle, .close)
    }

    /// Personne ne me voit et personne n'est sur la carte : la feuille de partage propose mes cercles, de Ami au Sang,
    /// du plus proche au plus lointain — jamais une feuille vide (retour porteur 2026-12-04, #21559).
    func test_shareCandidates_nobodyToOffer_proposesMyCirclesFromFriendUp_closestFirst() {
        let links = [RelationLink(userId: "awa", effectiveLevel: .friend, grantedByMe: .friend),
                     RelationLink(userId: "zoe", effectiveLevel: .blood, grantedByMe: .blood),
                     RelationLink(userId: "bob", effectiveLevel: .acquaintance, grantedByMe: .acquaintance),
                     RelationLink(userId: "anon", effectiveLevel: .close, grantedByMe: .close)]
        let directory = ["awa": CirclePerson(id: "awa", name: "Awa", username: nil, avatarURL: nil),
                         "zoe": CirclePerson(id: "zoe", name: "Zoé", username: nil, avatarURL: nil),
                         "bob": CirclePerson(id: "bob", name: "Bob", username: nil, avatarURL: nil)]

        let candidates = UnifiedMapShareCandidates.make(recipients: [], links: links, directory: directory)

        XCTAssertEqual(candidates.map(\.userId), ["zoe", "awa"], "une connaissance n'y est pas, un inconnu non plus")
        XCTAssertEqual(candidates.map(\.circle), [.blood, .friend])
    }

    /// « Gérer » offre TOUJOURS tous mes amis, même quand quelqu'un me voit déjà (retour porteur 2026-12-19, #25032) :
    /// ceux qui me voient restent, mes amis s'y ajoutent, une seule fois chacun.
    func test_shareCandidates_someoneSeesMe_stillOffersAllMyFriends_once() {
        let recipients = [ShareMyLocationRecipient(userId: "lina", name: "Lina", circle: .close)]
        let links = [RelationLink(userId: "awa", effectiveLevel: .friend, grantedByMe: .friend),
                     RelationLink(userId: "lina", effectiveLevel: .close, grantedByMe: .close)]
        let directory = ["awa": CirclePerson(id: "awa", name: "Awa", username: nil, avatarURL: nil),
                         "lina": CirclePerson(id: "lina", name: "Lina B.", username: nil, avatarURL: nil)]

        let candidates = UnifiedMapShareCandidates.make(recipients: recipients, links: links, directory: directory)

        XCTAssertEqual(candidates.map(\.userId), ["lina", "awa"])
        XCTAssertEqual(candidates.first?.name, "Lina", "qui est déjà proposé garde son nom")
    }

    /// L'œil ouvre ceux qui me voient ; « Gérer », tout le monde (#25032).
    func test_sharingDoor_eyeOpensWhoSeesMe_manageOpensEveryone() {
        XCTAssertEqual(UnifiedMapSharingDoor.viewers.tab, .seeing)
        XCTAssertEqual(UnifiedMapSharingDoor.manage.tab, .all)
    }

    func test_sharingDoor_manageSearchesThePlatform_theEyeDoesNot() {
        XCTAssertTrue(UnifiedMapSharingDoor.manage.searchesPlatform)
        XCTAssertFalse(UnifiedMapSharingDoor.viewers.searchesPlatform)
    }

    func test_opening_sharing_centresOnMe_andOpensTheShareSheet() {
        XCTAssertTrue(UnifiedMapOpening.sharing.opensSharing)
        XCTAssertFalse(UnifiedMapOpening.me.opensSharing)
        XCTAssertFalse(UnifiedMapOpening.people.opensSharing)
        XCTAssertEqual(UnifiedMapOpening.sharing.entry, UnifiedMapOpening.me.entry)
    }

    func test_viewerRecipients_noViewer_offersThePeopleOnTheMap() {
        let recipients = UnifiedMapViewerRecipients.make(viewerIds: [], pins: [pin("awa", "Awa")], ended: [],
                                                         someone: "Quelqu'un")

        XCTAssertEqual(recipients.map(\.userId), ["awa"])
    }
}
