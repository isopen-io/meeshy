import CryptoKit
import Foundation
import MeeshyE2EE
import MeeshySDK
import os

/// L'ajout sans code, vu d'un coffre OUVERT (#25158) : prouver les clés de dépôt servies, les épingler, en donner une aux dossiers
/// qui n'en ont pas, et remettre sous la clé de leur dossier les éléments ajoutés sans code.
///
/// Tout s'y fait À CÔTÉ de ce pour quoi on a ouvert : rien ici ne fait échouer ni attendre une ouverture ou une garde. Les clés
/// privées de dépôt vivent et meurent avec celles des dossiers, que le modèle seul tient (`folderKeys`).
@MainActor
final class KernelDepositRing {
    nonisolated deinit {}

    private struct Opening {
        let account: String
        let session: String
        let vault: KernelDepositVault
        /// `false` : le serveur donne un autre nom au coffre dont on se souvient. Rien ne s'épingle ni ne s'écrit.
        let isTrusted: Bool
    }

    /// Les clés que le coffre tient À CET INSTANT ; posées par le modèle.
    var masterKey: @MainActor () -> SymmetricKey? = { nil }
    var folderKeys: @MainActor () -> [String: SymmetricKey] = { [:] }
    /// Une clé prouvée APRÈS l'ouverture ; posé par le modèle.
    var proved: @MainActor (String) -> Void = { _ in }

    /// Dossier → sa clé prouvée : toujours un sous-ensemble de `folderKeys`.
    private(set) var keys: [String: KernelDepositKey] = [:]
    /// « Demander le code à chaque ajout », tel que cet appareil s'en souvient.
    private(set) var requiresCode = false

    private let service: any KernelDepositServiceProviding
    private let box: any KernelDepositSealing
    private let pins: any KernelDepositPinStoring
    private var opening: Opening?
    /// La passerelle dit l'ajout sans code coupé : aucune paire ne se tire ni ne s'offre. Son silence (aucun Kernel encore, état pas
    /// encore lu) n'est pas une coupure : une création offre ses paires même si la relecture qui la suit échoue.
    private var isTurnedOff = false
    /// Les dossiers dont la paire servie a raté la preuve : elle ne se remplace pas, ils restent sur le code.
    private var refused: Set<String> = []
    /// Les dossiers pour lesquels cette ouverture a déjà offert une paire.
    private var offered: Set<String> = []
    private var provisioning: Task<Void, Never>?
    /// Les passes en vol tiennent des clés de dossier : elles meurent avec le coffre.
    private var conversions: [Task<Void, Never>] = []
    /// Avance quand le coffre se ferme : ce qui est encore en vol n'épingle ni ne convertit plus rien.
    private var generation = 0

    init(service: any KernelDepositServiceProviding = KernelService.shared, box: any KernelDepositSealing = KernelDepositBox(),
         pins: any KernelDepositPinStoring = KernelDepositPinKeychain()) {
        self.service = service
        self.box = box
        self.pins = pins
    }

    // MARK: - Ouvrir

    /// Une ouverture : le coffre, ou un dossier à code propre par-dessus (`opensVault: false`). Les clés qu'elle donne sont déjà
    /// tenues, aucune n'a encore été réduite. Rien n'attend le réseau.
    func opened(_ grant: KernelSessionGrant, session: String, account: String?, opensVault: Bool) {
        if opensVault { forget() }
        guard let account, let deposit = grant.deposit, let held = masterKey() else { return }
        guard let vault = KernelDepositVault(of: grant) else {
            Logger.e2ee.error("kernel deposit: the opening contradicts itself about its vault")
            return edit(account) { $0.forgetKeys() }
        }
        edit(account) { pin in
            let verdict = KernelDepositSettingRule.atOpening(deposit.setting, vault: vault, memory: pin.setting, masterKey: held)
            pin.setting = verdict.memory
            pin.enter(vault)
            opening = Opening(account: account, session: session, vault: vault, isTrusted: verdict.trustsTheVault)
            guard verdict.trustsTheVault else { return }
            let open = folderKeys()
            for pair in deposit.keys {
                guard let folderKey = open[pair.folder] else { continue }
                prove(pair, of: pair.folder, in: vault, folderKey: folderKey, pinningIn: &pin)
            }
        }
        provision()
    }

