import SwiftUI
import MeeshySDK

/// L'identité d'un chargement de `ProgressiveCachedImage` : son URL ET le
/// jeton de relance de l'hôte. Un chargement retenu par la politique ne
/// repartait que si l'URL changeait ; un média arrivé par un autre chemin
/// sous la MÊME URL laissait la vue sur son aperçu flou.
nonisolated struct ProgressiveImageLoadID: Hashable {
    let url: String?
    let reloadToken: AnyHashable?
}

/// Ce que devient la vignette d'une image dont un ThumbHash tient déjà lieu de fond (#26656).
nonisolated public enum ThumbnailStage: Sendable {
    /// Elle ne se demande que si rien d'autre ne couvre l'attente.
    case whenUncovered
    /// L'hôte l'a élue : son plein format est lourd, elle se demande toujours.
    case elected
}

public struct ProgressiveCachedImage<Placeholder: View>: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// L'arrivée des pixels : la recette `reveal` du kit, échange sec sous
    /// « Réduire les animations » (#25399).
    private var revealAnimation: Animation? {
        MeeshyMotion.animation(named: .reveal, reduce: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }
    public let thumbHash: String?
    public let thumbnailUrl: String?
    public let fullUrl: String?
    /// When `true`, bypasses `MediaDownloadPolicy` and always downloads.
    /// Use for surfaces (Feed, Posts, Stories tray) where the thumbHash is
    /// only meant as a placeholder during the network fetch — the user
    /// expects the actual image to appear automatically. Conversation media
    /// keeps the default `false`: the policy gate honours the user's
    /// per-network auto-download preference.
    public let autoLoad: Bool
    /// Taille d'affichage en points. Quand non-nil, l'image full est
    /// sous-échantillonnée au bucket de pixels couvrant `max(w,h) × scale` et
    /// résidente sous une clé NSCache dimensionnée (`fileKey#pxN`) — elle ne
    /// peut donc plus être servie à une surface plein format, ni l'inverse.
    /// Le vrai gain octets+pixels vient toujours de la sélection de variante
    /// en amont (URL plus petite passée en `fullUrl`).
    public let targetSize: CGSize?
    /// Appelé quand le plein format a été DEMANDÉ au réseau et n'est pas
    /// arrivé (404, 410, refus, panne) — jamais quand la politique de
    /// téléchargement a retenu la requête. Sans lui, un hôte n'a aucun moyen
    /// de distinguer « encore en chargement » de « n'arrivera pas » : le
    /// placeholder tournait pour toujours (#8141).
    public let onFullImageFailure: (@MainActor () -> Void)?
    /// Appelé quand le plein format est RÉSIDENT après sa résolution —
    /// téléchargé à l'instant ou déjà en cache. Ce composant télécharge par
    /// son propre chemin (le cache image), qu'aucun téléchargeur de l'hôte
    /// n'observe : sans ce signal, un hôte qui affiche « télécharger » tant que
    /// le média n'est pas sur l'appareil ne saurait jamais qu'il l'est
    /// devenu (#10370).
    public let onFullImageLoaded: (@MainActor () -> Void)?
    /// Jeton opaque de l'hôte : quand il change, les chargements repartent
    /// même si les URL n'ont pas changé — un média que la politique retenait
    /// et qu'un autre chemin vient de poser sur l'appareil.
    public let reloadToken: AnyHashable?
    /// La taille CONNUE du plein format (#14639) — voir `CachedAsyncImage.byteSize`.
    public let byteSize: Int?
    /// Sous un ThumbHash, la vignette ne se demande pas (#26656), sauf si l'hôte l'a élue.
    public let thumbnailStage: ThumbnailStage
    let imageLoader: any MediaImageLoading
    public let placeholder: () -> Placeholder

    @State private var thumbHashImage: UIImage?
    @State private var thumbnailImage: UIImage?
    @State private var fullImage: UIImage?
    /// Temporise le placeholder : il ne s'affiche qu'après un court délai de
    /// grâce. Une image présente sur l'appareil (cache disque) est chargée
    /// avant ce délai, donc le placeholder — souvent un `ProgressView` — ne
    /// flashe jamais pour un média déjà vu.
    @State private var showPlaceholder = false
    /// Ce que fait réellement le plein format : le placeholder ne balaie que
    /// pendant un vrai chargement, jamais sur un échec ni sur une image que la
    /// politique de téléchargement retient en attendant un geste (#9869).
    @State private var fetchDeferredByPolicy = false
    @State private var fetchFailed = false
    /// Même état pour la vignette, qui ne décide que lorsqu'aucun plein
    /// format n'est demandé.
    @State private var thumbnailDeferredByPolicy = false
    @State private var thumbnailFailed = false
    /// Le média dont l'état ci-dessus parle. Les chargements suivent LUI, jamais les adresses reçues : une cellule
    /// recyclée oublie d'abord les images du média précédent, puis demande celles du suivant (#26656).
    @State private var followed: ProgressiveMedia
    public init(
        thumbHash: String? = nil,
        thumbnailUrl: String?,
        fullUrl: String?,
        autoLoad: Bool = false,
        targetSize: CGSize? = nil,
        onFullImageFailure: (@MainActor () -> Void)? = nil,
        onFullImageLoaded: (@MainActor () -> Void)? = nil,
        reloadToken: AnyHashable? = nil,
        byteSize: Int? = nil,
        thumbnailStage: ThumbnailStage = .whenUncovered,
        imageLoader: any MediaImageLoading = CoordinatorImageLoader.images,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        self.reloadToken = reloadToken
        self.byteSize = byteSize
        self.thumbnailStage = thumbnailStage
        self.imageLoader = imageLoader
        self.thumbHash = thumbHash
        self.thumbnailUrl = thumbnailUrl
        self.fullUrl = fullUrl
        self.autoLoad = autoLoad
        self.targetSize = targetSize
        self.onFullImageFailure = onFullImageFailure
        self.onFullImageLoaded = onFullImageLoaded
        self.placeholder = placeholder
        _followed = State(initialValue: ProgressiveMedia(thumbnailUrl: thumbnailUrl, full: ProgressiveFullSource(url: fullUrl, thumbHash: thumbHash)))

        // Tier 2: le full image déjà en MÉMOIRE peuple l'état sync — pas de
        // transition thumbnail→full visible. Variante dimensionnée (slot par
        // bucket de pixels) d'abord quand un `targetSize` est fourni, sinon le
        // slot plein format. Jamais le disque (#10354) : le décodage d'un
        // fichier dans l'init figeait le geste des réels ; le `.task` le lit
        // hors du fil principal, et le préchargement des posters le met en
        // mémoire avant que la page ne monte.
        let cachedFull: UIImage?
        if let fullUrl, !fullUrl.isEmpty {
            let resolved = MeeshyConfig.resolveMediaURL(fullUrl)?.absoluteString ?? fullUrl
            cachedFull = targetSize.flatMap {
                DiskCacheStore.cachedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fitting($0)))
            } ?? WarmImageProbe.residentImage(for: resolved)
        } else {
            cachedFull = nil
        }
        _fullImage = State(initialValue: cachedFull)

        // Tier 1: idem pour le thumbnail si le full n'est pas encore disponible.
        if cachedFull == nil, let thumbnailUrl, !thumbnailUrl.isEmpty {
            let resolved = MeeshyConfig.resolveMediaURL(thumbnailUrl)?.absoluteString ?? thumbnailUrl
            _thumbnailImage = State(initialValue: WarmImageProbe.residentImage(for: resolved))
        }

        // Tier 0: decode ThumbHash instantly (< 0.1ms, always available if provided)
        if cachedFull == nil {
            _thumbHashImage = State(initialValue: Self.backdrop(thumbHash))
        }
    }

    private static func backdrop(_ thumbHash: String?) -> UIImage? {
        guard let thumbHash, !thumbHash.isEmpty else { return nil }
        return UIImage.fromThumbHash(thumbHash)
    }

    public var body: some View {
        ZStack {
            if let fullImage {
                Image(uiImage: fullImage)
                    .resizable()
                    .transition(.opacity)
            } else if let thumbnailImage {
                Image(uiImage: thumbnailImage)
                    .resizable()
                    .transition(.opacity)
            } else if let thumbHashImage {
                Image(uiImage: thumbHashImage)
                    .resizable()
                    .interpolation(.low)
                    .transition(.opacity)
            } else if showPlaceholder {
                placeholder()
                    .loadingSheenPhase(placeholderPhase)
            } else {
                // Délai de grâce : pendant ~200 ms on n'affiche rien (transparent)
                // plutôt que le placeholder. Une image en cache disque charge
                // avant — aucun flash de loader pour un média déjà sur l'appareil.
                Color.clear
            }
        }
        .animation(revealAnimation, value: fullImage != nil)
        .animation(revealAnimation, value: thumbnailImage != nil)
        .task(id: ProgressiveImageLoadID(url: followed.thumbnailUrl, reloadToken: reloadToken)) {
            guard fullImage == nil else { return }
            await loadThumbnail(fullImageIsComing: awaitsFullImage)
        }
        .task(id: ProgressiveImageLoadID(url: followed.full.url, reloadToken: reloadToken)) {
            await loadFullImage()
        }
        .task(id: fullUrl) {
            showPlaceholder = false
            guard await cancellableSleep(for: .milliseconds(200)) else { return }
            showPlaceholder = true
        }
        .adaptiveOnChange(of: media) { former, next in
            if former.thumbnailUrl != next.thumbnailUrl { followThumbnail(next.thumbnailUrl) }
            if former.full != next.full { followFullImage(from: former.full, to: next.full) }
            followed = next
        }
    }

    private var media: ProgressiveMedia {
        ProgressiveMedia(thumbnailUrl: thumbnailUrl, full: ProgressiveFullSource(url: fullUrl, thumbHash: thumbHash))
    }

    private func followThumbnail(_ newUrl: String?) {
        // Sous un plein format, elle ne se voit pas : l'ancienne ne reste pas pour recouvrir le média suivant (#26656).
        guard fullImage == nil, let newUrl, !newUrl.isEmpty else { thumbnailImage = nil; return }
        let resolved = MeeshyConfig.resolveMediaURL(newUrl)?.absoluteString ?? newUrl
        thumbnailImage = WarmImageProbe.warmedImage(for: resolved)
    }

    private func followFullImage(from former: ProgressiveFullSource, to next: ProgressiveFullSource) {
        // Le fond suit le média : aucune vignette ne recouvre plus celui d'une cellule recyclée (#26656).
        if former.thumbHash != next.thumbHash || thumbHashImage == nil { thumbHashImage = Self.backdrop(next.thumbHash) }
        guard let newUrl = next.url, !newUrl.isEmpty else { fullImage = nil; return }
        let resolved = MeeshyConfig.resolveMediaURL(newUrl)?.absoluteString ?? newUrl
        let cached = WarmImageProbe.warmedImage(for: resolved, maxPixelSize: targetSize.map { DecodeBudget.maxPixelWidth(for: .fitting($0)) })
        if let cached {
            fullImage = cached
        } else if !ProgressiveFullSource.holdsImage(from: former, to: next) {
            fullImage = nil
        }
    }

    private var placeholderPhase: LoadingSheenPhase {
        guard (fullUrl ?? "").isEmpty else {
            return LoadingSheenLaw.phase(
                hasURL: true,
                fetchDeferredByPolicy: fetchDeferredByPolicy,
                fetchFailed: fetchFailed
            )
        }
        return LoadingSheenLaw.phase(
            hasURL: !(thumbnailUrl ?? "").isEmpty,
            fetchDeferredByPolicy: thumbnailDeferredByPolicy,
            fetchFailed: thumbnailFailed
        )
    }

    /// Returns `true` for `file://` URLs — local sandbox media that must never
    /// be subject to the network policy gate. Mirror of
    /// `CachedAsyncImage.isLocalFileURL` so the gate logic reads the same.
    nonisolated static func isLocalFileURL(_ urlString: String) -> Bool {
        urlString.hasPrefix("file://")
    }

    /// La question du réseau pour UNE adresse résolue, la même pour la vignette et le plein format.
    private func isWithheld(_ resolved: String) -> Bool {
        MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: autoLoad,
            isLocalFileURL: ProgressiveCachedImage.isLocalFileURL(resolved),
            hasLocalCacheHit: LocalImagePresence.isOnDevice(resolvedURL: resolved),
            policyAllowsAutoLoad: MediaDownloadPolicy.shouldAutoLoadImage(byteSize: byteSize)
        )
    }

    private var awaitsFullImage: Bool { !(fullUrl ?? "").isEmpty }

    private func asksForThumbnail(fullImageIsComing: Bool) -> Bool {
        guard let thumbnailUrl, !thumbnailUrl.isEmpty else { return false }
        return MediaFetchGate.asksForThumbnail(
            hasBackdrop: Self.backdrop(thumbHash) != nil,
            fullImageIsComing: fullImageIsComing,
            stage: thumbnailStage,
            isOnDevice: thumbnailUrl != fullUrl
                && LocalImagePresence.isOnDevice(resolvedURL: MeeshyConfig.resolveMediaURL(thumbnailUrl)?.absoluteString ?? thumbnailUrl)
        )
    }

    /// Le plein format n'arrive pas : la vignette que le ThumbHash dispensait de demander prend sa place, au lieu
    /// d'un flou sans fin.
    private func loadThumbnailInstead() async {
        guard thumbnailUrl != fullUrl, !asksForThumbnail(fullImageIsComing: true) else { return }
        await loadThumbnail(fullImageIsComing: false)
    }

    private func loadThumbnail(fullImageIsComing: Bool) async {
        thumbnailDeferredByPolicy = false
        thumbnailFailed = false
        guard let thumbnailUrl, !thumbnailUrl.isEmpty, thumbnailImage == nil,
              asksForThumbnail(fullImageIsComing: fullImageIsComing) else { return }
        let resolved = MeeshyConfig.resolveMediaURL(thumbnailUrl)?.absoluteString ?? thumbnailUrl
        // Policy gate: skip network fetch when auto-download is disallowed
        // and the thumbnail isn't already on disk. The thumbHash + parent
        // placeholder remain visible — no spinner, no missing media. A
        // manual tap (fullscreen) bypasses this gate via the parent's own
        // download trigger. `file://` URLs and on-disk hits bypass the gate:
        // they are zero-network reads. `autoLoad` also bypasses the gate so
        // Feed/Posts/Stories don't leave the thumbHash visible indefinitely.
        if isWithheld(resolved) {
            thumbnailDeferredByPolicy = true
            return
        }
        let loaded = await imageLoader.image(for: resolved)
        guard !Task.isCancelled else { return }
        guard let loaded else {
            thumbnailFailed = true
            return
        }
        if fullImage == nil {
            withAnimation(revealAnimation) { thumbnailImage = loaded }
        }
    }

    private func loadFullImage() async {
        fetchDeferredByPolicy = false
        fetchFailed = false
        guard let fullUrl, !fullUrl.isEmpty else { return }
        let resolved = MeeshyConfig.resolveMediaURL(fullUrl)?.absoluteString ?? fullUrl
        if fullImage != nil {
            let sizedResident = targetSize.map {
                DiskCacheStore.cachedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fitting($0))) != nil
            } ?? false
            if sizedResident || DiskCacheStore.cachedImage(for: resolved) != nil {
                onFullImageLoaded?()
                return
            }
        }
        // Policy gate (full image): skip network fetch when auto-download is
        // disallowed. ThumbHash + thumbnail (if cached) keep the bubble
        // visually filled; the user can tap to open fullscreen which will
        // trigger an explicit download. `file://` URLs and on-disk hits
        // bypass the gate: they are zero-network reads. `autoLoad` also
        // bypasses the gate (Feed/Posts/Stories want eager display).
        if isWithheld(resolved) {
            fetchDeferredByPolicy = true
            return
        }
        let loaded = await CachedImageFetch.load(resolved, targetSize: targetSize, using: imageLoader)
        guard !Task.isCancelled else { return }
        guard let loaded else {
            fetchFailed = true
            onFullImageFailure?()
            await loadThumbnailInstead()
            return
        }
        withAnimation(revealAnimation) { fullImage = loaded }
        onFullImageLoaded?()
    }
}

