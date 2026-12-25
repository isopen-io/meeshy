import Foundation
import MeeshyE2EE
import MeeshySDK
import os
import UIKit

extension KernelDepositPinStoring {
    /// Lit, change et écrit l'épingle d'un compte d'un seul geste : personne n'écrit entre les deux.
    @MainActor @discardableResult
    func edit(_ account: String, _ change: (inout KernelDepositPin) -> Void) -> KernelDepositPin {
        let before = pin(for: account) ?? KernelDepositPin()
        var pin = before
        change(&pin)
        guard pin != before else { return pin }
        do {
            try save(pin, for: account)
        } catch {
            Logger.e2ee.error("kernel deposit: pin not saved: \(error.localizedDescription, privacy: .public)")
        }
        return pin
    }
}

/// L'ajout sans code, Kernel FERMÉ (#25158) : dire si un lot peut s'en passer, puis l'envoyer. Aucune session, aucune clé du
/// coffre : la clé publique que cet appareil a prouvée à une ouverture, et rien d'autre.
@MainActor
final class KernelDepositor {
    nonisolated deinit {}
    static let shared = KernelDepositor()

    /// Un état relu il y a moins longtemps fait encore foi.
    private static let freshness: TimeInterval = 30

    private struct Reading {
        let status: KernelStatus
        let account: String
        let date: Date
        var isStale = false
    }

    /// Où s'est arrêté un lot. `error` absent : tout est gardé.
    struct Ending {
        var kept = 0
        /// Ceux dont l'auteur ne permet plus la garde : rien n'en est parti cette fois.
        var refused: [KernelIncoming] = []
        var error: (any Error)?
        /// L'élément coupé est peut-être déjà gardé : sa validation est partie, la réponse s'est perdue.
        var isUnsure = false
    }

    private let status: @Sendable @concurrent () async throws -> KernelStatus
    private let sender: KernelDepositSender
    private let service: any KernelDepositSending
    private let box: any KernelDepositSealing
    private let pins: any KernelDepositPinStoring
    private let account: @MainActor () -> String?
    private let isUnlocked: @MainActor () -> Bool
    private let patience: Duration
    private let now: @MainActor () -> Date
    private var reading: Reading?
    /// Par compte, ce que des essais coupés ont commencé : de quoi le retirer.
    private var unfinished: [String: [UUID: KernelDepositTicket]] = [:]
    private var watch: (any NSObjectProtocol)?

