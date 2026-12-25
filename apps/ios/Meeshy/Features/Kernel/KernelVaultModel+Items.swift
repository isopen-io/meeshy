import CryptoKit
import Foundation
import MeeshySDK
import UIKit

/// Vignettes déchiffrées : en MÉMOIRE seulement, bornées, vidées au verrouillage.
final class KernelThumbnailCache {
    static let shared = KernelThumbnailCache()
    /// Une deinit isolée au MainActor tue xctest au démontage (Swift #85663).
    nonisolated deinit {}
    private let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 300
        cache.totalCostLimit = 40 * 1024 * 1024
        return cache
    }()

    func image(for id: String) -> UIImage? { cache.object(forKey: id as NSString) }

    func store(_ image: UIImage, for id: String) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: id as NSString, cost: cost)
    }

    func remove(_ id: String) { cache.removeObject(forKey: id as NSString) }

    func removeAll() { cache.removeAllObjects() }
}

/// Ce que dit la relecture d'une permission : seul `withdrawn` est définitif, `unread` se redemande.
nonisolated enum KernelKeepPermit: Equatable, Sendable { case granted, withdrawn, unread }

/// Ce qu'on range dans le Kernel (N11, N15, N16). Son identifiant CLIENT et
/// sa DEK naissent avec lui, une fois : un nouvel essai retrouve l'élément du
/// premier sur la passerelle (dépôt idempotent) au lieu d'en créer un second.
/// La DEK ne quitte jamais la mémoire, et ne protège que ces octets-ci, déjà
/// en clair à côté d'elle.
nonisolated struct KernelIncoming: Identifiable {
    let id = UUID()
    let clientItemId = UUID().uuidString
    let itemKey = KernelCrypto.randomKey()
    /// Le parcours qui l'a commencé, avec ou sans le code : il ne change plus de sens.
    let origin = KernelDepositOrigin()
    let data: Data
    var name: String
    let mimeType: String
    var category: KernelCategory
    var width: Int?
    var height: Int?
    var durationMs: Int?
    var thumbnail: Data?
    var source: String?
    /// Un essai précédent l'a peut-être déjà rangé : sa validation est partie, la réponse s'est perdue.
    var mayBeKept = false
    /// La pièce d'un partage venu d'une autre app, dont une copie attend sur le disque que celle-ci soit gardée.
    var sharedPiece: KernelSharedPiece?
    /// L'original dans la photothèque, quand il en vient : on propose de l'y supprimer une fois gardé (#22776).
    var photoAssetId: String?
    /// De qui et de quand : pour la feuille seulement, jamais dans le manifeste.
    var provenance: KernelProvenance?
    /// Le rendu d'une œuvre d'un autre : son auteur le permet-il encore ? `nil` : rien à relire (#22821).
    var permits: (@MainActor @Sendable () async -> KernelKeepPermit)?

    /// Relu juste avant de sceller : l'attente du code a pu être longue.
    @MainActor
    func permit() async -> KernelKeepPermit { await permits?() ?? .granted }

    /// Une vidéo reçoit ici son affiche, sa durée et ses dimensions, et un son sa durée, tirées du clair en
    /// mémoire (#23119, #23820, #22774) : toutes les entrées passent par là.
    func manifest() async -> KernelManifest {
        let video = await KernelVideoPoster.read(from: data, mimeType: mimeType, withPoster: thumbnail == nil)
        var vignette = thumbnail ?? video?.poster
        if vignette == nil, video == nil { vignette = await KernelThumbnail.make(from: data, mimeType: mimeType, existing: nil) }
        var duration = durationMs ?? video?.durationMs
        if duration == nil { duration = await KernelVideoPoster.soundDurationMs(from: data, mimeType: mimeType) }
        return KernelManifest(name: name, mimeType: mimeType, plainSize: data.count, width: width ?? video?.width,
                              height: height ?? video?.height, durationMs: duration, thumbnail: vignette, source: source)
    }
}

/// Une pièce d'un partage relayé par l'extension (#26230) : sa fiche, et sa place dans la fiche.
nonisolated struct KernelSharedPiece: Equatable, Sendable {
    let shareId: String
    let id: String
}

/// Une ligne ouverte hors du fil principal : son manifeste et sa vignette décodée.
nonisolated struct KernelOpenedRow: Sendable {
    let row: KernelItemRow
    let manifest: KernelManifest
    let image: UIImage?
}

