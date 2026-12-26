import AVFoundation
import Foundation
import os
import UniformTypeIdentifiers

/// Sert à AVFoundation les octets d'un média tenu en mémoire — souvent PROJETÉ depuis son fichier — PAR TRANCHES
/// (#25159). Une demande « jusqu'à la fin » ne recopie jamais le média entier : elle est servie par FENÊTRE, tranche
/// après tranche sur la file du chargeur, puis close ; AVFoundation redemande la suite s'il en a besoin, ou annule
/// plus tôt (l'affiche d'une vidéo n'en lit que l'en-tête, l'index et la première image). Sans la fenêtre, iOS 26.1
/// laissait courir la première demande pendant qu'il allait lire l'index en fin de fichier, et la vidéo entière
/// partait. La file est la sienne : rien ne passe par le fil principal.
nonisolated final class KernelMemoryResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
    static let chunk = 1_048_576
    /// Ce qu'une demande « jusqu'à la fin » reçoit avant d'être close.
    static let window = 4 * chunk

    /// Où s'arrête ce qu'on sert d'une demande : la plage demandée, ou la fenêtre pour une demande « jusqu'à la fin ».
    static func servedEnd(start: Int, requestedLength: Int, toEnd: Bool, count: Int, window: Int = window) -> Int {
        toEnd ? min(count, start + window) : min(count, start + max(0, requestedLength))
    }

    let queue: DispatchQueue
    private let data: Data
    private let contentType: String
    private let openWindow: Int
    /// Les demandes en cours, par numéro : seul le numéro traverse la file, la demande reste ici, sous le verrou.
    private let state = OSAllocatedUnfairLock(uncheckedState: LoaderState())

    init(data: Data, mimeType: String, label: String = "me.meeshy.kernel.memory-loader", openWindow: Int = window) {
        self.data = data
        self.openWindow = openWindow
        self.contentType = UTType(mimeType: mimeType)?.identifier ?? UTType.data.identifier
        self.queue = DispatchQueue(label: label, qos: .userInitiated)
    }

    /// Les octets remis à AVFoundation depuis la création du chargeur.
    var servedBytes: Int { state.withLockUnchecked { $0.served } }

    /// Un actif dont ce chargeur sert les octets ; l'appelant garde le chargeur en vie aussi longtemps que l'actif.
    func asset(scheme: String, precise: Bool = false) -> AVURLAsset? {
        guard let url = URL(string: scheme + "://item") else { return nil }
        let asset = AVURLAsset(url: url, options: precise ? [AVURLAssetPreferPreciseDurationAndTimingKey: true] : nil)
        asset.resourceLoader.setDelegate(self, queue: queue)
        return asset
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        if let info = loadingRequest.contentInformationRequest {
            info.contentType = contentType
            info.contentLength = Int64(data.count)
            info.isByteRangeAccessSupported = true
        }
        guard let wanted = loadingRequest.dataRequest else {
            loadingRequest.finishLoading()
            return true
        }
        let start = Int(wanted.requestedOffset)
        let end = Self.servedEnd(start: start, requestedLength: wanted.requestedLength,
                                 toEnd: wanted.requestsAllDataToEndOfResource, count: data.count, window: openWindow)
        let id = state.withLockUnchecked { $0.admit(loadingRequest) }
        pump(id, end: end)
        return true
    }

    /// Une tranche, puis la suivante sur la file : entre deux tranches, AVFoundation peut annuler la demande.
    private func pump(_ id: Int, end: Int) {
        guard let request = state.withLockUnchecked({ $0.pending[id] }) else { return }
        guard let wanted = request.dataRequest, !request.isCancelled, !request.isFinished else {
            state.withLockUnchecked { $0.release(id) }
            return
        }
        let start = Int(wanted.currentOffset)
        guard start < end else {
            request.finishLoading()
            state.withLockUnchecked { $0.release(id) }
            return
        }
        let stop = min(end, start + Self.chunk)
        wanted.respond(with: data.subdata(in: (data.startIndex + start)..<(data.startIndex + stop)))
        state.withLockUnchecked { $0.served += stop - start }
        queue.async { self.pump(id, end: end) }
    }
}

/// L'état du chargeur : les demandes en cours et les octets servis.
private nonisolated struct LoaderState {
    var served = 0
    var pending: [Int: AVAssetResourceLoadingRequest] = [:]
    private var next = 0

    mutating func admit(_ request: AVAssetResourceLoadingRequest) -> Int {
        next += 1
        pending[next] = request
        return next
    }

    mutating func release(_ id: Int) {
        pending[id] = nil
    }
}
