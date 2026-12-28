import Combine
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Les cercles de mes liens, tels que servis, remis à tous les avatars de l'app (#20178). Le cache d'abord (la liste
/// que « Mes cercles » garde), puis une revalidation par session, puis chaque élévation reçue en direct. Aucun niveau
/// n'est inventé : une personne absente des liens servis n'a pas de pastille, ni moi-même.
@MainActor
final class AvatarCircleDirectory: ObservableObject {
    /// L'annuaire de la session : la racine le charge, les cellules UIKit du fil le relaient.
    static let shared = AvatarCircleDirectory()

    @Published private(set) var levels = AvatarCircleLevels.none
    private var served: [String: RelationLevel] = [:]
    private var loadedFor: String?
    private var cancellable: AnyCancellable?
    private let relations: RelationsProviding

    init(levelEvents: AnyPublisher<RelationLevelRaisedEvent, Never> = RelationEvents.levelRaised,
         relations: RelationsProviding = RelationsService.shared) {
        self.relations = relations
        let (raises, relay) = AsyncStream<RelationLevelRaisedEvent>.makeStream(bufferingPolicy: .unbounded)
        let subscription = levelEvents.sink { relay.yield($0) }
        let listening = Task { [weak self] in
            for await event in raises {
                await self?.applyRaise(event)
            }
        }
        cancellable = AnyCancellable {
            subscription.cancel()
            relay.finish()
            listening.cancel()
        }
    }

    /// Une élévation reçue se peint aussitôt, puis les liens servis se relisent pour réécrire le cache (#24850) ; les
    /// élévations se traitent dans l'ordre d'arrivée, une à la fois.
    private func applyRaise(_ event: RelationLevelRaisedEvent) async {
        let viewerId = AuthManager.shared.currentUser?.id
        receive(event, viewerId: viewerId)
        await revalidate(viewerId: viewerId)
    }

    nonisolated deinit {}

    static func levels(from links: [RelationLink], viewerId: String?) -> AvatarCircleLevels {
        AvatarCircleLevels(table(from: links, viewerId: viewerId))
    }

    private static func table(from links: [RelationLink], viewerId: String?) -> [String: RelationLevel] {
        links.reduce(into: [:]) { table, link in
            guard link.userId != viewerId, link.effectiveLevel > .public else { return }
            table[link.userId] = link.effectiveLevel
        }
    }

    func apply(links: [RelationLink], viewerId: String?) {
        served = Self.table(from: links, viewerId: viewerId)
        publish()
    }

    func receive(_ event: RelationLevelRaisedEvent, viewerId: String?) {
        guard event.userId != viewerId else { return }
        served[event.userId] = event.level
        publish()
    }

    /// Un lien baissé ou coupé depuis un autre de mes appareils (#19366) : le niveau servi se peint, rien ne se relit.
    func lower(_ userId: String, to level: RelationLevel) {
        served[userId] = level >= .acquaintance ? level : nil
        publish()
    }

    func reset() {
        served = [:]
        loadedFor = nil
        publish()
    }

    /// Une fois par compte connecté : le cache, puis le serveur ; un autre compte repart de zéro.
    func load(viewerId: String?) async {
        guard let viewerId, !viewerId.isEmpty else { return reset() }
        guard loadedFor != viewerId else { return }
        if loadedFor != nil { reset() }
        loadedFor = viewerId
        let store = await CirclesLinkStore.live()
        if let cached = await store.loadIgnoringExpiry(for: CirclesViewModel.cacheKey) {
            apply(links: cached.items, viewerId: viewerId)
        }
        await revalidate(viewerId: viewerId)
    }

    /// Les liens servis remplacent ceux de la mémoire ET du cache (#24850) : une élévation reçue en direct se relit
    /// ici, et la relance suivante peint le niveau monté au lieu de celui d'avant. Un échec garde ce qui est affiché.
    func revalidate(viewerId: String?) async {
        let fresh: [RelationLink]
        do {
            fresh = try await relations.links()
        } catch {
            return
        }
        guard loadedFor == nil || loadedFor == viewerId else { return }
        apply(links: fresh, viewerId: viewerId)
        let store = await CirclesLinkStore.live()
        await bestEffort("avatarCircleDirectory.links.save", category: .cache) {
            try await store.save(fresh, for: CirclesViewModel.cacheKey)
        }
    }

    private func publish() {
        let next = AvatarCircleLevels(served)
        if next != levels { levels = next }
    }
}

/// L'injection unique des cercles dans l'environnement des avatars, rechargée au changement de compte. Un autre
/// compte repart de zéro (`load(viewerId:)`), une déconnexion vide l'annuaire.
struct AvatarCircleEnvironment: ViewModifier {
    @ObservedObject private var directory: AvatarCircleDirectory
    let viewerId: String?

    init(viewerId: String?, directory: AvatarCircleDirectory = .shared) {
        self.viewerId = viewerId
        _directory = ObservedObject(wrappedValue: directory)
    }

    func body(content: Content) -> some View {
        content
            .modifier(AvatarCircleRelay(levels: directory.levels))
            .task(id: viewerId) { await directory.load(viewerId: viewerId) }
    }
}

/// Les cercles remis aux avatars d'un arbre que l'environnement de la racine ne traverse pas (#24679) : une cellule
/// `UIHostingConfiguration` du fil est un hôte à part, et sans ce relais aucune pastille de cercle ne s'y peindrait.
/// Il porte une VALEUR, jamais l'annuaire observé : une cellule ne se réévalue pas à chaque élévation reçue, elle
/// relit les niveaux à sa prochaine configuration.
struct AvatarCircleRelay: ViewModifier {
    let levels: AvatarCircleLevels

    func body(content: Content) -> some View {
        content
            .environment(\.avatarCircleLevels, levels)
            .environment(\.avatarCircleTap, AvatarCircleTap { userId, _ in OurCircleChipPresenter.present(userId: userId) })
    }
}

// MARK: - La pastille de cercle ouvre « Notre cercle »

/// Toucher la pastille de cercle d'un avatar — en bas à gauche, partout où elle se peint (listes, conversations, Feed,
/// fiche) — ouvre « Notre cercle » avec cette personne : la vue du lien d'amitié, la même que la pilule de sa fiche.
/// Elle se pose par-dessus ce qui est DÉJÀ présenté (une fiche ouverte en feuille, par exemple) : une feuille SwiftUI
/// posée à la racine ne s'ouvrirait pas sous une autre feuille.
@MainActor
enum OurCircleChipPresenter {
    static func present(userId: String) {
        guard !userId.isEmpty, let window = DeviceLayout.activeWindow, let root = window.rootViewController else { return }
        let host = sequence(first: root, next: \.presentedViewController).reduce(root) { _, next in next }
        // Une seconde touche pendant que la feuille monte n'en empile pas une autre.
        guard !(host is OurCircleChipHostingController) else { return }
        let sheet = OurCircleChipHostingController(rootView: OurCircleChipSheet(userId: userId))
        sheet.overrideUserInterfaceStyle = window.overrideUserInterfaceStyle
        sheet.modalPresentationStyle = .pageSheet
        if let feuille = sheet.sheetPresentationController {
            feuille.detents = [.large()]
            feuille.prefersGrabberVisible = true
        }
        host.present(sheet, animated: !UIAccessibility.isReduceMotionEnabled)
    }
}

/// L'hôte UIKit de « Notre cercle » ouvert par la pastille : un type à lui, pour qu'un double toucher se reconnaisse.
final class OurCircleChipHostingController: UIHostingController<OurCircleChipSheet> {
    nonisolated deinit {}
}

/// « Notre cercle » d'une personne, ouvert depuis sa pastille : le modèle partagé avec sa fiche (`ProfileCircleModels`,
/// cache d'abord), chargé à l'ouverture ; son nom et son accent relus du profil que l'app a mis en cache.
struct OurCircleChipSheet: View {
    @StateObject private var viewModel: ProfileCircleViewModel
    @State private var displayName = ""
    @State private var accentHex: String?

    init(userId: String) {
        _viewModel = StateObject(wrappedValue: ProfileCircleModels.model(for: userId))
    }

    var body: some View {
        OurCircleSheet(viewModel: viewModel, displayName: displayName, accentHex: accentHex)
            .task(id: viewModel.userId) {
                await readIdentity()
                await viewModel.load()
            }
    }

    private func readIdentity() async {
        switch await CacheCoordinator.shared.profiles.load(for: viewModel.userId) {
        case .fresh(let users, _), .stale(let users, _):
            guard let user = users.first else { return }
            let name = user.displayName ?? user.username
            displayName = name
            accentHex = ProfileAccent.hex(chosen: user.profileAccentColor, userId: user.id, name: name)
        case .expired, .empty:
            break
        }
    }
}
