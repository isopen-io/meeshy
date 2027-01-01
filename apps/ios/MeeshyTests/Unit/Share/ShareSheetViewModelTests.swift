import Combine
import XCTest
@testable import Meeshy
@testable import MeeshySDK
import MeeshyUI

// MARK: - Doublures

private final class StubShareDirectory: ShareRecipientSourcing, @unchecked Sendable {
    var cached: [MeeshyConversation] = []
    var fresh: Result<[MeeshyConversation], Error> = .success([])
    var people: [ShareRecipient] = []
    var communities: [ShareCommunity] = []
    var results = ShareSearchResults()
    var channels: [ShareRecipient] = []
    private(set) var searchedQueries: [String] = []

    func cachedConversations() async -> [ShareRecipient] { cached.map { ShareRecipient(conversation: $0) } }
    func freshConversations(currentUserId: String) async throws -> [ShareRecipient] { try fresh.get().map { ShareRecipient(conversation: $0) } }
    func cachedPeople(currentUserId: String) async -> [ShareRecipient] { people }
    func cachedCommunities() async -> [ShareCommunity] { communities }
    func search(_ query: String, currentUserId: String) async -> ShareSearchResults {
        searchedQueries.append(query)
        return results
    }
    func writableChannels(of community: ShareCommunity, currentUserId: String) async -> [ShareRecipient] { channels }
}

@MainActor
private final class SpyShareDispatcher: ShareDispatching {
    nonisolated deinit {}
    var outcomes: [String: ShareDeliveryOutcome] = [:]
    var group: ShareRecipient?
    var publishResult = true
    var link: URL?
    var createsGroups = true
    private(set) var delivered: [(recipient: ShareRecipient, request: ShareSendRequest)] = []
    private(set) var groupedPeople: [[String]] = []
    private(set) var published: [PublicationTarget] = []
    var republishOutcome: ShareRepublishOutcome = .published
    private(set) var republished: [(storyId: String, target: PublicationTarget)] = []
    private(set) var linkMints = 0
    /// Ce que le test veut observer PENDANT la frappe du lien.
    var duringMint: (() -> Void)?
    /// Ce que le test veut observer PENDANT un envoi.
    var duringDelivery: ((ShareRecipient) -> Void)?

    func deliver(_ request: ShareSendRequest, to recipient: ShareRecipient) async -> ShareDeliveryOutcome {
        delivered.append((recipient, request))
        duringDelivery?(recipient)
        return outcomes[recipient.id] ?? .sent(conversationId: recipient.conversationId ?? "created-\(recipient.id)")
    }
    func createGroup(with people: [ShareRecipient]) async -> ShareRecipient? {
        groupedPeople.append(people.map(\.id))
        return group
    }
    func publish(attachment: MessageAttachment, to target: PublicationTarget) async -> Bool {
        published.append(target)
        return publishResult
    }
    func resolvedLink(for card: ShareCard) async -> URL? {
        linkMints += 1
        duringMint?()
        return link
    }
    func republish(card: ShareCard, to target: PublicationTarget) async -> ShareRepublishOutcome {
        republished.append((card.contentId, target))
        return republishOutcome
    }
}

private struct Offline: Error {}

/// L'écran de partage unique (#10947) — cache d'abord, la loi de sortie décide,
/// chaque destinataire a sa ligne, la file continue si la feuille se ferme.
@MainActor
final class ShareSheetViewModelTests: XCTestCase {

    private static let source = "6a0000000000000000000099"

    private func conversation(_ id: String, title: String, type: MeeshyConversation.ConversationType = .group, userId: String? = nil) -> MeeshyConversation {
        var conversation = MeeshyConversation(id: id, identifier: id, type: type, title: title)
        conversation.participantUserId = userId
        conversation.memberCount = 3
        return conversation
    }

    private func message(_ id: String, content: String = "Bonjour", effects: MessageEffects = .none, attachments: [MessageAttachment] = []) -> Message {
        var message = Message(id: id, conversationId: Self.source, senderId: "s", content: content, effects: effects, createdAt: Date(), updatedAt: Date())
        message.attachments = attachments
        return message
    }

    private func person(_ id: String) -> ShareRecipient {
        ShareRecipient(id: "user:\(id)", kind: .person, conversationId: nil, userId: id, title: id.capitalized,
                       detail: .friendWithoutConversation, avatarURL: nil)
    }

