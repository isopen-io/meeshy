import MeeshySDK

/// **Ce lien est-il déjà gardé ?** (#26059, #26484) — cherché dans les lignes déchiffrées, Kernel ouvert avec le code : le
/// serveur n'en sait rien. Une story, un réel, une humeur et une publication de même identifiant sont le même objet. Une liste
/// qui ne se lit pas n'empêche jamais de garder. Les messages et les médias attendent #26486.
struct KernelLookup {
    let folder: KernelKeptFolder

    /// Garde, sauf un lien déjà là. Un brouillon dont la validation a pu partir garde son chemin : il se retrouverait lui-même.
    func keep(_ parcel: KernelKeptParcel) async throws -> KernelKeptOutcome {
        if parcel.subject != .message, !parcel.draft.mayBeKept,
           let held = await link(parcel.messageId, in: parcel.subject.folder) {
            parcel.draft.discard()
            return .alreadyKept(id: held.id)
        }
        let recheck = parcel.recheck
        return try await folder.keep(parcel.draft, recheck: { await recheck() })
    }

    func link(_ id: String, in shelf: KernelKeptShelf.Folder) async -> KernelKeptEntry? {
        var cursor: String?
        repeat {
            guard let page = try? await folder.page(after: cursor, preferredLanguages: []) else { return nil }
            if let held = page.entries.first(where: { $0.folder == shelf && $0.linkedId == id }) { return held }
            cursor = page.nextCursor
        } while cursor != nil
        return nil
    }
}
