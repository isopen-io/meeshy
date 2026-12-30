import Combine
import MeeshySDK
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// Tirer la liste montre, un tirage après l'autre, les archives, les chats protégés, puis ceux du Kernel (#26776, #26777).
/// Un chat protégé ne paraît nulle part ailleurs dans la liste.
@MainActor
final class ConversationShelvesTests: XCTestCase {

    private static let all: [ConversationShelf] = [.archives, .protected, .kernel]
    private let start = Date(timeIntervalSince1970: 1_800_000_000)

    private final class Clock {
        var now: Date
        init(_ now: Date) { self.now = now }
    }

    private final class Locks {
        var protected: Set<String> = []
        var inKernel: Set<String> = []
        var asksCode = false
        let codeTyped = PassthroughSubject<Void, Never>()
    }

    private func makeModel(protected: Set<String> = [], inKernel: Set<String> = [], offersKernel: Bool = true, asksCode: Bool = false)
        -> (sut: ConversationShelfModel, locks: Locks, clock: Clock, center: NotificationCenter) {
        let locks = Locks(), clock = Clock(start), center = NotificationCenter()
        locks.protected = protected
        locks.inKernel = inKernel
        locks.asksCode = asksCode
        let sut = ConversationShelfModel(protectedIds: { locks.protected }, kernelIds: { locks.inKernel }, offersKernel: { offersKernel },
                                         asksCode: { locks.asksCode }, codeTyped: locks.codeTyped.eraseToAnyPublisher(), now: { clock.now }, center: center)
        return (sut, locks, clock, center)
    }

    private func makeConversation(_ id: String, unread: Int = 0, isActive: Bool = true, isArchived: Bool = false) -> Conversation {
        Conversation(id: id, identifier: id, type: .group, title: id, isActive: isActive, unreadCount: unread, isArchivedByUser: isArchived)
    }

    private func shown(_ reveal: ConversationPullReveal) -> [ConversationShelf] { ConversationShelf.allCases.filter(reveal.shows) }

