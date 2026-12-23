import Combine
import Foundation
import MeeshySDK
import UIKit
import MeeshyUI

/// Ce qui fait (et cesse de faire) sonner l'appareil pendant un Bring. Le vrai son est la sonnerie d'appel,
/// RÉUTILISÉE (`RingbackTonePlayer`) ; un double la remplace dans les tests.
@MainActor
protocol BringRinging: AnyObject {
    func startRinging()
    func stopRinging()
}

/// Le Bring qui sonne CHEZ MOI : qui, jusqu'à quand.
struct BringIncoming: Equatable, Identifiable {
    let ring: BringRing
    var name: String?
    var avatarURL: String?
    var bannerURL: String?
    let deadline: Date

    var id: String { ring.bringId }
}

/// Ce qui habille l'écran de sonnerie : le nom et les deux images de la personne.
nonisolated struct BringPortrait: Equatable, Sendable {
    let name: String?
    let avatarURL: String?
    let bannerURL: String?
}

/// Où se lit le portrait : les caches d'abord, le réseau ensuite.
@MainActor
protocol BringPortraitResolving {
    func known(_ userId: String) async -> BringPortrait?
    func fetch(_ userId: String) async -> BringPortrait?
}

/// Ce que le Bring dit APRÈS coup, hors de l'écran de sonnerie. La réponse de l'autre n'est pas ici : une notification
/// la dit déjà à la personne qui a fait sonner, app ouverte ou fermée, une seule fois.
@MainActor
protocol BringNoticing {
    /// Ces mots, une réponse ou le message d'un Bring, ne sont pas partis ; `retry` les renvoie.
    func notSent(_ text: String, retry: @escaping () -> Void)
    /// Le compte a changé : ce qui restait à renvoyer n'est plus proposé.
    func retryWithdrawn()
}

/// LE BRING SUR iOS (#13936, sous-lot `proche-bring@ios`, iso du web #16589) — l'état des Brings en vol, des deux
/// côtés, pour toute la durée de l'app.
///
/// - **Recevoir** : `bring:ring` (socket) et le push `bring` au premier plan arrivent ICI, dédoublonnés par
///   `bringId` ; l'écran de sonnerie se monte par-dessus l'app, la sonnerie d'appel joue (elle ignore le
///   silencieux). « Arrêter » la coupe sur tous mes appareils (`DELETE`, optimiste) et ne répond RIEN ; une réponse
///   choisie la coupe aussi et part avec l'arrêt (#26042). L'échéance et l'annulation ne répondent jamais à ma place.
/// - **Cesser** : `bring:stopped` (les deux côtés), ou `expiresAt` — aucun événement n'annonce l'expiration.
/// - **Envoyer** : `outgoing` garde, par destinataire, le Bring qui sonne chez lui, pour « Ça sonne chez X · Annuler ».
/// - Un Bring déjà arrêté ou expiré ne resonne JAMAIS, même si son push arrive après son arrêt.
@MainActor
final class BringCenter: ObservableObject {

    /// Borne de la mémoire des Brings vus : une session n'en voit que quelques-uns.
    private static let seenCap = 64

    @Published private(set) var incoming: BringIncoming?
    /// Les réponses sont ouvertes : la sonnerie est coupée sur ce téléphone, et l'écran reste même si le Bring se termine.
    @Published private(set) var isReplying = false
    /// Le Bring affiché est terminé : ce qui s'écrit encore part comme un message.
    @Published private(set) var isOver = false
    /// Les Brings qui attendent que l'écran se libère : ce qui s'écrit à l'un ne se perd jamais pour un autre.
    @Published private(set) var waiting: [BringIncoming] = []
    @Published private(set) var outgoing: [String: BringSent] = [:]

