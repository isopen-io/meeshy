import CryptoKit
import Foundation
import MeeshyE2EE
import MeeshySDK
import UniformTypeIdentifiers
import os

/// Où vit le clair d'une pièce jointe chiffrée de bout en bout, une fois
/// déchiffrée sur CET appareil (#10789). Le fichier est nommé par le SECRET qui
/// l'ouvre — `SHA-256(condensat ‖ clé)` — et l'extension de son type réel (les
/// lecteurs système la lisent pour reconnaître le format), jamais par
/// l'identifiant du blob : un serveur ou un pair qui réutilise l'identifiant
/// d'une autre pièce ne peut pas faire passer son clair pour le sien. Pur et déterministe : la bulle pose cette adresse avant même
/// que le fichier existe.
nonisolated struct EndToEndMediaPaths: Sendable, Equatable {
    let directory: URL

    static let live = EndToEndMediaPaths(
        directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("E2EEMedia", isDirectory: true)
    )

    func file(digest: Data, key: Data, contentType: String) -> URL {
        let ext = UTType(mimeType: contentType)?.preferredFilenameExtension ?? "bin"
        let name = SHA256.hash(data: digest + key).prefix(16).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent("\(name).\(ext)")
    }

    func file(for pointer: E2EEAttachmentPointer) -> URL {
        file(digest: pointer.digest, key: pointer.key, contentType: pointer.contentType)
    }

    func thumbnail(of pointer: E2EEAttachmentPointer) -> URL? {
        pointer.thumbnail.map { file(digest: $0.digest, key: $0.key, contentType: $0.contentType) }
    }
}

/// Ce qui va chercher le blob CHIFFRÉ d'une pièce, par son identifiant : la
/// passerelle ne le sert qu'aux membres, par `GET /attachments/:id`. Au-delà de
/// `maxBytes`, le téléchargement est refusé : un serveur ne remplit pas le disque.
nonisolated protocol EndToEndBlobFetching: Sendable {
    func blob(_ blobId: String, to destination: URL, maxBytes: Int) async throws
}

/// Le clair des pièces chiffrées de bout en bout, sur cet appareil.
nonisolated protocol EndToEndAttachmentMaterializing: Sendable {
    var paths: EndToEndMediaPaths { get }
    /// Télécharge, vérifie et déchiffre ce qui manque ; rend le nombre de
    /// fichiers présents (pièces et affiches). Un blob dont le condensat ou le
    /// HMAC est faux ne laisse rien.
    func materialize(_ pointers: [E2EEAttachmentPointer]) async -> Int
    /// L'expéditeur garde le clair qu'il vient de chiffrer : rien à télécharger.
    func adopt(localFile: URL, secret: E2EEAttachmentSecret, contentType: String) async
    /// Une vue unique consommée, un éphémère échu : le clair de ses pièces et
    /// de leurs affiches quitte l'appareil, téléchargement en cours compris.
    /// `false` : un fichier est resté, l'effacement est à rejouer.
    @discardableResult
    func discard(_ pointers: [E2EEAttachmentPointer]) async -> Bool
    /// Fermeture de session : plus aucun clair de pièce ne reste.
    func wipe() async
}

