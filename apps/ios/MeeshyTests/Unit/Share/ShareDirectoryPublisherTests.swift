import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **L'app remet ses destinataires à l'extension de partage** (#10947) : le
/// cliché `share_directory` de l'App Group porte les conversations de la liste
/// (chiffrée ou non, membres, pair d'une directe) et les personnes à qui écrire
/// (amis, carnet apparié), au nom du compte connecté — et part au logout.
@MainActor
final class ShareDirectoryPublisherTests: XCTestCase {

    private func makeSUT(owner: String?, people: [ShareRecipient] = [], offersKernel: Bool = false,
                         kernelChats: @escaping @MainActor () -> Set<String> = { [] },
                         center: NotificationCenter = NotificationCenter(),
                         whilePeopleLoad: @escaping @MainActor () -> Void = {}) throws -> (WidgetDataManager, UserDefaults) {
        let suite = "group.test.meeshy.sharedirectory.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        let sut = WidgetDataManager(
            suiteName: suite,
            stagingDirectories: [],
            shareDirectoryOwner: { owner },
            shareDirectoryPeople: { _ in
                whilePeopleLoad()
                return people
            },
            shareOffersKernel: { offersKernel },
            contentLocks: { [] },
            kernelChats: kernelChats,
            contentLockChanges: center
        )
        return (sut, defaults)
    }

    private func conversation(_ id: String, type: MeeshyConversation.ConversationType, encrypted: Bool = false) -> MeeshyConversation {
        var conversation = MeeshyConversation(id: id, identifier: id, type: type, title: id.capitalized)
        conversation.memberCount = 5
        conversation.encryptionMode = encrypted ? "e2ee" : nil
        return conversation
    }

    private func lea() -> ShareRecipient {
        ShareRecipient(id: "user:lea", kind: .person, conversationId: nil, userId: "lea", title: "Léa",
                       detail: .friendWithoutConversation, avatarURL: nil)
    }

    func test_publishShareDirectory_writesTheOwnersConversationsAndPeople() async throws {
        let (sut, defaults) = try makeSUT(owner: "me", people: [lea()])

        await sut.publishShareDirectory([conversation("g1", type: .group, encrypted: true), conversation("d1", type: .direct)])

        let snapshot = try XCTUnwrap(ShareDirectorySnapshot.decoded(from: defaults.data(forKey: ShareDirectorySnapshot.defaultsKey)))
        XCTAssertEqual(snapshot.ownerUserId, "me")
        XCTAssertEqual(snapshot.conversations.map(\.id), ["conv:g1", "conv:d1"])
        XCTAssertEqual(snapshot.conversations.first?.isEncrypted, true)
        XCTAssertEqual(snapshot.conversations.first?.detail, .group(members: 5))
        XCTAssertEqual(snapshot.people.map(\.id), ["user:lea"])
    }

    func test_theSnapshot_tellsTheExtensionWhetherTheKernelIsOffered() async throws {
        for offered in [true, false] {
            let (sut, defaults) = try makeSUT(owner: "me", offersKernel: offered)
            await sut.publishShareDirectory([conversation("g1", type: .group)])
            let snapshot = ShareDirectorySnapshot.decoded(from: defaults.data(forKey: ShareDirectorySnapshot.defaultsKey))
            XCTAssertEqual(snapshot?.offersKernel, offered)
        }
    }

    /// Rangé dans le Kernel pendant que les personnes se lisent (#26791) : le cliché écrit après ne le nomme plus, et dit à
    /// l'extension de ne pas le reprendre du serveur.
    func test_aChatMovedToTheKernelMeanwhile_leavesTheSnapshot() async throws {
        final class Kernel { var ids: Set<String> = [] }
        let kernel = Kernel()
        let (sut, defaults) = try makeSUT(owner: "me", kernelChats: { kernel.ids }, whilePeopleLoad: { kernel.ids = ["g1"] })

        await sut.publishShareDirectory([conversation("g1", type: .group), conversation("g2", type: .group)])

        let snapshot = try XCTUnwrap(ShareDirectorySnapshot.decoded(from: defaults.data(forKey: ShareDirectorySnapshot.defaultsKey)))
        XCTAssertEqual(snapshot.conversations.map(\.id), ["conv:g2"])
        XCTAssertEqual(snapshot.keptInKernel, ["g1"])
    }

    /// Jugé absent puis de nouveau servi, le Kernel reprend ses chats : le cliché déjà écrit se refait sans eux.
    func test_aKernelServedAgain_takesItsChatsOutOfTheSnapshot() async throws {
        final class Kernel { var ids: Set<String> = [] }
        let kernel = Kernel(), center = NotificationCenter()
        let (sut, defaults) = try makeSUT(owner: "me", kernelChats: { kernel.ids }, center: center)
        func published() -> [String]? {
            ShareDirectorySnapshot.decoded(from: defaults.data(forKey: ShareDirectorySnapshot.defaultsKey))?.conversations.map(\.id)
        }
        func waitFor(_ expected: [String]) async throws {
            let deadline = Date().addingTimeInterval(10)
            while published() != expected, Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(published(), expected)
        }
        sut.publishConversations([conversation("g1", type: .group), conversation("g2", type: .group)])
        try await waitFor(["conv:g1", "conv:g2"])

        kernel.ids = ["g1"]
        center.post(name: GatewayCapabilityMemory.didChange, object: nil)

        try await waitFor(["conv:g2"])
    }

    /// L'extension redit le verbe et l'icône de l'app : les deux ne divergent pas. Elle suit la langue que l'app a publiée, le
    /// menu celle du téléphone : le témoin pose la même des deux côtés (#26454).
    func test_theShareScreen_namesTheKernelAsTheMenuDoes() {
        for (code, words) in ["fr": "Ajouter au Kernel", "en": "Add to Kernel", "de": "Zum Kernel hinzufügen"] {
            let catalog = Bundle.shareCatalog(in: .main, store: PinnedInterfaceLanguage(code), devicePreferred: [])
            XCTAssertEqual(ShareSheetCopy.keepInKernelLabel(in: catalog), words, code)
            XCTAssertEqual(MessageActionVerb.keepInKernelLabel(in: catalog), words, code)
        }
        XCTAssertEqual(ShareSheetCopy.keepInKernel, ShareSheetCopy.keepInKernelLabel(in: .meeshyShare))
        XCTAssertEqual(MessageActionVerb.keepInKernel.label, MessageActionVerb.keepInKernelLabel(in: .main))
        XCTAssertNotEqual(MessageActionVerb.keepInKernel.label, "kernel.keep.action")
        XCTAssertEqual(ShareSheetCopy.keepInKernelSymbol, MessageActionVerb.keepInKernel.symbol)
    }

    func test_publishShareDirectory_withoutAccount_writesNothing() async throws {
        let (sut, defaults) = try makeSUT(owner: nil, people: [lea()])

        await sut.publishShareDirectory([conversation("g1", type: .group)])

        XCTAssertNil(defaults.data(forKey: ShareDirectorySnapshot.defaultsKey))
    }

    func test_wipeAll_removesTheShareDirectory() async throws {
        let (sut, defaults) = try makeSUT(owner: "me")
        await sut.publishShareDirectory([conversation("g1", type: .group)])
        XCTAssertNotNil(defaults.data(forKey: ShareDirectorySnapshot.defaultsKey))

        sut.wipeAll()

        XCTAssertNil(defaults.data(forKey: ShareDirectorySnapshot.defaultsKey), "le cliché du compte sortant ne survit pas au logout")
    }

    func test_theSnapshot_isBounded() {
        let many = (0..<500).map { ShareRecipient(id: "conv:\($0)", kind: .conversation, conversationId: "\($0)", userId: nil, title: "\($0)", detail: .direct, avatarURL: nil) }
        let snapshot = ShareDirectorySnapshot.make(ownerUserId: "me", savedAt: Date(), conversations: many, people: many)
        XCTAssertEqual(snapshot.conversations.count, ShareDirectorySnapshot.maxConversations)
        XCTAssertEqual(snapshot.people.count, ShareDirectorySnapshot.maxPeople)
    }
}
