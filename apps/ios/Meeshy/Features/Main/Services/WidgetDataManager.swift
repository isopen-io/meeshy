import Foundation
import Combine
import WidgetKit
import UIKit
import MeeshySDK
import os

// MARK: - Widget-compatible Codable models (mirrors MeeshyWidgets target)

struct WidgetConversation: Codable, Identifiable {
    let id: String
    let contactName: String
    let contactAvatar: String
    let lastMessage: String
    let timestamp: Date
    let isUnread: Bool
    let isPinned: Bool
    let accentColor: String
}

/// « Mon lien » (planche `Hors-App`, #18873) : l'adresse que le QR du widget encode, et sa forme courte affichée.
/// Miroir : `ProfileLinkCard` (`MeeshyWidgets/MyProfileLinkWidget.swift`).
struct WidgetProfileLink: Codable, Equatable {
    let url: String
    let displayText: String

    init?(username: String?) {
        guard let link = ProfileLink(username: username) else { return nil }
        self.url = link.url.absoluteString
        self.displayText = link.displayText
    }
}

/// Les visites du jour de « Mon lien » (#19489) : le chiffre, le jour UTC où il a été compté et l'adresse qu'il compte —
/// le widget ne le montre que sous CETTE adresse et ce jour-là. Miroir : `ProfileLinkVisitsCard` (`MyProfileLinkWidget`).
struct WidgetProfileLinkVisits: Codable, Equatable {
    let url: String
    let today: Int
    let day: String
}

struct WidgetFavoriteContact: Codable, Identifiable {
    let id: String
    let name: String
    let avatar: String
    /// État de présence sous forme de JETON STABLE (`PresenceState.rawValue` :
    /// `online` / `away` / `idle` / `offline`), jamais un libellé humain.
    ///
    /// Le champ s'appelait `status` et transportait `lastSeenText` — du
    /// FRANÇAIS codé en dur (« En ligne », « Vu il y a 3min ») — pendant que
    /// le widget, seul lecteur, décidait d'allumer sa pastille verte sur
    /// `status == "Online"`. La comparaison ne pouvait donc jamais être vraie :
    /// la pastille de présence du widget Favoris était inatteignable, et un
    /// utilisateur anglophone lisait du français par-dessus le marché.
    ///
    /// Un libellé est une SORTIE ; ce qui franchit un processus doit être une
    /// donnée. Le widget mappe le jeton sur la règle 1/3/5 (`CLAUDE.md` §
    /// User Presence) au moment du rendu, dans sa propre langue.
    let presence: String
    let accentColor: String
}

/// Snapshot Local-First d'une conversation, miroir-é dans l'App Group keyé par
/// `id`, pour que la NSE (notifications) et les widgets résolvent localement les
/// détails de préférence SANS requête serveur. Source de vérité = les
/// préférences LOCALES (`ConversationUserState`), qui peuvent être en avance sur
/// le backend (pas encore synchronisées). Le contrat JSON est dupliqué côté NSE
/// (`ConversationLocalSnapshot`, SDK-free) — même pattern que `WidgetConversation`.
struct ConversationSnapshotPayload: Codable {
    let id: String
    /// Type brut : direct / group / public / global / broadcast / community / channel.
    let type: String
    /// Nom canonique (titre partagé du groupe).
    let title: String?
    /// Renommage LOCAL de l'utilisateur (prioritaire à l'affichage).
    let customName: String?
    let isPinned: Bool
    let isMuted: Bool
    let isArchived: Bool
    let isLocked: Bool
    /// Emoji favori associé à la conversation (classification utilisateur).
    let favoriteEmoji: String?
    /// Nom d'une catégorie CRÉÉE PAR L'UTILISATEUR (nil pour les catégories
    /// induites/prédéfinies — elles ne s'affichent pas entre parenthèses).
    let categoryName: String?
    let accentColor: String?
    let unreadCount: Int
}

// MARK: - WidgetDataManager

/// Bridges the NotificationCoordinator to the widget shared container + WidgetKit timeline reloader.
///
/// The manager is deliberately passive — it receives pushes from `NotificationCoordinator`
/// (the single source of truth for unread counts) and keeps the App Group store aligned.
/// No direct socket subscription, no direct badge write: this class only knows about widgets.
@MainActor
final class WidgetDataManager: NotificationWidgetSink {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = WidgetDataManager()

