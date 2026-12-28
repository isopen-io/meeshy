import Foundation
import Combine
import MeeshySDK

/// Groupe les impressions d'une surface et garantit qu'aucune n'est perdue.
///
/// Une impression est comptée par APPARITION à l'écran : contrairement à
/// l'ancienne déduplication de session, une occurrence perdue ne se rattrape
/// pas à la prochaine apparition — elle est simplement absente du compteur.
/// Or les lots vivaient dans un `Task` local à chaque vue, et disparaissaient
/// dans trois cas : sortie d'écran (`FeedView.onDisappear` annulait même le
/// task explicitement), passage en arrière-plan, fermeture de l'app.
///
/// Trois filets, du plus fréquent au plus rare :
/// 1. `flushNow()` à la sortie d'écran (appelé par la vue),
/// 2. l'app qui quitte le premier plan : la file d'audience fait partir toutes
///    les surfaces dans un seul lot (`AudienceEventsQueue`),
/// 3. persistance des occurrences en attente à chaque `record`, rejouées au
///    lancement suivant — le seul filet qui couvre une app tuée dans la
///    fenêtre de groupement ou pendant l'envoi : le lot EN VOL reste écrit
///    jusqu'à son verdict, et rejoue sous les mêmes identifiants.
///
/// ## Aucune impression n'a sa requête (#26654)
///
/// Cette file GARDE les impressions ; elle ne les envoie pas. Le lot du compte
/// les prend quand il part (`AudienceLotCompanion`), avec les vues et les
/// durées : balayer un réel coûte une requête, son impression comprise. Quand
/// rien d'autre ne part, une fenêtre fixe déclenche ce lot. Elle s'ouvre à la
/// première impression et ne se réarme pas : réarmée à chaque carte, elle
/// n'envoyait rien tant que le défilement durait. Un lot qui a tout pris la
/// ferme : l'impression suivante a droit à une fenêtre entière.
///
/// Une carte encore à l'écran garde son impression jusqu'à sa sortie : la
/// passerelle n'écrit sa mesure de visibilité qu'une fois, et un lot parti une
/// seconde après son apparition la figerait à « pas vue ».
///
/// L'`OfflineQueue` n'est délibérément PAS utilisée : elle rejoue avec un
/// `clientMutationId` que le gateway déduplique, ce qui écraserait justement
/// les occurrences répétées qu'on cherche à préserver.
/// Chaque occurrence porte son enveloppe (#10500) dès son `record` : un
/// `eventId` que la passerelle déduplique et l'heure de l'apparition. Elle
/// voyage dans la file persistée, donc une tentative 2, 3… renvoie les mêmes
/// identifiants, et un lot rejoué après une panne n'est pas recompté.
/// `ObservableObject` uniquement pour pouvoir être tenu par un `@StateObject`
/// (durée de vie alignée sur la vue). Aucune propriété `@Published` : le
/// comptage de portée ne doit jamais provoquer de re-render.
@MainActor
final class ImpressionBatcher: ObservableObject, AudienceLotCompanion {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    /// outbox-11 — préfixe partagé des clés de persistance (une par surface).
    static let storageKeyPrefix = "meeshy.impressions.pending."

    private let source: String
    /// #10483 — OÙ le contenu est apparu. Tout lot part par la porte unique
    /// `POST /social/events`, avec ou sans surface (clé absente du fil) ;
    /// présente, la file a sa propre clé : deux surfaces d'une même source ne
    /// s'écrasent plus.
    private let surface: ReachSurface?
    private let audience: any AudienceEventsRecording
    private let window: Duration
    private let defaults: UserDefaults
    /// Le compte sous lequel une impression est VUE. La file appartient à ce
    /// compte, sur le disque comme en mémoire : une impression du compte A ne
    /// part jamais sous le JWT du compte B, même pour les files partagées
    /// (`SharedImpressionBatchers`) qui survivent à la déconnexion.
    private let accountId: @MainActor () -> String?
    private let clock: @MainActor () -> Date
    /// #10501 — de quelle page vient une carte, et combien elle a été vue.
    private let listings: ListingContextProviding
    private let viewability: ListingViewabilityTracking

