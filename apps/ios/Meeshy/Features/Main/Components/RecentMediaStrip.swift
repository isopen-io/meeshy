import SwiftUI
import Photos
import AVFoundation
import UIKit
import os
import MeeshySDK
import MeeshyUI

// ============================================================================
// MARK: - RecentMediaPick
// ============================================================================

/// A media item the user tapped from the inline recent-media strip, resolved
/// to something a host can ingest. Photos arrive as a `UIImage`, videos as a
/// file URL in the temporary directory — mirroring the camera capture handlers.
enum RecentMediaPick {
    case image(UIImage)
    case video(URL)
}

/// Ferries a non-`Sendable` `UIImage` back across the PhotoKit completion
/// boundary (callbacks run off the main actor). The image is only read on the
/// main actor after the continuation resumes, so the unchecked conformance is
/// safe.
struct RecentMediaImageBox: @unchecked Sendable { let image: UIImage? }

/// Same boundary-crossing pattern as `RecentMediaImageBox`, for the `AVPlayerItem`
/// resolved for the long-press video preview.
private struct PlayerItemBox: @unchecked Sendable { let item: AVPlayerItem? }

/// Le gestionnaire PhotoKit, porté dans la fin d'un flux de vignettes pour
/// annuler sa requête. `cancelImageRequest` est sûr depuis n'importe quel fil.
private struct ImageManagerBox: @unchecked Sendable { let manager: PHImageManager }

// ============================================================================
// MARK: - RecentMediaStripModel
// ============================================================================

/// Fetches the most recent photos & videos from the photo library and resolves
/// thumbnails / full assets on demand. Pure photo-library plumbing — no Meeshy
/// state, so it stays app-side next to the composer that drives it.
///
/// Tenu par la barre, AU-DESSUS du panneau (#22104), dans une boîte qu'elle
/// n'observe pas (`RecentMediaStripModelHolder`) : rouvrir (+) retrouve la
/// dernière tête aussitôt, puis la revalide une fois. Panneau fermé
/// (`suspend()`), il n'observe plus la photothèque et relâche ses vignettes
/// préparées ; seule la tête reste, pour la réouverture.
///
/// `NSObject` subclass solely for `PHPhotoLibraryChangeObserver`: the strip
/// refreshes live when the library changes (new capture, limited-access
/// selection extended) instead of showing a stale grid.
@MainActor
final class RecentMediaStripModel: NSObject, ObservableObject, PHPhotoLibraryChangeObserver {
    @Published private(set) var assets: [PHAsset] = []
    @Published private(set) var status: PHAuthorizationStatus

    nonisolated static let signposter = OSSignposter(subsystem: "me.meeshy.app", category: .pointsOfInterest)

    /// `PHCachingImageManager` (#9683) : les vignettes de la fenêtre qui va
    /// défiler sont préparées d'avance (`startCachingImages`) et relâchées à
    /// sa sortie — une cellule qui apparaît trouve son image déjà prête.
    private let imageManager = PHCachingImageManager()
    private var cachedIds: [String] = []
    private var cachedPixelSide: CGFloat = 0

    private let fetcher: any RecentMediaHeadFetching
    private let authorizationStatus: () -> PHAuthorizationStatus
    private var fetchLimit = RecentMediaStrip.headSampleCount
    /// La portée de la grille (puce fixe ou collection, #22445) ; en changer
    /// relit la tête depuis la première page.
    private(set) var scope: RecentMediaScope = .filter(.all)
    /// La lecture en cours ; une demande qui arrive pendant elle est
    /// COALESCÉE en une seule relecture à sa fin.
    private var headFetch: Task<Void, Never>?
    private var needsRefetch = false
    private let isObservingLibrary = OSAllocatedUnfairLock(initialState: false)
    /// `true` entre `load()` (panneau ouvert) et `suspend()` (panneau fermé).
    private var isActive = false

    init(
        fetcher: any RecentMediaHeadFetching = PhotoKitRecentMediaHeadFetcher(),
        authorizationStatus: @escaping () -> PHAuthorizationStatus = { PHPhotoLibrary.authorizationStatus(for: .readWrite) }
    ) {
        self.fetcher = fetcher
        self.authorizationStatus = authorizationStatus
        self.status = authorizationStatus()
        super.init()
    }

    nonisolated deinit {
        if isObservingLibrary.withLock({ $0 }) {
            PHPhotoLibrary.shared().unregisterChangeObserver(self)
        }
    }

    /// Sert la dernière tête connue et la revalide UNE fois, SANS jamais
    /// déclencher de prompt ni bloquer le fil principal.
    ///
    /// Le strip est monté dès l'ouverture du composer : demander ici revenait à
    /// réclamer l'accès aux photos avant la moindre intention de l'utilisateur —
    /// un prompt sans contexte, souvent refusé définitivement. Tant que l'accès
    /// n'est pas accordé, la vue affiche une tuile d'invitation dont le tap
    /// appelle `requestAccess()`.
    func load(limit: Int = RecentMediaStrip.headSampleCount, filter: RecentMediaFilter = .all) {
        load(limit: limit, scope: .filter(filter))
    }

    func load(limit: Int = RecentMediaStrip.headSampleCount, scope: RecentMediaScope) {
        if scope != self.scope {
            self.scope = scope
            anchor = nil
            fetchLimit = limit
        }
        // Une tête déjà étendue (`extendIfNeeded`) garde sa profondeur à la réouverture.
        fetchLimit = max(fetchLimit, limit)
        isActive = true
        refreshStatus()
        guard !needsAuthorization else { return }
        revalidate()
    }

