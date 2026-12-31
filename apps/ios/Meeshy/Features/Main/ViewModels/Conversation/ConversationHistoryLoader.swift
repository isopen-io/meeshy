import Foundation
import MeeshySDK
import os

nonisolated enum HistoryRefresh {
    case page([APIMessage])
    case accessRevoked(reason: String?)
    case unavailable
}

nonisolated struct HistoryPage {
    let messages: [APIMessage]
    let nextCursor: String?
    let hasMore: Bool
}

nonisolated enum CachePlacement {
    case authoritative
    /// La page gardée, que la passerelle confirme à ses accusés près (#26651) : les messages sont ceux d'une page qui fait
    /// autorité, leurs accusés ceux que le cache tient.
    case revalidated
    case older
    case newer

    static func refreshed(by page: [APIMessage]) -> CachePlacement {
        page.contains(where: \.receiptsAreLocal) ? .revalidated : .authoritative
    }
}

@MainActor
protocol ConversationHistoryLoading: AnyObject, Sendable {
    func drainPendingBeforeOpening() async
    func reconcileSendStatesAfterOpening() async
    func refreshLatest(warmCache: Bool, readerPrism: [String]) async -> HistoryRefresh
    func fetchOlder(before cursor: String) async throws -> HistoryPage
    func persist(_ messages: [APIMessage], readerPrism: [String]) async
    func catchUpCursor(newestHeld: Date?) async -> Date?
    func fetchMissed(after cursor: Date, readerPrism: [String]) async throws -> [APIMessage]
    func restoreAround(ids: [String], limit: Int, readerPrism: [String]) async -> [APIMessage]
    func forgetConversation() async
    func mergeIntoMessageCache(_ messages: [Message], placement: CachePlacement) async
}

@MainActor
final class ConversationHistoryLoader: ConversationHistoryLoading {
    nonisolated deinit {}

    private static let olderPageLimit = 50

    private let conversationId: String
    private let messageService: MessageServiceProviding
    private let persistence: MessagePersistenceActor
    /// Les langues du lecteur, relues à chaque fenêtre (`?languages=`, #26651).
    private let requestedLanguages: @MainActor () -> [String]?
    /// Dit si la fenêtre récente peut se revalider sans ses accusés : la socket les tient depuis la dernière lecture entière.
    private let liveReceipts: LiveReceiptsContinuity
    /// Celles de la dernière fenêtre lue avec ses traductions : une langue de plus les redemande, cache chaud ou non.
    private var languagesHeld: [String]?
    /// Les mêmes, d'une ouverture à l'autre. Un invité n'a pas de compte : il s'en tient à cette instance.
    private let windowLanguages: HeldWindowLanguages
    private let ownerId: @MainActor () -> String?

