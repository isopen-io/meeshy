import Foundation

// MARK: - ProfileDecor (#10632, spec §§ 5.5, 10.2)
//
// MIROIR de `packages/shared/types/profile-decor.ts` : le contour d'avatar, la
// bannière de design (le FOND) et le cadre de bannière (posé SUR la photo,
// centre transparent, #10932) ÉQUIPÉS sur le profil, VISIBLES des autres.
// Lecture tolérante PAR CÔTÉ : un décor illisible n'empêche jamais d'ouvrir un
// profil, un contour illisible n'emporte pas la bannière, un côté inconnu est
// ignoré. Un profil sans `profileDecor`, ou sans `bannerFrame` (ancien serveur),
// se rend comme avant.

public struct ProfileDecorRef: Codable, Hashable, Sendable {
    public let pack: String
    public let item: String

    public init(pack: String, item: String) {
        self.pack = pack
        self.item = item
    }
}

public struct ServedProfileDecorItem: Codable, Hashable, Sendable {
    public let pack: String
    public let item: String
    public let origin: PackOrigin
    /// L'adresse `<sha16>.json` du contrat ; `nil` pour un `builtin` embarqué.
    public let contract: String?

    public init(pack: String, item: String, origin: PackOrigin, contract: String? = nil) {
        self.pack = pack
        self.item = item
        self.origin = origin
        self.contract = contract
    }

    public var ref: ProfileDecorRef { ProfileDecorRef(pack: pack, item: item) }
}

public struct ServedProfileDecor: Codable, Hashable, Sendable {
    public var avatarRing: ServedProfileDecorItem?
    public var banner: ServedProfileDecorItem?
    /// Le cadre posé SUR la photo de bannière (ou le fond), centre transparent (#10932).
    public var bannerFrame: ServedProfileDecorItem?

    public static let empty = ServedProfileDecor()

    public init(avatarRing: ServedProfileDecorItem? = nil, banner: ServedProfileDecorItem? = nil, bannerFrame: ServedProfileDecorItem? = nil) {
        self.avatarRing = avatarRing
        self.banner = banner
        self.bannerFrame = bannerFrame
    }

    private enum CodingKeys: String, CodingKey { case avatarRing, banner, bannerFrame }

    public init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
        avatarRing = try? c.decodeIfPresent(ServedProfileDecorItem.self, forKey: .avatarRing)
        banner = try? c.decodeIfPresent(ServedProfileDecorItem.self, forKey: .banner)
        bannerFrame = try? c.decodeIfPresent(ServedProfileDecorItem.self, forKey: .bannerFrame)
    }
}

public enum ProfileDecorSide: String, Sendable, Hashable, CaseIterable {
    case avatarRing
    case banner
    case bannerFrame

    /// Le domaine de pack du côté : on n'équipe un côté qu'avec un modèle de SON domaine.
    public var packDomain: String {
        switch self {
        case .avatarRing: return "avatar-ring"
        case .banner: return "banner"
        case .bannerFrame: return "banner-frame"
        }
    }
}

extension ServedProfileDecor {
    public subscript(side: ProfileDecorSide) -> ServedProfileDecorItem? {
        get {
            switch side {
            case .avatarRing: return avatarRing
            case .banner: return banner
            case .bannerFrame: return bannerFrame
            }
        }
        set {
            switch side {
            case .avatarRing: avatarRing = newValue
            case .banner: banner = newValue
            case .bannerFrame: bannerFrame = newValue
            }
        }
    }
}

/// `PUT /me/profile-decor` : champ absent = inchangé, `null` = retiré.
public struct ProfileDecorWrite: Encodable, Sendable, Equatable {
    public enum Change: Sendable, Equatable {
        case unchanged
        case clear
        case set(ProfileDecorRef)
    }

    public var avatarRing: Change
    public var banner: Change
    public var bannerFrame: Change