    private let service: BringProviding
    private let people: CirclePeopleResolving
    private let portraits: BringPortraitResolving?
    private let notices: BringNoticing?
    let words: BringWordsSending?
    private let ringer: BringRinging
    private let now: () -> Date
    private let alarms: BringAlarmCoordinator
    /// Le compte sous lequel la prochaine requête partirait.
    let account: @MainActor () -> String?
    /// Le compte dont ce centre tient les Brings, reçus et envoyés.
    private var owner: String?
    private let isAppActive: @MainActor () -> Bool
    private var seen: [String] = []
    /// Les Brings que la personne a fait taire en ouvrant leurs réponses.
    private var silenced: Set<String> = []
    private var isSounding = false
    /// Les Brings terminés dont le brouillon attend encore.
    private var over: Set<String> = []
    /// La zone libre de chaque Bring présent : son brouillon survit à l'écran qui le montrait.
    var drafts: [String: BringReplyModel] = [:]
    private var timers: [String: Task<Void, Never>] = [:]
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        service: BringProviding,
        people: CirclePeopleResolving,
        portraits: BringPortraitResolving? = nil,
        notices: BringNoticing? = nil,
        words: BringWordsSending? = nil,
        ringer: BringRinging,
        ringEvents: AnyPublisher<BringRing, Never> = BringEvents.ring,
        stoppedEvents: AnyPublisher<BringStopped, Never> = BringEvents.stopped,
        alarms: BringAlarmCoordinator = .inert,
        account: @escaping @MainActor () -> String? = PushTapAddressee.writingAccountId,
        accounts: AnyPublisher<String?, Never> = Empty().eraseToAnyPublisher(),
        isAppActive: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .active },
        now: @escaping () -> Date = { Date() }
    ) {
        self.service = service
        self.people = people
        self.portraits = portraits
        self.notices = notices
        self.words = words
        self.ringer = ringer
        self.now = now
        self.alarms = alarms
        self.account = account
        self.isAppActive = isAppActive
        let lane = OrderedEventLane()
        ringEvents
            .relay(through: lane) { [weak self] ring in await self?.receive(ring) }
            .store(in: &cancellables)
        stoppedEvents
            .relay(through: lane) { [weak self] stopped in await self?.didStop(stopped.bringId) }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
        accounts.sink { [weak self] in self?.accountChanged(to: $0) }.store(in: &cancellables)
    }

    // MARK: - Recevoir

    /// Un Bring arrive (socket, ou push au premier plan). `name` / `avatarURL` : ce que le push a servi ; sans eux,
    /// les caches nomment la personne. Un Bring qui nomme un autre compte du téléphone ne sonne pas ici : y répondre
    /// écrirait au nom du compte actif.
    func receive(_ ring: BringRing, name: String? = nil, avatarURL: String? = nil) {
        guard !seen.contains(ring.bringId), !isPresent(ring.bringId), isForActiveAccount(ring.toUserId) else { return }
        let deadline = ring.deadline(now: now())
        guard deadline > now() else { return remember(ring.bringId) }
        owner = account()
        let servedName = name.flatMap { $0.isEmpty ? nil : $0 }
        let arrived = BringIncoming(ring: ring, name: servedName, avatarURL: avatarURL, deadline: deadline)
        if isReplying {
            waiting.append(arrived)
        } else {
            if let previous = incoming {
                if silenced.contains(previous.id) { waiting.append(previous) } else { remember(previous.id) }
            }
            incoming = arrived
        }
        isSounding = true
        ringer.startRinging()
        HapticFeedback.warning()
        schedule(ring.bringId, at: deadline)
        manageAlarm(for: ring, name: servedName, deadline: deadline)
        if servedName == nil { Task { await self.hydrate(ring) } }
        Task { await self.dress(ring) }
    }

    /// « Arrêter », sur l'écran comme sur l'alarme système : le son cesse avant que le réseau réponde, l'arrêt se propage
    /// à mes autres appareils, et rien n'est répondu. L'arrêt d'un autre Bring ne ferme pas ce qui s'écrit.
    func stop(bringId: String) {
        if incoming?.id == bringId {
            isReplying = false
            guard !isOver else { return dismiss() }
        }
        end(bringId)
        let service = self.service
        Task { try? await service.stop(bringId: bringId) }
    }

    /// Une réponse choisie sur l'écran : elle coupe la sonnerie et part avec l'arrêt. Un envoi raté se dit après coup,
    /// avec de quoi le reprendre ; il ne refait rien sonner. Un Bring déjà terminé ne se répond plus : ni un second
    /// toucher, ni un menu resté ouvert après l'échéance n'envoient rien.
    func answer(_ reply: BringStopReply, to bringId: String) {
        guard let ring = incoming?.ring, ring.bringId == bringId else { return }
        let wasOver = isOver
        isReplying = false
        end(bringId)
        if incoming?.id == bringId { dismiss() }
        let answer = Answer(reply: reply, bringId: bringId, userId: ring.fromUserId, isOver: wasOver,
                            isMine: !ring.toUserId.isEmpty, author: account())
        Task { await self.deliver(answer) }
    }

    // MARK: - Les réponses ouvertes

    /// Ouvrir les réponses coupe le son ici, sans rien annoncer : le Bring sonne encore pour la personne qui l'a envoyé.
    func openReplies(to bringId: String) {
        guard incoming?.id == bringId, !isReplying else { return }
        isReplying = true
        silenced.insert(bringId)
        hushIfQuiet()
        let alarms = self.alarms
        Task { await alarms.cancel(bringId: bringId) }
    }

    /// Fermer sans envoyer revient à l'écran, silencieux ; un Bring terminé entre-temps le quitte. Un autre qui sonne
    /// passe alors devant, et un brouillon commencé reprend l'écran après lui.
    func closeReplies(to bringId: String) {
        guard let current = incoming, current.id == bringId else { return }
        isReplying = false
        guard waiting.contains(where: isAudible), !isOver || drafts[bringId]?.hasDraft == true else {
            if isOver { dismiss() }
            return
        }
        if isOver { over.insert(bringId) }
        waiting.append(current)
        dismiss()
    }

    /// Le message est parti : ce Bring n'a plus rien à dire, qu'il soit à l'écran ou en attente derrière un autre.
    func didWrite(to bringId: String) {
        waiting.removeAll { $0.id == bringId }
        closeReplies(to: bringId)
        tidy()
    }

    /// Le Bring qui sonne derrière ce qui s'écrit : il s'annonce, et s'arrête, sans quitter l'écran.
    var announced: BringIncoming? {
        isReplying ? waiting.first(where: isAudible) : nil
    }

    /// Un message écrit part : la sonnerie s'arrête partout, sans réponse, et l'écran attend que le message soit parti.
    func stopToWrite(to bringId: String) {
        guard isPresent(bringId), !over.contains(bringId), incoming?.id != bringId || !isOver else { return }
        end(bringId)
        let service = self.service
        Task { try? await service.stop(bringId: bringId) }
    }

    /// L'écran se libère : celui qui sonne encore passe d'abord, puis le brouillon laissé de côté, panneau ouvert si son
    /// Bring est terminé.
    private func dismiss() {
        let next = waiting.first(where: isAudible) ?? waiting.first
        waiting.removeAll { $0.id == next?.id }
        let isDraftOnly = next.map { over.remove($0.id) != nil } ?? false
        (isReplying, isOver, incoming) = (isDraftOnly, isDraftOnly, next)
        tidy()
    }

    private func isPresent(_ bringId: String) -> Bool {
        incoming?.id == bringId || waiting.contains { $0.id == bringId }
    }

    private func isAudible(_ bring: BringIncoming) -> Bool {
        !silenced.contains(bring.id)
    }

    /// Le son ne cesse que lorsque plus aucun Bring ne le demande.
    private func hushIfQuiet() {
        guard isSounding, incoming.map(isAudible) != true, !waiting.contains(where: isAudible) else { return }
        isSounding = false
        ringer.stopRinging()
    }

    /// Ce qui n'est plus présent ne garde ni silence ni brouillon.
    private func tidy() {
        silenced = silenced.filter(isPresent)
        over = over.filter(isPresent)
        drafts = drafts.filter { isPresent($0.key) }
    }

    /// Les mêmes gestes sur la bannière, attendus : l'action s'exécute en arrière-plan, et le système ne la laisse vivre
    /// que le temps de sa réponse. Un Bring adressé à un autre compte n'est ni arrêté ni répondu sous celui-ci.
    func stopAndWait(_ banner: BringBannerAnswer) async {
        guard isForActiveAccount(banner.toUserId) else { return }
        if incoming?.id == banner.bringId { isReplying = false }
        end(banner.bringId)
        guard let reply = banner.reply else { return _ = try? await service.stop(bringId: banner.bringId) }
        await deliver(Answer(reply: reply, bringId: banner.bringId, userId: banner.fromUserId, isOver: false,
                             isMine: banner.toUserId != nil, author: account()))
    }

    /// Une réponse, liée au compte qui l'a choisie. `isMine` : le Bring nommait ce compte.
    private struct Answer {
        let reply: BringStopReply
        let bringId: String
        let userId: String?
        let isOver: Bool
        let isMine: Bool
        let author: String?
    }

    /// Une conversation en clair : la réponse part avec l'arrêt, et le serveur l'inscrit. Chiffrée, ou pas encore connue :
    /// l'arrêt part seul, sans attendre, puis la phrase suit comme un message, sous le régime de la conversation.
    /// Une panne n'empêche pas la phrase de suivre ; un refus définitif de l'arrêt, si. Le compte a changé : rien ne part.
    private func deliver(_ answer: Answer) async {
        guard answer.author == account() else { return }
        let known = answer.isOver ? nil : await sealed(with: answer.userId)
        guard answer.author == account() else { return }
        guard let words, let userId = answer.userId, known != false else {
            do { try await service.stop(bringId: answer.bringId, reply: answer.reply) } catch { offerAgain(answer) }
            return
        }
        if !answer.isOver {
            do { try await service.stop(bringId: answer.bringId) } catch {
                if BringStopRefusal.isFinal(error, isMine: answer.isMine) { return offerAgain(answer) }
            }
        }
        await send(.phrase(BringPhrases.text(answer.reply), link: .reply(to: answer.bringId), author: answer.author)) {
            try await words.send($0, to: userId)
        }
    }

    private func offerAgain(_ answer: Answer) {
        guard answer.author == account() else { return }
        notices?.notSent(BringPhrases.text(answer.reply)) { [weak self] in Task { await self?.deliver(answer) } }
    }

    private func sealed(with userId: String?) async -> Bool? {
        guard let words, let userId else { return nil }
        return await words.isSealed(with: userId)
    }

    /// La reprise renvoie les MÊMES mots : un message déjà arrivé ne se double pas.
    private func send(_ outgoing: BringWords, by send: @escaping @MainActor (BringWords) async throws -> Void) async {
        guard outgoing.author == account() else { return }
        do {
            try await send(outgoing)
        } catch {
            guard outgoing.author == account() else { return }
            notices?.notSent(outgoing.text) { [weak self] in Task { await self?.send(outgoing, by: send) } }
        }
    }

    // MARK: - Envoyer

    /// Le message qui accompagne la sonnerie, inscrit chiffré par l'app quand le serveur ne peut pas le lire.
    /// `author` : le compte qui a fait sonner.
    func inscribe(_ message: BringMessage, of sent: BringSent, by author: String?) {
        guard let words else { return }
        let outgoing = BringWords.phrase(BringPhrases.text(message), link: .sent(sent.bringId), author: author)
        Task { await self.send(outgoing) { try await words.sendIfSealed($0, to: sent.toUserId) } }
    }

    func didSend(_ sent: BringSent) {
        owner = account()
        outgoing[sent.toUserId] = sent
        let deadline = BringInstant.parse(sent.expiresAt) ?? now().addingTimeInterval(BringContract.ringWindow)
        schedule(sent.bringId, at: deadline)
    }

    /// « Annuler » : l'expéditeur arrête le Bring qui sonne chez l'autre. Optimiste.
    func cancelOutgoing(to userId: String) {
        guard let sent = outgoing[userId] else { return }
        end(sent.bringId)
        let service = self.service
        Task { try? await service.stop(bringId: sent.bringId) }
    }

    // MARK: - Cesser

    /// `bring:stopped` ou push `bring_stopped` : cesser de sonner, des deux côtés.
    func didStop(_ bringId: String) {
        end(bringId)
    }

    /// Ce qui a passé son `expiresAt` cesse — le minuteur l'appelle, sans événement du serveur.
    func expireDue() {
        let instant = now()
        waiting.filter { $0.deadline <= instant }.forEach { end($0.id) }
        if let current = incoming, current.deadline <= instant { end(current.id) }
        outgoing.values
            .filter { (BringInstant.parse($0.expiresAt) ?? .distantPast) <= instant }
            .forEach { end($0.bringId) }
    }

    /// Un autre compte, ou plus aucun : les Brings du précédent quittent l'écran, et rien de lui ne se renvoie.
    private func accountChanged(to account: String?) {
        guard account != owner else { return }
        notices?.retryWithdrawn()
        isReplying = false
        drafts = [:]
        waiting.forEach { end($0.id) }
        if let current = incoming { end(current.id) }
        outgoing.values.map(\.bringId).forEach(end)
        dismiss()
    }

    /// Un Bring qui ne nomme pas son destinataire (passerelle d'avant #21300) : le compte actif fait foi.
    private func isForActiveAccount(_ recipient: String?) -> Bool {
        CommentOwnership.identity(recipient).map { $0 == CommentOwnership.identity(account()) } ?? true
    }

    private func end(_ bringId: String) {
        remember(bringId)
        let alarms = self.alarms
        Task { await alarms.cancel(bringId: bringId) }
        timers.removeValue(forKey: bringId)?.cancel()
        if waiting.contains(where: { $0.id == bringId }) { endWaiting(bringId) }
        if incoming?.id == bringId, !isOver {
            silenced.insert(bringId)
            hushIfQuiet()
            if isReplying { isOver = true } else { dismiss() }
        }
        outgoing = outgoing.filter { $0.value.bringId != bringId }
    }

    /// Terminé en attente : il se tait et s'en va, sauf si un brouillon lui est encore destiné.
    private func endWaiting(_ bringId: String) {
        silenced.insert(bringId)
        hushIfQuiet()
        if drafts[bringId]?.hasDraft == true { over.insert(bringId) } else { waiting.removeAll { $0.id == bringId } }
        tidy()
    }

    /// AlarmKit sonne là où la sonnerie de l'app ne le peut pas (silencieux, Concentration, app à l'arrière-plan) ; au
    /// premier plan, l'app sonne seule et retire l'alarme qu'une extension aurait posée — jamais deux sonneries.
    private func manageAlarm(for ring: BringRing, name: String?, deadline: Date) {
        let alarms = self.alarms
        let bringId = ring.bringId
        guard alarms.enabled else {
            BringAlarmLog.note("app : Bring \(bringId) reçu, essai AlarmKit fermé")
            return
        }
        let active = isAppActive()
        BringAlarmLog.note("app : Bring \(bringId) reçu, app active \(active)")
        guard BringAlarmPlan.appShouldRingAlarm(enabled: alarms.enabled, appIsActive: active) else {
            Task {
                await alarms.cancel(bringId: bringId)
                await alarms.primeAuthorization()
            }
            return
        }
        let request = BringAlarmPlan.Request(
            bringId: bringId,
            title: BringAlarmWording.title(name: name),
            stopLabel: BringAlarmWording.stop,
            deadline: deadline
        )
        Task { await alarms.apply(.ring(request), mayAsk: false) }
    }

    private func remember(_ bringId: String) {
        guard !seen.contains(bringId) else { return }
        seen = Array((seen + [bringId]).suffix(Self.seenCap))
    }

    private func schedule(_ bringId: String, at deadline: Date) {
        timers.removeValue(forKey: bringId)?.cancel()
        let delay = max(0, deadline.timeIntervalSince(now()))
        timers[bringId] = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(delay))
            } catch {
                return
            }
            self?.expireDue()
        }
    }

    private func hydrate(_ ring: BringRing) async {
        let known = await people.people(for: [ring.fromUserId])
        guard let person = known[ring.fromUserId] else { return }
        update(ring.bringId) {
            $0.name = person.name
            $0.avatarURL = $0.avatarURL ?? person.avatarURL
        }
    }

    /// Complète un Bring là où il est, à l'écran ou en attente.
    private func update(_ bringId: String, _ complete: (inout BringIncoming) -> Void) {
        if var current = incoming, current.id == bringId {
            complete(&current)
            if current != incoming { incoming = current }
        } else if let index = waiting.firstIndex(where: { $0.id == bringId }) {
            var current = waiting[index]
            complete(&current)
            if current != waiting[index] { waiting[index] = current }
        }
    }

    /// La bannière et la photo qui font le fond : ce que les caches savent tout de suite, puis le profil si la bannière
    /// leur manque. L'écran n'attend ni l'un ni l'autre.
    private func dress(_ ring: BringRing) async {
        guard let portraits else { return }
        let known = await portraits.known(ring.fromUserId)
        if let known { wear(known, for: ring) }
        guard known?.bannerURL?.isEmpty != false, isPresent(ring.bringId) else { return }
        if let fetched = await portraits.fetch(ring.fromUserId) { wear(fetched, for: ring) }
    }

    private func wear(_ portrait: BringPortrait, for ring: BringRing) {
        update(ring.bringId) {
            $0.name = $0.name ?? portrait.name
            $0.avatarURL = $0.avatarURL ?? portrait.avatarURL
            $0.bannerURL = portrait.bannerURL ?? $0.bannerURL
        }
    }
}

