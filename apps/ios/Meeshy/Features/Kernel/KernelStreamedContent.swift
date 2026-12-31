import AVFoundation
import Foundation
import MeeshySDK
import os
import UniformTypeIdentifiers

/// **Une vidéo du Kernel lue à mesure** (#26933) : ses parts s'ouvrent quand la lecture les demande, sans attendre la dernière.
/// En clair, en mémoire seulement, et quelques-unes à la fois ; `close` les efface.
actor KernelStreamedContent {
    /// Les parts en clair tenues ensemble : celle qu'on lit, ses voisines, et l'index souvent rangé à la fin.
    static let heldParts = 4

    nonisolated let plainSize: Int
    nonisolated let mimeType: String
    nonisolated var partCount: Int { KernelCrypto.partCount(plainSize: plainSize) }
    private let open: @Sendable @concurrent (Int) async throws -> Data
    private let isKept: @Sendable @concurrent (Int) async -> Bool
    private var held: [(index: Int, plain: Data)] = []
    private var reading: [Int: Task<Data, any Error>] = [:]
    private(set) var isClosed = false

    /// `open` rend une part en clair ; `isKept` dit si elle est déjà sur l'iPhone, scellée.
    init(plainSize: Int, mimeType: String, isKept: @escaping @Sendable @concurrent (Int) async -> Bool = { _ in false },
         open: @escaping @Sendable @concurrent (Int) async throws -> Data) {
        self.plainSize = plainSize
        self.mimeType = mimeType
        self.isKept = isKept
        self.open = open
    }

    /// Les bouts d'une vidéo, où sont son en-tête et son index : de quoi commencer à la jouer.
    nonisolated static func ends(plainSize: Int) -> [Int] {
        let count = KernelCrypto.partCount(plainSize: plainSize)
        guard count > 2 else { return Array(0..<count) }
        let lastPart = plainSize - (count - 1) * KernelCrypto.partPlainSize
        return lastPart < KernelCrypto.segmentSize ? [0, count - 2, count - 1] : [0, count - 1]
    }

    /// Renoncer arrête aussi les parts en route : on ne télécharge pas ce qu'on ne regarde plus.
    func prepare(progress: @escaping @MainActor (Double) -> Void = { _ in }) async throws {
        try await withTaskCancellationHandler { try await readEnds(progress) } onCancel: { Task { await self.close() } }
    }

    private func readEnds(_ progress: @MainActor (Double) -> Void) async throws {
        let ends = Self.ends(plainSize: plainSize)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for index in ends { group.addTask { _ = try await self.part(index) } }
            var done = 0
            for try await _ in group {
                done += 1
                await progress(Double(done) / Double(ends.count))
            }
        }
    }

    /// Le reste arrive pendant qu'on regarde : la vidéo se reverra et s'exportera sans réseau. Sans place où le garder, rien ne sert.
    func fill() async {
        for index in 0..<partCount where !Task.isCancelled && !isClosed {
            guard await !isKept(index) else { continue }
            guard (try? await part(index)) != nil, await isKept(index) else { return }
        }
    }

    func part(_ index: Int) async throws -> Data {
        guard !isClosed, index >= 0, index < partCount else { throw CancellationError() }
        if let place = held.firstIndex(where: { $0.index == index }) {
            let part = held.remove(at: place)
            held.append(part)
            return part.plain
        }
        if let running = reading[index] { return try await running.value }
        let task = Task { [open] in try await open(index) }
        reading[index] = task
        defer { reading[index] = nil }
        let plain = try await task.value
        guard !isClosed else { throw CancellationError() }
        held.append((index, plain))
        if held.count > Self.heldParts { held.removeFirst() }
        return plain
    }

    /// Au plus `length` octets depuis `offset`, sans sortir de leur part ; la suivante se prépare.
    func bytes(from offset: Int, atMost length: Int) async throws -> Data {
        let index = offset / KernelCrypto.partPlainSize, start = offset % KernelCrypto.partPlainSize
        let plain = try await part(index)
        guard start < plain.count else { throw KernelCrypto.Failure.malformed }
        if index + 1 < partCount, reading[index + 1] == nil, !held.contains(where: { $0.index == index + 1 }) {
            Task { _ = try? await self.part(index + 1) }
        }
        let first = plain.startIndex + start
        return plain.subdata(in: first..<min(plain.endIndex, first + length))
    }

    /// Un MP4 fragmenté le dit dans ses premières boîtes : la première part suffit.
    func isFragmented() async throws -> Bool {
        let head = try await part(0)
        var offset = 0
        while let box = KernelMovieBox(in: head, at: offset, total: plainSize) {
            if box.kind == KernelMovieBox.fragment { return true }
            offset += box.size
        }
        return false
    }

    func close() {
        isClosed = true
        held = []
        reading.values.forEach { $0.cancel() }
        reading = [:]
    }
}