    /// Toute écriture App Group passe par ici.
    ///
    /// `UserDefaults.set` sur une suite App Group n'écrit PAS en mémoire : il
    /// fait un aller-retour **XPC SYNCHRONE** vers `cfprefsd`
    /// (`CFPrefsPlistSource` → `xpc_connection_send_message_with_reply_sync` →
    /// `mach_msg2_trap`). Si la suspension de l'app tombe pendant cet
    /// aller-retour, le process détient un verrou de préférences au moment où
    /// RunningBoard le suspend, et le système le tue avec **0xDEAD10CC**
    /// (`RUNNINGBOARD 3735883980`) — 5 rapports `.ips` device entre le
    /// 2026-07-31 et le 2026-08-17, dont `Meeshy-2026-08-17-074340` qui montre
    /// la pile exacte : `ConversationListViewModel.syncBadgeOnUnreadChange`
    /// (sink Combine `.debounce(200 ms)`) → `NotificationCoordinator
    /// .registerConversations` → `WidgetDataManager.publishConversations` →
    /// `NSUserDefaults setObject:forKey:` → XPC bloquant.
    ///
    /// Le debounce est précisément ce qui rend l'accident probable : il replante
    /// une écriture jusqu'à 200 ms APRÈS la dernière mutation de la liste,
    /// donc potentiellement dans la fenêtre de suspension ouverte par un
    /// passage en arrière-plan.
    ///
    /// L'assertion de tâche d'arrière-plan demande au système de différer la
    /// suspension jusqu'à `endBackgroundTask` — c'est le remède canonique
    /// d'Apple pour 0xDEAD10CC. Elle est prise et rendue de façon strictement
    /// synchrone autour de l'écriture, donc son budget est de l'ordre de la
    /// milliseconde et elle ne retarde jamais réellement la suspension.
    /// Même parapluie que `BackgroundTransitionCoordinator`.
    private func writingToSharedContainer(_ body: () -> Void) {
        let taskId = UIApplication.shared.beginBackgroundTask(withName: "meeshy.widget.publish")
        defer {
            if taskId != .invalid { UIApplication.shared.endBackgroundTask(taskId) }
        }
        body()
    }

    private let suiteName: String
    /// Seam de test — en production, les dossiers de staging sont résolus
    /// depuis les helpers des consumers (App Group réel).
    private let stagingDirectoriesOverride: [URL]?
    private let conversationsKey = "recent_conversations"
    private let unreadCountKey = "unread_count"
    private let favoritesKey = "favorite_contacts"
    private let profileLinkKey = "my_profile_link"
    private let profileLinkVisitsKey = "my_profile_link_visits"
    private var profileLinkObservation: AnyCancellable?
    private let lastUpdatedKey = "widget_last_updated"
    /// Store keyé `[id: ConversationSnapshotPayload]` — résolution Local-First
    /// des détails de conversation pour la NSE + les widgets.
    private let snapshotsKey = "conversation_snapshots"
    /// Environnement API courant, lu par les extensions (NSE + partage).
    private let apiBaseURLKey = "meeshy_api_base_url"
    /// Borne de taille du store keyé (évite un blob App Group illimité).
    private let snapshotsCap = 500

    private lazy var sharedDefaults: UserDefaults? = {
        UserDefaults(suiteName: suiteName)
    }()

    /// Miroir en mémoire du dernier `publishConversationSnapshots` — évite de
    /// redécoder le blob App Group pour une donnée que ce manager vient tout
    /// juste d'écrire (`conversationToastPresentation`).
    private var lastPublishedSnapshots: [String: ConversationSnapshotPayload] = [:]

    /// Les dernières conversations publiées : verrouiller ou déverrouiller ne
    /// touche pas la liste, et ce qui est sorti doit pourtant suivre le verrou
    /// (#11387, `republishForContentLocks`). Vidé par le wipe de logout.
    private var lastPublishedConversations: [MeeshyConversation] = []