/// **Le clair d'une pièce jointe chiffrée de bout en bout ne vit que là**
/// (#10789, #12952) : un dossier de l'app dont chaque fichier est protégé par
/// `NSFileProtectionCompleteUnlessOpen` — illisible pour toute nouvelle
/// ouverture dès que l'appareil se verrouille, la lecture déjà en cours (un
/// vocal) continuant — et exclu de la sauvegarde. Jamais dans les caches média
/// de l'app, qui n'ont pas cette protection. La clé ne vit que dans
/// `e2ee.sqlite` (le pointeur).
///
/// Modèle de menace : appareil volé verrouillé (fichiers inaccessibles), serveur
/// qui altère un blob (le condensat puis le HMAC le refusent, rien n'est écrit),
/// qui gonfle un blob (taille bornée par le pointeur) ou qui réutilise un
/// identifiant (fichiers nommés par le secret). Hors modèle : appareil
/// déverrouillé compromis.
actor EndToEndAttachmentVault: EndToEndAttachmentMaterializing {
    static let shared = EndToEndAttachmentVault(paths: .live, fetcher: GatewayEndToEndBlobFetcher())
    nonisolated static let protection = FileProtectionType.completeUnlessOpen

    nonisolated let paths: EndToEndMediaPaths
    private let fetcher: any EndToEndBlobFetching
    private var inFlight: [URL: Task<Bool, Never>] = [:]
    /// Les clairs effacés pendant la vie du processus : un `materialize` venu
    /// d'un autre fil (iPad, fil rouvert) ne les réécrit pas après l'effacement.
    private var tombstones: Set<URL> = []
    private var sweptLeftovers = false
    private let logger = Logger.e2ee

    init(paths: EndToEndMediaPaths, fetcher: any EndToEndBlobFetching) {
        self.paths = paths
        self.fetcher = fetcher
        // Les lecteurs à URL-chaîne (audio, forme d'onde, code) ne lisent un
        // fichier local que sous cette racine.
        LocalMediaReadCage.allowReads(under: paths.directory)
    }

    func materialize(_ pointers: [E2EEAttachmentPointer]) async -> Int {
        sweepLeftoversOnce()
        let pieces = pointers.filter(\.isReadable).flatMap { pointer -> [(String, URL, E2EEAttachmentSecret)] in
            let main = (pointer.id, paths.file(for: pointer), pointer.secret)
            guard let thumbnail = pointer.thumbnail, let target = paths.thumbnail(of: pointer) else { return [main] }
            return [(thumbnail.id, target, thumbnail.secret), main]
        }
        var present = 0
        for (blobId, target, secret) in pieces {
            if await materialize(blobId, to: target, with: secret) { present += 1 }
        }
        return present
    }

    private func materialize(_ blobId: String, to target: URL, with secret: E2EEAttachmentSecret) async -> Bool {
        guard !tombstones.contains(target) else { return false }
        if FileManager.default.fileExists(atPath: target.path) { return true }
        if let running = inFlight[target] { return await running.value }
        let task = Task { [fetcher, paths, logger] in
            await Self.download(blobId, to: target, with: secret, fetcher: fetcher, paths: paths, logger: logger)
        }
        inFlight[target] = task
        let done = await task.value
        if inFlight[target] == task { inFlight[target] = nil }
        if tombstones.contains(target) {
            try? FileManager.default.removeItem(at: target)
            return false
        }
        return done
    }

    @concurrent
    nonisolated private static func download(
        _ blobId: String, to target: URL, with secret: E2EEAttachmentSecret,
        fetcher: any EndToEndBlobFetching, paths: EndToEndMediaPaths, logger: Logger
    ) async -> Bool {
        let blob = InterruptedBlob.destination(for: target)
        defer { try? FileManager.default.removeItem(at: blob) }
        do {
            try prepare(paths)
            try await fetcher.blob(blobId, to: blob, maxBytes: E2EEAttachmentCipher.blobSize(forPlaintextSize: secret.size))
            try E2EEAttachmentCipher.open(fileAt: blob, to: target, with: secret, protection: protection)
            try excludeFromBackup(target)
            return true
        } catch let refusal as E2EEAttachmentCipherError {
            logger.error("e2ee attachment refused blob=\(blobId, privacy: .private) reason=\(String(describing: refusal), privacy: .public)")
            return false
        } catch {
            logger.warning("e2ee attachment not fetched blob=\(blobId, privacy: .private): \(String(describing: type(of: error)), privacy: .public)")
            return false
        }
    }

    func adopt(localFile: URL, secret: E2EEAttachmentSecret, contentType: String) async {
        let target = paths.file(digest: secret.digest, key: secret.key, contentType: contentType)
        guard !FileManager.default.fileExists(atPath: target.path) else { return }
        do {
            try Self.prepare(paths)
            try FileManager.default.copyItem(at: localFile, to: target)
            try FileManager.default.setAttributes([.protectionKey: Self.protection], ofItemAtPath: target.path)
            try Self.excludeFromBackup(target)
        } catch {
            logger.warning("e2ee own attachment not kept: \(String(describing: type(of: error)), privacy: .public)")
        }
    }

    /// Un déchiffrement interrompu (app tuée) laisse un `.partial` : clair
    /// incomplet, jamais lu, effacé à la première ouverture qui suit.
    private func sweepLeftoversOnce() {
        guard !sweptLeftovers else { return }
        sweptLeftovers = true
        let leftovers = (try? FileManager.default.contentsOfDirectory(at: paths.directory, includingPropertiesForKeys: nil)) ?? []
        leftovers.filter { $0.pathExtension == "partial" }.forEach { try? FileManager.default.removeItem(at: $0) }
        EndToEndPendingPieces(paths: paths).sweep(leftovers)
        InterruptedBlob.sweep(leftovers)
    }

    @discardableResult
    func discard(_ pointers: [E2EEAttachmentPointer]) async -> Bool {
        let targets = pointers.flatMap { [paths.file(for: $0)] + (paths.thumbnail(of: $0).map { [$0] } ?? []) }
        tombstones.formUnion(targets)
        for target in targets {
            if let running = inFlight.removeValue(forKey: target) {
                running.cancel()
                _ = await running.value
            }
            try? FileManager.default.removeItem(at: target)
            InterruptedBlob(of: InterruptedBlob.destination(for: target)).forget()
        }
        let gone = targets.allSatisfy { target in
            let begun = InterruptedBlob(of: InterruptedBlob.destination(for: target)).file
            return [target, begun].allSatisfy { !FileManager.default.fileExists(atPath: $0.path) }
        }
        if !gone { logger.error("e2ee piece still on disk after its erasure") }
        return gone
    }

    func wipe() async {
        let running = Array(inFlight.values)
        inFlight = [:]
        running.forEach { $0.cancel() }
        // Un déchiffrement déjà lancé finit AVANT l'effacement : il ne réécrit rien après lui.
        for task in running { _ = await task.value }
        try? FileManager.default.removeItem(at: paths.directory)
    }

    nonisolated static func prepare(_ paths: EndToEndMediaPaths) throws {
        try FileManager.default.createDirectory(
            at: paths.directory, withIntermediateDirectories: true,
            attributes: [.protectionKey: protection]
        )
        try excludeFromBackup(paths.directory)
    }

    nonisolated static func excludeFromBackup(_ url: URL) throws {
        var mutable = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try mutable.setResourceValues(values)
    }
}

