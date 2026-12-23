import Combine
import Foundation

// MARK: - Les contrats servis des packs d'apparence, sur l'appareil (#16264)

/// Où lire les octets d'un fichier de pack : sans attendre (le disque seul), ou en
/// allant les chercher. `ContentAddressedStore` en production, un double en test.
public protocol PackContractBytesReading: Sendable {
    func storedData(for file: PackAssetFile) -> Data?
    func data(for file: PackAssetFile) async throws -> Data
}

extension ContentAddressedStore: PackContractBytesReading {}

/// **Les contrats `<sha16>.json` des packs d'apparence NON embarqués** — fonds, bannières,
/// contours et cadres de bannière. Les lectures sont SYNCHRONES et ne touchent jamais le
/// réseau : la mémoire, puis le disque vérifié ; un contrat absent rend `nil` (on peint sans
/// lui, jamais une erreur). Les chargements sont explicites (`load`, `prepare`).
public protocol ServedAppearanceProviding: AnyObject, Sendable {
    /// Le contrat d'une adresse, s'il est sur l'appareil ; vérifié contre son empreinte.
    func contract(src: String) -> ServedAppearanceContract?
    /// La dernière adresse de contrat connue d'un pack — gardée hors ligne.
    func contractSource(domain: PackDomain, slug: String) -> String?
    /// Télécharge (une fois), vérifie et garde le contrat d'une adresse.
    @discardableResult func load(src: String) async -> ServedAppearanceContract?
    /// Rend disponibles les contrats des packs installés, possédés et non embarqués.
    func prepare(domain: PackDomain, installed: [ShopPack]) async
    /// Rend disponible le contrat d'UN pack, choisi ailleurs (le fond d'une conversation).
    @discardableResult func prepare(domain: PackDomain, slug: String) async -> ServedAppearanceContract?
    /// Le nom traduit d'un modèle d'un pack servi (#26048), depuis le fichier de noms que le pack sert pour
    /// la langue demandée, sinon le français ; `nil` quand l'appareil n'en a aucun (on montre alors la clé).
    func designName(domain: PackDomain, slug: String, key: String, language: String) -> String?
    /// Un contrat ou des noms sont arrivés : les écrans ouverts se repeignent.
    var changes: AnyPublisher<Void, Never> { get }
}

public final class ServedAppearanceStore: ServedAppearanceProviding, Sendable {
    public static let shared = ServedAppearanceStore()

    public typealias DetailFetch = @Sendable @concurrent (PackDomain, String) async throws -> ShopPack

    private static let indexKey = "meeshy.served-appearance.contracts.v1"

    private struct State {
        let defaults: UserDefaults
        let subject = PassthroughSubject<Void, Never>()
        var memory: [String: ServedAppearanceContract] = [:]
        var absent: Set<String> = []
        var index: [String: PackAssetRef]
    }

    private let bytes: PackContractBytesReading
    private let detail: DetailFetch
    private let languages: @Sendable () -> [String]
    private let state: Locked<State>
    private let names: ServedAppearanceNames

    /// `languages` : celles dont `prepare` fait venir les noms d'avance (le français vient toujours) ;
    /// une autre langue lue plus tard se télécharge à sa première lecture.
    public init(bytes: PackContractBytesReading = ContentAddressedStore.shared,
                detail: @escaping DetailFetch = { try await PackService<ShopPack>(domain: $0).detail(slug: $1) },
                defaults: UserDefaults = .standard,
                languages: @escaping @Sendable () -> [String] = { Array(Locale.preferredLanguages.prefix(1)) }) {
        self.bytes = bytes
        self.detail = detail
        self.languages = languages
        let index = defaults.data(forKey: Self.indexKey)
            .flatMap { try? JSONDecoder().decode([String: PackAssetRef].self, from: $0) } ?? [:]
        let state = Locked(uncheckedState: State(defaults: defaults, index: index))
        self.state = state
        self.names = ServedAppearanceNames(bytes: bytes, defaults: defaults) {
            state.mutateUnchecked { $0.subject }.send(())
        }
    }

    public var changes: AnyPublisher<Void, Never> { state.mutateUnchecked { $0.subject }.eraseToAnyPublisher() }

    public func contract(src: String) -> ServedAppearanceContract? {
        if let known = state.mutateUnchecked({ $0.memory[src] }) { return known }
        guard state.mutateUnchecked({ !$0.absent.contains(src) }), let file = file(for: src) else { return nil }
        guard let data = bytes.storedData(for: file), let contract = Self.verified(data, file) else {
            state.mutateUnchecked { _ = $0.absent.insert(src) }
            return nil
        }
        state.mutateUnchecked { $0.memory[src] = contract }
        return contract
    }

    public func contractSource(domain: PackDomain, slug: String) -> String? {
        state.mutateUnchecked { $0.index[Self.key(domain, slug)]?.src }
    }

    public func designName(domain: PackDomain, slug: String, key: String, language: String) -> String? {
        names.name(of: key, packKey: Self.key(domain, slug), language: language)
    }

