import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI
import os

// Extrait de `ConversationViewModel.swift` (#4942, D-MAINT-01), qui portait
// 4 832 lignes — quatre fois le plafond DUR de 1 200 de la directive
// 2026-09-02, que `FileSizeBudgetGuardTests` mesure et qui interdit d'AJOUTER
// à un fichier hors budget. Un chantier de fluidité qui doit toucher le
// chargement, l'envoi et l'observation du magasin ne pouvait pas commencer
// avant : on extrait d'abord, on ajoute ensuite. Le découpage suit une
// RESPONSABILITÉ, jamais une tranche de lignes, et ne change AUCUN
// comportement — les corps sont déplacés à l'identique.
//
// `private` est de portée FICHIER en Swift : les membres de l'hôte que cette
// extension consomme se sont élargis en interne par la découpe, pas par un
// choix de visibilité. Les propriétés STOCKÉES restent chez l'hôte — une
// extension ne peut pas en déclarer.
//
// Responsabilité tenue ici : FAIRE VENIR les messages — l'ouverture cache-first
// (`loadMessages`, GRDB peint d'abord, réseau ensuite), la revalidation REST,
// la pagination vers l'arrière, le rattrapage `after` d'une absence et
// l'hydratation des métadonnées audio depuis GRDB. La discipline d'ATOMICITÉ y
// est intacte : aucun `await` entre la pose des messages et celle de leurs
// transcriptions, sans quoi une image sortirait avec des bulles audio sans
// karaoké.

extension ConversationViewModel {

    // MARK: - Load Messages (initial)

    /// Un `.task` REJOUÉ sur une fenêtre déjà peinte ne fait que réarmer le fil temps réel (#4943) :
    /// la garde d'idempotence économise ce qui COÛTE, jamais ce qui fait vivre le socket.
    private func armOnReopen() {
        socketHandler?.armSocketSubscriptions()
    }

    /// L'OUVERTURE — le seul point d'entrée du `.task` de la vue. Cache-first : GRDB peint d'abord, le réseau revalide
    /// ensuite ; squelette et fraîcheur du cache ne servent qu'à une fenêtre locale vide (#24171). La garde ne verrouille
    /// que le SUCCÈS : une ouverture stérile (GRDB froid + réseau KO) reste rejouable.
    func loadMessages() async {
        guard !isOpening else { return }
        guard !hasLoadedInitialMessages else {
            armOnReopen()
            return
        }
        isOpening = true
        defer { isOpening = false }
        if error != nil { error = nil }

        await historyLoader.drainPendingBeforeOpening()
        await paintFromLocalStore()
        async let sendStatesReconciled: Void = historyLoader.reconcileSendStatesAfterOpening()
        let windowIsEmpty = messageStore.messages.isEmpty
        if windowIsEmpty { isLoadingInitial = true }
        let cacheWasFresh = windowIsEmpty ? await openingCacheIsFresh() : false
        await revalidateOpening(cacheWasFresh: cacheWasFresh)
        await sendStatesReconciled

        // Accès retiré par la revalidation : la vue se ferme, ni socket, ni accusé, ni préchargement.
        guard !accessRevoked else {
            if isLoadingInitial { isLoadingInitial = false }
            return
        }
        freezeFirstUnreadBoundary()
        socketHandler?.armSocketSubscriptions()
        // Ouvrir ne marque PLUS lue : l'observateur de visibilité signale ce qui est affiché.
        markAsReceived()
        prefetchRecentMedia()
        hasLoadedInitialMessages = !messageStore.messages.isEmpty
        if isLoadingInitial { isLoadingInitial = false }
    }

    private func openingCacheIsFresh() async -> Bool {
        let cached = await CacheCoordinator.shared.messages.load(for: conversationId)
        guard case .fresh = cached else { return false }
        return true
    }

    /// Traductions résolues comme au toucher (#24171, une fenêtre préparée relue ne republie rien) et instantané se lisent en
    /// parallèle ; AUCUN `await` ne sépare la pose des messages de celle de leurs métadonnées : pas d'audio sans karaoké.
    private func paintFromLocalStore() async {
        async let recent = translationSource.recentPersisted(conversationId: conversationId, limit: ConversationOpeningTranslations.recentLimit)
        let snapshot = await messageStore.loadInitialSnapshot()
        async let domain = MessageDomainPreparation.prepare(snapshot, currentUserId: currentUserId)
        let prism = MessageTranslationMerge.prism(of: preferredLanguages)
        absorbTranslations(await ConversationOpeningTranslations.resolve(messageIds: snapshot.map(\.localId), recent: await recent, source: translationSource, prism: prism).map { ($0.key, $0.value) }, prism: prism)
        messageStore.prime(await domain)
        messageStore.apply(records: snapshot)
        hydrateMetadataFromGRDB(from: snapshot)
    }

