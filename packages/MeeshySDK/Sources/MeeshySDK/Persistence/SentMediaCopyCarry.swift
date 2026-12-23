import Foundation

/// **La copie locale suit la pièce quand son adresse change** (#9839, #25229).
///
/// Une pièce que j'ai envoyée change d'adresse deux fois : du fichier local à
/// la clé que rend le téléversement, puis à la clé que la passerelle lui donne
/// en scellant le fichier. L'identité du cache (`MediaCacheIdentity`) absorbe
/// l'heure de la signature, pas ces deux changements : ici, la copie est
/// reportée sous la nouvelle adresse AVANT que la ligne ne la montre.
struct SentMediaCopyCarry: Sendable {

    /// Le rayon du cache où la surface qui affiche la pièce la cherche.
    enum Shelf: Equatable, Sendable {
        case audio, image, video, document
        case poster
    }

    struct Move: Equatable, Sendable {
        let shelf: Shelf
        let from: String
        let to: String
    }

    let moves: [Move]

    init(from previous: [MeeshyMessageAttachment], to served: [MeeshyMessageAttachment], messageFlags: UInt32) {
        self.init(pairs: served.compactMap { piece in
            Self.counterpart(of: piece, in: previous, served: served).map { ($0, piece) }
        }, messageFlags: messageFlags)
    }

    private static func moves(
        from source: MeeshyMessageAttachment, to piece: MeeshyMessageAttachment, messageFlags: UInt32
    ) -> [Move] {
        guard !piece.fileUrl.isEmpty, !piece.fileUrl.hasPrefix("file://"), !piece.isEncrypted, !source.fileUrl.isEmpty,
              MediaCopyRetention.keepsCopy(of: piece, messageFlags: messageFlags),
              MediaCopyRetention.keepsCopy(of: source, messageFlags: messageFlags),
              let shelf = shelf(for: piece.type),
              !MediaCacheIdentity.sameFile(source.fileUrl, piece.fileUrl) else { return [] }
        let move = Move(shelf: shelf, from: source.fileUrl, to: piece.fileUrl)
        guard shelf == .video else { return [move] }
        return [move] + posterMoves(from: source, to: piece)
    }

    /// L'affiche d'une vidéo est rangée sous l'adresse de la vidéo : elle la suit,
    /// sinon la bulle la redemande au réseau (#25459). La vignette servie est la
    /// même image, lue dans le rayon des images.
    private static func posterMoves(from source: MeeshyMessageAttachment, to piece: MeeshyMessageAttachment) -> [Move] {
        let poster = posterKey(of: piece.fileUrl)
        let carried = Move(shelf: .poster, from: posterKey(of: source.fileUrl), to: poster)
        guard let local = source.thumbnailUrl, local.hasPrefix("file://") else { return [carried] }
        let served = [piece.thumbnailUrl].compactMap { $0 }.filter { !$0.isEmpty && !$0.hasPrefix("file://") }
        return [Move(shelf: .poster, from: local, to: poster), carried]
            + served.map { Move(shelf: .image, from: local, to: $0) }
    }

    private static func posterKey(of videoAddress: String) -> String {
        "thumb:" + cacheKey(videoAddress)
    }

    /// Les pièces dont la correspondance est déjà connue.
    init(pairs: [(previous: MeeshyMessageAttachment, served: MeeshyMessageAttachment)], messageFlags: UInt32) {
        moves = pairs.flatMap { Self.moves(from: $0.previous, to: $0.served, messageFlags: messageFlags) }
    }

    init(previousJson: Data, servedJson: Data, messageFlags: UInt32) {
        let decoder = JSONDecoder()
        self.init(
            from: decoder.decodeOrLog([MeeshyMessageAttachment].self, from: previousJson, field: "attachmentsJson(old)") ?? [],
            to: decoder.decodeOrLog([MeeshyMessageAttachment].self, from: servedJson, field: "attachmentsJson(new)") ?? [],
            messageFlags: messageFlags
        )
    }

    /// La pièce d'avant qui est la même que `piece` : par identifiant, puis par
    /// nom et type, puis par type quand il est seul. Un doute ne se tranche pas
    /// par la position : deux photos téléversées en parallèle peuvent revenir
    /// dans l'autre ordre, et l'une prendrait l'image de l'autre.
    static func counterpart(
        of piece: MeeshyMessageAttachment,
        in previous: [MeeshyMessageAttachment],
        served: [MeeshyMessageAttachment]
    ) -> MeeshyMessageAttachment? {
        if let same = previous.first(where: { $0.id == piece.id }) { return same }
        let servedIds = Set(served.map(\.id))
        let candidates = previous.filter { $0.type == piece.type && !servedIds.contains($0.id) }
        let named = candidates.filter { $0.originalName == piece.originalName && $0.mimeType == piece.mimeType }
        if named.count == 1 { return named[0] }
        let weighed = named.filter { $0.fileSize == piece.fileSize }
        if weighed.count == 1 { return weighed[0] }
        guard candidates.count == 1, served.filter({ $0.type == piece.type }).count == 1 else { return nil }
        return candidates[0]
    }

    /// Copie, jamais un déplacement : la bulle affichée et la file d'envoi
    /// lisent encore la source, et une copie APFS ne coûte pas d'octets.
    func perform() async {
        for move in moves {
            let store = Self.store(for: move.shelf)
            let (from, to) = (Self.cacheKey(move.from), Self.cacheKey(move.to))
            if let source = Self.localCopy(of: move.from, in: store, key: from) {
                await store.seed(copyingLocalFile: source, for: to)
            }
            if move.shelf == .image || move.shelf == .poster, let shown = DiskCacheStore.cachedImage(for: from) {
                DiskCacheStore.cacheImageForPreview(shown, key: to)
            }
        }
    }

    private static func cacheKey(_ address: String) -> String {
        guard !address.hasPrefix("thumb:") else { return address }
        return MeeshyConfig.resolveMediaURL(address)?.absoluteString ?? address
    }

    private static func localCopy(of address: String, in store: DiskCacheStore, key: String) -> URL? {
        if let file = URL(string: address), file.isFileURL, FileManager.default.fileExists(atPath: file.path) { return file }
        return store.cachedFileURL(for: key)
    }

    private static func shelf(for type: MeeshyMessageAttachment.AttachmentType) -> Shelf? {
        switch type {
        case .audio: .audio
        case .image: .image
        case .video: .video
        case .file: .document
        case .location: nil
        }
    }

    private static func store(for shelf: Shelf) -> DiskCacheStore {
        switch shelf {
        case .audio: CacheCoordinator.shared.audio
        case .image: CacheCoordinator.shared.images
        case .video: CacheCoordinator.shared.video
        case .document: CacheCoordinator.shared.documents
        case .poster: CacheCoordinator.shared.thumbnails
        }
    }
}
