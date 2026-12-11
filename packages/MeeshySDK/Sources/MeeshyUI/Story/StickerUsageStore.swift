import Foundation
import Combine
import MeeshySDK

// MARK: - Ce que l'auteur a POSÉ, et ce qu'il a ÉPINGLÉ

/// **L'identité d'une décoration, indépendamment de ce qui la dessine.**
///
/// Les onglets FAVORIS et RÉCENTS doivent
/// retenir des décorations de DEUX natures — un glyphe du système et un gabarit
/// du catalogue — dont rien, jusqu'ici, ne partageait la forme : l'un est une
/// `String`, l'autre un `StickerTemplate` avec sa famille et ses emplacements.
///
/// Ce type est le plus petit dénominateur qui les DÉSIGNE sans les porter.
/// Retenir le gabarit entier aurait persisté un dessin — donc figé, dans les
/// préférences de l'auteur, une version du catalogue que la mise à jour
/// suivante contredirait. On retient un identifiant ; le catalogue reste la
/// source du dessin.
///
/// > Un favori n'est pas une copie de ce qu'on aime : c'est un renvoi vers lui.
/// `nonisolated` : le module compile sous isolation `MainActor` par défaut, et
/// ce type est une VALEUR — un identifiant composé, sans état ni horloge. Le
/// laisser isolé le rendait inconstructible depuis une règle pure de l'app
/// (`MessageStickerFavorite`, qui traduit un `MessageSticker` en entrée de
/// palette hors de tout acteur).
public nonisolated struct StickerUsageEntry: Codable, Hashable, Identifiable, Sendable {

    public enum Kind: String, Codable, Sendable {
        /// Un glyphe du système — `value` EST l'emoji.
        case emoji
        /// Un gabarit du catalogue — `value` est son `StickerTemplate.id`.
        case template
        /// **Une image de « Mes stickers »** — `value` est son
        /// `StoryStickerLibraryItem.id`.
        ///
        /// Elle est une TROISIÈME nature et non un `template` déguisé : son
        /// dessin n'est pas au catalogue, il est sur le disque de l'auteur.
        /// Une entrée dont la cible a été effacée de la bibliothèque est donc
        /// ignorée à l'affichage, exactement comme un gabarit retiré d'une
        /// version à l'autre — la même règle, deux magasins.
        case library
        /// **Un Mee ou un Meo** (#9067) — `value` est son `MeeSticker.id`.
        /// Une quatrième nature, et pas un `template` : son dessin est un FILM
        /// du catalogue Mee, que la feuille relit par `MeeStickerCatalog`.
        case mee
        /// **Un sticker du catalogue Meeshy** (#22939) — `value` est son
        /// gabarit (`cat.<dossier>.<nom>`), celui qui voyage avec le message.
        /// Son dessin est un film du catalogue servi : une entrée dont le
        /// sticker a quitté le catalogue est ignorée à l'affichage.
        case catalogue
        /// **Un sticker par sa référence** (#23147) — `value` est son identité
        /// (`StickerReference.identity`, `<pack>/<clé>`), jamais la version ni les
        /// textes : le favori survit aux versions du pack. Son dessin est l'item
        /// de la version INSTALLÉE ; un pack retiré le laisse sans cible, ignoré
        /// à l'affichage.
        case ref
    }

    public let kind: Kind
    public let value: String

    /// L'identité composée, stable, et lisible dans un `UserDefaults` inspecté
    /// à la main — ce qui compte le jour où l'on diagnostique un favori qui ne
    /// revient pas.
    public var id: String { "\(kind.rawValue):\(value)" }

    public init(kind: Kind, value: String) {
        self.kind = kind
        self.value = value
    }

    public static func emoji(_ glyphe: String) -> StickerUsageEntry {
        StickerUsageEntry(kind: .emoji, value: glyphe)
    }

    public static func template(_ gabarit: StickerTemplate) -> StickerUsageEntry {
        StickerUsageEntry(kind: .template, value: gabarit.id)
    }

    public static func library(_ item: StoryStickerLibraryItem) -> StickerUsageEntry {
        StickerUsageEntry(kind: .library, value: item.id)
    }

    public static func mee(_ sticker: MeeSticker) -> StickerUsageEntry {
        StickerUsageEntry(kind: .mee, value: sticker.id)
    }

    public static func catalogue(templateId: String) -> StickerUsageEntry {
        StickerUsageEntry(kind: .catalogue, value: templateId)
    }

    public static func ref(_ reference: StickerReference) -> StickerUsageEntry {
        StickerUsageEntry(kind: .ref, value: reference.identity)
    }

    /// Les natures d'avant la référence qui désignent un item de PACK — celles que la migration traduit. Un
    /// glyphe reste un glyphe, et une image de « Mes stickers » garde sa nature tant que la feuille ne dessine
    /// pas un sticker de bibliothèque par sa référence.
    static let packLegacyKinds: Set<Kind> = [.template, .mee, .catalogue]
}