    /// Une clé de dossier vient d'apparaître dans ce coffre ouvert, l'ajout sans code vient d'être rétabli, ou le code n'est plus demandé.
    func provision() {
        guard let opening, opening.isTrusted, !isTurnedOff, !requiresCode else { return }
        let missing = folderKeys().filter { keys[$0.key] == nil && !refused.contains($0.key) && !offered.contains($0.key) }
        let pairs = missing.sorted { $0.key < $1.key }.compactMap { folder, folderKey in
            try? KernelDepositKey.generated(for: folder, in: opening.vault, folderKey: folderKey, box: box).pair
        }
        guard !pairs.isEmpty else { return }
        offered.formUnion(pairs.map(\.folder))
        let startedAt = generation, previous = provisioning
        provisioning = Task { [weak self] in
            await previous?.value
            for pair in pairs { await self?.offer(pair, under: opening, since: startedAt) }
        }
    }

    /// La passerelle garde la PREMIÈRE paire d'un dossier et la rend : la nôtre, ou celle d'un autre appareil, à prouver.
    private func offer(_ pair: KernelDepositPair, under opening: Opening, since startedAt: Int) async {
        guard generation == startedAt else { return }
        do {
            let held = try await service.writeDepositKey(folder: pair.folder, publicKey: pair.publicKey,
                                                         sealedPrivateKey: pair.sealedPrivateKey, session: opening.session)
            guard generation == startedAt else { return }
            edit(opening.account) { pin in
                if let folderKey = folderKeys()[pair.folder] {
                    prove(held, of: pair.folder, in: opening.vault, folderKey: folderKey, pinningIn: &pin)
                } else if held == pair {
                    pin.pin(pair.publicKey, of: pair.folder, in: opening.vault)
                }
            }
            if keys[pair.folder] != nil { proved(pair.folder) }
        } catch KernelServiceError.depositCodeRequired {
            guard generation == startedAt else { return }
            edit(opening.account) { $0.harden() }
        } catch {
            Logger.e2ee.error("kernel deposit: no key for \(pair.folder, privacy: .public): \(String(describing: type(of: error)), privacy: .public)")
        }
    }

    private func prove(_ pair: KernelDepositPair, of folder: String, in vault: KernelDepositVault, folderKey: SymmetricKey,
                       pinningIn pin: inout KernelDepositPin) {
        guard pair.folder == folder, let key = try? KernelDepositKey(proving: pair, in: vault, folderKey: folderKey, box: box) else {
            keys[folder] = nil
            refused.insert(folder)
            pin.forget(folder: folder)
            return Logger.e2ee.error("kernel deposit: the key served for \(folder, privacy: .public) fails its proof")
        }
        keys[folder] = key
        refused.remove(folder)
        pin.pin(key)
    }

    // MARK: - Fermer

    /// Le coffre se ferme : rien ne reste en mémoire.
    func forget() {
        generation += 1
        opening = nil
        keys = [:]
        refused = []
        offered = []
        provisioning = nil
        conversions.forEach { $0.cancel() }
        conversions = []
    }

    /// Des clés de dossier viennent de s'effacer : les leurs aussi.
    func followFolderKeys() {
        let held = folderKeys()
        keys = keys.filter { held[$0.key] != nil }
    }

    /// Laisse finir les paires en vol avant de fermer, pour que le prochain ajout ne redemande pas le code.
    func settle(atMost limit: Duration = .seconds(3)) async {
        guard opening != nil, let provisioning else { return }
        await KernelPatience().wait(for: provisioning, atMost: limit)
    }

    // MARK: - Ce que dit le serveur

    /// Un état relu, coffre ouvert ou non : il efface et durcit, il ne relâche jamais. L'ajout sans code rétabli, un coffre déjà
    /// ouvert offre ses paires ici.
    func read(_ status: KernelStatus, account: String?) {
        guard let account else { return }
        isTurnedOff = status.deposit?.available == false
        edit(account) { $0.read(status) }
        provision()
    }

    /// Le réglage s'écrit sous la clé maîtresse d'un coffre qu'on a reconnu.
    var canChangeSetting: Bool { opening?.isTrusted == true && masterKey() != nil }

    /// Écrit le réglage, scellé sous la clé maîtresse : seule l'ouverture d'un coffre peut en changer.
    func requireCode(_ required: Bool, above status: KernelDepositStatus?, origin: String) async throws {
        guard let opening, opening.isTrusted, let sealingKey = masterKey() else { throw KernelServiceError.unavailable }
        let startedAt = generation
        let version = KernelDepositSettingRule.nextVersion(memory: pins.pin(for: opening.account)?.setting, status: status)
        let setting = try KernelDepositSetting(vault: opening.vault, version: version, mode: required ? .codeRequired : .allowed)
        do {
            let held = try await service.writeDepositSetting(
                requiresCode: required, settingSeal: try KernelCrypto.sealDepositSetting(setting, masterKey: sealingKey), version: version,
                session: opening.session, origin: origin)
            learn(held, under: opening, since: startedAt)
        } catch KernelServiceError.depositSettingConflict(let held) {
            learn(held, under: opening, since: startedAt)
            throw KernelServiceError.depositSettingConflict(held)
        }
    }

