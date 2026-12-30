import Foundation
import UIKit
import Combine

@MainActor
extension UserPreferencesManager {
    // MARK: - Orphaned Pending Sync Resume (cold boot / gateway delivery)

    /// Re-attempts delivery, WITHOUT the 1s debounce, for every category
    /// still marked pending from a PREVIOUS process. `scheduleSyncToBackend`'s
    /// debounce `Task` may never have had the chance to fire before the app
    /// was killed (the user toggles a preference then immediately
    /// backgrounds/kills the app) — in that window the new value AND the
    /// pending flag are already durably persisted synchronously
    /// (`persist`/`persistPendingCategories`), but NOTHING was ever written
    /// to the outbox. Without this, such a category would sit "pending"
    /// forever: permanently blocking `applyRemote` for it (never letting a
    /// legitimate future remote change apply) while the mutation itself
    /// never actually reaches the gateway — the originally reported
    /// symptom ("le PATCH n'a jamais atteint le gateway").
    ///
    /// Wired from `observeAuth()`'s became-authenticated transition, which
    /// is guaranteed-authenticated — unlike calling this from `init()`
    /// directly, where session restoration may still be in flight and the
    /// `isUserAuthenticated` guard inside `syncCategoryToBackend` would
    /// silently clear the pending flag without ever attempting delivery.
    /// `internal` (not `private`) so tests can invoke it directly to
    /// simulate a relaunch without re-instantiating the singleton.
    func resumeOrphanedPendingSyncs(_ categories: Set<PreferenceCategory>) async {
        for category in categories {
            syncTasks[category]?.cancel()
            await syncCategoryToBackend(category)
        }
    }

    // MARK: - Private: Observers