    private var pending: [PendingImpression] = []
    /// Confiées à un lot parti, encore écrites sur le disque.
    private var outgoing: [PendingImpression] = []
    private var pendingAccount: String?
    /// Plafond de la file : une longue panne (hors ligne, 5xx, 429, session
    /// expirée) la faisait grossir sans fin, et chaque carte apparue réencodait
    /// tout le tableau dans `UserDefaults` sur le fil principal. Au-delà, les
    /// plus anciennes impressions sont abandonnées (même règle que
    /// `ContentOpenReporter.pendingCap`).
    static let pendingCap = 500
    private var windowTask: Task<Void, Never>?

    init(
        source: String,
        surface: ReachSurface? = nil,
        audience: (any AudienceEventsRecording)? = nil,
        window: Duration = .seconds(10),
        defaults: UserDefaults = .standard,
        accountId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        clock: @escaping @MainActor () -> Date = { Date() },
        listings: ListingContextProviding = ListingContextLedger.shared,
        viewability: ListingViewabilityTracking? = nil
    ) {
        self.source = source
        self.surface = surface
        self.audience = audience ?? AudienceEventsQueue.shared
        self.window = window
        self.defaults = defaults
        self.accountId = accountId
        self.clock = clock
        self.listings = listings
        self.viewability = viewability ?? ListingViewabilityTracker(surface: surface.map(SocialSurface.init))
        let account = accountId()
        self.pendingAccount = account
        self.pending = Self.restore(
            from: defaults,
            key: Self.storageKey(source: source, surface: surface, accountId: account)
        )
        self.audience.carry(self)
        // Rejeu de ce qu'une session tuée a laissé en attente. Sans ce
        // déclenchement, le lot ne repartait qu'à la faveur d'une NOUVELLE
        // apparition — donc jamais si la surface n'affiche plus rien.
        if !pending.isEmpty { openWindow() }
    }

    /// Le post `postId` vient d'apparaître à l'écran.
    func record(_ postId: String) {
        _ = enqueue(postId, listing: nil)
    }

    /// #10501 — la carte de `postId` vient d'apparaître au rang `position` de
    /// CE listing. L'impression part comme toute autre (chaque listing
    /// compte) ; elle porte en plus son rang, la page qui a servi l'élément et
    /// sa source de classement, et la mesure de visibilité de la carte s'ouvre
    /// sous son `eventId`.
    func recordListed(_ postId: String, position: Int?, isVideo: Bool) -> String? {
        let listing = listings.listing(on: surface, postId: postId, position: position)
        guard let eventId = enqueue(postId, listing: listing) else { return nil }
        viewability.begin(ListedCell(
            eventId: eventId,
            target: SocialTarget(kind: surface == .reels ? .reel : .post, id: postId),
            listing: listing,
            isVideo: isVideo
        ))
        return eventId
    }

    func noteVisible(fraction: Double, of eventId: String) {
        viewability.note(fraction: fraction, of: eventId)
    }

    /// La carte quitte l'écran : sa mesure se clôt (`visibility/measured`,
    /// reliée par `impressionEventId`), et l'impression encore en file la garde
    /// — elle peut partir.
    func noteGone(_ eventId: String) {
        guard let measured = viewability.end(eventId) else { return }
        guard let index = pending.firstIndex(where: { $0.stamp.eventId == eventId }) else { return }
        pending[index] = pending[index].measured(measured)
        persist()
        openWindow()
    }

    private func enqueue(_ postId: String, listing: SocialListing?) -> String? {
        // Une publication encore dans la file n'a qu'un cmid (#15123).
        guard !postId.isEmpty, !PendingPublicationMarker.isPending(postId: postId) else { return nil }
        RecentDisplayCaptureSource.shared.noteDisplayed(postId: postId, source: source, surface: surface)
        adoptCurrentAccount()
        let impression = PendingImpression(postId: postId, stamp: .minted(at: clock()), listing: listing)
        pending = Array((pending + [impression]).suffix(Self.pendingCap))
        persist()
        openWindow()
        return impression.stamp.eventId
    }

    /// Envoie immédiatement ce qui est en attente, cartes encore à l'écran
    /// comprises. À appeler quand la surface disparaît — sans quoi le lot en
    /// cours de groupement est perdu.
    func flushNow() async {
        closeWindow()
        releaseOnScreen()
        guard !pending.isEmpty else { return }
        await audience.flushNow()
    }

    // MARK: - Le lot du compte (#26654)

    var hasReadyEvents: Bool { pending.contains { isReady($0) } }