extension StickerUsageEntry {
    /// **Ce que les puces Récents et Favoris de la vue savent dessiner.** Un sticker du catalogue Meeshy,
    /// seulement là où l'hôte sert le catalogue (#23116) ; un Mee, seulement là où l'hôte les sert. Sans ce tri,
    /// une liste faite de ces seules entrées rendrait une puce blanche au lieu de son état vide.
    /// Une entrée par référence ne compte que si l'étagère des packs installés la dessine (`drawsRef`).
    nonisolated static func drawnBySheet(_ entries: [StickerUsageEntry], hasMee: Bool,
                                         hasCatalogue: Bool = false,
                                         drawsRef: (String) -> Bool = { _ in false }) -> [StickerUsageEntry] {
        entries.filter {
            (hasCatalogue || $0.kind != .catalogue) && (hasMee || $0.kind != .mee) && ($0.kind != .ref || drawsRef($0.value))
        }
    }
}

/// **Une entrée lue sans jamais faire échouer la liste.** Une nature que ce
/// binaire ne connaît pas — écrite par une version plus récente de l'app sur
/// le même appareil — rend `nil` : elle est ignorée, et les autres entrées
/// restent. Sans cela, UNE entrée inconnue vidait tous les récents.
nonisolated struct StickerUsageStoredEntry: Decodable {
    let entry: StickerUsageEntry?

    init(from decoder: Decoder) throws {
        entry = try? StickerUsageEntry(from: decoder)
    }
}

/// **Le magasin des FAVORIS et des RÉCENTS.**
///
/// Un store de préférences, donc SDK (§ « Tableau de placement » du
/// `CLAUDE.md` du SDK, ligne « Stores de préférences ») : il ne décide de rien
/// et n'orchestre personne — il retient, il rend, il borne.
///
/// ## Trois décisions, et aucune n'est un défaut de `UserDefaults`
///
/// **1. Les récents sont BORNÉS, les favoris ne le sont pas.** Une liste de
/// récents non bornée cesse d'être un raccourci : au bout de deux cents
/// entrées, retrouver quelque chose y coûte autant que dans le catalogue. Les
/// favoris, eux, sont posés à la main — leur nombre est déjà borné par la
/// patience de l'auteur, et en refuser un serait refuser une intention
/// explicite.
///
/// **2. Poser une décoration déjà récente la REMONTE, elle ne la duplique
/// pas.** Sans quoi la liste se remplirait du même sticker et perdrait
/// exactement ce qu'elle sert à donner : la variété de ce qu'on a fait.
///
/// **3. L'écriture est SYNCHRONE et immédiate.** Un `UserDefaults` débattu en
/// arrière-plan perdrait la dernière pose si l'app est tuée juste après — et
/// c'est précisément la pose qu'on veut retrouver à la réouverture.
@MainActor
public final class StickerUsageStore: ObservableObject {

    /// **Le nombre de récents retenus — CINQUANTE** (directive porteur
    /// 2026-09-05 : « il faut mettre dans la liste des stickers récents les 50
    /// derniers stickers utilisés »).
    ///
    /// C'était vingt-cinq, choisis pour remplir exactement cinq rangées de
    /// cinq. L'argument était de mise en page ; la directive tranche sur
    /// l'USAGE, et elle a raison sur le fond : une liste de récents sert à
    /// RETROUVER, et vingt-cinq poses couvrent quelques minutes de composition
    /// sur une palette de deux cents décorations. Cinquante reste un multiple
    /// de cinq — deux écrans de défilement, pas une archive.
    ///
    /// > La borne existe toujours, et pour la même raison : au-delà, retrouver
    /// > quelque chose dans les récents coûte autant que dans le catalogue.
    /// > Ce qui change est OÙ se trouve ce seuil, et c'est l'usage qui le dit,
    /// > pas la grille.
    public static let recentsLimit = 50

    // **iOS 26.1 — `deinit` synthétisée ISOLÉE** (SE-0466, isolation MainActor
    // par défaut) → double-free `pointer being freed was not allocated` au
    // démontage hors d'une tâche. Mesuré ici : la suite est
    // partie en crash à son huitième cas, et xctest a redémarré en rendant
    // « Executed 0 tests » — le mode d'extinction le plus trompeur, puisque le
    // compte remis à zéro RESSEMBLE à une suite qui n'existe pas.
    //
    // Même patron que `MentionComposerController.deinit` et
    // `ComposerMentionControllerBox.deinit`. Garde : `MainActorDeinitSourceGuardTests`.
    nonisolated deinit {}