    /// Un chat protégé ne paraît sur aucun widget, pas même par son nom : l'écran d'accueil se voit sans ouvrir l'app
    /// (#26791). Le partage le propose encore ; le cliché de l'extension de notification y lit son verrou (#11387).
    /// `nil` : les verrous ne se lisent pas encore. Rien ne sort alors de l'app ; leur lecture annoncée republie.
    private let contentLocksProvider: @MainActor () -> Set<String>?
    /// #26777 — un chat rangé dans le Kernel ne sort pas du tout de l'app : ni son nom sur l'écran d'accueil, ni sa ligne
    /// parmi les destinataires du partage. Le cliché de l'extension de notification le garde : il y lit son verrou.
    private let kernelChatsProvider: @MainActor () -> Set<String>
    private var contentLockObservation: AnyCancellable?

    private let encoder: JSONEncoder = {
        let enc = MeeshyCoders.encoder(.persistence)
        return enc
    }()

    /// B1 (Prisme Linguistique) — prisme du lecteur, relu à CHAQUE publication.
    ///
    /// Le widget affiche l'aperçu du dernier message : il doit le montrer dans
    /// la langue du lecteur, comme la liste in-app, et non dans celle de
    /// l'expéditeur. `AuthManager.shared` est un singleton `@MainActor` — la
    /// fermeture est un seam de test, pas une indirection de confort : le
    /// bundle de tests publie dans une suite jetable sans compte connecté.
    private let preferredContentLanguagesProvider: @MainActor (String) -> [String]

    /// Même autorité de présence que la liste de conversations
    /// (`ConversationListView` → `PresenceManager.presenceState(for:)`), et
    /// pour la même raison que le prisme ci-dessus : ce que le widget affiche
    /// doit être ce que l'app affiche.
    ///
    /// Repli sur `conv.lastSeenPresence` quand le manager ne suit pas ce
    /// pair — un contact épinglé jamais croisé depuis le lancement n'est pas
    /// « hors ligne », il est simplement inconnu du temps réel, et son
    /// horodatage REST reste la meilleure donnée disponible.
    private let presenceStateProvider: @MainActor (String) -> PresenceState?

    /// Le compte au nom duquel le cliché de partage est déposé (#10947) — un
    /// cliché sans propriétaire ne s'écrit pas.
    private let shareDirectoryOwner: @MainActor () -> String?
    /// Les personnes à qui écrire, depuis LEURS caches (amis acceptés, carnet
    /// apparié) — la même lecture que l'écran de partage de l'app.
    private let shareDirectoryPeople: @MainActor (String) async -> [ShareRecipient]
    /// « Ajouter au Kernel » de l'extension de partage (#26192) suit la loi de l'app.
    private let shareOffersKernel: @MainActor () -> Bool

    private convenience init() {
        self.init(suiteName: UserPreferencesManager.appGroupSuiteName)
    }