/// Une page ouverte. Un ajout sans code qui résiste ne se tait pas : il est à part.
nonisolated struct KernelOpenedPage: Sendable {
    var opened: [KernelOpenedRow] = []
    var unreadable: [KernelItemRow] = []
}

/// La copie pour envoi (#23824) : quelques parts lues EN MÊME TEMPS, et une progression qui garde le dernier
/// dixième pour le déchiffrement.
nonisolated enum KernelReading {
    static let width = 4

    static func fraction(received: Int, of total: Int) -> Double {
        0.9 * Double(min(received, max(total, 1))) / Double(max(total, 1))
    }
}

extension KernelVaultModel {

    /// Au-delà, un dossier n'est plus lu : la mémoire reste bornée.
    static let listingCeiling = 2_000

    // MARK: - Lister (N8, #23824)

    /// Un dossier, page après page : chaque page se déchiffre HORS du fil principal et paraît dès qu'elle est
    /// lue — une relecture ne raccourcit jamais une liste déjà montrée, et ne ramène jamais un élément retiré
    /// pendant qu'elle lisait (#24586). `pageLimit` borne les pages lues.
    func loadEntries(_ category: KernelCategory, pageLimit: Int = .max) async {
        let startedAt = epoch
        let removedBefore = removed.count
        setListing(category, true)
        defer { if epoch == startedAt { setListing(category, false) } }
        do {
            let token = try session()
            let ck = try key(for: category)
            let depositKey = deposits.keys[category.rawValue]
            var collected: [KernelEntry] = []
            var unreadable: [KernelItemRow] = []
            var cursor: String?
            var pages = 0
            repeat {
                let page = try await service.items(category: category, cursor: cursor, session: token)
                guard epoch == startedAt else { return }
                let rows = await Self.openRows(page.items, categoryKey: ck, depositKey: depositKey)
                guard epoch == startedAt else { return }
                let gone = Set(removed.dropFirst(removedBefore))
                rows.opened.forEach { if let image = $0.image, !gone.contains($0.row.id) { thumbnails.store(image, for: $0.row.id) } }
                collected += rows.opened.map { KernelEntry(id: $0.row.id, row: $0.row, manifest: $0.manifest) }
                unreadable += rows.unreadable
                collected.removeAll { gone.contains($0.id) }
                unreadable.removeAll { gone.contains($0.id) }
                if (entries[category]?.count ?? 0) <= collected.count { setEntries(collected, for: category) }
                cursor = page.nextCursor
                pages += 1
            } while cursor != nil && pages < pageLimit && collected.count + unreadable.count < Self.listingCeiling
            setEntries(collected, for: category)
            setUnreadableDeposits(unreadable, for: category)
        } catch {
            guard epoch == startedAt, !Self.isCancellation(error) else { return }
            handle(error)
        }
    }

    // MARK: - Tout déchiffrer dès le code (#23824)

    /// Une fois le code saisi, tout ce qu'il ouvre se déchiffre : chaque dossier lisible dont la liste manque ou
    /// dont le compte servi a changé, TOUS EN MÊME TEMPS. Les clés restent en mémoire, les vignettes dans le
    /// cache borné ; rien de déchiffré n'est écrit sur le disque. Passer d'une puce à l'autre ne relit rien.
    /// `progress` : combien de dossiers sont lus, sur combien à lire ; dit à chaque dossier, jamais estimé.
    func decodeEverything(firstPagesOnly: Bool = false, progress: @MainActor (Int, Int) -> Void = { _, _ in }) async {
        let folders = KernelCategory.allCases.filter {
            isReadable($0) && !listing.contains($0)
                && KernelFeed.needsListing(listed: listedCount(of: $0), served: servedCount(of: $0))
        }
        let pageLimit = firstPagesOnly ? 1 : Int.max
        await withTaskGroup(of: Void.self) { group in
            for category in folders {
                group.addTask { await self.loadEntries(category, pageLimit: pageLimit) }
            }
            var done = 0
            for await _ in group {
                done += 1
                progress(done, folders.count)
            }
        }
    }

    private func listedCount(of category: KernelCategory) -> Int? {
        entries[category].map { $0.count + (unreadableDeposits[category]?.count ?? 0) }
    }