    @Published public private(set) var recents: [StickerUsageEntry] = []
    @Published public private(set) var favorites: [StickerUsageEntry] = []

    private let defaults: UserDefaults
    private static let recentsBase = "meeshy.sticker.recents"
    private static let favoritesBase = "meeshy.sticker.favorites"
    private static let translationsBase = "meeshy.sticker.ref-translations"
    /// Ce que la passerelle a traduit : clé héritée (`StickerUsageEntry.id`) → identité de référence.
    @Published public private(set) var refTranslations: [String: String] = [:]
    private var attemptedKeys = Set<String>()
    private var isTranslating = false
    private var translationsKey: String { Self.key(Self.translationsBase, account) }
    /// Le compte dont on sert les listes : récents et favoris lui appartiennent.
    /// Sous des clés globales, le compte suivant voyait ceux du précédent.
    private var account: String?
    private var accountSubscription: AnyCancellable?
    private var recentsKey: String { Self.key(Self.recentsBase, account) }
    private var favoritesKey: String { Self.key(Self.favoritesBase, account) }

    static func key(_ base: String, _ account: String?) -> String {
        guard let account, !account.isEmpty else { return base }
        return "\(base)@\(account)"
    }

    public static let shared = StickerUsageStore()

    /// - Parameter defaults: injecté pour que les témoins s'exécutent sur un
    ///   domaine JETABLE. Un store qui lirait `.standard` en dur écrirait dans
    ///   les préférences de l'app HÔTE pendant les tests — le piège que la
    ///   grappe des tests nomme « cascade de drapeaux et domaine de l'app
    ///   hôte », et qui rend deux suites dépendantes de leur ordre.
    ///   - accountChanges: le compte actif ; par défaut celui d'`AuthManager`.
    public init(defaults: UserDefaults = .standard, accountChanges: AnyPublisher<String?, Never>? = nil) {
        self.defaults = defaults
        recents = decode(recentsKey)
        favorites = decode(favoritesKey)
        decodeTranslations()
        let changes = accountChanges
            ?? AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
        accountSubscription = changes.sink { [weak self] id in
            MainActor.assumeIsolated { self?.adopt(account: id) }
        }
    }

    /// Sert les listes du compte `id`. Les listes d'avant ce correctif, sous
    /// les clés globales, reviennent au PREMIER compte qui se présente — puis
    /// quittent les clés globales, pour qu'aucun autre n'en hérite.
    func adopt(account id: String?) {
        guard id != account else { return }
        account = id
        if let id, !id.isEmpty {
            for base in [Self.recentsBase, Self.favoritesBase] {
                let scoped = Self.key(base, id)
                if defaults.data(forKey: scoped) == nil, let legacy = defaults.data(forKey: base) {
                    defaults.set(legacy, forKey: scoped)
                }
                defaults.removeObject(forKey: base)
            }
        }
        recents = decode(recentsKey)
        favorites = decode(favoritesKey)
        decodeTranslations()
    }

    // MARK: - Lecture

    public func isFavorite(_ entree: StickerUsageEntry) -> Bool {
        favorites.contains(entree)
    }

    // MARK: - Écriture

    /// L'auteur vient de POSER cette décoration : elle passe en tête des
    /// récents, sans doublon, et la queue est coupée à la limite.
    public func noteUse(_ entree: StickerUsageEntry) {
        var suivants = recents.filter { $0 != entree }
        suivants.insert(entree, at: 0)
        if suivants.count > Self.recentsLimit {
            suivants.removeLast(suivants.count - Self.recentsLimit)
        }
        recents = suivants
        encode(suivants, forKey: recentsKey)
    }

    /// Épingle ou dépingle. Le nouvel épinglé passe en TÊTE : c'est le geste
    /// qu'on vient de faire, et le chercher en bas d'une liste qu'on vient
    /// d'allonger serait le contraire d'un raccourci.
    public func toggleFavorite(_ entree: StickerUsageEntry) {
        if favorites.contains(entree) {
            favorites.removeAll { $0 == entree }
        } else {
            favorites.insert(entree, at: 0)
        }
        encode(favorites, forKey: favoritesKey)
    }

    // MARK: - La traduction UNIQUE vers les références (#23142, #23147)