    /// La dernière tuile paraît : la tête s'étend d'une page tant que la
    /// photothèque en a encore (`RecentMediaPaging`), par le même chemin hors
    /// du fil principal que `load()`.
    func extendIfNeeded() {
        guard isActive, !needsAuthorization,
              let next = RecentMediaPaging.nextLimit(current: fetchLimit, loaded: assets.count) else { return }
        fetchLimit = next
        revalidate()
    }

    /// La fenêtre de la grille commence au premier média créé avant cette
    /// date (le saut de la poignée de la Galerie, #22445) ; `nil`, la tête.
    private(set) var anchor: Date?

    /// Un mois tiré sur la poignée que la tête ne porte pas : la grille relit
    /// une FENÊTRE qui commence à lui — une page, puis les pages suivantes au
    /// défilement, jamais au-delà de `RecentMediaPaging.ceiling`. Une
    /// photothèque de 30 000 médias ne fait donc jamais créer plus de 400
    /// `PHAsset`, et un glissé qui survole vingt mois ne lit que vingt pages
    /// (coalescées par `revalidate`). `nil` revient à la tête.
    func anchor(before date: Date?) {
        guard isActive, !needsAuthorization, date != anchor else { return }
        anchor = date
        fetchLimit = RecentMediaStrip.headSampleCount
        revalidate()
    }

    /// Panneau fermé : plus d'observation de la photothèque, plus de
    /// relecture armée, fenêtre de vignettes relâchée. La tête reste servie
    /// pour la réouverture, que `load()` revalidera.
    func suspend() {
        isActive = false
        needsRefetch = false
        // Une fenêtre tirée vers le passé ne survit pas à la fermeture : la
        // réouverture repart de la tête, sur une page.
        if anchor != nil {
            anchor = nil
            fetchLimit = RecentMediaStrip.headSampleCount
        }
        stopObservingLibrary()
        imageManager.stopCachingImagesForAllAssets()
        cachedIds = []
        cachedPixelSide = 0
    }

    /// Un `@Published` publie même pour une valeur égale : on n'assigne que
    /// ce qui change, sinon chaque ouverture de (+) réévalue les observateurs.
    private func refreshStatus() {
        let current = authorizationStatus()
        guard current != status else { return }
        status = current
    }

    /// Demande déclenchée par un geste explicite (tap sur la tuile d'accès).
    /// `announcesRefusal: false` : la tuile explique déjà le refus sur place,
    /// un toast en plus ferait doublon sur le même geste.
    func requestAccess() async {
        let granted = await MediaPermissionCoordinator.ensurePhotoLibraryRead(announcesRefusal: false)
        refreshStatus()
        guard granted else { return }
        revalidate()
    }

    /// `true` tant que le strip n'a rien à montrer faute d'autorisation.
    var needsAuthorization: Bool {
        status != .authorized && status != .limited
    }

    var isAuthorizationRefused: Bool {
        status == .denied || status == .restricted
    }

    /// Un changement de photothèque relit la tête par le MÊME chemin que
    /// `load()` : hors du fil principal, coalescé avec la lecture en cours.
    func libraryDidChange() {
        guard isActive, !needsAuthorization else { return }
        revalidate()
    }

    /// Lit la tête hors du fil principal (`readHead`) ; seul l'assignement
    /// revient au MainActor. Une demande pendant une lecture en vol ne lance rien : elle
    /// arme une seule relecture, jouée à la fin.
    private func revalidate() {
        guard headFetch == nil else {
            needsRefetch = true
            return
        }
        let fetcher = self.fetcher
        let limit = fetchLimit
        let scope = self.scope
        let before = anchor
        headFetch = Task(priority: .userInitiated) { [weak self] in
            let head = await Self.readHead(using: fetcher, limit: limit, scope: scope, before: before)
            guard let self else { return }
            self.apply(head)
            self.headFetch = nil
            guard self.isActive, self.needsRefetch else { return }
            self.needsRefetch = false
            self.revalidate()
        }
    }

    /// `@concurrent` : la lecture quitte le MainActor pour l'exécuteur
    /// global ; la tête rendue est une région neuve (`sending`), remise au
    /// MainActor sans copie ni boîte.
    @concurrent
    nonisolated private static func readHead(using fetcher: any RecentMediaHeadFetching, limit: Int,
                                             scope: RecentMediaScope, before: Date?) async -> sending [PHAsset] {
        let interval = signposter.beginInterval("RecentMedia.headFetch")
        defer { signposter.endInterval("RecentMedia.headFetch", interval) }
        return fetcher.fetchHead(limit: limit, scope: scope, before: before)
    }

    private func apply(_ fetched: [PHAsset]) {
        let signposter = Self.signposter
        let interval = signposter.beginInterval("RecentMedia.headApply")
        defer { signposter.endInterval("RecentMedia.headApply", interval) }
        if isActive { observeLibrary() }
        guard fetched.map(\.localIdentifier) != assets.map(\.localIdentifier) else { return }
        imageManager.stopCachingImagesForAllAssets()
        cachedIds = []
        assets = fetched
    }

    private func observeLibrary() {
        guard fetcher.observesLibraryChanges, !isObservingLibrary.withLock({ $0 }) else { return }
        isObservingLibrary.withLock { $0 = true }
        PHPhotoLibrary.shared().register(self)
    }

