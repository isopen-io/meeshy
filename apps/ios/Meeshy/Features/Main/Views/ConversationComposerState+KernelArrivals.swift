import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

// MARK: - Les pièces du Kernel qui arrivent dans la zone (#23822, #23823)
//
// Choisir dans le Kernel n'attend rien : la tuile paraît au toucher, avec la
// vignette du manifeste et un pourcentage, pendant que le contenu se lit et se
// déchiffre. Livrée, la pièce suit l'import ordinaire (une seule copie,
// protégée) et sa tuile reste jusqu'à ce que la copie la remplace. Deux pièces
// se lisent à la fois : celle qui finit avant son tour attend, pour que la zone
// et le message suivent les numéros des coches (#22931).

/// Ce qui est annoncé et pas encore entré, dans l'ordre du choix. L'envoi n'avance pas au-delà de la plus ancienne
/// lecture (`KernelVaultModel.sendWidth`) : une seule pièce lue attend ici par envoi.
nonisolated struct KernelArrivalQueue: Sendable {
    private var awaited: [String] = []
    private var read: [String: KernelPickedItem] = [:]

    mutating func announce(_ id: String) { awaited.append(id) }

    mutating func hold(_ item: KernelPickedItem, as id: String) {
        guard awaited.contains(id) else { return }
        read[id] = item
    }

    /// Les pièces dont le tour est venu. Une tuile qui n'est plus montrée (✕, échec, Kernel quitté) ne retient personne.
    mutating func admit(shown: Set<String>) -> [KernelPickedItem] {
        awaited.removeAll { !shown.contains($0) }
        read = read.filter { shown.contains($0.key) }
        let ready = awaited.prefix { read[$0] != nil }
        awaited.removeFirst(ready.count)
        return ready.compactMap { read.removeValue(forKey: $0) }
    }
}

extension ConversationComposerState {

    mutating func receive(_ event: KernelPickEvent) {
        switch event {
        case .started(let start):
            guard !preparingAttachments.contains(where: { $0.id == start.id }) else { return }
            let prep = PreparingAttachment(id: start.id, kind: MessageAttachment(mimeType: start.mimeType).type,
                                           initialThumbnail: start.thumbnail.flatMap(UIImage.init(data:)),
                                           accentColor: MeeshyColors.infoHex)
            prep.progress = 0
            preparingAttachments.append(prep)
            kernelArrivals.announce(start.id)
        case .progressed(let id, let fraction):
            preparingAttachments.first(where: { $0.id == id })?.progress = fraction
        case .delivered(let id, var item):
            guard let prep = preparingAttachments.first(where: { $0.id == id }) else { return }
            prep.progress = 1
            item.arrivalId = id
            kernelArrivals.hold(item, as: id)
        case .failed(let id), .left(let id):
            withdrawPreparations([id])
        }
        let admitted = kernelArrivals.admit(shown: Set(preparingAttachments.map(\.id)))
        pendingFileImports += admitted.map { FileImportRequest(urls: [], kernelExits: [$0]) }
    }

    /// Une tuile retirée (✕) pendant la copie : la pièce n'entre plus dans la zone.
    func awaitsKernelArrivals(of request: FileImportRequest) -> Bool {
        let arrivals = request.awaitedTileIds
        return arrivals.isEmpty || preparingAttachments.contains { arrivals.contains($0.id) }
    }

    /// La copie d'une pièce est admise : la tuile qui l'attendait se retire, dans le même tour.
    mutating func settleKernelArrivals(of request: FileImportRequest) {
        withdrawPreparations(Set(request.awaitedTileIds))
    }

    /// Des fichiers choisis : leurs tuiles paraissent AU CHOIX (#26812), une par fichier, et chaque copie remplace
    /// la sienne sans attendre les autres.
    mutating func importFiles(_ urls: [URL]) {
        let arrivals = urls.map { url in
            (url: url, tile: PreparingAttachment(kind: MessageAttachment(mimeType: MimeTypeResolver.mimeType(forURL: url)).type,
                                                 accentColor: MeeshyColors.infoHex))
        }
        preparingAttachments += arrivals.map { $0.tile }
        pendingFileImports += arrivals.map { FileImportRequest(urls: [$0.url], tileIds: [$0.tile.id]) }
    }

    /// Des tuiles quittent la zone sans leur pièce : ce qui attendait leur fin reprend.
    mutating func withdrawPreparations(_ gone: Set<String>) {
        preparingAttachments.filter { gone.contains($0.id) }.forEach { $0.withdraw() }
        preparingAttachments.removeAll { gone.contains($0.id) }
    }
}
