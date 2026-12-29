import Foundation
import Combine
import os

private let logger = MeeshyLog.logger(.notifications, subsystem: .sdk)

extension NotificationToastManager {
    // MARK: - Coordinator Mirror

    func subscribeToCoordinator() {
        NotificationCoordinator.shared.$inAppNotificationUnread
            .receive(on: DispatchQueue.main)
            .assign(to: &$unreadCount)
    }

    // MARK: - Socket Subscriptions

    func subscribeToSocketEvents() {
        let socket = MessageSocketManager.shared

        socket.notificationReceived
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.handleNewNotification(event)
            }
            .store(in: &cancellables)

        socket.notificationRead
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.handleNotificationRead(event)
            }
            .store(in: &cancellables)

        socket.notificationDeleted
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.handleNotificationDeleted(event)
            }
            .store(in: &cancellables)

        socket.notificationReadBulk
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.handleNotificationReadBulk(event)
            }
            .store(in: &cancellables)

        socket.notificationDeletedBulk
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.handleNotificationDeletedBulk(event)
            }
            .store(in: &cancellables)

        // `notification:counts` is handled by NotificationCoordinator directly —
        // we used to duplicate the subscription here, but that race was the
        // source of the drift between the bell and the badge.
    }

    // MARK: - Event Handlers

    // Interne (pas private) : point d'entrée des tests pour dérouler le
    // pipeline complet dedup → persist → prefs → toast/haptique.
    func handleNewNotification(_ event: SocketNotificationEvent) {
        let isRewrite = takeRecentRevocation(event.id)

        // Une notification ARRIVÉE LUE — réécrite après une édition déjà lue,
        // ou lue ailleurs avant son émission — entre dans l'historique à son
        // rang sans rien rejouer : ni lecture (conversation ouverte comprise,
        // un POST de plus pour une ligne déjà lue), ni compte, ni bannière, ni
        // haptique, ni révélation (#19104).
        if event.resolvedIsRead == true {
            placeQuietly(event, isRead: true)
            return
        }

        // Muting logic: suppress the in-app toast if the user is already
        // viewing the relevant content. Le contenu étant consommé en direct,
        // la notification ne doit pas rester non lue : on la marque lue côté
        // serveur (qui ré-émet `notification:counts`). On NE l'incrémente pas
        // localement (on sort avant `incrementInAppNotificationUnread`).
        if consumesOnArrival(event) {
            markConsumedOnArrival(event, isRewrite: isRewrite)
            return
        }

        // NOTE — un contenu social à l'écran (story ouverte, détail de post) ne
        // supprime PLUS la bannière. La règle produit ne connaît que DEUX
        // exceptions, la conversation ouverte ci-dessus et la conversation
        // protégée (`raisesBanner(_:)`, #26802) : tout le reste doit
        // remonter à l'utilisateur tant qu'il est dans l'application. Une story
        // ouverte reste donc signalée, et sa notification suit le chemin
        // nominal — persistée NON lue, comptée, affichée. `activePostId` garde
        // ses autres emplois (`onPostOpened` marque lu à l'OUVERTURE, ce qui
        // couvre le rattrapage du compteur).

        // Keep FriendshipCache in sync with real-time friend request events
        updateFriendshipCacheIfNeeded(event)

        // Dedup: APN foreground + socket `notification:new` can fire for the same
        // event within milliseconds of each other. Guard here — after friendship
        // cache update (which is idempotent and safe to run twice) but before the
        // unread increment and toast, which must fire exactly once per notification.
        guard !recentNotificationIds.contains(event.id) else {
            return
        }
        recentNotificationIds.insert(event.id)
        Task { [weak self] in
            _ = await cancellableSleep(for: .seconds(2))
            self?.recentNotificationIds.remove(event.id)
        }

        // Une RÉÉCRITURE d'une notification NON LUE (édition d'un message pas
        // encore lu) reprend son rang comme on l'a laissée : la suppression ne
        // l'a pas décomptée, son retour ne compte donc pas, et rien ne sonne une
        // seconde fois — ni bannière, ni haptique (#19104).
        if isRewrite {
            placeQuietly(event, isRead: false)
            return
        }

        if isAway, let conversationId = event.conversationId { arrivedWhileAway.insert(conversationId) }

        // Durably persist the notification into the local cache so the bell list
        // shows it after a cold start / offline reopen — the toast is ephemeral.
        persistToCache(event)

        // The unread counter reflects what the *server* thinks — increment it
        // regardless of local prefs so the coordinator stays aligned with the
        // authoritative count. Local prefs only gate the TOAST surface.
        NotificationCoordinator.shared.incrementInAppNotificationUnread()
        newNotificationReceived.send(event)

        if raisesBanner(event) { showToast(event) }
    }

    /// La bannière in-app a sa propre règle, plus permissive que celle du
    /// push : `allowsInAppBanner` n'applique que les interrupteurs PAR TYPE.
    /// `pushEnabled`, la fenêtre « Ne pas déranger » et le Focus iOS
    /// protègent l'attention de l'utilisateur ABSENT — ici il est devant
    /// l'écran. Cf. le doc-comment de `allowsInAppBanner(type:)`.
    ///
    /// La batterie d'un proche ne se dit jamais en carte : app ouverte, c'est la SyncPill qui l'annonce
    /// (`battery:changed`, #14147) — une carte en plus la dirait deux fois. Même règle pour le téléphone injoignable
    /// (`phone:unreachable`, #18737).
    private func raisesBanner(_ event: SocketNotificationEvent) -> Bool {
        let saidByTheSyncPill: [MeeshyNotificationType] = [.deviceBattery, .deviceBatteryAsk, .deviceUnreachable]
        return !isAway && !arrivesDuringPeek(event) && !concernsAProtectedConversation(event)
            && !saidByTheSyncPill.contains(event.notificationType)
            && UserPreferencesManager.shared.notification.allowsInAppBanner(type: event.notificationType)
    }

    /// Une conversation protégée, directe ou de groupe, ne s'annonce jamais à
    /// l'écran (#26802) : ni son nom, ni qui y écrit, ni ce qu'on y dit.
    private func concernsAProtectedConversation(_ event: SocketNotificationEvent) -> Bool {
        guard let conversationId = event.conversationId else { return false }
        return conversationIsProtected?(conversationId) ?? false
    }

    /// En REGARD (#18721), la conversation est à l'écran sans être lue : sa
    /// notification suit le chemin nominal — persistée NON lue, comptée —
    /// mais sans bannière par-dessus le fil.
    func arrivesDuringPeek(_ event: SocketNotificationEvent) -> Bool {
        event.conversationId.map(peekingConversationIds.contains) ?? false
    }

    /// La conversation visée est LUE à l'écran : la notification naît consommée.
    func consumesOnArrival(_ event: SocketNotificationEvent) -> Bool {
        guard let convId = event.conversationId, !arrivesDuringPeek(event), !isAway else { return false }
        return isConversationOpen(convId) || convId == activeConversationId
    }

    /// Le contenu visé est DÉJÀ à l'écran : la notification naît consommée.
    /// On la persiste quand même (elle doit exister dans l'historique de la
    /// cloche), mais lue, et on la marque lue côté serveur — qui ré-émet
    /// `notification:counts`, recalant cloche et badge. On sort avant
    /// `incrementInAppNotificationUnread` : rien n'est en attente.
    private func markConsumedOnArrival(_ event: SocketNotificationEvent, isRewrite: Bool) {
        let notificationId = event.id
        persistToCache(event, isRead: true, isRewrite: isRewrite)
        // #7000 — ce chemin marque lu SANS avoir incrémenté : on sort avant
        // `incrementInAppNotificationUnread`. L'écho `notification:read` que
        // le gateway renvoie derrière décrémentait pourtant, retirant du
        // compteur une notification qui n'y avait jamais été ajoutée. Le
        // registre le déclare pour que l'écho soit ignoré comme le nôtre.
        selfReadLedger.register(notificationId)
        Task {
            try? await NotificationService.shared.markAsRead(notificationId: notificationId)
        }
        notificationMarkedRead.send(notificationId)
    }

    /// Durably append the freshly received notification to the `notifications`
    /// cache so it survives an app restart / offline reopen. Strict no-op when the
    /// list cache was never populated (see `prependToExisting`): fabricating a
    /// single-item `.fresh` cache would suppress the next authoritative REST
    /// refresh. De-duplicated by id, so an APN + socket double-delivery (already
    /// guarded above) or a later REST refresh never doubles the row.
    private func persistToCache(_ event: SocketNotificationEvent, isRead: Bool = false, isRewrite: Bool = false) {
        let createdAtStr = WireDate.string(from: Date())
        let base = event.toAPINotification(createdAt: createdAtStr)
        let apiNotification = isRead ? base.withReadState(true) : base
        Task {
            if isRewrite {
                await CacheCoordinator.shared.notifications.update(for: "all") { items in
                    NotificationCachePatch.upsertingByCreatedAt(items, apiNotification)
                }
            } else {
                await CacheCoordinator.shared.notifications.prependToExisting(apiNotification, for: "all")
            }
        }
    }

    /// Une notification qui entre SANS BRUIT (arrivée lue, ou réécrite) :
    /// rangée à sa date dans le cache — jamais en tête, une réécriture garde son
    /// rang — en remplaçant la ligne du même id si elle y est encore, puis remise
    /// avec sa ligne à la cloche montée. Strict no-op sur un cache jamais peuplé
    /// (`update(for:)` n'invente rien).
    private func placeQuietly(_ event: SocketNotificationEvent, isRead: Bool) {
        let base = event.toAPINotification(createdAt: WireDate.string(from: Date()))
        let row = isRead ? base.withReadState(true) : base
        Task {
            await CacheCoordinator.shared.notifications.update(for: "all") { items in
                NotificationCachePatch.upsertingByCreatedAt(items, row)
            }
        }
        notificationArrivedQuietly.send(row)
    }

    /// La fenêtre où un `new` du même id qu'un `deleted` est une RÉÉCRITURE :
    /// la passerelle annonce une édition par les deux, à la suite
    /// (`announceNotificationsReproduced`). Même fenêtre que le web.
    static let rewriteWindow: TimeInterval = 5

    /// Interne : point d'entrée des tests.
    func takeRecentRevocation(_ id: String, now: Date = Date()) -> Bool {
        guard let revokedAt = recentRevocations.removeValue(forKey: id) else { return false }
        return now.timeIntervalSince(revokedAt) <= Self.rewriteWindow
    }

    private func recordRevocation(_ id: String, now: Date = Date()) {
        recentRevocations = recentRevocations.filter { now.timeIntervalSince($0.value) <= Self.rewriteWindow }
        recentRevocations[id] = now
    }

    private func updateFriendshipCacheIfNeeded(_ event: SocketNotificationEvent) {
        let cacheChanged: Bool
        switch event.notificationType {
        case .friendRequest:
            guard let senderId = event.senderId,
                  let requestId = event.context?.friendRequestId else { return }
            FriendshipCache.shared.didReceiveRequest(from: senderId, requestId: requestId)
            cacheChanged = true
        case .friendAccepted:
            guard let accepterId = event.senderId else { return }
            FriendshipCache.shared.didAcceptRequest(from: accepterId)
            cacheChanged = true
        default:
            cacheChanged = false
        }
        // Real-time mutations from the gateway flip the in-memory FriendshipCache
        // but the persistent GRDB stores (friends list, received / sent requests)
        // would still serve `.fresh` data without the new state, masking the
        // event until the natural TTL elapses. Invalidate them so the next
        // `loadFriends()` / `loadReceived()` round-trips the gateway and writes
        // the freshly-mutated truth to SQLite. Fire-and-forget — the local
        // optimistic state in `FriendshipCache` already drives the UI.
        if cacheChanged {
            Task { await FriendshipCache.shared.invalidatePersistedFriendCaches() }
        }
    }

    func handleNotificationDeleted(_ event: NotificationDeletedEvent) {
        // Une RÉÉCRITURE (édition) suit la suppression sous le même id : la
        // mémoire anti-doublon de 2 s ne doit pas la prendre pour un second
        // envoi du même événement — la ligne disparaîtrait de la cloche (#19104).
        recentNotificationIds.remove(event.notificationId)
        recordRevocation(event.notificationId)
        applyRevocationLocally(event.notificationId)
    }

    /// Jumeau côté PURGE de `handleNotificationReadBulk`
    /// (`NotificationConsumption.swift`). Cas plus fort que lui : `notification:counts`
    /// est MUET sur une purge des lues (`unread` est inchangé par
    /// construction), donc sans ce prédicat rien n'annoncerait la purge à cet
    /// appareil — les lignes purgées ressusciteraient à la prochaine lecture du
    /// cache.
    ///
    /// Les ids sont relevés AVANT l'écriture pour republier ligne à ligne par
    /// `notificationWasDeleted`, le canal que la liste montée écoute déjà :
    /// patcher le seul cache laisserait les lignes purgées à l'écran jusqu'au
    /// prochain chargement.
    ///
    /// Interne (pas `private`) : point d'entrée des tests.
    func handleNotificationDeletedBulk(_ event: NotificationDeletedBulkEvent) {
        guard NotificationBulkScopeMapping.purgesReadRows(event.scope) else {
            logger.error("notification:deleted-bulk ignoré — portée inconnue (kind: \(event.scope.kind))")
            return
        }
        // Annoncée SANS condition : la cloche montée peut tenir des lignes lues
        // de pages que le cache ne contient pas — les ids relevés ci-dessous ne
        // les nommeraient jamais (#19104).
        readNotificationsPurged.send(())
        Task { [weak self] in
            let cached = await CacheCoordinator.shared.notifications.loadIgnoringExpiry(for: "all")
            let purgedIds = (cached?.items ?? []).filter { $0.isRead }.map(\.id)
            guard !purgedIds.isEmpty else { return }
            await CacheCoordinator.shared.notifications.update(for: "all") { items in
                NotificationBulkScopeMapping.removingRead(items)
            }
            purgedIds.forEach { id in
                self?.dismissToastIfShowing(id)
                self?.notificationWasDeleted.send(id)
            }
        }
    }
}
