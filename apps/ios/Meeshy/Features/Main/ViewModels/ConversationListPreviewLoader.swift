import Combine
import Foundation
import os
import MeeshyE2EE
import MeeshySDK

/// Ce que l'aperçu lit du cache local : les messages GRDB d'une conversation
/// et les traductions déjà connues de ces messages. Couture de test du
/// chargeur, qui ne touche jamais `CacheCoordinator` en direct.
@MainActor
protocol ConversationPreviewCacheProviding {
    func messages(for conversationId: String) async -> CacheResult<[Message]>
    func translations(for messageIds: [String]) async -> [String: [MessageTranslation]]
}

struct LiveConversationPreviewCache: ConversationPreviewCacheProviding {
    func messages(for conversationId: String) async -> CacheResult<[Message]> {
        await CacheCoordinator.shared.messages.load(for: conversationId)
    }

    func translations(for messageIds: [String]) async -> [String: [MessageTranslation]] {
        let cached = await CacheCoordinator.shared.cachedTranslations(for: messageIds)
        return cached.mapValues { MessageTranslationMerge.translations(from: $0) }
    }
}

/// Les quatre états que l'aperçu sait DIRE : il charge, il montre, il n'a
/// rien (CONSTATÉ par le serveur), ou il n'a rien pu lire — un échec réseau
/// sur une ligne froide ne prouve pas qu'une conversation est vide.
enum ConversationPreviewPhase: Equatable {
    case loading
    case loaded
    case empty
    case unavailable
    /// La conversation est verrouillée par PIN : aucun message ne se lit.
    case sealed
}

/// Les derniers messages servis, leurs traductions, et celle que le Prisme du
/// lecteur élit pour chacun (`servedTranslation`, `nil` ⇒ l'original).
struct ConversationPreviewSnapshot {
    let messages: [Message]
    let translations: [String: [MessageTranslation]]
    let served: [String: MessageTranslation]
    /// Les messages arrivés EN CLAIR dans une conversation chiffrée
    /// (`EndToEndPlaintextLaw`, #11380) : marqués, et sans traduction.
    var unencrypted: Set<String> = []

    func isUnencrypted(_ messageId: String) -> Bool {
        unencrypted.contains(messageId)
    }

    func servedTranslation(for messageId: String) -> MessageTranslation? {
        served[messageId]
    }

    func servedLanguage(for messageId: String) -> String? {
        served[messageId]?.targetLanguage
    }

    func servedText(for message: Message) -> String {
        served[message.id]?.translatedContent ?? message.content
    }

    /// `nil` : aucun de ces messages n'y est, même cité.
    func without(_ messageIds: Set<String>) -> ConversationPreviewSnapshot? {
        let isConcerned = messages.contains { messageIds.contains($0.id) || messageIds.contains($0.replyTo?.messageId ?? "") }
        guard isConcerned else { return nil }
        return ConversationPreviewSnapshot(
            messages: DepartedMessageCaches.without(messageIds, in: messages),
            translations: translations.filter { !messageIds.contains($0.key) },
            served: served.filter { !messageIds.contains($0.key) },
            unencrypted: unencrypted.subtracting(messageIds)
        )
    }
}

/// L'empreinte d'un aperçu : assez pour qu'un message MODIFIÉ, supprimé ou
/// servi dans une autre langue ré-évalue la rangée, quand le nombre de
/// messages, seul comparé jusque-là, ne bouge pas.
struct ConversationPreviewFingerprint: Equatable {
    struct Entry: Equatable {
        let id: String
        let updatedAt: Date
        let editedAt: Date?
        let deletedAt: Date?
        let servedLanguage: String?
        /// Un message chiffré qui passe de scellé à déchiffré change la rangée.
        let isSealed: Bool
        let isUnencrypted: Bool
    }

    let phase: ConversationPreviewPhase
    let entries: [Entry]

