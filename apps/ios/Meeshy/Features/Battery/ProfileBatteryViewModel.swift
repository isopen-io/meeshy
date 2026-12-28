import Combine
import Foundation
import MeeshySDK

/// Ce qui se souvient que l'offre de partage à un Proche a été faite (une seule fois par personne et par compte).
protocol BatteryConsentRemembering: AnyObject {
    func wasOffered(viewerId: String, peerId: String) -> Bool
    func markOffered(viewerId: String, peerId: String)
}

/// La batterie sur la fiche d'une personne (#14147) : mon partage avec ELLE (l'offre unique à un Proche, case non
/// cochée), puis, au Sang seulement, « Tu as la charge ? » — mon niveau joint, la cadence tenue par la passerelle.
@MainActor
final class ProfileBatteryViewModel: ObservableObject {

    enum AskState: Equatable {
        case idle
        case sending
        case requested
    }

    let userId: String
    @Published private(set) var settings: BatteryPersonSettings?
    @Published private(set) var showsConsentOffer = false
    @Published var consentChecked = false
    @Published private(set) var askState: AskState = .idle
    @Published var notice: String?

    private let service: BatteryServiceProviding
    private let asker: BatteryAsking
    private let consent: BatteryConsentRemembering
    private let viewerId: () -> String?
    private var settingsSubscription: AnyCancellable?
    private var reads = ReadOrder()

    nonisolated deinit {}

    init(
        userId: String,
        service: BatteryServiceProviding,
        consent: BatteryConsentRemembering,
        viewerId: @escaping () -> String?,
        asker: BatteryAsking? = nil,
        settingsChanges: AnyPublisher<RelationSettingsChangedEvent, Never> = RelationEvents.settingsChanged
    ) {
        self.userId = userId
        self.service = service
        self.asker = asker ?? BatteryAskCenter.live
        self.consent = consent
        self.viewerId = viewerId
        settingsSubscription = settingsChanges
            .relay(through: OrderedEventLane()) { [weak self] event in await self?.receive(settingsChanged: event) }
    }

    /// `asksConsent` : la personne est à Proche (entre Sangs, le partage est actif d'office).
    func load(asksConsent: Bool) async {
        guard let served = await readSettings() else { return }
        guard asksConsent, !served.isShared, let viewer = viewerId() else {
            showsConsentOffer = false
            return
        }
        showsConsentOffer = !consent.wasOffered(viewerId: viewer, peerId: userId)
    }

    /// `relation:settings-changed` (#22123) : un autre de MES appareils a changé ce partage avec CETTE personne — la
    /// fiche relit la route, seule source. Un partage devenu actif retire l'offre ; une offre déjà faite ne revient pas.
    func receive(settingsChanged event: RelationSettingsChangedEvent) async {
        guard event.concerns(userId: userId, scope: .battery), let served = await readSettings() else { return }
        if served.isShared { showsConsentOffer = false }
    }

    /// Le réglage servi, le plus récemment demandé quand deux lectures se croisent (#26646) ; `nil` sur un échec.
    private func readSettings() async -> BatteryPersonSettings? {
        let asked = reads.ask()
        guard let served = try? await service.personSettings(userId: userId) else { return nil }
        if reads.apply(asked) { settings = served }
        return settings
    }

    /// La réponse à l'offre : la case décide, et l'offre ne revient plus — le réglage reste dans la fiche.
    func answerConsent() async {
        if let viewer = viewerId() { consent.markOffered(viewerId: viewer, peerId: userId) }
        showsConsentOffer = false
        guard consentChecked else { return }
        await setShared(true)
    }

    /// Le réglage de partage avec CETTE personne, posé tout de suite et rendu à l'échec.
    func setShared(_ shared: Bool) async {
        guard let update = BatteryPersonSettingsUpdate(isShared: shared) else { return }
        reads.overrule()
        let previous = settings
        if let current = settings {
            settings = BatteryPersonSettings(userId: current.userId, isShared: shared, receive: current.receive)
        }
        do {
            settings = try await service.updatePersonSettings(userId: userId, update)
        } catch {
            settings = previous
            notice = String(localized: "battery.settings.saveFailed", defaultValue: "Réglage non enregistré, réessaie", bundle: .main)
        }
    }

    /// « Tu as la charge ? » : la demande part avec mon niveau ; « déjà demandé » vaut une demande en cours. L'issue est
    /// rendue à l'écran, qui la dit dans la pilule du haut (#25932) ; `nil` : une demande est déjà en vol.
    @discardableResult
    func askCharge() async -> BatteryAskOutcome? {
        guard askState != .sending else { return nil }
        askState = .sending
        let outcome = await asker.ask(userId: userId)
        switch outcome {
        case .asked, .tooSoon: askState = .requested
        case .forbidden, .rateLimited, .failed: askState = .idle
        }
        return outcome
    }
}