    private func stopObservingLibrary() {
        guard isObservingLibrary.withLock({ $0 }) else { return }
        isObservingLibrary.withLock { $0 = false }
        PHPhotoLibrary.shared().unregisterChangeObserver(self)
    }

    /// Any library change re-runs the tiny head fetch (≤ `fetchLimit` assets).
    /// The `PHChange` payload is deliberately not diffed: it is non-Sendable
    /// (this callback arrives off the main actor) and an unconditional refetch
    /// of 40 records is cheaper than shipping change details across isolation.
    nonisolated func photoLibraryDidChange(_ changeInstance: PHChange) {
        Task { @MainActor [weak self] in
            self?.libraryDidChange()
        }
    }

    // MARK: - PhotoKit request seam
    //
    // Every completion below is declared as an explicitly `@Sendable`-typed
    // local instead of being written inline as a trailing closure. This is NOT
    // stylistic.
    //
    // The target compiles under MainActor default isolation, so a closure
    // literal written inside this `@MainActor` class inherits `@MainActor`.
    // Swift 6 then emits a dynamic isolation assertion in the closure's
    // PROLOGUE — `swift_task_isCurrentExecutor` — which traps the instant
    // PhotoKit invokes it from its own queue, before the body runs. Wrapping
    // the body in `Task { @MainActor in }` does not help: the trap happens at
    // entry, so the Task is never reached.
    //
    // `PHImageManager.h` documents the video handlers verbatim as "The result
    // handler is called on an arbitrary queue" — so `requestAVAsset` and
    // `requestPlayerItem` trapped every single time. That is the crash in
    // Meeshy--131634.ips (thread `com.apple.photos.requestAVAsset`,
    // EXC_BREAKPOINT in `closure #1 in closure #1 in resolveVideo(_:)`), seen
    // 7× across builds 1201→1235: tapping any video in the strip killed the app.
    //
    // The image handlers are documented as main-thread, so they never trapped —
    // but they carry the same latent prologue, and one `.opportunistic`
    // delivery mode (which the header says may call back "synchronously on the
    // calling thread") would arm them. They go through the same seam so the
    // whole file is queue-agnostic by construction.
    //
    // Same fix, same reason as `CallTranscriptionService.requestPermission()`.

    /// Options des vignettes de la bande d'échantillons.
    ///
    /// `nonisolated static` pour être vérifiable telle quelle par un test, sans
    /// photothèque ni contexte d'acteur : c'est le comportement des réglages qui
    /// doit être verrouillé, pas leur présence dans le fichier.
    ///
    /// `.opportunistic` (#9683) : une version rapide d'abord — souvent tirée
    /// du cache préparé par `startCachingImages` —, puis la version nette.
    /// Jamais `.fastFormat`, qui livrait un rendu dégradé que PhotoKit ne
    /// remplace JAMAIS : la bande restait floue pour toujours.
    ///
    /// Le rappel MULTIPLE d'`.opportunistic` interdisait autrefois ce mode,
    /// parce que la vignette passait par `withCheckedContinuation`, qui plante
    /// si on la reprend deux fois. Elle passe désormais par un `AsyncStream`
    /// (`thumbnails(for:size:)`), fait pour recevoir plusieurs valeurs, et
    /// dont la fin annule la requête.
    ///
    /// `.exact` et non `.fast` : `.fast` rend une taille seulement « proche de »
    /// la cible, ce qui ajoute un rééchantillonnage par-dessus le rendu.
    nonisolated static func thumbnailRequestOptions() -> PHImageRequestOptions {
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .exact
        options.isNetworkAccessAllowed = true
        options.isSynchronous = false
        return options
    }

    /// Square thumbnails for a cell — the fast version, then the sharp one.
    /// La taille demandée est déjà en PIXELS (`cell * displayScale`, côté
    /// `RecentMediaCell`) : demander des points rendrait une image au tiers de
    /// la résolution sur un écran 3x.
    ///
    /// Le flux se termine à la version définitive (non dégradée) ; s'il est
    /// abandonné avant — la cellule quitte l'écran, sa tâche est annulée —,
    /// sa fin annule la requête PhotoKit (`cancelImageRequest`).
    func thumbnails(for asset: PHAsset, size: CGSize) -> AsyncStream<RecentMediaImageBox> {
        let options = Self.thumbnailRequestOptions()
        let box = ImageManagerBox(manager: imageManager)
        return AsyncStream { continuation in
            let completion: @Sendable (UIImage?, [AnyHashable: Any]?) -> Void = { image, info in
                let isDegraded = (info?[PHImageResultIsDegradedKey] as? Bool) ?? false
                if let image { continuation.yield(RecentMediaImageBox(image: image)) }
                if !isDegraded { continuation.finish() }
            }
            let requestId = imageManager.requestImage(
                for: asset, targetSize: size, contentMode: .aspectFill, options: options,
                resultHandler: completion
            )
            let cancel: @Sendable (AsyncStream<RecentMediaImageBox>.Continuation.Termination) -> Void = { _ in
                box.manager.cancelImageRequest(requestId)
            }
            continuation.onTermination = cancel
        }
    }

