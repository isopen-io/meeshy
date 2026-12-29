import Combine
import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

/// Un écran ouvert sur des contenus traduisibles (#26314) : il dit ce que la personne a sous les yeux, et reçoit ce
/// qui arrive pendant qu'il est là.
@MainActor
protocol TranslationContentHost: AnyObject {
    func shows(contentId: String) -> Bool
    /// Un contenu protégé ou supprimé ne paraît dans aucune pilule.
    func isClosedToReader(contentId: String) -> Bool
    func translationArrived(_ entry: TranslationRequestLedger.Entry) async
    func display(language: String, contentId: String)
}

/// Ce que l'appareil sait des demandes d'UN contenu, et le réseau pour les lire (#26426). La marque en tire ce qu'elle
/// dit : en cours, en attente du réseau, à retenter, indisponible.
nonisolated struct TranslationUnderWay: Equatable, Sendable {
    let requests: [TranslationRequestLedger.Entry]
    /// Une demande court, attend le réseau ou a échoué : la marque de sa suite peut avoir à le dire (#26433).
    var hasNews: Bool { requests.contains { !$0.request.state.isSettled || $0.request.state == .failed } }
    /// Vrai aussi hors ligne quand aucune demande n'attend de partir : une bascule du réseau ne redessine alors rien.
    let isOnline: Bool

    init(requests: [TranslationRequestLedger.Entry] = [], isOnline: Bool = true) {
        self.requests = requests
        self.isOnline = isOnline || !requests.contains(where: \.isToSend)
    }
}

extension NetworkMonitorProviding {
    /// Le réseau, maintenant puis à chaque bascule, livré sur le fil principal.
    var onlineUpdates: AnyPublisher<Bool, Never> {
        isOfflinePublisher
            .receive(on: DispatchQueue.main)
            .map { !$0 }
            .prepend(isOnline)
            .removeDuplicates()
            .eraseToAnyPublisher()
    }
}

/// **Les demandes de traduction de ce compte (#26314).** Elles survivent à la feuille, à l'écran et à l'app : le
/// registre est gardé par compte, repart au retour du réseau et s'efface à la déconnexion. Miroir de
/// `apps/web/src/lib/translation/{requests,live}.ts`. Aucun texte ne passe ici.
@MainActor
final class TranslationRequestCenter: ObservableObject {
    nonisolated deinit {}

    static let shared = TranslationRequestCenter()

    /// Un appareil qui ne répond plus après ce délai rend la main à Meeshy.
    static let deviceSilence: TimeInterval = 45
    static let syncInterval: TimeInterval = 15
    /// La passerelle compte ces demandes à la minute.
    static let throttleWindow: Duration = .seconds(60)
    static let storageKey = "meeshy.translation-requests"

    @Published private(set) var ledger = TranslationRequestLedger()
    /// Le contenu dont la feuille est à ouvrir, dit par la pilule d'un échec. L'écran qui le porte l'ouvre et l'efface.
    @Published var sheetContentId: String?

    /// Les langues choisies depuis une pilule pour un contenu dont l'écran n'est pas encore ouvert.
    private(set) var awaitedLanguages: [String: String] = [:]

    private struct Stored: Codable {
        let account: String
        let ledger: TranslationRequestLedger
    }

    private struct Outgoing {
        let target: TranslationRequest.Target
        let language: String
    }

    private struct WeakHost {
        weak var value: (any TranslationContentHost)?
    }

    let quality: TranslationQualityReporter
    private let service: any TranslationRequestsProviding
    private let storage: UserDefaults
    private let currentAccount: @MainActor () -> String?
    private let now: () -> Date
    private let announcer: any TranslationAnnouncing
    private let isAppActive: @MainActor () -> Bool
    private var account: String?
    private var hosts: [WeakHost] = []
    private var lastSync: Date?
    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private var throttled: Task<Void, Never>?
    /// Les demandes d'un même geste, qui partent ensemble au tour suivant (#26658).
    private var outgoing: [Outgoing] = []
    private var departure: Task<Void, Never>?
    private var cancellables: Set<AnyCancellable> = []

