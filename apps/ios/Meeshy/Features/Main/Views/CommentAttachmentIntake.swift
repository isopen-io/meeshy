import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

// **CE QUI ENTRE DANS LA ZONE D'UN COMMENTAIRE** (#9736, #9697).
//
// Trois hôtes (feuille du fil et des réels, détail d'un post, story) posaient
// leurs pièces chacun à sa façon : l'un ajoutait, l'autre remplaçait, aucun ne
// plafonnait, et tous n'envoyaient que la première. Une seule entrée
// désormais : ce qui n'est pas un média de commentaire est refusé à la pose,
// le plafond est celui du serveur, et une pièce apparaît AVANT que son fichier
// soit lu.

// ============================================================================
// MARK: - CommentAttachmentLimit
// ============================================================================

/// Le plafond de la zone, sans état. Générique : il ne lit rien des pièces.
nonisolated enum CommentAttachmentLimit {

    nonisolated struct Outcome<Piece> {
        /// La zone après la pose.
        let staged: [Piece]
        /// Ce qui est entré.
        let accepted: [Piece]
        /// Ce qui a quitté la zone pour laisser la place (zone à une pièce).
        let evicted: [Piece]
        /// Ce qui n'est pas entré, faute de place.
        let refused: [Piece]
    }

    /// Une zone à UNE pièce la remplace par la dernière venue ; une zone à
    /// plusieurs se remplit dans l'ordre, puis refuse.
    static func admitting<Piece>(_ incoming: [Piece], into staged: [Piece], limit: Int) -> Outcome<Piece> {
        guard !incoming.isEmpty else {
            return Outcome(staged: staged, accepted: [], evicted: [], refused: [])
        }
        guard limit > 1 else {
            let last = Array(incoming.suffix(1))
            return Outcome(staged: last, accepted: last, evicted: staged, refused: Array(incoming.dropLast()))
        }
        let room = max(0, limit - staged.count)
        let accepted = Array(incoming.prefix(room))
        return Outcome(staged: staged + accepted, accepted: accepted, evicted: [],
                       refused: Array(incoming.dropFirst(room)))
    }
}

// ============================================================================
// MARK: - CommentLibraryLink
// ============================================================================

/// Le lien grille ↔ zone d'un composeur de commentaire (#9697) — la même
/// carte `pièce → asset` que le message (`ConversationComposerState`), lue par
/// la même règle (`RecentMediaAttachmentLink`).
nonisolated struct CommentLibraryLink: Equatable {
    private(set) var links: [String: String] = [:]
    /// Les assets JOINTS que le sélecteur système a reçus cochés à son
    /// ouverture : ceux qui n'en reviennent pas ont été décochés.
    var pickerPreselection: [String] = []

    func attachedAssetIds(liveAttachmentIds: [String]) -> [String] {
        RecentMediaAttachmentLink.attachedAssetIds(links: links, liveAttachmentIds: liveAttachmentIds)
    }

    func pieceIds(ofAsset assetId: String) -> [String] { links.filter { $0.value == assetId }.map(\.key) }

    mutating func link(_ assetId: String, to attachmentId: String, liveAttachmentIds: [String]) {
        links = RecentMediaAttachmentLink.linking(assetId, to: attachmentId, in: links,
                                                  liveAttachmentIds: liveAttachmentIds)
    }

    /// Les pièces que le sélecteur vient de décocher.
    func deselected(returned: [String?], liveAttachmentIds: [String]) -> [String] {
        RecentMediaAttachmentLink.deselectedAttachmentIds(
            links: links, liveAttachmentIds: liveAttachmentIds,
            preselected: pickerPreselection, returned: returned)
    }
}

// ============================================================================
// MARK: - CommentPieceSource
// ============================================================================

