import SwiftUI
import MeeshySDK

public struct CachedAsyncImage<Placeholder: View>: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// L'arrivée des pixels : la recette `reveal` du kit, échange sec sous
    /// « Réduire les animations » (#25399).
    private var revealAnimation: Animation? {
        MeeshyMotion.animation(named: .reveal, reduce: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }
    public let urlString: String?
    /// Optional rendered size (in SwiftUI points) used for downsampling.
    /// When provided the image is decoded at `max(width, height) × screenScale`
    /// pixels instead of the pipeline's default 1200 px cap, keeping small
    /// thumbnails (avatars, covers) from allocating full-resolution bitmaps.
    /// Pass `nil` (default) to keep the existing behaviour unchanged.
    public let targetSize: CGSize?
    /// Optional base64 ThumbHash. When provided and the full image is not yet
    /// resident, its decoded ~32 px blur is shown instead of the bare
    /// placeholder — the bubble fills in instantly with a recognisable preview
    /// rather than an empty shimmer while the network fetch runs.
    public let thumbHash: String?
    /// When `false`, the loading spinner and the failure retry button are
    /// never rendered — the view silently stays on the thumbHash blur or the
    /// caller's placeholder. Use for decorative surfaces (fullscreen
    /// backdrops, interstitials) where a centered spinner/retry control would
    /// read as UI chrome bleeding through the content. Defaults to `true`
    /// (existing behaviour).
    public let showsStatusOverlays: Bool
    /// When `true`, bypasses `MediaDownloadPolicy` and always fetches over the
    /// network — mirrors `ProgressiveCachedImage.autoLoad`. A manual, explicit
    /// user action (opening the fullscreen viewer) overrides the ambient
    /// auto-download gate (contract §14.1: "un tap manuel outrepasse la
    /// politique réseau") — without this the fullscreen spinner never
    /// resolves in Low Data Mode / data-saver conditions. Defaults to `false`
    /// (existing gated behaviour for inline bubble thumbnails).
    public let autoLoad: Bool
    /// La taille CONNUE du média : sous `MediaDownloadPolicyEngine.smallMediaAutoDownloadBytes`,
    /// il se charge quel que soit le réseau (#14639). `nil` = inconnue.
    public let byteSize: Int?
    let imageLoader: any MediaImageLoading
    public let placeholder: () -> Placeholder

    @State private var image: UIImage?
    @State private var thumbHashImage: UIImage?
    @State private var isLoading = false
    @State private var hasFailed = false
    /// La politique de téléchargement a retenu la requête : rien ne charge
    /// tant qu'un geste ne la demande pas (#9869).
    @State private var isDeferred = false
    @State private var retryCount = 0

    public init(
        url urlString: String?,
        targetSize: CGSize? = nil,
        thumbHash: String? = nil,
        showsStatusOverlays: Bool = true,
        autoLoad: Bool = false,
        byteSize: Int? = nil,
        imageLoader: any MediaImageLoading = CoordinatorImageLoader.images,
        @ViewBuilder placeholder: @escaping () -> Placeholder
    ) {
        self.urlString = urlString
        self.byteSize = byteSize
        self.targetSize = targetSize
        self.thumbHash = thumbHash
        self.showsStatusOverlays = showsStatusOverlays
        self.autoLoad = autoLoad
        self.imageLoader = imageLoader
        self.placeholder = placeholder
        let cachedFull: UIImage?
        if let urlString, !urlString.isEmpty {
            let resolved = MeeshyConfig.resolveMediaURL(urlString)?.absoluteString ?? urlString
            // Variante dimensionnée d'abord : le slot rempli par un chargement
            // `targetSize` précédent (clé par bucket de pixels), sinon le slot
            // plein format. MÉMOIRE seule (#10354) : l'init n'est pas le lieu
            // d'un décodage disque — le `.task` le fait hors du fil principal.
            if let targetSize,
               let sized = DiskCacheStore.cachedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fitting(targetSize))) {
                cachedFull = sized
            } else {
                cachedFull = WarmImageProbe.residentImage(for: resolved)
            }
        } else {
            cachedFull = nil
        }
        _image = State(initialValue: cachedFull)
        if cachedFull == nil, let thumbHash, !thumbHash.isEmpty {
            _thumbHashImage = State(initialValue: UIImage.fromThumbHash(thumbHash))
        }
    }

    public var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable()
            } else if hasFailed {
                thumbHashBackdrop {
                    if showsStatusOverlays {
                        Button {
                            hasFailed = false
                            retryCount += 1
                        } label: {
                            VStack(spacing: MeeshySpacing.xs) {
                                Image(systemName: "arrow.clockwise.circle.fill")
                                    .font(.system(size: MeeshyIconSize.xxl, weight: .medium))
                                    .foregroundStyle(.white.opacity(MeeshyOpacity.heavy))
                                Text(String(localized: "common.retry", defaultValue: "Réessayer", bundle: .module))
                                    .font(.system(size: MeeshyFont.captionSize, weight: .semibold))
                                    .foregroundStyle(.white.opacity(MeeshyOpacity.strong))
                            }
                        }
                    }
                }
            } else {
                thumbHashBackdrop {
                    if isLoading && showsStatusOverlays { ProgressView().tint(.white.opacity(0.6)) }
                }
            }
        }
        .task(id: "\(urlString ?? "")_\(retryCount)") { await loadImage(for: urlString) }
        .adaptiveOnChange(of: urlString) { _, newUrl in
            hasFailed = false
            isDeferred = false
            guard let newUrl, !newUrl.isEmpty else {
                image = nil
                thumbHashImage = nil
                return
            }
            let resolved = MeeshyConfig.resolveMediaURL(newUrl)?.absoluteString ?? newUrl
            // Idem qu'a l'init : variante dimensionnée d'abord, puis warm sync
            // (NSCache puis disque) pour que les cellules reutilisees au scroll
            // ne flashent pas leur thumbHash quand la nouvelle URL est deja sur
            // disque.
            let cached = WarmImageProbe.warmedImage(for: resolved, maxPixelSize: targetSize.map { DecodeBudget.maxPixelWidth(for: .fitting($0)) })
            image = cached
            // Refresh the ThumbHash blur for the new url — cells are reused, so
            // stale @State from the previous message must not bleed through.
            thumbHashImage = (cached == nil)
                ? thumbHash.flatMap { $0.isEmpty ? nil : UIImage.fromThumbHash($0) }
                : nil
        }
    }

    /// While the full image loads, render the decoded ThumbHash blur when one
    /// is available; otherwise fall back to the caller's placeholder. The
    /// supplied `overlay` (spinner / retry button) is layered on top.
    @ViewBuilder
    private func thumbHashBackdrop<Overlay: View>(@ViewBuilder overlay: () -> Overlay) -> some View {
        if let thumbHashImage {
            Image(uiImage: thumbHashImage)
                .resizable()
                .interpolation(.low)
                .overlay { overlay() }
        } else {
            placeholder()
                .loadingSheenPhase(placeholderPhase)
                .overlay { overlay() }
        }
    }

    /// Ce que le placeholder doit dire : seul un chargement réel fait balayer
    /// son reflet (#9869).
    private var placeholderPhase: LoadingSheenPhase {
        LoadingSheenLaw.phase(
            hasURL: !(urlString ?? "").isEmpty,
            fetchDeferredByPolicy: isDeferred,
            fetchFailed: hasFailed
        )
    }

    /// Returns `true` for `file://` URLs — local sandbox media that must never
    /// be subject to the network policy gate. The bytes are already on device;
    /// no download can ever happen.
    nonisolated static func isLocalFileURL(_ urlString: String) -> Bool {
        urlString.hasPrefix("file://")
    }

    private func loadImage(for currentUrlString: String?) async {
        guard let currentUrlString, !currentUrlString.isEmpty else { return }

        let resolved = MeeshyConfig.resolveMediaURL(currentUrlString)?.absoluteString ?? currentUrlString
        if image != nil {
            let sizedResident = targetSize.map {
                DiskCacheStore.cachedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fitting($0))) != nil
            } ?? false
            if sizedResident || DiskCacheStore.cachedImage(for: resolved) != nil { return }
        }

        // Policy gate: when the image isn't already on disk and the user's
        // preference + current network condition disallow auto-download for
        // images, leave the thumbHash / placeholder in place. A manual tap
        // (e.g. fullscreen open) overrides this and forces a fetch — that's
        // handled at the parent (spec §14.1). Cached avatars and banners
        // bypass this check (they go through CachedAvatarImage /
        // CachedBannerImage which intentionally remain ungated).
        //
        // BYPASSES (zero-network reads):
        //  - `file://` URLs : local sandbox media (optimistic capture / picked
        //    file). No download possible — gating these would freeze the bubble
        //    on its placeholder even though the bytes are right there.
        //  - On-disk cache hit : an already-adopted media (post-ACK or seeded
        //    by `cacheImageForPreview`) is just a disk read. Gating would force
        //    the user to wait until network conditions improve to see media
        //    they already have on device.
        if MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: autoLoad,
            isLocalFileURL: Self.isLocalFileURL(resolved),
            hasLocalCacheHit: LocalImagePresence.isOnDevice(resolvedURL: resolved),
            policyAllowsAutoLoad: MediaDownloadPolicy.shouldAutoLoadImage(byteSize: byteSize)
        ) {
            isDeferred = true
            return
        }

        isLoading = true; hasFailed = false; isDeferred = false
        let loaded = await CachedImageFetch.load(resolved, targetSize: targetSize, using: imageLoader)
        if !Task.isCancelled {
            if let loaded, self.urlString == currentUrlString {
                withAnimation(revealAnimation) { self.image = loaded }
            } else if loaded == nil {
                hasFailed = true
            }
        }
        if !Task.isCancelled { isLoading = false }
    }
}

