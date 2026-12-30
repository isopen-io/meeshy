import Foundation
import os

/// La reprise d'un téléchargement interrompu (#26836) : ce que le store garde
/// d'un transfert coupé, et quand il s'en défait.
extension DiskCacheStore {

    /// Les octets de `urlString` déjà reçus par un transfert qui n'est pas allé au
    /// bout ; `0` s'il n'y en a pas. Lecture synchrone : une surface montre d'emblée
    /// où la reprise commencera.
    nonisolated public func interruptedBytes(for urlString: String) -> Int64 {
        partials.partial(for: Self.fileKey(for: urlString))?.bytes ?? 0
    }

    /// Le fichier où écrire le transfert de `fileKey` : la tête amorcée qu'il
    /// complète (#11288), sinon le début qu'un transfert interrompu a laissé, sinon
    /// un fichier vierge.
    func stagedDownload(for fileKey: String, continuing head: ProgressiveMediaDownload?) -> ProgressiveMediaDownload? {
        let shelf = partials
        let keeper: ProgressiveMediaDownload.Keeper = { shelf.place($0, of: fileKey, for: $1, totalBytes: $2) }
        if let head {
            head.keepWhenInterrupted(by: keeper)
            return head
        }
        if let partial = partials.partial(for: fileKey) {
            do {
                return try ProgressiveMediaDownload(resuming: partial, keeper: keeper)
            } catch {
                logger.error("partial download unreadable, starting over: \(error.localizedDescription, privacy: .public)")
                partials.remove(fileKey)
            }
        }
        let download = makeReadableDownload()
        download?.keepWhenInterrupted(by: keeper)
        return download
    }

    /// Un transfert condamné lâche son fichier AVANT que la clé ne resserve : deux
    /// écrivains sur le même début le corrompraient.
    func abandonTransfer(of fileKey: String) {
        guard let transfer = inFlightTasks.removeValue(forKey: fileKey) else { return }
        transfer.task.cancel()
        transfer.download?.relinquish()
    }
}