/// Une pièce choisie, avant toute lecture (#26812) : la tuile qui paraît
/// aussitôt, et comment lire le reste.
struct CommentPieceSource {
    let piece: ComposerAttachment
    /// La vignette que la source tient déjà ; `nil`, elle paraîtra avec le fichier.
    var preview: @MainActor () async -> UIImage? = { nil }
    /// Ce que la source laisse derrière elle quand la zone n'a pas de place.
    var discard: @MainActor () -> Void = {}
    /// Le fichier de la pièce ; `nil`, elle quitte la zone et son nom se dit.
    let read: @MainActor (_ received: @escaping PickedMedia.Received) async -> (url: URL, size: Int)?
}

extension CommentPieceSource {
    /// Une source dont la lecture ne se mesure pas : l'anneau tourne.
    init(piece: ComposerAttachment, preview: @escaping @MainActor () async -> UIImage? = { nil },
         discard: @escaping @MainActor () -> Void = {},
         read: @escaping @MainActor () async -> (url: URL, size: Int)?) {
        self.init(piece: piece, preview: preview, discard: discard, read: { _ in await read() })
    }
}

// ============================================================================
// MARK: - CommentAttachmentIntake
// ============================================================================

enum CommentAttachmentIntake {

    /// La pièce telle qu'un commentaire la porte — `nil` quand il ne peut pas
    /// la porter. Un fichier importé qui EST un média prend son type : un
    /// `.m4a` choisi dans Fichiers part comme un son, plus comme un document
    /// que l'envoi abandonnait sans le dire.
    static func normalized(_ attachment: ComposerAttachment) -> ComposerAttachment? {
        switch attachment.type {
        case .image, .video, .voice:
            return attachment
        case .location:
            return nil
        case .file:
            guard let url = attachment.url, let type = mediaType(of: url) else { return nil }
            return ComposerAttachment(id: attachment.id, type: type, name: attachment.name, url: url,
                                      size: attachment.size, duration: attachment.duration,
                                      thumbnailColor: attachment.thumbnailColor)
        }
    }

    /// Ce que la porte Fichier d'un commentaire propose : ce qu'il PORTE, rien
    /// d'autre. Un PDF choisi puis refusé par la zone était un geste sans effet.
    static let pickableContentTypes: [UTType] = [.image, .movie, .audio]

    static func mediaType(of url: URL) -> ComposerAttachmentType? {
        guard let type = UTType(filenameExtension: url.pathExtension) else { return nil }
        if type.conforms(to: .image) { return .image }
        if type.conforms(to: .audio) { return .voice }
        if type.conforms(to: .movie) || type.conforms(to: .video) { return .video }
        return nil
    }

    /// Une pièce posée dont le fichier n'est pas encore lu.
    static func isLoading(_ attachment: ComposerAttachment) -> Bool {
        attachment.url == nil
    }

    /// Ce qui reste dans la zone après un envoi : les pièces encore en
    /// lecture attendent le commentaire suivant plutôt que de se perdre.
    static func stillLoading(_ staged: [ComposerAttachment]) -> [ComposerAttachment] {
        staged.filter(isLoading)
    }

    /// La zone une fois le fichier d'une pièce lu — `nil` quand la pièce l'a
    /// quittée entre-temps (retirée, envoyée) : le fichier est alors orphelin.
    static func filling(_ staged: [ComposerAttachment], id: String, url: URL, size: Int?) -> [ComposerAttachment]? {
        guard let index = staged.firstIndex(where: { $0.id == id }) else { return nil }
        var piece = staged[index]
        piece.url = url
        piece.size = size
        piece.preparation = nil
        var zone = staged
        zone[index] = piece
        return zone
    }