    private func makeSUT(
        subject: ShareSubject? = nil,
        directory: StubShareDirectory = StubShareDirectory()
    ) -> (sut: ShareSheetViewModel, directory: StubShareDirectory, dispatcher: SpyShareDispatcher) {
        let dispatcher = SpyShareDispatcher()
        let sut = ShareSheetViewModel(
            subject: subject ?? .messages([message("m1")], sourceConversationId: Self.source, conversationIsEncrypted: false),
            directory: directory,
            dispatcher: dispatcher,
            currentUserId: { "me" },
            presence: { _ in .online },
            composableAttachment: { ComposableAttachment.target(in: $0) }
        )
        return (sut, directory, dispatcher)
    }

    // MARK: - Cache d'abord

    func test_load_showsTheCacheThenRevalidatesSilently() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation("c1", title: "Équipe Lyon")]
        directory.fresh = .success([conversation("c2", title: "Famille Diallo"), conversation("c1", title: "Équipe Lyon")])
        let (sut, _, _) = makeSUT(directory: directory)

        await sut.load()

        XCTAssertEqual(sut.conversations.map(\.id), ["conv:c2", "conv:c1"])
        XCTAssertEqual(sut.loadState, .loaded)
        XCTAssertFalse(sut.showsSkeleton)
    }

    func test_load_offlineWithACache_keepsTheCacheWithoutError() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation("c1", title: "Équipe Lyon")]
        directory.fresh = .failure(Offline())
        let (sut, _, _) = makeSUT(directory: directory)

        await sut.load()

        XCTAssertEqual(sut.conversations.map(\.id), ["conv:c1"])
        XCTAssertEqual(sut.loadState, .offline)
    }

    func test_theSourceConversationIsNeverADestination() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation(Self.source, title: "Ici"), conversation("c1", title: "Ailleurs")]
        directory.fresh = .failure(Offline())
        let (sut, _, _) = makeSUT(directory: directory)

        await sut.load()

        XCTAssertEqual(sut.recents.map(\.id), ["conv:c1"])
        XCTAssertEqual(sut.visibleConversations.map(\.id), ["conv:c1"])
    }

    func test_aPersonWhoseDirectConversationIsListed_appearsOnce() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation("d1", title: "Ana", type: .direct, userId: "ana")]
        directory.fresh = .failure(Offline())
        directory.people = [person("ana"), person("yao")]
        let (sut, _, _) = makeSUT(directory: directory)

        await sut.load()

        XCTAssertEqual(sut.visiblePeople.map(\.id), ["user:yao"])
    }

    // MARK: - Deux gestes : toucher un récent, puis Envoyer

    func test_twoGestures_tapARecentThenSend_deliversToIt() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation("c1", title: "Ana")]
        directory.fresh = .failure(Offline())
        let (sut, _, dispatcher) = makeSUT(directory: directory)
        await sut.load()

        sut.toggle(sut.recents[0])
        XCTAssertTrue(sut.plan.canSend)
        await sut.send()

        XCTAssertEqual(dispatcher.delivered.map(\.recipient.id), ["conv:c1"])
        XCTAssertEqual(sut.deliveries["conv:c1"], .sent)
        XCTAssertEqual(sut.firstServed?.conversationId, "c1")
        XCTAssertTrue(sut.isFinished)
    }

    func test_send_withoutRecipient_doesNothing() async {
        let (sut, _, dispatcher) = makeSUT()
        await sut.send()
        XCTAssertTrue(dispatcher.delivered.isEmpty)
    }

    func test_aFailedRecipient_saysWhy_andRetries() async {
        let (sut, _, dispatcher) = makeSUT()
        let ana = person("ana")
        dispatcher.outcomes[ana.id] = .failed(reason: "Refusé : fichier trop lourd")
        sut.toggle(ana)
        await sut.send()
        XCTAssertEqual(sut.deliveries[ana.id], .failed("Refusé : fichier trop lourd"))
        XCTAssertEqual(sut.failedIds, [ana.id])

        dispatcher.outcomes[ana.id] = .queued(conversationId: "c9")
        await sut.retryAll()

        XCTAssertEqual(sut.deliveries[ana.id], .queued)
        XCTAssertEqual(dispatcher.delivered.count, 2)
    }

    /// #26952 — l'hôte garde ses fichiers tant qu'une destination attend encore : « Tout réessayer » les annonce toutes.
    func test_retryAll_keepsEveryRecipientUnderWayUntilItsTurn() async {
        let (sut, _, dispatcher) = makeSUT()
        let ana = person("ana"), bob = person("bob")
        sut.toggle(ana)
        sut.toggle(bob)
        for id in [ana.id, bob.id] { dispatcher.outcomes[id] = .failed(reason: "réseau") }
        await sut.send()
        var seen: [String: ShareDeliveryState?] = [:]
        dispatcher.duringDelivery = { recipient in if recipient.id == ana.id { seen[bob.id] = sut.deliveries[bob.id] } }

        await sut.retryAll()

        XCTAssertEqual(seen[bob.id], .sending)
        XCTAssertEqual(dispatcher.delivered.count, 4)
        await sut.sendingEnds()
    }

    /// Une feuille fermée pendant l'envoi attend sa fin avant de laisser partir les fichiers.
    func test_sendingEnds_waitsForTheLastDelivery() async {
        let (sut, _, dispatcher) = makeSUT()
        sut.toggle(person("ana"))
        var ended = false, endedDuring = false
        var waiting: Task<Void, Never>?
        dispatcher.duringDelivery = { _ in
            waiting = Task { await sut.sendingEnds(); ended = true }
            endedDuring = ended
        }

        await sut.send()
        await waiting?.value

        XCTAssertFalse(endedDuring)
        XCTAssertTrue(ended)
    }

    // MARK: - D6 : le protégé est retiré, le reste part dans l'ordre

    func test_aMixedSelection_withdrawsTheViewOnce_andSendsTheRestInOrder() async {
        let messages = [message("a"), message("b"), message("c", effects: MessageEffects(flags: .viewOnce)), message("d")]
        let (sut, _, dispatcher) = makeSUT(subject: .messages(messages, sourceConversationId: Self.source, conversationIsEncrypted: false))
        sut.toggle(person("ana"))

        await sut.send()

        XCTAssertEqual(sut.plan.withdrawn, [ShareWithdrawal(id: "c", reason: .viewOnce)])
        XCTAssertEqual(dispatcher.delivered.first?.request.keptMessageIds, ["a", "b", "d"])
    }

    func test_removingAMessage_takesItOutOfWhatLeaves() {
        let (sut, _, _) = makeSUT(subject: .messages([message("a"), message("b")], sourceConversationId: nil, conversationIsEncrypted: false))
        sut.removeMessage("a")
        XCTAssertEqual(sut.plan.kept, ["b"])
        sut.removeMessage("b")
        XCTAssertEqual(sut.plan.kept, ["b"], "le dernier message ne se retire pas : il reste quelque chose à envoyer")
    }

    // MARK: - V7 : la flamme part à sa durée, présélectionnée

    func test_aTimedFlame_leavesWithTheSourceDurationByDefault() async {
        let flame = message("f", effects: MessageEffects(flags: .ephemeral, ephemeralDuration: 3600))
        let (sut, _, dispatcher) = makeSUT(subject: .messages([flame], sourceConversationId: nil, conversationIsEncrypted: false))
        sut.toggle(person("ana"))

        await sut.send()

        XCTAssertEqual(dispatcher.delivered.first?.request.chosenDurationSeconds, 3600)
        XCTAssertFalse(sut.plan.offers(.copyText))
    }

    // MARK: - V2 : une pièce, « Tout le message »

    func test_aPiece_widensToTheWholeMessage_withoutClosing() {
        let photo = MessageAttachment(id: "p3", mimeType: "image/jpeg", fileSize: 1000)
        let carrier = message("m", content: "", attachments: [MessageAttachment(id: "p1", mimeType: "image/jpeg"), photo])
        let (sut, _, _) = makeSUT(subject: .piece(carrier, attachmentId: "p3", sourceConversationId: nil, conversationIsEncrypted: false))
        XCTAssertEqual(sut.plan.kept, ["p3"])
        XCTAssertEqual(sut.offeredPublications, [.story, .post])

        sut.widenToWholeMessage()

        XCTAssertEqual(sut.plan.kept, ["m"])
    }

    func test_aChosenPublication_isPublishedWithTheSend() async {
        let photo = MessageAttachment(id: "p3", mimeType: "image/jpeg", fileSize: 1000)
        let (sut, _, dispatcher) = makeSUT(subject: .piece(message("m", attachments: [photo]), attachmentId: "p3", sourceConversationId: nil, conversationIsEncrypted: false))
        sut.togglePublication(.story)
        XCTAssertTrue(sut.plan.canSend, "« Ma story » se coche comme un destinataire (D2)")

        await sut.send()

        XCTAssertEqual(dispatcher.published, [.story])
        XCTAssertEqual(sut.deliveries["pub:STORY"], .sent)
    }

    // MARK: - D12 : créer un groupe avec deux personnes

    func test_creatingAGroup_sendsOnceToTheNewGroup() async {
        let (sut, _, dispatcher) = makeSUT()
        let group = ShareRecipient(id: "conv:g1", kind: .conversation, conversationId: "g1", userId: nil, title: "Léa, Léon",
                                   detail: .group(members: 3), avatarURL: nil)
        dispatcher.group = group
        sut.toggle(person("lea"))
        XCTAssertFalse(sut.offersGroupCreation)
        sut.toggle(person("leon"))
        XCTAssertTrue(sut.offersGroupCreation)
        sut.createsGroup = true

        await sut.send()

        XCTAssertEqual(dispatcher.groupedPeople, [["user:lea", "user:leon"]])
        XCTAssertEqual(dispatcher.delivered.map(\.recipient.id), ["conv:g1"])
        XCTAssertEqual(sut.deliveries["user:lea"], .sent)
        XCTAssertEqual(sut.deliveries["user:leon"], .sent)
    }

    func test_groupCreationIsOffByDefault_eachPersonGetsTheirOwn() async {
        let (sut, _, dispatcher) = makeSUT()
        sut.toggle(person("lea"))
        sut.toggle(person("leon"))

        await sut.send()

        XCTAssertTrue(dispatcher.groupedPeople.isEmpty)
        XCTAssertEqual(dispatcher.delivered.map(\.recipient.id), ["user:lea", "user:leon"])
    }

    // MARK: - V8 : chiffré

    func test_anEncryptedSource_copiesOnTheDevice() async {
        let (sut, _, dispatcher) = makeSUT(subject: .messages([message("e")], sourceConversationId: nil, conversationIsEncrypted: true))
        sut.toggle(person("ana"))

        await sut.send()

        XCTAssertEqual(dispatcher.delivered.first?.request.copyOnDevice, true)
        XCTAssertEqual(sut.plan.encryption?.warnDestinationIds, ["user:ana"])
        XCTAssertTrue(sut.offeredPublications.isEmpty)
    }

    // MARK: - D10 : plafonds

    func test_beyondTenRecipients_theSendWaits() {
        let (sut, _, _) = makeSUT()
        (0..<11).forEach { sut.toggle(person("p\($0)")) }
        XCTAssertEqual(sut.plan.limits.overRecipients, 1)
        XCTAssertFalse(sut.plan.canSend)
    }

    // MARK: - V5 : recherche fusionnée

    func test_search_mergesServerResults_belowTwoCharactersStaysLocal() async {
        let directory = StubShareDirectory()
        directory.results = ShareSearchResults(people: [person("lelia")], conversations: [], communities: [ShareCommunity(id: "k", name: "Lectures", avatarURL: nil)])
        let (sut, _, _) = makeSUT(directory: directory)

        await sut.search("l", debounce: .zero)
        XCTAssertNil(sut.searchResults)
        XCTAssertTrue(directory.searchedQueries.isEmpty)

        await sut.search("lé", debounce: .zero)
        XCTAssertEqual(directory.searchedQueries, ["lé"])
        XCTAssertEqual(sut.visiblePeople.map(\.id), ["user:lelia"])
        XCTAssertEqual(sut.visibleCommunities.map(\.id), ["k"])
    }

    func test_search_cancelledDuringDebounce_neverQueriesDirectory() async {
        let (sut, directory, _) = makeSUT()
        let task = Task { await sut.search("ab", debounce: .seconds(5)) }
        await Task.yield()
        task.cancel()
        await task.value
        XCTAssertTrue(directory.searchedQueries.isEmpty)
    }

    // MARK: - Le lien de l'utilisateur se crée à l'ouverture (#14310, remplace « à l'envoi » de #12644)

    func test_aPublicStory_mintsItsTrackedLink_whenTheSheetOpens() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", authorId: "author", isPublic: true))
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")

        await sut.load()

        XCTAssertEqual(dispatcher.linkMints, 1, "« Envoyer » crée le lien de l'utilisateur dès l'ouverture de la feuille.")
        guard case .card(let card) = sut.subject else { return XCTFail("la story reste une carte") }
        XCTAssertEqual(card.url?.absoluteString, "https://meeshy.me/l/abc")
        XCTAssertEqual(sut.plan.title, .send)
    }

    func test_aPostOrAReel_mintsItsTrackedLink_whenTheSheetOpens() async {
        for isReel in [false, true] {
            let (sut, _, dispatcher) = makeSUT(subject: .publication(id: "p1", isReel: isReel, authorName: "Moussa"))
            dispatcher.link = URL(string: "https://meeshy.me/l/post")

            await sut.load()

            XCTAssertEqual(dispatcher.linkMints, 1)
            guard case .card(let card) = sut.subject else { return XCTFail("la publication reste une carte") }
            XCTAssertEqual(card.kind, isReel ? .reel : .post)
            let text = card.messageText ?? ""
            XCTAssertTrue(text.hasPrefix("🔗"), "Le message part avec la phrase de la story (#14323) : \(text)")
            XCTAssertTrue(text.contains("Moussa"), "La phrase nomme l'auteur : \(text)")
            XCTAssertTrue(text.hasSuffix("https://meeshy.me/l/post"), "Le lien suivi remplace l'adresse dans la phrase : \(text)")
            XCTAssertNotEqual(text, card.title, "La phrase porte le lien, pas le seul titre.")
        }
    }

    func test_aPublication_offline_opensWithItsDirectAddress() async {
        let (sut, _, dispatcher) = makeSUT(subject: .publication(id: "p1", isReel: false, authorName: "Moussa"))
        dispatcher.link = nil

        await sut.load()

        guard case .card(let card) = sut.subject else { return XCTFail("la publication reste une carte") }
        XCTAssertEqual(card.url?.absoluteString, "https://meeshy.me/post/p1")
    }

    func test_theSheetOpening_mintsOnce_andSendingReusesTheLink() async {
        let (sut, _, dispatcher) = makeSUT(subject: .publication(id: "p1", isReel: true, authorName: "Moussa"))
        dispatcher.link = URL(string: "https://meeshy.me/l/post")
        sut.toggle(person("lea"))

        await sut.load()
        await sut.send()

        XCTAssertEqual(dispatcher.linkMints, 1)
        guard case .card(let card) = dispatcher.delivered.first?.request.subject else { return XCTFail("une carte part") }
        XCTAssertEqual(card.url?.absoluteString, "https://meeshy.me/l/post")
    }

    func test_aStory_mintsItsTrackedLink_onceItIsSent_andTheMessageCarriesIt() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", authorId: "author", isPublic: true))
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")
        sut.toggle(person("lea"))

        await sut.send()

        XCTAssertEqual(dispatcher.linkMints, 1)
        guard case .card(let card) = dispatcher.delivered.first?.request.subject else { return XCTFail("une carte part") }
        XCTAssertEqual(card.url?.absoluteString, "https://meeshy.me/l/abc")
        XCTAssertTrue(card.messageText?.contains("Moussa") == true)
    }

    func test_aStory_mintsOneLinkPerSheet_whateverTheGestures() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", isPublic: true))
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")

        let first = await sut.ensureCardLink()
        let second = await sut.ensureCardLink()

        XCTAssertEqual(first?.absoluteString, "https://meeshy.me/l/abc")
        XCTAssertEqual(second, first)
        XCTAssertEqual(dispatcher.linkMints, 1)
    }

    func test_aStory_offline_keepsItsDirectAddress_andRetriesAtTheNextGesture() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", isPublic: true))
        dispatcher.link = nil

        let offline = await sut.ensureCardLink()
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")
        let online = await sut.ensureCardLink()

        XCTAssertEqual(offline?.absoluteString, "https://meeshy.me/story/s1")
        XCTAssertEqual(online?.absoluteString, "https://meeshy.me/l/abc")
        XCTAssertEqual(dispatcher.linkMints, 2, "Un échec de frappe se retente.")
    }

    /// `meeshy.me/l/…` s'ouvre sans compte : une story FRIENDS ou PRIVATE garde
    /// son adresse directe, qui exige un compte et son audience.
    func test_aNonPublicStory_neverMintsAnOpenLink() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", isPublic: false))
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")
        sut.toggle(person("lea"))

        await sut.load()
        let copied = await sut.ensureCardLink()
        await sut.send()

        XCTAssertEqual(copied?.absoluteString, "https://meeshy.me/story/s1")
        XCTAssertEqual(dispatcher.linkMints, 0)
    }

    /// La feuille se referme dès que plus rien n'est « en cours » : pendant la
    /// frappe, chaque ligne doit déjà l'être.
    func test_whileTheLinkIsMinted_theSheetIsNotFinished() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", isPublic: true))
        dispatcher.link = URL(string: "https://meeshy.me/l/abc")
        sut.toggle(person("lea"))
        var finishedDuringMint: Bool?
        dispatcher.duringMint = { finishedDuringMint = sut.isFinished }

        await sut.send()

        XCTAssertEqual(finishedDuringMint, false)
        XCTAssertTrue(sut.isFinished)
    }

    func test_someoneElsesStory_republishesAsStoryPostOrReel_andGoesToTheStudio() {
        let (sut, _, _) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", authorId: "author"))
        XCTAssertEqual(sut.offeredPublications, [.story, .post, .reel])
        XCTAssertTrue(sut.studioHasMatter)
        XCTAssertTrue(sut.plan.offers(.studio))
    }

    func test_onesOwnStory_republishesAsPostOrReel_notAsAStory() {
        let (sut, _, _) = makeSUT(subject: .story(id: "s1", authorName: "Moi", authorId: "me"))
        XCTAssertEqual(sut.offeredPublications, [.post, .reel], "Le rail ne republie pas sa propre story en story.")
    }

    func test_sendingCheckedPublications_republishesTheStory_withoutMintingALink() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", authorId: "author"))
        sut.togglePublication(.post)
        sut.togglePublication(.reel)

        await sut.send()

        XCTAssertEqual(dispatcher.republished.map(\.storyId), ["s1", "s1"])
        XCTAssertEqual(dispatcher.republished.map(\.target), [.post, .reel])
        XCTAssertEqual(sut.deliveries["pub:POST"], .sent)
        XCTAssertEqual(dispatcher.linkMints, 0, "Republier n'envoie aucun lien.")
        XCTAssertTrue(dispatcher.published.isEmpty, "Une story se republie, elle ne se publie pas comme une pièce.")
    }

    func test_aRefusedRepublication_saysWhy_onItsLine() async {
        let (sut, _, dispatcher) = makeSUT(subject: .story(id: "s1", authorName: "Moussa", authorId: "author"))
        dispatcher.republishOutcome = .refused("Cette story ne peut pas être repartagée")
        sut.togglePublication(.story)

        await sut.send()

        XCTAssertEqual(sut.deliveries["pub:STORY"], .failed("Cette story ne peut pas être repartagée"))
    }

    // MARK: - Depuis une autre app (V1, V9) — l'extension de partage

    private func incoming(_ count: Int, bytes: Int = 1_000, text: String? = nil) -> ShareSubject {
        .incoming(ShareIncoming(
            media: (0..<count).map { ShareIncomingMedia(id: "f\($0)", mimeType: "image/jpeg", bytes: bytes, fileURL: nil) },
            text: text
        ))
    }

    func test_incomingMedia_isSent_withTheCaptionInTheMessageText() async {
        let (sut, _, dispatcher) = makeSUT(subject: incoming(2, text: "https://meeshy.me"))
        XCTAssertEqual(sut.plan.title, .send)
        XCTAssertEqual(sut.plan.caption?.placement, .messageText)
        XCTAssertTrue(sut.plan.offers(.studio))
        sut.caption = "Regarde"
        sut.toggle(person("ana"))

        await sut.send()

        let request = dispatcher.delivered.first?.request
        XCTAssertEqual(request?.subject.composedText(caption: request?.caption ?? ""), "Regarde\nhttps://meeshy.me")
        XCTAssertEqual(request?.subject.incomingMediaIds, ["f0", "f1"])
    }

    // Plafonds de D10 révisés par décision du porteur du 2026-10-25 (#12974) :
    // 100 fichiers et 5 Go, contre 20 et 500 Mo.
    func test_incomingBeyondAHundredFiles_theSendWaits_untilTheLastOnesAreRemoved() {
        let (sut, _, _) = makeSUT(subject: incoming(ShareLimits.maxFiles + 2))
        sut.toggle(person("ana"))
        XCTAssertEqual(sut.plan.limits.trimCount, 2)
        XCTAssertFalse(sut.plan.canSend)

        sut.trimOverflow()

        XCTAssertEqual(sut.subject.incomingMediaIds, (0..<ShareLimits.maxFiles).map { "f\($0)" })
        XCTAssertEqual(sut.plan.limits.trimCount, 0)
        XCTAssertTrue(sut.plan.canSend)
    }

    func test_incomingBeyondFiveGigabytes_trimsUntilItFits() {
        let (sut, _, _) = makeSUT(subject: incoming(3, bytes: 2 * 1024 * 1024 * 1024))
        XCTAssertEqual(sut.plan.limits.trimCount, 1)
        sut.trimOverflow()
        XCTAssertEqual(sut.subject.incomingMediaIds, ["f0", "f1"])
    }

    func test_anIncomingPiece_isRemovedOrMoved_butTheLastOneStays() {
        let (sut, _, _) = makeSUT(subject: incoming(3))
        sut.moveIncoming("f2", by: -1)
        XCTAssertEqual(sut.subject.incomingMediaIds, ["f0", "f2", "f1"])
        sut.moveIncoming("f0", by: -1)
        XCTAssertEqual(sut.subject.incomingMediaIds, ["f0", "f2", "f1"], "la première pièce ne recule pas")
        sut.removeIncoming("f2")
        sut.removeIncoming("f0")
        sut.removeIncoming("f1")
        XCTAssertEqual(sut.subject.incomingMediaIds, ["f1"], "la dernière pièce ne se retire pas : il reste quelque chose à envoyer")
    }

    /// La feuille s'ouvre avant la copie des fichiers (#26812) : on choisit à qui
    /// tout de suite, « Envoyer » s'arme, et l'envoi part quand tout est là.
    func test_sendingWhileTheFilesAreCopied_leavesOnceTheyAreAllReady() async {
        let (sut, _, dispatcher) = makeSUT(subject: arriving(["f0", "f1"]))
        XCTAssertTrue(sut.isPreparing)
        sut.toggle(person("ana"))
        XCTAssertTrue(sut.canSend(sut.plan))

        await sut.send()
        XCTAssertTrue(sut.sendsWhenReady)
        XCTAssertFalse(sut.hasSent)

        sut.receive(.ready(copied("f1")))
        XCTAssertTrue(sut.sendsWhenReady, "une pièce manque encore")
        XCTAssertTrue(dispatcher.delivered.isEmpty)

        sut.receive(.ready(copied("f0")))
        await waitUntil { sut.isFinished }

        XCTAssertFalse(sut.sendsWhenReady)
        XCTAssertEqual(dispatcher.delivered.map(\.request.subject.incomingMediaIds), [["f0", "f1"]], "un seul envoi, dans l'ordre")
    }

    /// La feuille se ferme après un envoi : une pièce perdue après le toucher ne
    /// part pas en silence sans que l'auteur l'ait lu.
    func test_aPieceLostAfterTheTap_givesTheHandBack_thenTheOthersLeave() async {
        let (sut, _, dispatcher) = makeSUT(subject: arriving(["f0", "f1"]))
        sut.toggle(person("ana"))
        await sut.send()

        sut.receive(.lost(id: "f1", shortfalls: [.unprepared]))
        sut.receive(.ready(copied("f0")))

        XCTAssertFalse(sut.sendsWhenReady)
        XCTAssertFalse(sut.isPreparing)
        XCTAssertFalse(sut.studioHasMatter, "le studio ouvrirait une pièce qui manque")
        guard case .incoming(let incoming) = sut.subject else { return XCTFail("le partage a changé de nature") }
        XCTAssertEqual(incoming.shortfalls, [.unprepared])

        await sut.send()
        XCTAssertEqual(dispatcher.delivered.map(\.request.subject.incomingMediaIds), [["f0"]])
    }

    func test_whenEveryPieceIsLost_nothingEmptyLeaves() async {
        let (sut, _, dispatcher) = makeSUT(subject: arriving(["f0"]))
        sut.toggle(person("ana"))
        await sut.send()

        sut.receive(.lost(id: "f0", shortfalls: [.unprepared]))
        await sut.send()

        XCTAssertTrue(sut.hasNothingToSend)
        XCTAssertFalse(sut.canSend(sut.plan))
        XCTAssertFalse(sut.hasSent)
        XCTAssertTrue(dispatcher.delivered.isEmpty)
    }

    func test_aPieceRemovedWhileItIsCopied_isDroppedByTheHost_andNeverComesBack() {
        let (sut, _, _) = makeSUT(subject: arriving(["f0", "f1"]))
        var dropped: [[String]] = []
        sut.onIncomingRemoved = { dropped.append($0) }
        sut.receive(.progress(id: "f1", fraction: 0.4))

        sut.removeIncoming("f1")
        sut.receive(.ready(copied("f1")))

        XCTAssertEqual(dropped, [["f1"]])
        XCTAssertEqual(sut.subject.incomingMediaIds, ["f0"])
        XCTAssertNil(sut.incomingLoads.fractions["f1"])
    }

    /// L'avancée d'une copie ne redessine que les tuiles, et ne recule jamais.
    func test_progress_movesTheTile_neverTheScreen() {
        let (sut, _, _) = makeSUT(subject: arriving(["f0"]))
        var redraws = 0
        let watch = sut.objectWillChange.sink { _ in redraws += 1 }
        defer { watch.cancel() }

        sut.receive(.progress(id: "f0", fraction: 0.6))
        sut.receive(.progress(id: "f0", fraction: 0.2))
        XCTAssertEqual(sut.incomingLoads.fractions["f0"], 0.6)
        XCTAssertEqual(redraws, 0)

        sut.receive(.ready(copied("f0")))
        XCTAssertNil(sut.incomingLoads.fractions["f0"])
        XCTAssertFalse(sut.isPreparing)
    }

    func test_anAwaitedText_isNotAnEmptyShare_andArrives() {
        let (sut, _, _) = makeSUT(subject: .incoming(ShareIncoming(media: [], text: nil, awaitsText: true)))
        XCTAssertTrue(sut.isPreparing)
        XCTAssertFalse(sut.hasNothingToSend)

        sut.receive(.text("https://meeshy.me/x"))

        XCTAssertFalse(sut.isPreparing)
        XCTAssertEqual(sut.subject.entry(), .link(url: "https://meeshy.me/x", text: nil))
    }

    private func arriving(_ ids: [String]) -> ShareSubject {
        .incoming(ShareIncoming(media: ids.map {
            ShareIncomingMedia(id: $0, mimeType: "image/jpeg", bytes: 0, fileURL: nil, isReady: false)
        }, text: nil))
    }

    private func copied(_ id: String) -> ShareIncomingMedia {
        ShareIncomingMedia(id: id, mimeType: "image/jpeg", bytes: 1_000, fileURL: URL(fileURLWithPath: "/tmp/\(id).jpg"))
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<500 where !condition() { try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    func test_incomingText_isAText_andALink_isALink() {
        XCTAssertEqual(ShareSubject.incoming(ShareIncoming(media: [], text: "Bonjour")).entry(), .text("Bonjour"))
        XCTAssertEqual(ShareSubject.incoming(ShareIncoming(media: [], text: "https://meeshy.me/x")).entry(),
                       .link(url: "https://meeshy.me/x", text: nil))
    }

    func test_groupCreation_isNotOffered_whenTheHostCannotCreateGroups() {
        let (sut, _, dispatcher) = makeSUT()
        dispatcher.createsGroups = false
        sut.toggle(person("lea"))
        sut.toggle(person("leon"))
        XCTAssertFalse(sut.offersGroupCreation)
    }

    /// Un partage relayé par l'extension (D7, fragment 3) rouvre l'écran de
    /// l'app sur les conversations déjà choisies — un geste de moins.
    func test_aRelayedShare_reopensWithItsConversationsChosen() async {
        let directory = StubShareDirectory()
        directory.cached = [conversation("c1", title: "Comptabilité"), conversation("c2", title: "Équipe Lyon")]
        directory.fresh = .failure(Offline())
        let relayed = ShareSubject.incoming(ShareIncoming(media: [], text: "Le devis", preselectedConversationIds: ["c2"]))
        let (sut, _, _) = makeSUT(subject: relayed, directory: directory)

        await sut.load()

        XCTAssertEqual(sut.selection.map(\.id), ["conv:c2"])
    }

    // MARK: - La matière de la feuille (#26364)

    func test_theSheetVeil_letsTheContextShowThrough_onlyWhenItMay() {
        func veil(ownsItsSheet: Bool = true, seesThrough: Bool = true, reduceTransparency: Bool = false, increasedContrast: Bool = false) -> Double {
            ShareSheetSurface.veilOpacity(ownsItsSheet: ownsItsSheet, canSeeThrough: seesThrough,
                                          reduceTransparency: reduceTransparency, increasedContrast: increasedContrast)
        }
        XCTAssertLessThan(veil(), 1)
        XCTAssertGreaterThanOrEqual(veil(), MeeshyOpacity.strong, "Un peu translucide : le texte reste lisible.")
        XCTAssertEqual(veil(ownsItsSheet: false), 1, "L'extension n'a pas de feuille à elle.")
        XCTAssertEqual(veil(seesThrough: false), 1, "Avant iOS 16.4, rien n'est à voir au travers.")
        XCTAssertEqual(veil(reduceTransparency: true), 1)
        XCTAssertEqual(veil(increasedContrast: true), 1)
    }
}
