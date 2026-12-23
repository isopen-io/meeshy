import XCTest
@testable import Meeshy
import MeeshySDK

/// Verrouille le contenu de l'échelle du bouton flottant menu.
///
/// Le barreau qui suit les notifications est le **journal d'appels** : icône téléphone, destination
/// `ContactsHubView` ouverte sur l'onglet Appels. Il a remplacé l'ancien
/// barreau Contacts (icône `person.2.fill` → annuaire), qui restait atteignable
/// via l'onglet Contacts du hub. Un retour en arrière casse ce test.
@MainActor
final class RootMenuLadderEntryTests: XCTestCase {

    // MARK: - Ordre des barreaux

    func test_allCases_ordersLadderFromLinksToSettings() {
        XCTAssertEqual(
            RootMenuLadderEntry.allCases,
            [.game, .links, .notifications, .calls, .communities, .settings]
        )
    }

    // MARK: - Le premier barreau ouvre le jeu (#17769)

    func test_firstRung_isTheGame_closestToTheButton() {
        XCTAssertEqual(RootMenuLadderEntry.allCases.first, .game)
    }

    func test_game_opensProgression_withTheTrophyItWearsElsewhere() {
        XCTAssertEqual(RootMenuLadderEntry.game.route, .progression)
        XCTAssertEqual(RootMenuLadderEntry.game.icon, "trophy.fill", "même icône que le Profil et les Réglages")
    }

    func test_ladder_dropsTheGameWhenTheGameIsHidden() {
        XCTAssertEqual(RootMenuLadderEntry.ladder(gameHidden: false), RootMenuLadderEntry.allCases)
        XCTAssertEqual(RootMenuLadderEntry.ladder(gameHidden: true), [.links, .notifications, .calls, .communities, .settings])
    }

