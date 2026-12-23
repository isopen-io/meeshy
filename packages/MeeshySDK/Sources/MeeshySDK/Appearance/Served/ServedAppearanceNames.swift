import Foundation

// MARK: - Les noms des modèles d'un pack d'apparence servi (#26048)

/// **Les noms traduits des modèles d'un pack NON embarqué.** Le résumé et le détail du pack servent
/// `strings` : pour chaque langue, un fichier `<sha16>.json` adressé par contenu (`{ "<clé>": "<nom>" }`).
/// Les adresses se gardent avec l'index des contrats (hors ligne compris), le fichier se vérifie contre
/// son empreinte avant d'être lu. Les lectures sont SYNCHRONES (la mémoire, puis le disque vérifié) ;
/// une langue que l'appareil n'a pas encore se télécharge en arrière-plan, une fois, et l'écran se
/// repeint. Langue du lecteur, puis français, puis rien (l'appelant montre alors la clé).
final class ServedAppearanceNames: Sendable {
    typealias Announce = @Sendable () -> Void

    private static let indexKey = "meeshy.served-appearance.strings.v1"

    private struct State {
        let defaults: UserDefaults
        var index: [String: [String: PackAssetRef]]
        var tables: [String: [String: String]] = [:]
        var absent: Set<String> = []
        var requested: Set<String> = []
    }

    private let bytes: PackContractBytesReading
    private let announce: Announce
    private let state: Locked<State>

    init(bytes: PackContractBytesReading, defaults: UserDefaults, announce: @escaping Announce) {
        self.bytes = bytes
        self.announce = announce
        let index = defaults.data(forKey: Self.indexKey)
            .flatMap { try? JSONDecoder().decode([String: [String: PackAssetRef]].self, from: $0) } ?? [:]
        self.state = Locked(uncheckedState: State(defaults: defaults, index: index))
    }

    /// Garde les adresses servies d'un pack. Un pack qui n'en sert pas (ancien serveur) garde les dernières connues.
    func remember(_ refs: [String: PackAssetRef], packKey: String) {
        guard !refs.isEmpty else { return }
        let written: (snapshot: [String: [String: PackAssetRef]], defaults: UserDefaults)? = state.mutateUnchecked { state in
            guard state.index[packKey] != refs else { return nil }
            state.index[packKey] = refs
            return (state.index, state.defaults)
        }
        guard let written, let data = try? JSONEncoder().encode(written.snapshot) else { return }
        written.defaults.set(data, forKey: Self.indexKey)
    }

    /// Le nom d'un modèle dans la langue demandée, sinon en français ; `nil` quand l'appareil n'en a aucun.
    func name(of design: String, packKey: String, language: String) -> String? {
        let refs = state.mutateUnchecked { $0.index[packKey] } ?? [:]
        let candidates = [refs[FramePack.packLanguage(language)], refs["fr"]].compactMap { $0 }
        for ref in candidates {
            guard let table = table(for: ref) else {
                request(ref)
                continue
            }
            if let name = table[design] { return name }
        }
        return nil
    }

    /// Fait venir les noms des langues du lecteur et du français, ceux que l'appareil n'a pas encore.
    func load(packKey: String, languages: [String]) async {
        let refs = state.mutateUnchecked { $0.index[packKey] } ?? [:]
        let wanted = Set((languages.map(FramePack.packLanguage) + ["fr"]).compactMap { refs[$0] })
        await withTaskGroup(of: Void.self) { group in
            for ref in wanted {
                group.addTask { [self] in await load(ref) }
            }
        }
    }

    // MARK: - Interne

    private func load(_ ref: PackAssetRef) async {
        if table(for: ref) != nil { return }
        guard let data = try? await bytes.data(for: ref.file), ContentAddressedStore.matches(data, ref.file) else { return }
        let table = PackStringKey.parseStrings(data)
        state.mutateUnchecked { state in
            state.tables[ref.src] = table
            _ = state.absent.remove(ref.src)
        }
        announce()
    }

    private func table(for ref: PackAssetRef) -> [String: String]? {
        if let known = state.mutateUnchecked({ $0.tables[ref.src] }) { return known }
        guard state.mutateUnchecked({ !$0.absent.contains(ref.src) }) else { return nil }
        guard let data = bytes.storedData(for: ref.file), ContentAddressedStore.matches(data, ref.file) else {
            state.mutateUnchecked { _ = $0.absent.insert(ref.src) }
            return nil
        }
        let table = PackStringKey.parseStrings(data)
        state.mutateUnchecked { $0.tables[ref.src] = table }
        return table
    }

    /// Une langue lue avant d'être sur l'appareil se demande UNE fois par lancement : hors ligne,
    /// chaque rendu d'une grille ne relance pas un téléchargement.
    private func request(_ ref: PackAssetRef) {
        let first = state.mutateUnchecked { $0.requested.insert(ref.src).inserted }
        guard first else { return }
        Task { [self] in await load(ref) }
    }
}
