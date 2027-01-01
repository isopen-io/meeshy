import Foundation
import MeeshySDK
import MeeshyUI
import os

private let mediaSaveLog = MeeshyLog.logger(.mediaSave)

// MARK: - Coordinator

/// Orchestrateur UNIQUE du flux « Enregistrer en local » : chaque point
/// d'entrée (image, son, vidéo, document) passe par `requestSave` → la même
/// sheet de destinations → `pick`. Remplace les 4 chemins hétérogènes
/// historiques (Photos silencieux / Documents invisible / ShareLink).
@MainActor
final class MediaSaveCoordinator: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    enum Outcome: Equatable {
        case saved(MediaSaveDestination)
        /// Le média est déjà dans l'album Meeshy : rien n'a été écrit (#10370).
        case alreadyInPhotoLibrary
        case failed(String)
    }

    /// Non-nil quand la sheet de choix de destination doit s'afficher.
    @Published var pendingRequest: MediaSaveRequest?
    /// Non-nil quand le picker d'export Fichiers doit s'afficher (copie stagée).
    @Published var exportURL: URL?
    /// Non-nil quand la share sheet doit s'afficher (copie stagée).
    @Published var shareURL: URL?
    @Published private(set) var isProcessing = false
    @Published private(set) var lastOutcome: Outcome?
    /// Non-nil quand la feuille « Ajouter au Kernel » doit s'afficher (#22453) :
    /// les médias, résolus par le MÊME résolveur qu'« Enregistrer », en mémoire.
    @Published var kernelBatch: KernelKeepBatch?
    @Published var alreadyInPhone: AlreadyInPhoneNotice?
    var kernelIncoming: KernelIncoming? { kernelBatch?.items.first }

    /// **Le portillon de sortie de l'hôte qui possède ce coordinateur** (#9573).
    ///
    /// FERMÉ tant qu'il n'est pas posé : `nil` refuse toute requête — ni feuille
    /// de destinations, ni Photos, ni Fichiers, ni partage. La garde vit ICI,
    /// dans le gestionnaire, pas seulement dans le bouton de l'hôte.
    ///
    /// - Une visionneuse de conversation y pose le portillon de son
    ///   environnement, dérivé du message qui porte la pièce.
    /// - Le menu d'un message y pose celui du message (`MessageExitTransport`).
    /// - Un hôte de PUBLICATION (post, réel) le crée ouvert, et le dit :
    ///   `MediaSaveCoordinator(exitGate: .open)`.
    var exitGate: ContentExitGate?

    /// La pièce de cette requête peut-elle partir par ce coordinateur ?
    func mayLeave(_ attachmentId: String?) -> Bool {
        exitGate?.mayLeave(attachmentId) ?? false
    }

    /// Requête en cours de traitement (après le choix de destination) —
    /// portée jusqu'à la complétion différée de l'export Fichiers pour le
    /// report « downloaded ».
    private(set) var activeRequest: MediaSaveRequest?

    private let resolver: MediaSaveSourceResolving
    private let photoSaver: PhotoLibrarySaving
    private let downloadReporter: MediaSaveDownloadReporting
    private let branding: MediaSaveBranding
    private let origins: GalleryOriginLinking
    private let originProbe: GalleryOriginProbing
    /// `true` : le lot part au Kernel sans code, aucune feuille ne s'ouvre.
    private let keepsWithoutCode: @MainActor (KernelKeepBatch) async -> Bool
    /// Le compte actif : lu au GESTE, avant tout rendu ou téléchargement, et porté par le lot.
    private let account: @MainActor () -> String?

    init(exitGate: ContentExitGate? = nil,
         resolver: MediaSaveSourceResolving = AttachmentMediaSaveResolver(),
         photoSaver: PhotoLibrarySaving = PhotoLibraryManagerAdapter(),
         downloadReporter: MediaSaveDownloadReporting = AttachmentStatusDownloadReporter(),
         branding: MediaSaveBranding = MeeshyMediaSaveBranding(),
         origins: GalleryOriginLinking? = nil,
         originProbe: GalleryOriginProbing = PhotosOriginAssetProbe(),
         keepsWithoutCode: @escaping @MainActor (KernelKeepBatch) async -> Bool = { await KernelBackgroundKeep.shared.takes($0) },
         account: @escaping @MainActor () -> String? = { AuthManager.shared.activeAccountId }) {
        self.exitGate = exitGate
        self.resolver = resolver
        self.photoSaver = photoSaver
        self.downloadReporter = downloadReporter
        self.branding = branding
        self.origins = origins ?? SentMediaOriginLedger.shared
        self.originProbe = originProbe
        self.keepsWithoutCode = keepsWithoutCode
        self.account = account
    }

    /// Le passage obligé de tout lot vers le Kernel : sans code quand la porte le permet, sinon la feuille. Le compte
    /// a changé depuis le geste, ou n'est pas connu : le lot s'oublie, sans un mot au suivant.
    private func routeKernelBatch(_ batch: KernelKeepBatch) async {
        guard isStillMine(batch), await !keepsWithoutCode(batch), isStillMine(batch) else { return }
        kernelBatch = batch
    }

    private func isStillMine(_ batch: KernelKeepBatch) -> Bool {
        guard let owner = batch.owner, isUnder(owner) else {
            batch.message?.draft.discard()
            return false
        }
        return true
    }

    /// `owner` est-il encore le compte de l'app ?
    func isUnder(_ owner: String) -> Bool { account() == owner }

    func requestSave(_ request: MediaSaveRequest) {
        guard mayLeave(request.attachmentId) else { return }
        lastOutcome = nil
        alreadyInPhone = nil
        activeRequest = nil
        pendingRequest = request
    }

    /// **« Enregistrer » d'une image ou d'une vidéo : directement dans l'album
    /// Meeshy, sans demander où** (#8307). Les
    /// documents et l'audio gardent le choix de destination (Fichiers, partage).
    func save(_ request: MediaSaveRequest) {
        guard mayLeave(request.attachmentId) else { return }
        guard Self.savesStraightToAlbum(request.kind) else { return requestSave(request) }
        lastOutcome = nil
        alreadyInPhone = nil
        activeRequest = nil
        pendingRequest = nil
        Task { await pick(.photoLibrary, request: request) }
    }

    /// Plusieurs pièces dans la galerie, l'une après l'autre ; la première refusée arrête la suite, et se dit. « Déjà dans
    /// le téléphone » attend la fin du lot : la copie qu'on y demande ne lit pas pendant que les autres s'écrivent.
    func saveInTurn(_ requests: [MediaSaveRequest]) async {
        lastOutcome = nil
        alreadyInPhone = nil
        var known: AlreadyInPhoneNotice?
        for request in requests {
            await pick(.photoLibrary, request: request)
            if case .failed = lastOutcome { return }
            known = known ?? alreadyInPhone
            alreadyInPhone = nil
        }
        alreadyInPhone = known
    }

    /// Rend la main quand plus aucun fichier n'est en cours de lecture.
    func processingEnds() async {
        for await busy in $isProcessing.values where !busy { return }
    }

    func saveCopy(_ notice: AlreadyInPhoneNotice) async {
        alreadyInPhone = nil
        lastOutcome = nil
        await pick(.photoLibrary, request: notice.request, intent: .explicitCopy)
    }

    func dismissAlreadyInPhone() {
        alreadyInPhone = nil
    }

    /// **« Ajouter au Kernel »** (#22453) — même portillon, même résolveur
    /// qu'« Enregistrer ». Le fichier est PROJETÉ en mémoire (jamais copié), la
    /// feuille le scelle part par part ; au-delà de ce qu'accepte la passerelle,
    /// le refus se dit avant toute lecture. Le temporaire que le résolveur a posé
    /// lui-même ne reste pas en clair dans `tmp` ; un fichier du cache, si.
    /// Venue d'une conversation, c'est la pièce d'un message, qui part sans lui : la feuille le dit (#26551).
    func keepInKernel(_ request: MediaSaveRequest, source: KernelKeepSource) async {
        await keepInKernel([request], source: source, pieceOnly: source == .conversation)
    }

    /// Plusieurs médias d'un coup (une publication entière, une story) : tous
    /// préparés, ou aucun — un média trop lourd ou injoignable se dit, et la
    /// feuille ne s'ouvre pas sur une publication amputée en silence. Seul
    /// chaque média est borné, jamais leur total : chacun est PROJETÉ depuis
    /// son fichier, et la feuille les scelle un à un, une part à la fois — une
    /// publication à plusieurs vidéos se garde donc entière.
    func keepInKernel(_ requests: [MediaSaveRequest], source: KernelKeepSource, pieceOnly: Bool = false) async {
        guard !isProcessing, kernelBatch == nil, !requests.isEmpty, requests.allSatisfy({ mayLeave($0.attachmentId) }) else { return }
        let owner = account()
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        var items: [KernelIncoming] = []
        for request in requests {
            let prepared = await kernelIncoming(for: request, source: source)
            guard case .success(var incoming) = prepared else {
                lastOutcome = .failed(Self.message(for: prepared))
                return
            }
            incoming.provenance = request.provenance
            incoming.piece = request.attachmentId ?? request.remoteURLString
            incoming.isPieceOnly = pieceOnly
            items.append(incoming)
        }
        await routeKernelBatch(KernelKeepBatch(items: items, owner: owner))
    }

    /// **Un MESSAGE entier** (#26055) : `prepare` le fige et lit ses fichiers par le résolveur de ce coordinateur. Un
    /// refus se dit et la feuille ne s'ouvre pas ; le portillon est celui du message, relu avant la validation.
    ///
    /// Le même message, dont la garde précédente n'a pas eu de réponse, repart avec SON brouillon : il ne se garde pas deux fois.
    func keepInKernel(messageId: String, keeper: KernelBackgroundKeep = .shared,
                      preparing prepare: @escaping @MainActor (any MediaSaveSourceResolving) async -> KernelKeptPreparation) async {
        await keepWhole(messageId, subject: .message, owner: account(), keeper: keeper, preparing: prepare)
    }

    /// Un message, ou le lien d'une publication ou d'une communauté, pour `owner`, le compte du geste.
    /// `unread` : ce que le toast disait quand « Réessayer » a été touché.
    private func keepWhole(_ messageId: String, subject: KernelKeptParcel.Subject, owner: String?, keeper: KernelBackgroundKeep, unread: String? = nil,
                           preparing prepare: @escaping @MainActor (any MediaSaveSourceResolving) async -> KernelKeptPreparation) async {
        func offerRetry(_ reason: String) {
            keeper.announcer.stopped(reason) { [self] in
                guard let owner, isUnder(owner) else { return }
                Task { await keepWhole(messageId, subject: subject, owner: owner, keeper: keeper, unread: reason, preparing: prepare) }
            }
        }
        guard !isProcessing, kernelBatch == nil else {
            // Le toucher a fermé le toast : sans un autre, la relecture se perdrait en silence.
            if let unread { offerRetry(unread) }
            return
        }
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        switch keeper.pending(messageId: messageId) {
        case .inProgress: return lastOutcome = .failed(KernelKeptCopy.inProgress(subject))
        case .doubtful(let parcel): return await routeKernelBatch(KernelKeepBatch(items: [], message: parcel, isRetry: true, owner: owner))
        case .none: break
        }
        switch await prepare(resolver) {
        case .ready(let parcel):
            let batch = KernelKeepBatch(items: [], message: parcel, owner: owner)
            guard unread != nil else { return await routeKernelBatch(batch) }
            if isStillMine(batch) { keeper.resume(parcel) }
        case .refused(let reason): lastOutcome = .failed(reason)
        case .unread(let reason): offerRetry(reason)
        }
    }

    /// **G5 (#22800) : des médias de la Galerie du panneau**, déjà lus par
    /// PhotoKit. Tous prêts ou aucun, comme une publication ; la copie
    /// temporaire d'une vidéo ne reste pas en clair dans `tmp`, même en échec.
    /// `owner` : le compte qui les a choisis, lu avant que PhotoKit ne les lise.
    func keepInKernel(galleryAssets assets: [RecentMediaAsset], for owner: String?) async {
        guard !isProcessing, kernelBatch == nil, !assets.isEmpty, mayLeave(nil) else {
            return RecentMediaAsset.discardTemporaryCopies(assets)
        }
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        let now = Date()
        var prepared: [KernelPreparation] = []
        for asset in assets { prepared.append(await Self.galleryIncoming(asset, at: now)) }
        let items = prepared.compactMap { if case .success(let incoming) = $0 { incoming } else { nil } }
        if let failure = prepared.first(where: { if case .success = $0 { false } else { true } }) {
            lastOutcome = .failed(Self.message(for: failure))
            return
        }
        await routeKernelBatch(KernelKeepBatch(items: items, owner: owner))
    }

    /// **#23117 : des fichiers de l'appareil** — les pièces en attente de la zone (ce que rendent l'app Fichiers et
    /// la photothèque). Tous prêts ou aucun ; chaque fichier est PROJETÉ en mémoire, jamais recopié, et reste où il
    /// est (la pièce ne quitte pas la zone).
    func keepInKernel(localFiles files: [KernelLocalFile]) async {
        guard !isProcessing, kernelBatch == nil, !files.isEmpty, mayLeave(nil) else { return }
        let owner = account()
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        await prepareLocal(files, for: owner)
    }

    /// **#23117 : un fichier déjà passé par Meeshy**, dont `fetch` pose une copie locale (téléchargée ou lue du
    /// cache). La copie est lue puis EFFACÉE par `discard` (le fichier, ou son dossier pour qui en pose un), gardée
    /// ou non : rien ne reste en clair dans `tmp`. Un échec se dit.
    /// `piece` : son identité avant la copie, dont l'adresse change à chaque fois.
    func keepInKernel(fetching fetch: () async -> KernelLocalFile?, piece: String,
                      discard: (URL) -> Void = { FileManager.default.removeItemLogging(at: $0, context: "media-save kernel fetched copy cleanup") }) async {
        guard !isProcessing, kernelBatch == nil, mayLeave(nil) else { return }
        let owner = account()
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        guard let file = await fetch() else {
            lastOutcome = .failed(MediaSaveError.sourceUnavailable.errorDescription ?? "")
            return
        }
        defer { discard(file.url) }
        await prepareLocal([file], piece: piece, for: owner)
    }

    /// **#26192 : ce qu'une autre app a partagé vers Meeshy** — ses fichiers, puis son texte ou son lien en document.
    /// `shareId` : la fiche qui les garde sur le disque ; chaque pièce s'en retire une fois rangée (#26230).
    /// `owner` : le compte à qui la fiche a été servie.
    func keepInKernel(shared incoming: ShareIncoming, shareId: String? = nil, for owner: String?) async {
        let media = incoming.media.filter { $0.fileURL != nil }
        let files = media.compactMap { piece in
            piece.fileURL.map { KernelLocalFile(url: $0, name: piece.originalName ?? $0.lastPathComponent, mimeType: piece.mimeType) }
        }
        let text = incoming.text.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        guard !isProcessing, kernelBatch == nil, !files.isEmpty || text != nil, mayLeave(nil) else { return }
        lastOutcome = nil
        isProcessing = true
        defer { isProcessing = false }
        let pieces = shareId.map { id in (media.map(\.id) + [ShareRelayHandoff.textPiece]).map { KernelSharedPiece(shareId: id, id: $0) } }
        await prepareLocal(files, for: owner, text: text, pieces: pieces ?? [])
    }

    private func prepareLocal(_ files: [KernelLocalFile], piece: String? = nil, for owner: String?, text: String? = nil,
                              pieces: [KernelSharedPiece] = []) async {
        let now = Date()
        var items: [KernelIncoming] = []
        for file in files {
            let prepared = await Self.localIncoming(file, at: now)
            guard case .success(var incoming) = prepared else {
                lastOutcome = .failed(Self.message(for: prepared))
                return
            }
            incoming.provenance = file.provenance
            incoming.piece = piece ?? file.url.absoluteString
            items.append(incoming)
        }
        if let text { items.append(.fromSharedText(text, at: now)) }
        for (index, piece) in pieces.enumerated() where items.indices.contains(index) { items[index].sharedPiece = piece }
        await routeKernelBatch(KernelKeepBatch(items: items, owner: owner))
    }

    /// Hors du fil principal (#25159) : la projection du fichier, le type que ses octets disent et la vignette.
    @concurrent nonisolated private static func localIncoming(_ file: KernelLocalFile, at date: Date) async -> KernelPreparation {
        do {
            let size = try file.url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard KernelVaultModel.fitsTheKernel(plainSize: size) else { return .tooLarge }
            let data = try Data(contentsOf: file.url, options: .alwaysMapped)
            return .success(KernelIncoming.fromLocalFile(data, file: file, at: date))
        } catch {
            return .unavailable
        }
    }

    @concurrent nonisolated private static func galleryIncoming(_ asset: RecentMediaAsset,
                                                                at date: Date) async -> KernelPreparation {
        switch asset.payload {
        case .imageData(let data):
            guard KernelVaultModel.fitsTheKernel(plainSize: data.count) else { return .tooLarge }
            return .success(KernelIncoming.fromGallery(data, kind: .image, fileExtension: "", at: date).coming(from: asset))
        case .video(let file):
            defer { FileManager.default.removeItemLogging(at: file, context: "media-save kernel gallery temporary cleanup") }
            do {
                let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard KernelVaultModel.fitsTheKernel(plainSize: size) else { return .tooLarge }
                let data = try Data(contentsOf: file, options: .alwaysMapped)
                return .success(KernelIncoming.fromGallery(data, kind: .video, fileExtension: file.pathExtension, at: date).coming(from: asset))
            } catch {
                return .unavailable
            }
        }
    }

    @concurrent nonisolated private static func conversationIncoming(
        _ file: URL, kind: AttachmentKind, declaredMimeType: String?, suggestedName: String?,
        source: KernelKeepSource, at date: Date
    ) async -> KernelPreparation {
        do {
            let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard KernelVaultModel.fitsTheKernel(plainSize: size) else { return .tooLarge }
            let data = try Data(contentsOf: file, options: .alwaysMapped)
            return .success(KernelIncoming.fromConversation(data, kind: kind, declaredMimeType: declaredMimeType,
                                                            suggestedName: suggestedName, fileExtension: file.pathExtension,
                                                            source: source, at: date))
        } catch {
            return .unavailable
        }
    }

    private static func message(for preparation: KernelPreparation) -> String {
        switch preparation {
        case .success: ""
        case .tooLarge: KernelKeepCopy.tooLarge
        case .unavailable: MediaSaveError.sourceUnavailable.errorDescription ?? ""
        }
    }

    /// **Une PUBLICATION** (#26059) : son lien, jamais une copie. Rien ne se lit ni ne se télécharge ; un doute sur la garde
    /// précédente se reprend comme pour un message. Le lien se scelle pour le compte du GESTE, et pour lui seul.
    func keepInKernel(_ mark: KernelPublicationMark, keeper: KernelBackgroundKeep = .shared) async {
        guard mayLeave(nil) else { return }
        let owner = account()
        await keepWhole(mark.postId, subject: .publication, owner: owner, keeper: keeper) { _ in
            KernelKeptPreparer.prepare(mark, account: owner)
        }
    }

    /// **Une COMMUNAUTÉ** (#26059) : son lien, comme une publication.
    func keepInKernel(_ mark: KernelCommunityMark, keeper: KernelBackgroundKeep = .shared) async {
        guard mayLeave(nil) else { return }
        let owner = account()
        await keepWhole(mark.communityId, subject: .community, owner: owner, keeper: keeper) { _ in
            KernelKeptPreparer.prepare(mark, account: owner)
        }
    }

    /// Ce que la préparation d'un ajout rend, hors du fil principal ; le message se compose au retour.
    private nonisolated enum KernelPreparation: Sendable {
        case success(KernelIncoming)
        case tooLarge
        case unavailable
    }

    private func kernelIncoming(for request: MediaSaveRequest, source: KernelKeepSource) async -> KernelPreparation {
        do {
            let file = try await resolver.resolveLocalFile(for: request)
            defer { AttachmentMediaSaveResolver.discardOwnedTemporary(file) }
            return await Self.conversationIncoming(file, kind: request.kind, declaredMimeType: request.mimeType,
                                                   suggestedName: request.suggestedFileName, source: source, at: Date())
        } catch {
            return .unavailable
        }
    }

    nonisolated static func savesStraightToAlbum(_ kind: AttachmentKind) -> Bool {
        kind == .image || kind == .video
    }

    func cancel() {
        pendingRequest = nil
    }

    /// - Parameter explicitRequest: requête capturée SYNCHRONIQUEMENT au tap
    ///   du bouton de destination. Indispensable : le `confirmationDialog`
    ///   vide `pendingRequest` (via `cancel()`) à sa fermeture, qui survient
    ///   AVANT que ce `Task` async ne s'exécute. Sans capture explicite,
    ///   `pendingRequest` serait déjà nil ici et la sauvegarde ne se ferait
    ///   jamais (aucun appel système). `pendingRequest` reste le fallback pour
    ///   les tests / appels programmatiques hors dialog.
    func pick(_ destination: MediaSaveDestination, request explicitRequest: MediaSaveRequest? = nil,
              intent: GallerySaveIntent = .explicit) async {
        guard let request = explicitRequest ?? pendingRequest else { return }
        pendingRequest = nil
        guard mayLeave(request.attachmentId) else { return }
        guard destination.accepts(request.kind) else {
            lastOutcome = .failed(MediaSaveError.destinationUnsupported.localizedDescription)
            return
        }
        activeRequest = request
        isProcessing = true
        defer { isProcessing = false }
        do {
            let localFile = try await resolver.resolveLocalFile(for: request)
            let signature = await Self.sourceSignature(of: localFile, for: destination)
            let presence = await galleryPresence(of: request, signature: signature)
            let decision = GallerySaveLaw.decide(intent: intent, presence: presence)
            guard decision.writes else { return reportAlreadyInPhone(request, decision: decision) }
            let branded = await branding.stamp(localFile, kind: request.kind, origin: request.origin,
                                               author: request.authorUsername)
            defer { if branded.isStamped { Self.discardStagingDirectory(of: branded.url) } }
            switch destination {
            case .photoLibrary:
                try await writeToGallery(branded, request: request, signature: signature, decision: decision)
            case .files:
                // Le save n'est acquis qu'au retour du document picker — pas
                // d'outcome ici, l'hôte UI le rapporte à la complétion.
                exportURL = try Self.stageForExport(branded.url, request: request)
            case .share:
                shareURL = try Self.stageForExport(branded.url, request: request)
            }
        } catch {
            mediaSaveLog.error("pick FAILED: \(error.localizedDescription, privacy: .public)")
            lastOutcome = .failed(error.localizedDescription)
            activeRequest = nil
        }
    }

    private func galleryPresence(of request: MediaSaveRequest,
                                 signature: PhotoLibraryMediaSignature?) async -> GalleryPresence {
        guard let signature else { return .absent }
        let inAlbum = await photoSaver.albumContains(signature, alias: request.attachmentId)
        return GallerySaveLaw.presence(inAlbum: inAlbum, originAsset: inAlbum ? nil : originPresence(of: request))
    }

    private func originPresence(of request: MediaSaveRequest) -> PhotoLibraryAssetPresence? {
        guard let attachmentId = request.attachmentId,
              let assetId = origins.originAssetId(forAttachment: attachmentId) else { return nil }
        let presence = originProbe.presence(ofAsset: assetId)
        if presence == .absent { origins.forget(attachmentId: attachmentId) }
        return presence
    }

    private func writeToGallery(_ branded: BrandedMedia, request: MediaSaveRequest,
                                signature: PhotoLibraryMediaSignature?, decision: GallerySaveDecision) async throws {
        let copies = decision == .writeCopy
        let written = try await photoSaver.addToAlbum(
            branded.url, kind: request.kind, moveFile: branded.isStamped,
            signature: copies ? GallerySaveLaw.copySignature(of: signature, nonce: UUID().uuidString) : signature,
            alias: copies ? nil : request.attachmentId)
        guard written == .saved else { return reportAlreadyInPhone(request, decision: .signalAlreadyInPhone) }
        lastOutcome = .saved(.photoLibrary)
        GalleryInPhoneIndex.noteChange(request.attachmentId)
        await reportDownloadedOnce()
    }

    private func reportAlreadyInPhone(_ request: MediaSaveRequest, decision: GallerySaveDecision) {
        lastOutcome = .alreadyInPhotoLibrary
        activeRequest = nil
        if decision == .signalAlreadyInPhone { alreadyInPhone = AlreadyInPhoneNotice(request: request) }
    }

    /// **Le fichier que « Partager » d'un message emporte** (#25184) : le même
    /// portillon, le même résolveur (cache d'abord, réseau sinon) et la même
    /// copie nommée que le partage de la feuille « Enregistrer », sans rien
    /// présenter — la feuille du message se présente elle-même et dit la
    /// préparation. Lève quand le portillon retient la pièce.
    func stageForShare(_ request: MediaSaveRequest) async throws -> URL {
        guard mayLeave(request.attachmentId) else { throw MediaSaveError.destinationUnsupported }
        let localFile = try await resolver.resolveLocalFile(for: request)
        defer { AttachmentMediaSaveResolver.discardOwnedTemporary(localFile) }
        let branded = await branding.stamp(localFile, kind: request.kind, origin: request.origin,
                                           author: request.authorUsername)
        defer { if branded.isStamped { Self.discardStagingDirectory(of: branded.url) } }
        return try Self.stageForExport(branded.url, request: request)
    }

    func reportExportCompleted() {
        // La copie de mise en scène a servi : elle part, sinon chaque export laissait le fichier entier dans `tmp`.
        if let exportURL { Self.discardExportStaging(of: exportURL) }
        exportURL = nil
        lastOutcome = .saved(.files)
        Task { await reportDownloadedOnce() }
    }

    func reportExportCancelled() {
        if let exportURL { Self.discardExportStaging(of: exportURL) }
        exportURL = nil
        activeRequest = nil
    }

    /// Report « downloaded » best-effort, UNE fois par requête servie
    /// (`activeRequest` est consommée). Sans attachment id (média local,
    /// story…), no-op.
    private func reportDownloadedOnce() async {
        guard let request = activeRequest else { return }
        activeRequest = nil
        guard let attachmentId = request.attachmentId, !attachmentId.isEmpty else { return }
        await downloadReporter.reportDownloaded(attachmentId: attachmentId)
    }

    // MARK: - Pure helpers (testables sans I/O réseau)

    /// L'empreinte du fichier résolu, seulement quand il part vers l'album.
    nonisolated static func sourceSignature(of file: URL,
                                            for destination: MediaSaveDestination) async -> PhotoLibraryMediaSignature? {
        guard destination == .photoLibrary else { return nil }
        do {
            return try await PhotoLibraryMediaSignature.of(fileAt: file)
        } catch {
            MeeshyLog.logger(.mediaSave).error("media-save signature unreadable: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    /// Copie le fichier résolu vers un dossier temporaire UNIQUE sous son
    /// nom lisible (les fichiers du cache sont nommés par hash SHA256 —
    /// inutilisables tels quels comme nom d'export).
    nonisolated static func stageForExport(_ source: URL, request: MediaSaveRequest) throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("media-save-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let destination = directory.appendingPathComponent(
            exportFileName(for: request, actualExtension: source.pathExtension))
        try FileManager.default.copyItem(at: source, to: destination)
        return destination
    }

    /// Supprime le dossier UNIQUE de `stageForExport` (`media-save-<UUID>`), qui ne contient que la copie
    /// d'export. Tout autre dossier est laissé : le fichier résolu appartient au cache disque.
    nonisolated static func discardExportStaging(of file: URL) {
        let directory = file.deletingLastPathComponent()
        let name = directory.lastPathComponent
        let prefix = "media-save-"
        guard name.hasPrefix(prefix), UUID(uuidString: String(name.dropFirst(prefix.count))) != nil else { return }
        FileManager.default.removeItemLogging(at: directory, context: "media-save export staging cleanup")
    }

    /// Supprime le dossier temporaire d'une COPIE MARQUÉE, une fois celle-ci
    /// écrite chez l'utilisateur.
    ///
    /// Garde volontairement étroite : ne supprime que sous un dossier
    /// `meeshy-branded-…`. Le fichier résolu, lui, appartient au cache disque —
    /// le supprimer forcerait un re-téléchargement et, pire, ferait disparaître
    /// le média des vues qui le lisent depuis ce même cache.
    nonisolated static func discardStagingDirectory(of file: URL) {
        let directory = file.deletingLastPathComponent()
        guard directory.lastPathComponent.hasPrefix("meeshy-branded-") else { return }
        FileManager.default.removeItemLogging(at: directory, context: "media-save staging cleanup")
    }

    /// Nom de fichier d'export : nom suggéré assaini, sinon dernier segment
    /// de l'URL distante, sinon défaut par famille — l'extension de l'URL
    /// est réappliquée quand le nom choisi n'en porte pas.
    ///
    /// - Parameter actualExtension: extension du fichier RÉELLEMENT écrit.
    ///   Le marquage ré-encode (un HEIC ressort en JPEG, un MP3 en M4A) : sans
    ///   ce recalage, l'export porterait un nom qui ment sur son contenu et les
    ///   autres apps refuseraient de l'ouvrir.
    nonisolated static func exportFileName(for request: MediaSaveRequest,
                                           actualExtension: String = "") -> String {
        let remoteExtension = URL(string: request.remoteURLString)?.pathExtension ?? ""
        let sanitized = request.suggestedFileName?
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var name = sanitized
        if name.isEmpty {
            let remoteName = URL(string: request.remoteURLString)?.lastPathComponent ?? ""
            name = (remoteName.isEmpty || remoteName == "/") ? "" : remoteName
        }
        if name.isEmpty {
            name = "Meeshy-\(request.kind.rawValue)"
        }
        if (name as NSString).pathExtension.isEmpty && !remoteExtension.isEmpty {
            name += ".\(remoteExtension)"
        }
        let actual = actualExtension.lowercased()
        if !actual.isEmpty, (name as NSString).pathExtension.lowercased() != actual {
            name = (name as NSString).deletingPathExtension + ".\(actual)"
        }
        return name
    }
}
