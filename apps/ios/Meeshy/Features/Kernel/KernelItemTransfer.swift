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

    // MARK: - Envoyer

    /// Chaque part, scellée puis envoyée à son tour. Un nouvel essai sur un élément en attente renvoie toutes ses parts : la
    /// passerelle les remplace, scellées sous la même DEK. `goOn` est consulté avant chaque part, avant son envoi et à la fin.
    @MainActor func send(_ data: Data, remembering parts: KernelSentParts = .forgotten, goOn: @MainActor () throws -> Void) async throws {
        try await send(remembering: parts, part: { try await sealed(data, part: $0) }, goOn: goOn)
    }

    /// `part` rend une part déjà scellée ; `parts` dit combien la passerelle en tient, et retient chaque envoi (#22949).
    @MainActor func send(remembering parts: KernelSentParts, part sealedPart: @MainActor (Int) async throws -> Data,
                         goOn: @MainActor () throws -> Void) async throws {
        for index in min(await parts.already(itemId), partCount)..<partCount {
            try goOn()
            let part = try await sealedPart(index)
            try goOn()
            let upload = KernelSignpost.begin(.upload)
            defer { KernelSignpost.end(upload) }
            try await service.uploadPart(itemId: itemId, index: index, bytes: part, session: session)
            await parts.note(itemId, index + 1)
        }
        try goOn()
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

    /// L'élément tient-il encore son contenu ? La passerelle a pu effacer ses fichiers avant sa ligne : le premier et le dernier se rouvrent.
    @concurrent func stands() async -> Bool {
        for index in Set([0, partCount - 1]).sorted() {
            guard (try? await openedPart(index)) != nil else { return false }
        }
        return true
    }

    /// Une part lue puis ouverte seule : sa forme scellée ne survit pas à la tâche.
    @concurrent private func openedPart(_ index: Int) async throws -> Data {
        let sealed = try await service.downloadPart(itemId: itemId, index: index, session: session)
        let interval = KernelSignpost.begin(.openPart)
        defer { KernelSignpost.end(interval) }
        return try KernelCrypto.openPart(sealed, part: index, partCount: partCount, dek: dek)
    }
}
