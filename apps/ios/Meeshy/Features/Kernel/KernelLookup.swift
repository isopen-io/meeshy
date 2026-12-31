import CryptoKit
import Foundation
import MeeshySDK

/// **Est-ce déjà gardé ?** (#26484, #26486) — cherché dans les lignes déchiffrées, Kernel ouvert avec le code : le serveur n'en sait
/// rien. Une story, un réel, une humeur et une publication de même identifiant sont le même objet ; un message modifié depuis reste le
/// même message. Une liste qui ne se lit pas en entier n'empêche jamais de garder.
struct KernelLookup {
    let folder: KernelKeptFolder

    /// Garde, sauf ce qui est déjà là. Un brouillon dont la validation a pu partir garde son chemin : il se retrouverait lui-même.
    func keep(_ parcel: KernelKeptParcel) async throws -> KernelKeptOutcome {
        if !parcel.draft.mayBeKept, let held = await entry(of: parcel.draft) {
            parcel.draft.discard()
            return .alreadyKept(id: held.id)
        }
        let recheck = parcel.recheck
        return try await folder.keep(parcel.draft, recheck: { await recheck() })
    }

    /// Une ligne gardée avec le code suffit, si elle tient encore son contenu. Qui ajoute sans code ne s'authentifie pas : la plus récente de ces lignes à la même version ne
    /// compte que si elle est, relue en entier, ce qu'on allait garder. Sinon le vrai message se range à côté.
    private func entry(of draft: KernelKeptDraft) async -> KernelKeptEntry? {
        guard let wanted = draft.object else { return nil }
        var added: KernelKeptEntry?
        var cursor: String?
        var seen: Set<String> = []
        repeat {
            guard let page = try? await folder.page(after: cursor, preferredLanguages: []) else { return nil }
            let found = page.entries.filter { $0.object?.object == wanted.object }
            for held in found where !held.isDeposit { if await folder.stands(held) { return held } }
            added = added ?? found.first { $0.object?.version.isSame(as: wanted.version) ?? false }
            if let next = page.nextCursor, !seen.insert(next).inserted { return nil }
            cursor = page.nextCursor
        } while cursor != nil
        guard let added, await folder.isCopy(added, of: draft) else { return nil }
        return added
    }
}

/// **Ce média est-il déjà gardé ?** (#26486) — même dossier, même contenu à l'octet près, quel que soit son nom. La marque suffit pour une
/// ligne gardée avec le code, si elle tient encore son contenu. Qui ajoute sans code ne s'authentifie pas, et un média d'avant n'a pas de marque : ceux-là se relisent et se
/// comparent, à taille et type égaux. Un dossier ou un contenu qui ne se lit pas n'empêche jamais de garder.
@MainActor
final class KernelMediaLookup {
    nonisolated deinit {}
    /// Une ligne relue compte pour au moins cela : des milliers de petits leurres ne retiennent pas l'ajout.
    private static let leastRead = 1_048_576

    private nonisolated struct Line: Sendable {
        let row: KernelItemRow
        let mimeType: String
        let size: Int
        var object: KernelObject?
    }

    private let model: KernelVaultModel
    /// Le Kernel tel qu'ouvert au début du lot : quitté, verrouillé ou détruit depuis, ce qu'on y a lu ne prouve plus rien.
    private let epoch: Int
    private var folders: [KernelCategory: [Line]] = [:]
    private var kept: [KernelCategory: Set<KernelObject>] = [:]
    /// Les dossiers lus en entier pendant ce lot.
    private(set) var read: Set<KernelCategory> = []

    init(_ model: KernelVaultModel) {
        self.model = model
        epoch = model.epoch
    }

    /// Un essai dont la validation a pu partir garde son chemin : il se retrouverait lui-même.
    func holds(_ incoming: KernelIncoming) async -> Bool {
        guard !incoming.mayBeKept, let wanted = incoming.object else { return false }
        return await holds(wanted, in: incoming.category, size: incoming.data.count, mimeType: incoming.mimeType)
    }

    func holds(_ wanted: KernelObject, in category: KernelCategory, size: Int, mimeType: String) async -> Bool {
        guard await finds(wanted, in: category, size: size, mimeType: mimeType) else { return false }
        return model.epoch == epoch
    }

    private func finds(_ wanted: KernelObject, in category: KernelCategory, size: Int, mimeType: String) async -> Bool {
        if kept[category]?.contains(wanted) == true { return true }
        let lines = await lines(in: category)
        for line in lines where line.object == wanted { if await model.stands(line.row) { return true } }
        var left = KernelObject.comparedUpTo
        for (place, line) in lines.enumerated()
        where line.object == nil && line.size == size && line.mimeType == mimeType {
            left -= max(line.size, Self.leastRead)
            guard left >= 0 else { return false }
            guard let object = await content(of: line) else { continue }
            folders[category]?[place].object = object
            if object == wanted { return true }
        }
        return false
    }

    /// Ce lot vient de le garder : son jumeau, plus loin, est déjà là.
    func learn(_ incoming: KernelIncoming) {
        guard let object = incoming.object else { return }
        learn(object, in: incoming.category)
    }

    func learn(_ object: KernelObject, in category: KernelCategory) { kept[category, default: []].insert(object) }

    private func content(of line: Line) async -> KernelObject? {
        let manifest = KernelManifest(name: "", mimeType: line.mimeType, plainSize: line.size)
        guard let content = try? await model.content(of: KernelEntry(id: line.row.id, row: line.row, manifest: manifest), fromGateway: true) else { return nil }
        return try? await KernelIncoming.object(of: content)
    }

    // MARK: - Le dossier, lu une fois par lot

    private func lines(in category: KernelCategory) async -> [Line] {
        if let known = folders[category] { return known }
        let lines = await everyLine(in: category)
        if lines != nil { read.insert(category) }
        folders[category] = lines ?? []
        return lines ?? []
    }

    /// Sans le plafond de la liste affichée. `nil` : lu en partie seulement, donc rien ne se conclut.
    private func everyLine(in category: KernelCategory) async -> [Line]? {
        guard let token = try? model.session(), let key = try? model.key(for: category) else { return nil }
        let depositKey = model.deposits.keys[category.rawValue]
        var lines: [Line] = []
        var cursor: String?
        var seen: Set<String> = []
        repeat {
            guard let page = try? await model.service.items(category: category, cursor: cursor, session: token) else { return nil }
            lines += await Self.opening(page.items, of: category, key: key, depositKey: depositKey)
            guard model.epoch == epoch else { return nil }
            if let next = page.nextCursor, !seen.insert(next).inserted { return nil }
            cursor = page.nextCursor
        } while cursor != nil
        return lines
    }

    @concurrent private nonisolated static func opening(_ rows: [KernelItemRow], of category: KernelCategory, key: SymmetricKey,
                                                        depositKey: KernelDepositKey?) async -> [Line] {
        rows.compactMap { row in
            guard let dek = try? KernelCrypto.itemKey(of: row, folderKey: key, depositKey: depositKey),
                  let opened = try? KernelCrypto.openManifest(row.encryptedManifest, dek: dek, folder: category, partCount: row.partCount)
            else { return nil }
            return Line(row: row.withoutManifest, mimeType: opened.manifest.mimeType, size: opened.manifest.plainSize,
                        object: row.isDeposit ? nil : opened.object?.object)
        }
    }
}