    /// Verse des pièces dans la zone et rend celles qui y sont entrées. Ce qui
    /// n'entre pas perd son fichier temporaire.
    @discardableResult
    static func admit(_ incoming: [ComposerAttachment], into staged: inout [ComposerAttachment],
                      limit: Int = MAX_POST_MEDIA) -> [ComposerAttachment] {
        let candidates = incoming.map { (source: $0, media: normalized($0)) }
        let foreign = candidates.filter { $0.media == nil }.map { $0.source }
        let outcome = CommentAttachmentLimit.admitting(candidates.compactMap { $0.media }, into: staged, limit: limit)
        discard(foreign + outcome.evicted + outcome.refused)
        if !foreign.isEmpty { ComposerIngestFeedback.showFailure(names: foreign.map(\.name)) }
        guard !outcome.accepted.isEmpty else { return [] }
        let zone = outcome.staged
        withAnimation(MeeshyMotion.animation(.morph, reduce: false)) { staged = zone }
        return outcome.accepted
    }

    /// Retire des pièces de la zone, fichiers compris.
    static func remove(ids: [String], from staged: inout [ComposerAttachment]) {
        let gone = Set(ids)
        guard !gone.isEmpty else { return }
        discard(staged.filter { gone.contains($0.id) })
        let zone = staged.filter { !gone.contains($0.id) }
        withAnimation(MeeshyMotion.animation(.morph, reduce: false)) { staged = zone }
    }

    /// **L'unique chemin d'une pièce choisie** (#26812) : sa tuile paraît
    /// AUSSITÔT, puis les fichiers se préparent, plusieurs de front. Rend les
    /// pièces entrées dans la zone.
    @discardableResult
    static func prepare(_ sources: [CommentPieceSource], into attachments: Binding<[ComposerAttachment]>,
                        limit: Int = MAX_POST_MEDIA) -> [ComposerAttachment] {
        let entered = admit(sources.map(\.piece), into: &attachments.wrappedValue, limit: limit)
        let ids = Set(entered.map(\.id))
        sources.filter { !ids.contains($0.piece.id) }.forEach { $0.discard() }
        let kept = sources.filter { ids.contains($0.piece.id) }
        Task { @MainActor in
            await BoundedParallel.forEach(kept) { await fill($0, in: attachments) }
        }
        return entered
    }

    private static func fill(_ source: CommentPieceSource, in attachments: Binding<[ComposerAttachment]>) async {
        let id = source.piece.id
        guard attachments.wrappedValue.contains(where: { $0.id == id }) else { return source.discard() }
        Task { @MainActor in
            guard let image = await source.preview(),
                  let index = attachments.wrappedValue.firstIndex(where: { $0.id == id }) else { return }
            attachments.wrappedValue[index].preview = image
        }
        settle(source.piece, with: await source.read { advance(id, to: $0, in: attachments) }, in: attachments)
    }

    /// Ce qu'iCloud a déjà remis de la pièce (#26814) ; l'anneau ne recule pas.
    static func advance(_ id: String, to received: Double, in attachments: Binding<[ComposerAttachment]>) {
        guard let index = attachments.wrappedValue.firstIndex(where: { $0.id == id }),
              let preparation = attachments.wrappedValue[index].preparation,
              received > preparation.fraction ?? 0 else { return }
        attachments.wrappedValue[index].preparation?.fraction = received
    }

    // MARK: - Photothèque

    /// Les éléments du sélecteur système entrent AUSSITÔT dans la zone, en
    /// lecture ; chacun se remplit quand son fichier est écrit. `linked`
    /// reçoit, à la pose, l'asset et la pièce de chaque élément identifié.
    static func stage(_ items: [PhotosPickerItem], into attachments: Binding<[ComposerAttachment]>,
                      limit: Int = MAX_POST_MEDIA, linked: (_ assetId: String, _ attachmentId: String) -> Void = { _, _ in }) {
        let sources = items.map(source(of:))
        let entered = Set(prepare(sources, into: attachments, limit: limit).map(\.id))
        for (item, source) in zip(items, sources) where entered.contains(source.piece.id) {
            if let assetId = item.itemIdentifier { linked(assetId, source.piece.id) }
        }
    }

    private static func source(of item: PhotosPickerItem) -> CommentPieceSource {
        let isVideo = isVideo(item)
        return CommentPieceSource(
            piece: placeholder(isVideo: isVideo),
            preview: { await ComposerSceneIntakePreview.tile(of: item) },
            read: { received in
                isVideo ? await stagedVideo(item, received: received)
                    : await writeImage(try? await PickedMedia.loadImageData(item, received: received))
            })
    }