    /// Coffre refermé entre-temps, plus rien ne se vérifie : seul un durcissement se retient.
    private func learn(_ served: KernelDepositSettingReply, under opening: Opening, since startedAt: Int) {
        edit(opening.account) { pin in
            guard generation == startedAt, let held = masterKey() else {
                if served.requiresCode { pin.harden() }
                return
            }
            pin.setting = KernelDepositSettingRule.atOpening(served, vault: opening.vault, memory: pin.setting, masterKey: held).memory
        }
        guard generation == startedAt, !requiresCode else { return }
        offered = []
        provision()
    }

    private func edit(_ account: String, _ change: (inout KernelDepositPin) -> Void) {
        requiresCode = pins.edit(account, change).setting?.requiresCode ?? false
    }

    // MARK: - Ce que le Kernel fermé a laissé

    /// Retire les messages gardés sans code puis supprimés : le dossier est ouvert, son code vient d'être donné.
    func withdraw(from folder: KernelKeptFolder, account: String?) async {
        guard let account, let due = pins.pin(for: account)?.dueWithdrawals, !due.isEmpty else { return }
        let gone = await folder.withdraw(due: due)
        edit(account) { $0.withdrew(gone) }
    }

    /// Un message supprimé depuis, dont l'ajout n'a pas encore pu se retirer.
    func owesWithdrawal(of id: String, account: String?) -> Bool {
        owedWithdrawals(account: account).contains(id)
    }

    func owedWithdrawals(account: String?) -> Set<String> { Set(account.flatMap(pins.pin(for:))?.dueWithdrawals ?? []) }

    // MARK: - Convertir

    /// Une passe, page après page, sur ce que cette session peut ouvrir. Elle retient ce qu'il lui faut dès l'appel : une garde
    /// réduit ses clés juste après avoir ouvert. Elle s'arrête quand le coffre se ferme.
    @discardableResult
    func convert() -> Task<Void, Never>? {
        guard let opening, opening.isTrusted else { return nil }
        let held = folderKeys()
        let folders = keys.reduce(into: [String: KernelDepositFolder]()) { folders, entry in
            folders[entry.key] = held[entry.key].map { KernelDepositFolder(folderKey: $0, depositKey: entry.value) }
        }
        guard !folders.isEmpty else { return nil }
        let startedAt = generation, service = self.service
        let pass = Task { [weak self] in
            var after: String?
            do {
                while self?.generation == startedAt {
                    let page = try await service.unconvertedDeposits(after: after, session: opening.session)
                    guard self?.generation == startedAt, let last = page.last?.id, last != after else { return }
                    let conversion = await Self.conversion(of: page, in: folders)
                    guard self?.generation == startedAt else { return }
                    if !conversion.isEmpty {
                        try await service.convertDeposits(conversion.items, unreadable: conversion.unreadable, session: opening.session)
                    }
                    after = last
                }
            } catch {
                guard self?.generation == startedAt else { return }
                Logger.e2ee.error("kernel deposit: conversion stopped: \(String(describing: type(of: error)), privacy: .public)")
            }
        }
        conversions.append(pass)
        return pass
    }

    @concurrent nonisolated private static func conversion(of page: [KernelUnconvertedDeposit],
                                                           in folders: [String: KernelDepositFolder]) async -> KernelDepositConversion {
        KernelDepositConversion(of: page, in: folders)
    }

    // MARK: - Illisibles

    /// Cet appareil peut-il dire d'un ajout de `folder` qu'il est illisible ? Sa clé est là, ou elle a raté la preuve. Sinon il ne
    /// sait pas : la paire a pu naître sur un autre appareil depuis l'ouverture.
    func canJudge(_ folder: String) -> Bool { keys[folder] != nil || refused.contains(folder) }

    /// Ce qui se retire en une fois : la passerelle borne un lot, et l'appelant rejuge chacun juste avant qu'il ne parte.
    static func batches(_ rows: [KernelItemRow]) -> [[KernelItemRow]] {
        stride(from: 0, to: rows.count, by: KernelService.depositBatch).map { Array(rows[$0..<min($0 + KernelService.depositBatch, rows.count)]) }
    }

    /// Retire UN lot d'ajouts illisibles : la passerelle n'efface que ce qu'on lui a dit tel.
    func discard(_ batch: [KernelItemRow], session: String) async throws {
        guard !batch.isEmpty else { return }
        let unmarked = batch.filter { $0.unreadable != true }.map(\.id)
        if !unmarked.isEmpty { try await service.convertDeposits([], unreadable: unmarked, session: session) }
        try await service.discardDeposits(batch.map(\.id), session: session)
    }
}