    public init(avatarRing: Change = .unchanged, banner: Change = .unchanged, bannerFrame: Change = .unchanged) {
        self.avatarRing = avatarRing
        self.banner = banner
        self.bannerFrame = bannerFrame
    }

    public init(side: ProfileDecorSide, choice: ProfileDecorRef?) {
        let change: Change = choice.map(Change.set) ?? .clear
        self.init(
            avatarRing: side == .avatarRing ? change : .unchanged,
            banner: side == .banner ? change : .unchanged,
            bannerFrame: side == .bannerFrame ? change : .unchanged
        )
    }

    private enum CodingKeys: String, CodingKey { case avatarRing, banner, bannerFrame }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try Self.encode(avatarRing, key: .avatarRing, in: &c)
        try Self.encode(banner, key: .banner, in: &c)
        try Self.encode(bannerFrame, key: .bannerFrame, in: &c)
    }

    private static func encode(_ change: Change, key: CodingKeys, in c: inout KeyedEncodingContainer<CodingKeys>) throws {
        switch change {
        case .unchanged: break
        case .clear: try c.encodeNil(forKey: key)
        case .set(let ref): try c.encode(ref, forKey: key)
        }
    }
}

public protocol ProfileDecorProviding: Sendable {
    func update(_ write: ProfileDecorWrite) async throws -> ServedProfileDecor
}

public final class ProfileDecorService: ProfileDecorProviding, @unchecked Sendable {
    public static let shared = ProfileDecorService()

    private let api: APIClientProviding

    public init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func update(_ write: ProfileDecorWrite) async throws -> ServedProfileDecor {
        let response: APIResponse<ServedProfileDecor> = try await api.put(MeEndpoint.profileDecor, body: write)
        return response.data
    }
}

// MARK: - Équiper : optimiste, retour arrière du CÔTÉ touché seulement

/// Le décor local d'un profil et ses transitions PURES. Équiper s'écrit au
/// toucher ; la réponse du serveur fait foi ; un refus ou une panne rétablit LE
/// CÔTÉ touché — jamais l'autre : un instantané complet écraserait un
/// événement arrivé entre-temps.
public struct ProfileDecorState: Equatable, Sendable {
    public private(set) var decor: ServedProfileDecor

    public init(decor: ServedProfileDecor = .empty) {
        self.decor = decor
    }

    /// Applique le choix et rend ce qu'il faut pour revenir en arrière.
    @discardableResult
    public mutating func equip(_ item: ServedProfileDecorItem?, side: ProfileDecorSide) -> ServedProfileDecorItem? {
        let previous = decor[side]
        decor[side] = item
        return previous
    }

    public mutating func confirm(_ served: ServedProfileDecor) {
        decor = served
    }

    public mutating func rollback(side: ProfileDecorSide, to previous: ServedProfileDecorItem?) {
        decor[side] = previous
    }

    /// `profile:decor-updated` : les autres appareils de MOI ; l'événement d'un autre compte est ignoré.
    public mutating func apply(event: ProfileDecorUpdatedEvent, myUserId: String) {
        guard event.userId == myUserId else { return }
        decor = event.decor
    }
}

public struct ProfileDecorUpdatedEvent: Decodable, Sendable, Equatable {
    public let userId: String
    public let decor: ServedProfileDecor

    public init(userId: String, decor: ServedProfileDecor) {
        self.userId = userId
        self.decor = decor
    }
}

/// Ce qu'une bannière de profil peint : sa photo, sinon le design équipé, sinon le dégradé par défaut.
public enum ProfileBannerPaint: Equatable, Sendable {
    case photo(String)
    case design(AppearanceDesign)
    case plain
}

