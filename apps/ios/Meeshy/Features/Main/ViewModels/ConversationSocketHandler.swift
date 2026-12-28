import Foundation
import Combine
import MeeshySDK
import UIKit
import os

// MARK: - ConversationSocketHandler

@MainActor
final class ConversationSocketHandler {
    // Internal (not `private`), not `fileprivate` : `ConversationSocketHandler
    // +MediaEvents.swift` (I4, #7360) stores its own subscriptions into this
    // SAME set from another file — the split that keeps this file under the
    // repo's 1200-line budget. Still invisible outside the module.
    var cancellables = Set<AnyCancellable>()
    let conversationId: String
    let currentUserId: String
    let messageSocket: MessageSocketProviding
    /// Les retours dans l'app qu'aucune reconnexion ne rattrape (`ResumeCatchUp`).
    let uncoveredReturns: AnyPublisher<Void, Never>
    /// Les accusés et les envois restés en attente : ils partent derrière la lecture du rattrapage.
    let flushPending: @MainActor () async -> Void
    // `nonisolated(unsafe)` for the same reason as the typing state below:
    // `deinit` needs to snapshot this reference into a local BEFORE handing
    // it (not `self`) to the MainActor `Task` that clears it — self is
    // uniquely referenced at that point, so there's no real race.
    nonisolated(unsafe) weak var delegate: ConversationSocketDelegate?

    /// Le lecteur a quitté, a été retiré ou banni PENDANT que le fil est
    /// ouvert (#11415) — posé par `subscribeMembershipEnd`, lu par l'autorité
    /// du menu (`ConversationMenuAuthority.make(conversation:viewModel:)`) au
    /// moment où un menu s'ouvre. La vue reste montée.
    private(set) var membershipEnded = false

    /// Optional persistence actor — when set, message-related socket events
    /// write through the actor in addition to updating the delegate/ViewModel.
    var persistence: MessagePersistenceActor?

    lazy var incomingReconciler = ConversationIncomingMessageReconciler(
        currentUserId: currentUserId,
        delegateProvider: { [weak self] in self?.delegate },
        persistenceProvider: { [weak self] in self?.persistence },
        onSenderStoppedTyping: { [weak self] id in
            self?.removeTypingUser(id: id)
            self?.clearTypingSafetyTimer(for: id)
        }
    )

    // Typing emission state. `nonisolated(unsafe)` is REQUIRED (not cosmetic):
    // the nonisolated `deinit` invalidates these timers for cleanup, and under
    // Swift 6 strict concurrency a nonisolated deinit cannot touch MainActor-
    // isolated, non-Sendable stored properties (`Timer` is non-Sendable). At
    // deallocation `self` is uniquely referenced, so there is no actual data
    // race — the unsafe assertion is sound. Timer callbacks still hop to the
    // MainActor via `Task { @MainActor [weak self] in ... }` before mutating.
    nonisolated(unsafe) var typingTimer: Timer?
    nonisolated(unsafe) var typingIdleTimer: Timer?
    /// Le canal de la frappe en cours ; `nil` : rien n'est émis. Dans une
    /// conversation chiffrée, la frappe part en signal chiffré (#13142) et son
    /// arrêt suit le MÊME canal que son départ.
    nonisolated(unsafe) var typingChannel: TypingChannel?
    /// Le relais chiffré de la frappe : `true` quand il l'a prise.
    let endToEndTyping: (@MainActor (Bool) -> Bool)?

    nonisolated enum TypingChannel { case clear, endToEnd }
    static let typingDebounceInterval: TimeInterval = 3.0
    static let typingReemitInterval: TimeInterval = 3.0
    static let typingSafetyTimeout: TimeInterval = 15.0
    // Keyed by userId (NOT display name) — two participants can share a display
    // name (e.g. two uncustomized "John Smith"s in a group), and keying by name
    // caused one user's typing:stop to wipe the other's still-active entry.
    nonisolated(unsafe) var typingSafetyTimers: [String: Timer] = [:]
    nonisolated(unsafe) var typingUserOrder: [String] = []
    nonisolated(unsafe) var typingUserEntries: [String: TypingParticipant] = [:]

