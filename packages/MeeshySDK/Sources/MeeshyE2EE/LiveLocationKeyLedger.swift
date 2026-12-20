import Foundation
import os

/// L'auteur d'un partage : un APPAREIL d'un compte, dans une conversation. Tout s'indexe par lui (#24660, audit du
/// lot 3a) : libsignal ne lie pas un `distributionId` à son créateur, et tous les membres connaissent le `shareId` d'un
/// autre par sa carte. Indexer par l'un ou l'autre seul laisserait un membre écraser ou usurper le partage d'un autre.
public struct LiveLocationAuthor: Hashable, Sendable {
    public let conversationId: String
    public let userId: String
    public let deviceId: UInt32

    public init(conversationId: String, userId: String, deviceId: UInt32) {
        self.conversationId = conversationId
        self.userId = userId
        self.deviceId = deviceId
    }

    init(_ header: E2EELiveLocationHeader) {
        self.init(conversationId: header.conversationId, userId: header.authorUserId, deviceId: header.authorDeviceId)
    }
}

/// Le lien d'une clé d'époque : `(conversation, auteur, distributionId) → (shareId, époque)`, et la fenêtre figée du
/// partage. C'est par lui qu'un point déchiffré se juge.
public struct LiveLocationKeyBinding: Hashable, Sendable {
    public let author: LiveLocationAuthor
    public let distributionId: String
    public let shareId: String
    public let epoch: UInt32
    public let window: E2EELiveLocationWindow
}

public enum LiveLocationKeyRefusal: String, Equatable, Sendable {
    /// La clé sort du contrat (le lecteur l'aurait déjà refusée).
    case outsideContract
    /// Le `distributionId` répété en clair n'est pas celui de la distribution.
    case distributionMismatch
    /// Émise plus d'une tolérance d'horloge dans le futur de cet appareil.
    case fromTheFuture
    /// Le partage a pris fin depuis plus que la durée de garde d'une clé.
    case expired
    /// Le partage de CET auteur a été arrêté.
    case stopped
    /// La fenêtre diffère de celle figée à la première vue du partage.
    case windowChanged
    /// Une époque inférieure ou égale à la dernière liée sous un autre `distributionId` : rejeu ou retour en arrière.
    case staleEpoch
    /// Ce `distributionId` est déjà lié, pour cet auteur, à un autre partage ou une autre époque.
    case distributionRebound
    /// Cet auteur a déjà trop de partages vivants : la mémoire du registre est bornée.
    case tooManyShares
}

public enum LiveLocationKeyAdmission: Equatable, Sendable {
    case bound(LiveLocationKeyBinding)
    case refused(LiveLocationKeyRefusal)
}

public enum LiveLocationPointRefusal: String, Equatable, Sendable {
    case outsideContract
    /// Le lien sous lequel le point a été déchiffré n'est pas (ou plus) au registre : expiré, arrêté, évincé.
    case unboundDistribution
    /// La conversation, l'auteur ou le `shareId` du clair ne sont pas ceux du lien qui l'a déchiffré.
    case foreignBinding
    case stopped
    case windowChanged
    /// Un `seq` qui n'est pas strictement supérieur au dernier vu de ce partage.
    case staleSequence
    /// Un `sentAt` à plus d'une tolérance de l'horloge de cet appareil : un point du canal en direct n'est jamais différé.
    case clockSkew
}

public enum LiveLocationPointAdmission: Equatable, Sendable {
    case admitted(E2EELiveLocationPoint)
    case refused(LiveLocationPointRefusal)
}

/// Le verdict d'un point, et les distributions PLUS ANCIENNES de son partage que son admission vient de délier (#25000) :
/// un point admis sous une époque dit que l'auteur ne scelle plus sous les précédentes, leurs clés s'effacent du coffre.
public struct LiveLocationPointVerdict: Equatable, Sendable {
    public let admission: LiveLocationPointAdmission
    public let superseded: [String]

    static func refused(_ refusal: LiveLocationPointRefusal) -> LiveLocationPointVerdict {
        LiveLocationPointVerdict(admission: .refused(refusal), superseded: [])
    }
}