    init(status: @escaping @Sendable @concurrent () async throws -> KernelStatus = { try await KernelService.shared.status() },
         service: any KernelDepositSending = KernelService.shared, box: any KernelDepositSealing = KernelDepositBox(),
         pins: any KernelDepositPinStoring = KernelDepositPinKeychain(),
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         isUnlocked: @escaping @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
         center: NotificationCenter = .default, patience: Duration = .seconds(3), now: @escaping @MainActor () -> Date = { Date() }) {
        self.status = status
        sender = KernelDepositSender(service: service)
        self.service = service
        self.box = box
        self.pins = pins
        self.account = account
        self.isUnlocked = isUnlocked
        self.patience = patience
        self.now = now
        watch = center.addObserver(forName: .kernelStateChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reading?.isStale = true }
        }
    }

    // MARK: - La porte

    /// L'épingle d'abord : sans clé d'ici, ou le code exigé, la passerelle n'est même pas interrogée. Un état en mémoire ne sert que s'il
    /// laisse ajouter ; s'il mène au code, il se relit.
    func decide(_ batch: KernelKeepBatch) async -> KernelDepositGate.Decision {
        guard let account = account() else { return .code(.neverOpenedHere) }
        let first = decide(batch, for: account, status: nil)
        guard first == .code(.statusUnknown) else { return first }
        if let reading, reading.account == account, !reading.isStale, now().timeIntervalSince(reading.date) < Self.freshness,
           case .deposit(let pin) = decide(batch, for: account, status: reading.status) { return .deposit(pin) }
        return decide(batch, for: account, status: await readStatus(for: account))
    }

    private func decide(_ batch: KernelKeepBatch, for account: String, status: KernelStatus?) -> KernelDepositGate.Decision {
        let started = batch.items.map(\.origin.provenance) + (batch.message.map { [$0.draft.provenance] } ?? [])
        return KernelDepositGate.decide(folders: batch.folders, started: started, status: status, pin: pins.pin(for: account), now: now())
    }

    /// Une lecture, bornée. Sans réponse, le dernier état connu ; sans lui, rien.
    private func readStatus(for account: String) async -> KernelStatus? {
        let read = Task { [weak self, status] in
            guard let served = try? await status(), let self, !Task.isCancelled else { return }
            learn(served, for: account)
        }
        await KernelPatience().wait(for: read, atMost: patience)
        read.cancel()
        return reading.flatMap { $0.account == account ? $0.status : nil }
    }

    private func learn(_ served: KernelStatus, for account: String) {
        guard self.account() == account else { return }
        reading = Reading(status: served, account: account, date: now())
        pins.edit(account) { $0.read(served) }
    }

    // MARK: - Envoyer

    /// Les éléments l'un après l'autre, jusqu'au premier qui résiste.
    func deposit(_ items: [KernelIncoming], under pin: KernelDepositPin, for account: String,
                 kept: @MainActor (KernelIncoming) -> Void = { _ in }) async -> Ending {
        var ending = Ending()
        for item in items {
            let isCommitSent = OSAllocatedUnfairLock(initialState: item.mayBeKept)
            let ticket = OSAllocatedUnfairLock<KernelDepositTicket?>(initialState: nil)
            do {
                try await stays(account)()
                let permit = await item.permit()
                try Task.checkCancellation()
                switch permit {
                case .granted: break
                case .unread: throw URLError(.networkConnectionLost)
                case .withdrawn:
                    ending.refused.append(item)
                    continue
                }
                let job = try await Self.job(item, under: pin, box: box)
                _ = try await sender.send(job, KernelDepositSender.Steps(
                    goOn: stays(account),
                    started: { started in
                        isCommitSent.withLock { $0 = false }
                        ticket.withLock { $0 = started }
                    },
                    mayCommit: { isCommitSent.withLock { $0 = true }; return true }))
                unfinished[account]?[item.id] = nil
                ending.kept += 1
                kept(item)
            } catch {
                ending.error = error
                if let ticket = ticket.withLock({ $0 }) { remember(ticket, of: item.id, for: account) }
                ending.isUnsure = isCommitSent.withLock { $0 } && (item.mayBeKept || KernelDepositObstacle.leavesADoubt(error))
                learn(error, for: account)
                break
            }
        }
        return ending
    }

    private func remember(_ ticket: KernelDepositTicket, of item: UUID, for account: String) {
        unfinished = unfinished.filter { $0.key == account }
        unfinished[account, default: [:]][item] = ticket
    }

    /// On ne gardera pas `items` : ce qui était parti sans code se retire, et n'est alors plus en doute. Le code exigé, ou un
    /// autre compte : rien ne part. L'app quittée entre-temps n'arrête pas un retrait commencé.
    func withdraw(_ items: [KernelIncoming], for account: String?) async -> [KernelIncoming] {
        guard let account, pins.pin(for: account)?.setting?.requiresCode != true else { return items }
        var left = items
        for index in left.indices where self.account() == account {
            guard let ticket = unfinished[account]?.removeValue(forKey: left[index].id), let token = ticket.depositToken else { continue }
            let withdrawal = Task { [service] in try await service.abandonDeposit(id: ticket.id, token: token) }
            if (try? await withdrawal.value) != nil { left[index].mayBeKept = false }
        }
        return left
    }

    /// Un message entier. Lève quand il reste à garder, avec le même brouillon.
    func deposit(_ parcel: KernelKeptParcel, under pin: KernelDepositPin, for account: String) async throws -> KernelKeptOutcome {
        let recheck = parcel.recheck
        do {
            return try await KernelKeptDepositor(account: account, pin: pin, sender: sender, box: box).keep(
                parcel.draft, goOn: stays(account), recheck: { await recheck() }, owes: { [weak self] in await self?.owe($0, for: account) })
        } catch {
            learn(error, for: account)
            throw error
        }
    }

    /// Rien ne part sous un autre compte que celui du lot. Rien ne se lit téléphone verrouillé : ces octets sont projetés depuis des
    /// fichiers que le système scelle alors, et les lire arrêterait l'app. Le lot se reprend au retour.
    private func stays(_ owner: String) -> @Sendable @concurrent () async throws -> Void {
        { [account, isUnlocked] in guard await account() == owner, await isUnlocked() else { throw CancellationError() } }
    }

    private func owe(_ id: String, for account: String) { pins.edit(account) { $0.owesWithdrawal(of: id) } }

    /// Un refus dit que l'état retenu ne vaut plus ; le code exigé se retient, lui, au-delà.
    private func learn(_ error: any Error, for account: String) {
        reading?.isStale = true
        if KernelDepositObstacle(error) == .codeRequired, self.account() == account { pins.edit(account) { $0.harden() } }
    }

    /// Hors du fil principal : le sceau, la vignette, le manifeste, puis chaque part à son tour.
    @concurrent nonisolated private static func job(_ item: KernelIncoming, under pin: KernelDepositPin,
                                                    box: any KernelDepositSealing) async throws -> KernelDepositSender.Job {
        let seal = try item.origin.seal(item.itemKey, clientItemId: item.clientItemId, folder: item.category.rawValue, under: pin, box: box)
        let manifest = try KernelCrypto.sealManifest(await item.manifest(), dek: item.itemKey)
        let data = item.data, key = item.itemKey
        return KernelDepositSender.Job(
            KernelDepositRequest(clientItemId: item.clientItemId, seal: seal, encryptedManifest: manifest, plainSize: data.count)) {
            try KernelCrypto.sealPart(data, part: $0, dek: key)
        }
    }
}