nonisolated extension KernelCrypto {
    /// Le clair que porte une part pleine.
    static var partPlainSize: Int { segmentsPerPart * segmentSize }
}

/// Sert à AVFoundation un contenu lu à mesure, par les mêmes tranches et la même fenêtre que `KernelMemoryResourceLoader`. Une part
/// qui n'arrive pas se dit par `onFailure`, une fois la demande close sur son erreur.
nonisolated final class KernelStreamResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
    private struct Pending {
        var requests: [Int: AVAssetResourceLoadingRequest] = [:]
        var next = 0
    }

    private let content: KernelStreamedContent
    private let contentType: String
    private let onFailure: @Sendable (any Error) -> Void
    private let queue = DispatchQueue(label: "me.meeshy.kernel.stream-loader", qos: .userInitiated)
    /// Les demandes ne quittent pas ce verrou ni la file ; seul leur numéro voyage.
    private let state = OSAllocatedUnfairLock(uncheckedState: Pending())

    init(content: KernelStreamedContent, onFailure: @escaping @Sendable (any Error) -> Void = { _ in }) {
        self.content = content
        self.onFailure = onFailure
        contentType = UTType(mimeType: content.mimeType)?.identifier ?? UTType.data.identifier
    }

    /// L'appelant garde le chargeur en vie aussi longtemps que l'actif.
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
            info.contentLength = Int64(content.plainSize)
            info.isByteRangeAccessSupported = true
        }
        guard let wanted = loadingRequest.dataRequest else {
            loadingRequest.finishLoading()
            return true
        }
        let start = Int(wanted.requestedOffset), length = wanted.requestedLength, toEnd = wanted.requestsAllDataToEndOfResource
        let id = state.withLockUnchecked { pending in
            pending.next += 1
            pending.requests[pending.next] = loadingRequest
            return pending.next
        }
        Task { await self.serve(id, from: start, length: length, toEnd: toEnd) }
        return true
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        state.withLockUnchecked { pending in pending.requests = pending.requests.filter { $0.value !== loadingRequest } }
    }

    @concurrent private func serve(_ id: Int, from start: Int, length: Int, toEnd: Bool) async {
        do {
            let fragmented = toEnd ? try await content.isFragmented() : false
            let end = KernelMemoryResourceLoader.servedEnd(start: start, requestedLength: length, toEnd: toEnd, count: content.plainSize,
                                                           fragmented: fragmented)
            var offset = start
            while offset < end {
                let bytes = try await content.bytes(from: offset, atMost: min(KernelMemoryResourceLoader.chunk, end - offset))
                guard await answer(id, { $0.dataRequest?.respond(with: bytes) }) else { return }
                offset += bytes.count
            }
            await finish(id) { $0.finishLoading() }
        } catch {
            await finish(id) { $0.finishLoading(with: error) }
            onFailure(error)
        }
    }

    /// `false` : AVFoundation n'attend plus cette demande.
    private func answer(_ id: Int, _ act: @escaping @Sendable (AVAssetResourceLoadingRequest) -> Void) async -> Bool {
        await withCheckedContinuation { continuation in
            queue.async {
                let request = self.state.withLockUnchecked { $0.requests[id] }
                guard let request, !request.isCancelled, !request.isFinished else { return continuation.resume(returning: false) }
                act(request)
                continuation.resume(returning: true)
            }
        }
    }

    private func finish(_ id: Int, _ act: @escaping @Sendable (AVAssetResourceLoadingRequest) -> Void) async {
        _ = await answer(id, act)
        state.withLockUnchecked { $0.requests[id] = nil }
    }
}