    @discardableResult
    public func load(src: String) async -> ServedAppearanceContract? {
        if let known = contract(src: src) { return known }
        guard let file = file(for: src),
              let data = try? await bytes.data(for: file),
              let contract = Self.verified(data, file) else { return nil }
        let subject = state.mutateUnchecked { state in
            state.memory[src] = contract
            state.absent.remove(src)
            return state.subject
        }
        subject.send(())
        return contract
    }

    public func prepare(domain: PackDomain, installed: [ShopPack]) async {
        let served = installed.filter { !$0.isBundled && $0.isEquipableOnProfile }
        served.forEach { names.remember($0.strings, packKey: Self.key(domain, $0.slug)) }
        await withTaskGroup(of: Void.self) { group in
            for slug in served.map(\.slug) {
                group.addTask { [self] in _ = await prepare(domain: domain, slug: slug) }
            }
        }
    }

    @discardableResult
    public func prepare(domain: PackDomain, slug: String) async -> ServedAppearanceContract? {
        if let fresh = try? await detail(domain, slug) {
            if let contract = fresh.contract { remember(contract, domain: domain, slug: slug) }
            names.remember(fresh.strings, packKey: Self.key(domain, slug))
        }
        await names.load(packKey: Self.key(domain, slug), languages: languages())
        guard let src = contractSource(domain: domain, slug: slug) else { return nil }
        return await load(src: src)
    }

    // MARK: - Interne

    private func remember(_ ref: PackAssetRef, domain: PackDomain, slug: String) {
        let written: (snapshot: [String: PackAssetRef], defaults: UserDefaults)? = state.mutateUnchecked { state in
            guard state.index[Self.key(domain, slug)] != ref else { return nil }
            state.index[Self.key(domain, slug)] = ref
            return (state.index, state.defaults)
        }
        guard let written, let data = try? JSONEncoder().encode(written.snapshot) else { return }
        written.defaults.set(data, forKey: Self.indexKey)
    }

    /// L'empreinte ENTIÈRE quand un détail l'a servie ; sinon le préfixe que l'adresse engage
    /// (le décor d'autrui ne sert que l'adresse). Une adresse non adressée par contenu ne se lit pas.
    private func file(for src: String) -> PackAssetFile? {
        let full = state.mutateUnchecked { $0.index.values.first { $0.src == src } }
        return full?.file ?? PackAssetFile(name: src).flatMap { $0.name.hasSuffix(".json") ? $0 : nil }
    }

    private static func verified(_ data: Data, _ file: PackAssetFile) -> ServedAppearanceContract? {
        guard ContentAddressedStore.matches(data, file) else { return nil }
        return ServedAppearanceContract(data: data)
    }

    private static func key(_ domain: PackDomain, _ slug: String) -> String {
        domain.rawValue + "/" + slug
    }
}

// MARK: - Ce que les résolveurs lisent

extension ServedAppearanceProviding {
    /// Un magasin qui ne sert aucun nom (les doubles de test d'avant #26048) : les sélecteurs montrent la clé.
    public func designName(domain: PackDomain, slug: String, key: String, language: String) -> String? { nil }

    /// Le libellé d'un modèle de fond ou de bannière dans un sélecteur (#26048) : le nom EMBARQUÉ d'abord —
    /// un nom servi ne le remplace jamais —, puis celui du pack servi, puis la clé.
    public func designLabel(_ key: String, pack: String, domain: PackDomain, language: String,
                            catalog: AppearanceCatalog = .shared) -> String {
        catalog.designName(key, language: language)
            ?? designName(domain: domain, slug: pack, key: key, language: language)
            ?? key
    }

    /// Le contrat d'un pack, à la condition qu'il soit bien de CE domaine.
    public func contract(domain: PackDomain, slug: String) -> ServedAppearanceContract? {
        guard let src = contractSource(domain: domain, slug: slug), let contract = contract(src: src),
              contract.domain == domain else { return nil }
        return contract
    }

    /// Le modèle de fond d'un pack servi (le fond d'une conversation) ; `nil` ⇒ Signature.
    public func wallpaper(pack: String, design: String) -> AppearanceDesign? {
        contract(domain: .wallpaper, slug: pack)?.appearanceDesigns.first { $0.key == design }
    }

    /// Ce que porte un choix optimiste : l'adresse du contrat d'un pack servi, pour qu'il se peigne
    /// dès le toucher ; un pack sans contrat connu reste embarqué, comme avant.
    public func servedItem(_ ref: ProfileDecorRef, side: ProfileDecorSide) -> ServedProfileDecorItem {
        guard let domain = PackDomain(rawValue: side.packDomain),
              let src = contractSource(domain: domain, slug: ref.pack) else {
            return ServedProfileDecorItem(pack: ref.pack, item: ref.item, origin: .builtin, contract: nil)
        }
        return ServedProfileDecorItem(pack: ref.pack, item: ref.item, origin: .official, contract: src)
    }

    /// Le contrat qu'un décor servi désigne, s'il est de son côté.
    func contract(for item: ServedProfileDecorItem, side: ProfileDecorSide) -> ServedAppearanceContract? {
        guard let src = item.contract, let contract = contract(src: src),
              contract.domain.rawValue == side.packDomain else { return nil }
        return contract
    }
}
