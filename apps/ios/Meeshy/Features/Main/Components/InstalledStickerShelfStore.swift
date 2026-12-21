import Foundation
import Combine
import MeeshySDK
import MeeshyUI

/// Ce que la feuille lit des packs INSTALLÉS (#23147).
@MainActor
protocol InstalledStickerShelfProviding: AnyObject {
    var shelf: StickerInstalledShelf? { get }
    func refresh() async
    func migrateUsage() async
}

/// **L'étagère des packs installés, gardée pour la session (#23147)** — cache d'abord, réseau ensuite.
///
/// À l'ouverture de la feuille : les versions installées gardées sur l'appareil et leurs manifestes gardés
/// (`StickerInstalledRevisionsSync.storedRevisions`, `StickerPackRevisionStore.storedRevision`) font l'étagère
/// AUSSITÔT, sans réseau ; puis les libellés des humeurs, et UNE synchronisation conditionnelle (304 quand rien n'a
/// changé). L'étagère se republie dès que les versions disponibles diffèrent de celles qui sont servies : un
/// manifeste qui manquait arrive, un pack retiré la quitte. Une relecture qui échoue ne retire rien. Elle appartient
/// au compte qui l'a lue : un changement de compte la retire, et une lecture dont le compte change en route ne
/// publie rien.
///
/// Les humeurs se libellent par les documents de langue du catalogue (cache d'abord) : aucun manifeste ne les
/// porte. La migration UNIQUE des favoris et des récents hérités passe par la route de la passerelle, jamais par
/// une table côté client.
@MainActor
final class InstalledStickerShelfStore: ObservableObject, InstalledStickerShelfProviding {
    static let shared = InstalledStickerShelfStore()

    /// L'étagère du compte connecté ; `nil` dès que le compte change, jamais celle d'un autre.
    @Published private(set) var shelf: StickerInstalledShelf?
    private var owner: String?
    /// Les versions servies, pour savoir si une lecture apporte du neuf (un manifeste qui manquait, un pack retiré).
    private var served: [StickerPackRevisionKey] = []
    private var lexiconsRead: [StickerMoodLexicon] = []
    private var isReading = false
    /// Une relecture demandée pendant une lecture en cours (un pack installé ou retiré entre-temps) : rejouée à la
    /// fin, jamais perdue.
    private var rereadRequested = false
    private var accountSubscription: AnyCancellable?

    private let installed: any StickerInstalledRevisionsSyncing
    private let manifests: any StickerPackRevisionStoreProviding
    private let embedded: @MainActor () -> [StickerPackRevisionKey]
    private let lexicons: @MainActor () async -> [StickerMoodLexicon]
    private let language: @MainActor () -> String
    private let usage: StickerUsageStore
    private let translator: any StickerLegacyIdentityTranslating
    private let account: @MainActor () async -> StickerLibraryAccount?
    private let currentUserID: @MainActor () -> String?

    init(installed: any StickerInstalledRevisionsSyncing = StickerInstalledRevisionsSync.shared,
         manifests: any StickerPackRevisionStoreProviding = StickerPackRevisionStore.shared,
         embedded: @escaping @MainActor () -> [StickerPackRevisionKey] = { InstalledStickerShelfStore.bundledRevisions },
         lexicons: @escaping @MainActor () async -> [StickerMoodLexicon] = { await InstalledStickerShelfStore.catalogueLexicons() },
         language: @escaping @MainActor () -> String = { StickerCatalogueInterface.language },
         usage: StickerUsageStore = .shared,
         translator: any StickerLegacyIdentityTranslating = StickerLegacyIdentities.shared,
         account: @escaping @MainActor () async -> StickerLibraryAccount? = { await InstalledStickerShelfStore.currentAccount() },
         currentUserID: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
         accountChanges: AnyPublisher<String?, Never>? = nil) {
        self.installed = installed
        self.manifests = manifests
        self.embedded = embedded
        self.lexicons = lexicons
        self.language = language
        self.usage = usage
        self.translator = translator
        self.account = account
        self.currentUserID = currentUserID
        let changes = accountChanges
            ?? AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
        accountSubscription = changes.sink { [weak self] id in
            MainActor.assumeIsolated { self?.forget(unless: id) }
        }
    }

    /// Une classe de l'app est isolée au MainActor par défaut : sans ceci, sa libération passerait par
    /// l'exécuteur principal.
    nonisolated deinit {}

    /// Le compte a changé : ce qui était servi appartenait à l'autre.
    func forget(unless id: String?) {
        guard owner != id else { return }
        shelf = nil
        owner = nil
        served = []
    }

    /// L'appareil d'abord, puis le serveur. Un appel pendant une lecture en cours la fait REJOUER à sa fin ; une
    /// lecture dont le compte change en route ne publie rien. Une étagère qui était vide et qui ne l'est plus fait
    /// migrer les favoris hérités : le premier pack installé depuis la boutique les rend dessinables.
    func refresh() async {
        guard !isReading else { rereadRequested = true; return }
        guard let reader = currentUserID() else { return }
        isReading = true
        let wasEmpty = shelf?.packs.isEmpty ?? true
        repeat {
            rereadRequested = false
            await read(as: reader)
        } while rereadRequested && currentUserID() == reader
        isReading = false
        if wasEmpty, shelf?.packs.isEmpty == false { await migrateUsage() }
    }