    private func revalidateOpening(cacheWasFresh: Bool) async {
        guard cacheWasFresh || !messageStore.messages.isEmpty else {
            await refreshMessagesFromAPI()
            await hydrateTranslationsFromCache()
            return
        }
        isRevalidating = !messageStore.messages.isEmpty
        let newestHeld = newestHeldInWindow()
        Task { [weak self] in
            guard let self else { return }
            let heldUpTo = await self.historyLoader.catchUpCursor(newestHeld: newestHeld)
            let refreshReachedBackTo = await self.refreshMessagesFromAPI()
            await self.syncMissedMessagesOnOpen(heldUpTo: heldUpTo, refreshReachedBackTo: refreshReachedBackTo)
            self.isRevalidating = false
        }
    }

    /// La frontière du premier non-lu est la LOI partagée (`FirstUnreadBoundary.resolve`), lue sur
    /// `messageStore.domainMessages` (synchrone) et non sur `messages`, que la souscription au store ne
    /// pose qu'un tour de boucle plus tard. Le COMPTE annoncé est `initialUnreadCount`, le champ serveur
    /// de la ligne de liste ; `0` ferme le séparateur, y compris pour un invité sans curseur (#7525).
    private func freezeFirstUnreadBoundary() {
        guard initialUnreadCount > 0, let boundary = FirstUnreadBoundary.resolve(
            messages: messageStore.domainMessages(currentUserId: currentUserId).map {
                FirstUnreadCandidateMessage(id: $0.id, senderId: $0.senderId, createdAt: $0.createdAt)
            },
            lastReadMessageId: lastReadMessageId,
            lastReadAt: lastReadAt,
            lastReadMessageCreatedAt: lastReadMessageCreatedAt,
            joinedAt: memberJoinedAt,
            viewerId: currentUserId,
            unreadCountHint: initialUnreadCount
        ) else {
            firstUnreadMessageId = nil
            unreadSeparatorCount = 0
            return
        }
        firstUnreadMessageId = boundary.firstUnreadId
        unreadSeparatorCount = initialUnreadCount
    }

    /// Rend l'instant du PLUS ANCIEN message de la page servie — jusqu'où le rafraîchissement a
    /// remonté —, `nil` quand il n'a rien servi.
    @discardableResult
    func refreshMessagesFromAPI() async -> Date? {
        let warmCache = hasCompletedInitialFetch && !messageStore.messages.isEmpty
        switch await historyLoader.refreshLatest(warmCache: warmCache, readerPrism: displayedLanguages) {
        case .accessRevoked(let reason):
            await handleAccessRevoked(reason: reason)
            return nil
        case .unavailable:
            return nil
        case .page(let page):
            hasCompletedInitialFetch = true
            await absorbRefreshedPage(page)
            return page.map(\.createdAt).min()
        }
    }

    /// Transcriptions et traductions AVANT que les messages ne surfacent ; `forceOverwrite` car ce
    /// rafraîchissement fait autorité (une re-transcription serveur doit se propager).
    private func absorbRefreshedPage(_ page: [APIMessage]) async {
        extractAttachmentTranscriptions(from: page)
        extractTextTranslations(from: page)
        let refreshSnapshot = await messageStore.loadInitialSnapshot()
        messageStore.apply(records: refreshSnapshot)
        hydrateMetadataFromGRDB(from: refreshSnapshot, forceOverwrite: true)

        let freshMessages = await processAPIMessages(page)
        seedMediaConsumption(from: freshMessages)
        scheduleTranscriptionRetry(for: page)
        await historyLoader.mergeIntoMessageCache(freshMessages, placement: .refreshed(by: page))
    }

    /// Accès annoncé retiré : le fil se ferme ; seule une conversation en clair est oubliée (#24409, `RevokedAccessStore`).
    func handleAccessRevoked(reason: String?) async {
        await historyLoader.forgetConversation()
        error = reason ?? "Vous n'avez plus acces a cette conversation"
        accessRevoked = true
    }