    init(
        conversationId: String, messageService: MessageServiceProviding, persistence: MessagePersistenceActor,
        liveReceipts: LiveReceiptsContinuity = .shared,
        requestedLanguages: @escaping @MainActor () -> [String]? = { ReaderPrism.requestedLanguages() },
        windowLanguages: HeldWindowLanguages = .standard,
        ownerId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id }
    ) {
        self.conversationId = conversationId
        self.messageService = messageService
        self.persistence = persistence
        self.liveReceipts = liveReceipts
        self.requestedLanguages = requestedLanguages
        self.windowLanguages = windowLanguages
        self.ownerId = ownerId
    }

    private func holdsTranslations(in languages: [String]?) -> Bool {
        if let languagesHeld { return languagesHeld == languages }
        guard let owner = ownerId() else { return true }
        return windowLanguages.cover(languages, of: conversationId, ownerId: owner)
    }

    private func noteTranslationsHeld(in languages: [String]?, by owner: String?) {
        languagesHeld = languages
        if let owner, owner == ownerId() { windowLanguages.note(languages, of: [conversationId], ownerId: owner) }
    }

    /// Seul travail qui précède la première lecture de la fenêtre (#24171) : les messages que la NSE a
    /// pré-récupérés POUR CETTE conversation, qui doivent être en base avant qu'elle se peigne. Sans
    /// fichier pour elle, rien n'attend ; le reste du dossier se vide au retour au premier plan.
    func drainPendingBeforeOpening() async {
        guard await Self.nseHasPending(for: conversationId) else { return }
        await NSEPendingMessageConsumer.shared.consumeAll()
    }

    @concurrent
    private nonisolated static func nseHasPending(for conversationId: String) async -> Bool {
        NSEPendingMessageConsumer.hasPending(for: conversationId)
    }

    /// Les deux réconciliations d'états d'envoi — outbox épuisé → `.failed`, orphelines `.sending` →
    /// `.failed` — suivent la première peinture (#24171) : elles ne changent l'état que de bulles déjà
    /// rangées, et une ligne réécrite repeint par la notification du magasin. Devant la lecture, elles
    /// faisaient attendre chaque ouverture derrière deux transactions d'écriture.
    func reconcileSendStatesAfterOpening() async {
        async let failedReconciled: Void = persistence.reconcileFailedFromOutbox(conversationId: conversationId)
        async let orphansReconciled: Void = persistence.reconcileOrphanedSendingRows(conversationId: conversationId)
        await failedReconciled
        await orphansReconciled
    }

    /// Cache chaud : on demande au gateway d'omettre `translations`, déjà en GRDB et rattrapées par le socket.
    /// La page — les trente plus récents, d'un seul tenant — étend le fil détenu sans trou quand elle
    /// le rejoint ou l'ouvre (#18929) ; ce que la base tenait se lit AVANT de la graver.
    func refreshLatest(warmCache: Bool, readerPrism: [String]) async -> HistoryRefresh {
        let languages = requestedLanguages()
        let owner = ownerId()
        let needsTranslations = !warmCache || !holdsTranslations(in: languages)
        do {
            let response = try await liveReceipts.window(of: conversationId) {
                let page = try await messageService.list(
                    conversationId: conversationId, offset: 0, limit: 30,
                    includeReplies: true, includeTranslations: needsTranslations, languages: languages
                )
                await persistRefreshed(page.data, readerPrism: readerPrism)
                return page
            }
            if needsTranslations { noteTranslationsHeld(in: languages, by: owner) }
            return .page(response.data)
        } catch let error as MeeshyError {
            return Self.refreshOutcome(for: error)
        } catch {
            return .unavailable
        }
    }

    /// Une page que la base n'a pas prise ne tient aucun accusé : la prochaine lecture se fait en entier.
    private func persistRefreshed(_ page: [APIMessage], readerPrism: [String]) async {
        let base = try? await ConversationContiguity.base(of: conversationId, on: persistence)
        let extent = base.flatMap { ConversationContiguity.extent(ofRefresh: page.map(\.createdAt), over: $0) }
        guard await persist(page, readerPrism: readerPrism, extendingContiguityTo: extent) else {
            return liveReceipts.missedReceipts(in: conversationId)
        }
    }

    /// 403 : plus autorisé sur cette ressource. 404/410 : la conversation n'existe plus. Dans les deux
    /// cas les messages en cache ne peuvent plus s'afficher ; le reste est transitoire.
    private static func refreshOutcome(for error: MeeshyError) -> HistoryRefresh {
        switch error {
        case .forbidden(let reason, _):
            return .accessRevoked(reason: reason)
        case .server(404, let message), .server(410, let message):
            return .accessRevoked(reason: message.isEmpty
                ? String(localized: "conversation.error.gone", defaultValue: "Cette conversation n'existe plus")
                : message)
        default:
            return .unavailable
        }
    }

    func fetchOlder(before cursor: String) async throws -> HistoryPage {
        let response = try await messageService.listBefore(
            conversationId: conversationId, before: cursor, limit: Self.olderPageLimit,
            includeReplies: true, includeTranslations: true, languages: requestedLanguages()
        )
        return HistoryPage(
            messages: response.data,
            nextCursor: response.cursorPagination?.nextCursor,
            hasMore: response.cursorPagination?.hasMore ?? (response.data.count >= Self.olderPageLimit)
        )
    }

    func persist(_ messages: [APIMessage], readerPrism: [String]) async {
        await persist(messages, readerPrism: readerPrism, extendingContiguityTo: nil)
    }

    /// Le filigrane n'avance que si la page est bien sur le disque. Rend si elle y est.
    @discardableResult
    private func persist(
        _ messages: [APIMessage], readerPrism: [String], extendingContiguityTo extent: Date?
    ) async -> Bool {
        let written = await bestEffort(
            "conversationHistoryLoader.messages.upsertFromAPIMessages", category: .grdb
        ) { () async throws -> Bool in
            try await persistence.upsertFromAPIMessages(messages, preferredLanguages: readerPrism)
            if let extent { try await ConversationContiguity.extend(conversationId, to: extent, on: persistence) }
            return true
        }
        return written == true
    }

    /// D'où repart le rattrapage `after` : la fin du fil détenu SANS TROU (#18929), jamais un message
    /// entré seul — déposé par la NSE, ramené par un push, relayé par le socket conversation fermée.
    /// Sans filigrane, le plus ancien message serveur détenu.
    func catchUpCursor(newestHeld: Date?) async -> Date? {
        let base = try? await ConversationContiguity.base(of: conversationId, on: persistence)
        return ConversationContiguity.catchUpCursor(
            watermark: base?.watermark, oldestHeld: base?.oldestHeld, newestHeld: newestHeld
        )
    }

    /// Le balayage `after`, gravé dans la base ; parti de l'intérieur du fil détenu sans trou, il en
    /// étend le filigrane jusqu'au plus récent message lu.
    func fetchMissed(after cursor: Date, readerPrism: [String]) async throws -> [APIMessage] {
        let service = messageService
        let convId = conversationId
        let languages = requestedLanguages()
        let collected = try await ConversationCatchUpGate.shared.pages(conversationId: convId, after: cursor) {
            try await ConversationHistoryLoader.fetchMissedPages(
                service: service, conversationId: convId, after: cursor, languages: languages
            )
        }
        let base = try? await ConversationContiguity.base(of: convId, on: persistence)
        let extent = base.flatMap {
            ConversationContiguity.extent(ofSweepFrom: cursor, fetched: collected.map(\.createdAt), watermark: $0.watermark)
        }
        await persist(collected, readerPrism: readerPrism, extendingContiguityTo: extent)
        return collected
    }

    /// Chaque adresse est relue indépendamment ; une adresse déjà couverte par une fenêtre
    /// précédente n'a rien à redemander.
    func restoreAround(ids: [String], limit: Int, readerPrism: [String]) async -> [APIMessage] {
        var covered: Set<String> = []
        var served: [APIMessage] = []
        let languages = requestedLanguages()
        for messageId in ids where !covered.contains(messageId) {
            do {
                let response = try await messageService.listAround(
                    conversationId: conversationId, around: messageId, limit: limit,
                    includeReplies: true, includeTranslations: true, languages: languages
                )
                guard !response.data.isEmpty else { continue }
                await persist(response.data, readerPrism: readerPrism)
                served.append(contentsOf: response.data)
                covered.formUnion(response.data.map(\.id))
            } catch {
                Logger.socket.error("Failed to restore hidden message \(messageId): \(error.localizedDescription)")
            }
        }
        return served
    }

    /// L'accès est annoncé retiré (403 / 404 / 410, `conversation:join-error`, `conversation:obsoleted`). Personne ne
    /// signe cette annonce : une conversation chiffrée de bout en bout garde ses lignes, son fil en cache et son
    /// filigrane, que la passerelle ne saurait pas resservir (#24409). Une conversation en clair oublie tout. Base
    /// illisible : on garde.
    func forgetConversation() async {
        await CacheCoordinator.shared.participants.invalidate(for: conversationId)
        let localCopy = try? await RevokedAccessStore(persistence: persistence).relinquish(conversationId: conversationId)
        guard localCopy == .forgotten else { return }
        liveReceipts.missedReceipts(in: conversationId)
        await CacheCoordinator.shared.messages.invalidate(for: conversationId)
        await CacheCoordinator.shared.conversations.invalidate(for: conversationId)
        await bestEffort("conversationHistoryLoader.contiguity.forget", category: .grdb) {
            try await ConversationContiguity.forget(conversationId, on: persistence)
        }
    }

    /// Un accusé arrivé entre la page et ce cache y serait effacé, et un 304 ne le rendrait pas : le fil se relit (#26651).
    func mergeIntoMessageCache(_ messages: [Message], placement: CachePlacement) async {
        await CacheCoordinator.shared.messages.mergeUpdate(for: conversationId) { [conversationId, liveReceipts] cached in
            let next = Self.merged(messages, into: cached, placement: placement)
            if ReadStatusReceipt.lowersReceipts(of: cached, with: next) { liveReceipts.missedReceipts(in: conversationId) }
            return next
        }
    }

    nonisolated static func merged(_ messages: [Message], into cached: [Message], placement: CachePlacement) -> [Message] {
        let incomingIds = Set(messages.map(\.id))
        let cachedIds = Set(cached.map(\.id))
        let sorted: ([Message]) -> [Message] = { $0.sorted { $0.createdAt < $1.createdAt } }
        switch placement {
        case .authoritative:
            return sorted(messages + cached.filter { !incomingIds.contains($0.id) })
        case .revalidated:
            let held = Dictionary(cached.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
            let kept = messages.map { message in held[message.id].map { message.keepingReceipts(of: $0) } ?? message }
            return merged(kept, into: cached, placement: .authoritative)
        case .older:
            return sorted(messages.filter { !cachedIds.contains($0.id) } + cached)
        case .newer:
            let newOnly = messages.filter { !cachedIds.contains($0.id) }
            return newOnly.isEmpty ? cached : sorted(cached + newOnly)
        }
    }

    /// Les pages `listAfter` depuis un curseur, jusqu'au trou comblé, plafond de 1 000 messages. La passerelle sert
    /// cinquante lignes au plus : en demander cent faisait passer sa première page pleine pour la dernière, et laissait
    /// le reste du trou (#26651). `hasMore` dit s'il en reste ; sans lui, une page pleine en annonce une autre.
    nonisolated static func fetchMissedPages(
        service: MessageServiceProviding, conversationId: String, after newestLocal: Date, languages: [String]? = nil
    ) async throws -> [APIMessage] {
        let pageSize = 50
        let maxTotal = 1000
        // Un cran sous le filigrane : un message du même instant exact n'est pas exclu par le
        // `createdAt > after` strict du gateway ; il resurgit et se dédoublonne par id.
        var cursor = newestLocal.addingTimeInterval(-0.001)
        var collected: [APIMessage] = []
        while collected.count < maxTotal {
            let response = try await service.listAfter(
                conversationId: conversationId, after: cursor, limit: pageSize,
                includeReplies: true, includeTranslations: true, languages: languages
            )
            let page = response.data
            guard !page.isEmpty else { break }
            collected.append(contentsOf: page)
            guard let pageNewest = page.compactMap(\.createdAt).max() else { break }
            cursor = pageNewest
            guard response.cursorPagination?.hasMore ?? (page.count >= pageSize) else { break }
        }
        return collected
    }

    /// D'où le rattrapage d'ouverture repart — `nil` quand il n'y a rien à rattraper : rien n'était
    /// détenu (GRDB froid), ou la page du refresh remonte jusqu'au bloc détenu.
    nonisolated static func openingGapCursor(heldUpTo: Date?, refreshReachedBackTo: Date?) -> Date? {
        guard let heldUpTo else { return nil }
        guard let reachedBack = refreshReachedBackTo, reachedBack <= heldUpTo else { return heldUpTo }
        return nil
    }
}