// MARK: - Les pushes du Bring au premier plan

extension BringRing {
    /// Le push `bring` avec le compte que sa charge nomme, que le SDK ne lit pas.
    nonisolated init?(push userInfo: [AnyHashable: Any], to recipient: String?) {
        guard let ring = BringRing(push: userInfo) else { return nil }
        self.init(bringId: ring.bringId, fromUserId: ring.fromUserId, toUserId: recipient ?? "", sentAt: ring.sentAt,
                  expiresAt: ring.expiresAt, message: ring.message)
    }
}

extension BringCenter {
    /// Les deux types de push que le centre consomme lui-même, sans bannière.
    nonisolated static func handlesPush(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let type = userInfo["type"] as? String else { return false }
        return type == BringContract.ringPushType || type == BringContract.stoppedPushType
    }

    /// Un Bring pour un AUTRE compte du téléphone : l'écran de sonnerie est celui du compte actif, il reste une bannière.
    static func ringsAnotherAccount(_ userInfo: [AnyHashable: Any], activeUserId: String?) -> Bool {
        userInfo["type"] as? String == BringContract.ringPushType
            && !NotificationReplyFailure.isAddressed(to: activeUserId, userInfo: userInfo)
    }

    /// Le push `bring` ou `bring_stopped` reçu par l'app vivante (premier plan, ou un toucher sur la bannière).
    func receive(push ring: BringRing?, stopped: BringStopped?, name: String?, avatarURL: String?) {
        if let stopped { didStop(stopped.bringId) }
        if let ring { receive(ring, name: name, avatarURL: avatarURL?.isEmpty == true ? nil : avatarURL) }
    }
}