    init(state: ConversationListPreviewLoader.PreviewState) {
        phase = state.phase
        entries = state.snapshot.map { snapshot in
            snapshot.messages.map { message in
                Entry(
                    id: message.id,
                    updatedAt: message.updatedAt,
                    editedAt: message.editedAt,
                    deletedAt: message.deletedAt,
                    servedLanguage: snapshot.servedLanguage(for: message.id),
                    isSealed: message.isEncrypted && message.content.isEmpty,
                    isUnencrypted: snapshot.isUnencrypted(message.id)
                )
            }
        } ?? []
    }
}

/// Les cinq derniers messages d'une conversation, lus pour l'aperçu d'appui
/// long — cache GRDB d'abord, réseau ensuite (#11212).
///
/// PUBLIÉ, mais seule la sous-vue FEUILLE de l'aperçu l'observe : la liste le
/// tient par référence sans s'y abonner (un `ObservableObject` imbriqué ne
/// remonte rien à son hôte), donc un aperçu qui se charge ne ré-évalue aucune
/// rangée.
@MainActor
final class ConversationListPreviewLoader: ObservableObject {
    nonisolated deinit {}

    enum PreviewState {
        case loading
        case loaded(ConversationPreviewSnapshot)
        case empty
        case unavailable
        case sealed

        var phase: ConversationPreviewPhase {
            switch self {
            case .loading: return .loading
            case .loaded: return .loaded
            case .empty: return .empty
            case .unavailable: return .unavailable
            case .sealed: return .sealed
            }
        }

        var snapshot: ConversationPreviewSnapshot? {
            guard case .loaded(let snapshot) = self else { return nil }
            return snapshot
        }

        var messages: [Message] { snapshot?.messages ?? [] }
    }

    /// Pourquoi on charge, et donc jusqu'où on va.
    enum LoadIntent {
        /// Rangée visible : le cache seul, jamais le réseau — l'aperçu natif
        /// est déjà prêt quand l'appui long le présente.
        case prefetch
        /// Une fois par conversation : cache, puis réseau si le cache manque
        /// ou a vieilli (SWR). Déjà servi ⇒ rien.
        case ensure
        /// L'aperçu s'ouvre : ce qui est servi reste à l'écran et le réseau
        /// revalide EN SILENCE, à chaque ouverture — un message modifié
        /// apparaît à la réouverture.
        case open

        /// Jusqu'où le chargement va : un chargement en vol qui va au moins
        /// aussi loin sert celui qui l'attend.
        fileprivate var reach: Int {
            switch self {
            case .prefetch: return 0
            case .ensure: return 1
            case .open: return 2
            }
        }
    }

    /// Assez de messages pour remplir la grande carte de l'aperçu d'appui long (#17242).
    static let previewLimit = 12

    /// D'où vient ce qui est servi. Le réseau ne recule jamais devant le
    /// cache (le chargeur n'écrit pas dans `CacheCoordinator.messages`, qui
    /// garde donc une version plus ancienne), et seul un cache FRAIS ou le
    /// réseau dispensent `.ensure` de revalider.
    private enum Provenance {
        case staleCache
        case freshCache
        case network
    }

    @Published private(set) var states: [String: PreviewState] = [:]
    /// Le chargement en vol, par conversation. Une OUVERTURE qui le trouve
    /// l'attend puis revalide : un préchargement en cours ne la fait jamais
    /// tomber (l'aperçu ouvert garderait sinon ce que le cache avait).
    private var inFlight: [String: InFlight] = [:]
    private var provenance: [String: Provenance] = [:]
    /// Avance à chaque purge : un chargement lancé avant ne publie plus rien.
    private var generation = 0
    private var lockObservation: AnyCancellable?
    private var sessionObservation: AnyCancellable?
    private var accountObservation: AnyCancellable?
    /// Le régime de chiffrement de chaque conversation chargée — celui que la
    /// liste sert, fusionné avec celui que l'appareil retient : la loi du clair
    /// (#11380) le lit à chaque publication. Purgé avec le compte.
    private var regimes: [String: EndToEndRegime] = [:]
    private let regimeMemory: any EndToEndRegimeMemoryProviding