    /// `true` une fois `activate()` exécuté (instance réelle, installée par
    /// `@StateObject`). SwiftUI alloue EAGER un `ConversationViewModel`
    /// jetable — donc un handler jetable — à chaque ré-évaluation d'un parent
    /// qui monte `ConversationView` (ex. `iPadRootView`, qui observe
    /// `NotificationToastManager`). Ces jetables ne doivent émettre NI
    /// `conversation:join`/`leave` NI publier `onConversationOpened`/`Closed`
    /// — sinon ils re-déclenchent la ré-évaluation du parent et créent une
    /// boucle create/destroy auto-entretenue (pic CPU, storm 429 sur `/read`).
    /// L'ancienne protection (side-effects différés via
    /// `DispatchQueue.main.async { [weak self] }` depuis `init`) reposait sur
    /// la désallocation du jetable AVANT le tick suivant — timing non garanti
    /// sous pression de re-render : un jetable encore vivant s'activait, son
    /// `deinit` publiait `onConversationClosed`, et le cycle open→close→open
    /// relançait un POST `/notifications/conversation/:id/read` à chaque tour.
    /// `activate()` n'est désormais appelé QUE depuis
    /// `ConversationViewModel.start()` (déclenché par `.task` de la vue,
    /// jamais exécuté par une VM jetable), ce qui supprime la course.
    nonisolated(unsafe) private var didActivate = false

    // MARK: - Init / Deinit

    init(
        conversationId: String,
        currentUserId: String,
        messageSocket: MessageSocketProviding = MessageSocketManager.shared,
        endToEndTyping: (@MainActor (Bool) -> Bool)? = nil,
        uncoveredReturns: AnyPublisher<Void, Never> = ResumeCatchUp.shared.uncovered.eraseToAnyPublisher(),
        flushPending: @escaping @MainActor () async -> Void = {
            await PendingStatusQueue.shared.flush()
            await OutboxFlushTrigger.flushNow()
        }
    ) {
        self.conversationId = conversationId
        self.currentUserId = currentUserId
        self.messageSocket = messageSocket
        self.endToEndTyping = endToEndTyping
        self.uncoveredReturns = uncoveredReturns
        self.flushPending = flushPending
    }

    /// Side-effects d'ouverture : join de la room socket + publication de la
    /// conversation active aux singletons notifications. Mutations `@Published`
    /// sur des singletons partagés → doit être appelé hors évaluation de body
    /// (le `.task` de la vue, via `ConversationViewModel.start()`, satisfait
    /// cette contrainte). Idempotent.
    /// `consumes: false` ouvre EN REGARD (#18721) : la room et l'écran actif
    /// sont posés, mais ni les notifications ni le compteur de la conversation
    /// ne sont consommés avant `noteReadingStarted()` ; les pairs voient 👀, pas
    /// « est dans la conversation » (#26257).
    @discardableResult
    func activate(consumes: Bool = true) -> Bool {
        guard !didActivate else { return false }
        didActivate = true
        // **L'oreille AVANT la question** (#5947). `joinConversation` pose au
        // serveur la seule question dont la réponse dit « tu n'es plus membre » ;
        // le puits qui l'écoute (`conversationJoinError`, plus bas dans
        // `subscribeToSocket`) n'était armé qu'ensuite, par `loadMessages()`.
        // Entre les deux : une lecture GRDB, le drain NSE, les réconciliations —
        // bien plus que les ~90 ms d'aller-retour mesurés.
        //
        // `PassthroughSubject` ne rejoue RIEN. La réponse tombait donc dans le
        // vide, et le mémo de `joinConversation` interdisait de reposer la
        // question : une conversation dont le serveur avait retiré l'utilisateur
        // restait ouverte, lisible et INSCRIPTIBLE, y compris après relance
        // complète de l'app.
        //
        // L'armement est idempotent (`guard cancellables.isEmpty`) et ne coûte
        // rien — c'est exactement l'argument qui l'avait déjà fait remonter
        // avant la garde d'idempotence de `loadMessages` (#4943).
        armSocketSubscriptions()
        messageSocket.joinConversation(conversationId)
        ConversationViewingReporter.shared.conversationOpened(conversationId, as: consumes ? .read : .peek)
        RecentUsageLedger.shared.record(.conversation, id: conversationId)
        NotificationToastManager.shared.onConversationOpened(conversationId, consumes: consumes)
        if consumes { NotificationCoordinator.shared.markConversationRead(conversationId) }
        return true
    }

    /// Le premier acte qui compte met fin au regard (#18721) : les
    /// notifications de la conversation et son compteur sont enfin consommés,
    /// et l'épiage annoncé devient une présence (#26257).
    func noteReadingStarted() {
        ConversationViewingReporter.shared.readingStarted(conversationId)
        NotificationToastManager.shared.onConversationReadingStarted(conversationId)
        NotificationCoordinator.shared.markConversationRead(conversationId)
    }

