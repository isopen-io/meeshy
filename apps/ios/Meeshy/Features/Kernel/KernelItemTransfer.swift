import CryptoKit
import Foundation
import MeeshySDK

/// Les octets d'UN élément entre l'appareil et la passerelle, part après part : scellés ici avant de partir (N11), ouverts ici
/// en arrivant (N10), hors du fil principal. Il ignore tout du coffre : à chaque part, l'appelant dit s'il faut continuer.
nonisolated struct KernelItemTransfer: Sendable {
    let itemId: String
    let partCount: Int
    let dek: SymmetricKey
    let service: any KernelServiceProviding
    let session: String
    /// Les parts scellées gardées sur l'iPhone ; `nil` : seule la passerelle répond.
    var shelf: KernelSealedParts.Shelf?

    // MARK: - Envoyer

    /// Les parts envoyées en même temps : une attend rarement le réseau pour rien, et la mémoire en tient peu.
    static let sendWidth = 3

    /// Chaque part, scellée puis envoyée. Un nouvel essai sur un élément en attente renvoie toutes ses parts : la passerelle les
    /// remplace, scellées sous la même DEK. `goOn` est consulté avant de sceller une part, avant son envoi et à la fin.
    @MainActor func send(_ data: Data, remembering parts: KernelSentParts = .forgotten, goOn: @escaping @MainActor () throws -> Void) async throws {
        try await send(remembering: parts, part: { try await sealed(data, part: $0) }, goOn: goOn)
    }

    /// `part` rend une part déjà scellée ; `parts` dit combien la passerelle en tient, et retient chaque envoi (#22949). Seule la
    /// suite sans trou depuis la première se retient : une part arrivée avant sa précédente attend celle-ci pour compter.
    @MainActor func send(remembering parts: KernelSentParts, part sealedPart: @escaping @MainActor (Int) async throws -> Data,
                         goOn: @escaping @MainActor () throws -> Void) async throws {
        var received = min(await parts.already(itemId), partCount)
        var ahead: Set<Int> = []
        var next = received
        var refusal: (any Error)?
        await withTaskGroup(of: SentPart.self) { group in
            while true {
                // Jamais plus loin que `sendWidth` parts après la première qui manque : une reprise n'en renvoie pas davantage.
                while refusal == nil, next < min(received + Self.sendWidth, partCount) {
                    let index = next
                    group.addTask { await attempt(index, part: sealedPart, goOn: goOn) }
                    next += 1
                }
                guard let sent = await group.next() else { return }
                if let error = sent.refusal {
                    if refusal == nil { refusal = error }
                    group.cancelAll()
                    continue
                }
                ahead.insert(sent.index)
                let before = received
                while ahead.remove(received) != nil { received += 1 }
                if received > before { await parts.note(itemId, received) }
            }
        }
        if let refusal { throw refusal }
        try goOn()
    }

    /// Au moins : la dernière part, elle, n'est pas forcément pleine.
    private var weight: Int { (partCount - 1) * KernelCrypto.partPlainSize }

    private struct SentPart: Sendable {
        let index: Int
        var refusal: (any Error)?
    }

    @MainActor private func attempt(_ index: Int, part sealedPart: @escaping @MainActor (Int) async throws -> Data,
                                    goOn: @escaping @MainActor () throws -> Void) async -> SentPart {
        do {
            try await upload(index, part: sealedPart, goOn: goOn)
            return SentPart(index: index)
        } catch {
            return SentPart(index: index, refusal: error)
        }
    }

    @MainActor private func upload(_ index: Int, part sealedPart: @MainActor (Int) async throws -> Data, goOn: @MainActor () throws -> Void) async throws {
        try goOn()
        let part = try await sealedPart(index)
        try goOn()
        try Task.checkCancellation()
        let upload = KernelSignpost.begin(.upload)
        defer { KernelSignpost.end(upload) }
        try await service.uploadPart(itemId: itemId, index: index, bytes: part, session: session)
        await shelf?.keep(part, as: index, of: itemId, whole: weight)
    }

    /// Une part à la fois, hors du fil principal : une vidéo de réel projetée
    /// depuis son fichier ne tient jamais plus d'une part scellée en mémoire.
    @concurrent private func sealed(_ data: Data, part: Int) async throws -> Data {
        let interval = KernelSignpost.begin(.seal)
        defer { KernelSignpost.end(interval) }
        return try KernelCrypto.sealPart(data, part: part, dek: dek)
    }

    // MARK: - Lire

    /// Le contenu, ses parts lues `KernelReading.width` à la fois, chacune ouverte par la tâche qui l'a lue puis rangée
    /// à son rang. `received` est consulté à chaque part : `false` (on a quitté le Kernel) arrête tout. Une taille
    /// scellée qui ne répond pas au nombre de parts servi est refusée.
    @concurrent func read(plainSize: Int, received: @escaping @MainActor (Int) -> Bool) async throws -> Data {
        var content = try KernelContentAssembler(plainSize: plainSize)
        guard content.partCount == partCount else { throw KernelCrypto.Failure.malformed }
        try await withThrowingTaskGroup(of: (Int, Data).self) { group in
            var launched = 0
            var done = 0
            func launch(_ index: Int) {
                group.addTask { (index, try await self.openedPart(index)) }
            }
            while launched < min(KernelReading.width, partCount) {
                launch(launched)
                launched += 1
            }
            while let part = try await group.next() {
                try content.place(part.1, part: part.0)
                done += 1
                guard await received(done) else {
                    group.cancelAll()
                    throw CancellationError()
                }
                if launched < partCount {
                    launch(launched)
                    launched += 1
                }
            }
        }
        return try content.finish()
    }

    /// Ces parts seules, à leur place dans un contenu de la bonne taille ; le reste y est vide. Assez pour ce qu'une vidéo dit
    /// d'elle à ses bouts, jamais pour la montrer ni la remettre.
    @concurrent func read(_ parts: [Int], plainSize: Int) async throws -> Data {
        guard KernelCrypto.partCount(plainSize: plainSize) == partCount else { throw KernelCrypto.Failure.malformed }
        var content = Data(count: plainSize)
        for index in parts {
            let part = try await openedPart(index)
            let start = index * KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
            guard start + part.count <= plainSize else { throw KernelCrypto.Failure.malformed }
            content.replaceSubrange(start..<(start + part.count), with: part)
        }
        return content
    }

    /// L'élément tient-il encore son contenu ? La passerelle a pu effacer ses fichiers avant sa ligne : la première et la dernière part se
    /// rouvrent, prises chez ELLE : ce que l'iPhone en garde ne prouve rien.
    @concurrent func stands() async -> Bool {
        var served = self
        served.shelf = nil
        for index in Set([0, partCount - 1]).sorted() {
            guard (try? await served.openedPart(index)) != nil else { return false }
        }
        return true
    }

    /// Une part ouverte seule, prise sur l'iPhone si elle y est, sinon à la passerelle ; sa forme scellée ne survit pas à la tâche.
    /// Celle d'ici qui ne s'ouvre pas s'efface et se relit : elle ne fait jamais foi. `tries` : un réseau coupé se retente.
    @concurrent func openedPart(_ index: Int, tries: Int = 1) async throws -> Data {
        if let shelf, let kept = await shelf.part(index, of: itemId) {
            if let plain = try? opened(kept, part: index) { return plain }
            await shelf.discard(index, of: itemId)
        }
        let sealed = try await downloaded(index, tries: tries)
        let plain = try opened(sealed, part: index)
        await shelf?.keep(sealed, as: index, of: itemId, whole: weight)
        return plain
    }

    /// Range ici ce qui manque de cet élément, scellé, une part à la fois : ouvert plus tard, il n'attendra pas le réseau (#26945). Une
    /// part qui ne s'ouvre pas n'entre pas. `goOn` est consulté avant chacune, `isOpen` avant de l'ouvrir. `false` : l'iPhone n'en veut plus.
    @concurrent func gather(goOn: @escaping @MainActor () async throws -> Void, isOpen: @escaping @MainActor () throws -> Void) async throws -> Bool {
        guard let shelf else { return false }
        for index in 0..<partCount where await !shelf.holds(index, of: itemId) {
            try await goOn()
            let sealed = try await downloaded(index, tries: 2)
            try await isOpen()
            _ = try opened(sealed, part: index)
            guard await shelf.keep(sealed, as: index, of: itemId, whole: weight, evicting: false) else { return false }
        }
        return true
    }

    /// Tout est-il déjà ici ?
    @concurrent func isHere() async -> Bool {
        guard let shelf else { return false }
        for index in 0..<partCount { guard await shelf.holds(index, of: itemId) else { return false } }
        return true
    }

    private func downloaded(_ index: Int, tries: Int) async throws -> Data {
        for attempt in 1..<max(tries, 1) {
            do {
                return try await service.downloadPart(itemId: itemId, index: index, session: session)
            } catch let error as URLError where error.code != .cancelled {
                try await Task.sleep(for: .seconds(attempt))
            }
        }
        return try await service.downloadPart(itemId: itemId, index: index, session: session)
    }

    private func opened(_ sealed: Data, part index: Int) throws -> Data {
        let interval = KernelSignpost.begin(.openPart)
        defer { KernelSignpost.end(interval) }
        return try KernelCrypto.openPart(sealed, part: index, partCount: partCount, dek: dek)
    }
}
