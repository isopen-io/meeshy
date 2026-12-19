import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Chaque entrée ouvre la carte unifiée (#21326) : le routeur la pose pour le bouton de Chats, une autre surface la
/// referme, et les six hôtes des anciennes cartes passent par la porte (`UnifiedMapDoor`).
@MainActor
final class UnifiedMapRoutingTests: XCTestCase {

    private let lina = "0000000000000000000000b1"

    private func makeRouter() -> Router {
        Router(surfaces: PresentedSurfaceRegistry(), surfaceHandoff: .zero)
    }

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    private func awaitValue<Value>(_ publisher: Published<Value?>.Publisher, _ description: String) async {
        let reached = expectation(description: description)
        let watch = publisher.first { $0 != nil }.sink { _ in reached.fulfill() }
        await fulfillment(of: [reached], timeout: 2)
        watch.cancel()
    }

    // MARK: - Le routeur

    func test_presentUnifiedMap_chats_posesTheMapOfMyPeople() {
        let router = makeRouter()

        router.presentUnifiedMap(.chats)

        XCTAssertEqual(router.presentedUnifiedMap, .people)
        XCTAssertEqual(router.presentedUnifiedMap?.entry.focus, .friends)
        XCTAssertTrue(router.path.isEmpty)
    }

    func test_presentUnifiedMap_person_posesHerOpening() {
        let router = makeRouter()

        router.presentUnifiedMap(.person(userId: lina, displayName: "Lina"))

        XCTAssertEqual(router.presentedUnifiedMap?.personId, lina)
    }

    func test_openingAConversation_closesTheUnifiedMapFirst() {
        let router = makeRouter()
        router.presentUnifiedMap(.chats)

        var beneath: Bool?
        router.clearPresentedSurfaces { beneath = $0 }

        XCTAssertNil(router.presentedUnifiedMap)
        XCTAssertEqual(beneath, true, "la conversation se pose sous la carte qui part, jamais sous une carte qui reste")
    }

    func test_presentPersonMap_overTheUnifiedMap_replacesIt() async {
        let router = makeRouter()
        router.presentUnifiedMap(.chats)

        router.presentPersonMap(PersonMapTarget(userId: lina, displayName: "Lina"))

        XCTAssertNil(router.presentedUnifiedMap, "deux plein écrans ne se superposent pas à la racine")
        await awaitValue(router.$presentedPersonMap, "la carte de Lina monte une fois l'autre partie")
        XCTAssertEqual(router.presentedPersonMap?.userId, lina)
    }

    func test_presentUnifiedMap_overAPersonMap_replacesIt() async {
        let router = makeRouter()
        router.presentPersonMap(PersonMapTarget(userId: lina, displayName: "Lina"))

        router.presentUnifiedMap(.chats)

        XCTAssertNil(router.presentedPersonMap)
        await awaitValue(router.$presentedUnifiedMap, "la carte unifiée monte une fois l'autre partie")
        XCTAssertEqual(router.presentedUnifiedMap, .people)
    }

    // MARK: - Les hôtes passent par la porte (gardes de source)

    func test_feedRoute_opensTheDoor_onBothRoots() throws {
        for path in ["Meeshy/Features/Main/Views/RootLayers/RootRouteDestination.swift",
                     "Meeshy/Features/Main/Views/iPadRootView+Panels.swift"] {
            let branch = try XCTUnwrap(try source(path).components(separatedBy: "case .nearbyDiscovery(let initialCoordinate):")
                .dropFirst().first, path)
            XCTAssertTrue(branch.prefix(200).contains("UnifiedMapFeedDoor(initialCoordinate: initialCoordinate)"), path)
        }
    }

    func test_peopleHosts_openTheDoor() throws {
        let profile = try source("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")
        let circles = try source("Meeshy/Features/Contacts/SharedLocationsMapSection.swift")

        XCTAssertTrue(profile.contains("UnifiedMapPeopleDoor("))
        XCTAssertTrue(circles.contains("UnifiedMapPeopleDoor("))
    }

    /// La roue de ma fiche ouvre les réglages de ma position par-dessus la carte : jamais le haut des Réglages
    /// généraux après avoir fermé la carte (retour porteur 2026-12-04, #21561).
    func test_selfCardSettings_opensTheLocationSettingsOverTheMap() throws {
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")

        XCTAssertTrue(screen.contains("onSettings: { actions.sheet = .settings }"))
        XCTAssertTrue(screen.contains("UnifiedMapLocationSettingsSheet()"))
        XCTAssertFalse(screen.contains("router.push(.settings)"), "la carte ne se ferme plus sur les Réglages généraux")
    }

    func test_ownPositionPreview_opensTheMapCenteredOnMe() throws {
        let profile = try source("Meeshy/Features/Profile/Faces/ProfileActionsFace.swift")

        XCTAssertTrue(profile.contains("mapOpening = .me"))
        XCTAssertTrue(profile.contains("mapOpening = .sharing"), "« Ma position » ouvre le réglage du partage (#21559)")
    }

    func test_personHosts_openTheDoor() throws {
        let cover = try source("Meeshy/Features/SharedLocation/Map/PersonMapTarget.swift")
        let slot = try source("Meeshy/MeeshyApp.swift")

        XCTAssertTrue(cover.contains("UnifiedMapPersonDoor("))
        XCTAssertTrue(slot.contains("UnifiedMapPersonDoor("))
    }

    func test_noHost_buildsAnOldMapItself() throws {
        let hosts = ["Meeshy/Features/Main/Views/RootLayers/RootRouteDestination.swift",
                     "Meeshy/Features/Main/Views/iPadRootView+Panels.swift",
                     "Meeshy/Features/Profile/Faces/ProfileActionsFace.swift",
                     "Meeshy/Features/Contacts/SharedLocationsMapSection.swift",
                     "Meeshy/Features/SharedLocation/Map/PersonMapTarget.swift",
                     "Meeshy/MeeshyApp.swift"]
        for path in hosts {
            let text = try source(path)
            for old in ["NearbyMapScreen(", "NearbyDiscoveryView(", "PersonLocationMapScreen("] {
                XCTAssertFalse(text.contains(old), "\(path) construit encore \(old)")
            }
        }
    }

    func test_bothRoots_mountTheUnifiedMapCover() throws {
        for path in ["Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift",
                     "Meeshy/Features/Main/Views/RootLayers/iPadRootViewLayers.swift"] {
            XCTAssertTrue(try source(path).contains(".modifier(UnifiedMapCover(router: router))"), path)
        }
    }

    // MARK: - L'écran monte ce que le modèle ouvre (gardes de source)

    func test_screen_mountsTheZoneSheetAndTheZoneList() throws {
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")
            + (try source("Meeshy/Features/UnifiedMap/UnifiedMapScreenLayers.swift"))

        XCTAssertTrue(screen.contains("UnifiedMapZoneSheet("), "toucher une zone dense doit montrer sa feuille")
        XCTAssertTrue(screen.contains("closedZone()"))
        XCTAssertTrue(screen.contains("UnifiedMapZoneList("), "le mode liste doit montrer la liste des zones")
        XCTAssertTrue(screen.contains("touchedCluster(ids:"))
    }

    /// Une même carte depuis le Feed et depuis Chats (#24112) : l'outil « Découvrir » est celui de l'ÉCRAN, aucune
    /// porte ne le décide — sinon une porte l'oublie, et la carte de Chats perd ses jumelles.
    func test_everyDoor_opensTheSameMap_theStaffToolBelongsToTheScreen() throws {
        let doors = try source("Meeshy/Features/UnifiedMap/UnifiedMapDoorViews.swift")
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")

        XCTAssertFalse(doors.contains("onStaffTool"), "aucune porte ne transmet l'outil staff")
        XCTAssertFalse(doors.contains("UnifiedMapStaffTool"), "aucune porte ne lit le rôle")
        XCTAssertTrue(screen.contains("UnifiedMapStaffTool.isOffered"), "l'écran lit le rôle lui-même")
        XCTAssertTrue(screen.contains("NearbyDiscoveryView("), "l'outil Découvrir s'ouvre depuis l'écran")
        XCTAssertTrue(screen.contains("if let onStaffTool"), "le bouton n'existe que pour qui a l'outil")
    }

    func test_staffTool_isOfferedToTheTeamOnly() {
        XCTAssertTrue(UnifiedMapStaffTool.isOffered(role: "ADMIN"))
        XCTAssertFalse(UnifiedMapStaffTool.isOffered(role: "USER"))
        XCTAssertFalse(UnifiedMapStaffTool.isOffered(role: nil))
    }

    // MARK: - Le bouton carte de Chats (#21316 × #21326)

    func test_routerCommands_presentUnifiedMap_reachesTheRouter() {
        let router = makeRouter()

        router.commands.presentUnifiedMap(.chats)

        XCTAssertEqual(router.presentedUnifiedMap, .people)
    }

    /// Les deux lots se sont croisés : le bouton carte de Chats (suggestions d'amis) présentait l'écran d'avant en
    /// direct, et la carte unifiée attendait ce bouton sur le routeur. Il passe par la porte, jamais à côté.
    func test_chatsMapButton_opensTheUnifiedMap_neverTheLegacyScreen() throws {
        let header = try source("Meeshy/Features/Main/Views/ConversationListView+HeaderOverlay.swift")
        XCTAssertTrue(header.contains("routerCommands.presentUnifiedMap(.chats)"))
        XCTAssertFalse(header.contains("NearbyMapScreen("), "l'écran d'avant ne s'ouvre que par UnifiedMapPeopleDoor")
    }

    // MARK: - L'avatar complet et le Talkie sur l'épingle (#21406, #21408) — gardes de source

    func test_screen_servesTheDecorAndTheStory_neverANilRing() throws {
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")
        let actions = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreenActions.swift")

        XCTAssertFalse(screen.contains("ring: { _ in nil }"), "le décor servi par l'annuaire voyage avec l'épingle")
        XCTAssertTrue(screen.contains("meeshyStoryRingResolver"), "le contour de story vient du rail de stories")
        XCTAssertFalse(actions.contains("onViewStory: nil"), "toucher l'avatar dont le contour annonce une story l'ouvre")
    }

    func test_pins_offerTheTalkieAndWearTheMood() throws {
        let screen = try source("Meeshy/Features/UnifiedMap/UnifiedMapScreen.swift")
            + (try source("Meeshy/Features/UnifiedMap/UnifiedMapScreenLayers.swift"))
        let pins = try source("Meeshy/Features/SharedLocation/Map/LocationMapPinsLayer.swift")

        XCTAssertTrue(screen.contains("talkie: talkie"), "maintenir l'épingle d'un Proche ou d'un Sang lui parle")
        XCTAssertTrue(pins.contains("meeshyMoodEmojiResolver"), "l'humeur se porte sur l'épingle d'un ami")
    }
}