    /// Vrai entre `activate()` et `deactivate()` : la conversation est à l'écran.
    nonisolated var isActive: Bool { didActivate }

    /// L'écran QUITTÉ, sans attendre la `deinit` (#18556) : un modèle encore
    /// retenu après le retour à la liste gardait la conversation « ouverte » —
    /// ses bannières in-app restaient tues jusqu'à l'ouverture d'une autre.
    /// `activate()` rouvre au retour de l'écran.
    @discardableResult
    func deactivate() -> Bool {
        guard didActivate else { return false }
        didActivate = false
        stopTypingEmission()
        NotificationToastManager.shared.onConversationClosed(conversationId)
        if ConversationViewingReporter.shared.conversationClosed(conversationId) {
            MessageSocketManager.shared.leaveConversation(conversationId)
            PresenceManager.shared.peekers.noteLeftRoom(of: conversationId)
        }
        return true
    }

    // UNE file ordonnée par handler ACTIVÉ, créée ici et jamais pour les
    // handlers jetables de SwiftUI : les événements qui mutent le fil
    // s'appliquent dans l'ordre d'ARRIVÉE (#11047). Un `typing:start` reçu après
    // un `message:new` ne peut plus être effacé par la réconciliation, plus
    // lente, du message.
    private var eventLane: OrderedEventLane?

    func armSocketSubscriptions() {
        guard cancellables.isEmpty else { return }
        let lane = OrderedEventLane()
        lane.store(in: &cancellables)
        eventLane = lane
        subscribeToSocket(on: lane)
        subscribeToReconnect()
    }

    /// Barrière des tests : rend la main quand tout événement reçu avant
    /// l'appel est appliqué.
    func awaitPendingSocketEvents() async {
        await eventLane?.barrier()
    }

    nonisolated deinit {
        // Seule l'instance réellement activée quitte la room / signale la
        // fermeture / coupe le typing. Un handler jetable (didActivate=false)
        // n'a jamais rejoint ni publié, donc il ne doit rien défaire — sinon
        // il publie `onConversationClosed` et relance la boucle.
        if didActivate {
            // Capturé AVANT la `Task` : `deinit` est nonisolé et `self` ne
            // survit pas à la fermeture — lire `conversationId` dedans ne
            // compilerait pas, et le capturer implicitement retiendrait `self`.
            let id = conversationId
            Task { @MainActor in
                // La conversation NOMMÉE (#5938) : cette `Task` est différée,
                // donc elle peut s'exécuter APRÈS l'ouverture de la suivante.
                // Sans son nom, elle effaçait la conversation où l'on venait
                // d'entrer — et toutes ses notifications se remettaient à
                // s'afficher par-dessus le fil qu'on lisait.
                NotificationToastManager.shared.onConversationClosed(id)
                // La room ne se quitte qu'au DERNIER écran de la conversation
                // (#9047) : un `conversation:leave` immédiat, émis par un écran
                // démonté après la réouverture, retirait le socket de la room
                // et la présence « ici » côté serveur.
                if ConversationViewingReporter.shared.conversationClosed(id) {
                    MessageSocketManager.shared.leaveConversation(id)
                    PresenceManager.shared.peekers.noteLeftRoom(of: id)
                }
            }
            if case .clear = typingChannel {
                MessageSocketManager.shared.emitTypingStop(conversationId: conversationId)
            }
        }
        typingTimer?.invalidate()
        typingIdleTimer?.invalidate()
        typingSafetyTimers.values.forEach { $0.invalidate() }
        typingSafetyTimers.removeAll()
        typingUserOrder.removeAll()
        typingUserEntries.removeAll()
        // Snapshot `delegate` now, while `self` is still valid, and hand the
        // snapshot (not `self`) to the Task. ARC zeroes weak references to
        // `self` as soon as `deinit` begins — a `[weak self]` capture inside
        // a Task launched FROM `deinit` already observes `self` as nil by
        // the time it runs, making `self?.delegate?...` silently dead code
        // and leaving stale typing indicators on the delegate after teardown.
        let delegateSnapshot = delegate
        Task { @MainActor in
            delegateSnapshot?.typingParticipants.removeAll()
        }
    }


