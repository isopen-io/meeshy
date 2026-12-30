import XCTest
import MeeshySDK
@testable import Meeshy

/// #26800 — l'appel d'un groupe rangé dans le Kernel ne dit pas lequel : ni à l'écran, ni sur l'écran verrouillé, ni dans
/// les Récents du téléphone. Les personnes de l'appel, elles, gardent leur nom : c'est à elles que l'on parle.
@MainActor
final class KernelCallNamesTests: XCTestCase {

    private final class NoActiveCall: ActiveCallServiceProviding, @unchecked Sendable {
        func activeCall(conversationId: String) async throws -> ActiveCallSession? { nil }
        func callSession(callId: String) async throws -> ActiveCallSession? { nil }
    }

    private func makeSUT(kernel: DeclaredKernelChats, title: String? = "Famille") -> (sut: GroupCallMeshCoordinator, host: MockGroupCallHost) {
        let host = MockGroupCallHost()
        let sut = GroupCallMeshCoordinator(
            linkFactory: MockGroupPeerLinkFactory(), signaling: MockGroupCallSignaling(), activeCalls: NoActiveCall(),
            now: { Date(timeIntervalSince1970: 100) }, samplingInterval: .seconds(3600), primaryVideoCeiling: { _ in },
            systemCallName: { [weak host] in host?.recordSystemCallName($0) },
            isInKernel: { kernel.mayBeInKernel($0) }
        )
        sut.markGroupConversation("group1", title: title)
        sut.attach(host: host)
        addTeardownBlock { _ = host }
        return (sut, host)
    }

    // MARK: - Le nom de l'appel

    func test_groupTitle_ofAKernelGroup_isNeutral_andTheOthersKeepTheirs() {
        let (sut, _) = makeSUT(kernel: DeclaredKernelChats(["group1"]))
        sut.markGroupConversation("group2", title: "Équipe")

        XCTAssertEqual(sut.groupTitle(for: "group1"), ProtectedConversationName.neutral)
        XCTAssertEqual(sut.groupTitle(for: "group2"), "Équipe")
        XCTAssertNil(sut.groupTitle(for: "ordinaire"))
    }

    /// Sans titre, un groupe se nomme par ses membres : rangé, cette liste le désignerait aussi bien.
    func test_groupTitle_ofAnUntitledKernelGroup_isNeutralToo() {
        let (sut, _) = makeSUT(kernel: DeclaredKernelChats(["group1"]), title: nil)

        XCTAssertEqual(sut.groupTitle(for: "group1"), ProtectedConversationName.neutral)
    }

    func test_screenName_silencesTheGroup_andKeepsThePerson() {
        let (sut, _) = makeSUT(kernel: DeclaredKernelChats(["group1", "dm1"]))

        XCTAssertEqual(sut.screenName("Famille", in: "group1"), ProtectedConversationName.neutral)
        XCTAssertEqual(sut.screenName("Awa", in: "dm1"), "Awa", "l'écran d'appel montre à qui l'on parle")
    }

    /// L'écran verrouillé et les Récents se lisent sans code : un tête-à-tête rangé s'y tait aussi.
    func test_systemName_silencesEveryKernelChat() {
        let (sut, _) = makeSUT(kernel: DeclaredKernelChats(["group1", "dm1"]))

        XCTAssertEqual(sut.systemName("Famille", in: "group1"), ProtectedConversationName.neutral)
        XCTAssertEqual(sut.systemName("Awa", in: "dm1"), ProtectedConversationName.neutral)
        XCTAssertEqual(sut.systemName("Bob", in: "dm2"), "Bob")
    }

    // MARK: - Pendant l'appel