    // MARK: - Load Older Messages (infinite scroll)

    func loadOlderMessages() async {
        await loadOlderMessages(anticipated: false)
    }

    /// `anticipated` : la page part d'elle-même derrière la précédente et n'en relance pas d'autre,
    /// sans quoi une remontée unique téléchargerait tout l'historique.
    func loadOlderMessages(anticipated: Bool) async {
        if isProgrammaticScroll { isProgrammaticScroll = false }
        let now = Date()
        guard now.timeIntervalSince(lastOlderPaginationTime) >= Self.paginationDebounceInterval else { return }
        if case .search = messageStore.windowMode { // le fil filtré pagine ses résultats, jamais l'historique (#26913)
            lastOlderPaginationTime = now
            return await loadMoreSearchResults()
        }
        guard hasOlderMessages, !isLoadingOlder, !isLoadingInitial, !isOpening else { return }
        guard let oldestMsg = messages.first else { return }
        lastOlderPaginationTime = now

        isLoadingOlder = true
        let servedFromCache = await messageStore.loadOlder(before: oldestMsg.createdAt)
        let flight = olderHistory.joinOrLaunch { [weak self, cursor = nextMessageCursor ?? oldestMsg.id] in await self?.fetchOlderHistory(before: cursor) }
        if !servedFromCache { await flight.value }
        let served = servedFromCache ? true : await messageStore.loadOlder(before: messages.first?.createdAt ?? oldestMsg.createdAt)
        if served { prefetchRecentMedia() }
        isLoadingOlder = false

        guard !anticipated, hasOlderMessages, !isCurrentlyNearBottom else { return }
        Task { [weak self] in
            guard await cancellableSleep(for: .milliseconds(Int(Self.paginationDebounceInterval * 1000))) else { return }
            guard let self, !self.isLoadingOlder else { return }
            await self.loadOlderMessages(anticipated: true)
        }
    }

    private func fetchOlderHistory(before cursor: String) async {
        do {
            let page = try await historyLoader.fetchOlder(before: cursor)
            let readerPrism = displayedLanguages
            async let persisted: Void = historyLoader.persist(page.messages, readerPrism: readerPrism)
            async let processed = processAPIMessages(page.messages)
            let (_, olderProcessed) = await (persisted, processed)

            extractAttachmentTranscriptions(from: page.messages)
            extractTextTranslations(from: page.messages)
            scheduleTranscriptionRetry(for: page.messages)
            await historyLoader.mergeIntoMessageCache(olderProcessed, placement: .older)
            nextMessageCursor = page.nextCursor
            hasOlderMessages = page.hasMore
        } catch {
            Logger.messages.error("loadOlderMessages failed: \(error.localizedDescription)")
        }
    }

    // MARK: - Ouverture de conversation

    /// Le rattrapage `after` joué à l'OUVERTURE quand GRDB était chaud : au-delà de trente messages
    /// manqués, le refresh laisse un TROU que seul ce rattrapage comble, depuis la fin du fil détenu sans
    /// trou AVANT le refresh (#10572, #18929). Sur un GRDB froid il n'y a rien devant les trente plus récents.
    private func syncMissedMessagesOnOpen(heldUpTo: Date?, refreshReachedBackTo: Date?) async {
        guard !accessRevoked,
              let cursor = Self.openingGapCursor(heldUpTo: heldUpTo, refreshReachedBackTo: refreshReachedBackTo)
        else { return }
        await syncMissedMessages(after: cursor)
    }

    /// Le plus récent message SERVEUR détenu par la fenêtre peinte, lu dans `messageStore` (synchrone).
    private func newestHeldInWindow() -> Date? {
        SyncWatermark.newest(among: messageStore.domainMessages(currentUserId: currentUserId))
    }

    nonisolated static func openingGapCursor(heldUpTo: Date?, refreshReachedBackTo: Date?) -> Date? {
        ConversationHistoryLoader.openingGapCursor(heldUpTo: heldUpTo, refreshReachedBackTo: refreshReachedBackTo)
    }

    // MARK: - Reconnection Sync (called by ConversationSocketHandler)

