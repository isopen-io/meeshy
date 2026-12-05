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

    /// La racine pose le namespace du zoom (`RootEnvironmentLayer`) SOUS la couche des feuilles : une feuille
    /// attachée plus haut ne l'hérite pas, et sa destination retombait en silence sur la présentation système.
    func test_newConversationSheet_receivesTheZoomNamespaceExplicitly() throws {
        let hosts = try code("Meeshy/Features/Navigation/SceneCommandHosts.swift")
        let destination = try XCTUnwrap(hosts.range(of: ".modifier(ListChromeZoomDestination(.plus))"))
        let namespace = try XCTUnwrap(hosts.range(of: ".environment(\\.zoomTransitionNamespace, zoomNamespace)"))
        XCTAssertLessThan(destination.lowerBound, namespace.lowerBound, "le namespace se pose AU-DESSUS de la destination qui le lit")
        for path in ["Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift",
                     "Meeshy/Features/Main/Views/RootLayers/iPadRootViewLayers.swift"] {
            let layer = try code(path)
            XCTAssertTrue(layer.contains("statusViewModel: statusViewModel, zoomNamespace: storyZoomNamespace))"), path)
        }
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

    /// #14646, #21692 — les trois feuilles de la liste se ferment par le MÊME ✕ de verre, en haut à gauche.
    func test_listSheets_closeByTheSameGlassCross() throws {
        let cross = "MeeshyGlassButton(systemImage: \"xmark\", label: String(localized: \"common.close\""
        for path in ["Meeshy/Features/Main/Views/NewConversationView.swift",
                     "Meeshy/Features/Main/Views/GlobalSearchView.swift",
                     "Meeshy/Features/Main/Views/ConversationListView+ShareLinkPicker.swift"] {
            let source = try code(path)
            XCTAssertTrue(source.contains(cross), "\(path) : ✕ de verre du kit")
            XCTAssertTrue(source.contains("size: .s32"), path)
            XCTAssertFalse(source.contains("chevron.backward"), "\(path) : une feuille ne se ferme pas par « < »")
            XCTAssertFalse(source.contains("ToolbarItem(placement: .cancellationAction)"), path)
        }
        let search = try code("Meeshy/Features/Main/Views/GlobalSearchView.swift")
        XCTAssertFalse(search.contains("Text(String(localized: \"status.online\""), "la présence se dit par la pastille")
        XCTAssertTrue(search.contains("MeeshyBadge(.count(count), surface: .solid, kind: .err, size: .s18)"))
        let create = try code("Meeshy/Features/Main/Views/NewConversationView.swift")
        XCTAssertTrue(create.contains("kind: .accent, size: .s36"), "« Créer » est un bouton du kit")
        XCTAssertFalse(create.contains("disabledReason:"), "dans la barre, la raison écrite sous « Créer » le pousserait au milieu")
        XCTAssertTrue(create.contains(".accessibilityHint(canCreate ? \"\" : String(localized: \"conversation.new.create.reason\""),
                      "éteint, « Créer » dit pourquoi à VoiceOver")
        XCTAssertFalse(create.contains("hand.raised.fill"), "« Bloqué » se dit une fois")
    }
}