    private func eventually(_ condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(10)) }
    }

    // MARK: - Les tirages

    func test_pulled_threeInARow_revealOneMoreEachTime_andOnlyTheFirstRefreshes() {
        var sut = ConversationPullReveal()

        let refreshes = (0..<3).map { sut.pulled(at: start.addingTimeInterval(Double($0) * 5), offered: Self.all) }

        XCTAssertEqual(refreshes, [true, false, false])
        XCTAssertEqual(shown(sut), [.archives, .protected, .kernel])
    }

    func test_pulled_secondInARow_stopsAtTheProtectedChats() {
        var sut = ConversationPullReveal()
        _ = sut.pulled(at: start, offered: Self.all)
        _ = sut.pulled(at: start, offered: Self.all)

        XCTAssertEqual(shown(sut), [.archives, .protected])
    }

    /// Tout est montré : tirer encore sert de nouveau à actualiser.
    func test_pulled_pastTheLastEntry_refreshes_andKeepsEverythingShown() {
        var sut = ConversationPullReveal()
        for _ in 0..<2 { _ = sut.pulled(at: start, offered: [.archives, .protected]) }

        XCTAssertTrue(sut.pulled(at: start, offered: [.archives, .protected]))
        XCTAssertEqual(shown(sut), [.archives, .protected])
    }

    func test_pulled_tooLateAfterTheLastOne_startsOver() {
        var sut = ConversationPullReveal()
        for _ in 0..<2 { _ = sut.pulled(at: start, offered: Self.all) }

        XCTAssertTrue(sut.pulled(at: start.addingTimeInterval(ConversationPullReveal.patience + 1), offered: Self.all))
        XCTAssertEqual(shown(sut), [.archives])
    }

    func test_pulled_afterReadingFurtherDown_startsOver() {
        var sut = ConversationPullReveal()
        for _ in 0..<2 { _ = sut.pulled(at: start, offered: Self.all) }
        sut.scrolled(to: ConversationPullReveal.departure - 1)

        XCTAssertTrue(sut.pulled(at: start, offered: Self.all))
        XCTAssertEqual(shown(sut), [.archives])
    }

    /// Le rebond d'un tirage bouge la liste de quelques points : la suite tient.
    func test_scrolled_theBounceOfAPull_keepsTheSequence() {
        var sut = ConversationPullReveal()
        _ = sut.pulled(at: start, offered: Self.all)
        [80, 0, -20, 0].forEach { sut.scrolled(to: $0) }

        XCTAssertFalse(sut.pulled(at: start, offered: Self.all))
        XCTAssertEqual(shown(sut), [.archives, .protected])
    }

    // MARK: - L'état

    func test_notePull_withoutAKernel_stopsAtTheProtectedChats() {
        let (sut, _, _, _) = makeModel(offersKernel: false)
        for _ in 0..<4 { _ = sut.notePull() }

        XCTAssertEqual(shown(sut.reveal), [.archives, .protected])
    }

    /// Actualiser les chats protégés que l'on lit ne les referme pas.
    func test_notePull_whileReadingTheProtectedChats_refreshes_andKeepsThemOpen() {
        let (sut, _, clock, _) = makeModel(protected: ["a"])
        for _ in 0..<2 { _ = sut.notePull() }
        sut.showProtected(true)
        clock.now = start.addingTimeInterval(600)

        XCTAssertTrue(sut.notePull())
        XCTAssertTrue(sut.scope.showsProtected)
        XCTAssertTrue(sut.reveal.shows(.protected), "l'entrée par laquelle on en sort reste à l'écran")
    }

    /// Protéger un chat le retire de la liste sans attendre un rechargement ; le sortir du Kernel le rend aux protégés.
    func test_aLockThatChanges_movesTheChatAtOnce() async throws {
        let (sut, locks, _, center) = makeModel()
        XCTAssertTrue(sut.scope.admits("a"))

        locks.protected = ["a"]
        center.post(name: .conversationContentLocksDidChange, object: nil)
        try await eventually { !sut.scope.admits("a") }
        XCTAssertFalse(sut.scope.admits("a"))

        sut.showProtected(true)
        XCTAssertTrue(sut.scope.admits("a"))

        (locks.protected, locks.inKernel) = ([], ["a"])
        center.post(name: .conversationContentLocksDidChange, object: nil)
        try await eventually { !sut.scope.admits("a") }
        XCTAssertFalse(sut.scope.admits("a"), "rangé dans le Kernel, il quitte aussi les chats protégés")
    }

    /// Le téléphone tendu à quelqu'un, l'app rouverte : rien de ce qui était rangé n'est resté à l'écran.
    func test_leavingTheApp_putsEverythingAway() async throws {
        let (sut, _, _, center) = makeModel(protected: ["a"])
        for _ in 0..<3 { _ = sut.notePull() }
        sut.showProtected(true)

        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        try await eventually { !sut.scope.showsProtected }

        XCTAssertFalse(sut.scope.showsProtected)
        XCTAssertEqual(shown(sut.reveal), [])
    }

    // MARK: - Le code tapé dans la recherche (#26798)

    /// Un code posé : aucun tirage ne trahit plus qu'il y a des chats protégés. Le Kernel, lui, garde son propre code.
    func test_notePull_whenACodeIsAsked_neverShowsTheProtectedChats() {
        let (sut, _, _, _) = makeModel(protected: ["a"], asksCode: true)

        let refreshes = (0..<3).map { _ in sut.notePull() }

        XCTAssertEqual(refreshes, [true, false, true])
        XCTAssertEqual(shown(sut.reveal), [.archives, .kernel])
    }

    func test_codeTyped_showsTheEntry_andPullsNoLongerRemoveIt() {
        let (sut, locks, clock, _) = makeModel(protected: ["a"], asksCode: true)
        XCTAssertEqual(shown(sut.reveal), [])

        locks.codeTyped.send()
        XCTAssertEqual(shown(sut.reveal), [.protected])
        XCTAssertFalse(sut.scope.showsProtected, "le code rend l'entrée, il n'ouvre pas la liste à la place de la personne")

        clock.now = start.addingTimeInterval(600)
        _ = sut.notePull()
        XCTAssertEqual(shown(sut.reveal), [.archives, .protected])
    }

    func test_closingTheProtectedChats_asksTheirCodeAgain() {
        let (sut, locks, _, _) = makeModel(protected: ["a"], asksCode: true)
        for _ in 0..<2 { _ = sut.notePull() }
        locks.codeTyped.send()
        sut.showProtected(true)
        XCTAssertEqual(shown(sut.reveal), [.archives, .protected, .kernel])

        sut.showProtected(false)

        XCTAssertEqual(shown(sut.reveal), [.archives, .kernel])
    }

    /// Le code se pose depuis la liste ouverte par deux tirages : en la refermant, l'entrée disparaît, sans attendre.
    func test_settingACodeFromTheOpenList_hidesTheEntryOnceClosed() {
        let (sut, locks, _, _) = makeModel(protected: ["a"])
        for _ in 0..<2 { _ = sut.notePull() }
        sut.showProtected(true)

        locks.asksCode = true
        _ = sut.notePull()
        XCTAssertTrue(sut.reveal.shows(.protected), "l'entrée par laquelle on en sort reste à l'écran")
        sut.showProtected(false)

        XCTAssertFalse(sut.reveal.shows(.protected))
        XCTAssertTrue(sut.reveal.shows(.archives))
    }

    /// Posé depuis les Réglages : l'entrée que deux tirages avaient montrée se retire aussitôt, celle que le code a montrée non.
    func test_settingACodeFromElsewhere_hidesThePulledEntry_neverTheTypedOne() async throws {
        let (sut, locks, _, center) = makeModel(protected: ["a"])
        for _ in 0..<3 { _ = sut.notePull() }

        locks.asksCode = true
        center.post(name: .conversationContentLocksDidChange, object: nil)
        try await eventually { !sut.reveal.shows(.protected) }
        XCTAssertEqual(shown(sut.reveal), [.archives, .kernel])

        locks.codeTyped.send()
        locks.protected = ["a", "b"]
        center.post(name: .conversationContentLocksDidChange, object: nil)
        try await eventually { !sut.scope.admits("b") }
        XCTAssertTrue(sut.reveal.shows(.protected))
    }

    /// Le Kernel cesse d'être servi : ses chats redeviennent des chats protégés, sans attendre un autre verrou.
    func test_aKernelNoLongerServed_givesItsChatsBackToTheProtectedOnes() async throws {
        let (sut, locks, _, center) = makeModel(inKernel: ["a"])
        sut.showProtected(true)
        XCTAssertFalse(sut.scope.admits("a"))

        (locks.protected, locks.inKernel) = (["a"], [])
        center.post(name: GatewayCapabilityMemory.didChange, object: nil)
        try await eventually { sut.scope.admits("a") }

        XCTAssertTrue(sut.scope.admits("a"))
    }

    func test_leavingTheApp_forgetsTheTypedCode() async throws {
        let (sut, locks, _, center) = makeModel(protected: ["a"], asksCode: true)
        locks.codeTyped.send()

        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        try await eventually { !sut.reveal.shows(.protected) }

        XCTAssertEqual(shown(sut.reveal), [])
    }

    func test_protectedNow_saysHowToFindTheChatAgain() {
        let byPulls = ConversationShelfCopy.protectedNow("Léa", byCode: false), byCode = ConversationShelfCopy.protectedNow("Léa", byCode: true)

        XCTAssertTrue(byPulls.contains("Léa") && byCode.contains("Léa"))
        XCTAssertNotEqual(byPulls, byCode)
    }

    // MARK: - Ce que la liste montre

    private func listed(_ conversations: [Conversation], filters: Set<ConversationFilter> = ConversationFilterComposition.neutral,
                        search: String = "", scope: ConversationListScope) -> [String] {
        ConversationListViewModel.filterConversations(conversations, searchText: search, filters: filters, scope: scope).map(\.id)
    }

    func test_filterConversations_putAwayChats_areInNoOrdinaryList_searchAndArchivesIncluded() {
        let all = [makeConversation("libre"), makeConversation("code"), makeConversation("coffre"),
                   makeConversation("code-archive", isArchived: true), makeConversation("archive", isArchived: true)]
        let scope = ConversationListScope(protected: ["code", "code-archive"], inKernel: ["coffre"])

        XCTAssertEqual(listed(all, scope: scope), ["libre"])
        XCTAssertEqual(listed(all, search: "co", scope: scope), [])
        XCTAssertEqual(listed(all, filters: [.archived], scope: scope), ["archive"])
    }

    func test_filterConversations_protectedChatsOpen_showsThemAll_andNeverTheKernelOnes() {
        let all = [makeConversation("libre"), makeConversation("code", unread: 2), makeConversation("coffre"),
                   makeConversation("code-archive", isArchived: true), makeConversation("code-ferme", isActive: false)]
        let scope = ConversationListScope(protected: ["code", "code-archive", "code-ferme"], inKernel: ["coffre"], showsProtected: true)

        XCTAssertEqual(listed(all, scope: scope), ["code", "code-archive", "code-ferme"])
        XCTAssertEqual(listed(all, filters: [.unread], scope: scope), ["code"])
    }

    func test_emptied_namesTheOpenEntry_onlyWhenNoOtherFilterEmptiesTheList() {
        let protected = ConversationListScope(showsProtected: true), ordinary = ConversationListScope()

        XCTAssertEqual(ConversationShelf.emptied(protected, filters: ConversationFilterComposition.neutral), .protected)
        XCTAssertEqual(ConversationShelf.emptied(ordinary, filters: [.archived]), .archives)
        XCTAssertNil(ConversationShelf.emptied(ordinary, filters: [.archived, .unread]))
        XCTAssertNil(ConversationShelf.emptied(protected, filters: [.unread]))
        XCTAssertNil(ConversationShelf.emptied(ordinary, filters: ConversationFilterComposition.neutral))
    }

    // MARK: - Ce que les autres écrans en montrent

    /// La feuille d'envoi : un chat du Kernel n'y est pas nommé, un chat protégé y reste joignable.
    func test_shareRecipients_leaveOutTheKernelChats() {
        let sut = LiveShareRecipientDirectory(keptInKernel: { ["coffre"] })

        let offered = sut.recipients([makeConversation("libre"), makeConversation("coffre"), makeConversation("code")])

        XCTAssertEqual(offered.compactMap(\.conversationId), ["libre", "code"])
    }

    /// Cache, première page, recherche et canaux passent tous par cette porte.
    func test_shareDirectory_hasOnlyOneDoorForAConversation() throws {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Share/ShareRecipientDirectory.swift"))

        XCTAssertEqual(code.components(separatedBy: "ShareRecipient(conversation:").count - 1, 1)
    }

    /// L'aperçu montre ce que le widget publie : ni un chat protégé, pas même son nom, ni un chat du Kernel.
    func test_widgetPreview_showsNeitherAProtectedChat_norAKernelChat() {
        let secret = Conversation(id: "code", identifier: "code", type: .group, title: "code", lastMessagePreview: "Mot de passe : 1234")
        let scope = ConversationListScope(protected: ["code"], inKernel: ["coffre"])

        XCTAssertEqual(WidgetPreviewView.recent([makeConversation("coffre"), secret, makeConversation("libre")], scope: scope).map(\.id), ["libre"])
        XCTAssertEqual(WidgetPreviewView.recent([secret], scope: ConversationListScope()).map(\.id), ["code"])
    }

    // MARK: - Ce que disent les entrées

    func test_line_archives_countsTheOrdinaryOnes_neverAPutAwayChat() {
        let all = [makeConversation("a", isArchived: true), makeConversation("code", isArchived: true), makeConversation("b")]
        let line = ConversationShelfLine.of(.archives, conversations: all, scope: ConversationListScope(protected: ["code"]), isOpen: false)

        XCTAssertEqual(line.badge, 1)
        XCTAssertNil(line.subtitle)
    }

    func test_line_protected_saysWhatWaits_orHowToProtectAChat() {
        let all = [makeConversation("code", unread: 3), makeConversation("libre", unread: 9)]

        let waiting = ConversationShelfLine.of(.protected, conversations: all, scope: ConversationListScope(protected: ["code"]), isOpen: false)
        let none = ConversationShelfLine.of(.protected, conversations: all, scope: ConversationListScope(), isOpen: false)

        XCTAssertEqual(waiting.badge, 3)
        XCTAssertNil(none.badge)
        XCTAssertEqual(none.subtitle, ConversationShelfCopy.howToProtect)
    }

    func test_line_open_saysHowToGoBack() {
        let scope = ConversationListScope(protected: ["code"], showsProtected: true)

        XCTAssertEqual(ConversationShelfLine.of(.protected, conversations: [makeConversation("code")], scope: scope, isOpen: true).subtitle,
                       ConversationShelfCopy.back)
    }

    /// Le Kernel ne dit pas combien il garde : son contenu ne se devine pas avant son code.
    func test_line_kernel_neverSaysWhatItHolds() {
        let scope = ConversationListScope(inKernel: ["coffre"])

        let line = ConversationShelfLine.of(.kernel, conversations: [makeConversation("coffre", unread: 4)], scope: scope, isOpen: false)

        XCTAssertNil(line.badge)
        XCTAssertEqual(line.subtitle, ConversationShelfCopy.kernelCode)
    }

    // MARK: - Le montage

    /// Les entrées sont entre les filtres et la première conversation (World), et la liste n'observe pas leur état : elle
    /// se redessinerait pendant un tirage, ce qui annulerait l'actualisation en cours (#23313).
    /// Les deux feuilles qui proposent un groupe passent par la portée de la liste : un chat du Kernel n'y paraît pas.
    func test_thePickers_neverNameAKernelChat() throws {
        for (path, offered) in ["Main/Views/ConversationListView.swift": "nameable(conversationViewModel.conversations).filter { canCreateShareLink(for: $0) }",
                                "Links/Views/CreateTrackingLinkView.swift": "conversations: (conversationList.map { $0.shelves.scope.nameable($0.conversations) }"] {
            XCTAssertTrue(AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/" + path)).contains(offered), path)
        }
    }

    func test_theList_mountsTheEntriesAboveItsFirstRow_andNeverObservesThem() throws {
        let list = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift"))
        let chips = try XCTUnwrap(list.range(of: "ConversationListFilterChipRow("))
        let entries = try XCTUnwrap(list.range(of: "ConversationShelfEntries("))
        let rows = try XCTUnwrap(list.range(of: "if let emptyBranch = currentEmptyBranch"))

        XCTAssertTrue(chips.lowerBound < entries.lowerBound && entries.lowerBound < rows.lowerBound)
        XCTAssertTrue(list.contains("guard conversationViewModel.shelves.notePull() else { return }"))
        XCTAssertFalse(list.contains("var shelves"), "la liste ne tient pas l'état des entrées : le view model le tient, elles l'observent")
    }

    /// Le sélecteur d'apps photographie l'écran avant que la liste se referme : « Chats protégés » y est couverte (#26800).
    func test_theProtectedList_isCoveredOutsideTheForeground() throws {
        XCTAssertTrue(ProtectedContentCover.hides(phase: .inactive, isProtected: true))
        XCTAssertTrue(ProtectedContentCover.hides(phase: .background, isProtected: true))
        XCTAssertFalse(ProtectedContentCover.hides(phase: .active, isProtected: true))
        XCTAssertFalse(ProtectedContentCover.hides(phase: .inactive, isProtected: false), "un écran ordinaire reste tel quel")

        let list = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift"))
        XCTAssertTrue(list.contains("ProtectedContentCover { conversationViewModel.shelves.scope.showsProtected }"))
    }

    /// Un fil protégé, ouvert avec son code, y est couvert aussi, où qu'il soit monté.
    func test_everyThreadMount_isCoveredOutsideTheForeground() throws {
        for path in ["RootLayers/RootRouteDestination.swift", "iPadRootView.swift", "AdaptiveRootView.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/" + path))
            XCTAssertEqual(source.components(separatedBy: ".reportsConversationViewing(").count,
                           source.components(separatedBy: ".modifier(ProtectedThreadCover(conversationId:").count, path)
        }
    }

    /// Changer de compte referme « Chats protégés », même dans une fenêtre qui garde sa liste (#20761).
    func test_theSessionExits_theProtectedListIsPutAway() async throws {
        let center = NotificationCenter(), chat = "0000000000000000000000e1"
        let sut = ConversationShelfModel(protectedIds: { [chat] }, kernelIds: { [] }, offersKernel: { true }, asksCode: { false }, center: center)
        sut.showProtected(true)

        center.post(name: .conversationLockSessionDidExit, object: nil)

        for _ in 0..<100 where sut.scope.showsProtected { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(sut.scope.showsProtected)
    }

    /// La roue dentée n'existe que dans « Chats protégés », seule action de leur en-tête ; l'action « Kernel » aussi (#26798).
    func test_theProtectedList_aloneOffersItsSettings_andTheKernelAction() throws {
        let header = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+HeaderOverlay.swift"))
        let condition = try XCTUnwrap(header.range(of: "if showsProtected {"))
        let gear = try XCTUnwrap(header.range(of: "ProtectedChatsSettingsButton()"))
        let usual = try XCTUnwrap(header.range(of: "ViewThatFits(in: .horizontal)"))
        XCTAssertTrue(condition.lowerBound < gear.lowerBound && gear.lowerBound < usual.lowerBound)
        XCTAssertTrue(header.contains("showsProtected: Bool { shelfModel.scope.showsProtected }"))

        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+RowBuilder.swift"))
        XCTAssertTrue(rows.contains("offersKernel: conversationViewModel.shelves.scope.showsProtected && ConversationKernelMove.isOffered"))
    }
}
