import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Combien de temps le Kernel reste ouvert quand on en sort vers les Chats (#26056). Par défaut : pas du tout, et
/// 5 minutes au plus (D7) ; toute valeur inconnue vaut « immédiatement ».
nonisolated enum KernelStay: Int, CaseIterable, Identifiable, Sendable {
    case none = 0
    case oneMinute = 60
    case fiveMinutes = 300

    var id: Int { rawValue }

    /// Ce que l'app sert. D7 veut, pendant le délai, un Kernel SANS clé maîtresse, une capsule « Kernel encore ouvert », un
    /// réglage au trousseau et une horloge monotone : tant que cet état n'existe pas, sortir referme aussitôt.
    static let served: [KernelStay] = [.none]

    static func stored(for account: String?, in defaults: UserDefaults = .standard, served: [KernelStay] = served) -> KernelStay {
        account.map { defaults.integer(forKey: key($0)) }.flatMap(KernelStay.init).flatMap { served.contains($0) ? $0 : nil } ?? .none
    }

    func store(for account: String?, in defaults: UserDefaults = .standard) {
        guard let account else { return }
        defaults.set(rawValue, forKey: Self.key(account))
    }

    private static func key(_ account: String) -> String { "kernel.stay.\(account)" }

    var title: String {
        self == .none ? String(localized: "kernel.stay.none", defaultValue: "Immédiatement")
            : MediaFormat.duration(TimeInterval(rawValue), style: .approximate)
    }
}

/// Le Kernel quitté pour les Chats, tenu ouvert le temps réglé : le prochain écran du Kernel le reprend sans code.
/// L'arrière-plan, un changement de compte, la déconnexion ou un autre appareil le referment aussitôt.
@MainActor
final class KernelLingering {
    nonisolated deinit {}
    static let shared = KernelLingering()

    private struct Held {
        let model: KernelVaultModel
        let account: String?
        let until: Date
    }

    private var held: Held?
    private var expiry: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private var accountWatch: AnyCancellable?

    init(center: NotificationCenter = .default, accounts: AnyPublisher<String?, Never>? = nil,
         sessionEnding: SessionEndingHooks? = .shared, sessionSuspending: SessionEndingHooks? = .suspending) {
        observers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { _ = self?.drop(.background) }
            },
            center.addObserver(forName: .kernelStateChanged, object: nil, queue: .main) { [weak self] notification in
                let event = notification.object as? KernelStateEvent
                MainActor.assumeIsolated { self?.stateChanged(event) }
            },
        ]
        accountWatch = (accounts ?? KernelBackgroundKeep.activeAccounts()).sink { [weak self] account in
            guard let self, let held, held.account != account else { return }
            drop(.accountEnded)
        }
        // Sans attendre : `KernelRevocations` tient cette révocation, et l'attend dans la borne de la sortie (#23677).
        for exits in [sessionEnding, sessionSuspending] { exits?.add { [weak self] in _ = self?.drop(.accountEnded) } }
    }

    var isHolding: Bool { held != nil }

    func holds(_ model: KernelVaultModel) -> Bool { held?.model === model }

    /// Sort du Kernel vers les Chats : tenu `stay`, ou refermé sur-le-champ.
    func leave(_ model: KernelVaultModel, stay: KernelStay, now: Date = Date()) {
        drop()
        guard stay != .none, model.isOpen else {
            model.leave()
            return
        }
        let length = TimeInterval(stay.rawValue)
        held = Held(model: model, account: model.sessionAccount, until: now.addingTimeInterval(length))
        expiry = Task { [weak self] in
            guard await cancellableSleep(for: .seconds(length)) else { return }
            self?.drop()
        }
    }

    /// L'écran du Kernel se ferme : ses clés s'effacent, sauf si la sortie vers les Chats les tient encore.
    func hostClosed(_ model: KernelVaultModel) {
        guard !holds(model) else { return }
        model.leave()
    }

    /// Reprend le Kernel tenu, une seule fois ; passé l'heure ou sous un autre compte, il se referme.
    func resume(now: Date = Date()) -> KernelVaultModel? {
        guard let held else { return nil }
        guard now < held.until, held.account == held.model.account(), held.model.isOpen else {
            drop()
            return nil
        }
        self.held = nil
        expiry?.cancel()
        expiry = nil
        return held.model
    }

    /// La page restée montée revient à l'écran avec le Kernel qu'on tenait pour elle : elle le reprend.
    func pageReturned(_ model: KernelVaultModel, now: Date = Date()) {
        if holds(model) { _ = resume(now: now) }
    }

    @discardableResult
    func drop(_ why: KernelExit = .stayOver) -> Task<Void, Never>? {
        expiry?.cancel()
        expiry = nil
        let model = held?.model
        held = nil
        return model?.leave(why)
    }

    private func stateChanged(_ event: KernelStateEvent?) {
        guard let held else { return }
        if let event, !held.model.stateEventLocks(event) { return }
        drop(.stateChanged)
    }
}