    func test_rangingTheGroupDuringItsCall_renamesTheCall_andGivesItsNameBackWhenItLeaves() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)
        host.groupPrimaryDisplayName = "Famille"
        XCTAssertEqual(sut.systemName("Famille", in: "group1"), "Famille", "l'appel part sous son nom")

        kernel.ids = ["group1"]
        sut.conversationNamesDidChange()
        XCTAssertEqual(host.titles, [ProtectedConversationName.neutral])
        XCTAssertEqual(host.systemCallNames, [ProtectedConversationName.neutral])

        host.groupPrimaryDisplayName = ProtectedConversationName.neutral
        kernel.ids = []
        sut.conversationNamesDidChange()
        XCTAssertEqual(host.titles.last, "Famille")
        XCTAssertEqual(host.systemCallNames.last, "Famille")
    }

    /// L'appel reçu porte le nom de l'appelant : ranger le groupe ne renomme pas la personne.
    func test_rangingTheGroup_neverRenamesThePersonOnTheOtherEnd() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)

        kernel.ids = ["group1"]
        sut.conversationNamesDidChange()

        XCTAssertTrue(host.titles.isEmpty)
        XCTAssertTrue(host.systemCallNames.isEmpty)
    }

    /// Le premier pair parti, l'écran ne porte plus le nom du groupe : le système, lui, l'a gardé.
    func test_rangingTheGroup_renamesTheSystemCall_whateverTheScreenShows() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)
        _ = sut.systemName("Famille", in: "group1")
        host.groupPrimaryDisplayName = nil

        kernel.ids = ["group1"]
        sut.conversationNamesDidChange()
        sut.conversationNamesDidChange()

        XCTAssertEqual(host.systemCallNames, [ProtectedConversationName.neutral], "une fois, pas à chaque verrou qui change")
    }

    func test_rangingADirect_duringItsCall_renamesTheSystemCall_andKeepsThePersonOnScreen() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)
        host.groupConversationId = "dm1"
        _ = sut.systemName("Awa", in: "dm1")

        kernel.ids = ["dm1"]
        sut.conversationNamesDidChange()

        XCTAssertEqual(host.systemCallNames, [ProtectedConversationName.neutral])
        XCTAssertTrue(host.titles.isEmpty)
    }

    func test_anotherChatChangingItsLock_leavesTheCallAlone() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)
        host.groupPrimaryDisplayName = "Famille"
        _ = sut.systemName("Famille", in: "group1")

        kernel.ids = ["autre"]
        sut.conversationNamesDidChange()

        XCTAssertTrue(host.titles.isEmpty)
        XCTAssertTrue(host.systemCallNames.isEmpty)
    }

    /// Un tête-à-tête qui bascule vers un groupe rangé : CallKit apprend le nom neutre, jamais le vrai.
    func test_adoptingAKernelGroup_givesCallKitTheNeutralName() {
        let (sut, host) = makeSUT(kernel: DeclaredKernelChats(["group2"]))

        sut.adoptCallConversation(JSONStub.decode(#"""
        {"callId":"call1","conversationId":"group2","previousConversationId":"group1","conversationType":"group",
         "conversationTitle":"Famille","memberUserIds":["me","b","c"],"created":true,"reason":"invitation"}
        """#))

        XCTAssertEqual(host.systemCallNames, [ProtectedConversationName.neutral])
    }

    /// La bascule d'un duo vers un groupe donne un nom au système : rangé ensuite, le groupe l'y perd aussi.
    func test_rangingAGroupBornDuringTheCall_renamesTheSystemCall() {
        let kernel = DeclaredKernelChats()
        let (sut, host) = makeSUT(kernel: kernel)
        sut.adoptCallConversation(JSONStub.decode(#"""
        {"callId":"call1","conversationId":"group2","previousConversationId":"group1","conversationType":"group",
         "conversationTitle":"Équipe","memberUserIds":["me","b","c"],"created":true,"reason":"invitation"}
        """#))

        kernel.ids = ["group2"]
        sut.conversationNamesDidChange()

        XCTAssertEqual(host.systemCallNames, ["Équipe", ProtectedConversationName.neutral])
    }

    // MARK: - Rappeler depuis les Récents du téléphone

    /// Les Récents rendent le nom neutre qu'on leur a donné : sorti du Kernel, le chat retrouve le sien.
    func test_callingBackFromRecents_readsTheNameAgain_onceTheChatLeftTheKernel() {
        let direct: APIConversation = JSONStub.decode(#"""
        {"id":"dm1","identifier":"dm1","type":"direct","title":"Awa","createdAt":"2026-12-01T10:00:00.000Z"}
        """#)
        func called(_ name: String, kernel: Set<String>) -> String {
            CallStarter.calledName(name, in: direct, currentUserId: "me", kernel: DeclaredKernelChats(kernel))
        }

        XCTAssertEqual(called(ProtectedConversationName.neutral, kernel: ["dm1"]), ProtectedConversationName.neutral)
        XCTAssertNotEqual(called(ProtectedConversationName.neutral, kernel: []), ProtectedConversationName.neutral)
        XCTAssertEqual(called("Awa Diop", kernel: []), "Awa Diop")
    }

    // MARK: - L'en-tête, la bannière réduite et les montages

    private func conversation(_ type: MeeshyConversation.ConversationType) -> MeeshyConversation {
        var conversation = MeeshyConversation(id: "c1", identifier: "famille", type: type, title: "Famille",
                                               avatar: "https://gate.meeshy.me/f.jpg", theme: .work)
        conversation.userState.customName = "Les miens"
        return conversation
    }

    private func cache(_ conversation: MeeshyConversation, kernel: Set<String>) -> CallConversationCache {
        CallConversationCache(list: { [conversation] }, kernel: DeclaredKernelChats(kernel))
    }

    func test_cachedConversation_ofAKernelGroup_carriesNoNameNoPictureNoColour() async throws {
        let served = await cache(conversation(.group), kernel: ["c1"]).cachedConversation(id: "c1")
        let family = try XCTUnwrap(served)

        XCTAssertEqual(family.title, ProtectedConversationName.neutral)
        XCTAssertNil(family.userState.customName)
        XCTAssertNil(family.avatar)
        XCTAssertEqual(family.type, .group)
        XCTAssertNotEqual(family.colorPalette.primary, conversation(.group).colorPalette.primary)
    }

    func test_cachedConversation_ofADirect_orAnOrdinaryGroup_staysWhole() async throws {
        let direct = await cache(conversation(.direct), kernel: ["c1"]).cachedConversation(id: "c1")
        XCTAssertEqual(direct?.title, "Famille")
        let group = await cache(conversation(.group), kernel: []).cachedConversation(id: "c1")
        XCTAssertEqual(group?.userState.customName, "Les miens")
        let absent = await cache(conversation(.group), kernel: []).cachedConversation(id: "c2")
        XCTAssertNil(absent)
    }

    // MARK: - Le câblage

    /// L'appel sortant donne deux noms, l'un à l'écran, l'autre au système : chacun passe par la règle.
    func test_theDial_andTheLiveSurfaces_askForTheSilencedName() throws {
        let call = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Call")
        func source(_ path: String) throws -> String {
            AppSourceGuard.stripComments(try String(contentsOf: call.appendingPathComponent(path), encoding: .utf8))
        }

        let dial = try source("Services/CallCollaborators/CallOutgoingDial.swift")
        XCTAssertEqual(dial.components(separatedBy: "call.remoteUsername = GroupCallMeshCoordinator.shared.screenName(").count - 1, 2,
                       "lancer et rejoindre")
        XCTAssertFalse(dial.contains("call.remoteUsername = displayName"))
        XCTAssertTrue(dial.contains("displayName: GroupCallMeshCoordinator.shared.systemName(displayName, in: conversationId)"))
        XCTAssertTrue(try source("Services/CallManager+GroupMesh.swift").contains("self?.mesh.conversationNamesDidChange()"))
        for view in ["Views/CallView+Header.swift", "Views/CallReducedCaption.swift", "Views/FloatingCallPillView.swift"] {
            XCTAssertTrue(try source(view).contains(".modifier(CallNamesRefresh(conversationId: callManager.conversationId) {"), view)
            XCTAssertFalse(try source(view).contains(".task(id: callManager.conversationId)"), view)
        }
        XCTAssertTrue(try source("Views/CallReducedCaption.swift").contains(".onReceive(NotificationCenter.default.conversationNamesDidChange)"))
    }
}
