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
    /// Ne PAS confondre avec ce que le gateway fait déjà de la vue
    /// (`POST /social/events`) : il ne marque qu'à la PREMIÈRE vue d'un lecteur.
    /// Une notification arrivée après elle resterait non lue pour toujours.
    ///
    /// - Parameter trustsFirstView: cette première vue suffit, même quand la
    ///   cloche ne prouve rien. Pour un contenu D'AUTRUI qui défile dans un
    ///   lecteur, slide de story ou réel : douter coûterait une requête par
    ///   slide. Jamais pour un contenu du lecteur : ses commentaires arrivent
    ///   après qu'il l'a vu.
    public func onPostOpened(_ postId: String, trustsFirstView: Bool = false) {
        guard postId != activePostId else { return }

        activePostId = postId

        if let toast = currentToast, toast.postId == postId {
            dismissToast()
        }

        consumePostLocally(postId, trustsFirstView: trustsFirstView)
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
    private func consumePostLocally(_ postId: String, trustsFirstView: Bool = false) {
        postNotificationsRead.send(postId)
        markPostNotificationsRead(postId, trustsFirstView: trustsFirstView)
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

    /// Pose l'horodatage de `key` et oublie ceux dont la fenêtre est passée : ils ne bloquent plus rien.
    /// Sans cet élagage, chaque conversation et chaque post jamais ouverts gardaient leur entrée jusqu'à la
    /// déconnexion — des milliers sur une session de plusieurs jours.
    nonisolated static func stampingCooldown<Key: Hashable>(
        _ stamps: [Key: Date], key: Key, at now: Date, window: TimeInterval
    ) -> [Key: Date] {
        var kept = stamps.filter { now.timeIntervalSince($0.value) < window }
        kept[key] = now
        return kept
    }

    private func markConversationNotificationsRead(_ conversationId: String) {
        let send = sendConversationRead
        tellRead(.conversation(id: conversationId)) { try await send(conversationId) }
    }

    private func markPostNotificationsRead(_ postId: String, trustsFirstView: Bool) {
        let send = sendPostRead
        tellRead(.post(id: postId), trustsFirstView: trustsFirstView) { try await send(postId) }
    }

    /// Une lecture par contenu à la fois. Un geste arrivé pendant l'envoi se
    /// règle DERRIÈRE lui, par la même décision : une ligne arrivée depuis le
    /// départ de la requête n'est pas dedans, et repart donc à son tour.
    private func tellRead(
        _ scope: NotificationReadScope, trustsFirstView: Bool = false,
        send: @escaping @Sendable @concurrent () async throws -> Void
    ) {
        guard readTasks[scope] == nil else {
            readsAskedAgain.insert(scope)
            return
        }
        readTasks[scope] = Task { [weak self] in
            repeat {
                self?.readsAskedAgain.remove(scope)
                await self?.settleRead(scope, trustsFirstView: trustsFirstView, send: send)
            } while !Task.isCancelled && self?.readsAskedAgain.contains(scope) == true
            guard !Task.isCancelled else { return }
            self?.readTasks[scope] = nil
        }
    }

    /// **Une ligne n'est lue ici que si la passerelle l'apprend** (#26645). La
    /// décision lit le cache AVANT de le patcher :
    /// - un refus de moins de cinq secondes : rien ne part, et la cloche montée
    ///   garde ces lignes non lues ;
    /// - une ligne non lue pour ce contenu : la requête part, même si une autre
    ///   vient de partir — celle-ci ne la couvrait pas ;
    /// - aucune : le silence, si une lecture vient d'être dite ou si la cloche
    ///   prouve qu'il ne reste rien (`accountsForEveryUnread`).
    private func settleRead(
        _ scope: NotificationReadScope, trustsFirstView: Bool,
        send: @Sendable @concurrent () async throws -> Void
    ) async {
        let bell = await CacheCoordinator.shared.notifications.loadIgnoringExpiry(for: "all")
        guard !Task.isCancelled else { return }
        let rows = bell?.items ?? []
        let unread = NotificationCachePatch.unreadIds(rows, scope: scope)
        let wasJustSent = Self.isWithinReadInterval(readsSentAt[scope])
        if Self.isWithinReadInterval(readsRefusedAt[scope]) {
            if !unread.isEmpty { notificationReadsGivenBack.send(unread) }
        } else if !unread.isEmpty {
            await sendRead(scope, reading: unread, send: send)
        } else if !wasJustSent {
            let readAt = Date().addingTimeInterval(-(bell?.age ?? 0))
            if !accountsForEveryUnread(rows, readAt: readAt, scope: scope, trustsFirstView: trustsFirstView) {
                await sendRead(scope, reading: [], send: send)
            } else if case .post = scope {
                return
            }
        }
        guard !Task.isCancelled else { return }
        // #7000 — la fenêtre protège le POST, jamais la LECTURE du compteur : une
        // réouverture dans les cinq secondes laissait la pastille sur sa valeur
        // d'avant. La lecture est elle-même coalescée.
        await ensureUnreadCount()
    }

    /// Instantané -> cache -> réseau -> retour arrière, borné aux lignes que CE
    /// geste a lues. Un compte quitté pendant l'envoi n'écrit plus rien.
    private func sendRead(
        _ scope: NotificationReadScope, reading ids: [String], send: @Sendable @concurrent () async throws -> Void
    ) async {
        let read = Set(ids)
        if !read.isEmpty {
            await CacheCoordinator.shared.notifications.update(for: "all") { NotificationCachePatch.markingRead($0, ids: read) }
        }
        do {
            try await send()
            guard !Task.isCancelled else { return }
            readsRefusedAt[scope] = nil
            readsSentAt = Self.stampingCooldown(readsSentAt, key: scope, at: Date(), window: Self.readMinInterval)
        } catch {
            guard !Task.isCancelled else { return }
            logger.error("Failed to mark \(String(describing: scope)) read: \(error.localizedDescription)")
            readsRefusedAt = Self.stampingCooldown(readsRefusedAt, key: scope, at: Date(), window: Self.readMinInterval)
            guard !read.isEmpty else { return }
            await CacheCoordinator.shared.notifications.update(for: "all") { NotificationCachePatch.markingUnread($0, ids: read) }
            notificationReadsGivenBack.send(ids)
        }
    }

    private static func isWithinReadInterval(_ instant: Date?) -> Bool {
        instant.map { Date().timeIntervalSince($0) < readMinInterval } ?? false
    }

    /// L'absence d'une ligne non lue pour `scope` prouve-t-elle qu'il n'y en a
    /// aucune ? Jamais sur un cache vide : le serveur fait autorité.
    ///
    /// **Post** : si la cloche est À JOUR (`NotificationCounterFreshness.isCurrent`),
    /// celle d'hier ne sait rien d'un commentaire reçu app fermée. Les comptes
    /// ne se comparent pas : une cloche à jour qui n'en porte que trente sur
    /// quarante coûterait dix POST pour une story de dix slides. Un contenu
    /// d'autrui qui défile s'en remet à sa première vue (`trustsFirstView`).
    ///
    /// **Conversation** : seulement s'il porte TOUS les non-lus que la
    /// passerelle compte (`NotificationCounterFreshness.isFullyHeld`). Elle les
    /// marque avec l'accusé de lecture, qu'un fil déjà lu n'envoie plus
    /// (#26650) : sans ce POST, une réaction que le cache ignore (trente lignes
    /// relues, démarrage à froid) resterait non lue.
    private func accountsForEveryUnread(
        _ rows: [APINotification], readAt: Date, scope: NotificationReadScope, trustsFirstView: Bool
    ) -> Bool {
        guard !rows.isEmpty else { return false }
        let coordinator = NotificationCoordinator.shared
        guard case .conversation = scope else { return trustsFirstView || coordinator.bellIsCurrent(readAt: readAt) }
        return coordinator.bellHoldsEveryUnread(NotificationCachePatch.countedUnread(rows, at: Date()), readAt: readAt)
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
