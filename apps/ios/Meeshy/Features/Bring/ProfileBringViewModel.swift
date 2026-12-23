import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Le Bring sur la fiche d'une personne (#13936, iso `user-profile-bring.tsx`) : « Bring » expliqué, « Restants
/// aujourd'hui », ABSENT quand la passerelle ne l'ouvre pas — ni bouton grisé, ni raison : un blocage ne se devine pas.
///
/// - **Le serveur décide de tout** : niveau (dès Ami), quota du jour du destinataire, blocage, service coupé.
/// - **Tant que ça sonne** : « Ça sonne chez X » et « Annuler », jusqu'à `bring:stopped` ou `expiresAt` (`BringCenter`).
/// - Le compteur se met à jour depuis la réponse de l'envoi, sans relire.
@MainActor
final class ProfileBringViewModel: ObservableObject {

    let userId: String

    @Published private(set) var availability: BringAvailability?
    @Published private(set) var ringing: BringSent?
    @Published private(set) var isSending = false
    @Published var notice: String?

    private let service: BringProviding
    private let center: BringCenter
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(userId: String, service: BringProviding, center: BringCenter) {
        self.userId = userId
        self.service = service
        self.center = center
        ringing = center.outgoing[userId]
        let lane = OrderedEventLane()
        center.$outgoing
            .map { $0[userId] }
            .removeDuplicates()
            .relay(through: lane) { [weak self] sent in await self?.follow(sent) }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    private func follow(_ sent: BringSent?) {
        ringing = sent
    }

    /// La ligne existe : la passerelle sert `available: true`.
    var isOffered: Bool { availability?.available == true }

    func load() async {
        guard let served = try? await service.availability(userId: userId), served.userId.lowercased() == userId.lowercased() else {
            return
        }
        availability = served
    }

    /// Après la confirmation : envoyer — avec un message prêt, ou sans —, puis dire ce que la passerelle a répondu.
    @discardableResult
    func send(name: String, message: BringMessage? = nil) async -> BringSendOutcome? {
        guard !isSending, let current = availability, current.available, !current.isExhausted else { return nil }
        isSending = true
        notice = nil
        defer { isSending = false }
        let author = center.account()
        let outcome = await service.send(userId: userId, message: message)
        guard center.account() == author else { return outcome }
        switch outcome {
        case .sent(let sent):
            center.didSend(sent)
            if let message { center.inscribe(message, of: sent, by: author) }
            ringing = sent
            availability = current.counted(perDay: sent.perDay, remainingToday: sent.remainingToday)
            HapticFeedback.success()
        case .gone:
            availability = current.withdrawn
        case .quota:
            availability = current.counted(perDay: current.perDay, remainingToday: 0)
            notice = ProfileBringWording.quota(name: name)
        case .cancelled:
            break
        case .offline:
            notice = String(localized: "bring.offline", defaultValue: "Le Bring a besoin du réseau", bundle: .main)
        case .failed:
            notice = String(localized: "bring.failed", defaultValue: "Le Bring n’est pas parti, réessaie", bundle: .main)
        }
        return outcome
    }

    /// « Annuler » : le Bring cesse chez l'autre, optimiste.
    func cancel() {
        center.cancelOutgoing(to: userId)
        ringing = nil
    }
}

/// Les phrases du Bring, une clé par sens (sept langues dans `Localizable.xcstrings`).
enum ProfileBringWording {
    static var explain: String {
        String(localized: "bring.explain", defaultValue: "Son téléphone sonne, même verrouillé.", bundle: .main)
    }

    /// Le détail secondaire (#18088) : la phrase d'orientation reste au repos, le cas du mode silencieux passe derrière un (i).
    static var explainNote: MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "bring.silent.question", defaultValue: "Et si son iPhone est en silencieux ?", bundle: .main),
            text: String(localized: "bring.silent.note", defaultValue: "Selon ses réglages, un iPhone en silencieux peut n’afficher qu’une alerte prioritaire.", bundle: .main)
        )
    }

    static var action: String { String(localized: "bring.action", defaultValue: "Bring", bundle: .main) }

    static func remaining(_ availability: BringAvailability) -> String {
        guard let left = availability.remainingToday else {
            return String(localized: "bring.unlimited", defaultValue: "Sans limite aujourd’hui", bundle: .main)
        }
        return String(format: String(localized: "bring.remaining", defaultValue: "Restants aujourd’hui : %lld", bundle: .main), left)
    }

    /// « 2 / 3 aujourd'hui » sous l'action Bring (planche `Autre-Actions`) : ce qui reste sur le quota du jour. `nil`
    /// sans quota servi — la ligne dit alors « Sans limite aujourd'hui » ou ce qui reste.
    static func counter(_ availability: BringAvailability) -> String? {
        guard let left = availability.remainingToday, let perDay = availability.perDay, perDay > 0 else { return nil }
        return String(format: String(localized: "bring.counter", defaultValue: "%1$lld / %2$lld aujourd’hui", bundle: .main),
                      min(max(left, 0), perDay), perDay)
    }

    /// Le compte complet, tel que VoiceOver le dit depuis que l'écran ne l'écrit plus (#24076) : « 2 / 3
    /// aujourd'hui », sinon ce qui reste ou « Sans limite aujourd'hui ».
    static func spokenCount(_ availability: BringAvailability) -> String {
        counter(availability) ?? remaining(availability)
    }

    /// Ce que l'action dit après son nom : épuisée, pourquoi ; au dernier, rien de plus (sa pastille dit le compte) ;
    /// sinon le compte, que rien d'autre ne dit.
    static func hint(_ availability: BringAvailability, remaining: BringRemainingBadge, name: String) -> String? {
        switch remaining {
        case .exhausted: return quota(name: name)
        case .last: return nil
        case .silent: return spokenCount(availability)
        }
    }

    static func quota(name: String) -> String {
        String(format: String(localized: "bring.quota", defaultValue: "Plus de Bring aujourd’hui vers %@", bundle: .main), name)
    }

    static func ringing(name: String) -> String {
        String(format: String(localized: "bring.ringing", defaultValue: "Ça sonne chez %@", bundle: .main), name)
    }

    static var cancel: String { String(localized: "bring.cancel", defaultValue: "Annuler le Bring", bundle: .main) }

    static func confirmTitle(name: String) -> String {
        String(format: String(localized: "bring.confirm.title", defaultValue: "Faire sonner le téléphone de %@ ?", bundle: .main), name)
    }

    static func confirmBody(name: String) -> String {
        String(format: String(localized: "bring.confirm.body", defaultValue: "Son téléphone sonne jusqu’à ce que %@ l’arrête, deux minutes au plus.", bundle: .main), name)
    }

    static var confirmDanger: String {
        String(localized: "bring.confirm.danger", defaultValue: "En cas de danger, appelle les secours.", bundle: .main)
    }

    static var confirmSend: String { String(localized: "bring.confirm.send", defaultValue: "Faire sonner", bundle: .main) }
}

/// Les phrases de l'alarme système d'un Bring (#17442) — celles que montre l'écran verrouillé.
enum BringAlarmWording {
    static func title(name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "bring.alarm.titleHidden", defaultValue: "Quelqu’un te fait sonner", bundle: .main)
        }
        return String(format: String(localized: "bring.alarm.title", defaultValue: "%@ te fait sonner", bundle: .main), name)
    }

    static var stop: String { String(localized: "bring.alarm.stop", defaultValue: "Arrêter", bundle: .main) }
}