    nonisolated static func isCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if let urlError = error as? URLError { return urlError.code == .cancelled }
        return false
    }

    @concurrent nonisolated private static func openRows(_ rows: [KernelItemRow], categoryKey: SymmetricKey,
                                                         depositKey: KernelDepositKey?) async -> KernelOpenedPage {
        rows.reduce(into: KernelOpenedPage()) { page, row in
            if let manifest = try? manifest(of: row, categoryKey: categoryKey, depositKey: depositKey) {
                page.opened.append(KernelOpenedRow(row: row, manifest: manifest, image: manifest.thumbnail.flatMap(UIImage.init(data:))))
            } else if row.isDeposit {
                page.unreadable.append(row)
            }
        }
    }

    /// Les noms déjà pris dans une catégorie (N11) : une catégorie lisible pas
    /// encore ouverte est listée d'abord, pour qu'un nouveau nom ne la répète pas.
    func takenNames(in category: KernelCategory) async -> Set<String> {
        if entries[category] == nil, isReadable(category) { await loadEntries(category) }
        return Set(entries.values.joined().map(\.manifest.name))
    }

    /// La DEK d'un élément est scellée sous son identifiant CLIENT : une DEK
    /// ne passe pas d'un élément à l'autre.
    nonisolated static func manifest(of row: KernelItemRow, categoryKey: SymmetricKey, depositKey: KernelDepositKey?) throws -> KernelManifest {
        let dek = try KernelCrypto.itemKey(of: row, folderKey: categoryKey, depositKey: depositKey)
        return try KernelCrypto.openManifest(row.encryptedManifest, dek: dek)
    }

    // MARK: - Ranger (N11)

    /// Chiffre sur l'appareil, envoie les parts, valide. Le serveur ne reçoit
    /// que des octets scellés et une taille arrondie. L'élément paraît aussitôt ; `relists: false` laisse à l'appelant
    /// d'un lot UNE relecture à la fin (`relist`), au lieu d'une par élément (#24641).
    func add(_ incoming: KernelIncoming, relists: Bool = true) async -> Bool {
        isWorking = true
        let interval = KernelSignpost.begin(.add)
        defer {
            isWorking = false
            KernelSignpost.end(interval)
        }
        let startedAt = epoch
        if incoming.mayBeKept { uncertain.insert(incoming.id) }
        do {
            let token = try session()
            let ck = try key(for: incoming.category)
            let dek = incoming.itemKey
            guard Self.fitsTheKernel(plainSize: incoming.data.count) else { throw KernelServiceError.unavailable }
            let manifest = await incoming.manifest()
            let partCount = KernelCrypto.partCount(plainSize: incoming.data.count)
            let clientItemId = incoming.clientItemId
            let wrappedDek = try KernelCrypto.wrapItemKey(dek, categoryKey: ck, clientItemId: clientItemId)
            incoming.origin.startsWithCode()
            let sealedManifest = try KernelCrypto.sealManifest(manifest, dek: dek)
            let cipherSize = KernelCrypto.cipherSize(plainSize: incoming.data.count)
            let created = try await service.createItem(
                clientItemId: clientItemId, category: incoming.category,
                encryptedManifest: sealedManifest, wrappedDek: wrappedDek, cipherSize: cipherSize,
                partCount: partCount, session: token)
            // La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé.
            uncertain.remove(incoming.id)
            if !created.isCommitted {
                try await sendParts(of: incoming, to: created.id, partCount: partCount, dek: dek, token: token, since: startedAt)
            }
            guard epoch == startedAt else { return true }
            show(KernelEntry(id: created.id, row: KernelItemRow(
                id: created.id, clientItemId: clientItemId, category: incoming.category, cipherSize: cipherSize,
                partCount: partCount, encryptedManifest: sealedManifest, wrappedDek: wrappedDek, createdAt: Date()), manifest: manifest))
            if relists { await relist([incoming.category]) }
            return true
        } catch {
            if epoch == startedAt { handle(error) }
            return false
        }
    }

    /// En tête de son dossier s'il est déjà lu ; un dossier jamais lu reste à lire, sans se faire passer pour complet.
    private func show(_ entry: KernelEntry) {
        guard let listed = entries[entry.row.category] else { return }
        setEntries([entry] + listed.filter { $0.id != entry.id }, for: entry.row.category)
    }

    /// Après un ajout ou un lot (#24641) : chaque dossier touché relu UNE fois, puis l'état du coffre. Rien si l'on est sorti.
    func relist(_ categories: Set<KernelCategory>) async {
        let open = KernelCategory.allCases.filter { categories.contains($0) && isReadable($0) }
        guard !open.isEmpty else { return }
        for category in open { await loadEntries(category) }
        await refresh()
    }

    /// Chaque part, scellée puis envoyée à son tour, puis la validation. Un
    /// nouvel essai sur un élément en attente renvoie toutes ses parts : la
    /// passerelle les remplace, scellées sous la même DEK.
    private func sendParts(of incoming: KernelIncoming, to itemId: String, partCount: Int,
                           dek: SymmetricKey, token: String, since startedAt: Int) async throws {
        for index in 0..<partCount {
            try stillInside(since: startedAt)
            let part = try await Self.seal(incoming.data, part: index, dek: dek)
            try stillInside(since: startedAt)
            let upload = KernelSignpost.begin(.upload)
            defer { KernelSignpost.end(upload) }
            try await service.uploadPart(itemId: itemId, index: index, bytes: part, session: token)
        }
        try stillInside(since: startedAt)
        let commit = KernelSignpost.begin(.commit)
        defer { KernelSignpost.end(commit) }
        uncertain.insert(incoming.id)
        do {
            try await service.commitItem(itemId: itemId, session: token)
            uncertain.remove(incoming.id)
        } catch {
            // Refusée avant d'agir : rien n'a été rangé. Toute autre erreur laisse le doute.
            switch error as? KernelServiceError {
            case .sessionRequired, .accountSessionExpired: uncertain.remove(incoming.id)
            default: break
            }
            throw error
        }
    }

    // MARK: - Lire (N10, #23824)

    /// Le contenu en clair d'un élément, en mémoire. Ses parts se lisent EN MÊME TEMPS (`KernelReading.width`) et
    /// chacune s'ouvre dès qu'elle arrive, hors du fil principal, puis se range à sa place dans un tampon de la taille
    /// scellée au manifeste (#25159) : rien ne tient la concaténation des parts scellées. `progress` dit où en est la
    /// lecture. Quitter le Kernel pendant la lecture la rend vaine : rien n'est remis à l'appelant.
    func content(of entry: KernelEntry, progress: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> Data {
        let startedAt = epoch
        let token = try session()
        let ck = try key(for: entry.row.category)
        let dek = try KernelCrypto.itemKey(of: entry.row, folderKey: ck, depositKey: deposits.keys[entry.row.category.rawValue])
        let interval = KernelSignpost.begin(.read)
        defer { KernelSignpost.end(interval) }
        let total = entry.row.partCount
        let data: Data
        do {
            data = try await Self.readParts(itemId: entry.id, partCount: total, plainSize: entry.manifest.plainSize, dek: dek,
                                            service: service, session: token) { [weak self] done in
                guard let self, self.epoch == startedAt else { return false }
                progress(KernelReading.fraction(received: done, of: total))
                return true
            }
        } catch {
            guard epoch == startedAt else { throw KernelLeftDuringOperation() }
            throw error
        }
        guard epoch == startedAt else { throw KernelLeftDuringOperation() }
        progress(1)
        return data
    }

    /// Les parts d'un élément, `KernelReading.width` à la fois, chacune ouverte par la tâche qui l'a lue puis rangée
    /// à son rang. `received` est consulté à chaque part : `false` (on a quitté le Kernel) arrête tout. Une taille
    /// scellée qui ne répond pas au nombre de parts servi est refusée.
    @concurrent nonisolated private static func readParts(itemId: String, partCount count: Int, plainSize: Int,
                                                          dek: SymmetricKey, service: any KernelServiceProviding,
                                                          session: String,
                                                          received: @escaping @MainActor (Int) -> Bool) async throws -> Data {
        var content = try KernelContentAssembler(plainSize: plainSize)
        guard content.partCount == count else { throw KernelCrypto.Failure.malformed }
        try await withThrowingTaskGroup(of: (Int, Data).self) { group in
            var launched = 0
            var done = 0
            func launch(_ index: Int) {
                group.addTask {
                    (index, try await openedPart(itemId: itemId, index: index, count: count, dek: dek, service: service, session: session))
                }
            }
            while launched < min(KernelReading.width, count) {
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
                if launched < count {
                    launch(launched)
                    launched += 1
                }
            }
        }
        return try content.finish()
    }

    /// Une part lue puis ouverte seule : sa forme scellée ne survit pas à la tâche.
    @concurrent nonisolated private static func openedPart(itemId: String, index: Int, count: Int, dek: SymmetricKey,
                                                           service: any KernelServiceProviding, session: String) async throws -> Data {
        let sealed = try await service.downloadPart(itemId: itemId, index: index, session: session)
        let interval = KernelSignpost.begin(.openPart)
        defer { KernelSignpost.end(interval) }
        return try KernelCrypto.openPart(sealed, part: index, partCount: count, dek: dek)
    }

    // MARK: - Envoyer (#23822, #23823)

    /// Envoyer, SANS confirmation : chaque pièce est annoncée aussitôt (nom, vignette) pour que la zone d'envoi
    /// la montre, puis lue et remise en clair, en mémoire, `sendWidth` à la fois : une sélection de trente pièces
    /// ne tient jamais trente contenus en clair. `decoded` remet le contenu qu'une visionneuse a déjà déchiffré,
    /// que l'envoi ne relit pas.
    @discardableResult
    func send(_ picked: [KernelEntry], decoded: [String: Data] = [:],
              deliver: @escaping @MainActor (KernelPickEvent) -> Void) -> Task<Void, Never> {
        let arrivals = picked.map { entry -> String in
            let arrival = UUID().uuidString
            deliver(.started(KernelPickStart(id: arrival, name: entry.manifest.name, mimeType: entry.manifest.mimeType,
                                             thumbnail: entry.manifest.thumbnail)))
            return arrival
        }
        return Task {
            var inFlight: [Task<Void, Never>] = []
            for (entry, arrival) in zip(picked, arrivals) {
                if inFlight.count >= Self.sendWidth { await inFlight.removeFirst().value }
                inFlight.append(Task { await self.hand(entry, arrival: arrival, ready: decoded[entry.id], to: deliver) })
            }
            for read in inFlight { await read.value }
        }
    }

    /// Les pièces lues en même temps pendant un envoi.
    static let sendWidth = 2

    private func hand(_ entry: KernelEntry, arrival: String, ready: Data?,
                      to deliver: @escaping @MainActor (KernelPickEvent) -> Void) async {
        do {
            let data: Data
            if let ready {
                data = ready
            } else {
                data = try await content(of: entry) { deliver(.progressed(id: arrival, fraction: $0)) }
            }
            let manifest = entry.manifest
            deliver(.delivered(id: arrival, KernelPickedItem(data: data, name: manifest.name, mimeType: manifest.mimeType,
                                                             thumbnail: manifest.thumbnail, arrivalId: arrival)))
        } catch {
            deliver(.failed(id: arrival))
            handle(error)
        }
    }

    /// Quitter le Kernel (verrouillage, arrière-plan) ARRÊTE l'opération : plus
    /// aucune part ne se lit, ne se scelle ni ne part, et la DEK locale meurt avec elle.
    private func stillInside(since startedAt: Int) throws {
        guard epoch == startedAt else { throw KernelLeftDuringOperation() }
    }

    /// Ce que la passerelle accepte : au plus `KernelCrypto.maxParts` parts.
    nonisolated static func fitsTheKernel(plainSize: Int) -> Bool {
        plainSize <= KernelCrypto.maxPlainSize
    }

    /// Une part à la fois, hors du fil principal : une vidéo de réel projetée
    /// depuis son fichier ne tient jamais plus d'une part scellée en mémoire.
    @concurrent nonisolated private static func seal(_ data: Data, part: Int, dek: SymmetricKey) async throws -> Data {
        let interval = KernelSignpost.begin(.seal)
        defer { KernelSignpost.end(interval) }
        return try KernelCrypto.sealPart(data, part: part, dek: dek)
    }

    func delete(_ entry: KernelEntry) async { _ = await deletes(entry) }

    /// `true` : l'élément n'existe plus. `false` : il reste, `lastError` dit pourquoi.
    func deletes(_ entry: KernelEntry) async -> Bool {
        do {
            let startedAt = epoch
            try await service.deleteItem(itemId: entry.id, session: try session())
            guard epoch == startedAt else { return true }
            withdraw([entry.id], from: entry.row.category)
            await loadEntries(entry.row.category)
            await refresh()
            return true
        } catch {
            handle(error)
            return false
        }
    }
}