    /// Les chargeurs vivants, que la déconnexion purge tous (`purgeAllLive`).
    private static let live = NSHashTable<ConversationListPreviewLoader>.weakObjects()

    private struct InFlight {
        let token: UUID
        let intent: LoadIntent
        let task: Task<Void, Never>
    }
    private let messageService: MessageServiceProviding
    private let cache: ConversationPreviewCacheProviding
    private let readerPrism: (String) -> [String]
    private let isLocked: @MainActor (String) -> Bool
    /// La SEULE source de clair d'un message chiffré (#3707), celle que le fil
    /// lit aussi : la base scellée où libsignal a rangé ce que CET appareil a
    /// ouvert ou écrit. L'aperçu ne déchiffre rien lui-même et ne tient aucune
    /// clé : il lit, et n'en montre jamais plus que le fil.
    private let endToEnd: any EndToEndMessagingProviding
    /// Posé par la purge de déconnexion : rien ne s'écrit tant qu'aucun
    /// lecteur ne s'est (re)connecté, même un chargement qui attendait.
    private var isSignedOut = false
    /// Le dernier lecteur admis : c'est lui qui sort à la prochaine purge.
    private var lastReaderId: String?
    /// Le dernier compte CONNECTÉ, retenu au fil de la session : la sortie
    /// efface `currentUser` avant la purge, qui ne peut donc pas le lire.
    private var lastSignedInUserId: String?
    /// Les comptes SORTIS à la dernière purge (#12766) : un chargement qui lit
    /// encore leur identifiant ne rouvre pas le chargeur. Seule une connexion
    /// neuve (`sessionsDidBegin`) les réadmet.
    private var signedOutReaders: Set<String> = []