/// Le média qu'une `ProgressiveCachedImage` montre : sa vignette et son plein format.
nonisolated struct ProgressiveMedia: Equatable {
    let thumbnailUrl: String?
    let full: ProgressiveFullSource
}

/// Ce que le plein format d'une `ProgressiveCachedImage` affiche, et l'empreinte
/// du média qui le dit.
nonisolated struct ProgressiveFullSource: Equatable {
    let url: String?
    let thumbHash: String?

    /// #25459 — **le MÊME média qui change d'adresse garde son image.** L'accusé
    /// d'un envoi remplace `file://…` par l'adresse servie, puis le cache par
    /// sa variante : l'image affichée reste jusqu'à ce que la nouvelle adresse
    /// soit résidente, au lieu de retomber sur le flou le temps d'un chargement.
    /// Le même média se reconnaît à son empreinte (`thumbHash`, calculée à
    /// l'envoi et servie telle quelle) : une cellule recyclée pour un AUTRE
    /// message n'hérite jamais de l'image du précédent.
    static func holdsImage(from former: ProgressiveFullSource, to next: ProgressiveFullSource) -> Bool {
        guard let hash = next.thumbHash, !hash.isEmpty, former.thumbHash == hash else { return false }
        return former.url?.isEmpty == false && former.url != next.url
    }
}