/// Internal helper that hides the singleton plumbing for the image policy
/// gate. Both `CachedAsyncImage` and `ProgressiveCachedImage` call this
/// before issuing a network fetch — when it returns `false`, the view stays
/// on the thumbHash / thumbnail / placeholder and the bytes are saved.
@MainActor
enum MediaDownloadPolicy {
    static func shouldAutoLoadImage(byteSize: Int? = nil) -> Bool {
        MediaDownloadPolicyEngine.shouldAutoDownload(
            kind: .image,
            condition: NetworkConditionMonitor.shared.condition,
            prefs: MediaDownloadPreferencesStore.shared.preferences,
            byteSize: byteSize
        )
    }
}

/// Pure, synchronous decision extracted from the network-fetch gate that used
/// to be copy-pasted 3× (`CachedAsyncImage.loadImage`,
/// `ProgressiveCachedImage.loadThumbnail`, `.loadFullImage`). Every signal is
/// a plain parameter — no singleton reads inside the gate itself — so the
/// "cache → policy → download" cascade is expressed in exactly one place and
/// is unit-testable without MainActor/SwiftUI hosting (SDK-purity: callers
/// still resolve `policyAllowsAutoLoad` via `MediaDownloadPolicy`, an already
/// SDK-legitimate composition of `MediaDownloadPolicyEngine` +
/// `NetworkConditionMonitor` + `MediaDownloadPreferencesStore`).
/// **Une image est sur l'appareil quand la lire ne coûte aucun octet réseau** :
/// fichier dans le cache image, ou plein format décodé en mémoire. C'est le
/// critère exact qui lève la politique de téléchargement des vues d'image —
/// un hôte qui choisit une URL « déjà là » la lit ici pour être sûr que la
/// vue la chargera sans attendre un geste.
public enum LocalImagePresence {
    nonisolated public static func isOnDevice(resolvedURL: String) -> Bool {
        CacheCoordinator.imageLocalFileURL(for: resolvedURL) != nil
            || DiskCacheStore.cachedImage(for: resolvedURL) != nil
    }
}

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