    /// Une lecture : l'appareil, les libellés des humeurs, puis UNE synchronisation conditionnelle. Avant la
    /// toute première synchronisation (premier lancement, hors ligne compris), les packs EMBARQUÉS font l'étagère
    /// (#23734) ; la première réponse du serveur la remplace.
    private func read(as reader: String) async {
        forget(unless: reader)
        if shelf == nil {
            let start = await installed.storedRevisions() ?? embedded()
            await publish(await storedManifests(start), for: reader)
        }
        let lexicons = await lexicons()
        if lexicons != lexiconsRead {
            lexiconsRead = lexicons
            let kept = served
            served = []
            if shelf != nil { await publish(await storedManifests(kept), for: reader) }
        }
        guard let report = try? await installed.sync() else { return }
        await publish(await downloadedManifests(report.revisions), for: reader)
    }

    /// Traduit UNE fois les favoris et les récents hérités du compte ; ne fait rien sans compte.
    func migrateUsage() async {
        guard let account = await account() else { return }
        await usage.migrateLegacyEntries(account: account, translator: translator)
    }

    /// Publie l'étagère de ces manifestes quand elle diffère de celle qui est servie, bâtie hors du fil principal,
    /// et seulement si le lecteur est toujours le compte connecté.
    private func publish(_ revisions: [StickerPackRevision], for reader: String) async {
        let keys = revisions.compactMap { StickerPackRevisionKey(slug: $0.pack, rev: $0.rev) }
        guard keys != served || shelf == nil else { return }
        let language = language()
        let lexicons = lexiconsRead
        let built = await Self.build(revisions, language: language, lexicons: lexicons)
        guard currentUserID() == reader else { return }
        shelf = built
        owner = reader
        served = keys
    }

    /// La table d'alias que l'application embarque (#23999) : un favori rangé avant le découpage thématique des packs
    /// se relit par elle. Lue une fois, hors du fil principal.
    nonisolated static let bundledAliases: StickerPackAliases? = StickerPrefilledCache.bundled()?.aliases

    /// Les packs que l'application embarque (#23734), dans l'ordre de leur index : l'étagère d'avant la première
    /// synchronisation.
    nonisolated static let bundledRevisions: [StickerPackRevisionKey] = StickerPrefilledCache.bundled()?.revisions ?? []

    /// L'index de recherche des 200 gabarits et des packs se bâtit hors du fil principal.
    @concurrent
    nonisolated static func build(_ revisions: [StickerPackRevision], language: String,
                                  lexicons: [StickerMoodLexicon]) async -> StickerInstalledShelf {
        StickerInstalledShelf(revisions: revisions, language: language, lexicons: lexicons, aliases: bundledAliases)
    }

    /// Les manifestes gardés, dans l'ordre de l'étagère ; une version dont le manifeste manque n'est pas montrée.
    private func storedManifests(_ keys: [StickerPackRevisionKey]) async -> [StickerPackRevision] {
        var revisions: [StickerPackRevision] = []
        for key in keys {
            if let revision = await manifests.storedRevision(key) { revisions.append(revision) }
        }
        return revisions
    }

    /// Les manifestes, gardés ou téléchargés une fois pour toutes ; une version qui ne répond pas attend la
    /// synchronisation suivante.
    private func downloadedManifests(_ keys: [StickerPackRevisionKey]) async -> [StickerPackRevision] {
        var revisions: [StickerPackRevision] = []
        for key in keys {
            if let revision = try? await manifests.revision(key) { revisions.append(revision) }
        }
        return revisions
    }

    /// Les libellés des humeurs, lus dans les documents de langue du catalogue gardés sur l'appareil.
    static func catalogueLexicons(store: any StickerCatalogueStoreProviding = StickerCatalogueStore.shared,
                                  language: String = StickerCatalogueInterface.language) async -> [StickerMoodLexicon] {
        let index = await store.searchIndex(languages: StickerCatalogueLanguages.indexed(for: language))
        return (index?.documents ?? []).map { StickerMoodLexicon(lang: $0.lang, moods: $0.moods) }
    }

    /// Le compte actif et SON jeton, lus ensemble : si le compte a changé pendant que le jeton se rafraîchissait,
    /// rien n'est rendu.
    static func currentAccount() async -> StickerLibraryAccount? {
        let origin = MeeshyConfig.shared.serverOrigin
        guard let userID = AuthManager.shared.currentUser?.id, let token = await APIClient.shared.freshAuthToken(),
              AuthManager.shared.currentUser?.id == userID, MeeshyConfig.shared.serverOrigin == origin else { return nil }
        return StickerLibraryAccount(userID: userID, bearerToken: token, serverOrigin: origin)
    }
}

// MARK: - La boutique relit l'étagère (#23147)

extension PackStore where Pack == StickerPack {
    /// Installe ou retire un pack depuis la boutique ou la fiche d'un pack ; un geste que la passerelle a CONFIRMÉ
    /// relit l'étagère des packs installés : le pack installé y entre, le pack retiré la quitte, sans attendre la
    /// prochaine ouverture. Un geste refusé, ou qui n'est pas parti, ne relit rien.
    func toggle(_ pack: StickerPack, refreshing shelf: any InstalledStickerShelfProviding) async {
        guard await toggle(pack) else { return }
        await shelf.refresh()
    }
}
