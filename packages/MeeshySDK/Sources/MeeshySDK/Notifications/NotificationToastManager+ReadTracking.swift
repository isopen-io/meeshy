import Foundation
import Combine
import os

private let logger = MeeshyLog.logger(.notifications, subsystem: .sdk)

extension NotificationToastManager {
    /// `consumes: false` ouvre EN REGARD (#18721) : la conversation est à
    /// l'écran (pile, id actif, toasts tus) sans que ses notifications soient
    /// consommées ; `onConversationReadingStarted` le fera au premier acte.
    public func onConversationOpened(_ conversationId: String, consumes: Bool = true) {
        // Gate idempotent : un parent qui observe ce manager (RootView / iPadRootView)
        // se re-render à chaque mutation `@Published`, ce qui fait re-construire à
        // SwiftUI un `ConversationViewModel` jetable → un `ConversationSocketHandler`
        // jetable → un nouvel appel à `onConversationOpened` pour la conversation DÉJÀ
        // ouverte. Sans ce gate, chaque tour relance `markConversationRead` +
        // `ensureUnreadCount` ET re-publie `activeConversationId`/`unreadCount`, ce
        // qui re-render le parent → boucle auto-entretenue (storm 429 sur `/read`).
        // Re-ouvrir réellement une autre conversation, ou la même après
        // `onConversationClosed()` (→ nil), passe normalement.
        //
        // Le compte, lui, passe AVANT le gate : la même conversation ouverte
        // dans une seconde fenêtre est une seconde ouverture, que sa
        // fermeture devra équilibrer.
        openConversationCounts[conversationId, default: 0] += 1
        openConversationStack.removeAll { $0 == conversationId }
        openConversationStack.append(conversationId)
        MessageSocketManager.shared.openConversationIds = openConversationIds
        // Une ouverture LUE pendant qu'un regard de la même conversation est
        // encore à l'écran (« Ouvrir la conversation » depuis la feuille, la
        // fermeture du regard étant différée) met fin au regard : elle
        // consomme malgré le garde d'idempotence ci-dessous (#18721).
        let endsPeek = consumes && peekingConversationIds.remove(conversationId) != nil
        if !consumes { peekingConversationIds.insert(conversationId) }
        guard conversationId != activeConversationId else {
            if endsPeek { consumeConversationLocally(conversationId) }
            return
        }

        activeConversationId = conversationId
        MessageSocketManager.shared.activeConversationId = conversationId

        if let toast = currentToast, toast.conversationId == conversationId {
            dismissToast()
        }

        guard consumes else { return }
        consumeConversationLocally(conversationId)
    }

    /// Le REGARD prend fin (#18721) : le premier acte qui compte (envoi,
    /// pièce jointe, réaction) consomme enfin les notifications de la
    /// conversation. Sans regard en cours, rien : l'ouverture a déjà consommé.
    public func onConversationReadingStarted(_ conversationId: String) {
        guard peekingConversationIds.remove(conversationId) != nil else { return }
        consumeConversationLocally(conversationId)
    }

    /// Variante de `onConversationOpened` pour un marquage SANS ouverture : la
    /// quick-action « Marquer lu » d'une bannière push et l'action du widget
    /// consomment la conversation sans jamais l'afficher. Fait le même triplet
    /// (publisher in-app + patch du cache GRDB + marquage serveur coalescé)
    /// mais ne déclare PAS la conversation active — l'app peut être en
    /// arrière-plan, aucune surface n'est ouverte.
    public func onConversationMarkedRead(_ conversationId: String) {
        if let toast = currentToast, toast.conversationId == conversationId {
            dismissToast()
        }

        consumeConversationLocally(conversationId)
    }

