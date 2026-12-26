import MeeshySDK

/// **Est-ce déjà gardé ?** (#26484, #26486) — cherché dans les lignes déchiffrées, Kernel ouvert avec le code : le serveur n'en sait
/// rien. Une story, un réel, une humeur et une publication de même identifiant sont le même objet ; un message modifié depuis reste le
/// même message. Une liste qui ne se lit pas en entier n'empêche jamais de garder. Les médias attendent la suite de #26486.
struct KernelLookup {
    let folder: KernelKeptFolder

    /// Garde, sauf ce qui est déjà là. Un brouillon dont la validation a pu partir garde son chemin : il se retrouverait lui-même.
    func keep(_ parcel: KernelKeptParcel) async throws -> KernelKeptOutcome {
        if !parcel.draft.mayBeKept, let wanted = parcel.draft.object, let held = await entry(of: wanted) {
            parcel.draft.discard()
            return .alreadyKept(id: held.id)
        }
        let recheck = parcel.recheck
        return try await folder.keep(parcel.draft, recheck: { await recheck() })
    }

    private func entry(of wanted: KernelObjectReading) async -> KernelKeptEntry? {
        var cursor: String?
        repeat {
            guard let page = try? await folder.page(after: cursor, preferredLanguages: []) else { return nil }
            if let held = page.entries.first(where: { $0.holds(wanted) }) { return held }
            cursor = page.nextCursor
        } while cursor != nil
        return nil
    }
}

extension KernelKeptEntry {
    /// Qui ajoute sans code ne s'authentifie pas : sa ligne ne tient lieu du message que si elle en porte la même version. Sinon celle
    /// que l'utilisateur garde maintenant se range à côté.
    fileprivate func holds(_ wanted: KernelObjectReading) -> Bool {
        guard let object, object.object == wanted.object else { return false }
        return !isDeposit || object.version.isSame(as: wanted.version)
    }
}