    func board(atMost room: Int) -> AudienceCargo {
        adoptCurrentAccount()
        let boarding = Array(pending.filter { isReady($0) }.prefix(max(0, room)))
        let owner = pendingAccount
        if !boarding.isEmpty {
            // Retirées AVANT l'envoi pour qu'aucune ne parte dans deux lots ;
            // réinsérées en tête si le lot n'arrive pas.
            let boarded = Set(boarding.map(\.stamp.eventId))
            pending.removeAll { boarded.contains($0.stamp.eventId) }
            outgoing += boarding
            if !hasReadyEvents { closeWindow() }
        }
        return AudienceCargo(
            events: boarding.map { stampedEvent($0) },
            takeBack: { self.keepForRetry(boarding, owner: owner) },
            settle: { self.forget(boarding, owner: owner) }
        )
    }

    /// Chaque carte encore à l'écran prend la mesure faite jusque-là : elle
    /// partira avec, et sa sortie d'écran émettra la mesure finale.
    func releaseOnScreen() {
        adoptCurrentAccount()
        let released = pending.map { impression in
            guard impression.visibility == nil,
                  let measured = viewability.visibility(of: impression.stamp.eventId) else { return impression }
            return impression.measured(measured)
        }
        guard released != pending else { return }
        pending = released
        persist()
    }

    // MARK: - Interne

    /// Ouvre la fenêtre d'envoi si aucune n'est ouverte. À son terme, toutes les
    /// cartes sont peut-être encore à l'écran : elle se ferme alors sans rien
    /// demander, et la première qui sort en ouvre une autre.
    private func openWindow() {
        guard windowTask == nil else { return }
        windowTask = Task { [weak self] in
            guard let self else { return }
            guard await cancellableSleep(for: self.window), !Task.isCancelled else { return }
            self.windowTask = nil
            guard self.hasReadyEvents else { return }
            await self.audience.flushNow()
        }
    }

    private func closeWindow() {
        windowTask?.cancel()
        windowTask = nil
    }

    /// Prête : sa carte a été mesurée, ou n'est pas (ou plus) suivie.
    private func isReady(_ impression: PendingImpression) -> Bool {
        impression.visibility != nil || viewability.visibility(of: impression.stamp.eventId) == nil
    }

    private func stampedEvent(_ impression: PendingImpression) -> StampedSocialEvent {
        StampedSocialEvent(event: .impression(
            postId: impression.postId, source: source, surface: surface,
            listing: impression.listing, visibility: impression.visibility
        ), stamp: impression.stamp)
    }

    /// Un échec revient dans la file de SON compte — si le compte a changé
    /// pendant l'envoi, sur le disque de celui-ci, pas dans la file courante.
    private func keepForRetry(_ impressions: [PendingImpression], owner: String?) {
        guard owner == pendingAccount else {
            return rewriteQueue(of: owner) { impressions + $0.without(impressions) }
        }
        outgoing = outgoing.without(impressions)
        pending = Array((impressions + pending).suffix(Self.pendingCap))
        persist()
    }

    /// Le lot a son verdict : ce qu'il portait quitte le disque de SON compte.
    /// Rien d'autre n'y est réécrit : une surface rouverte y tient déjà les siennes.
    private func forget(_ impressions: [PendingImpression], owner: String?) {
        outgoing = outgoing.without(impressions)
        rewriteQueue(of: owner) { $0.without(impressions) }
    }

    private func rewriteQueue(of owner: String?, _ change: ([PendingImpression]) -> [PendingImpression]) {
        let key = Self.storageKey(source: source, surface: surface, accountId: owner)
        Self.store(Array(change(Self.restore(from: defaults, key: key)).suffix(Self.pendingCap)), in: defaults, key: key)
    }

    /// La clé d'une surface prolonge celle de sa source : une file sans
    /// surface garde la clé qu'elle avait avant #10483.
    static func storageKey(source: String, surface: ReachSurface?) -> String {
        storageKeyPrefix + source + (surface.map { ".\($0.rawValue)" } ?? "")
    }

    /// La clé d'une file appartient à un compte ; sans compte, la clé historique.
    static func storageKey(source: String, surface: ReachSurface?, accountId: String?) -> String {
        storageKey(source: source, surface: surface) + (accountId.map { "@\($0)" } ?? "")
    }