    func test_chrome_drawsTheFilteredLadder() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/RootFloatingChrome.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertFalse(source.contains("RootMenuLadderEntry.allCases"), "l'échelle dessinée suit « Jeu masqué »")
        XCTAssertTrue(source.contains("RootMenuLadderEntry.ladder(gameHidden:"))
    }

    // MARK: - Les actes du jour entourent le barreau du jeu (#25931)

    func test_actsRing_isWornByTheGameRungAlone() {
        let ring = GameActsRing(done: 2, total: 3)
        XCTAssertEqual(RootMenuLadderEntry.game.actsRing(ring), ring)
        XCTAssertNil(RootMenuLadderEntry.game.actsRing(nil))
        for entry in RootMenuLadderEntry.allCases where entry != .game {
            XCTAssertNil(entry.actsRing(ring), "\(entry)")
        }
    }

    func test_menuDisc_noLongerDrawsTheRing() throws {
        let chrome = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/RootFloatingChrome.swift"))
        XCTAssertFalse(chrome.contains("MenuActsRingView("))
        XCTAssertTrue(chrome.contains("ring: entry.actsRing(actsRing)"))
    }

    func test_allCases_lastRungIsSettings() {
        XCTAssertEqual(RootMenuLadderEntry.allCases.last, .settings)
    }

    // MARK: - Le 3e barreau est le journal d'appels

    func test_callsRung_followsNotifications() {
        let ladder = RootMenuLadderEntry.allCases
        XCTAssertEqual(ladder[ladder.firstIndex(of: .notifications)! + 1], .calls)
    }

    func test_calls_usesPhoneIcon() {
        XCTAssertEqual(RootMenuLadderEntry.calls.icon, "phone.fill")
    }

    func test_calls_routesToContactsHubOnCallsTab() {
        XCTAssertEqual(RootMenuLadderEntry.calls.route, .contacts(.calls))
    }

    func test_noRung_opensContactsDirectory() {
        XCTAssertFalse(
            RootMenuLadderEntry.allCases.contains { $0.route == .contacts(.contacts) },
            "L'annuaire s'atteint via l'onglet Contacts du hub, pas par un barreau dédié"
        )
    }

    // MARK: - « Découvrir » a quitté l'échelle (#21316)

    /// La vue Amis s'ouvre par le bouton Amis des en-têtes Chats et Feed ; aucun barreau ne la double.
    func test_noRung_opensPeopleDiscovery() {
        XCTAssertFalse(RootMenuLadderEntry.allCases.contains { entry in
            if case .peopleDiscovery = entry.route { return true }
            return false
        })
    }

    /// La pastille des demandes reçues a suivi : le bouton Amis la porte, l'échelle ne la connaît plus.
    func test_pendingRequestsBadge_livesOnTheFriendsHeaderButton() throws {
        let views = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views")
        let read: (String) throws -> String = { file in
            AppSourceGuard.stripComments(try String(contentsOf: views.appendingPathComponent(file), encoding: .utf8))
        }
        XCTAssertTrue(try read("FriendsHeaderButton.swift").contains("friendship.pendingReceivedCount"))
        XCTAssertFalse(try read("RootFloatingChrome.swift").contains("pendingReceivedCount"))
        XCTAssertFalse(try read("RootMenuLadderEntry.swift").contains("pendingFriendRequests"))
        XCTAssertTrue(try read("ConversationListHeaderActions.swift").contains("FriendsHeaderButton(chrome: .glass)"))
        XCTAssertTrue(try read("FriendsHeaderButton.swift").contains("FriendsAttention.of("))
    }

    /// Le bouton Amis dit chaque signal à VoiceOver, à la suite des demandes (#21604) ; sans rien à porter, il se tait.
    func test_friendsHeaderButton_accessibilityValue_saysEachSignalAfterTheRequests() {
        XCTAssertNil(FriendsHeaderButton.accessibilityValue(.none))

        let invited = FriendsHeaderButton.accessibilityValue(FriendsAttention(requests: 0, duoInvitation: true, play: false))
        XCTAssertEqual(invited, FriendsHeaderButton.duoInvitationAccessibilityValue)

        XCTAssertNotNil(FriendsHeaderButton.accessibilityValue(FriendsAttention(requests: 0, duoInvitation: false, play: false, newSuggestions: 3)))
        let all = FriendsHeaderButton.accessibilityValue(FriendsAttention(requests: 2, duoInvitation: true, play: true))
        let expected = [
            FriendsHeaderButton.pendingAccessibilityValue(2),
            FriendsHeaderButton.duoInvitationAccessibilityValue,
            FriendsHeaderButton.duoPlayAccessibilityValue,
        ].compactMap { $0 }.joined(separator: ", ")
        XCTAssertEqual(all, expected)
    }

    // MARK: - Destinations

    func test_routes_matchEachRung() {
        XCTAssertEqual(RootMenuLadderEntry.links.route, .links)
        XCTAssertEqual(RootMenuLadderEntry.notifications.route, .notifications)
        XCTAssertEqual(RootMenuLadderEntry.communities.route, .communityList)
        XCTAssertEqual(RootMenuLadderEntry.settings.route, .settings)
    }

    /// La Progression reste un écran PROFOND : le bandeau du jeu ne se pose pas au-dessus du jeu lui-même
    /// (`PlayerBannerPlacement`). C'est la seule exception de l'échelle.
    func test_allRoutes_areHubRoutes_butTheGame() {
        for entry in RootMenuLadderEntry.allCases where entry != .game {
            XCTAssertTrue(entry.route.isHub, "\(entry) doit pointer sur une route hub")
        }
        XCTAssertFalse(RootMenuLadderEntry.game.route.isHub)
    }

    // MARK: - Badges

    func test_badge_onlyNotificationsCarryOne() {
        XCTAssertEqual(RootMenuLadderEntry.notifications.badge, .unreadNotifications)
        XCTAssertNil(RootMenuLadderEntry.calls.badge)
        XCTAssertNil(RootMenuLadderEntry.links.badge)
        XCTAssertNil(RootMenuLadderEntry.communities.badge)
        XCTAssertNil(RootMenuLadderEntry.settings.badge)
        XCTAssertNil(RootMenuLadderEntry.game.badge, "« Ma Légende » signale par un point, sans chiffre (#18165)")
    }

    // MARK: - Présentation

    /// #21692 — `link.badge.plus` est réservé à la CRÉATION d'un lien de partage (menu du « + », menu
    /// d'avatar) : la gestion porte « link », le lien raccourci de la queue de liste un glyphe à lui.
    func test_linkGlyphs_saySeparateActions() {
        XCTAssertEqual(RootMenuLadderEntry.links.icon, "link")
        let shortcut = ConversationListQuickActions.Action.shortcutLink.icon
        XCTAssertNotEqual(shortcut, "link.badge.plus")
        XCTAssertNotEqual(shortcut, RootMenuLadderEntry.links.icon)
    }

    func test_icons_areAllDistinct() {
        let icons = RootMenuLadderEntry.allCases.map(\.icon)
        XCTAssertEqual(Set(icons).count, icons.count)
    }

    func test_labels_areNeverEmpty() {
        for entry in RootMenuLadderEntry.allCases {
            XCTAssertFalse(entry.label.isEmpty, "\(entry) doit porter un libellé")
        }
    }

    func test_colorHex_isSixDigitHex() {
        for entry in RootMenuLadderEntry.allCases {
            XCTAssertEqual(entry.colorHex.count, 6, "\(entry): \(entry.colorHex)")
            XCTAssertTrue(
                entry.colorHex.allSatisfy(\.isHexDigit),
                "\(entry): \(entry.colorHex) n'est pas hexadécimal"
            )
        }
    }

    // MARK: - Le point de « Ma Légende » (#18165)

    func test_onlyTheGameRungSignalsTheGameAttention() {
        let raised = GameAttention(chestReady: true, flameAtRisk: true)
        XCTAssertTrue(RootMenuLadderEntry.game.showsAttentionDot(raised))
        for entry in RootMenuLadderEntry.allCases where entry != .game {
            XCTAssertFalse(entry.showsAttentionDot(raised), "\(entry) ne porte pas le point du jeu")
        }
    }

    func test_theGameRung_showsNoDot_whenNothingIsSignaled() {
        XCTAssertFalse(RootMenuLadderEntry.game.showsAttentionDot(.none))
    }

    func test_theGameRungLabel_saysWhatTheGameSignals() {
        XCTAssertEqual(RootMenuLadderEntry.game.accessibilityLabel(attention: .none), RootMenuLadderEntry.game.label)
        let chest = RootMenuLadderEntry.game.accessibilityLabel(attention: GameAttention(chestReady: true, flameAtRisk: false))
        let flame = RootMenuLadderEntry.game.accessibilityLabel(attention: GameAttention(chestReady: false, flameAtRisk: true))
        let both = RootMenuLadderEntry.game.accessibilityLabel(attention: GameAttention(chestReady: true, flameAtRisk: true))
        XCTAssertEqual(Set([RootMenuLadderEntry.game.label, chest, flame, both]).count, 4, "quatre états, quatre noms")
        XCTAssertEqual(RootMenuLadderEntry.notifications.accessibilityLabel(attention: GameAttention(chestReady: true, flameAtRisk: true)),
                       RootMenuLadderEntry.notifications.label)
    }
}
