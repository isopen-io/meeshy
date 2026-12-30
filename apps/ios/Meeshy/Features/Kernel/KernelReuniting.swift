import CryptoKit
import Foundation
import MeeshySDK

/// **À l'ouverture, un objet gardé deux fois ne garde qu'une ligne** (#26487). Une passe par dossier et par ouverture, en arrière-plan et
/// sans un mot : `KernelReunion` prouve, ici se décide quand. Seul l'écran du Kernel en tient une (`forNewScreen`) ; la feuille d'ajout et
/// une garde sans écran n'en ont pas.
@MainActor
final class KernelReuniting {
    nonisolated deinit {}

    /// Dossier → sa passe, finie ou non.
    private(set) var passes: [String: Task<Void, Never>] = [:]
    /// Ce qu'on a choisi, lu, envoyé ou supprimé depuis l'ouverture : ces lignes attendent la suivante.
    private var spared: Set<String> = []
    /// Les dossiers relus en entier depuis l'ouverture : une page de plus ne les relit pas.
    private var listed: Set<String> = []
    /// Les copies que l'écran ne montre plus jusqu'à la prochaine ouverture, dans l'ordre.
    private(set) var retired: [String] = []
    private let meteredLimit: @Sendable () -> Int?
    /// Un ajout est en route, ou son sort inconnu : il se retirera peut-être, sa ligne ne remplace personne.
    private let isAdding: @MainActor () -> Bool

    init(meteredLimit: @escaping @Sendable () -> Int? = KernelReuniting.networkLimit,
         isAdding: @escaping @MainActor () -> Bool = { KernelBackgroundKeep.shared.isAtWork || KernelQueueRunner.shared.isSending }) {
        self.meteredLimit = meteredLimit
        self.isAdding = isAdding
    }

    /// Au-delà de 64 Mio par passe, un réseau compté ou économisé attend.
    nonisolated static func networkLimit() -> Int? {
        let path = NetworkPathSource.shared.current
        return path.isExpensive || path.isConstrained ? KernelObject.comparedUpTo : nil
    }

    func spare(_ ids: some Sequence<String>) { spared.formUnion(ids) }

    /// Un dossier se referme.
    func stop(_ category: KernelCategory) { passes.removeValue(forKey: category.rawValue)?.cancel() }

    /// Le Kernel se ferme.
    func stop() {
        passes.values.forEach { $0.cancel() }
        passes = [:]
        (spared, listed, retired) = ([], [], [])
    }

    // MARK: - Quand

    /// Un dossier de médias vient d'être lu ; `isWhole: false`, il en reste après `rows`.
    func mediaRead(_ category: KernelCategory, rows: [KernelItemRow], isWhole: Bool, by model: KernelVaultModel) {
        guard let key = try? model.key(for: category) else { return }
        let service = model.service, isWhole = isWhole || !listed.insert(category.rawValue).inserted
        begin(category.rawValue, key: key, model) { reunion, session in
            let read = await reunion.lines(of: rows)
            guard !isWhole, read.contains(where: \.isMarked) else { return read }
            return await reunion.lines { cursor in
                let page = try await service.items(category: category, cursor: cursor, session: session)
                return (page.items, page.nextCursor)
            }
        } hide: { model, id in
            model.withdraw([id], from: category)
        }
    }

    /// Une page de messages gardés vient d'être lue. Tout lu et sans objet répété, rien n'est à faire.
    func shelfRead(by model: KernelVaultModel) {
        let objects = (model.keptShelf.entries ?? []).compactMap(\.object)
        guard objects.contains(where: { $0.mark == .held }), let key = model.keptKeyIfOpen,
              Set(objects.map(\.object)).count < objects.count || model.keptShelf.cursor != nil && listed.insert(KernelKept.folder).inserted else { return }
        let service = model.keptService
        begin(KernelKept.folder, key: key, model) { reunion, session in
            await reunion.lines { cursor in
                let page = try await service.keptItems(cursor: cursor, session: session)
                return (page.items, page.nextCursor)
            }
        } hide: { model, id in
            model.keptShelf.forget(id)
        }
    }

    // MARK: - La passe

    private func begin(_ folder: String, key: SymmetricKey, _ model: KernelVaultModel,
                       lines: @escaping @Sendable (KernelReunion, String) async -> [KernelReunionLine]?,
                       hide: @escaping @MainActor (KernelVaultModel, String) -> Void) {
        guard passes[folder] == nil, !model.isReduced, let session = try? model.session() else { return }
        let startedAt = model.epoch, limit = meteredLimit, before = retired.count
        let reunion = KernelReunion(
            folder: folder, key: key, depositKey: model.deposits.keys[folder], session: session, service: model.keptService,
            watch: .init(isInside: { [weak model] in await Self.holds(folder, model, since: startedAt) },
                         isBusy: { [weak self, weak model] in await self?.isBusy($0, model) ?? true },
                         mayLeave: { [weak self, weak model] copy, original in
                             await self?.retire(copy, for: original, in: folder, of: model, since: startedAt, hide) ?? false
                         },
                         meteredLimit: { limit() }))
        passes[folder] = Task(priority: .utility) { [weak self, weak model] in
            let lines = await lines(reunion, session)
            guard !Task.isCancelled else { return }
            guard let lines, reunion.isNeeded(for: lines) else {
                // Rien n'a été relu : un ajout pendant cette ouverture pourra encore se réunir.
                self?.passes[folder] = nil
                return
            }
            await reunion.run(lines)
            if let self, retired.count > before, model?.epoch == startedAt { await model?.refresh() }
        }
    }

    /// L'écran cesse de montrer la copie AVANT que la passerelle ne l'efface, et d'un seul geste avec le dernier contrôle : ainsi, qui voit
    /// encore deux copies en supprime une sans jamais perdre l'autre, même si la réponse se perd.
    private func retire(_ copy: String, for original: String, in folder: String, of model: KernelVaultModel?, since startedAt: Int,
                        _ hide: @MainActor (KernelVaultModel, String) -> Void) -> Bool {
        guard !Task.isCancelled, let model, Self.holds(folder, model, since: startedAt), !isBusy(copy, model), !isBusy(original, model) else { return false }
        retired.append(copy)
        hide(model, copy)
        return true
    }

    /// Ce dossier est-il resté ouvert depuis, avec le code ?
    private static func holds(_ folder: String, _ model: KernelVaultModel?, since startedAt: Int) -> Bool {
        guard let model, model.epoch == startedAt, !model.isReduced else { return false }
        return KernelCategory(rawValue: folder).map(model.isReadable) ?? (model.keptKeyIfOpen != nil)
    }

    private func isBusy(_ id: String, _ model: KernelVaultModel?) -> Bool {
        guard let model else { return true }
        return isAdding() || spared.contains(id) || model.deposits.owesWithdrawal(of: id, account: model.sessionAccount)
    }
}