    // MARK: - Fichiers

    /// Les fichiers choisis entrent AUSSITÔT dans la zone ; leur copie, hors du
    /// fil principal, les remplit. Ce qu'un commentaire ne porte pas est refusé.
    static func stage(files urls: [URL], into attachments: Binding<[ComposerAttachment]>, limit: Int = MAX_POST_MEDIA) {
        prepare(urls.map { url in
            CommentPieceSource(piece: placeholder(type: mediaType(of: url) ?? .file, name: url.lastPathComponent),
                               read: { await CommentComposerStaging.copied(url) })
        }, into: attachments, limit: limit)
    }

    /// Le résultat de la scène (« Éditer » sur un média récent), ou un média de la Galerie
    /// d'un hôte non lié (la réponse à une story, #23056), rejoint la zone : une pièce neuve, sans asset.
    @discardableResult
    static func ingest(_ pick: RecentMediaPick, into attachments: Binding<[ComposerAttachment]>,
                       limit: Int = MAX_POST_MEDIA) -> [ComposerAttachment] {
        switch pick {
        case .image(let image):
            return prepare([CommentPieceSource(
                piece: placeholder(isVideo: false),
                preview: { await ComposerSceneIntakePreview.tile(of: image) },
                read: { await writeImage(await jpeg(of: image)) })], into: attachments, limit: limit)
        case .video(let url):
            return admit([video(at: url)], into: &attachments.wrappedValue, limit: limit)
        }
    }

    @concurrent
    nonisolated private static func jpeg(of image: UIImage) async -> Data? {
        image.jpegData(compressionQuality: 0.9)
    }

    /// Un média de la grille entre dans la zone LIÉ à son asset : sa tuile se
    /// marque, et ne se reprend pas tant que la pièce y reste.
    static func stageLinked(_ asset: RecentMediaAsset, into attachments: Binding<[ComposerAttachment]>,
                            library: inout CommentLibraryLink) {
        guard !library.attachedAssetIds(liveAttachmentIds: attachments.wrappedValue.map(\.id)).contains(asset.assetId) else {
            if case .video(let url) = asset.payload { try? FileManager.default.removeItem(at: url) }
            return
        }
        guard let piece = stage(asset, into: attachments) else { return }
        library.link(asset.assetId, to: piece.id, liveAttachmentIds: attachments.wrappedValue.map(\.id))
    }

    /// Un média de la grille entre dans la zone avec son identifiant (#9697).
    /// Rend la pièce posée, ou `nil` quand la zone l'a refusée.
    @discardableResult
    static func stage(_ asset: RecentMediaAsset, into attachments: Binding<[ComposerAttachment]>,
                      limit: Int = MAX_POST_MEDIA) -> ComposerAttachment? {
        switch asset.payload {
        case .video(let url):
            return admit([video(at: url)], into: &attachments.wrappedValue, limit: limit).first
        case .imageData(let data):
            return prepare([CommentPieceSource(
                piece: placeholder(isVideo: false),
                preview: { await ComposerSceneIntakePreview.tile(of: data) },
                read: { await writeImage(data) })], into: attachments, limit: limit).first
        }
    }

    /// La prise du viseur rejoint la zone (#9736) : une vidéo par son fichier,
    /// une photo dès la prise, son fichier écrit ensuite. La photo part avec
    /// les OCTETS de la prise (OPUS-18, `CommentCapturePhoto`), jamais une
    /// `UIImage` ré-encodée qui perdait date, appareil, HDR et HEIC.
    static func stage(capture: CameraResult, into attachments: Binding<[ComposerAttachment]>,
                      limit: Int = MAX_POST_MEDIA) {
        switch capture {
        case .video(let url):
            admit([video(at: url)], into: &attachments.wrappedValue, limit: limit)
        case .photo(let image, let data):
            guard let take = CommentCapturePhoto.takeBytes(image: image, data: data) else { return }
            let policy = CommentCapturePhoto.sendingPolicy()
            prepare([CommentPieceSource(
                piece: placeholder(isVideo: false, stage: .compressing),
                preview: { await ComposerSceneIntakePreview.tile(of: image) },
                read: { await writeImage(await CommentCapturePhoto.outgoing(take, policy: policy)) })],
                    into: attachments, limit: limit)
        }
    }

