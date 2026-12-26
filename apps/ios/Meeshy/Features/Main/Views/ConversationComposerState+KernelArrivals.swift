import Foundation
import MeeshySDK
import MeeshyUI
import UIKit

// MARK: - Les pièces du Kernel qui arrivent dans la zone (#23822, #23823)
//
// Choisir dans le Kernel n'attend rien : la tuile paraît au toucher, avec la
// vignette du manifeste et un pourcentage, pendant que le contenu se lit et se
// déchiffre. Livrée, la pièce suit l'import ordinaire (une seule copie,
// protégée) et sa tuile reste jusqu'à ce que la copie la remplace.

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
        case .progressed(let id, let fraction):
            preparingAttachments.first(where: { $0.id == id })?.progress = fraction
        case .delivered(let id, var item):
            guard let prep = preparingAttachments.first(where: { $0.id == id }) else { return }
            prep.progress = 1
            item.arrivalId = id
            pendingFileImports.append(FileImportRequest(urls: [], kernelExits: [item]))
        case .failed(let id), .left(let id):
            preparingAttachments.removeAll { $0.id == id }
        }
    }

    /// Une tuile retirée (✕) pendant la copie : la pièce n'entre plus dans la zone.
    func awaitsKernelArrivals(of request: FileImportRequest) -> Bool {
        let arrivals = request.kernelArrivalIds
        return arrivals.isEmpty || preparingAttachments.contains { arrivals.contains($0.id) }
    }

    /// La copie d'une pièce du Kernel est admise : la tuile qui l'attendait se retire, dans le même tour.
    mutating func settleKernelArrivals(of request: FileImportRequest) {
        let arrived = Set(request.kernelArrivalIds)
        guard !arrived.isEmpty else { return }
        preparingAttachments.removeAll { arrived.contains($0.id) }
    }
}
