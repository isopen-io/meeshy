import AVFoundation
import Foundation
import os
import UniformTypeIdentifiers

/// Sert à AVFoundation les octets d'un média tenu en mémoire — souvent PROJETÉ depuis son fichier — PAR TRANCHES
/// (#25159). Une demande « jusqu'à la fin » ne recopie jamais le média entier : chaque tranche part à son tour sur
/// la file du chargeur, et AVFoundation annule la demande dès qu'il en a assez (l'affiche d'une vidéo n'en lit
/// que l'en-tête et la première image). La file est la sienne : rien ne passe par le fil principal.
nonisolated final class KernelMemoryResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
    static let chunk = 1_048_576

    let queue: DispatchQueue
    private let data: Data
    private let contentType: String
    /// Les demandes en cours, par numéro : seul le numéro traverse la file, la demande reste ici, sous le verrou.
    private let state = OSAllocatedUnfairLock(uncheckedState: LoaderState())

    init(data: Data, mimeType: String, label: String = "me.meeshy.kernel.memory-loader") {
        self.data = data
        self.contentType = UTType(mimeType: mimeType)?.identifier ?? UTType.data.identifier
        self.queue = DispatchQueue(label: label, qos: .userInitiated)
    }

    /// Les octets remis à AVFoundation depuis la création du chargeur.
    var servedBytes: Int { state.withLockUnchecked { $0.served } }

    /// Un actif dont ce chargeur sert les octets ; l'appelant garde le chargeur en vie aussi longtemps que l'actif.
    func asset(scheme: String) -> AVURLAsset? {
        guard let url = URL(string: scheme + "://item") else { return nil }
        let asset = AVURLAsset(url: url)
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
        let end = wanted.requestsAllDataToEndOfResource ? data.count : min(data.count, start + max(0, wanted.requestedLength))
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