    /// Le sticker choisi dans la feuille rejoint la zone comme une IMAGE du
    /// commentaire (#14335) : la pièce paraît au toucher, son fichier (le PNG
    /// du sticker, ou le fichier d'un pack) s'écrit ensuite.
    @discardableResult
    ///
    /// L'image SAIT ce qu'elle représente (#23513) : son descripteur part avec
    /// elle, et `CommentStickerWire` décide à l'envoi si l'image voyage. Un
    /// commentaire porte UN sticker : le nouveau remplace celui de la zone.
    static func stage(sticker choice: StickerSheetChoice, into attachments: Binding<[ComposerAttachment]>,
                      limit: Int = MAX_POST_MEDIA) -> ComposerAttachment? {
        remove(ids: attachments.wrappedValue.filter { $0.sticker != nil }.map(\.id), from: &attachments.wrappedValue)
        var staged = placeholder(isVideo: false)
        staged.sticker = CommentStickerPiece.descriptor(for: choice)
        return prepare([CommentPieceSource(
            piece: staged,
            read: { await writeImage(await CommentStickerPiece.imageData(for: choice)) })],
                       into: attachments, limit: limit).first
    }

    /// Une pièce sans fichier : sa tuile montre l'anneau de son étape.
    static func placeholder(isVideo: Bool, stage: AttachmentPreparationStage = .loading) -> ComposerAttachment {
        placeholder(type: isVideo ? .video : .image, name: MediaKindLabel.name(isVideo ? .video : .photo), stage: stage)
    }

    /// La place d'un fichier nommé. Un document reste un `.file`, que la zone
    /// refuse en le nommant.
    static func placeholder(type: ComposerAttachmentType, name: String,
                            stage: AttachmentPreparationStage = .loading) -> ComposerAttachment {
        var piece = type == .image
            ? ComposerAttachment.image(name: name)
            : ComposerAttachment(id: "\(type.rawValue)-\(UUID().uuidString)", type: type, name: name,
                                 thumbnailColor: MeeshyColors.tileCoralHex)
        piece.preparation = ComposerPiecePreparation(stage: stage)
        return piece
    }

    /// Une vidéo déjà posée dans notre `tmp` : prête.
    private static func video(at url: URL) -> ComposerAttachment {
        var piece = placeholder(isVideo: true)
        piece.url = url
        piece.preparation = nil
        return piece
    }

    private static func isVideo(_ item: PhotosPickerItem) -> Bool {
        item.supportedContentTypes.contains { $0.conforms(to: .movie) }
    }

    /// Une vidéo entre par son FICHIER (`PickedMedia`, #9870) : ses octets ne
    /// traversent pas la mémoire. La taille se lit sur le fichier posé.
    private static func stagedVideo(_ item: PhotosPickerItem,
                                    received: @escaping PickedMedia.Received) async -> (url: URL, size: Int)? {
        guard let url = try? await PickedMedia.loadVideoFile(item, received: received) else { return nil }
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
        return (url, size)
    }

    /// Écrit les octets d'une image dans un fichier temporaire, hors du fil
    /// principal. L'extension d'une image se lit dans ses OCTETS (#4925).
    private static func writeImage(_ data: Data?) async -> (url: URL, size: Int)? {
        guard let data else { return nil }
        let ext = await CommentComposerStaging.imageFileExtension(for: data)
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("comment_\(UUID().uuidString).\(ext)")
        let written = await Task.detached(priority: .userInitiated) {
            (try? data.write(to: url)) != nil
        }.value
        return written ? (url, data.count) : nil
    }

