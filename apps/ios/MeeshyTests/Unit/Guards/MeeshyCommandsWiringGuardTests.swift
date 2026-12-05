import XCTest
@testable import Meeshy

/// La barre de menus clavier (iPad, iPhone avec clavier) : une déclaration unique, des raccourcis lus d'une seule
/// table, et une valeur de scène publiée par chaque racine qui possède l'état qu'une commande pilote.
final class MeeshyCommandsWiringGuardTests: XCTestCase {

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    private func occurrences(of needle: String, in text: String) -> Int {
        text.components(separatedBy: needle).count - 1
    }

    func test_app_declaresTheCommandsOnce() throws {
        let app = try code("Meeshy/MeeshyApp.swift")
        XCTAssertEqual(occurrences(of: ".commands(content: PrebuiltSceneContent(MeeshyCommands()).make)", in: app), 1)
    }

    func test_commands_readEveryBindingFromMeeshyShortcut_andThePreference() throws {
        let commands = try code("Meeshy/Features/Navigation/MeeshyCommands.swift")
        XCTAssertFalse(commands.contains(".keyboardShortcut(\""))
        XCTAssertFalse(commands.contains("KeyboardShortcut(\""))
        XCTAssertTrue(commands.contains("keyboardShortcutsEnabled"))
        XCTAssertTrue(commands.contains("MeeshyShortcut.sections"))
    }

    func test_commands_offerSendMessage() throws {
        let commands = try code("Meeshy/Features/Navigation/MeeshyCommands.swift")
        XCTAssertTrue(commands.contains("item(.sendMessage)"))
        XCTAssertTrue(commands.contains("\\.meeshySendMessage"))
    }

    func test_everyRoot_publishesItsSceneNavigation() throws {
        let main = try code("Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift")
        let tablet = try code("Meeshy/Features/Main/Views/RootLayers/iPadRootViewLayers.swift")
        let detached = try code("Meeshy/Features/Main/Views/AdaptiveRootView.swift")
        XCTAssertTrue(main.contains("PublishesSceneNavigation(router: router, role: .main)"))
        XCTAssertTrue(tablet.contains("PublishesSceneNavigation(router: router, role: .main)"))
        XCTAssertTrue(detached.contains("role: .detached"))
        XCTAssertTrue(detached.contains("\\.meeshyCloseWindow"))
    }

    func test_newConversationAndGlobalSearch_haveOneHostEach() throws {
        let main = try code("Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift")
        let tablet = try code("Meeshy/Features/Main/Views/RootLayers/iPadRootViewLayers.swift")
        let presentations = try code("Meeshy/Features/Main/Views/ConversationListView+Presentations.swift")
        for layer in [main, tablet] {
            XCTAssertTrue(layer.contains("NewConversationSheetHost("))
            XCTAssertFalse(layer.contains(".sheet(isPresented: $showNewConversation)"))
        }
        XCTAssertTrue(presentations.contains("GlobalSearchCoverHost("))
        XCTAssertFalse(presentations.contains(".fullScreenCover(isPresented: $showGlobalSearch)"))
    }

    // MARK: - #21692 — ce que le chrome de la liste ouvre grandit depuis son bouton

    func test_listChromeZoom_sourceIDs_areDistinctAndPrefixed() {
        let ids = ListChromeZoom.allCases.map(\.sourceID)
        XCTAssertEqual(Set(ids).count, ids.count)
        XCTAssertTrue(ids.allSatisfy { $0.hasPrefix("list-chrome:") }, "le namespace est partagé avec le plateau de stories")
    }

    func test_listChromeOpenings_growFromTheirSource() throws {
        let hosts = try code("Meeshy/Features/Navigation/SceneCommandHosts.swift")
        XCTAssertTrue(hosts.contains(".modifier(ListChromeZoomDestination(.plus))"), "la nouvelle conversation grandit depuis le « + »")
        XCTAssertTrue(hosts.contains(".modifier(ListChromeZoomDestination(.searchEverywhere))"), "la recherche globale grandit depuis « Chercher partout »")
        let header = try code("Meeshy/Features/Main/Views/ConversationListHeaderActions.swift")
        XCTAssertTrue(header.contains(".modifier(ListChromeZoomSource(.plus))"))
        let list = try code("Meeshy/Features/Main/Views/ConversationListView.swift")
        XCTAssertTrue(list.contains(".modifier(ListChromeZoomDestination(.plus))"), "le lien de partage grandit depuis le « + » qui le porte")
    }

    func test_listHeader_placesEachActionOnce_inKitGlass() throws {
        let header = try code("Meeshy/Features/Main/Views/ConversationListHeaderActions.swift")
        XCTAssertFalse(header.contains(".adaptiveGlass("), "une seule recette de disque : HeaderActionButton")
        XCTAssertFalse(header.contains("AdaptiveGlassContainer"))
        XCTAssertTrue(header.contains("MeeshyGlassGroup("))
        XCTAssertEqual(occurrences(of: "showShareLinkSheet = true", in: header), 1)
        let plus = try XCTUnwrap(header.range(of: "systemImage: \"plus\""))
        let menu = try XCTUnwrap(header.range(of: ".contextMenu {"))
        let share = try XCTUnwrap(header.range(of: "showShareLinkSheet = true"))
        XCTAssertTrue(plus.lowerBound < menu.lowerBound && menu.lowerBound < share.lowerBound,
                      "créer un lien de partage vit dans le menu du « + », plus au repos")
    }
}