enum MediaFetchGate {
    /// **Un ThumbHash couvre l'attente : la vignette ne se demande plus** (#26656). Deux requêtes partaient pour une image,
    /// la seconde recouvrant la première avant qu'on ait pu la voir. La vignette reste l'image quand aucun plein format
    /// ne vient, et se montre toujours quand elle est déjà sur l'appareil : elle ne coûte alors aucune requête.
    nonisolated static func asksForThumbnail(
        hasBackdrop: Bool,
        fullImageIsComing: Bool,
        stage: ThumbnailStage,
        isOnDevice: @autoclosure () -> Bool
    ) -> Bool {
        !hasBackdrop || !fullImageIsComing || stage == .elected || isOnDevice()
    }

    /// Les deux dernières questions (le disque, la politique) ne se posent que si les premières n'ont pas tranché :
    /// un chargement forcé ne coûte aucun `stat` sur le fil principal (#25254).
    nonisolated static func shouldSkipNetworkFetch(
        autoLoad: Bool,
        isLocalFileURL: Bool,
        hasLocalCacheHit: @autoclosure () -> Bool,
        policyAllowsAutoLoad: @autoclosure () -> Bool
    ) -> Bool {
        !autoLoad && !isLocalFileURL && !hasLocalCacheHit() && !policyAllowsAutoLoad()
    }
}

extension CachedAsyncImage where Placeholder == Color {
    public init(
        url urlString: String?,
        targetSize: CGSize? = nil,
        thumbHash: String? = nil,
        imageLoader: any MediaImageLoading = CoordinatorImageLoader.images
    ) {
        self.init(url: urlString, targetSize: targetSize, thumbHash: thumbHash, imageLoader: imageLoader) { Color.gray.opacity(0.2) }
    }
}