/// **Les fichiers CLAIRS d'un envoi chiffré pas encore parti** (#10789). Une bulle en cours ou en échec relit ses pièces locales, et
/// « Réessayer » les rechiffre : elles attendent donc dans le dossier du coffre
/// — protection `completeUnlessOpen`, hors sauvegarde, vidé à la fermeture de
/// session — et jamais sous `tmp`, lisible après le premier déverrouillage et
/// purgé par le système. Un groupe parti efface les siennes ; un envoi oublié en
/// échec les perd après `retention`.
nonisolated struct EndToEndPendingPieces: Sendable {
    static let retention: TimeInterval = 7 * 86_400
    private static let prefix = "pending-"
    let paths: EndToEndMediaPaths

    /// Une copie protégée de chaque fichier (un clone sur le même volume). Une
    /// copie impossible laisse l'original : la pièce part quand même.
    func hold(_ files: [String: URL]) -> [String: URL] {
        files.mapValues { original in
            place(extension: original.pathExtension) { try FileManager.default.copyItem(at: original, to: $0) } ?? original
        }
    }

    func hold(_ data: Data, extension ext: String) -> URL? {
        place(extension: ext) { try data.write(to: $0, options: .completeFileProtectionUnlessOpen) }
    }

    func release(_ urls: [URL]) {
        urls.filter(isPending).forEach { try? FileManager.default.removeItem(at: $0) }
    }

    func release(of attachments: [MeeshyMessageAttachment]) {
        release(attachments.flatMap { [$0.fileUrl, $0.thumbnailUrl].compactMap { $0 } }.compactMap { MeeshyConfig.resolveMediaURL($0) })
    }

    func sweep(_ files: [URL], now: Date = Date()) {
        release(files.filter { file in
            let written = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
            return written.map { now.timeIntervalSince($0) > Self.retention } ?? false
        })
    }

    private func isPending(_ url: URL) -> Bool {
        url.isFileURL && url.lastPathComponent.hasPrefix(Self.prefix)
            && url.deletingLastPathComponent().standardizedFileURL.path == paths.directory.standardizedFileURL.path
    }

    private func place(extension ext: String, _ write: (URL) throws -> Void) -> URL? {
        let name = Self.prefix + UUID().uuidString
        let target = paths.directory.appendingPathComponent(ext.isEmpty ? name : "\(name).\(ext)")
        do {
            try EndToEndAttachmentVault.prepare(paths)
            try write(target)
            // Un clone garde les dates de l'original : l'âge de l'ATTENTE se compte d'ici.
            try FileManager.default.setAttributes(
                [.protectionKey: EndToEndAttachmentVault.protection, .modificationDate: Date()], ofItemAtPath: target.path
            )
            try EndToEndAttachmentVault.excludeFromBackup(target)
            return target
        } catch {
            try? FileManager.default.removeItem(at: target)
            Logger.e2ee.warning("e2ee pending piece not held: \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }
}

/// `GET /api/v1/attachments/:id`, au nom de la session : le blob chiffré, tel
/// que la passerelle le garde. Jamais la route par chemin, qui le refuse.
/// L'identifiant n'est qu'un segment d'adresse (`isReadable` l'a déjà borné à
/// 24 hexadécimaux), et la taille ne dépasse jamais celle que le pointeur annonce.
nonisolated struct GatewayEndToEndBlobFetcher: EndToEndBlobFetching {
    func blob(_ blobId: String, to destination: URL, maxBytes: Int) async throws {
        guard let credential = APIClient.shared.requestCredential,
              let base = URL(string: MeeshyConfig.shared.apiBaseURL) else {
            throw URLError(.userAuthenticationRequired)
        }
        var request = URLRequest(url: base.appendingPathComponent("attachments").appendingPathComponent(blobId))
        request.setValue(credential.value, forHTTPHeaderField: credential.header)
        try await BoundedBlobDownload.fetch(request, to: destination, maxBytes: maxBytes)
    }
}

/// **Un blob se télécharge sous la taille que son pointeur annonce, et pas un
/// octet de plus** : la taille DÉCLARÉE
/// (`expectedContentLength`, `Content-Length`) se juge dès la réponse, avant
/// tout octet ; puis chaque morceau du flux se compte, et le téléchargement est
/// annulé au premier octet de trop. Un serveur compromis qui sert un blob sans
/// fin ne remplit donc pas le disque. Rien n'est posé à `destination` qu'un
/// blob entier, dans la limite.
///
/// Une coupure garde les octets reçus à côté de `destination`
/// (`InterruptedBlob`) : le téléchargement suivant ne demande que la suite
/// (#26836), et la limite se compte sur le blob ENTIER, début compris.
nonisolated final class BoundedBlobDownload: NSObject, URLSessionDataDelegate, Sendable {
    enum Refusal: Error, Equatable {
        case status(Int)
        case tooLarge
    }

    private let maxBytes: Int
    private let interrupted: InterruptedBlob
    private let resume: InterruptedBlob.Resume?
    nonisolated private struct Transfer {
        var handle: FileHandle?
        var received = 0
        var isKept = false
        var refusal: (any Error)?
    }

    private let transfer: OSAllocatedUnfairLock<Transfer>
    private let outcome = TransferOutcome()

    private init(maxBytes: Int, interrupted: InterruptedBlob) {
        self.maxBytes = maxBytes
        self.interrupted = interrupted
        let resume = interrupted.resume(within: maxBytes)
        self.resume = resume
        // Sans réponse du serveur (hors ligne), le début déjà reçu reste.
        self.transfer = OSAllocatedUnfairLock(uncheckedState: Transfer(isKept: resume != nil))
    }

    static func fetch(
        _ request: URLRequest, to destination: URL, maxBytes: Int,
        configuration: URLSessionConfiguration = .ephemeral
    ) async throws {
        let interrupted = InterruptedBlob(of: destination)
        let download = BoundedBlobDownload(maxBytes: maxBytes, interrupted: interrupted)
        let session = URLSession(configuration: configuration, delegate: download, delegateQueue: nil)
        defer {
            session.invalidateAndCancel()
            if !download.transfer.withLockUnchecked({ $0.isKept }) { interrupted.forget() }
        }
        let task = session.dataTask(with: download.resume?.asking(request) ?? request)
        try await withTaskCancellationHandler {
            task.resume()
            try await download.outcome.value()
        } onCancel: {
            task.cancel()
        }
        try? FileManager.default.removeItem(at: destination)
        try FileManager.default.moveItem(at: interrupted.file, to: destination)
        interrupted.forget()
    }

    /// La taille que la réponse annonce, par l'un ou l'autre de ses deux canaux.
    static func declaredLength(of response: HTTPURLResponse) -> Int? {
        let header = response.value(forHTTPHeaderField: "Content-Length").flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }
        let expected = response.expectedContentLength >= 0 ? Int(response.expectedContentLength) : nil
        return [header, expected].compactMap { $0 }.max()
    }

    func urlSession(
        _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
        completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
    ) {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard let http = response as? HTTPURLResponse, status == 200 || (status == 206 && resume != nil) else {
            // Rappelé, expiré, ou plage sans objet : ce début ne sert plus. Une
            // session périmée ou un serveur absent, eux, le laissent en place.
            refuse(Refusal.status(status), forgetting: [404, 410, 416].contains(status))
            return completionHandler(.cancel)
        }
        let start = status == 206 ? resume?.offset ?? 0 : 0
        let held = ProgressiveResumeLaw.Version(validator: resume?.validator, totalBytes: nil)
        guard ProgressiveResumeLaw.acceptance(of: http, resumingAt: Int64(start), continuing: held) != nil else {
            refuse(Refusal.status(status), forgetting: true)
            return completionHandler(.cancel)
        }
        if let declared = Self.declaredLength(of: http), declared > maxBytes - start {
            refuse(Refusal.tooLarge, forgetting: true)
            return completionHandler(.cancel)
        }
        do {
            let opened = try interrupted.open(at: start, validator: InterruptedBlob.validator(of: http))
            transfer.withLockUnchecked {
                $0.handle = opened.handle
                $0.received = start
                $0.isKept = opened.isKept
            }
            completionHandler(.allow)
        } catch {
            refuse(error)
            completionHandler(.cancel)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let accepted = transfer.withLockUnchecked { state -> FileHandle? in
            guard state.refusal == nil else { return nil }
            state.received += data.count
            return state.received <= maxBytes ? state.handle : nil
        }
        guard let accepted else {
            refuse(Refusal.tooLarge, forgetting: true)
            return dataTask.cancel()
        }
        do {
            try accepted.write(contentsOf: data)
        } catch {
            refuse(error)
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        let failure = transfer.withLockUnchecked { state -> (any Error)? in
            try? state.handle?.close()
            state.handle = nil
            return state.refusal ?? error
        }
        outcome.settle(failure.map { .failure($0) } ?? .success(()))
    }

    private func refuse(_ error: any Error, forgetting: Bool = false) {
        transfer.withLockUnchecked {
            if $0.refusal == nil { $0.refusal = error }
            if forgetting { $0.isKept = false }
        }
    }
}

/// **L'issue d'un transfert, rendue à qui l'attend.** Une annulation peut finir
/// le transfert AVANT que l'attente commence : l'issue est retenue, jamais
/// perdue, sinon l'attente ne rendrait jamais la main.
nonisolated final class TransferOutcome: Sendable {
    nonisolated private struct State {
        var result: Result<Void, any Error>?
        var waiter: CheckedContinuation<Void, any Error>?
    }

    private let state = OSAllocatedUnfairLock(uncheckedState: State())

    /// La première issue gagne.
    func settle(_ result: Result<Void, any Error>) {
        let waiter = state.withLockUnchecked { state -> CheckedContinuation<Void, any Error>? in
            guard state.result == nil else { return nil }
            state.result = result
            defer { state.waiter = nil }
            return state.waiter
        }
        waiter?.resume(with: result)
    }

    /// Une seule attente par transfert.
    func value() async throws {
        try await withCheckedThrowingContinuation { (waiter: CheckedContinuation<Void, any Error>) in
            let settled = state.withLockUnchecked { state -> Result<Void, any Error>? in
                if state.result == nil { state.waiter = waiter }
                return state.result
            }
            if let settled { waiter.resume(with: settled) }
        }
    }
}

/// **Le début d'un blob CHIFFRÉ dont le téléchargement s'est interrompu**
/// (#26836) : `<destination>.download`, et à côté la note qui porte son
/// validateur. Rien de clair n'y vit : ces octets sont ceux du serveur, ouverts
/// seulement une fois le blob entier et son condensat vérifié.
///
/// Illisible seulement avant le premier déverrouillage (et non dès que
/// l'appareil se verrouille, comme le clair) : la reprise doit pouvoir relire
/// son propre début, écran éteint.
nonisolated struct InterruptedBlob: Sendable {
    /// La durée de garde des documents : un début oublié ne reste pas pour toujours.
    static let retention: TimeInterval = 180 * 86_400
    private static let blobExtension = "blob"

    struct Resume: Sendable, Equatable {
        let offset: Int
        let validator: String

        func asking(_ request: URLRequest) -> URLRequest {
            var continued = request
            continued.setValue(ProgressiveResumeLaw.rangeHeader(from: Int64(offset), length: nil), forHTTPHeaderField: "Range")
            continued.setValue(validator, forHTTPHeaderField: "If-Range")
            continued.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            return continued
        }
    }

    let file: URL
    private let note: URL

    /// Le blob qui, déchiffré, donne `target` : une adresse STABLE, sans laquelle rien ne se reprend.
    static func destination(for target: URL) -> URL { target.appendingPathExtension(blobExtension) }

    init(of destination: URL) {
        file = destination.appendingPathExtension("download")
        note = file.appendingPathExtension("note")
    }

    /// Une réponse qui interdit la garde (`no-store`, `no-cache`) n'a pas de suite à demander.
    static func validator(of response: HTTPURLResponse) -> String? {
        guard MediaCacheDirective(response: response) == .persist else { return nil }
        return ProgressiveResumeLaw.validator(of: response)
    }

    /// Où reprendre, ou `nil`. Un début déjà entier redemande son dernier octet :
    /// le serveur confirme que la pièce existe encore.
    func resume(within maxBytes: Int) -> Resume? {
        let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
        guard let bytes = (attributes?[.size] as? NSNumber)?.intValue,
              let validator = try? String(contentsOf: note, encoding: .utf8) else { return nil }
        let offset = min(bytes, maxBytes - 1)
        return offset > 0 ? Resume(offset: offset, validator: validator) : nil
    }

    /// Ouvre le fichier à `start`. Reparti de zéro, sa note s'écrit en DERNIER :
    /// jamais un début sous le validateur d'une autre version.
    func open(at start: Int, validator: String?) throws -> (handle: FileHandle, isKept: Bool) {
        if start == 0 || validator == nil { try? FileManager.default.removeItem(at: note) }
        if start == 0 {
            try? FileManager.default.removeItem(at: file)
            guard FileManager.default.createFile(atPath: file.path, contents: nil, attributes: Self.protection) else {
                throw URLError(.cannotCreateFile)
            }
        }
        let handle = try FileHandle(forWritingTo: file)
        try handle.truncate(atOffset: UInt64(start))
        guard let validator else { return (handle, false) }
        if start == 0 {
            let written = FileManager.default.createFile(atPath: note.path, contents: Data(validator.utf8), attributes: Self.protection)
            return (handle, written)
        }
        return (handle, true)
    }

    func forget() {
        try? FileManager.default.removeItem(at: note)
        try? FileManager.default.removeItem(at: file)
    }

    static func sweep(_ files: [URL], now: Date = Date()) {
        files.filter { [blobExtension, "download", "note"].contains($0.pathExtension) }.forEach { file in
            let written = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
            guard let written, now.timeIntervalSince(written) > retention else { return }
            try? FileManager.default.removeItem(at: file)
        }
    }

    private static let protection: [FileAttributeKey: any Sendable] = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
}
