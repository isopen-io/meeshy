import XCTest
@testable import Meeshy
import MeeshyUI

/// Passe d'interface « contacts » (#21517, #25669) : les vues des contacts, des
/// liens et du partage bougent sur les jetons de K26 et posent leurs boutons
/// d'action au kit — aucun ressort, aucune courbe, aucun fond flou ni bouton
/// système redéclarés localement.
final class ContactsGesturePassGuardTests: XCTestCase {

    private static func source(_ path: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/\(path)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let animatedViews = [
        "Contacts/ContactsHubView.swift",
        "Contacts/ContactsShared.swift",
        "Contacts/CircleRows.swift",
        "Contacts/DiscoverTab.swift",
        "Contacts/BlockedTab.swift",
        "Contacts/BloodRitualView.swift",
        "Links/Views/ShareLinkDetailView+Sections.swift",
        "Links/Views/CreateTrackingLinkView.swift",
        "Share/ShareContentZone.swift",
        "Share/ShareSheetView.swift"
    ]

    func test_animatedViews_whenRead_declareNoLocalCurve() {
        for path in Self.animatedViews {
            let source = Self.source(path)
            XCTAssertFalse(source.isEmpty, "\(path) introuvable")
            XCTAssertFalse(source.contains(".spring("), "\(path) déclare encore un ressort local")
            XCTAssertFalse(source.contains(".easeInOut("), "\(path) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".easeOut("), "\(path) déclare encore une courbe locale")
            XCTAssertFalse(source.contains("MeeshyAnimation.springFast"), "\(path) lit encore l'ancienne table")
            XCTAssertFalse(source.contains("withAnimation {"), "\(path) anime encore hors des jetons")
        }
    }

    func test_imperativeMotion_whenPresent_readsBothReduceMotionPreferences() {
        for path in Self.animatedViews where Self.source(path).contains("meeshyWithMotion(") {
            XCTAssertTrue(Self.source(path).contains("MeeshyMotion.shouldReduce("),
                          "\(path) anime sans lire « Réduire les animations »")
        }
    }

    func test_actionButtons_whenRead_areNeitherSystemNorHandDrawnGlass() {
        let files = ["Contacts/BloodRitualView.swift", "Contacts/CallLinkConfirmation.swift",
                     "Contacts/CirclesTab.swift", "Share/ShareSendBar.swift"]
        for path in files {
            let source = Self.source(path)
            XCTAssertFalse(source.contains(".borderedProminent"), "\(path) pose encore un bouton système")
            XCTAssertFalse(source.contains(".ultraThinMaterial"), "\(path) redessine encore un verre")
        }
    }

    func test_skeleton_whenRead_isTheKitSkeleton() {
        let source = Self.source("Contacts/ContactsSkeletonList.swift")
        XCTAssertFalse(source.contains(".shimmer()"), "le reflet hérité ignore K26")
        XCTAssertTrue(source.contains("MeeshySkeleton("))
        XCTAssertTrue(source.contains("contacts.skeleton.loading"))
    }

    func test_hubHeader_whenRead_doesNotRepeatTheSelectedTab() {
        let source = Self.source("Contacts/ContactsHubView.swift")
        XCTAssertFalse(source.contains("title: selectedTab.title"),
                       "le titre redisait l'onglet sélectionné de la barre juste dessous")
        XCTAssertTrue(source.contains("contacts.hub.title"))
    }

    func test_searchField_whenRead_inksOnTheTheme() {
        let source = Self.source("Contacts/ContactsShared.swift")
        XCTAssertTrue(source.contains("MeeshyField("), "la recherche de l'annuaire est le champ du kit")
        XCTAssertTrue(source.contains("tone: .theme"),
                      "sans ton, le champ hérite du ton par défaut `.deep` et écrit blanc sur le fond clair du thème")
    }

    func test_phonebookSections_whenRead_countOnlyWhatNoChipCounts() {
        let source = Self.source("Contacts/PhonebookListView.swift")
        XCTAssertTrue(source.contains("count: scope == PhonebookLetters.toInviteScope"),
                      "« À inviter » ne se compte nulle part ailleurs ; seul « Sur Meeshy » est compté par sa puce")
    }

    func test_optimisticRemovals_whenConfirmed_doNotToastSuccess() {
        for path in ["Contacts/RequestsViewModel.swift", "Contacts/BlockedViewModel.swift"] {
            XCTAssertFalse(Self.source(path).contains("showSuccess"),
                           "\(path) redit par un toast un retrait que la ligne montre déjà")
        }
    }

    func test_callDetail_whenRead_writesTheCallTypeOnce() {
        let source = Self.source("Contacts/CallDetailSheet.swift")
        XCTAssertFalse(source.contains("calls.detail.type"), "la ligne « Type » redisait l'icône d'en-tête")
    }

    func test_circleLinkSheet_whenRead_closesLikeItsNeighbours() {
        let source = Self.source("Contacts/CircleLinkSheet.swift")
        XCTAssertFalse(source.contains("placement: .confirmationAction"),
                       "« Fermer » se pose en .cancellationAction, comme les feuilles voisines")
    }

    func test_linkDetailMenus_whenRead_offerEditOnce() {
        for path in ["Links/Views/ShareLinkDetailView.swift", "Links/Views/CommunityLinkDetailView.swift"] {
            let source = Self.source(path)
            XCTAssertFalse(source.contains("$showsMore"), "\(path) : le ⋯ surgit encore au bas de l'écran, loin de lui")
            XCTAssertTrue(source.contains("LinksPageMenuItem("), "\(path) : le ⋯ ouvre un menu ancré à lui")
            XCTAssertFalse(source.contains("LinksPageMenuItem(label: ShareLinkDetailCopy.edit"),
                           "\(path) : « Modifier » est déjà une tuile, le ⋯ ne le redit pas")
        }
    }

    // MARK: - Une seule recette pour « écrire / appeler / photo »

    func test_contactReachRecipe_spacing_keepsNeighbouringTouchZonesApart() {
        let side = CGFloat(ContactReachRecipe.size.diameter)
        XCTAssertFalse(MeeshyTapTarget.overlaps(visualA: side, visualB: side, gap: ContactReachRecipe.spacing))
    }

    func test_contactReachRecipe_size_isASecondaryDiscDrawnUnder44() {
        XCTAssertLessThan(ContactReachRecipe.size.diameter, 44)
        XCTAssertEqual(ContactReachRecipe.size.targetSide, 44)
        XCTAssertEqual(ContactReachRecipe.tone, .theme)
    }

    func test_reachButtons_whenRead_allMountTheSharedRecipe() {
        for path in ["Contacts/CallsTab.swift", "Contacts/ContactsListTab.swift", "Contacts/FriendSuggestionRow.swift"] {
            let source = Self.source(path)
            XCTAssertTrue(source.contains("ContactReachRecipe.size"), "\(path) redessine son propre disque")
            XCTAssertFalse(source.contains(".background(Circle().fill("), "\(path) peint encore un disque à la main")
        }
    }

    func test_suggestionAndDiscoverRows_whenAConnectionIsSent_doNotToastWhatTheButtonSays() {
        for path in ["Contacts/FriendSuggestionRow.swift", "Contacts/FriendSuggestionCard.swift", "Contacts/DiscoverTab.swift"] {
            XCTAssertFalse(Self.source(path).contains("onSuccess: { FeedbackToastManager.shared.showSuccess"),
                           "\(path) : « En attente » sur le bouton suffit, le toast le redisait")
        }
    }
}