    /// Ce qu'une conversation consommée déclenche, en UN site (#6999).
    ///
    /// On informe d'abord la liste in-app (mise à jour optimiste instantanée),
    /// puis on solde le cache et, s'il reste quelque chose à dire, le serveur
    /// (qui ré-émet `notification:counts` → la cloche et le badge se recalent),
    /// et enfin — c'est le geste qui MANQUAIT — on retire du centre iOS les
    /// bannières du fil : le contenu était réputé consommé partout sauf là où
    /// l'utilisateur allait le relire.
    ///
    /// Site unique parce que ses deux appelants (`onConversationOpened` et
    /// `onConversationMarkedRead`) avaient déjà divergé une fois : le second
    /// est né en copiant le premier, et tout ce qu'on ajoute à l'un doit être
    /// ajouté à l'autre pour rester vrai.
    private func consumeConversationLocally(_ conversationId: String) {
        conversationNotificationsRead.send(conversationId)
        markConversationNotificationsRead(conversationId)
        deliveredBannerPurger?(.conversation(id: conversationId))
    }

    /// Pendant de `onConversationOpened` pour un contenu social : story, statut
    /// ou post de feed. Le contenu étant consommé, ses notifications (« X a
    /// publié une story », commentaires et réactions dessus) ne doivent plus
    /// apparaître comme non lues.
    ///
    /// Ne PAS confondre avec l'appel opportuniste que le gateway fait déjà
    /// depuis `POST /posts/:postId/view` : celui-là est borné à la PREMIÈRE vue,
    /// et le « vu » client est coalescé (binaire) donc une seconde ouverture ne
    /// repart même pas. Une notification arrivée après la première vue resterait
    /// non lue pour toujours.
    public func onPostOpened(_ postId: String) {
        guard postId != activePostId else { return }

        activePostId = postId

        if let toast = currentToast, toast.postId == postId {
            dismissToast()
        }

        consumePostLocally(postId)
    }

    /// Jumelle de `onConversationMarkedRead` pour un POST : consomme ses
    /// notifications SANS déclarer le contenu actif.
    ///
    /// C'est la forme qu'il faut à `consume(.post(id:))` quand l'ordre vient
    /// d'une bannière push tapée ou d'une action rapide de commentaire :
    /// l'app peut être en arrière-plan, aucun viewer n'est monté, et poser
    /// `activePostId` ferait taire les toasts d'un contenu que personne ne
    /// regarde — jusqu'à un `onPostClosed` qui ne viendrait jamais.
    public func onPostConsumed(_ postId: String) {
        if let toast = currentToast, toast.postId == postId {
            dismissToast()
        }

        consumePostLocally(postId)
    }

    /// Le pendant de `consumeConversationLocally` pour un post — même raison
    /// d'être un site unique, mêmes deux appelants jumeaux.
    private func consumePostLocally(_ postId: String) {
        postNotificationsRead.send(postId)
        markPostNotificationsRead(postId)
        deliveredBannerPurger?(.post(id: postId))
    }

    /// Relâche la déclaration de contenu actif — appelé à la fermeture du
    /// viewer. Conditionnel à l'identité pour rester correct sur un
    /// enchaînement rapide A→B où le `onDisappear` de A arrive après le
    /// `onAppear` de B.
    public func onPostClosed(_ postId: String? = nil) {
        guard postId == nil || postId == activePostId else { return }
        activePostId = nil
    }

    /// Même gate que `markConversationNotificationsRead` : au plus un POST par
    /// post et par fenêtre, jamais deux en vol.
    private func stampPostRead(_ postId: String) {
        lastPostReadAt = Self.stampingCooldown(lastPostReadAt, key: postId, at: Date(), window: Self.conversationReadMinInterval)
    }

    /// Pose l'horodatage de `key` et oublie ceux dont la fenêtre est passée : ils ne bloquent plus rien.
    /// Sans cet élagage, chaque conversation et chaque post jamais ouverts gardaient leur entrée jusqu'à la
    /// déconnexion — des milliers sur une session de plusieurs jours.
    nonisolated static func stampingCooldown(
        _ stamps: [String: Date], key: String, at now: Date, window: TimeInterval
    ) -> [String: Date] {
        var kept = stamps.filter { now.timeIntervalSince($0.value) < window }
        kept[key] = now
        return kept
    }