public struct CachedAvatarImage: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// L'arrivée des pixels : la recette `reveal` du kit, échange sec sous
    /// « Réduire les animations » (#25399).
    private var revealAnimation: Animation? {
        MeeshyMotion.animation(named: .reveal, reduce: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }
    public let urlString: String?
    public let thumbHash: String?
    public let name: String
    public let size: CGFloat
    public let accentColor: String
    public let secondaryColor: String?
    let imageLoader: any MediaImageLoading

    @State private var image: UIImage?
    @State private var thumbHashImage: UIImage?
    /// L'adresse que la vue sert MAINTENANT, lue dans l'état partagé et non dans la copie figée
    /// de la vue : une cellule recyclée change d'auteur pendant qu'un portrait est en route.
    @State private var servedURL: String?

    public init(urlString: String?, thumbHash: String? = nil, name: String, size: CGFloat, accentColor: String, secondaryColor: String? = nil, imageLoader: any MediaImageLoading = CoordinatorImageLoader.images) {
        self.urlString = urlString; self.thumbHash = thumbHash; self.name = name; self.size = size; self.accentColor = accentColor
        self.secondaryColor = secondaryColor
        self.imageLoader = imageLoader

        let cachedFull: UIImage?
        if let urlString, !urlString.isEmpty {
            cachedFull = WarmImageProbe.warmedImage(for: AvatarImageWarmup.cacheKey(for: urlString), maxPixelSize: AvatarImageWarmup.maxPixelSize(forAvatarOf: size))
        } else {
            cachedFull = nil
        }
        _image = State(initialValue: cachedFull)
        _thumbHashImage = State(initialValue: cachedFull == nil ? Self.waitingBlur(urlString: urlString, thumbHash: thumbHash) : nil)
    }

    public var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fill)
            } else if let thumbHashImage {
                Image(uiImage: thumbHashImage).resizable().aspectRatio(contentMode: .fill)
            } else { initialsFallback }
        }
        .frame(width: size, height: size).clipShape(Circle())
        .task(id: urlString) { await loadAvatar(for: urlString) }
        .adaptiveOnChange(of: urlString) { _, newUrl in
            guard let newUrl, !newUrl.isEmpty else {
                image = nil
                thumbHashImage = nil
                return
            }
            image = WarmImageProbe.warmedImage(for: AvatarImageWarmup.cacheKey(for: newUrl), maxPixelSize: AvatarImageWarmup.maxPixelSize(forAvatarOf: size))
            thumbHashImage = image == nil ? Self.waitingBlur(urlString: newUrl, thumbHash: thumbHash) : nil
        }
    }

    /// Le flou d'attente n'annonce qu'une photo À VENIR : sans URL, la personne
    /// n'a pas de photo et le cercle montre ses initiales (#12568).
    static func waitingBlur(urlString: String?, thumbHash: String?) -> UIImage? {
        guard let urlString, !urlString.isEmpty, let thumbHash, !thumbHash.isEmpty else { return nil }
        return UIImage.fromThumbHash(thumbHash)
    }

    /// Les initiales d'attente ET d'échec sont celles d'un avatar sans photo :
    /// une seule dérivation, `MeeshyAvatar.initials(for:)`.
    nonisolated public static func fallbackInitials(for name: String) -> String {
        MeeshyAvatar.initials(for: name)
    }

    private var initialsFallback: some View {
        AvatarInitialsFace(
            initials: Self.fallbackInitials(for: name),
            accent: accentColor, secondary: secondaryColor,
            size: size, fontSize: size * 0.38
        )
    }

    private func loadAvatar(for currentUrlString: String?) async {
        servedURL = currentUrlString
        guard let currentUrlString, !currentUrlString.isEmpty else { return }
        let resolved = AvatarImageWarmup.cacheKey(for: currentUrlString)
        let maxPixel = AvatarImageWarmup.maxPixelSize(forAvatarOf: size)
        if image != nil,
           DiskCacheStore.cachedImage(for: resolved, maxPixelSize: maxPixel) != nil
            || DiskCacheStore.cachedImage(for: resolved) != nil { return }
        // `self.urlString` est celle de la copie figée au lancement : la comparer à l'adresse
        // chargée est toujours vrai. Seul l'état dit que la cellule, recyclée, montre désormais
        // quelqu'un d'autre — un portrait arrivé en retard se jette (#24678).
        guard let loaded = await imageLoader.image(for: resolved, maxPixelSize: maxPixel),
              !Task.isCancelled, servedURL == currentUrlString else { return }
        withAnimation(revealAnimation) { self.image = loaded }
    }
}

