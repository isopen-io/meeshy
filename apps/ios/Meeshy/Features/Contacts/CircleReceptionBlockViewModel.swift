import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// UN interrupteur de la fiche d'un lien, posé pour CETTE personne et écrit seul (`PUT /relations/:userId/settings`,
/// corps strict) :
/// - une préférence de RÉCEPTION, ouverte par défaut, dont l'interrupteur allumé est un BLOCAGE : « Bloquer ses
///   Bring » (#13936, dès Ami), « Couper son talkie » (#16673, dès Proche) ;
/// - un PARTAGE de mon activité, refusé par défaut, dont l'interrupteur allumé est un ACCORD : « Ce que j'écoute »
///   (#16803, dès Proche).
/// - un ABONNEMENT à ce que fait la personne, en exception au cran par cercle : « Notifications de ses nouveautés »
///   (#19433), qui n'existe que si le serveur le sert (#19434).
nonisolated enum CirclePersonSwitch: Equatable, Sendable {
    case reception(RelationReceptionSetting)
    case share(RelationShareGrant)
    case subscription(RelationSubscription)

    func isOn(in settings: RelationPersonSettings) -> Bool {
        switch self {
        case .reception(let setting): return settings.isBlocked(setting)
        case .share(let grant): return settings.isGranted(grant)
        case .subscription(let subscription): return settings.isSubscribed(subscription) ?? false
        }
    }

    /// Un abonnement, ou une préférence récente, absent de la réponse n'est pas servi : l'interrupteur n'existe pas.
    func isServed(in settings: RelationPersonSettings) -> Bool {
        switch self {
        case .reception(let setting): return settings.isServed(setting)
        case .share: return true
        case .subscription(let subscription): return settings.isSubscribed(subscription) != nil
        }
    }
}

/// L'état d'un `CirclePersonSwitch`, iso `circle-reception-block.tsx`.
///
/// - Optimiste : basculé au geste, rendu à l'état d'avant sur un refus, qui se dit.
/// - L'autre n'en est pas prévenu.
/// - Un partage accordé déclenche `afterGrant` (l'émetteur s'allume, l'autorisation du système est demandée) ; la
///   phrase qu'il rend, s'il en rend une, se dit.
@MainActor
final class CircleReceptionBlockViewModel: ObservableObject {

    let userId: String
    let personSwitch: CirclePersonSwitch

    @Published private(set) var isOn = false
    /// Le serveur a servi ce réglage ; faux tant qu'il n'a pas répondu, et pour un abonnement qu'il ne connaît pas.
    @Published private(set) var isServed = false
    @Published private(set) var isSaving = false
    @Published var notice: String?

    private let service: BringProviding
    private let locks: BloodLockProviding
    private let afterGrant: @MainActor () async -> String?
    private var settingsSubscription: AnyCancellable?
    private var reads = ReadOrder()

    nonisolated deinit {}

    init(
        userId: String,
        personSwitch: CirclePersonSwitch,
        service: BringProviding,
        afterGrant: @escaping @MainActor () async -> String? = { nil },
        locks: BloodLockProviding? = nil,
        settingsChanges: AnyPublisher<RelationSettingsChangedEvent, Never> = RelationEvents.settingsChanged
    ) {
        self.userId = userId
        self.personSwitch = personSwitch
        self.service = service
        self.afterGrant = afterGrant
        self.locks = locks ?? BloodLockHolder.center()
        settingsSubscription = settingsChanges
            .relay(through: OrderedEventLane()) { [weak self] event in await self?.receive(settingsChanged: event) }
    }

    convenience init(userId: String, setting: RelationReceptionSetting, service: BringProviding) {
        self.init(userId: userId, personSwitch: .reception(setting), service: service)
    }

    func load() async {
        let asked = reads.ask()
        let askedLock = locks.willAsk(about: userId)
        guard let served = try? await service.personSettings(userId: userId) else { return }
        locks.record(served.bloodLock, for: userId, asked: askedLock)
        guard reads.apply(asked) else { return }
        isOn = personSwitch.isOn(in: served)
        isServed = personSwitch.isServed(in: served)
    }

    /// `relation:settings-changed` (#22123) : un autre de MES appareils a changé ce que j'accorde à CETTE personne —
    /// la fiche relit la route, seule source. Pendant une écriture d'ici, la réponse de l'écriture fait foi.
    func receive(settingsChanged event: RelationSettingsChangedEvent) async {
        guard event.concerns(userId: userId, scope: .person), !isSaving else { return }
        await load()
    }

    /// Instantané -> local -> réseau -> retour arrière.
    @discardableResult
    func setOn(_ next: Bool) async -> Bool {
        guard !isSaving, next != isOn else { return false }
        reads.overrule()
        let before = isOn
        isOn = next
        isSaving = true
        defer { isSaving = false }
        let askedLock = locks.willAsk(about: userId)
        do {
            isOn = personSwitch.isOn(in: try await write(next))
        } catch {
            isOn = before
            if RelationRefusal.from(error) == .bloodLocked {
                // Le verrou tient côté serveur : l'écran le sait désormais et retire l'interrupteur, sans erreur brute.
                locks.record(RelationBloodLock(lockedByLevel: true, ritualSharesLocked: nil), for: userId, asked: askedLock)
                notice = BloodLockWording.lockedNotice
                HapticFeedback.light()
                return false
            }
            notice = String(localized: "circles.notice.lowerFailed", defaultValue: "La modification n'a pas pu être enregistrée.", bundle: .main)
            HapticFeedback.error()
            return false
        }
        if case .share = personSwitch, isOn, let said = await afterGrant() {
            notice = said
        }
        return true
    }

    private func write(_ next: Bool) async throws -> RelationPersonSettings {
        switch personSwitch {
        case .reception(let setting):
            return try await service.setReceptionBlocked(setting, userId: userId, blocked: next)
        case .share(let grant):
            return try await service.setShareGranted(grant, userId: userId, granted: next)
        case .subscription(let subscription):
            return try await service.setSubscribed(subscription, userId: userId, subscribed: next)
        }
    }
}
