import Combine
import Foundation
import MeeshySDK
import MeeshyUI
import os

// MARK: - MentionComposerController

/// Manages mention autocomplete for any text composer (conversation, comments,
/// story comments, composer draft…).
///
/// **La règle du porteur (#7847, #14053)**, appliquée
/// à la lettre :
///
/// | frappe | ce qui répond | réseau |
/// |---|---|---|
/// | `@` | contacts (cache) puis participants du contexte | aucun — le cache des contacts se réchauffe s'il est vide ou périmé |
/// | `@a` | les mêmes, filtrés localement | aucun |
/// | `@al` | les mêmes filtrés ; s'il n'y en a AUCUN, le serveur | une recherche seulement sans correspondance locale |
/// | `@ali…` | les mêmes filtrés, puis le SERVEUR dans son ordre | une recherche (débounce) ; les autres déjà connus restent affichés |
///
/// L'ÉTAPE est `MentionLookupRule.stage(for:localMatchCount:)` et l'ORDRE
/// (locaux → serveur dans son ordre, sans doublon, jamais soi) est `MentionSuggestionRule`
/// — deux règles pures du SDK, partagées avec `MentionSuggestionsModel`.
/// L'orchestration du cache des contacts est `MentionContactsStore` (app).
@MainActor
public final class MentionComposerController: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    // MARK: - Context

    public enum Context: Equatable, Sendable {
        case conversation(id: String)
        case post(id: String)

        /// **Un brouillon composer PAS ENCORE publié (#3904).** Aucun id
        /// serveur n'existe tant que le contenu n'est pas envoyé — l'endpoint
        /// CONTEXTUEL est donc impossible, et la recherche distante passe par
        /// l'ANNUAIRE (`AudienceUserSearching`).
        case composerDraft

        /// `nil` ⇒ aucune requête CONTEXTUELLE possible (cas `.composerDraft`).
        var remoteContext: (contextId: String, contextType: MentionContextType)? {
            switch self {
            case .conversation(let id): return (id, .conversation)
            case .post(let id): return (id, .post)
            case .composerDraft: return nil
            }
        }
    }

    // MARK: - Published State

    @Published public private(set) var suggestions: [MentionCandidate] = []
    @Published public private(set) var activeQuery: String? = nil
    @Published public private(set) var draftMentions: [String: MentionCandidate] = [:]

    /// **Une recherche est EN VOL.** Sans ce témoin, « aucune suggestion »
    /// couvre deux états qui n'ont pas la même réponse : « personne ne
    /// correspond » et « on n'a pas encore regardé ». Une bande qui les
    /// confond annonce « aucune personne trouvée » 300 ms avant d'avoir
    /// cherché, puis se dédit.
    @Published public private(set) var isResolving = false

    /// **LA règle de montage de la bande, écrite UNE fois.**
    ///
    /// On montre la bande dès qu'une requête `@` est active, SAUF pendant
    /// qu'une recherche est en vol et n'a encore rien rendu. Une bande vide
    /// n'est donc pas un silence : c'est la réponse « personne », que
    /// `ComposerMentionStrip` écrit en toutes lettres.
    public var showsSuggestions: Bool {
        activeQuery != nil && (!suggestions.isEmpty || !isResolving)
    }

    // MARK: - Private

    private var context: Context
    private let service: MentionServiceProviding
    private let directory: AudienceUserSearching
    private let contacts: MentionContactsProviding
    private let currentUserId: String?
    private let debounceNanoseconds: UInt64
    private var participants: () -> [MentionCandidate]
    /// Ce qu'une mention ferait dans la conversation (#14066, #14071), posé par
    /// l'hôte qui la connaît ; `nil` hors conversation (post, brouillon).
    private(set) var target: ConversationMentionTarget?
    /// Les « autres » rendus par la DERNIÈRE recherche distante. Ils restent
    /// affichés, refiltrés par la requête courante, pendant que la suivante
    /// est en vol — c'est ce qui affine sans clignoter.
    private var others: [MentionCandidate] = []
    /// La requête à laquelle `others` RÉPOND : servis tels quels pour elle,
    /// refiltrés pour une frappe plus récente (cf. `MentionSuggestionRule`).
    private var othersQuery: String?
    private var debounceTask: Task<Void, Never>?
    private var warmTask: Task<Void, Never>?
    /// `community:updated` et `community:deleted` (#24810) : la portée du salon
    /// ouvert suit la vie de sa communauté sans rouvrir le fil.
    private var communityLive: Set<AnyCancellable> = []

    public static let defaultDebounceNanoseconds: UInt64 = 300_000_000
    /// Même plafond que `MentionSuggestionsModel` (SDK), qui interroge le même
    /// annuaire : deux plafonds différents pour une même liste se seraient
    /// contredits à l'écran selon la surface qui pose la question.
    private static let directoryLimit = 20

    // MARK: - Init

    /// `participants` : les personnes du CONTEXTE (expéditeurs d'une
    /// conversation, auteur et commentateurs d'un post), servies APRÈS les
    /// contacts. `contacts` : le magasin des contacts, lu depuis le cache et
    /// réchauffé à la frappe du `@`.
    init(
        context: Context,
        participants: @escaping () -> [MentionCandidate] = { [] },
        service: MentionServiceProviding = MentionService.shared,
        directory: AudienceUserSearching = UserService.shared,
        contacts: MentionContactsProviding = MentionContactsStore.shared,
        currentUserId: String? = AuthManager.shared.currentUser?.id,
        debounceNanoseconds: UInt64 = MentionComposerController.defaultDebounceNanoseconds,
        communityUpdates: AnyPublisher<CommunityUpdatedEvent, Never> = CommunityUpdateChannel.live,
        communityDeletions: AnyPublisher<String, Never> = CommunityDeletedChannel.live
    ) {
        self.context = context
        self.participants = participants
        self.service = service
        self.directory = directory
        self.contacts = contacts
        self.currentUserId = currentUserId
        self.debounceNanoseconds = debounceNanoseconds
        communityUpdates
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in
                if event.isPrivate { self?.closeCommunity(event.communityId) } else { self?.reopenCommunity(event.communityId) }
            }
            .store(in: &communityLive)
        communityDeletions
            .receive(on: DispatchQueue.main)
            .sink { [weak self] communityId in self?.closeCommunity(communityId) }
            .store(in: &communityLive)
    }

    // MARK: - Public API

    /// Charge les contacts EN CACHE (sans réseau) avant la première frappe,
    /// pour que le `@` les serve à l'image près. À appeler au montage de l'hôte.
    public func primeContacts() async {
        _ = await contacts.loadCached()
        recompute()
    }

    /// Remplace les participants du contexte (auteur et commentateurs d'un
    /// post, dont la liste bouge). Une liste ouverte se recompose aussitôt.
    public func updateParticipants(_ list: [MentionCandidate]) {
        participants = { list }
        recompute()
    }

    /// **Borne la liste à ce qu'une mention ferait ICI** (#14071) : le type de
    /// la conversation (`direct`, `group`, `public`…) et, pour une directe, son
    /// interlocuteur. Une suggestion sans effet à l'envoi n'est pas affichée ;
    /// un type inconnu, ou un lecteur qui n'est pas membre, ne propose personne
    /// et n'interroge pas le réseau.
    ///
    /// `servedMembers` lit les participants ACTIFS servis de la conversation
    /// (cache d'abord), à la première frappe du `@` : ce sont les membres que la
    /// liste propose en local — et le lecteur parmi eux prouve son appartenance
    /// quand la ligne ouverte ne portait pas son rang.
    ///
    /// `cachedMembers` lit, au montage et sans réseau, la page des participants
    /// EN CACHE : fraîche, elle vaut les membres servis ; périmée, elle ne sert
    /// que l'ORDRE (MEMBRES d'abord), jamais la portée.
    ///
    /// `servedOpenness` lit, à la première frappe du `@`, l'ouverture de la
    /// communauté d'un salon dont la ligne ouverte ne la portait pas (#24604) :
    /// seul le détail la sert. Tant qu'elle n'est pas lue, la portée reste celle
    /// des membres.
    func scope(to target: ConversationMentionTarget, servedMembers: ServedMembersLoader? = nil,
               cachedMembers: CachedMembersReader? = nil, servedOpenness: ServedOpennessLoader? = nil) {
        let moved = target.conversationId != self.target?.conversationId
        if moved {
            servedOpenCommunity = nil
            opennessTask?.cancel()
            opennessLoading = nil
            liveOpenness = nil
            servedMemberIds = []
            servedMembersConversationId = nil
            staleMemberIds = []
            membersTask?.cancel()
            membersLoading = nil
            cachedTask?.cancel()
            hasReadCachedMembers = false
        }
        self.target = target
        self.servedMembersLoader = servedMembers
        self.servedOpennessLoader = servedOpenness
        recompute()
        if moved { readCachedMembers(cachedMembers) }
        if activeQuery != nil, !membersSettled { loadServedMembers() }
        if activeQuery != nil { loadServedOpenness() }
    }

    /// L'ouverture lue par `servedOpennessLoader` pour la conversation courante.
    private var servedOpenCommunity: Bool?
    private var servedOpennessLoader: ServedOpennessLoader?
    private var opennessTask: Task<Void, Never>?
    private var opennessLoading: String?

    /// Ce que le temps réel a dit de la communauté du salon (#24810) : fermée
    /// (`false`) ou à relire (`nil`). Il prime sur la conversation que l'hôte
    /// repasse, qui peut porter l'ouverture d'avant.
    private var liveOpenness: (communityId: String, open: Bool?)?

    /// L'ouverture dite par le temps réel, sinon celle que la ligne ouverte
    /// portait, sinon celle lue au détail.
    private var openCommunity: Bool? {
        if let live = liveOpenness, live.communityId == target?.communityId { return live.open ?? servedOpenCommunity }
        return target?.openCommunity ?? servedOpenCommunity
    }

    /// Seul un salon de communauté dont l'ouverture n'est pas encore connue la
    /// demande : une directe, un groupe hors communauté ou un invité, jamais.
    private func loadServedOpenness() {
        guard let loader = servedOpennessLoader, let target, let conversationId = target.conversationId,
              target.conversationType == "group", target.communityId != nil, openCommunity == nil,
              !target.isGuest, opennessLoading != conversationId else { return }
        opennessTask?.cancel()
        opennessLoading = conversationId
        opennessTask = Task { [weak self] in
            let open = await loader(conversationId)
            guard let self, !Task.isCancelled, self.target?.conversationId == conversationId else { return }
            self.opennessLoading = nil
            self.servedOpenCommunity = open
            self.recompute()
        }
    }

    /// La communauté du salon ouvert devient privée, est supprimée ou
    /// désactivée (#24810) : fermer est CERTAIN, la portée revient aux membres
    /// sans réseau. La passerelle reste seule juge à l'envoi.
    private func closeCommunity(_ communityId: String) {
        guard target?.communityId == communityId, openCommunity != false else { return }
        opennessTask?.cancel()
        opennessLoading = nil
        liveOpenness = (communityId, false)
        recompute()
    }

    /// Rouvrir ne l'est pas : seule la passerelle sait si la communauté est
    /// vivante. L'ouverture oubliée se relit au détail, tout de suite si un `@`
    /// est ouvert, sinon au prochain.
    private func reopenCommunity(_ communityId: String) {
        guard target?.communityId == communityId, openCommunity == false else { return }
        liveOpenness = (communityId, nil)
        servedOpenCommunity = nil
        if activeQuery != nil { loadServedOpenness() }
    }

    /// Les membres d'une page de participants PÉRIMÉE : ils rangent la rangée
    /// (loi 14), ils n'ouvrent aucune portée (#14071).
    private var staleMemberIds: Set<String> = []
    private var cachedTask: Task<Void, Never>?
    /// La page en cache a été lue (ou n'existe pas) pour la conversation courante.
    private(set) var hasReadCachedMembers = false

    private func readCachedMembers(_ reader: CachedMembersReader?) {
        guard let reader, let conversationId = target?.conversationId, target?.isGuest != true else { return }
        cachedTask = Task { [weak self] in
            let cached = await reader(conversationId)
            guard let self, !Task.isCancelled, self.target?.conversationId == conversationId else { return }
            self.hasReadCachedMembers = true
            guard let cached, self.servedMembersConversationId != conversationId else { return }
            if cached.isFresh {
                self.servedMemberIds = Set(cached.ids)
                self.servedMembersConversationId = conversationId
            } else {
                self.staleMemberIds = Set(cached.ids)
            }
            self.recompute()
            self.refreshResolving()
        }
    }

    /// Les participants actifs servis, lus par `servedMembersLoader`.
    private var servedMemberIds: Set<String> = []
    /// La conversation dont `servedMemberIds` a été lu ; `nil` tant qu'aucune
    /// lecture n'a abouti.
    private var servedMembersConversationId: String?
    /// Une recherche distante est en vol.
    private var remotePending = false
    private var servedMembersLoader: ServedMembersLoader?
    private var membersTask: Task<Void, Never>?
    /// La conversation dont les membres servis sont en cours de lecture : une
    /// repeinte du fil ne relance pas une lecture déjà en vol.
    private var membersLoading: String?

    /// Les membres que le fil SAIT actifs : soi, l'interlocuteur et les
    /// participants servis. Jamais les auteurs de l'historique, dont certains
    /// sont partis et seraient proposés puis ignorés à l'envoi — sauf pour un
    /// INVITÉ de lien, à qui la passerelle ne sert que ces auteurs (#10205).
    private var reach: MentionReach? {
        guard let target else { return nil }
        let guestAuthors = target.isGuest ? participants().map(\.id) : []
        let known = [target.interlocutorId, currentUserId].compactMap { $0 } + guestAuthors
        let member = target.isMember || currentUserId.map(servedMemberIds.contains) == true
        return MentionReach(conversationType: target.conversationType, openCommunity: openCommunity,
                            isMember: member, memberIds: Set(known).union(servedMemberIds))
    }

    /// Les membres que la rangée AFFICHÉE range d'abord (loi 14) : la portée
    /// — participants servis, interlocuteur, soi, auteurs servis à un invité —
    /// plus les membres d'une page périmée, qui ne servent qu'à l'ordre. Jamais
    /// les auteurs de l'historique, qu'une conversation publique laisse
    /// proposer. Gelé avec l'ordre pendant une revalidation.
    @Published public private(set) var memberIds: Set<String> = []

    private var rankMemberIds: Set<String> {
        (reach?.memberIds ?? []).union(staleMemberIds)
    }

    /// La frappe dont la rangée est affichée : tant qu'elle ne change pas, ce
    /// qui arrive en arrière-plan (membres revalidés, contacts réchauffés,
    /// serveur) s'ajoute sans déplacer une chip déjà affichée.
    private var shownQuery: String?

    /// **Les membres servis sont connus** : la rangée ne se trie qu'une fois,
    /// sans qu'un membre passe de CONTACTS à MEMBRES sous le doigt. Un hôte
    /// sans lecteur de membres, ou un invité (qui n'y a pas accès), n'attend
    /// rien.
    private var membersSettled: Bool {
        guard servedMembersLoader != nil, let conversationId = target?.conversationId,
              target?.isGuest != true else { return true }
        return servedMembersConversationId == conversationId
    }

    private func refreshResolving() {
        isResolving = remotePending || !membersSettled
    }

    /// Sans portée (type inconnu, non-membre), la passerelle refuserait la
    /// recherche ; un invité n'y a pas accès (`allowAnonymous: false`).
    private var mayAskTheNetwork: Bool {
        guard let reach else { return true }
        return reach.scope != nil && target?.isGuest != true
    }

    private func loadServedMembers() {
        guard let loader = servedMembersLoader, let conversationId = target?.conversationId,
              target?.isGuest != true, membersLoading != conversationId else { return }
        membersTask?.cancel()
        membersLoading = conversationId
        membersTask = Task { [weak self] in
            let ids = await loader(conversationId)
            guard let self, !Task.isCancelled, self.target?.conversationId == conversationId else { return }
            self.membersLoading = nil
            self.servedMemberIds = Set(ids)
            self.servedMembersConversationId = conversationId
            self.staleMemberIds = []
            self.recompute()
            self.refreshResolving()
        }
    }

    /// Change le contexte distant d'un hôte qui SURVIT à son sujet (la barre
    /// du lecteur de story passe d'une story à la suivante sans se démonter).
    /// Une liste ouverte sur l'ancien contexte se referme.
    public func retarget(_ newContext: Context) {
        guard newContext != context else { return }
        context = newContext
        clearSuggestions()
    }

    /// La frappe d'un hôte dont les participants BOUGENT (commentaires d'un
    /// post) : la liste du contexte est relue à chaque frappe, jamais figée à
    /// la construction.
    public func handleQuery(in text: String, participants list: [MentionCandidate]) {
        participants = { list }
        handleQuery(in: text)
    }

    /// Appelée à chaque changement de texte.
    public func handleQuery(in text: String) {
        guard let query = ComposerMentionQuery.trailingHandle(in: text) else {
            clearSuggestions()
            return
        }
        let opening = activeQuery == nil
        activeQuery = query
        debounceTask?.cancel()

        let stage = MentionLookupRule.stage(for: query, localMatchCount: localMatchCount(for: query))
        if stage != .remote { dropOthers() }
        recompute()
        if opening { warmContacts(); loadServedMembers(); loadServedOpenness() }

        guard stage == .remote, mayAskTheNetwork else {
            remotePending = false
            refreshResolving()
            return
        }
        scheduleRemoteLookup(query: query.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Clears active suggestion state (called when `@` is no longer present in text).
    public func clearSuggestions() {
        debounceTask?.cancel()
        debounceTask = nil
        warmTask?.cancel()
        warmTask = nil
        dropOthers()
        activeQuery = nil
        shownQuery = nil
        suggestions = []
        memberIds = []
        remotePending = false
        isResolving = false
    }

    /// Replaces the trailing `@query` in `text` with `@username ` and records the mention.
    /// Returns the updated text.
    @discardableResult
    public func insertMention(_ candidate: MentionCandidate, into text: String) -> String {
        let result = ComposerMentionQuery.replacingTrailingHandle(in: text, with: candidate.username)
        draftMentions[candidate.username] = candidate
        clearSuggestions()
        return result
    }

    /// Retient une mention écrite AILLEURS qu'au « @fragment » (le menu des
    /// membres les plus actifs l'insère au curseur, F5) : l'envoi la résout.
    public func noteMention(_ candidate: MentionCandidate) {
        draftMentions[candidate.username] = candidate
    }

    /// Clears all draft mention tracking (call after a successful send).
    public func clearDraft() {
        draftMentions = [:]
    }

    // MARK: - Private Helpers

    /// **Le `@` réchauffe le cache des contacts** s'il est vide ou périmé :
    /// ce qu'il sert d'abord est la mémoire ou le disque ; le réseau ne vient
    /// qu'ensuite, et un échec n'efface rien de ce qui est affiché.
    private func warmContacts() {
        warmTask?.cancel()
        warmTask = Task { [weak self] in
            guard let self else { return }
            if self.contacts.snapshot.isEmpty {
                _ = await self.contacts.loadCached()
                guard !Task.isCancelled else { return }
                self.recompute()
            }
            _ = await self.contacts.refreshIfNeeded()
            guard !Task.isCancelled else { return }
            self.recompute()
        }
    }

    /// **Une seule recherche distante, deux sources selon le contexte.** Une
    /// conversation ou un post interrogent `/mentions/suggestions` ; un
    /// brouillon, sans id serveur, interroge l'annuaire.
    private func scheduleRemoteLookup(query: String) {
        remotePending = true
        isResolving = true
        let debounce = debounceNanoseconds
        debounceTask = Task { [weak self] in
            guard let self else { return }
            do {
                try await Task.sleep(for: .nanoseconds(debounce))
                guard !Task.isCancelled else { return }
                let found = try await self.remoteCandidates(for: query)
                guard !Task.isCancelled else { return }
                self.others = found
                self.othersQuery = query
                self.recompute()
                self.remotePending = false
                self.refreshResolving()
            } catch is CancellationError {
                // Attendu : une frappe plus récente a déjà repris le témoin à
                // son compte — le remettre à `false` ici l'éteindrait pour la
                // recherche SUIVANTE, qui vient de commencer.
            } catch {
                guard !Task.isCancelled else { return }
                self.remotePending = false
                self.refreshResolving()
                Logger.messages.error("MentionComposerController: remote suggestions failed: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    private func remoteCandidates(for query: String) async throws -> [MentionCandidate] {
        guard let remote = context.remoteContext else {
            let found = try await directory.searchUsers(query: query, limit: Self.directoryLimit, offset: 0)
            return found.map {
                MentionCandidate(id: $0.id, username: $0.username,
                                 displayName: $0.displayName ?? $0.username, avatarURL: $0.avatar, ring: $0.avatarRing)
            }
        }
        let found = try await service.suggestions(
            contextId: remote.contextId, contextType: remote.contextType, query: query)
        return found.map {
            MentionCandidate(id: $0.id, username: $0.username,
                             displayName: $0.displayName ?? $0.username, avatarURL: $0.avatar, ring: $0.avatarRing)
        }
    }

    private func dropOthers() {
        others = []
        othersQuery = nil
    }

    private func localMatchCount(for query: String) -> Int {
        MentionSuggestionRule.localMatches(
            contacts: contacts.snapshot,
            participants: participants(),
            query: query,
            excludingUserId: currentUserId,
            reach: reach
        ).count
    }

    /// **Cache-first** : la rangée se rend aussitôt depuis le cache (contacts,
    /// participants, interlocuteur), sans attendre les membres servis. Pour une
    /// même frappe, l'ordre affiché est GELÉ (`MentionHeldOrder`).
    private func recompute() {
        guard let query = activeQuery else { return }
        let next = MentionSuggestionRule.ordered(
            contacts: contacts.snapshot,
            participants: participants(),
            others: others,
            othersQuery: othersQuery,
            query: query,
            excludingUserId: currentUserId,
            reach: reach
        )
        let held = MentionHeldOrder(
            shown: shownQuery == query ? suggestions : [], shownMembers: memberIds,
            next: next, nextMembers: rankMemberIds
        )
        shownQuery = query
        suggestions = held.suggestions
        memberIds = held.memberIds
    }
}

/// **Aucune chip ne saute sous le doigt.** Pour une frappe déjà affichée, les
/// chips restantes gardent leur place et leur section ; les nouvelles venues
/// s'ajoutent derrière, classées par la dernière connaissance des membres.
nonisolated struct MentionHeldOrder: Equatable {
    let suggestions: [MentionCandidate]
    let memberIds: Set<String>

    init(shown: [MentionCandidate], shownMembers: Set<String>,
         next: [MentionCandidate], nextMembers: Set<String>) {
        let latest = Dictionary(next.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let kept = shown.compactMap { latest[$0.id] }
        let keptIds = Set(kept.map(\.id))
        let added = next.filter { !keptIds.contains($0.id) }
        suggestions = kept + added
        memberIds = shownMembers.intersection(keptIds)
            .union(nextMembers.subtracting(keptIds))
    }
}
