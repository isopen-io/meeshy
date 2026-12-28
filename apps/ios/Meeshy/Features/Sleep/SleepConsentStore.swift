import Combine
import Foundation
import MeeshySDK

/// L'ACCORD GLOBAL du sommeil (#18740), tel que l'app le connaît : une seule valeur pour le centre (qui ne collecte rien
/// sans lui), la section « Partager mon sommeil » de Moi et l'interrupteur de chaque fiche. `nil` tant qu'il n'a pas
/// été lu — rien ne part alors, et aucun interrupteur ne se dit ouvert.
@MainActor
final class SleepConsentStore: ObservableObject {

    static let shared = SleepConsentStore()

    @Published private(set) var settings: SleepConsentSettings?

    nonisolated deinit {}

    init(settings: SleepConsentSettings? = nil) {
        self.settings = settings
    }

    var isConsented: Bool { settings?.isConsented ?? false }

    func set(_ next: SleepConsentSettings?) {
        guard next != settings else { return }
        settings = next
    }

    /// Lu une fois quand il manque : la fiche d'une personne ne relit pas l'accord à chaque ouverture.
    func loadIfUnknown(from service: SleepServiceProviding) async {
        guard settings == nil, let served = try? await service.consentSettings() else { return }
        set(served)
    }
}

/// « Partager mon sommeil » dans Moi (#18740) : l'accord GLOBAL, jamais coché par défaut, donné sur la version du texte
/// lue (`currentVersion`) ; puis les gestes « Je dors » / « Je suis réveillé·e ». Tout se pose tout de suite et revient
/// à l'échec, avec un toast.
@MainActor
final class SleepConsentSettingsViewModel: ObservableObject {
    @Published private(set) var settings: SleepConsentSettings?
    @Published private(set) var manualState: SleepStateValue?
    @Published var notice: String?

    private let service: SleepServiceProviding
    private let consent: SleepConsentStore
    private let reportManual: @MainActor (SleepStateValue) async -> SleepReportOutcome
    private let now: () -> Date
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        service: SleepServiceProviding = SleepService.shared,
        consent: SleepConsentStore = .shared,
        reportManual: @escaping @MainActor (SleepStateValue) async -> SleepReportOutcome = { await SleepCenter.shared.reportManual($0) },
        now: @escaping () -> Date = { Date() }
    ) {
        self.service = service
        self.consent = consent
        self.reportManual = reportManual
        self.now = now
        self.settings = consent.settings
        consent.$settings
            .removeDuplicates()
            .sink { [weak self] next in self?.settings = next }
            .store(in: &cancellables)
    }

    var isConsented: Bool { settings?.isConsented ?? false }

    /// Ce que l'app sait déjà se montre tout de suite ; la lecture du serveur le corrige.
    func load() async {
        guard let served = try? await service.consentSettings() else { return }
        consent.set(served)
    }

    func setConsent(_ on: Bool) async {
        guard let current = settings, on != current.isConsented else { return }
        let optimistic = on
            ? SleepConsentSettings(consentedAt: now(), consentVersion: current.currentVersion, currentVersion: current.currentVersion)
            : current.withdrawn
        consent.set(optimistic)
        switch await service.updateConsent(on ? .consent(version: current.currentVersion) : .withdraw) {
        case .saved(let saved):
            consent.set(saved)
            if !saved.isConsented { manualState = nil }
        case .minor:
            consent.set(current)
            notice = SleepWording.consentMinor
        case .staleVersion:
            consent.set(current)
            notice = SleepWording.consentStale
            await load()
        case .failed:
            consent.set(current)
            notice = SleepWording.saveFailed
        }
    }

    /// « Je dors » / « Je suis réveillé·e » : posé tout de suite, rendu à l'échec.
    func report(_ state: SleepStateValue) async {
        guard isConsented else { return }
        let previous = manualState
        manualState = state
        switch await reportManual(state) {
        case .recorded, .ignored:
            break
        case .consentRequired:
            manualState = previous
            notice = SleepWording.consentRequired
            await load()
        case .rejected, .failed:
            manualState = previous
            notice = SleepWording.sendFailed
        }
    }
}

/// « Partager mon sommeil » sur la fiche d'une personne (#18740), dès Proche : MON partage avec elle. Fermé tant que je
/// ne l'ouvre pas, au Proche comme au Sang ; désactivé, avec la phrase qui le dit, tant que l'accord global manque.
@MainActor
final class ProfileSleepViewModel: ObservableObject {
    let userId: String
    @Published private(set) var settings: SleepPersonSettings?
    @Published private(set) var isGloballyConsented: Bool
    @Published var notice: String?

    private let service: SleepServiceProviding
    private let consent: SleepConsentStore
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(userId: String, service: SleepServiceProviding, consent: SleepConsentStore) {
        self.userId = userId
        self.service = service
        self.consent = consent
        self.isGloballyConsented = consent.isConsented
        consent.$settings
            .map { $0?.isConsented ?? false }
            .removeDuplicates()
            .sink { [weak self] consented in self?.isGloballyConsented = consented }
            .store(in: &cancellables)
    }

    /// L'interrupteur ne s'ouvre que derrière l'accord global.
    var canShare: Bool { isGloballyConsented }

    /// Le réglage se demande AVEC ceux des autres rangées de la fiche (#26646), sans attendre d'abord l'accord global.
    func load() async {
        async let person = try? service.personSettings(userId: userId)
        await consent.loadIfUnknown(from: service)
        guard let served = await person else { return }
        settings = served
    }

    func setShared(_ shared: Bool) async {
        guard canShare || !shared else { return }
        let previous = settings
        settings = SleepPersonSettings(userId: userId, isShared: shared)
        do {
            settings = try await service.updatePersonSettings(userId: userId, isShared: shared)
        } catch {
            settings = previous
            notice = SleepWording.saveFailed
        }
    }
}
