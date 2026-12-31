import Foundation

// MARK: - Qui range un chat dans son Kernel

/// **À qui est un chat rangé dans le Kernel ?** Un Kernel est celui d'un compte, et la liste survit au changement de
/// compte. Deux comptes du téléphone peuvent ranger la même conversation : chacun n'en retire que son rangement. Aucun
/// propriétaire : rangé avant cette version, par le compte qui était ouvert.
nonisolated enum KernelShelfOwnership {
    typealias Owners = [String: Set<String>]

    /// Personne n'est connecté : tout chat rangé le reste.
    static func isKept(_ owners: Set<String>, account: String?) -> Bool {
        account == nil || belongs(owners, account: account)
    }

    static func belongs(_ owners: Set<String>, account: String?) -> Bool {
        owners.isEmpty || account.map(owners.contains) ?? false
    }

    static func excluding(_ account: String?, from owners: Owners) -> Owners {
        owners.mapValues { ids in ids.filter { $0 != account } }.filter { !$0.value.isEmpty }
    }

    /// Ce compte rend le chat ; il reste rangé pour les autres.
    static func releasing(_ conversationId: String, from owners: Owners, account: String?) -> Owners {
        guard let mine = owners[conversationId], belongs(mine, account: account) else { return owners }
        let others = mine.filter { $0 != account }
        return owners.filter { $0.key != conversationId }.merging(others.isEmpty ? [:] : [conversationId: others]) { kept, _ in kept }
    }

    /// Un tableau d'identifiants : la forme d'avant les propriétaires.
    static func decode(_ stored: String) -> Owners? {
        let data = Data(stored.utf8), decoder = JSONDecoder()
        if let owners = try? decoder.decode([String: [String]].self, from: data) { return owners.mapValues { Set($0) } }
        return (try? decoder.decode([String].self, from: data)).map { ids in
            Dictionary(ids.map { ($0, []) }, uniquingKeysWith: { first, _ in first })
        }
    }

    static func encode(_ owners: Owners) -> String? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return (try? encoder.encode(owners.mapValues { $0.sorted() })).map { String(decoding: $0, as: UTF8.self) }
    }
}