    func observeAuth() {
        AuthManager.shared.$isAuthenticated
            .dropFirst()
            .removeDuplicates()
            .filter { $0 }
            .map { _ in () }
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshAfterSignIn() }
            .store(in: &cancellables)
    }

    private func refreshAfterSignIn() async {
        await resumeOrphanedPendingSyncs(pendingCategories)
        await fetchFromBackend()
    }

    func observeForeground() {
        let socket = MessageSocketManager.shared
        observeForeground(
            NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification).map { _ in () }.eraseToAnyPublisher(),
            reconnections: socket.didReconnect.eraseToAnyPublisher(),
            isConnected: { socket.isConnected }
        )
    }

    /// `internal` : même couture que `observeSocketReconnection(_:)`.
    /// Socket coupé, ce retour attend sa reconnexion : une lecture partie avant elle serait à refaire
    /// (`ForegroundReadTiming`).
    func observeForeground(
        _ returns: AnyPublisher<Void, Never>,
        reconnections: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
        isConnected: @escaping () -> Bool = { true }
    ) {
        returns
            .map { ForegroundReadTiming.ready(isConnected: isConnected(), reconnections: reconnections) }
            .switchToLatest()
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshWhatAged() }
            .store(in: &cancellables)
    }

    /// Chaque lecture à SON âge : une reconnexion ne rajeunit que les préférences, et un échec n'a pas d'âge. Un retour
    /// sans reconnexion (appel en cours) relit donc les accords et les paires dont la fenêtre est passée, eux seuls.
    private func refreshWhatAged() async {
        _ = await refresh(preferencesWithin: Self.minSyncInterval, unannouncedWithin: Self.unannouncedFreshness)
    }

    // MARK: - Private: Remote broadcast (troisième déclencheur)

    /// Le déclencheur VIF, à côté des deux déclencheurs de CYCLE DE VIE
    /// ci-dessus. Les deux répondent à des questions différentes, et aucun ne
    /// couvre l'autre :
    ///
    /// - `observeAuth` / `observeForeground` rattrapent ce qu'on a MANQUÉ
    ///   pendant qu'on était absent — mais ils ne se déclenchent que quand
    ///   l'app change d'état ;
    /// - une diffusion dit qu'un réglage VIENT de changer ailleurs, pendant
    ///   qu'on est là. Sans elle, un utilisateur qui coupe ses notifications
    ///   depuis le web garde un iPhone qui sonne selon l'ancienne règle tant
    ///   qu'il ne quitte pas puis ne rouvre pas l'app. Le bloc `notification` est miroité dans l'App Group que lit
    ///   `NSEPreferencesGate` (`appGroupNotificationPrefsKey`), donc « périmé »
    ///   s'entend littéralement.
    ///
    /// L'événement ne PORTE aucune valeur (le gateway émet `{ userId,
    /// category }`, cf. `preferences-broadcast.ts`) : c'est une INVALIDATION,
    /// donc le geste est une relecture de la catégorie NOMMÉE, et d'elle seule
    /// (#26646), sous la même garde d'authentification et le même veto
    /// `pendingCategories` que la relecture complète. Elle n'est jamais absorbée
    /// par une lecture qui vient d'aboutir : elle annonce un état plus récent.
    /// L'écho que le gateway renvoie à l'appareil ÉMETTEUR ne relit rien.
    func observeRemotePreferenceBroadcast() {
        observeRemotePreferenceBroadcast(
            MessageSocketManager.shared.userPreferencesUpdated.eraseToAnyPublisher()
        )
    }

    /// `internal` : seam d'injection pour les tests, qui poussent leur propre
    /// sujet plutôt que le publisher du socket partagé — même couture que
    /// `service` / `isAuthenticatedOverride`.
    func observeRemotePreferenceBroadcast(
        _ publisher: AnyPublisher<UserPreferencesUpdatedEvent, Never>
    ) {
        Self.categories(namedBy: publisher)
            .receive(on: DispatchQueue.main)
            .filter { [weak self] category in self?.noteAnnounced(category) ?? false }
            // La remise à zéro globale (`DELETE /me/preferences`) émet UNE FOIS
            // PAR CATÉGORIE effacée — sept événements pour un geste. La fenêtre
            // les réunit en une relecture, et garantit en prime que le `GET`
            // part APRÈS le dernier événement de la rafale.
            .debounce(for: .seconds(Self.remoteRefreshCoalescingWindow), scheduler: DispatchQueue.main)
            .map { _ in () }
            .relay(through: refreshLane) { [weak self] _ in await self?.refreshAnnouncedCategories() }
            .store(in: &cancellables)
    }

    /// Le socket publie sur SON fil : cette étape n'hérite d'aucune isolation.
    private nonisolated static func categories(
        namedBy events: AnyPublisher<UserPreferencesUpdatedEvent, Never>
    ) -> AnyPublisher<PreferenceCategory, Never> {
        events
            .filter { namesUserLevelCategory($0) }
            .compactMap { PreferenceCategory(rawValue: $0.category) }
            .eraseToAnyPublisher()
    }

    /// `false` pour l'écho de ma propre écriture : l'appareil tient déjà ce qu'il vient d'envoyer. UN écho par écriture,
    /// donc un changement fait ailleurs au même moment se relit. Une relecture complète en vol a pu lire le serveur AVANT
    /// cette écriture et la défaire en aboutissant : l'écho relit alors.
    private func noteAnnounced(_ category: PreferenceCategory) -> Bool {
        let sentAt = ownWrites.removeValue(forKey: category)
        if let sentAt, refreshing[.preferences] == nil, Date().timeIntervalSince(sentAt) < Self.ownEchoWindow { return false }
        announcedCategories.insert(category)
        return true
    }

    func refreshAnnouncedCategories() async {
        // Une relecture complète partie avant l'annonce ne doit pas s'appliquer après elle.
        _ = await refreshing[.preferences]?.answer.value
        let announced = announcedCategories
        announcedCategories = []
        guard !announced.isEmpty, isUserAuthenticated else { return }
        let generation = sessionGeneration
        guard let served = try? await service.getPreferences(announced), generation == sessionGeneration else { return }
        applyRemote(served, only: announced)
    }

    // MARK: - Private: Socket reconnection (quatrième déclencheur — PÉRENNE)

    /// Le second déclencheur PÉRENNE, à côté des deux déclencheurs de CYCLE DE
    /// VIE (`observeAuth` / `observeForeground`) et du déclencheur VIF
    /// (`observeRemotePreferenceBroadcast`) — à parité d'Android (#4197,
    /// `PreferencesSyncCoordinator`) et du web (#4209,
    /// `startMirroredPreferenceRehydration`).
    ///
    /// Une diffusion n'atteint que les appareils PRÉSENTS pour l'entendre, et
    /// rien ne la rejoue à la reconnexion : un abonnement enregistre un écouteur,
    /// il ne demande pas d'arriéré (leçon 310). Quand le socket tombe puis se
    /// reconnecte alors que l'app reste au PREMIER PLAN — redéploiement gateway,
    /// bascule WiFi↔cellulaire, coupure transitoire —, aucun changement de cycle
    /// de vie ne se produit : `observeAuth`/`observeForeground` ne fire pas, et
    /// le bloc reste périmé jusqu'au prochain aller-retour d'app ou à une
    /// nouvelle diffusion. La reconnexion est le déclencheur qui manquait.
    ///
    /// `didReconnect` ne fire qu'après une reconnexion RÉELLE (garde
    /// `hadPreviousConnection` côté `MessageSocketManager`) : pas de relecture au
    /// premier connect (couvert par `observeAuth`/`initialize`), pas sur un état
    /// `CONNECTED` qui se répète. Une reconnexion est la PREUVE d'une fenêtre
    /// pendant laquelle une annonce a pu être manquée — comme la diffusion. Seule
    /// une lecture aboutie à l'instant (`refreshFreshness`) la dispense de relire.
    /// Accords et paires de langues n'ont pas d'annonce à manquer : ils gardent
    /// leur fenêtre (`unannouncedFreshness`), et la reconnexion coûte une requête.
    ///
    /// `fetchFromBackend()` est réutilisé tel quel : il porte déjà la garde
    /// d'authentification, le veto `pendingCategories` (via `applyRemote`, qui
    /// protège un geste local en vol que l'outbox draine encore au moment de la
    /// reconnexion) et la politique « un échec réseau ne remet rien à zéro ».
    func observeSocketReconnection() {
        observeSocketReconnection(
            MessageSocketManager.shared.didReconnect.eraseToAnyPublisher()
        )
    }

    /// `internal` : seam d'injection pour les tests, qui poussent leur propre
    /// sujet plutôt que le publisher du socket partagé — même couture que
    /// `observeRemotePreferenceBroadcast(_:)`.
    func observeSocketReconnection(_ publisher: AnyPublisher<Void, Never>) {
        publisher
            // `didReconnect` peut être émis depuis un thread de rappel socket ;
            // on livre le sink sur le main, comme le fait `.debounce(scheduler:)`
            // du déclencheur de diffusion.
            .receive(on: DispatchQueue.main)
            .relay(through: refreshLane) { [weak self] _ in await self?.fetchFromBackend() }
            .store(in: &cancellables)
    }

    /// Décision pure : cet événement annonce-t-il une catégorie USER-LEVEL ?
    ///
    /// `user:preferences-updated` est une UNION de trois scopes (catégorie,
    /// conversation, communauté) sur un seul nom d'événement. Une relecture
    /// des sept blocs user-level ne doit répondre qu'au premier : sans ce
    /// filtre, chaque épinglage ou sourdine venu d'un autre appareil coûterait
    /// un `GET /me/preferences` complet.
    ///
    /// Deux conditions, et la seconde n'est pas redondante. Le scope
    /// conversation est déjà routé vers un publisher SÉPARÉ
    /// (`userPreferencesConversationUpdated`) par le discriminant du décodeur,
    /// donc `conversationId` est toujours `nil` ici EN PRODUCTION — mais un
    /// `category` hors des sept noms gelés reste possible (charge fabriquée,
    /// gateway plus récent, scope à venir), et une catégorie inconnue n'est
    /// pas une raison de relire. On exige donc que le nom TOMBE dans
    /// `PreferenceCategory` plutôt que de faire confiance à l'absence d'un
    /// champ voisin.
    ///
    /// `nonisolated` : lecture de deux champs immuables, aucun état isolé.
    nonisolated static func namesUserLevelCategory(_ event: UserPreferencesUpdatedEvent) -> Bool {
        event.conversationId == nil && PreferenceCategory(rawValue: event.category) != nil
    }
}
