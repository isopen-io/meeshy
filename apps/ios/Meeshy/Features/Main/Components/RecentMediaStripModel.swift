import SwiftUI
import Photos
import AVFoundation
import UIKit
import os
import MeeshySDK
import MeeshyUI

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

// ============================================================================
// MARK: - RecentMediaHeadFetching
// ============================================================================

/// La lecture de la tête de photothèque, isolée pour être mesurable (#22104).
///
/// `nonisolated` et synchrone : elle est appelée depuis `readHead`, hors du
/// fil principal — c'est sur lui que `PHAsset.fetchAssets` gelait (+)
/// (hang MetricKit F1000D16, 0,4 s).
nonisolated protocol RecentMediaHeadFetching: Sendable {
    /// `false` pour un lecteur qui n'a pas de photothèque à observer.
    var observesLibraryChanges: Bool { get }
    func fetchHead(limit: Int) -> [PHAsset]
    /// La tête sous un filtre de la grille (`RecentMediaFilter`).
    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset]
}

nonisolated extension RecentMediaHeadFetching {
    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset] {
        let head = fetchHead(limit: limit)
        guard filter != .all else { return head }
        return head.filter { filter.admits(mediaType: $0.mediaType, isFavorite: $0.isFavorite) }
    }
}

nonisolated struct PhotoKitRecentMediaHeadFetcher: RecentMediaHeadFetching {
    var observesLibraryChanges: Bool { true }

    func fetchHead(limit: Int) -> [PHAsset] {
        fetchHead(limit: limit, filter: .all)
    }

    func fetchHead(limit: Int, filter: RecentMediaFilter) -> [PHAsset] {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.fetchLimit = limit
        options.predicate = filter.predicate
        let result = PHAsset.fetchAssets(with: options)
        var fetched: [PHAsset] = []
        fetched.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in fetched.append(asset) }
        return fetched
    }
}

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
    /// Le filtre de la grille ; en changer relit la tête depuis la première page.
    private(set) var filter: RecentMediaFilter = .all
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
        if filter != self.filter {
            self.filter = filter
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

    /// Panneau fermé : plus d'observation de la photothèque, plus de
    /// relecture armée, fenêtre de vignettes relâchée. La tête reste servie
    /// pour la réouverture, que `load()` revalidera.
    func suspend() {
        isActive = false
        needsRefetch = false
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
        let filter = self.filter
        headFetch = Task(priority: .userInitiated) { [weak self] in
            let head = await Self.readHead(using: fetcher, limit: limit, filter: filter)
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
                                             filter: RecentMediaFilter) async -> sending [PHAsset] {
        let interval = signposter.beginInterval("RecentMedia.headFetch")
        defer { signposter.endInterval("RecentMedia.headFetch", interval) }
        return fetcher.fetchHead(limit: limit, filter: filter)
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
