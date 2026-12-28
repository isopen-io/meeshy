import Foundation
import Combine


// MARK: - Store

/// Single source of truth in RAM for the per-user state of every
/// conversation the user has loaded.
///
/// Concurrency: an `actor`, so every mutating access serializes. UI
/// subscribers consume immutable `MeeshyConversation` snapshots via the
/// Combine publishers, which are safe to access from the main thread.
///
/// Phase 4 (foundation) scope:
/// - In-memory state + Combine publishers
/// - `hydrate` / `hydrateList`
/// - `apply(_:for:)` optimistic + outbox + dispatch + ACK/rollback
/// - `applyRemote` for `USER_PREFERENCES_UPDATED` with version gating
/// - `flushOutbox` to dispatch queued writes (foregrounded by the app
///   shell at scene-active / reachability changes)
///
/// Phase 4 bis (complete): `applyReadReceipt` (monotone),
/// `applyConversationDeleted`, `createSectionAndAssign`, `reorderConversations`
/// (batch via `POST /user-preferences/reorder`), `hydrateFromCache` (SWR from
/// the conversation cache, key "list").
///
/// Still deferred:
/// - Socket listener wiring on `MessageSocketManager` (maps socket events to
///   `applyRemote` / `applyReadReceipt` / `applyConversationDeleted` /
///   reordered) — Phase 5/6 glue.
public actor ConversationStore {

    // MARK: - State

    private var conversations: [String: MeeshyConversation] = [:]
    private nonisolated let subjects = ConversationStoreSubjects()

    private let preferenceService: ConversationPreferenceWriting
    private let conversationService: ConversationLifecycleWriting
    private let categoryService: ConversationCategoryCreating
    let cache: ConversationCacheReading
    private let outbox: ConversationStateOutbox
    private let translationDisplays: TranslationDisplayStore
    private var writeTurns = ConversationWriteTurns()

    // MARK: - Init

    public static let shared = ConversationStore()

    private init() {
        self.preferenceService = DefaultPreferenceWritingAdapter()
        self.conversationService = DefaultConversationLifecycleAdapter()
        self.categoryService = DefaultCategoryCreatingAdapter()
        self.cache = DefaultCacheReadingAdapter()
        self.outbox = ConversationStateOutbox.shared
        self.translationDisplays = .shared
    }

    public init(
        preferenceService: ConversationPreferenceWriting,
        conversationService: ConversationLifecycleWriting,
        outbox: ConversationStateOutbox,
        categoryService: ConversationCategoryCreating = DefaultCategoryCreatingAdapter(),
        cache: ConversationCacheReading = DefaultCacheReadingAdapter(),
        translationDisplays: TranslationDisplayStore = .shared
    ) {
        self.preferenceService = preferenceService
        self.conversationService = conversationService
        self.categoryService = categoryService
        self.cache = cache
        self.outbox = outbox
        self.translationDisplays = translationDisplays
    }

    // MARK: - Session teardown

    /// Purge au logout (cascade `AuthManager.logout`) — isolation des données
    /// entre comptes sur le même device : sans elle, les conversations de
    /// l'utilisateur A (et un `CurrentValueSubject` par conversation hydratée,
    /// jamais évincé) restaient résidents pendant toute la session de
    /// l'utilisateur B. Les publishers per-conv encore détenus par une UI en
    /// cours de teardown deviennent orphelins (plus d'émission) — attendu.
    public func reset() async {
        conversations.removeAll()
        subjects.removeAll()
        writeTurns.overtakeAll()
        ConversationAppearanceChange.reset()
        // outbox-03 — l'outbox SQLite réhydrate ses rows à chaque boot et les
        // flushe `force: true` sous le token courant : la purge mémoire seule
        // laissait les mutations de A (dont .leave/.deleteForUser) se rejouer
        // sous le compte B. Purge via l'outbox INJECTÉ (testabilité).
        await outbox.purgeAll()
    }

    // MARK: - Read

    public func conversation(id: String) -> MeeshyConversation? {
        conversations[id]
    }

    public nonisolated func publisher(for convId: String) -> AnyPublisher<MeeshyConversation, Never>? {
        // Returns nil if the conversation has never been hydrated — the
        // caller should hydrate first then re-subscribe.
        subjects.subject(for: convId, initial: { nil })?.eraseToAnyPublisher()
    }

    public nonisolated func listPublisher() -> AnyPublisher<[MeeshyConversation], Never> {
        subjects.list.eraseToAnyPublisher()
    }

    // MARK: - Hydration

    public func hydrate(_ incoming: MeeshyConversation) {
        let conv = incoming.imposingServedArchive()
        relayAppearance(from: conversations[conv.id], to: conv)
        conversations[conv.id] = conv
        // Seed or refresh the per-conv subject and the list snapshot.
        if let existing = subjects.subject(for: conv.id, initial: { conv }) {
            existing.send(conv)
        }
        publishList()
    }

    public func hydrateList(_ convs: [MeeshyConversation]) {
        for conv in convs.map({ $0.imposingServedArchive() }) {
            relayAppearance(from: conversations[conv.id], to: conv)
            conversations[conv.id] = conv
            if let existing = subjects.subject(for: conv.id, initial: { conv }) {
                existing.send(conv)
            }
        }
        publishList()
    }

    /// Merge a server / cache metadata snapshot into the store while
    /// preserving any local `userState` that is newer than the incoming
    /// one — i.e. an in-flight optimistic mutation the server hasn't ACK'd
    /// yet (`local.version > incoming.version`).
    ///
    /// Unlike `hydrateList`, which replaces each conversation wholesale,
    /// this is the safe path for repeated metadata refreshes (the list VM
    /// re-hydrates on every sync / socket update): metadata (title,
    /// `lastMessageAt`, members, …) always takes the incoming value, but
    /// the per-user state is version-gated so a concurrent refresh can't
    /// clobber an optimistic toggle that is still draining through the
    /// outbox. Conversations the store doesn't know yet are seeded
    /// wholesale.
    ///
    /// Le non-lu échappe au garde-fou de version : il ne participe PAS au
    /// versionnement (`applyReadReceipt` et le zéro d'ouverture ne bumpent
    /// jamais `version` — §9 du design), donc `existing.version > incoming.version`
    /// est faux à l'égalité et l'instantané entrant repassait tel quel. Un
    /// cache momentanément en retard sur la lecture locale ressuscitait ainsi
    /// la pastille dans le store, qui la regreffait sur la ligne à sa
    /// prochaine republication : le va-et-vient 0 ↔ 99 vu à l'ouverture.
    /// La parade n'est pas une règle de plus, c'est LA règle — celle du
    /// moteur de sync, appliquée ici au même titre (`reconcileUnread`).
    ///
    /// …et « échappe » se lit à la LETTRE depuis #6997 : quand la garde de
    /// version FRAPPE, seule la moitié PRÉFÉRENCES du `userState` local est
    /// greffée (`preferencesGrafted(onto:)`), jamais le bloc entier. Écrasé en
    /// bloc, le compteur SERVI restait invisible dès qu'une préférence avait
    /// bumpé `version` — c'est-à-dire sur toute conversation épinglée, muette
    /// ou archivée, et définitivement puisque rien ne rebaisse une version.
    public func hydrateMetadata(_ convs: [MeeshyConversation]) {
        for incoming in convs {
            let existing = conversations[incoming.id]
            var merged = incoming
            if let existing, existing.userState.holdsLocalPreferences(over: incoming.userState) {
                merged.userState = existing.userState.preferencesGrafted(onto: incoming.userState)
            }
            // `openConversationId: nil` — le gate « conversation ouverte » n'a
            // pas à être re-consulté ici : l'ouverture pose déjà une frontière
            // de lecture sur CE store (`ConversationReadSignal`, app), et la
            // règle 2 de `reconcileUnread` en tire exactement la même
            // conclusion. Le lui repasser couplerait le store au singleton du
            // moteur pour un résultat identique.
            merged = ConversationSyncEngine.reconcileUnread(
                incoming: merged, local: existing, openConversationId: nil
            ).imposingServedArchive()
            relayAppearance(from: existing, to: merged)
            conversations[merged.id] = merged
            if let subject = subjects.subject(for: merged.id, initial: { merged }) {
                subject.send(merged)
            }
        }
        publishList()
    }

    /// Seed the store from the L2 conversation cache (Stale-While-Revalidate):
    /// both `.fresh` and `.stale` snapshots hydrate immediately so the UI
    /// paints from cache without a spinner; `.expired` / `.empty` are no-ops
    /// (the caller's network fetch will hydrate later).
    public func hydrateFromCache() async {
        switch await cache.loadConversationList() {
        case .fresh(let convs, _), .stale(let convs, _):
            hydrateList(convs)
        case .expired, .empty:
            break
        }
    }

    // MARK: - Apply (optimistic + outbox + dispatch)

    /// Apply a mutation: snapshot → optimistic mutate + version bump →
    /// outbox enqueue → dispatch → ACK swaps in authoritative version
    /// OR rollback on permanent failure OR retain in outbox on
    /// transient failure.
    ///
    /// For local-only mutations (`UserStateMutation.isLocalOnly`) the
    /// outbox path is skipped entirely.
    public func apply(_ mutation: UserStateMutation, for convId: String) async throws {
        guard var conv = conversations[convId] else {
            throw ConversationStoreError.unknownConversation(convId)
        }
        // Global d'un mineur ne sort pas des archives (#9929) : aucun geste
        // optimiste, aucune écriture en file — la passerelle l'ignorerait.
        if case .setArchived(false) = mutation, conv.isArchiveImposed { return }
        let snapshot = conv.userState

        // 1. Optimistic mutation + candidate version bump.
        conv.userState = applyLocally(mutation, on: conv.userState)
        if !mutation.isLocalOnly {
            conv.userState.version += 1
        }
        commit(conv)

        // Local-only short-circuit (no network, no outbox).
        if mutation.isLocalOnly { return }

        // 2. Enqueue in outbox. Le tour se prend dans le même pas que l'écran : l'ordre des écritures est celui des gestes.
        let turn = writeTurns.take(Self.writtenField(of: mutation, in: convId))
        let queued = await outbox.enqueue(mutation, for: convId)
        await refreshPendingCount(convId: convId)
        let hasWaited = await waitForTurn(turn)
        defer { writeTurns.end(turn) }
        guard let task = queued else { return }
        var isStillQueued = true
        if hasWaited { isStillQueued = await outbox.holds(task) }
        guard writeTurns.isLatest(turn) else { return writeTurns.keepRestorePoint(snapshot, for: turn) }
        // La file l'a portée pendant l'attente : la renvoyer écraserait un choix fait depuis sur un autre appareil.
        guard isStillQueued else { return }

        // 3. Dispatch and apply outcome.
        let outcome = await dispatch(task)
        guard writeTurns.isLatest(turn) else {
            return await settleOvertaken(outcome, of: task, snapshot: snapshot, turn: turn)
        }
        let restorePoint = writeTurns.restorePoint(for: turn) ?? snapshot
        if case .completed = outcome { writeTurns.clearRestorePoint(for: turn) }
        try await settle(outcome, of: task, turn: turn, restoring: restorePoint)
    }

    /// - Returns: `true` quand un geste d'avant tenait encore ce champ.
    private func waitForTurn(_ turn: ConversationWriteTurns.Turn) async -> Bool {
        if writeTurns.begins(turn) { return false }
        await withCheckedContinuation { continuation in writeTurns.wait(continuation, for: turn) }
        return true
    }

    /// Le champ qu'un geste écrit. Lire, supprimer et quitter partent aussitôt : chacun a le sien.
    private static func writtenField(of mutation: UserStateMutation, in convId: String) -> String {
        switch mutation {
        case .markAsRead, .markAsUnread, .deleteForUser, .leave, .setLocked: return UUID().uuidString
        default: return "\(convId)|\(mutation.coalescingKey)"
        }
    }

    private func settle(
        _ outcome: DispatchOutcome, of task: OutboxTask, turn: ConversationWriteTurns.Turn, restoring snapshot: ConversationUserState
    ) async throws {
        let convId = task.convId
        switch outcome {
        case .completed(let served):
            await outbox.markCompleted(task.id, sent: task.mutation)
            await acknowledge(served, of: task, turn: turn)
            await refreshPendingCount(convId: convId)

        case .failedPermanent(let reason):
            // 4xx — rollback to the snapshot taken before the optimistic
            // mutation, mark task failed (which drops it), propagate.
            if var conv = conversations[convId] {
                conv.userState = snapshot
                commit(conv)
            }
            await outbox.markFailedPermanent(task.id, reason: reason, sent: task.mutation)
            await refreshPendingCount(convId: convId)
            throw ConversationStoreError.dispatchFailed(reason: reason)

        case .failedTransient(let reason):
            // Network / 5xx — leave the optimistic state in place,
            // bump retry, do NOT throw (the caller already saw the
            // optimistic update succeed). A later `flushOutbox()` call
            // will retry.
            await outbox.markFailedTransient(task.id, reason: reason)
            await refreshPendingCount(convId: convId)
        }
    }

    /// Un geste plus récent a repris ce champ pendant l'aller-retour (#26428) : la ligne en file est la sienne, et cette
    /// réponse ne remontre ni ne défait rien. Un refus lui laisse l'état où revenir s'il est refusé à son tour.
    private func settleOvertaken(
        _ outcome: DispatchOutcome, of task: OutboxTask, snapshot: ConversationUserState, turn: ConversationWriteTurns.Turn
    ) async {
        guard case .completed(let served) = outcome else { return writeTurns.keepRestorePoint(snapshot, for: turn) }
        writeTurns.clearRestorePoint(for: turn)
        await acknowledge(served, of: task, turn: turn)
    }

    /// Flush the outbox by dispatching every ready task through the
    /// Store's internal dispatch path. Call at app foreground and on
    /// network reachability changes.
    public func flushOutbox() async {
        await outbox.flush(force: true) { [weak self] task in
            guard let self else { return .failedTransient(reason: "store deallocated") }
            let result = await self.dispatch(task)
            // Outbox dispatch outcome maps 1:1 to the local result, minus
            // the version (which we apply directly to the in-memory
            // conversation here rather than threading it back).
            switch result {
            case .completed(let served):
                if served != nil {
                    await self.acknowledge(served, of: task)
                }
                return .completed
            case .failedPermanent(let reason):
                return .failedPermanent(reason: reason)
            case .failedTransient(let reason):
                return .failedTransient(reason: reason)
            }
        }
        for id in conversations.keys {
            await refreshPendingCount(convId: id)
        }
    }

    /// Le choix d'apparence LOCAL (optimiste, ou son retour arrière) repeint la ligne
    /// de liste aussitôt, sans attendre l'écho : la version ne bouge pas, l'écho
    /// `user:preferences-updated` reste l'autorité (#10631).
    public func adoptLocalAppearance(_ appearance: ConversationAppearance, for convId: String) {
        guard let adopted = conversations[convId]?.adoptingAppearance(appearance) else { return }
        commit(adopted)
    }

    // MARK: - Remote event application

    /// Apply a `USER_PREFERENCES_UPDATED` socket event. Drops the event
    /// when its version is `<=` the local snapshot (stale broadcast).
    /// On `reset: true` (DELETE), restores defaults preserving the
    /// version (which the server emits as `existing.version + 1`).
    public func applyRemote(_ event: UserPreferencesUpdatedRemote) {
        guard var conv = conversations[event.conversationId] else {
            // Conversation not hydrated yet — drop silently; the next
            // list refresh will catch up.
            return
        }
        if event.version <= conv.userState.version {
            return
        }
        if event.reset {
            conv.userState = ConversationUserState(
                version: event.version,
                lastSyncedAt: Date()
            )
            ConversationAppearanceChange.post(conversationId: event.conversationId, appearance: .default)
        } else {
            if let prefs = event.preferences {
                conv.userState.isPinned = prefs.isPinned
                conv.userState.isMuted = prefs.isMuted
                conv.userState.mentionsOnly = prefs.mentionsOnly
                conv.userState.isArchived = prefs.isArchived
                conv.userState.tags = prefs.tags
                conv.userState.sectionId = prefs.categoryId
                conv.userState.orderInCategory = prefs.orderInCategory
                conv.userState.customName = prefs.customName
                conv.userState.reaction = prefs.reaction
                conv.userState.deletedForUserAt = prefs.deletedForUserAt
                conv.userState.clearHistoryBefore = prefs.clearHistoryBefore
                conv.userState.appearance = prefs.appearance
                conv.userState.translationDisplay = prefs.translationDisplay
                ConversationAppearanceChange.post(conversationId: event.conversationId, appearance: prefs.appearance ?? .default)
            }
            conv.userState.version = event.version
            conv.userState.lastSyncedAt = Date()
        }
        commit(conv)
    }

    /// Le RATTRAPAGE des préférences par conversation (#18916) : les lignes que
    /// sert `GET /user-preferences/conversations`, relues à la reconnexion et
    /// après la première hydratation. Une préférence posée ailleurs pendant une
    /// coupure ne touche pas `Conversation.updatedAt`, et sa diffusion manquée
    /// n'est jamais rejouée : sans cette relecture, rien ne la ramenait.
    ///
    /// Même garde de version que `applyRemote`, mais pas son écriture : la
    /// ligne servie ne porte ni `clearHistoryBefore` ni `deletedForUserAt`
    /// (`adoptingServed`). Une conversation que le store ne connaît pas est
    /// ignorée — elle entrera riche, préférences comprises.
    public func applyServedPreferences(_ rows: [APIConversationPreferences]) {
        var adoptedAny = false
        for row in rows {
            guard let id = row.conversationId, let current = conversations[id],
                  let servedVersion = row.version, servedVersion > current.userState.version else { continue }
            var adopted = current
            adopted.userState = current.userState.adoptingServed(row)
            adopted.userState.lastSyncedAt = Date()
            let imposed = adopted.imposingServedArchive()
            relayAppearance(from: current, to: imposed)
            conversations[id] = imposed
            subjects.send(imposed)
            adoptedAny = true
        }
        if adoptedAny { publishList() }
    }

    /// Apply a read-receipt socket event. Read receipts are **monotone**:
    /// `lastReadAt` only ever moves forward, so a receipt whose `lastReadAt`
    /// is not strictly newer than the local one is dropped (stale broadcast).
    /// `unreadCount` is server-authoritative and applied as-is when the
    /// receipt is accepted. This path NEVER bumps `userState.version`
    /// (versioning is reserved for the prefs path — §9 of the design).
    public func applyReadReceipt(_ event: ReadStatusEvent) {
        guard var conv = conversations[event.conversationId] else { return }
        let isNewer: Bool
        if let incoming = event.lastReadAt {
            isNewer = conv.userState.lastReadAt.map { incoming > $0 } ?? true
        } else {
            isNewer = false
        }
        guard isNewer else { return }
        conv.userState.lastReadAt = event.lastReadAt
        conv.userState.unreadCount = event.unreadCount
        commit(conv)
    }

    /// Applique le compteur de non-lus SERVI par `conversation:unread-updated`.
    ///
    /// C'est le SEUL fil qui porte ce compteur (le gateway l'émet par
    /// destinataire), et le store ne l'écoutait pas : il regreffait son
    /// `userState` périmé sur la ligne à sa prochaine republication —
    /// déclenchée par n'importe quelle mutation sur n'importe quelle AUTRE
    /// conversation. C'est la pastille qui disparaît puis revient (#6997).
    ///
    /// Ce chemin ne bumpe JAMAIS `userState.version` : le versionnement est
    /// réservé aux préférences (§9 du design), au même titre que
    /// `applyReadReceipt` juste au-dessus. Il ne touche pas non plus à la
    /// frontière de lecture — un compteur n'est pas un accusé de lecture, et
    /// les confondre a déjà produit les deux défauts symétriques.
    ///
    /// Le gate « conversation ouverte » n'est PAS ici : il vit chez l'appelant
    /// (`ConversationStoreSocketBridge`), qui lit la MÊME valeur que le cache
    /// disque (`ConversationSyncEngine.currentlyOpenConversationId`). Le store
    /// reste ainsi un building block, et les deux porteurs ne peuvent pas
    /// diverger sur ce qu'« ouverte » veut dire.
    ///
    /// Clamp ≥ 0 : un compteur serveur aberrant ne descend jamais sous zéro,
    /// même règle que l'agrégat du moteur (`publishTotalUnread`).
    public func applyServerUnread(_ event: ConversationUnreadEvent) {
        guard var conv = conversations[event.conversationId] else { return }
        let served = max(0, event.unreadCount)
        guard conv.userState.unreadCount != served else { return }
        conv.userState.unreadCount = served
        commit(conv)
    }

    /// Apply a conversation-deleted socket event: drop the conversation from
    /// the in-memory store, release its per-conv subject, and republish the
    /// list. No-op for an unknown conversation.
    public func applyConversationDeleted(_ event: ConversationDeletedEvent) {
        guard conversations[event.conversationId] != nil else { return }
        conversations.removeValue(forKey: event.conversationId)
        subjects.remove(event.conversationId)
        publishList()
    }

    /// Apply a conversation-restored socket event (#4389) : la conversation
    /// REVIENT dans la liste en mémoire, et la liste est republiée.
    ///
    /// Jumelle exacte d'`applyConversationDeleted`, et volontairement PURE —
    /// elle reçoit la conversation déjà lue, elle ne va pas la chercher. La
    /// lecture BORNÉE (`GET /conversations/:id`) vit chez l'appelant, comme
    /// côté web où le geste est `fetchConversationIntoCache` et jamais une
    /// invalidation de préfixe : rejouer les pages d'une liste écrase les
    /// écritures socket concurrentes et duplique une ligne à chaque frontière
    /// de page. Le store n'a donc aucune couture réseau de plus, et cette
    /// méthode reste testable sans I/O.
    ///
    /// Idempotente : appliquée deux fois — un rejeu, deux appareils — elle
    /// commit la même ligne. Elle ne suppose pas non plus que la conversation
    /// soit absente : une restauration peut arriver alors que la liste a déjà
    /// été rechargée par ailleurs, et écraser par la version fraîche est ce
    /// qu'on veut.
    public func applyConversationRestored(_ conversation: MeeshyConversation) {
        commit(conversation)
    }

    /// Apply a `conversation:updated` socket event. Updates conversation
    /// metadata and/or the last-message fields used for bump-to-top list
    /// reordering. Only non-nil fields are applied (nil = "not provided by
    /// this payload variant"). `lastMessageAt`, `lastMessageId` and
    /// `lastMessagePreview` — plus the Prisme pair `lastMessageTranslations` /
    /// `lastMessageOriginalLanguage` — are monotone as a group: an incoming
    /// `lastMessageAt` older than the current one means the whole payload
    /// describes a stale message, so the id/preview are skipped along with
    /// the timestamp (otherwise a delayed broadcast for an older message
    /// would leave the row showing the newest timestamp paired with the
    /// older message's text). An EQUAL timestamp is the same message, not a
    /// stale one — that is an edit, and it applies.
    ///
    /// La monotonie cède devant `previewRecalculated` : le serveur déclare
    /// alors avoir RECALCULÉ l'aperçu depuis sa base, et un tel aperçu recule
    /// légitimement (suppression pour tous du dernier message, masquage
    /// personnel du dernier message visible). Sans cette exception, le groupe
    /// entier était jeté sur ces deux chemins nominaux.
    ///
    /// Un cran au-delà du recul : `lastMessage == .replaced(nil)` dit qu'il n'y
    /// a plus AUCUN message visible pour ce lecteur, et vide le groupe entier
    /// (`MeeshyConversation.clearLastMessage`) au lieu de l'appliquer champ par
    /// champ — un payload tout en `null` ne survit à aucun `if let`.
    ///
    /// Fields unrelated to message ordering (e.g. `title`) are still applied
    /// regardless — à une exception près, `title` sur une conversation
    /// `.direct`, dont le titre client n'est pas celui de la base (voir le
    /// commentaire au point d'application). No-op for an unknown conversation
    /// (the next list refresh will catch up).
    public func applyConversationUpdated(_ event: ConversationUpdatedStoreEvent) {
        guard let conv = conversations[event.conversationId],
              let merged = Self.merging(conv, with: event) else { return }
        commit(merged)
    }

    /// Pure merge rule behind `applyConversationUpdated`, returning `nil` when
    /// the payload changes nothing. Lifted out of the actor so the disk-cache
    /// writer (`ConversationSyncEngine`) applies the SAME rule instead of
    /// re-deriving it — the RAM store and the persisted list must never
    /// disagree on what a `conversation:updated` means.
    public nonisolated static func merging(
        _ conversation: MeeshyConversation,
        with event: ConversationUpdatedStoreEvent
    ) -> MeeshyConversation? {
        ConversationStoreMergeRules.merging(conversation, with: event)
    }

    /// Apply a `user:updated` socket event — un CONTACT a changé son profil
    /// public (nom, avatar, bannière). L'identité d'une ligne ne bouge que dans
    /// les directs dont il est l'interlocuteur — un groupe porte la sienne ;
    /// l'auteur du dernier message, lui, suit dans toute ligne (#9359).
    public func applyUserUpdated(_ event: UserUpdatedEvent) {
        // Snapshot AVANT la boucle : `commit` réécrit `conversations`, et itérer
        // la vue `.values` d'un dictionnaire qu'on mute est un comportement
        // indéfini.
        for conv in Array(conversations.values) {
            guard let merged = Self.merging(conv, withUserUpdate: event) else { continue }
            commit(merged)
        }
    }

    /// Pure merge rule behind `applyUserUpdated`, returning `nil` when the
    /// payload changes nothing for this conversation. Lifted out of the actor
    /// for the same reason as `merging(_:with:)` — le cache disque doit
    /// appliquer LA MÊME règle que le store RAM.
    ///
    /// La ligne d'une conversation directe est hydratée par le REST depuis le
    /// participant d'en face : `title` ← `APIConversationUser.name`,
    /// `participantAvatarURL` ← `resolvedAvatar`, etc. Le socket rejoue
    /// exactement ces champs-là, sinon la ligne dirait deux choses différentes
    /// selon le transport qui l'a remplie. Le nom est le nom COMPOSÉ
    /// (`UserUpdatedEvent.composedName`, #9307) : c'est lui que la passerelle
    /// écrit dans `Participant.displayName` au renommage, donc lui que le REST
    /// relit.
    public nonisolated static func merging(
        _ conversation: MeeshyConversation,
        withUserUpdate event: UserUpdatedEvent
    ) -> MeeshyConversation? {
        ConversationStoreMergeRules.merging(conversation, withUserUpdate: event)
    }

    // MARK: - Composite mutations

    /// Create a new category (server round-trip) then assign `convId` to it.
    /// The section assignment goes through the regular optimistic `apply`
    /// path so it inherits outbox + version + rollback semantics. Throws
    /// `unknownConversation` before creating the category if `convId` is
    /// not hydrated (avoids orphan categories).
    public func createSectionAndAssign(
        name: String,
        color: String?,
        icon: String?,
        toConversation convId: String
    ) async throws {
        guard conversations[convId] != nil else {
            throw ConversationStoreError.unknownConversation(convId)
        }
        let category = try await categoryService.create(name: name, color: color, icon: icon)
        try await apply(.setSection(categoryId: category.id), for: convId)
    }

    /// Batch drag-to-reorder. Applies the new `orderInCategory` to every
    /// affected conversation optimistically (single publish per conv), then
    /// commits via the batch reorder endpoint. On failure the whole batch is
    /// rolled back to its pre-reorder snapshot and the error is rethrown.
    /// Order does not participate in the per-field outbox/version path — it is
    /// a direct composite write (matches the gateway's batch endpoint).
    public func reorderConversations(_ updates: [(convId: String, orderInCategory: Int)]) async throws {
        var snapshots: [String: ConversationUserState] = [:]
        for update in updates {
            guard var conv = conversations[update.convId] else { continue }
            snapshots[update.convId] = conv.userState
            conv.userState.orderInCategory = update.orderInCategory
            commit(conv)
        }
        do {
            try await preferenceService.reorderConversations(updates)
        } catch {
            for (id, snapshot) in snapshots {
                if var conv = conversations[id] {
                    conv.userState = snapshot
                    commit(conv)
                }
            }
            throw error
        }
    }

    /// Apply a remote reorder broadcast (`USER_PREFERENCES_REORDERED` from
    /// another device). Updates `orderInCategory` locally and republishes —
    /// NO network round-trip (unlike `reorderConversations`) and no version
    /// bump (order is not version-tracked). Unknown conversations are skipped.
    public func applyRemoteReorder(_ updates: [(convId: String, orderInCategory: Int)]) {
        for update in updates {
            guard var conv = conversations[update.convId] else { continue }
            conv.userState.orderInCategory = update.orderInCategory
            commit(conv)
        }
    }

    // MARK: - Private helpers

    /// Apply a mutation to a `ConversationUserState` snapshot without
    /// any version bump. Pure function (no I/O, no side effects).
    func applyLocally(_ mutation: UserStateMutation, on state: ConversationUserState) -> ConversationUserState {
        var s = state
        switch mutation {
        case .setPinned(let v): s.isPinned = v
        case .setMuted(let v): s.isMuted = v
        case .setMentionsOnly(let v): s.mentionsOnly = v
        case .setArchived(let v): s.isArchived = v
        case .setCustomName(let v): s.customName = v
        case .setTranslationDisplay(let v): s.translationDisplay = v
        case .setReaction(let v): s.reaction = v
        case .setSection(let id): s.sectionId = id
        case .setOrderInCategory(let v): s.orderInCategory = v
        case .setTags(let v): s.tags = v
        case .addTag(let t):
            if !s.tags.contains(t) { s.tags.append(t) }
        case .removeTag(let t):
            s.tags.removeAll { $0 == t }
        case .setClearHistoryBefore(let d): s.clearHistoryBefore = d
        case .markAsRead:
            s.unreadCount = 0
            s.lastReadAt = Date()
        case .markAsUnread:
            // Server is authoritative for unread count; locally we hint
            // ≥ 1 so the UI badge appears immediately.
            if s.unreadCount == 0 { s.unreadCount = 1 }
            s.lastReadAt = nil
            s.readThroughServerAt = nil
        case .deleteForUser:
            s.deletedForUserAt = Date()
        case .leave:
            // Visibility-wise treated like a soft delete on the user's
            // side. The server will eventually broadcast the participant
            // leave event; we just clear the local view.
            s.deletedForUserAt = Date()
        case .setLocked(let v):
            s.isLocked = v
        }
        return s
    }

    private func commit(_ candidate: MeeshyConversation) {
        let conv = candidate.imposingServedArchive()
        conversations[conv.id] = conv
        subjects.send(conv)
        publishList()
    }

    /// L'accusé d'un geste (M2, #18916) : la ligne relue après le PUT, et non
    /// plus son seul numéro de version — sinon un changement fait ailleurs
    /// pendant la coupure restait absent sous une version déjà adoptée, et ni
    /// la diffusion de ce PUT (`version <= locale`) ni le rattrapage (`>`) ne
    /// le ramenaient. `task` est exclu du compte : l'outbox le tient encore
    /// pendant un `flush`. Sa ligne reprise par un geste plus récent (même
    /// identifiant, autre écriture) compte, elle : ce geste reste à l'écran.
    private func acknowledge(
        _ served: APIConversationPreferences?, of task: OutboxTask, turn: ConversationWriteTurns.Turn? = nil
    ) async {
        let othersPending = await outbox.allPending().contains {
            $0.convId == task.convId && ($0.id != task.id || $0.mutation != task.mutation)
        }
        if let turn, !writeTurns.isOfThisSession(turn) { return }
        let isOvertaken = turn.map { !writeTurns.isLatest($0) } ?? false
        guard let current = conversations[task.convId] else { return }
        var conv = current
        conv.userState = current.userState.acknowledging(served, keepingOptimistic: othersPending || isOvertaken)
        conv.userState.lastSyncedAt = Date()
        relayAppearance(from: current, to: conv)
        commit(conv)
    }

    /// Un fil OUVERT n'écoute que le relais (#10631) : une liste rafraîchie qui change le fond
    /// d'une conversation déjà connue le lui dit, sinon il garderait le choix d'avant. Le premier
    /// amorçage ne relaie rien — aucun fil n'a encore d'état à corriger.
    private func relayAppearance(from previous: MeeshyConversation?, to next: MeeshyConversation) {
        guard let previous, previous.userState.appearance != next.userState.appearance else { return }
        ConversationAppearanceChange.post(conversationId: next.id, appearance: next.userState.appearance ?? .default)
    }

    private func publishList() {
        translationDisplays.adoptConversations(conversations.mapValues(\.userState.translationDisplay))
        let snapshot = Array(conversations.values).sorted { $0.listActivityAt > $1.listActivityAt }
        subjects.list.send(snapshot)
    }

    private func refreshPendingCount(convId: String) async {
        let count = await outbox.pendingCount(for: convId)
        guard var conv = conversations[convId], conv.userState.pendingMutationCount != count else { return }
        conv.userState.pendingMutationCount = count
        commit(conv)
    }

    // MARK: - Dispatch routing

    /// Internal dispatch outcome carrying the row the server serves after a
    /// PUT-style mutation (its `version` included). Local-only and lifecycle
    /// outcomes use `.completed(served: nil)`.
    enum DispatchOutcome: Sendable {
        case completed(served: APIConversationPreferences?)
        case failedPermanent(reason: String)
        case failedTransient(reason: String)
    }

    private func dispatch(_ task: OutboxTask) async -> DispatchOutcome {
        switch task.mutation {
        case .setPinned, .setMuted, .setMentionsOnly, .setArchived,
             .setCustomName, .setTranslationDisplay, .setReaction, .setSection, .setOrderInCategory,
             .setTags, .addTag, .removeTag, .setClearHistoryBefore:
            return await dispatchPreferencesUpdate(task: task)

        case .markAsRead:
            return await runVoid { try await self.conversationService.markRead(conversationId: task.convId) }
        case .markAsUnread:
            return await runVoid { try await self.conversationService.markUnread(conversationId: task.convId) }
        case .deleteForUser:
            return await runVoid { try await self.conversationService.deleteForMe(conversationId: task.convId) }
        case .leave:
            return await runVoid { try await self.conversationService.leave(conversationId: task.convId) }

        case .setLocked:
            // Local-only — dispatch is a no-op success.
            return .completed(served: nil)
        }
    }

    private func dispatchPreferencesUpdate(task: OutboxTask) async -> DispatchOutcome {
        let request: UpdateConversationPreferencesRequest
        switch task.mutation {
        case .setPinned(let v): request = UpdateConversationPreferencesRequest(isPinned: v)
        case .setMuted(let v): request = UpdateConversationPreferencesRequest(isMuted: v)
        case .setMentionsOnly(let v): request = UpdateConversationPreferencesRequest(mentionsOnly: v)
        case .setArchived(let v): request = UpdateConversationPreferencesRequest(isArchived: v)
        case .setCustomName(let v): request = UpdateConversationPreferencesRequest(customName: v)
        case .setTranslationDisplay(let v): request = UpdateConversationPreferencesRequest(translationDisplay: v)
        case .setReaction(let v): request = UpdateConversationPreferencesRequest(reaction: v)
        case .setSection(let id): request = UpdateConversationPreferencesRequest(categoryId: id)
        case .setOrderInCategory: request = UpdateConversationPreferencesRequest()
        case .setTags(let v): request = UpdateConversationPreferencesRequest(tags: v)
        case .addTag, .removeTag:
            // The Store should resolve add/remove to the final tags
            // array via `applyLocally` before enqueueing setTags, but
            // if a raw add/remove makes it here we forward the current
            // local state.
            let tags = conversations[task.convId]?.userState.tags ?? []
            request = UpdateConversationPreferencesRequest(tags: tags)
        case .setClearHistoryBefore:
            // The request type doesn't expose clearHistoryBefore in the
            // current PreferenceService surface; treat as success
            // locally until the server endpoint is wired.
            return .completed(served: nil)
        default:
            return .completed(served: nil)
        }

        do {
            let updated = try await preferenceService.updateConversationPreferences(
                conversationId: task.convId,
                request: request
            )
            return .completed(served: updated)
        } catch {
            return classifyError(error)
        }
    }

    private func runVoid(_ op: @Sendable () async throws -> Void) async -> DispatchOutcome {
        do {
            try await op()
            return .completed(served: nil)
        } catch {
            return classifyError(error)
        }
    }

    private func classifyError(_ error: Error) -> DispatchOutcome {
        // Errors with an HTTP status code in 4xx → permanent (caller
        // sent garbage; rollback). Everything else → transient (network
        // / 5xx; retry).
        // Un 403 arrive sous son propre cas (`APIClient`) : l'accès est refusé, le rejouer ne changerait rien.
        if case .forbidden(let refusal, _) = error as? MeeshyError {
            return .failedPermanent(reason: refusal ?? "HTTP 403")
        }
        if let me = error as? MeeshyError, case .server(let status, let msg) = me, (400..<500).contains(status) {
            let reason = msg.isEmpty ? "HTTP \(status)" : msg
            return .failedPermanent(reason: reason)
        }
        return .failedTransient(reason: String(describing: error))
    }
}