    init(
        service: any TranslationRequestsProviding = TranslationRequestsService.shared,
        storage: UserDefaults = .standard,
        currentAccount: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        now: @escaping () -> Date = Date.init,
        announcer: any TranslationAnnouncing = TranslationAnnouncer(),
        quality: TranslationQualityReporter? = nil,
        isAppActive: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .active },
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) }
    ) {
        self.sleep = sleep
        self.quality = quality ?? TranslationQualityReporter()
        self.service = service
        self.storage = storage
        self.currentAccount = currentAccount
        self.now = now
        self.announcer = announcer
        self.isAppActive = isAppActive
        MessageSocketManager.shared.translationRequestUpdated
            .receive(on: DispatchQueue.main)
            .sink { [weak self] served in self?.receive(served) }
            .store(in: &cancellables)
        NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.resume() }
            .store(in: &cancellables)
        MessageSocketManager.shared.didReconnect
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.resume() }
            .store(in: &cancellables)
    }

    private func resume() {
        Task { await sync() }
    }

    /// Les demandes de chaque message d'une conversation, et le réseau : seules les rangées touchées se redessinent.
    func underWay(inConversation conversationId: String, online: AnyPublisher<Bool, Never>) -> AnyPublisher<[String: TranslationUnderWay], Never> {
        let requests = $ledger.map { $0.entriesByMessage(inConversation: conversationId) }
        return Publishers.CombineLatest(requests, online)
            .map { byMessage, isOnline in
                byMessage.mapValues { TranslationUnderWay(requests: $0, isOnline: isOnline) }
            }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    // MARK: - Les écrans

    /// - Parameter refreshes: un écran qui s'ouvre redemande où en sont les demandes ; une rangée qui défile, non.
    func attach(_ host: any TranslationContentHost, refreshes: Bool = true) {
        hosts.removeAll { $0.value == nil || $0.value === host }
        hosts.append(WeakHost(value: host))
        bindAccount()
        for (contentId, language) in awaitedLanguages { host.display(language: language, contentId: contentId) }
        guard refreshes || lastSync == nil else { return }
        Task { await sync() }
    }

    func detach(_ host: any TranslationContentHost) {
        hosts.removeAll { $0.value == nil || $0.value === host }
    }

    /// L'écran a montré ce contenu dans la langue attendue : elle ne se rejoue pas à la prochaine ouverture.
    func adopted(contentId: String) {
        awaitedLanguages[contentId] = nil
    }

    // MARK: - Demander

    /// Demande à Meeshy. Redemander ce qui est en route ne lance rien.
    func ask(_ target: TranslationRequest.Target, language: String, place: TranslationRequestLedger.Place) {
        guard bindAccount(), !isRunning(target, language: language) else { return }
        ledger.begin(target, language: language, place: place, engine: .meeshy, mayReachServer: true, now: now())
        save()
        outgoing.append(Outgoing(target: target, language: language))
        guard departure == nil else { return }
        departure = Task {
            bindAccount()
            let leaving = outgoing
            outgoing = []
            departure = nil
            for envelope in Self.envelopes(leaving) { Task { await send(envelope.targets, language: envelope.language) } }
        }
    }

    /// Une langue par envoi, vingt contenus au plus.
    private static func envelopes(_ leaving: [Outgoing]) -> [(language: String, targets: [TranslationRequest.Target])] {
        let byLanguage = Dictionary(grouping: leaving, by: \.language)
        return byLanguage.flatMap { language, asked in
            stride(from: 0, to: asked.count, by: TranslationRequestsService.batchLimit).map { start in
                (language: language, targets: asked[start...].prefix(TranslationRequestsService.batchLimit).map(\.target))
            }
        }
    }

    /// L'appareil traduit ce contenu. S'il n'y arrive pas, la demande passe à Meeshy quand le contenu peut sortir.
    func follow(
        _ target: TranslationRequest.Target, language: String, place: TranslationRequestLedger.Place,
        mayLeaveDevice: Bool, translate: () async -> Bool
    ) async {
        guard bindAccount(), !isRunning(target, language: language) else { return }
        let owner = account
        ledger.begin(target, language: language, place: place, engine: .device, mayReachServer: mayLeaveDevice, now: now())
        save()
        let isDone = await translate()
        guard isStill(owner) else { return }
        let key = TranslationRequestLedger.key(target, language: language)
        guard !isDone, mayLeaveDevice else {
            settle(key, failure: isDone ? nil : .unavailable)
            return
        }
        ledger.begin(target, language: language, place: place, engine: .meeshy, mayReachServer: true, now: now())
        save()
        await send([target], language: language)
    }

    private func isRunning(_ target: TranslationRequest.Target, language: String) -> Bool {
        ledger.entries[TranslationRequestLedger.key(target, language: language)].map { !$0.request.state.isSettled } ?? false
    }

    private func send(_ targets: [TranslationRequest.Target], language: String) async {
        let owner = account
        let answers: [Result<TranslationRequest, any Error>]
        do {
            answers = targets.count == 1
                ? [.success(try await service.ask(targets[0], language: language))]
                : try await service.askAll(targets, language: language)
        } catch {
            answers = targets.map { _ in .failure(error) }
        }
        guard isStill(owner) else { return }
        for (target, answer) in zip(targets, answers) {
            switch answer {
            case .success(let served): receive(served)
            case .failure(let error): refused(target, language: language, error)
            }
        }
    }

    /// Sans réponse du serveur, la demande reste « à envoyer » et repart au prochain retour.
    private func refused(_ target: TranslationRequest.Target, language: String, _ error: any Error) {
        if TranslationRequest.Failure.isThrottled(error) { resendAfterThrottle() }
        guard let failure = TranslationRequest.Failure.reading(error) else { return }
        settle(TranslationRequestLedger.key(target, language: language), failure: failure)
    }

    /// Un frein n'a pas d'autre déclencheur que le temps : ni le réseau ni l'app ne sont partis. Une seule attente à la
    /// fois ; une demande restée sans réponse trop longtemps finit par se dire échouée (`sync`).
    private func resendAfterThrottle() {
        guard throttled == nil else { return }
        throttled = Task { [weak self, sleep] in
            guard await sleep(TranslationRequestCenter.throttleWindow), !Task.isCancelled, let self else { return }
            throttled = nil
            lastSync = nil
            await sync()
        }
    }

    // MARK: - Recevoir

    func receive(_ served: TranslationRequest) {
        guard bindAccount() else { return }
        let entry = ledger.receive(served)
        save()
        conclude(entry.key)
    }

    private func settle(_ key: String, failure: TranslationRequest.Failure?) {
        ledger.settle(key, failure: failure, now: now())
        save()
        conclude(key)
    }

    private func conclude(_ key: String) {
        guard let entry = ledger.entries[key], entry.request.state.isSettled, !entry.isAnnounced else { return }
        ledger.markAnnounced(key)
        save()
        let hosts = hosts.compactMap(\.value)
        if entry.request.state != .failed {
            for host in hosts { Task { await host.translationArrived(entry) } }
        }
        announcer.announce(
            entry,
            isVisible: isAppActive() && hosts.contains { $0.shows(contentId: entry.contentId) },
            isProtected: entry.request.failure == .contentGone || hosts.contains { $0.isClosedToReader(contentId: entry.contentId) },
            see: { [weak self] in self?.open(entry) },
            retry: { [weak self] in self?.openSheet(entry) }
        )
    }

    // MARK: - Revenir

    /// Au retour du réseau ou de l'app : ce qui n'est pas parti repart, et le serveur dit où en est le reste. Sans
    /// demande en cours sur cet appareil, il n'a rien à dire (#26647) : une demande d'ailleurs arrive par le socket.
    func sync() async {
        guard bindAccount() else { return }
        if let lastSync, now().timeIntervalSince(lastSync) < Self.syncInterval { return }
        lastSync = now()
        let owner = account
        relaySilentDevices()
        let waiting = ledger.unsent.map { Outgoing(target: $0.request.target, language: $0.request.targetLanguage) }
        for envelope in Self.envelopes(waiting) where isStill(owner) { await send(envelope.targets, language: envelope.language) }
        if isStill(owner), ledger.isWaiting, let served = try? await BackgroundCatchUp.withoutReplay({ try await service.mine() }), isStill(owner) { served.forEach(receive) }
        guard isStill(owner) else { return }
        ledger.expire(now: now())
        save()
        ledger.toAnnounce.forEach { conclude($0.key) }
    }

    /// L'app a été fermée pendant que l'appareil traduisait : la demande reprend chez Meeshy, ou se dit échouée.
    private func relaySilentDevices() {
        for (key, entry) in ledger.entries where entry.request.engine == .device && !entry.request.state.isSettled {
            guard now().timeIntervalSince(entry.request.requestedAt) >= Self.deviceSilence else { continue }
            if entry.isUnsent {
                ledger.begin(entry.request.target, language: entry.request.targetLanguage, place: entry.place,
                             engine: .meeshy, mayReachServer: true, now: now())
            } else {
                settle(key, failure: .unavailable)
            }
        }
        save()
    }

    // MARK: - Ouvrir depuis la pilule

    private func open(_ entry: TranslationRequestLedger.Entry) {
        let language = entry.request.targetLanguage
        awaitedLanguages[entry.contentId] = language
        hosts.compactMap(\.value).forEach { $0.display(language: language, contentId: entry.contentId) }
        navigate(to: entry)
    }

    private func openSheet(_ entry: TranslationRequestLedger.Entry) {
        sheetContentId = entry.contentId
        navigate(to: entry)
    }

    /// Un contenu déjà sous les yeux ne s'ouvre pas une seconde fois.
    private func navigate(to entry: TranslationRequestLedger.Entry) {
        guard let place = entry.place, !hosts.contains(where: { $0.value?.shows(contentId: entry.contentId) == true }) else { return }
        NotificationCenter.default.post(name: .meeshyOpenTranslatedContent, object: place)
    }

    // MARK: - Le compte

    /// Les demandes d'un compte ne se lisent jamais depuis un autre. `false` : personne n'est connecté.
    @discardableResult
    private func bindAccount() -> Bool {
        let current = currentAccount()
        guard current != account else { return current != nil }
        account = current
        outgoing = []
        lastSync = nil
        awaitedLanguages = [:]
        sheetContentId = nil
        let stored = storage.data(forKey: Self.storageKey).flatMap { try? JSONDecoder().decode(Stored.self, from: $0) }
        ledger = stored.flatMap { $0.account == current ? $0.ledger : nil } ?? TranslationRequestLedger()
        return current != nil
    }

    /// Le compte d'avant une attente est-il encore connecté ? Se demande à la session, jamais à la seule copie tenue ici :
    /// elle ne change qu'au prochain geste. Une déconnexion passée entre-temps répond non, même si le compte est revenu.
    private func isStill(_ owner: String?) -> Bool {
        account == owner && bindAccount() && account == owner
    }

    private func save() {
        guard let account, let data = try? JSONEncoder().encode(Stored(account: account, ledger: ledger)) else { return }
        storage.set(data, forKey: Self.storageKey)
    }

    func resetForLogout() {
        throttled?.cancel()
        throttled = nil
        storage.removeObject(forKey: Self.storageKey)
        ledger = TranslationRequestLedger()
        account = nil
        outgoing = []
        lastSync = nil
        awaitedLanguages = [:]
        sheetContentId = nil
    }
}

extension Notification.Name {
    /// Ouvrir le contenu qu'une pilule de traduction annonce ; l'objet est un `TranslationRequestLedger.Place`.
    static let meeshyOpenTranslatedContent = Notification.Name("meeshyOpenTranslatedContent")
}
