import Foundation
import MeeshyE2EE
import MeeshySDK
import os
import UIKit

extension KernelDepositPinStoring {
    /// Lit, change et écrit l'épingle d'un compte d'un seul geste : personne n'écrit entre les deux. Rend ce qui fait foi ensuite :
    /// l'épingle changée, ou la stricte si le trousseau l'a refusée.
    @MainActor @discardableResult
    func edit(_ account: String, _ change: (inout KernelDepositPin) -> Void) -> KernelDepositPin {
        let before = pin(for: account) ?? KernelDepositPin()
        var pin = before
        change(&pin)
        guard pin != before else { return pin }
        do {
            try save(pin, for: account)
            return pin
        } catch {
            Logger.e2ee.error("kernel deposit: pin not saved: \(error.localizedDescription, privacy: .public)")
            return self.pin(for: account) ?? pin
        }
    }
}

/// L'ajout sans code, Kernel FERMÉ (#25158) : dire si un lot peut s'en passer, puis l'envoyer. Aucune session, aucune clé du
/// coffre : la clé publique que cet appareil a prouvée à une ouverture, et rien d'autre.
@MainActor
final class KernelDepositor {
    nonisolated deinit {}
    static let shared = KernelDepositor(parts: .shared)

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
        var error: (any Error)?
        /// L'élément coupé est peut-être déjà gardé : sa validation est partie, la réponse s'est perdue.
        var isUnsure = false
        /// Comptés avec les gardés, sans être partis : ce lot tenait déjà le même contenu.
        var twins: Set<UUID> = []
    }

    private let status: @Sendable @concurrent () async throws -> KernelStatus
    private let sender: KernelDepositSender
    private let box: any KernelDepositSealing
    private let pins: any KernelDepositPinStoring
    private let account: @MainActor () -> String?
    private let isUnlocked: @MainActor () -> Bool
    private let patience: Duration
    private let now: @MainActor () -> Date
    private let parts: KernelSealedParts?
    private var reading: Reading?
    private var watch: (any NSObjectProtocol)?

    init(status: @escaping @Sendable @concurrent () async throws -> KernelStatus = { try await KernelService.shared.status() },
         service: any KernelDepositSending = KernelService.shared, box: any KernelDepositSealing = KernelDepositBox(),
         pins: any KernelDepositPinStoring = KernelDepositPinKeychain(),
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId },
         isUnlocked: @escaping @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
         parts: KernelSealedParts? = nil, center: NotificationCenter = .default, patience: Duration = .seconds(3), now: @escaping @MainActor () -> Date = { Date() }) {
        self.status = status
        sender = KernelDepositSender(service: service)
        self.box = box
        self.pins = pins
        self.account = account
        self.isUnlocked = isUnlocked
        self.patience = patience
        self.parts = parts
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

    /// Les éléments l'un après l'autre, jusqu'au premier qui résiste. Le même contenu deux fois dans ce lot ne part qu'une fois (#26486) ;
    /// ce que le Kernel tient déjà ne se dit pas à qui n'a pas donné le code.
    func deposit(_ items: [KernelIncoming], under pin: KernelDepositPin, for account: String,
                 kept: @MainActor (KernelIncoming) -> Void = { _ in }) async -> Ending {
        var ending = Ending()
        var sent: [KernelCategory: Set<KernelObject>] = [:]
        let shelf = await parts?.shelf(for: account)
        for item in items {
            let isCommitSent = OSAllocatedUnfairLock(initialState: item.mayBeKept)
            do {
                try await stays(account)()
                KernelAddsUnderWay.shared.move(item.clientItemId, to: .sealing(0))
                let item = try await item.identified(goOn: stays(account))
                if !item.mayBeKept, let object = item.object, sent[item.category]?.contains(object) == true {
                    ending.kept += 1
                    ending.twins.insert(item.id)
                    kept(item)
                    continue
                }
                let weight = item.data.count
                let job = try await Self.job(item, under: pin, box: box)
                _ = try await KernelAddsUnderWay.shared.following(item.clientItemId, plainSize: weight) { _ in
                    try await sender.send(job, KernelDepositSender.Steps(
                        goOn: stays(account),
                        started: { _ in isCommitSent.withLock { $0 = false } },
                        uploaded: { await shelf?.keep($2, as: $1, of: $0, whole: weight) },
                        mayCommit: { isCommitSent.withLock { $0 = true }; return true }))
                }
                ending.kept += 1
                if let object = item.object { sent[item.category, default: []].insert(object) }
                kept(item)
            } catch {
                ending.error = error
                ending.isUnsure = isCommitSent.withLock { $0 } && (item.mayBeKept || KernelDepositObstacle.leavesADoubt(error))
                learn(error, for: account)
                break
            }
        }
        return ending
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