    /// Fait glisser la fenêtre préparée autour de la cellule qui vient
    /// d'apparaître : ce qui y entre est mis en cache, ce qui en sort relâché.
    func cacheThumbnails(around assetId: String, pixelSide: CGFloat) {
        guard pixelSide > 0 else { return }
        if pixelSide != cachedPixelSide {
            imageManager.stopCachingImagesForAllAssets()
            cachedIds = []
            cachedPixelSide = pixelSide
        }
        let ids = assets.map(\.localIdentifier)
        let window = RecentMediaCachingWindow.ids(around: assetId, in: ids, columns: RecentMediaStrip.columnCount)
        let delta = RecentMediaCachingWindow.delta(from: cachedIds, to: window)
        cachedIds = window
        let byId = Dictionary(assets.map { ($0.localIdentifier, $0) }, uniquingKeysWith: { first, _ in first })
        let size = CGSize(width: pixelSide, height: pixelSide)
        let options = Self.thumbnailRequestOptions()
        let started = delta.start.compactMap { byId[$0] }
        let stopped = delta.stop.compactMap { byId[$0] }
        if !started.isEmpty {
            imageManager.startCachingImages(for: started, targetSize: size, contentMode: .aspectFill, options: options)
        }
        if !stopped.isEmpty {
            imageManager.stopCachingImages(for: stopped, targetSize: size, contentMode: .aspectFill, options: options)
        }
    }

    /// Larger aspect-fit image for the long-press quick-look preview. Reuses
    /// `.highQualityFormat`, which is single-callback, so the continuation
    /// resumes exactly once. Videos resolve to their poster frame.
    func preview(for asset: PHAsset) async -> UIImage? {
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        options.isSynchronous = false
        return await withCheckedContinuation { (continuation: CheckedContinuation<RecentMediaImageBox, Never>) in
            let completion: @Sendable (UIImage?, [AnyHashable: Any]?) -> Void = { image, _ in
                continuation.resume(returning: RecentMediaImageBox(image: image))
            }
            imageManager.requestImage(
                for: asset,
                targetSize: CGSize(width: 1024, height: 1024),
                contentMode: .aspectFit,
                options: options,
                resultHandler: completion
            )
        }.image
    }

    /// Streaming player item for the long-press preview of a video asset, so
    /// the quick look plays the video instead of freezing on its poster frame.
    /// `requestPlayerItem` is single-callback, so the continuation resumes once.
    func videoPlayerItem(for asset: PHAsset) async -> AVPlayerItem? {
        guard asset.mediaType == .video else { return nil }
        let options = PHVideoRequestOptions()
        options.deliveryMode = .automatic
        options.isNetworkAccessAllowed = true
        return await withCheckedContinuation { (continuation: CheckedContinuation<PlayerItemBox, Never>) in
            let completion: @Sendable (AVPlayerItem?, [AnyHashable: Any]?) -> Void = { item, _ in
                continuation.resume(returning: PlayerItemBox(item: item))
            }
            imageManager.requestPlayerItem(forVideo: asset, options: options, resultHandler: completion)
        }.item
    }

    /// Resolves a tapped asset to a `RecentMediaPick`. `.highQualityFormat` /
    /// `requestAVAsset` are single-callback, so each continuation resumes once.
    func resolve(_ asset: PHAsset) async -> RecentMediaPick? {
        if asset.mediaType == .video {
            return await resolveVideo(asset)
        }
        return await resolveImage(asset)
    }

    /// Résout l'asset et le remet à l'hôte, depuis la grille comme depuis
    /// Récents (#22446) : un hôte LIÉ le reçoit avec son identifiant (photo en
    /// octets d'origine), les autres en `RecentMediaPick` décodé.
    func deliver(_ asset: PHAsset, linked: ((RecentMediaAsset) -> Void)?, plain: (RecentMediaPick) -> Void) async -> Bool {
        if let linked {
            guard let resolved = await resolveForAttachment(asset) else { return false }
            linked(resolved)
            return true
        }
        guard let pick = await resolve(asset) else { return false }
        plain(pick)
        return true
    }

    /// Résout un asset pour la zone d'attachement liée (#9683) : il garde son
    /// `localIdentifier`, et une photo part en OCTETS d'origine — aucune
    /// `UIImage` 2048 n'est décodée ici, la préparation compresse depuis les
    /// octets, comme pour le sélecteur système.
    func resolveForAttachment(_ asset: PHAsset) async -> RecentMediaAsset? {
        let assetId = asset.localIdentifier
        if asset.mediaType == .video {
            guard case .video(let url)? = await resolveVideo(asset) else { return nil }
            return RecentMediaAsset(assetId: assetId, payload: .video(url))
        }
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.version = .current
        options.isNetworkAccessAllowed = true
        options.isSynchronous = false
        let data: Data? = await withCheckedContinuation { (continuation: CheckedContinuation<Data?, Never>) in
            let completion: @Sendable (Data?, String?, CGImagePropertyOrientation, [AnyHashable: Any]?) -> Void = { data, _, _, _ in
                continuation.resume(returning: data)
            }
            imageManager.requestImageDataAndOrientation(for: asset, options: options, resultHandler: completion)
        }
        return data.map { RecentMediaAsset(assetId: assetId, payload: .imageData($0)) }
    }

    private func resolveImage(_ asset: PHAsset) async -> RecentMediaPick? {
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .exact
        options.isNetworkAccessAllowed = true
        options.isSynchronous = false
        let box = await withCheckedContinuation { (continuation: CheckedContinuation<RecentMediaImageBox, Never>) in
            let completion: @Sendable (UIImage?, [AnyHashable: Any]?) -> Void = { image, _ in
                continuation.resume(returning: RecentMediaImageBox(image: image))
            }
            imageManager.requestImage(
                for: asset,
                targetSize: CGSize(width: 2048, height: 2048),
                contentMode: .aspectFit,
                options: options,
                resultHandler: completion
            )
        }
        return box.image.map { .image($0) }
    }