    private func markPostNotificationsRead(_ postId: String) {
        let scope = NotificationReadScope.post(id: postId)
        if let inFlight = postReadTasks[postId] { return applyReadToCache(scope, after: inFlight) }
        if let last = lastPostReadAt[postId],
           Date().timeIntervalSince(last) < Self.conversationReadMinInterval {
            applyReadToCache(scope)
            // #7000 — le cooldown protège le POST, jamais la LECTURE du
            // compteur. Sortir sec sautait aussi `ensureUnreadCount()` : une
            // réouverture dans les cinq secondes laissait la pastille sur sa
            // valeur d'avant, et rien d'autre ne la recalait tant qu'aucune
            // mutation ne provoquait de `notification:counts`.
            Task { [weak self] in await self?.ensureUnreadCount() }
            return
        }
        let send = sendPostRead
        postReadTasks[postId] = Task { [weak self] in
            if await self?.settleRead(scope, send: { try await send(postId) }) == true {
                await self?.ensureUnreadCount()
                self?.stampPostRead(postId)
            }
            self?.postReadTasks[postId] = nil
        }
    }

    /// **Décider, PUIS patcher le cache, puis écrire** (#26645). Patché
    /// d'abord, le cache ne montrait plus aucune ligne non lue à la décision :
    /// c'est ce qui taisait le POST des posts. Rend `true` quand la requête est
    /// partie, le seul cas qui ouvre la fenêtre de cinq secondes.
    private func settleRead(
        _ scope: NotificationReadScope, send: @Sendable @concurrent () async throws -> Void
    ) async -> Bool {
        let bell = await CacheCoordinator.shared.notifications.loadIgnoringExpiry(for: "all")
        guard !Task.isCancelled else { return false }
        let rows = bell?.items ?? []
        if NotificationCachePatch.unreadCount(rows, scope: scope) > 0 {
            await CacheCoordinator.shared.notifications.update(for: "all") { items in
                NotificationCachePatch.markingRead(items, scope: scope)
            }
        } else if accountsForEveryUnread(rows, readAt: Date().addingTimeInterval(-(bell?.age ?? 0)), scope: scope) {
            return false
        }
        do {
            try await send()
        } catch {
            logger.error("Failed to mark \(String(describing: scope)) read: \(error.localizedDescription)")
        }
        return true
    }

    /// Un second geste pendant l'envoi du premier : la ligne arrivée entre-temps
    /// se solde DERRIÈRE lui. Patchée tout de suite, elle serait déjà lue quand
    /// la décision en cours la cherche.
    private func applyReadToCache(_ scope: NotificationReadScope, after inFlight: Task<Void, Never>) {
        Task { [weak self] in
            await inFlight.value
            guard !inFlight.isCancelled else { return }
            self?.applyReadToCache(scope)
        }
    }

    /// L'absence d'une ligne non lue pour `scope` prouve-t-elle qu'il n'y en a
    /// aucune ? Jamais sur un cache vide : le serveur fait autorité.
    ///
    /// **Post** : oui dès qu'il est peuplé. La passerelle marque elle-même les
    /// notifications d'un post à sa première vue, et chaque slide de story est
    /// un post : douter coûterait dix POST pour une story de dix slides.
    ///
    /// **Conversation** : seulement s'il porte TOUS les non-lus que la
    /// passerelle compte (`NotificationCounterFreshness.isFullyHeld`). Elle les
    /// marque avec l'accusé de lecture, qu'un fil déjà lu n'envoie plus
    /// (#26650) : sans ce POST, une réaction que le cache ignore (trente lignes
    /// relues, démarrage à froid) resterait non lue. Un POST refusé repart de
    /// même : lue ici, la ligne compte encore là-bas.
    private func accountsForEveryUnread(_ rows: [APINotification], readAt: Date, scope: NotificationReadScope) -> Bool {
        guard !rows.isEmpty else { return false }
        guard case .conversation = scope else { return true }
        return NotificationCoordinator.shared.bellHoldsEveryUnread(
            NotificationCachePatch.unreadCount(rows, scope: .all), readAt: readAt)
    }