/// Résolution du dessin d'un décor servi : le `builtin` se lit dans le catalogue EMBARQUÉ, sans réseau ;
/// un pack non embarqué se lit dans son CONTRAT servi (#16264), s'il est sur l'appareil — sinon la copie
/// embarquée s'il y en a une, sinon `nil` : le profil se peint sans décor, jamais en erreur. Aucune
/// résolution ne touche le réseau : le chargement est l'affaire de l'écran (`ServedAppearanceProviding.load`).
public enum ProfileDecorResolver {
    public static func ring(_ item: ServedProfileDecorItem?, catalog: AvatarRingCatalog = .shared,
                            served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> AvatarRingDesign? {
        guard let item else { return nil }
        if let contract = servedContract(item, side: .avatarRing, served: served) {
            return contract.rings.first { $0.key == item.item }
        }
        return catalog.ring(pack: item.pack, item: item.item)
    }

    public static func banner(_ item: ServedProfileDecorItem?, catalog: AppearanceCatalog = .shared,
                              served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> AppearanceDesign? {
        guard let item else { return nil }
        if let contract = servedContract(item, side: .banner, served: served) {
            return contract.appearanceDesigns.first { $0.key == item.item }
        }
        return catalog.bannerPacks.first { $0.slug == item.pack }?.designs.first { $0.key == item.item }
    }

    /// Le cadre posé SUR la bannière (#10935) : un `builtin` se lit dans le catalogue EMBARQUÉ (#10936).
    /// Le catalogue embarqué n'est lu qu'avec un cadre équipé : un défaut `= .shared` le décodait avant le corps (#24180).
    public static func bannerFrame(_ item: ServedProfileDecorItem?, catalog: BannerFrameCatalog? = nil,
                                   served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> BannerFrameDesign? {
        guard let item else { return nil }
        if let contract = servedContract(item, side: .bannerFrame, served: served) {
            return contract.frames.first { $0.key == item.item }
        }
        return (catalog ?? .shared).frame(pack: item.pack, item: item.item)
    }

    /// Ce que la bannière d'un profil peint (#10933) : la photo gagne TOUJOURS ; le design équipé
    /// ne se peint qu'en l'absence de photo, et rien ne se peint sans l'un ni l'autre.
    public static func bannerPaint(photo: String?, decor: ServedProfileDecorItem?, catalog: AppearanceCatalog? = nil,
                                   served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> ProfileBannerPaint {
        if let photo, !photo.isEmpty { return .photo(photo) }
        guard decor != nil else { return .plain }
        if let design = banner(decor, catalog: catalog ?? .shared, served: served) { return .design(design) }
        return .plain
    }

    /// Les adresses de contrat qu'un décor désigne et que l'appareil n'a pas encore : ce que l'écran charge.
    public static func missingContracts(_ decor: ServedProfileDecor?,
                                        served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> [String] {
        guard let decor else { return [] }
        let sources = ProfileDecorSide.allCases.compactMap { side in decor[side].flatMap { isEmbedded($0) ? nil : $0.contract } }
        return Array(Set(sources)).sorted().filter { served.contract(src: $0) == nil }
    }

    private static func servedContract(_ item: ServedProfileDecorItem, side: ProfileDecorSide,
                                       served: any ServedAppearanceProviding) -> ServedAppearanceContract? {
        isEmbedded(item) ? nil : served.contract(for: item, side: side)
    }

    private static func isEmbedded(_ item: ServedProfileDecorItem) -> Bool {
        item.origin == .builtin || item.contract == nil
    }
}

/// Ce que le sélecteur PROPOSE : les packs installés ET possédés, rien d'autre (§ 9).
public enum ProfileDecorOptions {
    public struct OptionGroup<Design: Sendable>: Sendable {
        public let pack: String
        public let items: [(ref: ProfileDecorRef, design: Design)]
    }

    /// Une proposition à plat : sa clé (`pack/item`) est unique sur TOUTE la liste.
    public struct Entry<Design: Sendable>: Sendable, Identifiable {
        public let ref: ProfileDecorRef
        public let design: Design
        public var id: String { ref.pack + "/" + ref.item }
    }

    /// Les groupes mis à plat pour une grille. Deux `ForEach` imbriqués dans une grille paresseuse,
    /// l'intérieur identifié par son rang, se disputent les mêmes identifiants d'un groupe à l'autre :
    /// la première vignette du second pack (Halo doré, Aurore vive) disparaissait (#10719).
    public static func flattened<Design: Sendable>(_ groups: [OptionGroup<Design>]) -> [Entry<Design>] {
        groups.flatMap { group in group.items.map { Entry(ref: $0.ref, design: $0.design) } }
    }

    public static func rings(installed: [ShopPack]?, catalog: AvatarRingCatalog = .shared,
                             served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> [OptionGroup<AvatarRingDesign>] {
        let builtin = catalog.packs.map { ($0.slug, $0.installedByDefault, $0.rings) }
        return groups(installed: installed, builtin: builtin)
            + servedGroups(installed: installed, embedded: Set(builtin.map(\.0)), domain: .avatarRing, served: served, designs: \.rings)
    }

    public static func banners(installed: [ShopPack]?, catalog: AppearanceCatalog = .shared,
                               served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> [OptionGroup<AppearanceDesign>] {
        let builtin = catalog.bannerPacks.map { ($0.slug, $0.installedByDefault, $0.designs) }
        return groups(installed: installed, builtin: builtin)
            + servedGroups(installed: installed, embedded: Set(builtin.map(\.0)), domain: .banner, served: served, designs: \.appearanceDesigns)
    }

    /// Les cadres posés SUR la bannière (#10936) : deux packs sont installés d'office (#11165).
    public static func bannerFrames(installed: [ShopPack]?, catalog: BannerFrameCatalog = .shared,
                                    served: any ServedAppearanceProviding = ServedAppearanceStore.shared) -> [OptionGroup<BannerFrameDesign>] {
        let builtin = catalog.framePacks.map { ($0.slug, $0.installedByDefault, $0.frames) }
        return groups(installed: installed, builtin: builtin)
            + servedGroups(installed: installed, embedded: Set(builtin.map(\.0)), domain: .bannerFrame, served: served, designs: \.frames)
    }

    /// Les packs installés, possédés et NON embarqués dont le contrat servi est sur l'appareil (#16264),
    /// après les embarqués ; un contrat absent laisse son pack hors de la grille sans toucher aux voisins.
    private static func servedGroups<Design: Sendable>(
        installed: [ShopPack]?, embedded: Set<String>, domain: PackDomain,
        served: any ServedAppearanceProviding, designs: (ServedAppearanceContract) -> [Design]
    ) -> [OptionGroup<Design>] where Design: Identifiable, Design.ID == String {
        guard let installed else { return [] }
        return installed.filter { $0.isEquipableOnProfile && !embedded.contains($0.slug) }.compactMap { pack in
            guard let list = served.contract(domain: domain, slug: pack.slug).map(designs), !list.isEmpty else { return nil }
            return OptionGroup(pack: pack.slug, items: list.map { (ref: ProfileDecorRef(pack: pack.slug, item: $0.id), design: $0) })
        }
    }

    /// `installed == nil` (liste pas encore lue / ancien serveur) : les packs installés d'office.
    private static func groups<Design: Sendable>(installed: [ShopPack]?, builtin: [(slug: String, byDefault: Bool, designs: [Design])]) -> [OptionGroup<Design>] where Design: Identifiable, Design.ID == String {
        let usable: [(slug: String, designs: [Design])]
        if let installed {
            let owned = Set(installed.filter(\.isEquipableOnProfile).map(\.slug))
            usable = builtin.filter { owned.contains($0.slug) }.map { ($0.slug, $0.designs) }
        } else {
            usable = builtin.filter { $0.byDefault }.map { ($0.slug, $0.designs) }
        }
        return usable.filter { !$0.designs.isEmpty }.map { pack in
            OptionGroup(pack: pack.slug, items: pack.designs.map { (ref: ProfileDecorRef(pack: pack.slug, item: $0.id), design: $0) })
        }
    }
}