extension KernelVaultModel {
    /// Le Kernel d'un écran qui s'ouvre : celui qu'on vient de quitter pour les Chats s'il tient encore, sinon un neuf.
    static func forNewScreen(_ lingering: KernelLingering = .shared) -> KernelVaultModel {
        lingering.resume() ?? KernelVaultModel()
    }
}

/// D'un message gardé à sa conversation. On ne quitte le Kernel qu'une fois sûr qu'elle existe encore.
struct KernelChatsDoor {
    /// `messageGone` (#26055) : la conversation est là, le message n'y est plus.
    enum Answer: Equatable { case reachable, messageGone, gone, unreachable }

    static let patience: TimeInterval = 4

    /// Le cache suffit pour une conversation qu'il dit active ; inactive ou absente, la passerelle tranche.
    var known: @MainActor (String) async -> Bool = { id in
        await CacheCoordinator.shared.conversations.load(for: "list").snapshot()?.contains { $0.id == id && $0.isActive } ?? false
    }
    /// Supprimée pour tous, une conversation est encore servie, `isActive` à faux.
    var ask: @MainActor (String) async throws -> Bool? = { try await ConversationService.shared.getByIdTypedRefusals($0).isActive }
    /// Le serveur sert-il encore ce message ? `nil` : hors ligne ou trop lent, on n'en affirme rien. Un message retiré manque à
    /// la page qui l'entoure.
    var holds: @MainActor (KernelKeptOrigin) async -> Bool? = { origin in
        await PublicationDeadline.within(KernelChatsDoor.patience) {
            try? await MessageService.shared.listAround(conversationId: origin.conversationId, around: origin.messageId, limit: 5,
                                                        includeReplies: false, includeTranslations: false)
                .data.contains { $0.id == origin.messageId }
        }
    }

    @MainActor
    func answer(for origin: KernelKeptOrigin) async -> Answer {
        if await !known(origin.conversationId) {
            do {
                if try await ask(origin.conversationId) == false { return .gone }
            } catch {
                return Self.isGone(error) ? .gone : .unreachable
            }
        }
        return await holds(origin) == false ? .messageGone : .reachable
    }

    /// Le serveur répond le même 404 si elle n'existe plus ou n'est plus à nous ; le reste est une panne, qui se retente.
    /// Un 404 sans l'enveloppe de la passerelle vient d'un intermédiaire : il ne prouve rien.
    static func isGone(_ error: Error) -> Bool {
        switch error {
        case MeeshyError.rejected(let refusal): refusal.isGatewayEnvelope && [404, 410].contains(refusal.statusCode)
        default: false
        }
    }

    /// Même chemin qu'une notification touchée : tout se referme, le verrou d'une conversation se demande encore.
    @MainActor
    static func open(_ origin: KernelKeptOrigin, center: NotificationCenter = .default) {
        center.post(name: .meeshyOpenTranslatedContent,
                    object: TranslationRequestLedger.Place.message(conversationId: origin.conversationId, messageId: origin.messageId))
    }
}

/// « Voir dans la conversation », sous un message gardé.
struct KernelOpenConversationButton: View {
    let origin: KernelKeptOrigin
    /// Ferme ce message et l'écran du Kernel, puis ouvre la conversation.
    let onReachable: @MainActor () -> Void
    var door = KernelChatsDoor()
    @StateObject private var request = KernelConversationRequest()

