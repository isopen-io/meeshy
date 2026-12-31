import Combine
import Foundation
import MeeshySDK

/// Ce que l'app sait de MON partage du mode de déplacement (#18742) : la coupure GLOBALE servie par la passerelle
/// (`nil` tant qu'elle n'a pas été lue — rien ne part alors) et les Sangs à qui je l'ai ouvert depuis cet appareil.
/// Le téléphone ne lit l'activité que si les deux le demandent : partage global actif ET au moins une personne. C'est
/// ce qui retient la demande d'autorisation « Mouvements et forme » jusqu'au premier Sang ouvert, jamais au démarrage.
///
/// Les personnes ouvertes sont un RELEVÉ LOCAL, pas une source de vérité : la passerelle seule décide qui reçoit l'état
/// (accord par personne stocké). Le relevé se corrige à chaque lecture d'une fiche ; après une réinstallation, il
/// repart vide jusqu'à la première fiche ouverte.
@MainActor
final class MotionSharingStore: ObservableObject {

    static let shared = MotionSharingStore(openedStorage: UserDefaultsMotionOpenedPeers())

    @Published private(set) var sharingEnabled: Bool?
    @Published private(set) var openedPeers: Set<String>

    private let openedStorage: MotionOpenedPeersStoring

    nonisolated deinit {}

    init(sharingEnabled: Bool? = nil, openedStorage: MotionOpenedPeersStoring) {
        self.sharingEnabled = sharingEnabled
        self.openedStorage = openedStorage
        self.openedPeers = openedStorage.load()
    }

    /// Le téléphone lit-il l'activité et la rapporte-t-il ?
    var collects: Bool { sharingEnabled == true && !openedPeers.isEmpty }

    func setSharing(_ next: Bool?) {
        guard next != sharingEnabled else { return }
        sharingEnabled = next
    }

    /// Ce que la passerelle dit de mon partage avec une personne, lu ou écrit.
    func note(shared: Bool, with userId: String) {
        let next = shared ? openedPeers.union([userId]) : openedPeers.subtracting([userId])
        guard next != openedPeers else { return }
        openedPeers = next
        openedStorage.save(next)
    }

    /// Lu une fois quand il manque : la fiche d'une personne ne relit pas la coupure globale à chaque ouverture.
    func loadIfUnknown(from service: MotionServiceProviding) async {
        guard sharingEnabled == nil, let served = try? await service.emitterSettings() else { return }
        setSharing(served.sharingEnabled)
    }

    /// Le compte change : la coupure se relira ; le relevé local part avec le compte quand `forgetPeers`.
    func reset(forgetPeers: Bool) {
        setSharing(nil)
        guard forgetPeers, !openedPeers.isEmpty else { return }
        openedPeers = []
        openedStorage.save([])
    }
}

/// Où survit le relevé des Sangs ouverts. Isolé pour être remplacé en test.
protocol MotionOpenedPeersStoring: AnyObject {
    func load() -> Set<String>
    func save(_ peers: Set<String>)
}

final class UserDefaultsMotionOpenedPeers: MotionOpenedPeersStoring {
    private let key = "me.meeshy.motion.openedPeers"

    nonisolated deinit {}

    func load() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: key) ?? [])
    }

    func save(_ peers: Set<String>) {
        guard !peers.isEmpty else { return UserDefaults.standard.removeObject(forKey: key) }
        UserDefaults.standard.set(peers.sorted(), forKey: key)
    }
}

/// « Partager mon mode de déplacement » dans Moi (#18742) : la coupure GLOBALE, active par défaut côté passerelle (rien
/// ne sort sans accord par personne). Posée tout de suite, rendue à l'échec, avec un toast.
@MainActor
final class MotionSharingSettingsViewModel: ObservableObject {
    @Published private(set) var sharingEnabled: Bool?
    @Published var notice: String?

    private let service: MotionServiceProviding
    private let sharing: MotionSharingStore
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(service: MotionServiceProviding = MotionService.shared, sharing: MotionSharingStore = .shared) {
        self.service = service
        self.sharing = sharing
        self.sharingEnabled = sharing.sharingEnabled
        sharing.$sharingEnabled
            .removeDuplicates()
            .sink { [weak self] next in self?.sharingEnabled = next }
            .store(in: &cancellables)
    }

    /// Ce que l'app sait déjà se montre tout de suite ; la lecture du serveur le corrige.
    func load() async {
        guard let served = try? await service.emitterSettings() else { return }
        sharing.setSharing(served.sharingEnabled)
    }

    func setSharing(_ enabled: Bool) async {
        guard let previous = sharingEnabled, previous != enabled else { return }
        sharing.setSharing(enabled)
        do {
            sharing.setSharing(try await service.updateEmitterSettings(sharingEnabled: enabled).sharingEnabled)
        } catch {
            sharing.setSharing(previous)
            notice = MotionWording.saveFailed
        }
    }
}

/// « Partager mon mode de déplacement » sur la fiche d'un Sang (#18742) : MON partage avec lui. Jamais pré-coché, au
/// Sang compris ; jamais verrouillé ; désactivé, avec la phrase qui le dit, tant que la coupure globale est active.
@MainActor
final class ProfileMotionViewModel: ObservableObject {
    let userId: String
    @Published private(set) var settings: MotionPersonSettings?
    @Published private(set) var isGloballyEnabled: Bool
    @Published var notice: String?

    private let service: MotionServiceProviding
    private let sharing: MotionSharingStore
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(userId: String, service: MotionServiceProviding, sharing: MotionSharingStore) {
        self.userId = userId
        self.service = service
        self.sharing = sharing
        self.isGloballyEnabled = sharing.sharingEnabled == true
        sharing.$sharingEnabled
            .map { $0 == true }
            .removeDuplicates()
            .sink { [weak self] enabled in self?.isGloballyEnabled = enabled }
            .store(in: &cancellables)
    }

    /// L'interrupteur ne s'ouvre que si le partage global est actif ; le refermer reste toujours possible.
    var canShare: Bool { isGloballyEnabled }

    /// Le réglage se demande AVEC ceux des autres rangées de la fiche (#26646), sans attendre d'abord la coupure globale.
    func load() async {
        async let person = try? service.personSettings(userId: userId)
        await sharing.loadIfUnknown(from: service)
        guard let served = await person else { return }
        settings = served
        sharing.note(shared: served.isShared, with: userId)
    }

    func setShared(_ shared: Bool) async {
        guard canShare || !shared else { return }
        let previous = settings
        settings = MotionPersonSettings(userId: userId, isShared: shared, lockedByLevel: false)
        do {
            let saved = try await service.updatePersonSettings(userId: userId, isShared: shared)
            settings = saved
            sharing.note(shared: saved.isShared, with: userId)
        } catch {
            settings = previous
            notice = MotionWording.saveFailed
        }
    }
}