    /// Une pièce illisible quitte la zone en le DISANT, sauf si l'auteur l'a
    /// déjà retirée.
    private static func settle(_ piece: ComposerAttachment, with file: (url: URL, size: Int)?,
                               in attachments: Binding<[ComposerAttachment]>) {
        guard let file else {
            CommentSendTrace.log("préparation : échec, pièce retirée")
            guard attachments.wrappedValue.contains(where: { $0.id == piece.id }) else { return }
            remove(ids: [piece.id], from: &attachments.wrappedValue)
            return ComposerIngestFeedback.showFailure(names: [piece.name])
        }
        guard let zone = filling(attachments.wrappedValue, id: piece.id, url: file.url, size: file.size) else {
            CommentSendTrace.log("préparation : la pièce a quitté la zone, fichier jeté")
            try? FileManager.default.removeItem(at: file.url)
            return
        }
        attachments.wrappedValue = zone
        CommentSendTrace.log("préparation : pièce prête (\(file.size) octets)")
    }

    private static func discard(_ pieces: [ComposerAttachment]) {
        for url in pieces.compactMap(\.url) {
            try? FileManager.default.removeItem(at: url)
        }
    }
}

// ============================================================================
// MARK: - CommentCapturePhoto
// ============================================================================

/// **La photo du viseur, telle qu'un commentaire l'écrit** (OPUS-18, #4080).
///
/// Le message et le composeur gardent les octets de la prise
/// (`ComposerCapturePayload`) ; le commentaire les jetait pour ré-encoder
/// l'`UIImage` en JPEG 0,9 : date, appareil, HDR et HEIC perdus, une
/// compression de plus. Désormais : les octets de la prise, un JPEG redressé
/// seulement quand la source n'en rend pas.
///
/// Ce qui part suit la loi d'envoi unique (`OutgoingImagePreparer`, comme une
/// photo de la photothèque dans le message) : le lieu de la prise est retiré
/// ou arrondi selon le réglage (décision OPUS-13), un HEIC devient le JPEG de
/// compatibilité d'un commentaire en gardant ses métadonnées, et un JPEG coûte
/// au plus une génération d'encodage.
nonisolated enum CommentCapturePhoto {

    /// Les octets que la prise a rendus, tels quels ; le repli JPEG redressé
    /// n'existe que pour une source sans octets. `nil` si même le repli échoue.
    static func takeBytes(image: UIImage, data: Data?) -> Data? {
        ComposerCapturePayload.bytes(original: data, fallback: image).0
    }

    /// La politique d'envoi d'une photo de commentaire : celle des
    /// publications, lieu compris (`LocationSharingPreferences`, OPUS-13).
    @MainActor
    static func sendingPolicy() -> OutgoingImagePolicy {
        MediaContext.feedPost.storedOutgoingImagePolicy()
    }

    /// Les octets qui partent. `nil` : la photo ne peut pas partir sans un lieu
    /// que l'utilisateur n'a pas choisi de partager — la pièce quitte la zone.
    static func outgoing(_ take: Data, policy: OutgoingImagePolicy,
                         compressor: MediaCompressor = .shared) async -> Data? {
        await compressor.compressImageData(take, policy: policy)?.data
    }
}

// ============================================================================
// MARK: - CommentSendGate
// ============================================================================

/// **Envoyer, ou garder** (#9743) — décidé AVANT de toucher au composeur.
/// Jamais « vider puis abandonner » : tant qu'une pièce de la zone n'a pas
/// son fichier, rien ne part et rien ne se vide.
enum CommentSendGate {
    enum Decision: Equatable {
        /// Tout est prêt : le commentaire part avec ces pièces.
        case send(pieceIds: [String])
        /// Une pièce se prépare encore : le composeur reste intact.
        case keepWhilePreparing(loading: Int)
        /// Rien à envoyer.
        case nothing
    }