    // MARK: - Room Management
    // MARK: - Socket Subscriptions

    func subscribeToSocket(on lane: OrderedEventLane) {
        subscribeMessageLifecycle(on: lane)
        subscribeMessageMarks(on: lane)
        subscribeReactions(on: lane)
        subscribePresence(on: lane)
        subscribeConversationState()
        subscribeMembershipEnd()
        // Réactions par-pièce-jointe, statut de consommation, enrichissements
        // (transcription / traduction audio) — extraits par responsabilité
        // dans `ConversationSocketHandler+MediaEvents.swift` (I4, #7360).
        subscribeToMediaEvents(socketManager: messageSocket, convId: conversationId, userId: currentUserId, on: lane)
    }

    private func subscribeMessageLifecycle(on lane: OrderedEventLane) {
        let convId = conversationId

        messageSocket.messageReceived
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyIncoming($0) }
            .store(in: &cancellables)

        // Jonction refusée par le serveur. Le MOTIF décide : `isMembershipDenied`
        // est le jumeau Swift de la règle partagée `isMembershipDeniedJoinError()`.
        // Un refus transitoire (`rate_limited`, `server_error`…) ne détruit rien ;
        // la room sera rejointe par le cycle de reconnexion du socket. Reste un
        // puits synchrone : il ne mute pas le fil et ne doit attendre personne.
        messageSocket.conversationJoinError
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                guard event.isMembershipDenied else {
                    Logger.socket.notice(
                        "conversation:join-error TRANSITOIRE — cache et vue conservés (reason=\(event.reason ?? "nil", privacy: .public))"
                    )
                    return
                }
                self?.delegate?.handleSocketAccessRevoked(reason: event.message)
            }
            .store(in: &cancellables)

        messageSocket.messageEdited
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyEdited($0) }
            .store(in: &cancellables)

        messageSocket.messageDeleted
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyDeleted($0) }
            .store(in: &cancellables)

        messageSocket.messageExpired
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyExpired($0) }
            .store(in: &cancellables)

        messageSocket.messageCountdownStarted
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyCountdownStarted($0) }
            .store(in: &cancellables)

        messageSocket.messageHiddenForMe
            .map { @Sendable event in event.messages.filter { $0.conversationId == convId }.map(\.messageId) }
            .filter { !$0.isEmpty }
            .relay(through: lane) { [weak self] in await self?.applyHiddenForMe(ids: $0) }
            .store(in: &cancellables)

        messageSocket.messageRestoredForMe
            .map { @Sendable event in event.messages.filter { $0.conversationId == convId }.map(\.messageId) }
            .filter { !$0.isEmpty }
            .relay(through: lane) { [weak self] in await self?.applyRestoredForMe(ids: $0) }
            .store(in: &cancellables)
    }

    private func subscribeMessageMarks(on lane: OrderedEventLane) {
        let convId = conversationId

        messageSocket.messagePinned
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyPinned($0) }
            .store(in: &cancellables)

        messageSocket.messageUnpinned
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyUnpinned($0) }
            .store(in: &cancellables)
    }

    private func subscribeReactions(on lane: OrderedEventLane) {
        let convId = conversationId

        messageSocket.reactionAdded
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyReactionAdded($0) }
            .store(in: &cancellables)

        messageSocket.reactionRemoved
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyReactionRemoved($0) }
            .store(in: &cancellables)
    }

    private func subscribePresence(on lane: OrderedEventLane) {
        let convId = conversationId
        let userId = currentUserId

        // Le roster est keyé par `userId` (voir `addTypingUser`) : deux
        // participants peuvent partager un nom d'affichage.
        messageSocket.typingStarted
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyTypingStarted($0) }
            .store(in: &cancellables)

        messageSocket.typingStopped
            .filter { $0.conversationId == convId }
            .relay(through: lane) { [weak self] in await self?.applyTypingStopped($0) }
            .store(in: &cancellables)

        messageSocket.readStatusUpdated
            .filter { $0.conversationId == convId }
            .filter { ($0.userId ?? $0.participantId) != userId }
            .relay(through: lane) { [weak self] in await self?.applyReadStatus($0) }
            .store(in: &cancellables)

        // I3 (#7349) — `message:pending-delivered` : la file hors-ligne de cet
        // utilisateur vient d'être rejouée par le gateway. Même chemin que la
        // resynchronisation de reconnexion, borné à la conversation du handler.
        messageSocket.pendingMessagesDelivered
            .filter { $0.conversationIds.contains(convId) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.triggerSyncIfNeeded()
            }
            .store(in: &cancellables)
    }

    private func subscribeConversationState() {
        let convId = conversationId

        messageSocket.participantRoleUpdated
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                guard let delegate = self?.delegate else { return }
                // `participant` est optionnel : renoncer à l'invalidation parce
                // qu'il manque coûterait un trombinoscope périmé pour un nom absent.
                delegate.handleParticipantRoleUpdated(
                    participantId: event.participant?.id ?? event.userId,
                    newRole: event.newRole
                )
            }
            .store(in: &cancellables)

        messageSocket.liveLocationStarted
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                guard let delegate = self?.delegate else { return }
                let session = ActiveLiveLocation(
                    userId: event.userId,
                    username: event.username,
                    latitude: event.latitude,
                    longitude: event.longitude,
                    expiresAt: event.expiresAt ?? Date().addingTimeInterval(TimeInterval(event.durationMinutes * 60)),
                    startedAt: event.startedAt ?? Date(),
                    device: event.device
                )
                delegate.activeLiveLocations.removeAll { $0.userId == event.userId }
                delegate.activeLiveLocations.append(session)
            }
            .store(in: &cancellables)

        messageSocket.liveLocationUpdated
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                guard let delegate = self?.delegate,
                      let idx = delegate.activeLiveLocations.firstIndex(where: { $0.userId == event.userId })
                else { return }
                delegate.activeLiveLocations[idx].latitude = event.latitude
                delegate.activeLiveLocations[idx].longitude = event.longitude
                delegate.activeLiveLocations[idx].speed = event.speed
                delegate.activeLiveLocations[idx].heading = event.heading
                delegate.activeLiveLocations[idx].lastUpdated = event.timestamp ?? Date()
                // #23812 — le serveur sert le dernier état connu ; un ancien serveur n'en sert aucun,
                // et l'état d'avant reste alors affiché plutôt que d'être effacé.
                if let device = event.device { delegate.activeLiveLocations[idx].device = device }
            }
            .store(in: &cancellables)

        messageSocket.liveLocationStopped
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                self?.delegate?.activeLiveLocations.removeAll { $0.userId == event.userId }
            }
            .store(in: &cancellables)

        messageSocket.conversationClosed
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.delegate?.isConversationClosed = true
            }
            .store(in: &cancellables)

        // Rendue OBSOLÈTE (#14645) : l'écran ouvert se referme par le chemin d'un accès
        // retiré (toast) ; une conversation chiffrée de bout en bout garde ses lignes (#24409).
        messageSocket.conversationObsoleted
            .filter { $0.conversationId == convId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.delegate?.handleSocketAccessRevoked(reason: Self.obsoletedNotice)
            }
            .store(in: &cancellables)
    }

    static var obsoletedNotice: String {
        String(
            localized: "conversation.obsoleted.notice",
            defaultValue: "Cette conversation a été rendue obsolète : son contenu a été effacé pour tous.",
            bundle: .main
        )
    }

    /// **La fin d'appartenance du LECTEUR, fil ouvert** (#11415). La passerelle
    /// adresse `conversation:participant-left` / `participant-banned` à la room
    /// personnelle du partant ; la liste en retire la ligne, mais le fil ouvert
    /// gardait sa conversation capturée et offrait encore « Supprimer pour
    /// moi », réagir, signaler — tous refusés en 403. `names(_:)` : le même
    /// test d'identité que la liste. Un bannissement qui nomme le lecteur le
    /// laisse hors de la conversation, que l'événement dise ou non qu'il a
    /// retiré une appartenance (`ParticipantBannedEvent.membershipEnded`).
    private func subscribeMembershipEnd() {
        let convId = conversationId
        let me = currentUserId

        messageSocket.participantSelfLeft
            .filter { $0.conversationId == convId && $0.names(me) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.membershipEnded = true }
            .store(in: &cancellables)

        messageSocket.participantBanned
            .filter { $0.conversationId == convId && $0.names(me) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.membershipEnded = true }
            .store(in: &cancellables)
    }

    var lastSyncTriggerAt: Date = .distantPast
    /// La dernière lecture du rattrapage : la suivante part derrière elle.
    var missedMessagesRead: Task<Void, Never>?
    /// Cette lecture n'est pas encore partie : elle couvrira aussi ce qui la demande d'ici là.
    var missedMessagesReadIsWaiting = false
}