    /// Le compte a changé depuis la dernière écriture : la file en mémoire
    /// appartient à l'autre compte (elle reste sur SON disque, ou a été purgée
    /// à sa déconnexion) et cède la place à celle du compte courant.
    private func adoptCurrentAccount() {
        let account = accountId()
        guard account != pendingAccount else { return }
        pendingAccount = account
        outgoing = []
        pending = Self.restore(from: defaults, key: currentStorageKey)
    }

    private var currentStorageKey: String {
        Self.storageKey(source: source, surface: surface, accountId: pendingAccount)
    }

    private func persist() {
        Self.store(Array((outgoing + pending).suffix(Self.pendingCap)), in: defaults, key: currentStorageKey)
    }

    // MARK: - Format persisté (#10500)

    /// Lit une file. L'ancien format (`[String]`, des identifiants seuls) est
    /// relu sans perte — chaque occurrence reçoit un `eventId` neuf et une
    /// heure inconnue, que la passerelle date à réception — puis RÉÉCRIT
    /// aussitôt dans le nouveau : les tentatives suivantes réutilisent ainsi
    /// le même `eventId`.
    static func restore(from defaults: UserDefaults, key: String) -> [PendingImpression] {
        if let data = defaults.data(forKey: key) {
            return (try? JSONDecoder().decode([PendingImpression].self, from: data)) ?? []
        }
        guard let legacy = defaults.stringArray(forKey: key) else { return [] }
        let migrated = legacy.filter { !$0.isEmpty }.map { PendingImpression(postId: $0, stamp: .minted(at: nil)) }
        store(migrated, in: defaults, key: key)
        return migrated
    }

    static func store(_ impressions: [PendingImpression], in defaults: UserDefaults, key: String) {
        guard !impressions.isEmpty, let data = try? JSONEncoder().encode(impressions) else {
            defaults.removeObject(forKey: key)
            return
        }
        defaults.set(data, forKey: key)
    }

    /// Les occurrences en attente, enveloppes comprises.
    var pendingImpressions: [PendingImpression] { pending }

    // MARK: - Logout purge (outbox-11)

    /// Les lots d'impressions persistés (UserDefaults standard, clés sans
    /// userId) sont rejoués dès l'init de chaque surface : sans purge au
    /// logout, les impressions du compte A partent sous le token du compte B.
    static func purgeAllPendingImpressions(in defaults: UserDefaults = .standard) {
        defaults.dictionaryRepresentation().keys
            .filter { $0.hasPrefix(storageKeyPrefix) }
            .forEach { defaults.removeObject(forKey: $0) }
    }
}

nonisolated private extension [PendingImpression] {
    func without(_ others: [PendingImpression]) -> [PendingImpression] {
        let ids = Set(others.map(\.stamp.eventId))
        return filter { !ids.contains($0.stamp.eventId) }
    }
}

/// Une apparition en attente : le post, l'enveloppe posée quand il est
/// apparu (#10500), et — pour une carte de listing (#10501) — son contexte
/// de listing et sa visibilité une fois mesurée.
nonisolated struct PendingImpression: Codable, Equatable {
    let postId: String
    let stamp: SocialEventStamp
    let listing: SocialListing?
    let visibility: SocialVisibility?

    private enum CodingKeys: String, CodingKey {
        case postId, listing, visibility
    }

    init(postId: String, stamp: SocialEventStamp, listing: SocialListing? = nil, visibility: SocialVisibility? = nil) {
        self.postId = postId
        self.stamp = stamp
        self.listing = listing
        self.visibility = visibility
    }

    /// La même apparition, sa mesure close.
    func measured(_ visibility: SocialVisibility) -> PendingImpression {
        PendingImpression(postId: postId, stamp: stamp, listing: listing, visibility: visibility)
    }

    /// À plat : `{ postId, eventId, occurredAt, listing?, visibility? }`.
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(postId, forKey: .postId)
        try container.encodeIfPresent(listing, forKey: .listing)
        try container.encodeIfPresent(visibility, forKey: .visibility)
        try stamp.encode(to: encoder)
    }

    /// Une file écrite avant #10501 se relit sans contexte ni mesure.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.postId = try container.decode(String.self, forKey: .postId)
        self.stamp = (try? SocialEventStamp(from: decoder)) ?? .minted(at: nil)
        self.listing = (try? container.decodeIfPresent(SocialListing.self, forKey: .listing)) ?? nil
        self.visibility = (try? container.decodeIfPresent(SocialVisibility.self, forKey: .visibility)) ?? nil
    }
}