public enum LiveLocationStopAdmission: Equatable, Sendable {
    /// Le partage connu de cet auteur est arrêté : ses clés sont oubliées, ses points refusés.
    case stopped
    /// L'arrêt a devancé la clé : il est gardé, et la clé qui suivrait sera refusée.
    case stoppedBeforeSeen
    case outsideContract
}

/// LE REGISTRE des partages de position en direct reçus (#24660, lot 3b), en MÉMOIRE SEULEMENT : un relancement
/// l'efface, et les clés reçues avant sont perdues avec lui. Le persister est l'affaire de l'application (lot 4) —
/// la boîte des signaux ne relit PAS une clé déjà remise.
///
/// Les entrées viennent des lecteurs : une clé et un arrêt ADMIS par `E2EELiveLocationReader.openPairwise` (leur
/// en-tête est donc l'auteur que libsignal a authentifié), un point ADMIS par `openSealedPoint` sous l'auteur du lien.
///
/// Modèle de menace : serveur compromis (il rejoue, réordonne, retient, déclare un autre émetteur) et membre
/// malveillant de la conversation (il connaît le `shareId` et peut réutiliser le `distributionId` d'un autre).
public protocol LiveLocationKeyLedgerProviding: Sendable {
    /// Lie une clé d'époque à son partage, pour son auteur.
    func admitKey(_ key: E2EELiveLocationKey) -> LiveLocationKeyAdmission
    /// Le lien vivant d'une distribution de cet auteur : ce que le canal des points consulte avant `groupDecrypt`.
    func binding(of author: LiveLocationAuthor, distributionId: String) -> LiveLocationKeyBinding?
    /// Admet un point déchiffré sous `binding` : même conversation, même auteur, même partage, fenêtre figée,
    /// `seq` croissant, `sentAt` à l'heure de cet appareil. Admis, il délie les époques plus anciennes de son partage.
    func admit(_ point: E2EELiveLocationPoint, decryptedUnder binding: LiveLocationKeyBinding) -> LiveLocationPointVerdict
    /// Arrête le partage de l'auteur de l'arrêt, et seulement le sien.
    func admitStop(_ stop: E2EELiveLocationStop) -> LiveLocationStopAdmission
}

extension LiveLocationKeyLedgerProviding {
    /// Le seul verdict d'un point, sans les distributions qu'il délie.
    public func admitPoint(_ point: E2EELiveLocationPoint, decryptedUnder binding: LiveLocationKeyBinding) -> LiveLocationPointAdmission {
        admit(point, decryptedUnder: binding).admission
    }
}

public final class LiveLocationKeyLedger: LiveLocationKeyLedgerProviding {
    /// Les bornes de la mémoire, par auteur : un membre malveillant n'encombre que sa propre part.
    public struct Limits: Sendable {
        public let sharesPerAuthor: Int
        public let epochsPerShare: Int
        public let stopsPerAuthor: Int

        public init(
            sharesPerAuthor: Int = 8, epochsPerShare: Int = E2EELiveLocationEpochPolicy.receiverEpochsKept, stopsPerAuthor: Int = 32
        ) {
            self.sharesPerAuthor = sharesPerAuthor
            self.epochsPerShare = epochsPerShare
            self.stopsPerAuthor = stopsPerAuthor
        }
    }

    private let state: OSAllocatedUnfairLock<LiveLocationLedgerState>
    private let now: @Sendable () -> Date
    private let distributionMatches: @Sendable (E2EELiveLocationKey) -> Bool

    /// `now` : l'horloge LOCALE. `distributionMatches` : la confrontation du `distributionId` à la distribution
    /// désérialisée (`E2EELiveLocationDistribution.carries` par défaut).
    public init(
        limits: Limits = Limits(),
        now: @escaping @Sendable () -> Date = { Date() },
        distributionMatches: @escaping @Sendable (E2EELiveLocationKey) -> Bool = { E2EELiveLocationDistribution.carries($0) }
    ) {
        self.state = OSAllocatedUnfairLock(initialState: LiveLocationLedgerState(limits: limits))
        self.now = now
        self.distributionMatches = distributionMatches
    }