    /// **Traduit UNE fois les entrées de pack héritées du compte en identités de référence**, par la route de la
    /// passerelle (`StickerLegacyIdentityTranslating`) : aucune table côté client.
    ///
    /// Elle n'ÉCRIT PAS les listes : chaque surface qui ne dessine pas encore une référence (composer de story,
    /// gabarits de texte, épinglage des films) continue de lire les entrées héritées telles quelles. La traduction
    /// est gardée À CÔTÉ, par compte (`refTranslations`), et seule une surface qui dessine les packs installés la
    /// lit (`resolvingRefs`). Une clé n'est envoyée qu'une fois, traduite ou non ; une entrée ajoutée pendant la
    /// requête part à la suivante ; une coupure ne retient rien, et tout repart à la prochaine ouverture.
    ///
    /// - Returns: `nil` quand rien n'a été fait (rien à traduire, autre compte, échec du réseau) ; sinon le compte
    ///   des clés traduites et non traduites.
    @discardableResult
    public func migrateLegacyEntries(account: StickerLibraryAccount,
                                     translator: any StickerLegacyIdentityTranslating) async -> StickerUsageMigrationReport? {
        let owner = account.userID
        guard !owner.isEmpty, owner == self.account, !isTranslating else { return nil }
        let keys = Self.legacyKeys(in: recents + favorites).filter { !attemptedKeys.contains($0) }.sorted()
        guard !keys.isEmpty else { return nil }
        isTranslating = true
        defer { isTranslating = false }
        var translated: [String: String] = [:]
        for start in stride(from: 0, to: keys.count, by: StickerLegacyIdentities.batchMax) {
            let batch = Array(keys[start..<min(start + StickerLegacyIdentities.batchMax, keys.count)])
            guard let refs = try? await translator.translate(batch, account: account), refs.count == batch.count,
                  self.account == owner else { return nil }
            for (key, ref) in zip(batch, refs) {
                guard let ref, case .pack = ref else { continue }
                translated[key] = ref.identity
            }
        }
        refTranslations.merge(translated) { _, fresh in fresh }
        attemptedKeys.formUnion(keys)
        encodeTranslations()
        return StickerUsageMigrationReport(translated: translated.count, untranslated: keys.count - translated.count)
    }

    /// Les entrées telles qu'une surface qui dessine les packs installés les lit : une entrée héritée traduite
    /// prend la place de sa référence quand `draws` la dessine — sinon elle reste, dessinée comme hier —, et une
    /// référence déjà présente plus haut n'est pas répétée.
    public func resolvingRefs(_ entries: [StickerUsageEntry], draws: (String) -> Bool) -> [StickerUsageEntry] {
        Self.translating(entries, with: refTranslations.filter { draws($0.value) })
    }

    /// Les clés héritées à traduire, sans doublon.
    nonisolated static func legacyKeys(in entries: [StickerUsageEntry]) -> [String] {
        var seen = Set<String>()
        return entries.filter { StickerUsageEntry.packLegacyKinds.contains($0.kind) && seen.insert($0.id).inserted }.map(\.id)
    }

    nonisolated static func translating(_ entries: [StickerUsageEntry], with identities: [String: String]) -> [StickerUsageEntry] {
        var seen = Set<StickerUsageEntry>()
        return entries.compactMap { entry in
            let next = identities[entry.id].map { StickerUsageEntry(kind: .ref, value: $0) } ?? entry
            return seen.insert(next).inserted ? next : nil
        }
    }

    private struct StoredTranslations: Codable {
        let translations: [String: String]
        let attempted: [String]
    }

    private func decodeTranslations() {
        let stored = defaults.data(forKey: translationsKey).flatMap { try? JSONDecoder().decode(StoredTranslations.self, from: $0) }
        refTranslations = stored?.translations ?? [:]
        attemptedKeys = Set(stored?.attempted ?? [])
    }

    private func encodeTranslations() {
        let stored = StoredTranslations(translations: refTranslations, attempted: attemptedKeys.sorted())
        guard let data = try? JSONEncoder().encode(stored) else { return }
        defaults.set(data, forKey: translationsKey)
    }

    // MARK: - Persistance

    /// Une lecture qui échoue rend `[]`, jamais une exception : des préférences
    /// corrompues doivent coûter des favoris perdus, jamais un écran qui ne
    /// s'ouvre pas.
    private func decode(_ key: String) -> [StickerUsageEntry] {
        guard let data = defaults.data(forKey: key),
              let liste = try? JSONDecoder().decode([StickerUsageStoredEntry].self, from: data)
        else { return [] }
        return liste.compactMap(\.entry)
    }

    private func encode(_ liste: [StickerUsageEntry], forKey key: String) {
        guard let data = try? JSONEncoder().encode(liste) else { return }
        defaults.set(data, forKey: key)
    }
}

/// Ce qu'a fait la migration des favoris et des récents vers les références.
nonisolated public struct StickerUsageMigrationReport: Equatable, Sendable {
    public let translated: Int
    public let untranslated: Int
}