    private func resolveVideo(_ asset: PHAsset) async -> RecentMediaPick? {
        let options = PHVideoRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        let url: URL? = await withCheckedContinuation { (continuation: CheckedContinuation<URL?, Never>) in
            let completion: @Sendable (AVAsset?, AVAudioMix?, [AnyHashable: Any]?) -> Void = { avAsset, _, _ in
                guard let urlAsset = avAsset as? AVURLAsset else {
                    continuation.resume(returning: nil)
                    return
                }
                let dest = FileManager.default.temporaryDirectory
                    .appendingPathComponent("recent_\(UUID().uuidString).mov")
                do {
                    try FileManager.default.copyItem(at: urlAsset.url, to: dest)
                    continuation.resume(returning: dest)
                } catch {
                    continuation.resume(returning: nil)
                }
            }
            imageManager.requestAVAsset(forVideo: asset, options: options, resultHandler: completion)
        }
        return url.map { .video($0) }
    }
}

// ============================================================================
// MARK: - RecentMediaStripModelHolder
// ============================================================================

/// La boîte que la barre tient en `@StateObject` (#22104). Elle ne publie
/// RIEN : la barre garde le modèle d'une ouverture de (+) à l'autre sans
/// s'abonner à ses publications — seul le strip l'observe. Le modèle naît
/// au premier accès, donc à la première ouverture du panneau.
@MainActor
final class RecentMediaStripModelHolder: ObservableObject {
    private let make: () -> RecentMediaStripModel
    private(set) lazy var model: RecentMediaStripModel = make()
    /// La tête NON filtrée de Récents en sections (#22446), son propre modèle :
    /// la puce choisie sur la grille de la Galerie ne la réécrit pas, et
    /// chacune suit son propre cycle `load()` / `suspend()`.
    private(set) lazy var head: RecentMediaStripModel = make()
    /// Les collections et les repères de la Galerie (#22445), lus à part :
    /// seul le panneau les observe (`ComposerGalleryObserving`).
    private(set) lazy var gallery = ComposerGalleryIndex()
    /// Les fichiers déjà passés par Meeshy (#22447) : seule la page Fichiers les observe.
    private(set) lazy var files = ComposerRecentFilesModel()

    init(make: @escaping () -> RecentMediaStripModel = { RecentMediaStripModel() }) {
        self.make = make
    }

    nonisolated deinit {}
}

// ============================================================================
// MARK: - RecentMediaStrip
// ============================================================================

/// Scrollable four-column grid of the most recent photos/videos, shown beneath
/// the attachment carousel and filling the rest of the panel. Tapping a
/// thumbnail hands the resolved media to `onSelect`.
///
/// La tuile « ouvrir la photothèque » (`onOpenLibrary`) est la PREMIÈRE cellule,
/// avant la première image : la sortie vers la photothèque complète doit être
/// atteignable sans faire défiler l'échantillon jusqu'au bout.
struct RecentMediaStrip: View {
    /// Tenu par l'hôte, au-dessus du panneau (#22104) : un panneau rouvert
    /// retrouve la dernière tête au lieu de relire PhotoKit à vide.
    @ObservedObject var model: RecentMediaStripModel
    let accentColor: String
    /// Opens the full photo library. Receives the asset identifiers currently
    /// multi-selected in the strip (empty outside selection mode) so the host
    /// can preselect them in its PhotosPicker. The strip keeps its selection —
    /// a cancelled picker must not lose the user's picks.
    let onOpenLibrary: ([String]) -> Void
    let onSelect: (RecentMediaPick) -> Void
    /// When wired, the long-press menu offers "Éditer" — the resolved media is
    /// handed to the host, which opens its editor before staging the result.
    /// `nil` hides the action (hosts without an editor flow).
    var onEdit: ((RecentMediaPick) -> Void)? = nil
    /// Mirrors the multi-selection outwards so a host that offers its OWN
    /// shortcut to the full library (the panel grab handle) can preselect the
    /// same assets — same invariant as `onOpenLibrary`: leaving the strip for
    /// the picker must never lose the user's picks.
    var onSelectionChanged: (([String]) -> Void)? = nil
    /// Hôte à zone d'attachement LIÉE (#9683) : reçoit le média avec son
    /// `localIdentifier` (photo en octets d'origine) à la place d'`onSelect`.
    var onSelectAsset: ((RecentMediaAsset) -> Void)? = nil
    /// Les assets déjà dans la zone d'attachement, DANS SON ORDRE, dérivés
    /// d'elle par l'hôte (`RecentMediaAttachmentLink`) : leur tuile porte son
    /// rang et refuse d'être reprise ; retirer la pièce libère la tuile.
    var attachedAssetIds: [String] = []
    /// Le plafond de la graine de l'hôte (`ComposerAddPanelSeed.selection`).
    var selectionCap: Int? = nil
    /// Le filtre de la grille (puces du panneau, `RecentMediaFilter`).
    var filter: RecentMediaFilter = .all
    /// La collection de la Galerie choisie (#22445) ; elle l'emporte sur `filter`.
    var collection: ComposerGalleryCollection? = nil
    /// Le dernier mois tiré sur la poignée : la grille saute à son premier média.
    var jump: RecentMediaJump? = nil
    /// La date de la première rangée visible (le curseur de la poignée suit
    /// la grille) ; `nil` : l'hôte n'a pas de poignée, rien n'est suivi.
    var onTopDate: ((Date?) -> Void)? = nil
    /// En feuille, la grille choisit d'emblée et le VERBE de l'hôte valide
    /// (« Poser (n) ») : chaque nouvelle valeur de `commitRequest` le joue.
    var confirmsWithHostVerb = false
    var commitRequest = 0