    public func admitKey(_ key: E2EELiveLocationKey) -> LiveLocationKeyAdmission {
        guard key.holdsContract else { return .refused(.outsideContract) }
        guard distributionMatches(key) else { return .refused(.distributionMismatch) }
        let at = milliseconds()
        return state.withLock { $0.admit(key, at: at) }
    }

    public func binding(of author: LiveLocationAuthor, distributionId: String) -> LiveLocationKeyBinding? {
        let at = milliseconds()
        return state.withLock { $0.binding(of: author, distributionId: distributionId, at: at) }
    }

    public func admit(_ point: E2EELiveLocationPoint, decryptedUnder binding: LiveLocationKeyBinding) -> LiveLocationPointVerdict {
        guard point.holdsContract else { return .refused(.outsideContract) }
        guard LiveLocationAuthor(point.header) == binding.author, point.shareId == binding.shareId else {
            return .refused(.foreignBinding)
        }
        let at = milliseconds()
        return state.withLock { $0.admit(point, under: binding, at: at) }
    }

    public func admitStop(_ stop: E2EELiveLocationStop) -> LiveLocationStopAdmission {
        guard stop.holdsContract else { return .outsideContract }
        let at = milliseconds()
        return state.withLock { $0.admit(stop, at: at) }
    }

    private func milliseconds() -> Int64 {
        Int64((now().timeIntervalSince1970 * 1000).rounded())
    }
}

/// L'état du registre, toujours lu et écrit sous le verrou.
struct LiveLocationLedgerState: Sendable {
    private struct ShareKey: Hashable, Sendable {
        let author: LiveLocationAuthor
        let shareId: String
    }

    private struct BindingKey: Hashable, Sendable {
        let author: LiveLocationAuthor
        let distributionId: String
    }

    private struct Share: Sendable {
        /// Figée à la première vue du partage.
        let window: E2EELiveLocationWindow
        var lastEpoch: UInt32
        var lastSeq: Int64?
        /// Les distributions liées, de la plus ancienne à la plus récente.
        var distributions: [String]
    }

    private let limits: LiveLocationKeyLedger.Limits
    private var shares: [ShareKey: Share] = [:]
    private var bindings: [BindingKey: LiveLocationKeyBinding] = [:]
    /// Les partages arrêtés, et l'instant jusqu'où leur arrêt se garde.
    private var stops: [ShareKey: Int64] = [:]

    init(limits: LiveLocationKeyLedger.Limits) {
        self.limits = limits
    }

    private static let tolerance = E2EELiveLocationContract.clockToleranceMs
    private static let retention = E2EELiveLocationContract.keyRetentionMs

    mutating func admit(_ key: E2EELiveLocationKey, at now: Int64) -> LiveLocationKeyAdmission {
        prune(at: now)
        guard key.header.sentAt <= now + Self.tolerance else { return .refused(.fromTheFuture) }
        guard now <= key.window.expiresAt + Self.retention else { return .refused(.expired) }
        let author = LiveLocationAuthor(key.header)
        let shareKey = ShareKey(author: author, shareId: key.shareId)
        let bindingKey = BindingKey(author: author, distributionId: key.distributionId)
        let candidate = LiveLocationKeyBinding(
            author: author, distributionId: key.distributionId, shareId: key.shareId, epoch: key.epoch, window: key.window
        )
        guard stops[shareKey] == nil else { return .refused(.stopped) }
        if let bound = bindings[bindingKey] { return bound == candidate ? .bound(bound) : .refused(.distributionRebound) }
        guard let share = shares[shareKey] else { return open(shareKey, with: candidate) }
        guard share.window == key.window else { return .refused(.windowChanged) }
        guard key.epoch > share.lastEpoch else { return .refused(.staleEpoch) }
        rotate(shareKey, share, to: candidate)
        return .bound(candidate)
    }

    func binding(of author: LiveLocationAuthor, distributionId: String, at now: Int64) -> LiveLocationKeyBinding? {
        guard let bound = bindings[BindingKey(author: author, distributionId: distributionId)],
              now <= bound.window.expiresAt + Self.retention else { return nil }
        return bound
    }