    func syncMissedMessages() async {
        // #10830 — un écran QUITTÉ ne rattrape plus : son modèle peut survivre à la navigation.
        guard ConversationCatchUpGate.shared.isPresent(self) else { return }
        // La fin du fil détenu sans trou (#18929), bornée au plus récent message horodaté par le SERVEUR
        // (`SyncWatermark.newest`) : ni un message entré seul ni un envoi optimiste ne font sauter un trou.
        guard let cursor = await historyLoader.catchUpCursor(newestHeld: SyncWatermark.newest(among: messages)) else { return }
        await syncMissedMessages(after: cursor)
    }

    /// L'écran de cette conversation est quitté par navigation (#10830).
    func noteScreenLeft() {
        ConversationCatchUpGate.shared.depart(self)
        translationVisit.leave()
        if socketHandler?.deactivate() == true { syncEngine.closeConversation(conversationId) } // #18556 — sans attendre la deinit
    }

    /// L'écran revenu (`.task` rejoué) se rouvre ; ce qu'on y lit attend la prochaine sortie (#18556).
    func reopenScreen() {
        afterReadVisit.resume()
        if socketHandler?.activate(consumes: startupDependencies.readGate.marksReading) == true { syncEngine.openConversation(conversationId) }
    }

    /// Le rattrapage `after` à partir d'un curseur : la reconnexion part de ce qui est détenu maintenant,
    /// l'ouverture de ce qui l'était AVANT son refresh. Un rattrapage déjà en vol se rejoint (#10830).
    func syncMissedMessages(after cursor: Date) async {
        do {
            let readerPrism = displayedLanguages
            let collected = try await historyLoader.fetchMissed(after: cursor, readerPrism: readerPrism)
            guard !collected.isEmpty else { return }
            extractAttachmentTranscriptions(from: collected)
            extractTextTranslations(from: collected)

            let userId = currentUserId
            let username = currentUsername
            let fetchedMessages = await Task.detached(priority: .utility) {
                collected.map {
                    $0.toMessage(currentUserId: userId, currentUsername: username, preferredLanguages: readerPrism)
                }
            }.value
            let newMessages = fetchedMessages.filter { !self.containsMessage(id: $0.id) }
            guard !newMessages.isEmpty else { return }

            let loader = historyLoader
            Task(priority: .utility) { await loader.mergeIntoMessageCache(fetchedMessages, placement: .newer) }
            Logger.socket.info("Backfilled \(newMessages.count) missed message(s) via watermark for conversation \(self.conversationId)")
        } catch {
            Logger.socket.error("Failed to sync missed messages: \(error)")
        }
    }

    /// `message:restored-for-me` — un message que ce lecteur avait masqué pour lui-même redevient visible
    /// depuis un autre appareil. Le masquage a purgé la ligne : le contenu se relit sur le serveur, par
    /// une fenêtre centrée (`listAround`) qui ramène aussi les voisins. Aucun `loadWindow` : le geste vient
    /// d'un AUTRE appareil et ne déplace pas le regard de celui-ci ; l'upsert suffit, le store relit sa fenêtre.
    func restoreMessagesForMe(ids: [String]) async {
        await messageStore.reveal(ids)
        let served = await historyLoader.restoreAround(ids: ids, limit: limit, readerPrism: displayedLanguages)
        extractAttachmentTranscriptions(from: served)
        extractTextTranslations(from: served)
    }

    // MARK: - Hydrate metadata from GRDB (instant load)

    /// Reads the embedded transcription/translation metadata from GRDB's
    /// `attachmentsJson` blobs and populates `messageTranscriptions` and
    /// `messageTranslatedAudios` dictionaries **before** any REST call.
    /// This ensures that audio bubbles show transcriptions and language
    /// buttons on the very first render frame.
    ///
    /// - Parameters:
    ///   - records: the snapshot to read from — pass the list applied in
    ///     the same runloop so hydration stays atomic with `apply`.
    ///   - forceOverwrite: when `true`, replaces existing entries in
    ///     `messageTranscriptions` / `messageTranslatedAudios`. Default
    ///     `false` preserves any in-memory state already written by a
    ///     concurrent socket delta (`applyAttachmentUpdate`). Pass
    ///     `true` from `refreshMessagesFromAPI` so a server-side
    ///     re-transcription propagates to the UI even when the message
    ///     already had a (stale) transcription cached.
    func hydrateMetadataFromGRDB(
        from records: [MessageRecord],
        forceOverwrite: Bool = false
    ) {
        applyAudioMetadata(AttachmentAudioMetadata.entries(fromRecords: records), forceOverwrite: forceOverwrite)
    }
}