    /// Le message a disparu et on l'a dit : le bouton n'offre plus que la conversation.
    private var isMessageGone: Bool { request.answer == .messageGone }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            MeeshyButton(isMessageGone ? KernelChatsCopy.openConversation : KernelChatsCopy.open,
                         systemImage: "bubble.left.and.text.bubble.right", kind: .outline, isPending: request.isAsking) {
                guard !isMessageGone else { return onReachable() }
                request.start(for: origin, through: door, onReachable: onReachable)
            }
                .disabled(request.isAsking)
                .accessibilityIdentifier("kernel.kept.openConversation")
            if let refusal = request.refusal { MeeshyNote(refusal, kind: .warn, lead: .systemImage("exclamationmark.triangle")) }
        }
        .onDisappear { request.cancel() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in request.cancel() }
    }
}

/// La demande en cours. Message fermé ou app quittée, sa réponse n'emmène plus personne dans les Chats.
@MainActor
final class KernelConversationRequest: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var isAsking = false
    @Published private(set) var answer: KernelChatsDoor.Answer?
    var refusal: String? { answer.flatMap(KernelChatsCopy.refusal) }
    private var task: Task<Void, Never>?

    @discardableResult
    func start(for origin: KernelKeptOrigin, through door: KernelChatsDoor, onReachable: @escaping @MainActor () -> Void) -> Task<Void, Never> {
        cancel()
        isAsking = true
        answer = nil
        let asked = Task { [weak self] in
            let answer = await door.answer(for: origin)
            guard !Task.isCancelled, let self else { return }
            isAsking = false
            self.answer = answer
            if let refusal { UIAccessibility.post(notification: .announcement, argument: refusal) } else { onReachable() }
        }
        task = asked
        return asked
    }

    func cancel() {
        task?.cancel()
        task = nil
        isAsking = false
    }
}

enum KernelChatsCopy {
    static var open: String { String(localized: "kernel.kept.openConversation", defaultValue: "Voir dans la conversation") }
    static var openConversation: String { String(localized: "conversation.preview.openFull", defaultValue: "Ouvrir la conversation") }
    static var stay: String { String(localized: "kernel.stay", defaultValue: "Fermer en allant dans les Chats") }
    static var stayFooter: String {
        String(localized: "kernel.stay.footer",
               defaultValue: "Quand un message gardé ouvre sa conversation, le Kernel se ferme après ce délai. Quitter Meeshy le ferme toujours aussitôt.")
    }

    static func refusal(_ answer: KernelChatsDoor.Answer) -> String? {
        switch answer {
        case .reachable: nil
        case .messageGone: String(localized: "kernel.kept.messageGone", defaultValue: "Ce message n'est plus dans la conversation. Ta copie reste dans le Kernel.")
        case .gone: String(localized: "kernel.kept.conversationGone", defaultValue: "Cette conversation n'existe plus. Ta copie reste dans le Kernel.")
        case .unreachable: String(localized: "kernel.kept.conversationUnreachable", defaultValue: "Impossible d'ouvrir la conversation. Vérifie ta connexion.")
        }
    }
}

/// Le délai, dans les réglages du Kernel : on n'y arrive qu'avec le code.
struct KernelStaySection: View {
    let account: String?
    var defaults: UserDefaults = .standard
    @State private var stay: KernelStay = .none

    var body: some View {
        Section {
            Picker(KernelChatsCopy.stay, selection: $stay) {
                ForEach(KernelStay.served) { Text($0.title).tag($0) }
            }
            .accessibilityIdentifier("kernel.settings.stay")
        } footer: {
            Text(KernelChatsCopy.stayFooter)
        }
        .onAppear { stay = .stored(for: account, in: defaults) }
        .adaptiveOnChange(of: stay) { _, chosen in chosen.store(for: account, in: defaults) }
    }
}

private struct KernelHostLeaveKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
    /// Ferme l'écran qui porte le Kernel, posé par `KernelRootView`.
    var kernelHostLeave: (() -> Void)? {
        get { self[KernelHostLeaveKey.self] }
        set { self[KernelHostLeaveKey.self] = newValue }
    }
}
