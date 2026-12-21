import Foundation

/// Ce que le client SAIT d'une personne, appris d'une charge qui la servait (#23237) : son nom, son avatar et son
/// contour équipé. Une surface qui n'a qu'un identifiant (une notification, une épingle de carte) s'en sert au lieu
/// d'attendre que le serveur renvoie la personne entière.
public struct KnownPerson: Codable, Hashable, Sendable {
    public let id: String
    public let name: String?
    public let username: String?
    public let avatarURL: String?
    /// Le contour équipé tel que la dernière charge l'a servi ; `nil` : aucun contour.
    public let ring: ServedProfileDecorItem?
    /// La version de l'identité servie (#23242) : l'empreinte du pseudo, du nom, de l'avatar et du contour du compte.
    /// `nil` : la charge ne la portait pas (ancien serveur, entrée écrite avant les versions).
    public let identityVersion: String?

    public init(id: String, name: String?, username: String?, avatarURL: String?, ring: ServedProfileDecorItem?,
                identityVersion: String? = nil) {
        self.id = id
        self.name = name
        self.username = username
        self.avatarURL = avatarURL
        self.ring = ring
        self.identityVersion = identityVersion
    }

    /// Une nouvelle observation sur une ancienne. Deux versions connues et DIFFÉRENTES : l'identité a changé, la
    /// nouvelle observation remplace l'ancienne entière, et un contour retiré se propage (#23242). Sinon, ce qu'elle
    /// ne porte pas garde ce qu'on connaissait : un modèle décodé ne distingue pas « servi sans contour » de « non
    /// servi », donc une absence sans version n'efface jamais un contour connu.
    func merged(over previous: KnownPerson?) -> KnownPerson {
        if let identityVersion, let previousVersion = previous?.identityVersion, identityVersion != previousVersion {
            return self
        }
        return KnownPerson(id: id, name: name ?? previous?.name, username: username ?? previous?.username,
                           avatarURL: avatarURL ?? previous?.avatarURL, ring: ring ?? previous?.ring,
                           identityVersion: identityVersion ?? previous?.identityVersion)
    }
}

/// Un modèle décodé qui porte des personnes avec leur contour servi : la charge qui l'a apporté alimente le cache des
/// personnes sans qu'aucun écran ait à le faire.
public protocol KnownPeopleCarrying {
    var knownPeople: [KnownPerson] { get }
}

/// LE cache des personnes du client (#23237) : une table bornée, lue sans attente par les surfaces, persistée
/// chiffrée et hors sauvegarde pour servir dès le démarrage à froid. Il est vidé avec le compte
/// (`CacheCoordinator.reset`).
public final class KnownPeopleCache: Sendable {
    public static let shared = KnownPeopleCache(fileURL: KnownPeopleCache.defaultFileURL, encryption: DatabaseEncryption.shared)

    public static let defaultCapacity = 4_000

    private static let saveDelay: Duration = .seconds(2)