public struct CachedBannerImage: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// L'arrivée des pixels : la recette `reveal` du kit, échange sec sous
    /// « Réduire les animations » (#25399).
    private var revealAnimation: Animation? {
        MeeshyMotion.animation(named: .reveal, reduce: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }
    public let urlString: String?
    public let thumbHash: String?
    public let fallbackColor: String
    public let height: CGFloat
    let imageLoader: any MediaImageLoading
    private var surface: EntityBannerSurface? = nil

    @State private var image: UIImage?
    @State private var thumbHashImage: UIImage?

    /// La bannière d'une ENTITÉ (#22624) : elle prend la hauteur que la loi donne à sa `surface` pour la largeur qu'on
    /// lui propose, au lieu d'une cote remise par l'hôte. Le décodage vise la plus grande hauteur de la surface.
    public init(urlString: String?, thumbHash: String? = nil, fallbackColor: String, surface: EntityBannerSurface, imageLoader: any MediaImageLoading = CoordinatorImageLoader.images) {
        self.init(urlString: urlString, thumbHash: thumbHash, fallbackColor: fallbackColor, height: EntityBannerLayout.maxHeight(surface), imageLoader: imageLoader)
        self.surface = surface
    }

    public init(urlString: String?, thumbHash: String? = nil, fallbackColor: String, height: CGFloat, imageLoader: any MediaImageLoading = CoordinatorImageLoader.images) {
        self.urlString = urlString; self.thumbHash = thumbHash; self.fallbackColor = fallbackColor; self.height = height
        self.imageLoader = imageLoader
        
        let cachedFull: UIImage?
        if let urlString, !urlString.isEmpty {
            let resolved = MeeshyConfig.resolveMediaURL(urlString)?.absoluteString ?? urlString
            cachedFull = WarmImageProbe.warmedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fullBleed(height: height)))
        } else {
            cachedFull = nil
        }
        _image = State(initialValue: cachedFull)

        if cachedFull == nil, let thumbHash, !thumbHash.isEmpty {
            _thumbHashImage = State(initialValue: UIImage.fromThumbHash(thumbHash))
        }
    }

    public var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fill)
            } else if let thumbHashImage {
                Image(uiImage: thumbHashImage).resizable().aspectRatio(contentMode: .fill)
            } else {
                let color = Color(hex: fallbackColor)
                LinearGradient(colors: [color.opacity(MeeshyOpacity.intense), color.opacity(0.4)], startPoint: .topLeading, endPoint: .bottomTrailing)
            }
        }
        .modifier(CachedBannerFrame(surface: surface, height: height)).clipped()
        .task(id: urlString) { await loadBanner(for: urlString) }
        .adaptiveOnChange(of: urlString) { _, newUrl in
            guard let newUrl, !newUrl.isEmpty else {
                image = nil
                return
            }
            let resolved = MeeshyConfig.resolveMediaURL(newUrl)?.absoluteString ?? newUrl
            if let cached = WarmImageProbe.warmedImage(for: resolved, maxPixelSize: DecodeBudget.maxPixelWidth(for: .fullBleed(height: height))) {
                image = cached
            } else {
                image = nil
            }
        }
    }

    private func loadBanner(for currentUrlString: String?) async {
        guard let currentUrlString, !currentUrlString.isEmpty else { return }
        let resolved = MeeshyConfig.resolveMediaURL(currentUrlString)?.absoluteString ?? currentUrlString
        if image != nil && DiskCacheStore.cachedImage(for: resolved) != nil { return }
        let maxPixel = DecodeBudget.maxPixelWidth(for: .fullBleed(height: height))
        guard let loaded = await imageLoader.image(for: resolved, maxPixelSize: maxPixel),
              !Task.isCancelled else { return }
        withAnimation(revealAnimation) {
            self.image = loaded
        }
    }
}

/// Le cadre d'une image de bannière : la hauteur de la loi pour la bannière d'une entité, sinon celle que l'hôte remet
/// (une tuile dont la bannière est le fond).
struct CachedBannerFrame: ViewModifier {
    let surface: EntityBannerSurface?
    let height: CGFloat

    func body(content: Content) -> some View {
        if let surface {
            content.entityBanner(surface)
        } else {
            content.frame(height: height)
        }
    }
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