    static func decide(text: String, zone: [ComposerAttachment], hasPlace: Bool) -> Decision {
        let loading = zone.filter { $0.url == nil }
        if !loading.isEmpty { return .keepWhilePreparing(loading: loading.count) }
        let hasText = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        guard hasText || !zone.isEmpty || hasPlace else { return .nothing }
        return .send(pieceIds: zone.map(\.id))
    }
}

// ============================================================================
// MARK: - CommentAttachmentThumbnail
// ============================================================================

/// La vignette d'une pièce de commentaire, lue dans son fichier local.
enum CommentAttachmentThumbnail {
    static let maxPixelSize: CGFloat = 200

    static func load(type: ComposerAttachmentType, url: URL?) async -> UIImage? {
        guard let url else { return nil }
        switch type {
        case .image:
            return await SOTAImageThumbnail.thumbnailAsync(from: url, maxPixelSize: maxPixelSize)
        case .video:
            return await AttachmentPreparationService.generateVideoThumbnail(url: url, maxDimension: maxPixelSize)
        case .voice, .file, .location:
            return nil
        }
    }
}

// ============================================================================
// MARK: - CommentStickerPiece
// ============================================================================

/// **Ce qu'un sticker devient dans un commentaire** (#14335) : les octets de
/// l'image qui part, rendus par le MÊME moteur que la conversation
/// (`ConversationStickerRendering`, `MeeStickerCatalog`, `StickerPackItemImages`).
/// Un commentaire ne porte pas de descripteur de sticker : ce qui part est
/// l'image que tout lecteur voit. PNG, pour garder la transparence ; un pack
/// part avec son fichier d'origine, animé compris.
enum CommentStickerPiece {

    static func imageData(for choice: StickerSheetChoice) async -> Data? {
        if case .packItem(_, let item) = choice {
            return await StickerPackItemImages.load(item)?.data
        }
        if case .reference(let pick) = choice {
            return await referenceImage(pick.reference)?.pngData()
        }
        return still(choice)?.pngData()
    }

    /// L'image fixe d'une référence posée dans la zone (#23744), lue comme la scène la lit ; à défaut, son glyphe.
    private static func referenceImage(_ reference: StickerReference) async -> UIImage? {
        let prism = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
        if let still = await StickerRefStill.image(for: reference, prism: prism) { return UIImage(cgImage: still) }
        let glyph = StorySticker.fallbackEmoji(for: reference)
        return ConversationStickerRendering.emojiImage(glyph.isEmpty ? StorySticker.imageFallbackEmoji : glyph)
    }

    private static func still(_ choice: StickerSheetChoice) -> UIImage? {
        switch choice {
        case .emoji(let emoji):
            return ConversationStickerRendering.emojiImage(emoji)
        case .library(let item):
            return item.thumbnail
        case .template(let gabarit, let slots):
            return ConversationStickerRendering.templateImage(templateID: gabarit.id, slots: slots)
                ?? ConversationStickerRendering.emojiImage(gabarit.fallbackEmoji)
        case .locationTemplate(let lieu, let gabarit):
            return ConversationStickerRendering.templateImage(
                templateID: gabarit.id, slots: ConversationStickerRendering.locationSlots(for: lieu))
                ?? ConversationStickerRendering.emojiImage(gabarit.fallbackEmoji)
        case .mee(let mee):
            return MeeStickerCatalog.stillImage(mee) ?? ConversationStickerRendering.emojiImage(mee.emoji)
        case .instant(let instant, let slots, _):
            return instant.stillImage(slots: slots) ?? ConversationStickerRendering.emojiImage(instant.emoji)
        case .vivant(let vivant, let slots):
            return vivant.stillImage(slots: slots) ?? ConversationStickerRendering.emojiImage(vivant.emoji)
        case .packItem, .reference, .mention:
            return nil
        case .catalogue(let pick):
            return pick.image
        }
    }
}