    mutating func admit(_ point: E2EELiveLocationPoint, under binding: LiveLocationKeyBinding, at now: Int64) -> LiveLocationPointVerdict {
        prune(at: now)
        let shareKey = ShareKey(author: binding.author, shareId: binding.shareId)
        guard stops[shareKey] == nil else { return .refused(.stopped) }
        guard bindings[BindingKey(author: binding.author, distributionId: binding.distributionId)] == binding,
              var share = shares[shareKey],
              let position = share.distributions.firstIndex(of: binding.distributionId) else { return .refused(.unboundDistribution) }
        guard point.window == share.window else { return .refused(.windowChanged) }
        guard abs(now - point.header.sentAt) <= Self.tolerance else { return .refused(.clockSkew) }
        guard share.lastSeq.map({ point.seq > $0 }) ?? true else { return .refused(.staleSequence) }
        share.lastSeq = point.seq
        let superseded = Array(share.distributions[..<position])
        unbind(superseded, of: binding.author)
        share.distributions.removeFirst(superseded.count)
        shares[shareKey] = share
        return LiveLocationPointVerdict(admission: .admitted(point), superseded: superseded)
    }

    mutating func admit(_ stop: E2EELiveLocationStop, at now: Int64) -> LiveLocationStopAdmission {
        prune(at: now)
        let shareKey = ShareKey(author: LiveLocationAuthor(stop.header), shareId: stop.shareId)
        let known = shares[shareKey]
        let until = known.map { $0.window.expiresAt + Self.retention }
            ?? now + E2EELiveLocationContract.maxWindowMs + Self.retention + Self.tolerance
        forget(shareKey)
        stops[shareKey] = max(stops[shareKey] ?? until, until)
        boundStops(of: shareKey.author)
        return known == nil ? .stoppedBeforeSeen : .stopped
    }

    // MARK: - Tenue

    private mutating func open(_ shareKey: ShareKey, with binding: LiveLocationKeyBinding) -> LiveLocationKeyAdmission {
        let live = shares.keys.filter { $0.author == shareKey.author }.count
        guard live < limits.sharesPerAuthor else { return .refused(.tooManyShares) }
        shares[shareKey] = Share(window: binding.window, lastEpoch: binding.epoch, lastSeq: nil, distributions: [binding.distributionId])
        bindings[BindingKey(author: binding.author, distributionId: binding.distributionId)] = binding
        return .bound(binding)
    }

    /// Une époque de plus. Les plus anciennes restent liées jusqu'au premier point admis sous une plus récente (#25000) ;
    /// au-delà de `epochsPerShare`, celles du milieu s'oublient d'abord (`E2EELiveLocationEpochPolicy.evictedOnOverflow`).
    private mutating func rotate(_ shareKey: ShareKey, _ share: Share, to binding: LiveLocationKeyBinding) {
        var share = share
        share.lastEpoch = binding.epoch
        let evicted = E2EELiveLocationEpochPolicy.evictedOnOverflow(share.distributions, room: max(limits.epochsPerShare, 1) - 1)
        unbind(evicted, of: shareKey.author)
        share.distributions = share.distributions.filter { !evicted.contains($0) } + [binding.distributionId]
        shares[shareKey] = share
        bindings[BindingKey(author: binding.author, distributionId: binding.distributionId)] = binding
    }

    private mutating func unbind(_ distributions: [String], of author: LiveLocationAuthor) {
        for distributionId in distributions {
            bindings[BindingKey(author: author, distributionId: distributionId)] = nil
        }
    }

    private mutating func forget(_ shareKey: ShareKey) {
        unbind(shares[shareKey]?.distributions ?? [], of: shareKey.author)
        shares[shareKey] = nil
    }

    /// Une clé se garde jusqu'à la fin de son partage plus la durée de garde ; un arrêt, jusqu'à son terme.
    private mutating func prune(at now: Int64) {
        let ended = Array(shares.filter { now > $0.value.window.expiresAt + Self.retention }.keys)
        for shareKey in ended {
            forget(shareKey)
        }
        stops = stops.filter { now <= $0.value }
    }

    private mutating func boundStops(of author: LiveLocationAuthor) {
        let own = stops.filter { $0.key.author == author }.sorted { $0.value < $1.value }
        for entry in own.prefix(max(own.count - limits.stopsPerAuthor, 0)) {
            stops[entry.key] = nil
        }
    }
}
