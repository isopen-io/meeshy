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
///
/// Un MP4 FRAGMENTÉ n'a pas de fenêtre (#26640) : sa durée se range de fragment en fragment, et AVFoundation prenait
/// parfois la fin d'une fenêtre pour la fin du média (de 1 à 8 s annoncées pour dix).
nonisolated final class KernelMemoryResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
    static let chunk = 1_048_576
    /// Ce qu'une demande « jusqu'à la fin » reçoit avant d'être close.
    static let window = 4 * chunk

    /// Où s'arrête ce qu'on sert d'une demande : la plage demandée, ou, pour une demande « jusqu'à la fin », la fenêtre
    /// (la fin du média quand il est fragmenté).
    static func servedEnd(start: Int, requestedLength: Int, toEnd: Bool, count: Int, fragmented: Bool = false) -> Int {
        guard toEnd else { return min(count, start + max(0, requestedLength)) }
        return fragmented ? count : min(count, start + window)
    }

    /// Le média range-t-il son contenu en fragments (`moof`) ? Seuls les en-têtes de ses boîtes sont lus.
    static func isFragmented(_ data: Data) -> Bool {
        var offset = 0
        while let box = KernelMovieBox(in: data, at: offset) {
            if box.kind == KernelMovieBox.fragment { return true }
            offset += box.size
        }
        return false
    }

    let queue: DispatchQueue
    private let data: Data
    private let contentType: String
    private let isFragmented: Bool
    /// Les demandes en cours, par numéro : seul le numéro traverse la file, la demande reste ici, sous le verrou.
    private let state = OSAllocatedUnfairLock(uncheckedState: LoaderState())

    init(data: Data, mimeType: String, label: String = "me.meeshy.kernel.memory-loader") {
        self.data = data
        self.isFragmented = Self.isFragmented(data)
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
        let end = Self.servedEnd(start: start, requestedLength: wanted.requestedLength,
                                 toEnd: wanted.requestsAllDataToEndOfResource, count: data.count, fragmented: isFragmented)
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

/// L'en-tête d'une boîte de premier niveau d'un MP4 : ce qu'elle est, et sa taille en-tête compris. `nil` : il n'y a pas de
/// boîte entière ici, ou `isRead` dit que son en-tête n'a pas été lu.
nonisolated struct KernelMovieBox {
    static let fragment: UInt64 = 0x6D6F_6F66 // moof
    static let index: UInt64 = 0x6D6F_6F76 // moov

    let kind: UInt64
    let size: Int

    /// `total` : la taille du média quand `content` n'en est que le début.
    init?(in content: Data, at offset: Int, total: Int? = nil, isRead: (_ start: Int, _ length: Int) -> Bool = { _, _ in true }) {
        let left = (total ?? content.count) - offset, here = content.count - offset
        func number(at start: Int, bytes: Int) -> UInt64 {
            content[content.startIndex + start..<content.startIndex + start + bytes].reduce(0) { $0 << 8 | UInt64($1) }
        }
        guard left >= 8, here >= 8, isRead(offset, 8) else { return nil }
        var size = number(at: offset, bytes: 4)
        if size == 0 { size = UInt64(left) }
        if size == 1 {
            guard left >= 16, here >= 16, isRead(offset, 16) else { return nil }
            size = number(at: offset + 8, bytes: 8)
        }
        guard size >= 8, size <= UInt64(left) else { return nil }
        self.kind = number(at: offset + 4, bytes: 4)
        self.size = Int(size)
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
