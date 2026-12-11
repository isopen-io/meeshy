import Foundation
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
/// AUSSITÔT, sans réseau ; puis UNE synchronisation conditionnelle (304 quand rien n'a changé) et les manifestes
/// qui manquent la refont. Une relecture qui échoue ne retire rien de ce qui est servi. Un pack retiré n'est plus
/// dans la liste rendue : il quitte l'étagère.
///
/// Les humeurs se libellent par les documents de langue du catalogue (cache d'abord) : aucun manifeste ne les
/// porte. La migration UNIQUE des favoris et des récents hérités passe par la route de la passerelle, jamais par
/// une table côté client.
@MainActor
final class InstalledStickerShelfStore: ObservableObject, InstalledStickerShelfProviding {
    static let shared = InstalledStickerShelfStore()

    @Published private(set) var shelf: StickerInstalledShelf?
    private var isReading = false

    private let installed: any StickerInstalledRevisionsSyncing
    private let manifests: any StickerPackRevisionStoreProviding
    private let lexicons: @MainActor () async -> [StickerMoodLexicon]
    private let language: @MainActor () -> String
    private let usage: StickerUsageStore
    private let translator: any StickerLegacyIdentityTranslating
    private let account: @MainActor () async -> StickerLibraryAccount?

    init(installed: any StickerInstalledRevisionsSyncing = StickerInstalledRevisionsSync.shared,
         manifests: any StickerPackRevisionStoreProviding = StickerPackRevisionStore.shared,
         lexicons: @escaping @MainActor () async -> [StickerMoodLexicon] = { await InstalledStickerShelfStore.catalogueLexicons() },
         language: @escaping @MainActor () -> String = { StickerCatalogueInterface.language },
         usage: StickerUsageStore = .shared,
         translator: any StickerLegacyIdentityTranslating = StickerLegacyIdentities.shared,
         account: @escaping @MainActor () async -> StickerLibraryAccount? = { await InstalledStickerShelfStore.currentAccount() }) {
        self.installed = installed
        self.manifests = manifests
        self.lexicons = lexicons
        self.language = language
        self.usage = usage
        self.translator = translator
        self.account = account
    }

    /// Une classe de l'app est isolée au MainActor par défaut : sans ceci, sa libération passerait par
    /// l'exécuteur principal.
    nonisolated deinit {}

    /// L'appareil d'abord, puis le serveur. Un appel pendant une lecture en cours ne fait rien.
    func refresh() async {
        guard !isReading else { return }
        isReading = true
        defer { isReading = false }
        let lexicons = await lexicons()
        if shelf == nil, let stored = await installed.storedRevisions() {
            publish(await storedManifests(stored), lexicons: lexicons)
        }
        guard let report = try? await installed.sync() else { return }
        guard report.changed || shelf == nil else { return }
        publish(await downloadedManifests(report.revisions), lexicons: lexicons)
    }

    /// Traduit UNE fois les favoris et les récents hérités du compte ; ne fait rien sans compte.
    func migrateUsage() async {
        guard let account = await account() else { return }
        await usage.migrateLegacyEntries(account: account, translator: translator)
    }

    private func publish(_ revisions: [StickerPackRevision], lexicons: [StickerMoodLexicon]) {
        shelf = StickerInstalledShelf(revisions: revisions, language: language(), lexicons: lexicons)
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
        guard let userID = AuthManager.shared.currentUser?.id, let token = await APIClient.shared.freshAuthToken(),
              AuthManager.shared.currentUser?.id == userID else { return nil }
        return StickerLibraryAccount(userID: userID, bearerToken: token, serverOrigin: MeeshyConfig.shared.serverOrigin)
    }
}