    /// Init de test (fiche appgroup-01) — suite UserDefaults et dossiers de
    /// staging injectés pour vérifier `wipeAll()` sans toucher l'App Group réel.
    init(
        suiteName: String,
        stagingDirectories: [URL]? = nil,
        preferredContentLanguages: @escaping @MainActor (String) -> [String] = {
            ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message, in: $0)
        },
        presenceState: @escaping @MainActor (String) -> PresenceState? = {
            PresenceManager.shared.knownPresenceState(for: $0)
        },
        shareDirectoryOwner: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        shareDirectoryPeople: @escaping @MainActor (String) async -> [ShareRecipient] = {
            await LiveShareRecipientDirectory().cachedPeople(currentUserId: $0)
        },
        shareOffersKernel: @escaping @MainActor () -> Bool = {
            KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered)
        },
        contentLocks: @escaping @MainActor () -> Set<String>? = {
            ConversationLockManager.shared.readContentLockedIds
        },
        kernelChats: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.possibleKernelConversationIds },
        contentLockChanges: NotificationCenter = .default
    ) {
        self.contentLocksProvider = contentLocks
        self.kernelChatsProvider = kernelChats
        self.preferredContentLanguagesProvider = preferredContentLanguages
        self.presenceStateProvider = presenceState
        self.shareDirectoryOwner = shareDirectoryOwner
        self.shareDirectoryPeople = shareDirectoryPeople
        self.shareOffersKernel = shareOffersKernel
        self.suiteName = suiteName
        self.stagingDirectoriesOverride = stagingDirectories
        contentLockObservation = contentLockChanges
            .publisher(for: .conversationContentLocksDidChange)
            // Un Kernel de nouveau servi retire ses chats du partage.
            .merge(with: contentLockChanges.publisher(for: GatewayCapabilityMemory.didChange))
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.republishForContentLocks() }
    }

    private func hidesContent(of conversationId: String, lockedIds: Set<String>) -> Bool {
        ConversationLockManager.hidesContent(of: conversationId, lockedConversationIds: lockedIds)
    }

    /// Republie ce qui est déjà sorti avec le verrou du moment (#11387). Rien
    /// après le wipe de logout, ni sans compte connecté (la déconnexion lève
    /// aussi tous les verrous) : les conversations du compte sortant ne
    /// ressortent jamais.
    func republishForContentLocks() {
        guard !lastPublishedConversations.isEmpty,
              let owner = shareDirectoryOwner(), !owner.isEmpty else { return }
        publishConversations(lastPublishedConversations)
        publishFavoriteContacts(lastPublishedConversations)
        reloadTimelines()
    }

    /// Les dossiers App Group qui portent du contenu du compte connecté.
    nonisolated static func accountStagingDirectories() -> [URL] {
        [
            SharePendingSendConsumer.directoryURL(),
            SharePendingSendConsumer.mediaDirectoryURL(),
            NSEPendingMessageConsumer.directoryURL(),
            NSEPendingPostConsumer.directoryURL(),
            ShareRelayHandoff.directoryURL(),
            ShareComposeHandoffConsumer.directoryURL(),
        ].compactMap { $0 }
    }

    /// Ce que l'app tient EN MÉMOIRE des fiches de l'extension — un relais servi,
    /// un studio armé — part avec le compte sortant (#10978, #10986).
    static func forgetHeldShares(
        relay: ShareRelayConsumer = .shared,
        compose: ShareComposeHandoffConsumer = .shared
    ) {
        relay.forget()
        compose.forget()
    }

    /// appgroup-01 — wipe de logout (exigence `NotificationWidgetSink`).
    ///
    /// Purge les clés widget de l'App Group ET les dossiers de staging
    /// (partages différés, blobs NSE) : le contenu du compte sortant ne doit
    /// ni rester affiché sur l'écran d'accueil ni être rejoué sous le compte
    /// suivant. Ne touche PAS `meeshy_api_base_url` (environnement, pas une
    /// donnée de compte) ni `meeshy_active_user_id` (effacé par son setter au
    /// logout) ; la base GRDB App Group est purgée par `wireOutboxLogoutHook`.
    func wipeAll() {
        if let defaults = sharedDefaults {
            let accountKeys = [
                conversationsKey, snapshotsKey, favoritesKey, profileLinkKey, profileLinkVisitsKey, lastUpdatedKey,
                ClosePeopleWidgetKeys.defaultsKey, GameFlameWidgetKeys.defaultsKey,
                unreadCountKey, WidgetActionFlusher.pendingMarkReadKey,
                ShareDirectorySnapshot.defaultsKey,
            ]
            for key in accountKeys {
                defaults.removeObject(forKey: key)
            }
            lastPublishedSnapshots = [:]
        }
        lastPublishedConversations = []
        Self.forgetHeldShares()
        let stagingDirs = stagingDirectoriesOverride ?? Self.accountStagingDirectories()
        for dir in stagingDirs {
            do {
                try FileManager.default.removeItem(at: dir)
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                // Rien à purger — état déjà propre.
                _ = error
            } catch {
                Logger.widgetData.error("wipeAll: staging dir \(dir.lastPathComponent, privacy: .public) not removed: \(error.localizedDescription, privacy: .public)")
            }
        }
        reloadTimelines()
    }

    // MARK: - Environnement API

    /// Miroir de l'environnement API courant dans l'App Group.
    ///
    /// `NSEDataSync.resolveApiBaseURL` documente depuis toujours que « l'app
    /// principale écrit `meeshy_api_base_url` » — sans qu'aucun code ne l'ait
    /// jamais écrite : la NSE retombait donc systématiquement sur la
    /// production. Bénin pour elle (son repli EST la production), mais
    /// l'extension de partage lit la même clé et posterait, en Debug, vers
    /// `gate.meeshy.me` au lieu de `localhost:3000`. Écrire cette clé corrige
    /// les deux extensions d'un coup.
    ///
    /// Les lecteurs valident la valeur contre une allowlist et retombent sur la
    /// production si elle en sort — un environnement inattendu ne peut donc pas
    /// détourner un partage vers un hôte arbitraire.
    ///
    /// Au démarrage à froid, publiée par `finishLaunch` une fois l'écran de
    /// lancement levé, la liste rendue (#11558) : l'assertion d'arrière-plan
    /// (`beginBackgroundTask`) est un XPC synchrone sur le fil principal, et
    /// seules les extensions lisent la valeur, déjà écrite au lancement
    /// précédent. L'ouverture du groupe d'app et l'écriture partent sur la file
    /// `AppGroupIO` ; l'assertion court jusqu'à l'écriture faite.
    func publishAPIBaseURL(_ origin: String = MeeshyConfig.shared.serverOrigin, io: AppGroupIO = .shared) {
        let suiteName = suiteName
        let key = apiBaseURLKey
        let taskId = UIApplication.shared.beginBackgroundTask(withName: "meeshy.widget.publish")
        io.enqueue {
            UserDefaults(suiteName: suiteName)?.set(origin, forKey: key)
            Task { @MainActor in
                if taskId != .invalid { UIApplication.shared.endBackgroundTask(taskId) }
            }
        }
    }

    // MARK: - NotificationWidgetSink

    func publishConversations(_ conversations: [MeeshyConversation]) {
        lastPublishedConversations = conversations
        guard let lockedIds = contentLocksProvider() else { return }
        let kernelIds = kernelChatsProvider()
        let shareable = conversations.filter { !kernelIds.contains($0.id) }
        let widgetConversations = shareable
            .filter { !hidesContent(of: $0.id, lockedIds: lockedIds) }
            .sorted { ($0.userState.isPinned ? 0 : 1, $0.lastMessageAt) < ($1.userState.isPinned ? 0 : 1, $1.lastMessageAt) }
            .reversed()
            // 50 et non 10 : l'extension de partage lit cette MÊME clé pour
            // proposer ses destinations, et 10 conversations font une liste
            // frustrante. Les widgets tranchent au rendu (`.prefix(2)` /
            // `.prefix(5)` dans MeeshyWidgets.swift) et ne présument jamais de
            // la longueur du tableau — le changement leur est transparent.
            .prefix(50)
            .map { conv in
                WidgetConversation(
                    id: conv.id,
                    contactName: conv.displayName,
                    contactAvatar: conv.type == .group ? "person.3.fill" : "person.circle.fill",
                    lastMessage: formatLastMessage(conv, preferredLanguages: preferredContentLanguagesProvider(conv.id)),
                    timestamp: conv.lastMessageAt,
                    isUnread: conv.userState.unreadCount > 0,
                    isPinned: conv.userState.isPinned,
                    accentColor: conv.accentColor
                )
            }

        guard let defaults = sharedDefaults,
              let data = encoder.encodeOrLog(widgetConversations, field: "widget conversations", logger: Logger.widgetData) else { return }

        writingToSharedContainer {
            defaults.set(data, forKey: conversationsKey)
            defaults.set(Date().timeIntervalSince1970, forKey: lastUpdatedKey)
        }

        // Store keyé Local-First (toutes conversations, prefs complètes) — la
        // NSE l'interroge par conversationId pour résoudre customName + badges
        // sans requête serveur. La résolution du nom de catégorie UTILISATEUR
        // est async (acteur `UserCategoryStore`) ; le publish keyé attend donc
        // un Task, le store array du widget reste synchrone ci-dessus.
        Task { [conversations, shareable] in
            let userCategoryNamesById = await Self.resolveUserCategoryNames()
            self.publishConversationSnapshots(conversations, categoryNamesById: userCategoryNamesById)
            await self.publishShareDirectory(shareable)
        }
    }

    /// **Les destinataires de l'extension de partage** (#10947) — ce que l'app
    /// sait déjà, déposé dans l'App Group pour que la feuille « Envoyer avec
    /// Meeshy » s'ouvre sur une liste (cache d'abord) : les conversations de la
    /// liste, dans son ordre, et les personnes de ses caches. Au nom du compte
    /// connecté — l'extension n'en montre rien sous un autre compte.
    func publishShareDirectory(_ conversations: [MeeshyConversation]) async {
        guard let owner = shareDirectoryOwner(), !owner.isEmpty else { return }
        let people = await shareDirectoryPeople(owner)
        let snapshot = ShareDirectorySnapshot.make(
            ownerUserId: owner,
            savedAt: Date(),
            conversations: conversations.filter(\.isActive).map { ShareRecipient(conversation: $0) },
            people: people,
            offersKernel: shareOffersKernel(),
            keptInKernel: kernelChatsProvider()
        )
        guard let defaults = sharedDefaults, let data = snapshot.encoded() else { return }
        writingToSharedContainer { defaults.set(data, forKey: ShareDirectorySnapshot.defaultsKey) }
    }

    /// `[sectionId: nom]` des catégories CRÉÉES PAR L'UTILISATEUR uniquement
    /// (source `UserCategoryStore`). Les catégories induites/prédéfinies n'y
    /// figurent pas → elles ne s'afficheront pas entre parenthèses.
    private static func resolveUserCategoryNames() async -> [String: String] {
        let categories = await UserCategoryStore.shared.categories()
        return Dictionary(categories.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
    }

    /// Miroir-e le détail keyé des conversations (prefs LOCALES) dans l'App
    /// Group pour la NSE et les widgets. Map depuis `ConversationUserState`
    /// (source de vérité locale, possiblement non encore synchronisée backend).
    func publishConversationSnapshots(
        _ conversations: [MeeshyConversation],
        categoryNamesById: [String: String]
    ) {
        guard let defaults = sharedDefaults, let lockedIds = contentLocksProvider() else { return }
        let snapshots: [String: ConversationSnapshotPayload] = conversations
            .prefix(snapshotsCap)
            .reduce(into: [:]) { acc, conv in
                let isLocked = conv.userState.isLocked || hidesContent(of: conv.id, lockedIds: lockedIds)
                // #26800 — une conversation protégée ne laisse au groupe d'apps que son verrou et ses compteurs.
                let categoryName = isLocked ? nil : conv.userState.sectionId.flatMap { categoryNamesById[$0] }
                acc[conv.id] = ConversationSnapshotPayload(
                    id: conv.id,
                    type: conv.type.rawValue,
                    title: isLocked ? nil : conv.title,
                    customName: isLocked ? nil : conv.userState.customName,
                    isPinned: conv.userState.isPinned,
                    isMuted: conv.userState.isMuted,
                    isArchived: conv.userState.isArchived,
                    isLocked: isLocked,
                    favoriteEmoji: isLocked ? nil : conv.userState.reaction,
                    categoryName: categoryName,
                    accentColor: isLocked ? nil : conv.accentColor,
                    unreadCount: conv.userState.unreadCount
                )
            }
        lastPublishedSnapshots = snapshots
        guard let data = encoder.encodeOrLog(snapshots, field: "widget snapshots", logger: Logger.widgetData) else { return }
        writingToSharedContainer { defaults.set(data, forKey: snapshotsKey) }
    }

    /// Résolution Local-First **synchrone** de la présentation d'une
    /// conversation (nom renommé + emoji favori) pour les toasts in-app, depuis
    /// le store keyé App Group `conversation_snapshots` que ce manager maintient
    /// déjà (`publishConversationSnapshots`). Réutilise l'infra existante —
    /// aucune nouvelle source de données. Retourne `nil` si la conversation n'a
    /// pas (encore) de snapshot local → le toast retombe sur le titre serveur.
    func conversationToastPresentation(
        forId id: String
    ) -> NotificationToastManager.ConversationPresentation? {
        let payload: ConversationSnapshotPayload?
        if let cached = lastPublishedSnapshots[id] {
            payload = cached
        } else {
            guard let defaults = sharedDefaults,
                  let data = defaults.data(forKey: snapshotsKey),
                  let snapshots = JSONDecoder().decodeOrLog(
                      [String: ConversationSnapshotPayload].self, from: data,
                      field: "widget snapshots", logger: Logger.widgetData
                  ) else { return nil }
            lastPublishedSnapshots = snapshots
            payload = snapshots[id]
        }
        guard let payload else { return nil }

        let custom = payload.customName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let canonical = payload.title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = (custom?.isEmpty == false ? custom : canonical) ?? ""
        guard !name.isEmpty else { return nil }

        return NotificationToastManager.ConversationPresentation(
            name: name,
            favoriteEmoji: payload.favoriteEmoji
        )
    }

    /// Publie les contacts épinglés (conversations DIRECTES uniquement,
    /// plafonné à 8) dans le container `group.me.meeshy.apps` sous la clé
    /// `favorite_contacts`.
    ///
    /// C'est LA SOURCE DE VÉRITÉ que `MeeshyAppIntents.ContactQuery`
    /// (`entities(for:)` + `suggestedEntities()`) lit pour ré-hydrater les
    /// raccourcis Siri enregistrés, et que le widget Favoris affiche. Ne
    /// JAMAIS changer `favoritesKey` ni le format JSON (`WidgetFavoriteContact`
    /// ↔ `ContactData`) sans mettre à jour `MeeshyAppIntents.swift` — un
    /// désaccord rend tout raccourci silencieusement orphelin (liste vide,
    /// pas d'erreur). Gardes : `DeepLinkSurfaceRoutingGuardTests` +
    /// `WidgetDataManagerTests.test_publishFavoriteContacts_*`.
    ///
    /// - Parameter conversations: Conversations candidates (le filtre
    ///   épinglé + directe, sans les chats protégés, et le cap à 8 sont appliqués ici)
    func publishFavoriteContacts(_ conversations: [MeeshyConversation]) {
        guard let lockedIds = contentLocksProvider() else { return }
        let favorites = conversations
            .filter { $0.userState.isPinned && $0.type == .direct && !hidesContent(of: $0.id, lockedIds: lockedIds) }
            .prefix(8)
            .map { conv in
                WidgetFavoriteContact(
                    id: conv.id,
                    name: conv.displayName,
                    avatar: "person.circle.fill",
                    presence: resolvePresence(conv).rawValue,
                    accentColor: conv.accentColor
                )
            }

        guard let defaults = sharedDefaults,
              let data = encoder.encodeOrLog(favorites, field: "widget favorites", logger: Logger.widgetData) else { return }

        writingToSharedContainer { defaults.set(data, forKey: favoritesKey) }
    }

    /// « Mon lien » : l'adresse courte de MON profil, que le widget montre en QR sans ouvrir l'app. Un compte sans
    /// pseudo — ou aucun compte — la retire : le widget dit alors d'ouvrir Meeshy, il n'invente rien.
    func publishProfileLink(username: String?) {
        guard let defaults = sharedDefaults else { return }
        let key = profileLinkKey
        if let link = WidgetProfileLink(username: username),
           let data = encoder.encodeOrLog(link, field: "widget profile link", logger: Logger.widgetData) {
            writingToSharedContainer { defaults.set(data, forKey: key) }
        } else {
            let visitsKey = profileLinkVisitsKey
            writingToSharedContainer {
                defaults.removeObject(forKey: key)
                defaults.removeObject(forKey: visitsKey)
            }
        }
        WidgetCenter.shared.reloadTimelines(ofKind: "MyProfileLink")
    }

    /// « Mon lien · 57 visites aujourd'hui » : le chiffre du jour que la passerelle a servi à MON compte (#19206), rien
    /// d'autre — ni la série, ni le mois. Sans chiffre du jour, le widget s'en passe.
    func publishProfileLinkVisits(_ reading: ProfileLinkVisitsReading, for link: ProfileLink) {
        guard let defaults = sharedDefaults else { return }
        let key = profileLinkVisitsKey
        if let today = reading.today,
           let data = encoder.encodeOrLog(WidgetProfileLinkVisits(url: link.url.absoluteString, today: today, day: reading.day),
                                          field: "widget profile link visits", logger: Logger.widgetData) {
            writingToSharedContainer { defaults.set(data, forKey: key) }
        } else {
            writingToSharedContainer { defaults.removeObject(forKey: key) }
        }
        WidgetCenter.shared.reloadTimelines(ofKind: "MyProfileLink")
    }

    /// « Mes proches » (#19524) : Proche et au-dessus, déjà projetés par `ClosePeopleWidgetProjection`. Le même
    /// cliché sert le raccourci Talkie. Une liste vide le retire : le widget dit alors qu'il n'a personne.
    func publishClosePeople(_ people: [WidgetClosePerson]) {
        guard let defaults = sharedDefaults else { return }
        let key = ClosePeopleWidgetKeys.defaultsKey
        let capped = Array(people.prefix(ClosePeopleWidgetKeys.publishedCap))
        if !capped.isEmpty,
           let data = encoder.encodeOrLog(capped, field: "widget close people", logger: Logger.widgetData) {
            writingToSharedContainer { defaults.set(data, forKey: key) }
        } else {
            writingToSharedContainer { defaults.removeObject(forKey: key) }
        }
        WidgetCenter.shared.reloadTimelines(ofKind: ClosePeopleWidgetKeys.kind)
    }

    /// « Ma Flamme » (#20562) : la Flamme et les actes du jour lus dans le cache du Jeu, ou « Jeu masqué », qui vide le
    /// widget. `MenuActsRingStore` ne publie que ce qui change.
    func publishGameFlame(_ state: WidgetGameFlameState) {
        guard let defaults = sharedDefaults,
              let data = encoder.encodeOrLog(state, field: "widget game flame", logger: Logger.widgetData) else { return }
        let key = GameFlameWidgetKeys.defaultsKey
        writingToSharedContainer { defaults.set(data, forKey: key) }
        WidgetCenter.shared.reloadTimelines(ofKind: GameFlameWidgetKeys.kind)
    }

    /// La présence servie d'une personne, telle que les widgets la publient (`nil` : inconnue).
    func servedPresence(of userId: String) -> PresenceState? {
        presenceStateProvider(userId)
    }

    /// Suit le pseudo du compte connecté : le widget « Mon lien » change avec le compte et le pseudo.
    func followProfileLink(
        _ usernames: AnyPublisher<String?, Never> = AuthManager.shared.$currentUser.map { $0?.username }.eraseToAnyPublisher()
    ) {
        profileLinkObservation = usernames
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] username in
                MainActor.assumeIsolated { self?.publishProfileLink(username: username) }
            }
    }

    func publishUnreadCount(_ count: Int) {
        writingToSharedContainer { sharedDefaults?.set(max(count, 0), forKey: unreadCountKey) }
    }

    func reloadTimelines() {
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: - Private

    /// Présence d'un pair, temps réel d'abord, horodatage REST ensuite.
    ///
    /// L'ordre compte : `PresenceManager` intègre `presence:snapshot`,
    /// `user:status` et la preuve d'activité `typing:start`, donc il sait des
    /// choses que `lastSeenAt` — figé à la dernière réponse REST — ignore.
    private func resolvePresence(_ conv: MeeshyConversation) -> PresenceState {
        if let userId = conv.participantUserId,
           let live = presenceStateProvider(userId) {
            return live
        }
        return conv.lastSeenPresence ?? .offline
    }

    /// B1 (Prisme Linguistique) — l'aperçu publié dans l'App Group passe par
    /// `resolvedLastMessagePreview`, comme la ligne de liste in-app.
    ///
    /// Ce texte quitte l'app : il s'affiche sur l'écran d'accueil, hors de
    /// portée de toute résolution ultérieure. Le publier brut montrait le
    /// dernier message dans la langue de l'EXPÉDITEUR pendant que la même
    /// conversation, ouverte dans l'app, affichait sa traduction.
    ///
    /// Et pour la même raison, un message qui disparaît n'y laisse que son
    /// libellé de protection (#9622, `OutsidePreview`) : l'écran d'accueil n'a
    /// aucune couche sécurisée, et garde le texte jusqu'au prochain
    /// rafraîchissement — après la destruction du message.
    private func formatLastMessage(
        _ conv: MeeshyConversation,
        preferredLanguages: [String]
    ) -> String {
        if let preview = OutsidePreview.lastMessage(of: conv, preferredLanguages: preferredLanguages),
           !preview.isEmpty {
            if let sender = conv.lastMessageSenderName, conv.type != .direct {
                return "\(sender): \(preview)"
            }
            return preview
        }
        if conv.lastMessageAttachmentCount > 0 {
            // Composé DANS l'app, donc localisable ici : la cible widget n'a
            // pas de catalogue pour les sept langues, celle-ci l'a. Le pluriel
            // passe par le catalogue (`.xcstrings` porte les variations) et
            // non par un `count > 1 ? "s" : ""` — qui ne vaut que pour
            // l'anglais et se trompe déjà en français pour zéro.
            return String(
                localized: "widget.lastMessage.attachments",
                defaultValue: "[\(conv.lastMessageAttachmentCount) attachments]"
            )
        }
        return ""
    }
}

// MARK: - Logger Extension

private extension Logger {
    nonisolated static let widgetData = MeeshyLog.logger(.widgetData)
}