    /// Émet le `POST /notifications/conversation/:id/read` quand il a quelque
    /// chose à dire, au plus une fois par conversation et par fenêtre de
    /// `conversationReadMinInterval`, et jamais deux fois en vol simultanément.
    /// Voir le commentaire des propriétés `conversationReadTasks` /
    /// `lastConversationReadAt`.
    private func markConversationNotificationsRead(_ conversationId: String) {
        let scope = NotificationReadScope.conversation(id: conversationId)
        if let inFlight = conversationReadTasks[conversationId] { return applyReadToCache(scope, after: inFlight) }
        if let last = lastConversationReadAt[conversationId],
           Date().timeIntervalSince(last) < Self.conversationReadMinInterval {
            applyReadToCache(scope)
            // #7000 — même correction que sur le chemin post : le cooldown
            // protège le POST, pas la LECTURE. `ensureUnreadCount()` est
            // lui-même coalescé (1,5 s + tâche partagée), donc le redemander
            // ici ne rouvre aucune rafale.
            Task { [weak self] in await self?.ensureUnreadCount() }
            return
        }
        let send = sendConversationRead
        conversationReadTasks[conversationId] = Task { [weak self] in
            let sent = await self?.settleRead(scope, send: { try await send(conversationId) }) == true
            await self?.ensureUnreadCount()
            if let self, sent {
                self.lastConversationReadAt = Self.stampingCooldown(
                    self.lastConversationReadAt, key: conversationId, at: Date(), window: Self.conversationReadMinInterval)
            }
            self?.conversationReadTasks[conversationId] = nil
        }
    }

    /// **Ferme UNE conversation nommée — et seulement si c'est elle** (#5938).
    ///
    /// Elle effaçait `activeConversationId` sans savoir ce qu'elle fermait, et
    /// elle part d'un `deinit`, donc d'une `Task` DIFFÉRÉE. En passant d'une
    /// conversation à l'autre, l'ordre réel est : on quitte A (fermeture
    /// planifiée), on ouvre B (synchrone), puis la fermeture de A s'exécute —
    /// et remettait tout à `nil`. On était dans B pendant que l'app se croyait
    /// nulle part, si bien que le garde de `handleNewNotification` ne filtrait
    /// plus rien : chaque message de B s'affichait en toast par-dessus le fil
    /// qu'on lisait.
    ///
    /// Une fermeture arrivée après l'ouverture de la suivante devient donc un
    /// no-op, ce qu'elle aurait toujours dû être. Un `deinit` ne dit pas
    /// seulement SI l'on ferme : il doit dire QUOI.
    ///
    /// **Multi-fenêtre** : fermer la conversation active rend la main à celle
    /// qui reste affichée ailleurs (la plus récemment ouverte), au lieu de
    /// remettre l'app « nulle part ». Le moteur de synchro, lui, tient son
    /// propre ensemble de conversations ouvertes : celle qui reste à l'écran
    /// ne s'est jamais remise à compter ses messages comme non lus.
    public func onConversationClosed(_ conversationId: String) {
        if let count = openConversationCounts[conversationId] {
            if count > 1 {
                openConversationCounts[conversationId] = count - 1
            } else {
                openConversationCounts.removeValue(forKey: conversationId)
                openConversationStack.removeAll { $0 == conversationId }
                peekingConversationIds.remove(conversationId)
            }
        }
        MessageSocketManager.shared.openConversationIds = openConversationIds
        guard conversationId == activeConversationId,
              !isConversationOpen(conversationId) else { return }
        let remaining = openConversationStack.last
        activeConversationId = remaining
        MessageSocketManager.shared.activeConversationId = remaining
        // Le moteur de synchro n'a plus à être relancé ici : il tient lui-même l'ENSEMBLE des conversations ouvertes
        // (`openConversation` / `closeConversation`), celle qui reste à l'écran n'en est jamais sortie.
    }
}