    static var defaultFileURL: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("known-people.bin")
    }

    private struct Entry: Sendable {
        var person: KnownPerson
        var seen: Int64
    }

    private struct Table: Sendable {
        var people: [String: Entry] = [:]
        var clock: Int64 = 0
        var saveScheduled = false
        let capacity: Int

        mutating func store(_ person: KnownPerson) {
            clock += 1
            people[person.id] = Entry(person: person.merged(over: people[person.id]?.person), seen: clock)
            evictIfFull()
        }

        /// Les personnes lues sur le disque passent APRÈS celles déjà apprises : elles sont plus anciennes.
        mutating func restore(_ stored: [KnownPerson]) {
            for (rank, person) in stored.enumerated() where people[person.id] == nil {
                people[person.id] = Entry(person: person, seen: Int64(rank - stored.count))
            }
            evictIfFull()
        }

        /// Un tri par débordement, pas par écriture : la table redescend d'un dixième sous sa capacité.
        private mutating func evictIfFull() {
            guard people.count > capacity else { return }
            let keep = capacity - capacity / 10
            let oldest = people.sorted { $0.value.seen < $1.value.seen }.prefix(people.count - keep)
            for (id, _) in oldest { people.removeValue(forKey: id) }
        }

        var snapshot: [KnownPerson] { people.values.sorted { $0.seen < $1.seen }.map(\.person) }
    }

    private let table: Locked<Table>
    private let fileURL: URL?
    private let encryption: (any DatabaseEncryptionProviding)?
    private let queue = DispatchQueue(label: "me.meeshy.known-people", qos: .utility)

    /// La lecture du disque se fait hors du fil appelant : une surface lue avant qu'elle finisse voit la personne
    /// comme inconnue, jamais une attente.
    init(fileURL: URL?, encryption: (any DatabaseEncryptionProviding)? = nil, capacity: Int = KnownPeopleCache.defaultCapacity) {
        self.fileURL = fileURL
        self.encryption = encryption
        self.table = Locked(Table(capacity: max(1, capacity)))
        guard fileURL != nil else { return }
        queue.async { [weak self] in
            guard let self else { return }
            let stored = self.read()
            self.table.mutate { $0.restore(stored) }
        }
    }

    // MARK: - Lecture

    public func person(for userId: String) -> KnownPerson? {
        table.read { $0.people[userId]?.person }
    }
    public func ring(for userId: String) -> ServedProfileDecorItem? {
        person(for: userId)?.ring
    }

    /// Les identifiants dont l'identité est à demander (#23242) : inconnus, connus sans version, ou connus sous une
    /// autre version que celle servie. Une fois chacun, dans l'ordre de la demande.
    public func idsNeedingIdentity(_ refs: [IdentityRef]) -> [String] {
        let needed = table.read { state in
            refs.filter { ref in state.people[ref.id]?.person.identityVersion != ref.identityVersion }.map(\.id)
        }
        var seen = Set<String>()
        return needed.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// Le contour qu'une surface dessine : celui que sa charge a servi, sinon celui que le client connaît déjà.
    public func ring(for userId: String, served: ServedProfileDecorItem?) -> ServedProfileDecorItem? {
        served ?? ring(for: userId)
    }

    // MARK: - Écriture

    public func remember(_ people: [KnownPerson]) {
        let kept = people.filter { !$0.id.isEmpty }
        guard !kept.isEmpty else { return }
        let shouldSchedule = table.mutate { state -> Bool in
            for person in kept { state.store(person) }
            guard !state.saveScheduled else { return false }
            state.saveScheduled = true
            return true
        }
        guard shouldSchedule, fileURL != nil else { return }
        Task(priority: .utility) { [weak self] in
            do { try await Task.sleep(for: Self.saveDelay) } catch { return }
            self?.queue.async { self?.writeNow() }
        }
    }

    public func remember(_ carriers: [some KnownPeopleCarrying]) {
        remember(carriers.flatMap(\.knownPeople))
    }

    /// Écrit tout de suite ce que la table sait (arrière-plan, tests).
    public func flush() {
        queue.sync { writeNow() }
    }

    /// Attend la fin de la lecture du disque (tests).
    func waitUntilRestored() {
        queue.sync {}
    }

    public func clear() {
        queue.sync {
            table.mutate { $0.people.removeAll() }
            if let fileURL { try? FileManager.default.removeItem(at: fileURL) }
        }
    }

    // MARK: - Disque

    private func writeNow() {
        let snapshot = table.mutate { state -> [KnownPerson] in
            state.saveScheduled = false
            return state.snapshot
        }
        guard let fileURL else { return }
        guard !snapshot.isEmpty else { try? FileManager.default.removeItem(at: fileURL); return }
        guard let plain = try? JSONEncoder().encode(snapshot), let data = sealed(plain) else { return }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard (try? data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil else { return }
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var url = fileURL
        try? url.setResourceValues(excluded)
    }

    /// Chiffré quand le cache a une clé ; un échec de chiffrement n'écrit rien, jamais le clair.
    private func sealed(_ plain: Data) -> Data? {
        guard let encryption else { return plain }
        return encryption.encrypt(plain)
    }

    private func read() -> [KnownPerson] {
        guard let fileURL, let data = try? Data(contentsOf: fileURL) else { return [] }
        guard let plain = encryption == nil ? data : encryption?.decrypt(data) else { return [] }
        return (try? JSONDecoder().decode([KnownPerson].self, from: plain)) ?? []
    }
}
