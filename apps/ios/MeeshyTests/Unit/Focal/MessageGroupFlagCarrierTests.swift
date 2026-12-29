// apps/ios/MeeshyTests/Unit/Focal/MessageGroupFlagCarrierTests.swift

import XCTest
import GRDB
import MeeshyE2EE
@testable import Meeshy
@testable import MeeshySDK

/// #24663 — les drapeaux d'un groupe se posent sur son DERNIER message TRADUISIBLE, et le choix touche tout le
/// groupe même quand ses messages ont un id serveur. #24664 — un message supprimé ne garde plus la tête du
/// groupe de son auteur. Dans les deux cas, les voisins se redessinent.
@MainActor
final class MessageGroupFlagCarrierTests: XCTestCase {

    private static let base = Date(timeIntervalSince1970: 1_700_000_000)
    /// Une conversation que seule cette suite ouvre : le régime de bout en bout retenu par le processus pour un id
    /// partagé (« c1 ») fermerait la traduction du serveur et ferait mentir ces témoins.
    private static let threadId = "000000000000000000026424"

    // MARK: - Le porteur des drapeaux

    func test_carrier_groupEndingWithASticker_isTheLastTranslatableMessage() {
        let records = [
            Self.record("t1", sender: "A", at: 0),
            Self.record("t2", sender: "A", at: 1),
            Self.record("sticker", sender: "A", at: 2),
        ]
        let translatable: (MessageRecord) -> Bool = { $0.localId != "sticker" }

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records, isTranslatable: translatable))
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records, isTranslatable: translatable),
                      "le dernier message traduisible porte les drapeaux quand un sticker ferme le groupe")
        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records, isTranslatable: translatable),
                       "un sticker n'a rien à traduire")
    }

    func test_carrier_translatableTail_staysTheTail() {
        let records = [Self.record("t1", sender: "A", at: 0), Self.record("t2", sender: "A", at: 1)]

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records) { _ in true })
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records) { _ in true })
    }

    func test_carrier_isScopedToItsGroup_anotherAuthorDoesNotStealIt() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a-emoji", sender: "A", at: 1),
            Self.record("b1", sender: "B", at: 2),
        ]
        let translatable: (MessageRecord) -> Bool = { $0.localId != "a-emoji" }

        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records, isTranslatable: translatable))
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records, isTranslatable: translatable))
    }

    // MARK: - Un message supprimé n'est plus une prise de parole

    func test_deletedFirstMessage_letsTheNextOneHeadTheGroup() {
        let records = [
            Self.record("deleted", sender: "A", at: 0, deleted: true),
            Self.record("next", sender: "A", at: 1),
        ]
        let candidate = MessageRowGrouping.candidate(of: records[1])

        XCTAssertTrue(MessageRowGrouping.isFirstInGroup(candidate, at: 1, in: records),
                      "le message qui suit un message supprimé porte l'avatar et le nom de l'auteur")
    }

    func test_deletedLastMessage_letsThePreviousOneCloseTheGroup() {
        let records = [
            Self.record("previous", sender: "A", at: 0),
            Self.record("deleted", sender: "A", at: 1, deleted: true),
        ]

        XCTAssertTrue(MessageRowGrouping.isLastInGroup(MessageRowGrouping.candidate(of: records[0]), at: 0, in: records))
    }

    /// Un silence de trois minutes (#25144) coupe le groupe : chaque suite a
    /// SON porteur, le dernier message traduisible de SA suite.
    func test_carrier_aSilenceOfThreeMinutes_givesEachRunItsOwnCarrier() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 60),
            Self.record("a3", sender: "A", at: 60 + 180),
        ]

        XCTAssertFalse(MessageGroupRules.carriesGroupLanguageFlags(at: 0, in: records) { _ in true })
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 1, in: records) { _ in true },
                      "la première suite se termine avant le silence : son dernier message porte les drapeaux")
        XCTAssertTrue(MessageGroupRules.carriesGroupLanguageFlags(at: 2, in: records) { _ in true },
                      "la suite d'après le silence porte les siens")
    }

    // MARK: - Ce qui se redessine

    func test_redrawScope_aDeletion_redrawsTheAuthorsWholeRun() {
        let records = [
            Self.record("b0", sender: "B", at: 0),
            Self.record("a1", sender: "A", at: 1, deleted: true),
            Self.record("a2", sender: "A", at: 2),
            Self.record("a3", sender: "A", at: 3),
            Self.record("b4", sender: "B", at: 4),
        ]

        XCTAssertEqual(MessageGroupRules.redrawScope(touching: [1], in: records).map(\.localId), ["a1", "a2", "a3"])
    }

    /// La portée du redessin ignore le silence À DESSEIN : un sur-ensemble de
    /// toute suite que la loi peut former, jamais une rangée de moins.
    func test_redrawScope_aSilenceOfThreeMinutes_stillCoversTheWholeSameSpeakerRun() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 60),
            Self.record("a3", sender: "A", at: 60 + 180),
        ]

        XCTAssertEqual(MessageGroupRules.redrawScope(touching: [0], in: records).map(\.localId), ["a1", "a2", "a3"])
    }

    func test_groupNeighbors_anArrival_redrawsTheFormerTail() {
        let records = [
            Self.record("a1", sender: "A", at: 0),
            Self.record("a2", sender: "A", at: 1),
            Self.record("a3-new", sender: "A", at: 2),
        ]
        let baseline: [String: Int64] = ["a1": 0, "a2": 0]
        let present: Set<MessageListItem> = [.message(localId: "a1"), .message(localId: "a2")]

        let neighbors = MessageListSnapshotPrep.groupNeighbors(records: records, baseline: baseline, presentIn: present)

        XCTAssertEqual(Set(neighbors), present, "l'ancienne queue perd sa fin de groupe, peut-être ses drapeaux")
    }

    func test_groupNeighbors_nothingMoved_redrawsNothing() {
        let records = [Self.record("a1", sender: "A", at: 0), Self.record("b1", sender: "B", at: 1)]
        let baseline: [String: Int64] = ["a1": 0, "b1": 0]

        XCTAssertTrue(MessageListSnapshotPrep.groupNeighbors(
            records: records, baseline: baseline, presentIn: [.message(localId: "a1"), .message(localId: "b1")]
        ).isEmpty)
    }

    // MARK: - Le choix touche tout le groupe, ids serveur compris

    func test_messageIdsInGroup_acknowledgedMessages_returnsEveryMemberByItsServerId() async throws {
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1"),
            Self.record("l2", sender: "A", at: 1, serverId: "s2"),
            Self.record("l3", sender: "A", at: 2, serverId: "s3"),
        ])
        await store.refreshFromDB()
        let vc = makeVC(store: store)

        XCTAssertEqual(vc.rowGroups.messageIds(inGroupEndingAt: "s2"), ["s2", "s1"],
                       "la rangée connaît son id serveur : le groupe se retrouve par lui")
    }

    // MARK: - Dans les bulles, une suite porte une seule marque et son toucher vaut pour elle (#26424)

    func test_carrier_withTheThreadsOwnAction_isTheLastMessageTheReaderCannotRead() async throws {
        let viewModel = try makeViewModel()
        let language = viewModel.translationDesk.interfaceLanguage
        let foreign = Self.foreignLanguage(for: viewModel)
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1", language: foreign),
            Self.record("l2", sender: "A", at: 1, serverId: "s2", language: foreign),
            Self.record("l3", sender: "A", at: 2, serverId: "s3", language: language),
        ])
        await store.refreshFromDB()
        viewModel.messageTranslations = [
            "s1": [Self.translation(of: "s1", from: foreign, to: language)],
            "s2": [Self.translation(of: "s2", from: foreign, to: language)],
        ]

        let carriers = ["l1", "l2", "l3"].filter {
            MessageGroupFlagCarrier.carries(localId: $0, prep: nil, store: store, viewModel: viewModel, currentUserId: "user_me")
        }

        XCTAssertEqual(carriers, ["l2"], "un message que le lecteur sait lire ferme la suite sans prendre la marque")
    }

    func test_bubbleGroupGesture_onTheCarrier_showsTheLanguageOnEveryMemberThenTheOriginal() async throws {
        let viewModel = try makeViewModel()
        let language = viewModel.translationDesk.interfaceLanguage
        let foreign = Self.foreignLanguage(for: viewModel)
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1", language: foreign),
            Self.record("l2", sender: "A", at: 1, serverId: "s2", language: foreign),
        ])
        await store.refreshFromDB()
        let vc = makeVC(store: store)
        vc.conversationViewModel = viewModel
        viewModel.messages = [Self.message("s1", language: foreign), Self.message("s2", language: foreign)]
        viewModel.messageTranslations = [
            "s1": [Self.translation(of: "s1", from: foreign, to: language)],
            "s2": [Self.translation(of: "s2", from: foreign, to: language)],
        ]
        let carrier = vc.messageCellHandlers(for: viewModel.messages[1])

        carrier.setActiveDisplayLanguageForGroup(language)

        XCTAssertEqual(["s1", "s2"].compactMap { viewModel.preferredTranslation(for: $0)?.messageId }, ["s1", "s2"],
                       "un toucher sur le porteur traduit chaque membre de la suite")

        carrier.setActiveDisplayLanguageForGroup(nil)

        XCTAssertTrue(["s1", "s2"].allSatisfy { viewModel.preferredTranslation(for: $0) == nil },
                      "le même toucher rend l'original à toute la suite")
    }

    /// La passerelle écrit la même langue sur toute ligne chiffrée de bout en bout, et le littéral à la place du
    /// texte : la langue et le clair voyagent dans le chiffré. Le porteur juge donc ce que la cellule lit, le clair
    /// que cet appareil a posé, sans quoi une conversation chiffrée ne porterait aucune marque.
    func test_carrier_endToEndRows_judgesTheClearThisDeviceReads_notTheServedLine() async throws {
        let clear = EndToEndThreadClear()
        let viewModel = try makeViewModel(endToEndClear: clear)
        let language = viewModel.translationDesk.interfaceLanguage
        let foreign = Self.foreignLanguage(for: viewModel)
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1", language: language, sealed: true),
            Self.record("l2", sender: "A", at: 1, serverId: "s2", language: language, sealed: true),
        ])
        await store.refreshFromDB()
        let versions = ["s1", "s2"].map { Self.translation(of: $0, from: foreign, to: language) }
        for version in versions { viewModel.startupDependencies.encryptedEra.record(version) }
        viewModel.messageTranslations = Dictionary(grouping: versions, by: \.messageId)
        let vault = MockEndToEndMessaging()
        for id in ["s1", "s2"] {
            let content = E2EEContent(text: "mensaje \(id)", language: foreign, replyTo: nil, conversationId: Self.threadId,
                                      clientMessageId: nil, sentAt: Self.base)
            vault.store(.readable(content, senderUserId: "A"), for: id)
        }
        var served = store.domainMessages(currentUserId: "user_me")
        await clear.resolve(&served, from: vault, conversationId: Self.threadId, account: "user_me")

        let carriers = ["l1", "l2"].filter {
            MessageGroupFlagCarrier.carries(localId: $0, prep: nil, store: store, viewModel: viewModel, currentUserId: "user_me")
        }

        XCTAssertEqual(served.map(\.originalLanguage), [foreign, foreign], "le coffre rend la langue du clair")
        XCTAssertEqual(carriers, ["l2"], "le dernier message que le lecteur ne sait pas lire porte la marque de la suite chiffrée")
    }

    // MARK: - La marque d'une suite dit la demande d'un autre de ses membres (#26433)

    /// Le fil ne lit que les membres placés après une rangée pour savoir si elle porte la marque ; la loi partagée les
    /// lit tous. Les deux élisent le même porteur, quelle que soit la suite.
    func test_carrier_electsTheSameBearerAsTheSharedLaw() {
        let records = (0..<4).map { Self.record("m\($0)", sender: "A", at: TimeInterval($0)) }
        for pattern in 0..<16 {
            let isTranslatable: (MessageRecord) -> Bool = { record in
                records.firstIndex { $0.localId == record.localId }.map { pattern & (1 << $0) != 0 } ?? false
            }
            let carriers = records.indices.filter {
                MessageGroupRules.carriesGroupLanguageFlags(at: $0, in: records, isTranslatable: isTranslatable)
            }.map { records[$0].localId }
            let members = records.map { TranslationSuite.Member(id: $0.localId, action: isTranslatable($0) ? .showOriginal : .none) }
            XCTAssertEqual(carriers, TranslationSuite.mark(of: members).map { [$0.bearer] } ?? [], "suite \(pattern)")
        }
    }

    func test_failure_ofAnotherMember_isBorneByTheMark() async throws {
        let suite = try await makeFailedSuite()
        let mark = suite.mark(borneBy: "l2")

        XCTAssertEqual(mark?.about, "s1", "la marque parle du membre qui a échoué, par l'id que le fil connaît")
        XCTAssertEqual(mark?.action, .translate(language: suite.language, state: .failed))
        XCTAssertNil(suite.mark(borneBy: "l1"), "une rangée qui ne ferme pas la suite n'a rien à dire d'un autre")
    }

    /// Après « Réessayer » sur un membre qui ne porte pas la marque, la suite montre que la demande est repartie.
    func test_requestUnderWay_ofAnotherMember_isBorneByTheMark_beforeTheBearersAction() async throws {
        let suite = try await makeFailedSuite()
        let running = TranslationRequestLedger.Entry.underWay(message: "s1", to: suite.language)

        suite.viewModel.translationsUnderWay["s1"] = TranslationUnderWay(requests: [running])
        XCTAssertEqual(suite.mark(borneBy: "l2")?.about, "s1", "la demande court : la marque le dit avant « Voir l'original »")
        XCTAssertEqual(suite.mark(borneBy: "l2")?.action, .translate(language: suite.language, state: .pending))

        let kept = TranslationRequestLedger.Entry(request: running.request, place: running.place, isAnnounced: false, isUnsent: true)
        suite.viewModel.translationsUnderWay["s1"] = TranslationUnderWay(requests: [kept], isOnline: false)
        XCTAssertEqual(suite.mark(borneBy: "l2")?.action, .translate(language: suite.language, state: .waiting), "gardée hors ligne, elle attend le réseau")
    }

    func test_retry_onTheMarkOfASuite_relaunchesTheFailedMemberAlone() async throws {
        let suite = try await makeFailedSuite()
        let vc = makeVC(store: suite.store)
        vc.conversationViewModel = suite.viewModel

        vc.rowGroups.showLanguage(suite.language, inGroupEndingAt: "s2")

        XCTAssertEqual(suite.viewModel.bubbleLanguageSelections["s1"]?.activeDisplayLangCode, suite.language)
        XCTAssertNil(suite.viewModel.bubbleLanguageSelections["s2"], "« Réessayer » ne déplace que le membre dont la marque parle")
    }

    func test_markOfTheSuite_reachesTheFootOfTheBubbleAndOfTheFlatRow() throws {
        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageListViewController+Rows.swift"))
        XCTAssertEqual(rows.components(separatedBy: "suiteMark: inputs.suiteMark").count - 1, 2, "la bulle et la rangée plate")
        for path in ["Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Footer.swift", "Meeshy/Features/Focal/Row/FocalRow+Reactions.swift"] {
            let foot = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(foot.contains("translation.markAction") || foot.contains("translation?.markAction"), "\(path) montre ce que dit la marque de la suite")
            XCTAssertTrue(foot.contains("aboutId ?? content.messageId"), "\(path) ouvre la feuille du membre dont la marque parle")
        }
    }

    @MainActor
    private struct FailedSuite {
        let viewModel: ConversationViewModel
        let store: MessageStore
        let language: String

        func mark(borneBy localId: String) -> TranslationSuite.Mark? {
            MessageGroupFlagCarrier.mark(borneBy: localId, prep: nil, store: store, viewModel: viewModel, currentUserId: "user_me")
        }
    }

    /// « s1 » a été demandé et a échoué ; « s2 », traduit, ferme la suite et porte la marque.
    private func makeFailedSuite() async throws -> FailedSuite {
        let viewModel = try makeViewModel()
        let language = viewModel.translationDesk.interfaceLanguage
        let foreign = Self.foreignLanguage(for: viewModel)
        let store = try makeStore(with: [
            Self.record("l1", sender: "A", at: 0, serverId: "s1", language: foreign),
            Self.record("l2", sender: "A", at: 1, serverId: "s2", language: foreign),
        ])
        await store.refreshFromDB()
        viewModel.messages = [Self.message("s1", language: foreign), Self.message("s2", language: foreign)]
        viewModel.messageTranslations = ["s2": [Self.translation(of: "s2", from: foreign, to: language)]]
        viewModel.translationsUnderWay["s1"] = TranslationUnderWay(requests: [.failed(message: "s1", to: language)])
        return FailedSuite(viewModel: viewModel, store: store, language: language)
    }

    /// Une règle testée et jamais montée ne retire aucune marque : le fil remet le porteur et le geste de suite à la
    /// bulle, la bulle ne lit son offre que par la règle du porteur, et son toucher part d'abord vers la suite.
    func test_bubbleOfTheThread_isWiredToTheCarrierAndTheGroupGesture() throws {
        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageListViewController+Rows.swift"))
        XCTAssertTrue(rows.contains("carriesGroupLanguageFlags: inputs.carriesGroupLanguageFlags"), "la bulle sait si elle porte la marque de sa suite")
        XCTAssertTrue(rows.contains("onSetActiveDisplayLanguageForGroup: handlers.setActiveDisplayLanguageForGroup"), "le toucher de la bulle passe par le geste de suite")
        XCTAssertTrue(rows.contains("handlers.setActiveDisplayLanguageForGroup(code)"), "la rangée plate emprunte le même geste de suite")
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ThemedMessageBubble.swift"))
        XCTAssertTrue(bubble.contains("translationOffer: Self.carriedOffer(translationOffer, carriesGroupFlags: carriesGroupLanguageFlags)"),
                      "le pied de la bulle ne montre l'action que sur le porteur")
        XCTAssertTrue(bubble.contains("if let onSetActiveDisplayLanguageForGroup { return onSetActiveDisplayLanguageForGroup(language) }"),
                      "dans le fil, le toucher de la marque vaut pour la suite avant de valoir pour le message")
    }

    // MARK: - Fabriques

    private func makeStore(with records: [MessageRecord]) throws -> MessageStore {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        try pool.write { db in for record in records { try record.insert(db) } }
        return MessageStore(conversationId: "c1", persistence: MessagePersistenceActor(dbWriter: pool))
    }

    private func makeViewModel(endToEndClear: EndToEndThreadClear? = nil) throws -> ConversationViewModel {
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: "user_me", username: "lecteur", systemLanguage: "fr"))
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        let viewModel = ConversationViewModel(
            conversationId: Self.threadId, authManager: auth, messageService: MockMessageService(),
            conversationService: MockConversationService(), reactionService: MockReactionService(), reportService: MockReportService(),
            messageSocket: MockMessageSocket(), dependencies: ConversationDependencies(
                persistence: MessagePersistenceActor(dbWriter: pool), endToEndClear: endToEndClear ?? EndToEndThreadClear()
            )
        )
        viewModel.translationRequests = .isolated()
        return viewModel
    }

    /// Une langue que ce lecteur ne lit pas, quelle que soit celle du poste.
    private static func foreignLanguage(for viewModel: ConversationViewModel) -> String {
        let read = Set(([viewModel.translationDesk.interfaceLanguage] + viewModel.preferredLanguages).map(MeeshyUser.normalizeLanguageForDedup))
        return ["de", "es", "it", "pt"].first { !read.contains($0) } ?? "de"
    }

    private static func message(_ id: String, language: String) -> Message {
        Message(id: id, conversationId: threadId, senderId: "A", content: "message \(id)", originalLanguage: language)
    }

    private static func translation(of id: String, from source: String, to target: String) -> MessageTranslation {
        MessageTranslation(id: "\(id)-\(target)", messageId: id, sourceLanguage: source, targetLanguage: target,
                           translatedContent: "traduit \(id)", translationModel: "nllb", confidenceScore: nil)
    }

    private func makeVC(store: MessageStore) -> MessageListViewController {
        MessageListViewController(
            store: store,
            currentUserId: "user_me",
            accentColor: "#6366F1",
            isDirect: false,
            isDark: false,
            router: Router(),
            storyViewModel: StoryViewModel(),
            statusViewModel: StatusViewModel(),
            conversationListViewModel: ConversationListViewModel()
        )
    }

    private static func record(
        _ localId: String,
        sender: String,
        at seconds: TimeInterval,
        serverId: String? = nil,
        deleted: Bool = false,
        language: String = "fr",
        sealed: Bool = false
    ) -> MessageRecord {
        let createdAt = base.addingTimeInterval(seconds)
        return MessageRecord(
            localId: localId, serverId: serverId, conversationId: "c1", senderId: sender,
            content: sealed ? E2EEWire.contentPlaceholder : "message \(localId)", originalLanguage: language,
            messageType: "text", messageSource: "user",
            contentType: "text", state: .sent, retryCount: 0, lastError: nil, isEncrypted: sealed,
            encryptionMode: sealed ? E2EEWire.mode : nil, encryptedPayload: nil, replyToId: nil, storyReplyToId: nil, forwardedFromId: nil,
            forwardedFromConversationId: nil, replyToJson: nil, forwardedFromJson: nil, expiresAt: nil,
            effectFlags: 0, maxViewOnceCount: nil, viewOnceCount: 0, isEdited: false, editedAt: nil,
            deletedAt: deleted ? createdAt : nil, pinnedAt: nil, pinnedBy: nil, senderName: nil,
            senderUsername: nil, senderColor: nil, senderAvatarURL: nil, deliveredCount: 0, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, createdAt: createdAt, sentAt: nil, deliveredAt: nil,
            readAt: nil, updatedAt: createdAt, attachmentsJson: nil, reactionsJson: nil, reactionCount: 0,
            currentUserReactionsJson: nil, mentionedUsersJson: nil, cachedBubbleWidth: nil,
            cachedBubbleHeight: nil, cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil, layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0
        )
    }
}