    init(
        messageService: MessageServiceProviding,
        cache: ConversationPreviewCacheProviding = LiveConversationPreviewCache(),
        readerPrism: @escaping (String) -> [String] = {
            ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message, in: $0)
        },
        isLocked: @escaping @MainActor (String) -> Bool = { ConversationLockManager.shared.hidesContent(of: $0) },
        endToEnd: any EndToEndMessagingProviding = EndToEndMessagingRuntime.shared,
        locksDidChange: AnyPublisher<Void, Never> = NotificationCenter.default
            .publisher(for: .conversationContentLocksDidChange)
            .receive(on: DispatchQueue.main)
            .map { _ in () }
            .eraseToAnyPublisher(),
        regimeMemory: any EndToEndRegimeMemoryProviding = EndToEndRegimeMemory.shared,
        sessionsDidBegin: AnyPublisher<Void, Never>? = nil,
        signedInUsers: AnyPublisher<MeeshyUser?, Never>? = nil
    ) {
        self.messageService = messageService
        self.regimeMemory = regimeMemory
        self.cache = cache
        self.readerPrism = readerPrism
        self.isLocked = isLocked
        self.endToEnd = endToEnd
        lockObservation = locksDidChange.sink { [weak self] _ in self?.dropLockedConversations() }
        sessionObservation = (sessionsDidBegin ?? Self.authenticatedSessions())
            .sink { [weak self] _ in self?.signedOutReaders = [] }
        accountObservation = (signedInUsers ?? AuthManager.shared.currentUserPublisher)
            .compactMap { $0?.id }
            .filter { !$0.isEmpty }
            .sink { [weak self] in self?.lastSignedInUserId = $0 }
        Self.live.add(self)
    }

    /// Chaque connexion : le passage de `isAuthenticated` à vrai.
    private static func authenticatedSessions() -> AnyPublisher<Void, Never> {
        AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .filter { $0 }
            .receive(on: DispatchQueue.main)
            .map { _ in () }
            .eraseToAnyPublisher()
    }

    // MARK: - Purge (#11232)

    /// Le compte sort : aucun clair, aucune provenance, aucun chargement en vol
    /// ne survit, et le compte sorti — le dernier connecté, et le dernier
    /// lecteur admis — ne rouvre pas le chargeur (#12766).
    func purge() {
        generation += 1
        isSignedOut = true
        signedOutReaders = Set([lastSignedInUserId, lastReaderId].compactMap { $0 })
        lastReaderId = nil
        lastSignedInUserId = nil
        inFlight.values.forEach { $0.task.cancel() }
        inFlight = [:]
        states = [:]
        provenance = [:]
        regimes = [:]
    }

    /// Appelé en TÊTE du puits de déconnexion de `DependencyContainer`, avant
    /// toute purge attendue : aucun chargement ne publie pendant qu'elles courent.
    static func purgeAllLive() {
        live.allObjects.forEach { $0.purge() }
    }

    /// Au bout de sa durée de vie, un message quitte aussi l'aperçu déjà chargé
    /// (#26334). Vidé, l'aperçu se relit : d'autres messages le précèdent peut-être.
    func withdraw(_ messageIds: Set<String>) {
        for (conversationId, state) in states {
            guard let snapshot = state.snapshot, let left = snapshot.without(messageIds) else { continue }
            states[conversationId] = left.messages.isEmpty ? nil : .loaded(left)
            if left.messages.isEmpty { provenance[conversationId] = nil }
        }
    }

    static func withdrawFromAllLive(_ messageIds: Set<String>) {
        live.allObjects.forEach { $0.withdraw(messageIds) }
    }

    /// Un verrou posé ne se contente pas de MASQUER (`state(for:)`) : le clair
    /// déjà servi quitte la mémoire.
    func dropLockedConversations() {
        guard states.keys.contains(where: { isLocked($0) }) || provenance.keys.contains(where: { isLocked($0) }) else { return }
        states = states.filter { !isLocked($0.key) }
        provenance = provenance.filter { !isLocked($0.key) }
    }

    /// Une conversation jamais chargée se lit `.loading` : l'aperçu n'affirme
    /// jamais « Aucun message » avant de l'avoir constaté.
    /// Une conversation verrouillée se lit `.sealed`, quoi que le chargeur ait
    /// déjà servi : le verrou posé APRÈS un chargement ne laisse rien lisible.
    func state(for conversationId: String) -> PreviewState {
        guard !isLocked(conversationId) else { return .sealed }
        return states[conversationId] ?? .loading
    }

    func fingerprint(for conversationId: String) -> ConversationPreviewFingerprint {
        ConversationPreviewFingerprint(state: state(for: conversationId))
    }

    /// Projection héritée (menu < iOS 26, témoins du VM) : les messages servis.
    var messages: [String: [Message]] {
        states.filter { !isLocked($0.key) }.compactMapValues { $0.snapshot?.messages }
    }

    func load(
        for conversationId: String,
        intent: LoadIntent,
        regime: EndToEndRegime = .serverReadable,
        currentUserId: @escaping @MainActor @Sendable () -> String = { "" }
    ) async {
        guard mayResume(readerUserId: currentUserId()) else { return }
        regimes[conversationId] = regimeMemory.resolve(conversationId: conversationId, served: regime)
        guard !isLocked(conversationId) else {
            states[conversationId] = nil
            provenance[conversationId] = nil
            return
        }
        while let running = inFlight[conversationId] {
            await running.task.value
            guard running.intent.reach < intent.reach, !isSignedOut else { return }
        }
        guard !isSettled(conversationId, for: intent) else { return }
        let token = UUID()
        let request = Request(conversationId: conversationId, intent: intent, generation: generation)
        // Le chargement se RETIRE lui-même du registre avant de rendre la
        // main : celui qui l'attendait relit donc un registre déjà à jour,
        // quel que soit l'ordre dans lequel les deux continuations reprennent.
        let task = Task { [weak self] in
            guard let self else { return }
            await self.perform(request, currentUserId: currentUserId)
            if self.inFlight[conversationId]?.token == token { self.inFlight[conversationId] = nil }
        }
        inFlight[conversationId] = InFlight(token: token, intent: intent, task: task)
        await task.value
    }

    /// Ce qu'un chargement sait de sa demande : la conversation, jusqu'où il
    /// va, et la génération qui l'a lancé.
    private struct Request {
        let conversationId: String
        let intent: LoadIntent
        let generation: Int
    }

    /// Le chargement peut-il encore écrire ? Ni purgé depuis, ni déconnecté, ni verrouillé.
    private func mayWrite(_ request: Request) -> Bool {
        request.generation == generation && !isSignedOut && !isLocked(request.conversationId)
    }

    /// Après une purge, seul un lecteur connu rouvre le chargeur : un appel
    /// sans lecteur (session close) ne republie rien, ni un appel qui lit
    /// encore l'identifiant du compte sorti (#12766).
    private func mayResume(readerUserId: String) -> Bool {
        guard isSignedOut else {
            if !readerUserId.isEmpty { lastReaderId = readerUserId }
            return true
        }
        guard !readerUserId.isEmpty, !signedOutReaders.contains(readerUserId) else { return false }
        isSignedOut = false
        signedOutReaders = []
        lastReaderId = readerUserId
        return true
    }

    private func perform(_ request: Request, currentUserId: @escaping @MainActor @Sendable () -> String) async {
        let conversationId = request.conversationId
        let cached = await cache.messages(for: conversationId)
        // Verrouillée PENDANT la lecture du cache (#11387) : rien de lu ne se
        // publie, et le réseau ne revalide pas.
        guard mayWrite(request) else { return }
        // Le clair déjà servi recouvre la même version relue du cache : une
        // réouverture ne re-scelle rien.
        let known = plaintextOnDevice(conversationId, sources: [])
        var plaintextSources = Self.carrying(known, onto: Self.cachedMessages(in: cached) ?? [])
        if !plaintextSources.isEmpty, provenance[conversationId] != .network {
            let translations = await cache.translations(for: plaintextSources.map(\.id))
            guard mayWrite(request) else { return }
            publish(plaintextSources, translations: translations, for: conversationId)
            provenance[conversationId] = Self.isFresh(cached) ? .freshCache : .staleCache
            // Cache-first : le cache est DÉJÀ servi ; le clair que l'appareil a
            // ouvert remplace ensuite ses placeholders scellés, sans spinner.
            if let opened = await openedOnDevice(plaintextSources, for: request, account: currentUserId()) {
                publish(opened, translations: translations, for: conversationId)
                plaintextSources = opened
            }
        }
        guard mayWrite(request), Self.needsNetwork(intent: request.intent, cached: cached) else { return }
        if states[conversationId]?.snapshot == nil, states[conversationId]?.phase != .empty {
            states[conversationId] = .loading
        }
        await refresh(request, plaintextSources: plaintextSources, currentUserId: currentUserId)
    }

    // MARK: - Clair ouvert sur l'appareil (#11232, #3707)

    /// Les messages, ceux qui attendaient leur clair remplacés par celui que
    /// CET appareil a ouvert ou écrit, posé par la règle du fil
    /// (`EndToEndThreadPlaintexts`) : seulement à SA place — conversation,
    /// auteur authentifié par libsignal, identifiant client. Une flamme
    /// « après lecture » reçue n'est même pas demandée : la liste ne la livre
    /// pas. `nil` : rien de neuf, tout reste scellé (fail-closed). Le clair ne
    /// quitte pas ce chargeur : ni cache, ni réseau, ni journal.
    private func openedOnDevice(_ messages: [Message], for request: Request, account: String) async -> [Message]? {
        let keys = EndToEndThreadPlaintexts.lookupKeys(of: messages.filter { !Self.holdsBurnOnRead($0) })
        guard !keys.isEmpty, !account.isEmpty, mayWrite(request) else { return nil }
        let entries = await endToEnd.plaintexts(for: keys, as: account)
        guard mayWrite(request) else { return nil }
        return Self.adopting(entries, into: messages, conversationId: request.conversationId)
    }

    /// Le clair que la base scellée rend, posé par la règle du fil, jamais sur
    /// une flamme « après lecture » reçue. Un message qui se déclare en clair
    /// dans une conversation chiffrée (#11380) n'est jamais blanchi par une
    /// provenance : `EndToEndThreadPlaintexts` n'ouvre que ce qui est chiffré.
    /// `nil` quand aucun message n'a gagné de clair.
    static func adopting(
        _ entries: [String: E2EEPlaintextEntry],
        into messages: [Message],
        conversationId: String
    ) -> [Message]? {
        var opened = messages
        EndToEndThreadPlaintexts.apply(entries, to: &opened, conversationId: conversationId)
        let kept = zip(messages, opened).map { Self.holdsBurnOnRead($0.0) ? $0.0 : $0.1 }
        let gained = zip(messages, kept).contains { !Self.isReadableOnDevice($0.0) && Self.isReadableOnDevice($0.1) }
        return gained ? kept : nil
    }

    // MARK: - Lois pures

    /// Un message chiffré se lit en clair dans l'aperçu si sa PROVENANCE
    /// couvre le texte qu'il porte (#11382) : c'est cet appareil qui l'a
    /// déchiffré, et personne ne l'a réécrit depuis — le moteur de
    /// synchronisation peut réécrire le cache depuis le REST (le
    /// cryptogramme), et le serveur forger un texte qui n'en a pas la forme.
    /// Jamais deviné à la forme du texte. Un message qui se DÉCLARE en clair
    /// (`isEncrypted == false`) dans une conversation chiffrée est jugé par
    /// `EndToEndPlaintextLaw` (#11380), la loi que le fil lit aussi : signalé,
    /// pas scellé, tant que #11404 n'a pas mesuré les envois en clair légitimes.
    static func isReadableOnDevice(_ message: Message) -> Bool {
        message.isEncrypted && message.isContentDecryptedOnDevice
    }

    /// L'aperçu tel que le lecteur le lit : un message chiffré que sa
    /// provenance ne prouve pas déchiffré sur l'appareil n'emporte que son
    /// drapeau (jamais le cryptogramme comme texte), aucun message chiffré
    /// n'emporte de traduction, aucun message de l'ère chiffrée d'une
    /// conversation non plus — le serveur ne le lit pas, donc il ne le traduit
    /// pas (#11380) —, et chaque message sert la
    /// traduction que `ReaderPrism` élit — `nil` ⇒ l'original, jamais
    /// `translations.first`. Une trace et un avis de capture restent au fil (#26335) ;
    /// un message au bout de sa durée de vie n'y est plus (#26334).
    static func snapshot(
        messages: [Message],
        translations: [String: [MessageTranslation]],
        prism: [String],
        regime: EndToEndRegime = .serverReadable,
        now: Date = Date()
    ) -> ConversationPreviewSnapshot {
        let sealed = shown(messages, at: now).map { Self.isReadableOnDevice($0) && !Self.holdsBurnOnRead($0) ? $0 : Self.sealedForPreview($0) }
        let unencrypted = Set(sealed.filter { EndToEndPlaintextLaw.standing(of: $0, in: regime).isUnencrypted }.map(\.id))
        let wireWithheld = Set(sealed.filter { !regime.admitsWireTranslations(of: $0) }.map(\.id))
        let withheldIds = Set(sealed.filter { $0.isEncrypted || Self.holdsBurnOnRead($0) }.map(\.id))
            .union(unencrypted)
            .union(wireWithheld)
        let readable = translations.filter { !withheldIds.contains($0.key) }
        let served = sealed.reduce(into: [String: MessageTranslation]()) { served, message in
            guard let candidates = readable[message.id],
                  let elected = Self.servedTranslation(of: message, among: candidates, prism: prism) else { return }
            served[message.id] = elected
        }
        return ConversationPreviewSnapshot(messages: sealed, translations: readable, served: served, unencrypted: unencrypted)
    }

    /// **Une flamme « après lecture » reçue ne se lit pas dans la liste.** La
    /// liste n'est pas une lecture : l'ouvrir au fil la consomme, l'aperçu la
    /// livrerait répétable, sans jamais déclencher la combustion (même loi que
    /// l'appui long d'un message, qui ne montre ni ne consomme ce qui brûle).
    /// Les vues uniques, les supprimés et les échus se disent d'eux-mêmes dans
    /// la bulle (`BubbleContent.Kind`) ; la flamme à durée se lit comme le fil.
    static func holdsBurnOnRead(_ message: Message) -> Bool {
        !message.isMe && message.exitOffer.nature == .afterReadFlame
    }

    private static func sealedForPreview(_ message: Message) -> Message {
        guard message.isEncrypted || holdsBurnOnRead(message) else { return message }
        var sealed = message
        sealed.content = ""
        if holdsBurnOnRead(message) { sealed.attachments = [] }
        return sealed
    }

    private static func servedTranslation(
        of message: Message, among candidates: [MessageTranslation], prism: [String]
    ) -> MessageTranslation? {
        PrismTranslationResolver.resolve(
            originalLanguage: message.originalLanguage,
            candidates: candidates.map { PrismCandidate(language: $0.targetLanguage, value: $0) },
            preferredLanguages: prism,
            isServable: { !$0.translatedContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        )?.value
    }

    private static func isFresh(_ result: CacheResult<[Message]>) -> Bool {
        guard case .fresh = result else { return false }
        return true
    }

    private static func cachedMessages(in result: CacheResult<[Message]>) -> [Message]? {
        switch result {
        case .fresh(let data, _), .stale(let data, _):
            return data.isEmpty ? nil : Array(shown(data, at: Date()).suffix(previewLimit))
        case .expired, .empty:
            return nil
        }
    }

    private static func shown(_ messages: [Message], at now: Date) -> [Message] {
        messages.filter { !$0.staysInTheThread && !$0.hasLeftWithItsLifetime(at: now) }
    }

    private static func needsNetwork(intent: LoadIntent, cached: CacheResult<[Message]>) -> Bool {
        switch (intent, cached) {
        case (.prefetch, _): return false
        case (.open, _): return true
        case (.ensure, .fresh(let data, _)): return data.isEmpty
        case (.ensure, .stale), (.ensure, .expired), (.ensure, .empty): return true
        }
    }

    // MARK: - État

    /// `.prefetch` s'arrête dès que quelque chose est servi ; `.ensure`, dès
    /// que ce qui est servi est À JOUR (cache frais ou réseau) — un cache
    /// périmé servi par un préchargement se revalide encore.
    private func isSettled(_ conversationId: String, for intent: LoadIntent) -> Bool {
        switch intent {
        case .open: return false
        case .prefetch: return provenance[conversationId] != nil
        case .ensure: return provenance[conversationId].map { $0 != .staleCache } ?? false
        }
    }

    private func publish(
        _ messages: [Message],
        translations: [String: [MessageTranslation]],
        for conversationId: String
    ) {
        guard !isLocked(conversationId) else { return }
        let snapshot = Self.snapshot(
            messages: messages, translations: translations, prism: readerPrism(conversationId),
            regime: regimes[conversationId] ?? regimeMemory.resolve(conversationId: conversationId, served: .serverReadable)
        )
        states[conversationId] = snapshot.messages.isEmpty ? .empty : .loaded(snapshot)
    }

    /// Les messages chiffrés dont l'appareil a DÉJÀ le clair : le REST ne
    /// rend que leur cryptogramme, et le revalider ne doit pas effacer ce que
    /// le lecteur lisait. Le clair est celui d'une VERSION — d'où le message
    /// entier, pas son seul texte.
    private func plaintextOnDevice(_ conversationId: String, sources: [Message]) -> [String: Message] {
        let served = states[conversationId]?.snapshot?.messages ?? []
        return (sources + served)
            .filter { !$0.content.isEmpty && Self.isReadableOnDevice($0) }
            .reduce(into: [String: Message]()) { known, message in known[message.id] = message }
    }

    /// Le clair connu ne recouvre le cryptogramme REST que pour la MÊME
    /// version du message : modifié (nouveau cryptogramme) ou supprimé depuis
    /// le déchiffrement, il reste scellé. Fail-closed.
    static func isSameVersion(_ known: Message, as rest: Message) -> Bool {
        guard known.deletedAt == nil, rest.deletedAt == nil else { return false }
        return isSameInstant(known.editedAt, rest.editedAt)
    }

    /// Le clair connu recouvre le cryptogramme AVEC sa provenance, pour la
    /// même version et le même auteur annoncé seulement : la revalidation
    /// suivante le reconnaît encore, et un serveur qui réattribue le message
    /// le retrouve scellé.
    static func carrying(_ known: [String: Message], onto messages: [Message]) -> [Message] {
        messages.map { message in
            guard message.isEncrypted, !message.isContentDecryptedOnDevice,
                  let clear = known[message.id], isSameVersion(clear, as: message),
                  EndToEndThreadPlaintexts.announcedAuthor(of: clear) == EndToEndThreadPlaintexts.announcedAuthor(of: message)
            else { return message }
            var carried = message
            carried.carryDecryptedContent(from: clear)
            return carried
        }
    }

    private static func isSameInstant(_ lhs: Date?, _ rhs: Date?) -> Bool {
        switch (lhs, rhs) {
        case (nil, nil): return true
        case let (lhs?, rhs?): return abs(lhs.timeIntervalSince(rhs)) < 0.001
        default: return false
        }
    }

    private func refresh(
        _ request: Request,
        plaintextSources: [Message],
        currentUserId: @MainActor @Sendable () -> String
    ) async {
        let conversationId = request.conversationId
        let onDevice = plaintextOnDevice(conversationId, sources: plaintextSources)
        do {
            let response = try await messageService.list(
                conversationId: conversationId, offset: 0, limit: Self.previewLimit,
                includeReplies: false, includeTranslations: true
            )
            guard mayWrite(request) else { return }
            let userId = currentUserId()
            let username = AuthManager.shared.currentUser?.username
            let prism = readerPrism(conversationId)
            let ordered = Array(response.data.reversed())
            let decoded = ordered.map { api -> Message in
                var message = api.toMessage(currentUserId: userId, currentUsername: username, preferredLanguages: prism)
                message.editedAt = api.editedAt
                return message
            }
            // Le clair connu recouvre le cryptogramme AVEC sa provenance : la
            // revalidation suivante le reconnaît encore.
            let carried = Self.carrying(onDevice, onto: decoded)
            let opened = await openedOnDevice(carried, for: request, account: userId)
            guard mayWrite(request) else { return }
            let messages = opened ?? carried
            let translations = ordered.reduce(into: [String: [MessageTranslation]]()) { map, api in
                let readable = (api.translations ?? []).filter { $0.isEncrypted != true }
                guard !readable.isEmpty else { return }
                map[api.id] = MessageTranslationMerge.translations(from: readable, originalLanguage: api.originalLanguage)
            }
            publish(messages, translations: translations, for: conversationId)
            provenance[conversationId] = .network
        } catch {
            Logger.messages.warning("[ConversationList] previewMessages fetch failed for \(conversationId, privacy: .public): \(error.localizedDescription, privacy: .public)")
            guard mayWrite(request), states[conversationId]?.phase == .loading else { return }
            states[conversationId] = .unavailable
        }
    }
}