    @State private var resolvingId: String?
    @State private var selection = RecentMediaSelection()
    @State private var isBatchResolving = false
    @State private var pendingJump: RecentMediaJump?
    @State private var visible = RecentMediaVisibleWindowBox()

    nonisolated static let columnCount = 4
    private let columns = RecentMediaStrip.columnCount
    private let spacing: CGFloat = 8
    private let hPadding: CGFloat = 12

    /// Cells are sized from the REAL container width, never the window: the
    /// composer panel is inset from the window edges (and a comments sheet on
    /// iPad is far narrower), so window-sized cells overflowed the panel.
    private func cell(forContainerWidth width: CGFloat) -> CGFloat {
        max(40, ((width - hPadding * 2) - spacing * CGFloat(columns - 1)) / CGFloat(columns))
    }

    /// Échantillon de tête : TOUT ce que le modèle va chercher, 40 médias
    /// (#8869). Le plafond de 19 masquait 21 médias déjà chargés, et la bande
    /// horizontale de deux rangées n'en montrait que 7 sans défiler.
    ///
    /// `nonisolated static` pour être vérifiable telle quelle par un test, sans
    /// photothèque ni contexte d'acteur — même précédent que
    /// `RecentMediaStripModel.thumbnailRequestOptions()`.
    nonisolated static let headSampleCount = 40

    /// Tout ce que le modèle a lu : la tête s'étend à mesure qu'on descend (`extendIfNeeded`).
    private var samples: [PHAsset] { model.assets }

