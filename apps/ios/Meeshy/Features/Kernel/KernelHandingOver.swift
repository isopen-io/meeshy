import Foundation
import MeeshySDK

/// **Ce qui sort du Kernel vers la zone d'envoi** (#23822). Chaque pièce est annoncée aussitôt (nom, vignette) pour que la zone d'envoi la
/// montre, puis lue et remise en clair, en mémoire, `width` à la fois : une sélection de trente pièces ne tient jamais trente contenus en
/// clair. Sortir du Kernel l'arrête : ce qui n'est pas encore arrivé ne part plus (#22931).
@MainActor
struct KernelHandingOver {
    /// Les pièces lues en même temps.
    static let width = 2

    let model: KernelVaultModel
    let startedAt: Int
    let deliver: @MainActor (KernelPickEvent) -> Void

    func start(_ picked: [KernelEntry], decoded: [String: Data]) -> Task<Void, Never> {
        model.reunion?.spare(picked.map(\.id))
        let arrivals = picked.map(announced)
        return Task {
            var inFlight: [Task<Void, Never>] = []
            for (entry, arrival) in zip(picked, arrivals) {
                if inFlight.count >= Self.width { await inFlight.removeFirst().value }
                inFlight.append(Task { await hand(entry, arrival: arrival, ready: decoded[entry.id]) })
            }
            for read in inFlight { await read.value }
        }
    }

    private func announced(_ entry: KernelEntry) -> String {
        let arrival = UUID().uuidString
        deliver(.started(KernelPickStart(id: arrival, name: entry.manifest.shownName, mimeType: entry.manifest.mimeType,
                                         thumbnail: entry.manifest.thumbnail)))
        return arrival
    }

    private func hand(_ entry: KernelEntry, arrival: String, ready: Data?) async {
        do {
            try model.stillInside(since: startedAt)
            let data: Data
            if let ready {
                data = ready
            } else {
                data = try await model.content(of: entry) { deliver(.progressed(id: arrival, fraction: $0)) }
            }
            deliver(.delivered(id: arrival, KernelPickedItem(data: data, name: entry.manifest.shownName, mimeType: entry.manifest.mimeType,
                                                             thumbnail: entry.manifest.thumbnail, arrivalId: arrival)))
        } catch {
            guard model.epoch == startedAt else { return deliver(.left(id: arrival)) }
            deliver(.failed(id: arrival))
            model.handle(error)
        }
    }
}