    var body: some View {
        VStack(spacing: 0) {
            if confirmsWithHostVerb {
                EmptyView()
            } else if selection.isActive {
                selectionBar
                    .transition(.move(edge: .top).combined(with: .opacity))
            } else if !model.needsAuthorization && !model.assets.isEmpty {
                selectButtonRow
                    .transition(.opacity)
            }
            Group {
                if model.needsAuthorization {
                    authorizationTile
                } else {
                    grid
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .task(id: RecentMediaScope.of(filter: filter, collection: collection)) {
            model.load(scope: .of(filter: filter, collection: collection))
        }
        .onDisappear { model.suspend() }
        .onAppear {
            selection.cap = selectionCap
            selection.committed = attachedAssetIds
            if confirmsWithHostVerb { selection.activate() }
        }
        .adaptiveOnChange(of: selection.ids) { _, ids in onSelectionChanged?(ids) }
        .adaptiveOnChange(of: attachedAssetIds) { _, attached in
            selection.committed = attached
            selection.discard(Set(attached))
        }
        .adaptiveOnChange(of: commitRequest) { _, _ in confirmSelection() }
    }

    /// La sélection multiple se voit (#9683) : un « Sélectionner » à droite,
    /// au-dessus de la grille — l'appui long n'en est plus le seul chemin.
    private var selectButtonRow: some View {
        HStack {
            Spacer()
            Button {
                HapticFeedback.light()
                withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { selection.activate() }
            } label: {
                Label(
                    String(localized: "composer.recent.select", defaultValue: "Sélectionner", bundle: .main),
                    systemImage: "checkmark.circle"
                )
                .font(.caption.weight(.semibold))
                .foregroundColor(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .frame(minHeight: 32)
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .adaptiveGlass(in: Capsule(), interactive: true)
        }
        .padding(.horizontal, hPadding)
        .padding(.top, MeeshySpacing.sm)
        .padding(.bottom, MeeshySpacing.xxs)
    }

    /// Remplace la grille tant que la photothèque n'est pas accessible.
    ///
    /// Deux états : jamais demandé (le tap déclenche le prompt, au moment où
    /// l'utilisateur montre son intérêt) et refus définitif (le tap ouvre les
    /// Réglages — auparavant le strip restait simplement vide, sans un mot).
    private var authorizationTile: some View {
        Button {
            HapticFeedback.light()
            if model.isAuthorizationRefused {
                MediaPermissionCoordinator.openSettings()
            } else {
                Task { await model.requestAccess() }
            }
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Image(systemName: "photo.on.rectangle.angled")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .medium))
                    .foregroundStyle(Color(hex: accentColor))
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(model.isAuthorizationRefused
                         ? String(localized: "composer.recent.accessDenied", defaultValue: "Accès aux photos refusé", bundle: .main)
                         : String(localized: "composer.recent.grantAccess", defaultValue: "Autoriser l'accès aux photos", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(Color.primary)
                    Text(model.isAuthorizationRefused
                         ? String(localized: "composer.recent.accessDenied.hint", defaultValue: "Toucher pour ouvrir les Réglages", bundle: .main)
                         : String(localized: "composer.recent.grantAccess.hint", defaultValue: "Pour retrouver vos médias récents ici", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(Color.secondary)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, hPadding)
            .padding(.vertical, MeeshySpacing.mdPlus)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Shown while multi-selecting: cancel on the left, a counting "Ajouter"
    /// confirm on the right that stages every selected item in tap order.
    /// iOS 26 renders both pills in native Liquid Glass (regular / tinted
    /// prominent) via the SDK Compatibility wrappers, grouped in a glass
    /// container so the adjacent shapes blend; earlier versions degrade to
    /// `.ultraThinMaterial` / solid accent — same layout, no behavior change.
    private var selectionBar: some View {
        AdaptiveGlassContainer(spacing: 12) {
            HStack(spacing: MeeshySpacing.smPlus) {
                Button {
                    HapticFeedback.light()
                    exitSelection()
                } label: {
                    Text(String(localized: "composer.recent.cancelSelection", defaultValue: "Annuler", bundle: .main))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                        .padding(.horizontal, MeeshySpacing.md)
                        .padding(.vertical, MeeshySpacing.xsPlus)
                }
                .buttonStyle(.plain)
                .adaptiveGlass(in: Capsule(), interactive: true)
                .accessibilityLabel(String(localized: "composer.a11y.cancelSelection", defaultValue: "Annuler la sélection", bundle: .main))

                Spacer()

                Button {
                    confirmSelection()
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        if isBatchResolving {
                            ProgressView()
                                .tint(.white)
                                .scaleEffect(0.7)
                        } else {
                            Image(systemName: "plus.circle.fill")
                                .font(.caption)
                        }
                        Text(String(localized: "composer.recent.addSelected", defaultValue: "Ajouter (\(selection.count))", bundle: .main))
                            .font(.caption.weight(.bold))
                    }
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                }
                .buttonStyle(.plain)
                .adaptiveGlassProminent(in: Capsule(), tint: Color(hex: accentColor))
                .disabled(selection.isEmpty || isBatchResolving)
                .opacity(selection.isEmpty ? 0.5 : 1)
                .accessibilityLabel(String(localized: "composer.a11y.addSelection", defaultValue: "Ajouter la sélection", bundle: .main))
            }
            .padding(.horizontal, hPadding)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xxs)
        }
    }

    /// One layout for every idiom (#8869): a four-column vertical grid sized to
    /// the REAL container width and scrolling inside the height the panel
    /// gives it. The former iPhone strip — two fixed rows scrolling sideways —
    /// sat mid-panel with a void above and below, and showed 7 media.
    private var grid: some View {
        GeometryReader { geo in
            let c = cell(forContainerWidth: geo.size.width)
            let cols = Array(repeating: GridItem(.fixed(c), spacing: spacing), count: columns)
            ScrollViewReader { proxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVGrid(columns: cols, alignment: .leading, spacing: spacing) {
                        openLibraryTile(c)
                        ForEach(samples, id: \.localIdentifier) { asset in
                            cellView(asset, size: c)
                                .onAppear { if asset.localIdentifier == samples.last?.localIdentifier { model.extendIfNeeded() } }
                                .onGeometryChange(for: Bool.self) { proxy in
                                    let frame = proxy.frame(in: .named(Self.gridSpace))
                                    return frame.maxY > 0 && frame.minY < geo.size.height
                                } action: { shown in track(asset, shown: shown) }
                                .onDisappear { track(asset, shown: false) }
                        }
                    }
                    .padding(.horizontal, hPadding)
                    .padding(.vertical, MeeshySpacing.smPlus)
                }
                .coordinateSpace(name: Self.gridSpace)
                .adaptiveOnChange(of: jump) { _, next in
                    guard let next else { return }
                    pendingJump = next
                    if !land(proxy) { model.anchor(before: next.end) }
                }
                .adaptiveOnChange(of: RecentMediaHeadKey(samples)) { _, _ in land(proxy) }
            }
        }
    }

    private static let gridSpace = "recentMedia.grid"

    /// Une cellule entre dans la fenêtre de défilement ou en sort — par sa
    /// géométrie tant que la grille la garde, par sa disparition quand la
    /// grille paresseuse la retire (un saut ne la fait jamais repasser par
    /// « hors champ ») : si la date du haut change, la poignée le suit.
    private func track(_ asset: PHAsset, shown: Bool) {
        guard let onTopDate else { return }
        let changed = shown ? visible.appear(asset.localIdentifier, date: asset.creationDate)
                            : visible.disappear(asset.localIdentifier)
        if changed { onTopDate(visible.top) }
    }

    /// Le mois tiré se pose dès que la grille porte son premier média.
    @discardableResult
    private func land(_ proxy: ScrollViewProxy) -> Bool {
        guard let target = pendingJump,
              let index = target.landing(in: samples.map(\.creationDate)) else { return false }
        pendingJump = nil
        proxy.scrollTo(samples[index].localIdentifier, anchor: .top)
        return true
    }

    private func cellView(_ asset: PHAsset, size: CGFloat) -> some View {
        RecentMediaCell(
            asset: asset,
            model: model,
            cell: size,
            accentColor: accentColor,
            isResolving: resolvingId == asset.localIdentifier,
            isAttached: attachedAssetIds.contains(asset.localIdentifier),
            badge: RecentMediaBadge.of(asset.localIdentifier, attached: attachedAssetIds, selection: selection.ids),
            canEdit: onEdit != nil,
            onTap: { tap(asset) },
            onAdd: { addSingle(asset) },
            onToggleSelect: { toggleSelection(asset) },
            onEditTap: { edit(asset) }
        )
    }

    /// Plain tap: stages the media in normal mode, toggles membership while
    /// multi-selecting.
    private func tap(_ asset: PHAsset) {
        if attachedAssetIds.contains(asset.localIdentifier) {
            refuseAttached()
            return
        }
        if selection.isActive {
            HapticFeedback.light()
            withAnimation(.spring(response: 0.25, dampingFraction: 0.8)) {
                if !selection.toggle(asset.localIdentifier) { HapticFeedback.warning() }
            }
            return
        }
        addSingle(asset)
    }

    /// `resolve` renvoie `nil` quand PhotoKit ne peut pas matérialiser l'asset :
    /// vidéo iCloud non redescendue, ralenti/timelapse rendu en `AVComposition`
    /// plutôt qu'en fichier, ou copie temporaire en échec. Ces trois cas
    /// sortaient en silence : le spinner tournait puis le tap ne faisait RIEN,
    /// sans le moindre moyen pour l'utilisateur de comprendre pourquoi son média
    /// n'arrivait pas dans les pièces jointes. Le passage par la photothèque
    /// complète (`PHPicker`, hors-process) reste la porte de sortie.
    private func announceResolutionFailure(count: Int = 1) {
        FeedbackToastManager.shared.showError(
            count > 1
                ? String(localized: "recentMedia.resolveFailed.multiple",
                         defaultValue: "\(count) médias n'ont pas pu être préparés — passez par la photothèque complète",
                         bundle: .main)
                : String(localized: "recentMedia.resolveFailed",
                         defaultValue: "Ce média n'a pas pu être préparé — passez par la photothèque complète",
                         bundle: .main)
        )
    }

    /// Une tuile déjà jointe REFUSE d'être reprise, et ne retire rien (#9683) :
    /// la pièce de la zone peut avoir été retouchée, et un toucher sur la
    /// grille ne doit jamais défaire ce travail en silence. On la retire
    /// depuis la zone d'attachement — le geste qui existe déjà —, ce qui
    /// libère la tuile.
    private func refuseAttached() {
        HapticFeedback.warning()
    }

    private func deliver(_ asset: PHAsset) async -> Bool {
        await model.deliver(asset, linked: onSelectAsset, plain: onSelect)
    }

    /// The "Ajouter" path.
    private func addSingle(_ asset: PHAsset) {
        guard resolvingId == nil, !isBatchResolving,
              !attachedAssetIds.contains(asset.localIdentifier) else { return }
        HapticFeedback.light()
        resolvingId = asset.localIdentifier
        Task {
            let delivered = await deliver(asset)
            resolvingId = nil
            if !delivered { announceResolutionFailure() }
        }
    }

    /// "Sélectionner" from the context menu: enters (or extends) the
    /// multi-selection with this asset; toggles it off when already selected.
    private func toggleSelection(_ asset: PHAsset) {
        guard !attachedAssetIds.contains(asset.localIdentifier) else { return refuseAttached() }
        HapticFeedback.medium()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            if selection.isActive {
                selection.toggle(asset.localIdentifier)
            } else {
                selection.begin(with: asset.localIdentifier)
            }
        }
    }

    private func exitSelection() {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
            selection.clear()
        }
    }

    /// Stages every selected item in tap order, then leaves selection mode.
    /// Sequential resolution keeps `resolvingId` meaningful (the spinner walks
    /// through the cells as each one lands in the attachment tray).
    private func confirmSelection() {
        guard !selection.isEmpty, !isBatchResolving else { return }
        HapticFeedback.medium()
        isBatchResolving = true
        let ids = RecentMediaAttachmentLink.fresh(selection.ids, excluding: Set(attachedAssetIds))
        Task {
            var failures = 0
            for id in ids {
                guard let asset = model.assets.first(where: { $0.localIdentifier == id }) else { continue }
                resolvingId = id
                let delivered = await deliver(asset)
                if !delivered { failures += 1 }
            }
            resolvingId = nil
            isBatchResolving = false
            exitSelection()
            if confirmsWithHostVerb { selection.activate() }
            // Un seul message pour le lot : un toast par échec noierait les
            // médias qui, eux, sont bien arrivés dans la barre de pièces jointes.
            if failures > 0 { announceResolutionFailure(count: failures) }
        }
    }

    /// "Éditer" from the context menu: resolves the asset then hands it to the
    /// host's editor flow (only reachable when `onEdit` is wired).
    private func edit(_ asset: PHAsset) {
        guard let onEdit, resolvingId == nil, !isBatchResolving else { return }
        HapticFeedback.light()
        resolvingId = asset.localIdentifier
        Task {
            let pick = await model.resolve(asset)
            resolvingId = nil
            if let pick { onEdit(pick) } else { announceResolutionFailure() }
        }
    }

    private func openLibraryTile(_ size: CGFloat) -> some View {
        Button {
            HapticFeedback.light()
            onOpenLibrary(selection.ids)
        } label: {
            ZStack {
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .fill(Color(hex: accentColor).opacity(0.12))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                            .stroke(Color(hex: accentColor).opacity(0.3), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                    )
                VStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: "photo.on.rectangle.angled")
                        .font(.title3)
                    Image(systemName: "plus")
                        .font(.caption.weight(.bold))
                }
                .foregroundColor(Color(hex: accentColor))
            }
            .frame(width: size, height: size)
        }
        .accessibilityLabel(String(localized: "composer.a11y.openFullLibrary", defaultValue: "Ouvrir toute la photothèque", bundle: .main))
    }
}
