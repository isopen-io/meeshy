import UIKit
@preconcurrency import AVFoundation
import MeeshySDK
import os

/// Diagnostics du pipeline vidéo de fond des stories — chemin sinon
/// aveugle (une régression y est invisible
/// dans les logs). Couvre : choix de sous-chemin dans `configure(.video)`,
/// résolution cache vs streaming distant, attach du player.
let storyMediaLog = MeeshyLog.logger(.storyMedia)

/// Visual background of the story canvas (color/gradient/image+thumbHash/video).
/// Lives below `itemsContainer` in `StoryCanvasUIView.rootLayer`.
/// Lifecycle aware: pause/resume video on app background/foreground.
///
/// Uses `nonisolated` inits to interop with `CALayer`'s nonisolated initializers
/// (MeeshyUI module applies `defaultIsolation(MainActor)`).
public final class StoryBackgroundLayer: CALayer {
    public enum Kind: Sendable {
        case solidColor(UIColor)
        case gradient(colors: [UIColor], direction: GradientDirection)
        case image(postMediaId: String, thumbHash: String?)
        case video(postMediaId: String, looping: Bool, mute: Bool, thumbHash: String?)

        /// `true` si le fond est un média VISUEL (image/vidéo) — par opposition à un
        /// fond coloré (solidColor/gradient). Source de vérité du Prisme visuel : aucun
        /// fond coloré (ni letterbox colorée) n'est peint quand `isVisualMedia` est vrai,
        /// le média couvre le canvas. Le fond coloré n'apparaît QUE
        /// sans média de fond visuel (texte, dessin, foreground media, son).
        public nonisolated var isVisualMedia: Bool {
            switch self {
            case .image, .video: return true
            case .solidColor, .gradient: return false
            }
        }
    }

    public enum GradientDirection: Sendable, Equatable {
        case topToBottom, leftToRight, topLeftToBottomRight
    }

    private nonisolated let layerState = Locked(uncheckedState: StoryBackgroundLayerState())
    nonisolated let driftSeekGate = DriftSeekGate()
    public internal(set) nonisolated var kind: Kind { get { layerState[unchecked: \.kind] } set { layerState[unchecked: \.kind] = newValue } }
    public internal(set) nonisolated var transform3D: BackgroundTransform { get { layerState[unchecked: \.transform3D] } set { layerState[unchecked: \.transform3D] = newValue } }

    /// Reflète l'état mute global du reader (bouton Mute / Son de la sidebar).
    /// Le canvas (`StoryCanvasUIView`) synchronise cette propriété à chaque
    /// `handleComposerMute()` / `handleComposerUnmute()` et au moment du
    /// `setReaderContext` pour propager le toggle au player vidéo de fond
    /// sans recréer la layer. Sans cette propriété, le renderer hardcoderait
    /// `mute: true` à l'attach, donc l'audio des vidéos de fond resterait
    /// inaccessible quelle que soit l'intention de l'utilisateur.
    @MainActor
    public var isMuted: Bool = false {
        didSet {
            guard oldValue != isMuted else { return }
            avPlayer?.isMuted = isMuted
        }
    }

    /// Volume du média de fond, dans `0...StoryVolume.maxGain`.
    ///
    /// Cette couche forçait `1.0` à l'attache et ne lisait jamais
    /// `StoryMediaObject.volume` : une vidéo de fond couvrait donc la musique
    /// quel que soit le réglage de l'auteur, alors même que l'export
    /// l'appliquait déjà. La valeur est réappliquée à chaque attache, le player
    /// étant recréé au gré du cache LRU.
    @MainActor
    public var volume: Float = 1.0 {
        didSet {
            guard oldValue != volume else { return }
            avPlayer?.volume = volume
        }
    }

    /// Drapeau levé par le canvas (`StoryCanvasUIView`) en mode `.play` pour
    /// autoriser la lecture du player vidéo de fond. Quand un nouveau player
    /// est attaché alors que le canvas est déjà actif (slide change durant
    /// un viewing), on le démarre tout de suite ; sinon (prefetcher en
    /// `.edit`, composer preview), on attache silencieux et on attend
    /// l'activation explicite. Garantie : pas d'audio de vidéo de fond
    /// off-screen ni de lecture « avant son tour ».
    @MainActor
    public var isPlaybackActive: Bool = false {
        didSet {
            guard oldValue != isPlaybackActive else { return }
            if isPlaybackActive {
                alignToTimelineThenPlay()
            } else {
                avPlayer?.pause()
            }
        }
    }

    /// Playhead unifié de la slide (secondes), poussé par le canvas. Sert au
    /// CALAGE timeline de la vidéo de fond quand elle (re)démarre — symétrique au
    /// foreground. Pour une ouverture/scrub à `t>0`, la frame de fond se cale sur
    /// le playhead au lieu de repartir de zéro. JAMAIS appliqué par frame : seul
    /// `alignToTimelineThenPlay()` seek, et uniquement au-delà du seuil de dérive
    /// (resume en place / bascule plein écran = aucun saut).
    @MainActor public var slidePlayheadSeconds: Double = 0

    static let timelineSeekDriftThreshold: Double = 0.30

    nonisolated var contentLayer: CALayer? { get { layerState[unchecked: \.contentLayer] } set { layerState[unchecked: \.contentLayer] = newValue } }
    /// Le flou qui habille les bandes d'un média AJUSTÉ — voir
    /// `StoryBackgroundLayer+LetterboxFill.swift`. Stocké ici parce qu'une
    /// extension ne porte pas de propriété.
    nonisolated var letterboxFillLayer: CALayer? { get { layerState[unchecked: \.letterboxFillLayer] } set { layerState[unchecked: \.letterboxFillLayer] = newValue } }
    /// Les sources candidates, RETENUES pour le chemin rapide : lui ne repasse
    /// pas par la branche qui les connaît.
    nonisolated var letterboxFillHashes: [String] { get { layerState[unchecked: \.letterboxFillHashes] } set { layerState[unchecked: \.letterboxFillHashes] = newValue } }
    /// Le bitmap de fond DÉJÀ posé — la source la plus fidèle de la bande, et
    /// la seule dont dispose l'atelier : `StoryThumbHashEnricher` ne calcule les
    /// hachages qu'à la PUBLICATION.
    nonisolated var letterboxSourceImage: UIImage? { get { layerState[unchecked: \.letterboxSourceImage] } set { layerState[unchecked: \.letterboxSourceImage] = newValue } }
    /// Le lecteur présente l'image SEULE : la bande sort du cadre visible
    /// et ne se peint plus — voir `setLetterboxFillSuppressed(_:)`.
    nonisolated var isLetterboxFillSuppressed: Bool { get { layerState[unchecked: \.isLetterboxFillSuppressed] } set { layerState[unchecked: \.isLetterboxFillSuppressed] = newValue } }
    /// Fournisseur du player du média porteur (O16), posé par `configure` depuis
    /// le contexte de LECTURE. `nil` en composition : la couche ouvre le sien.
    nonisolated var playerProvider: (any StoryCarrierPlayerProviding)? { get { layerState[unchecked: \.playerProvider] } set { layerState[unchecked: \.playerProvider] = newValue } }
    nonisolated var avPlayer: AVPlayer? { get { layerState[unchecked: \.avPlayer] } set { layerState[unchecked: \.avPlayer] = newValue } }
    nonisolated var avPlayerLayer: AVPlayerLayer? { get { layerState[unchecked: \.avPlayerLayer] } set { layerState[unchecked: \.avPlayerLayer] = newValue } }
    nonisolated var avPlayerLooper: AVPlayerLooper? { get { layerState[unchecked: \.avPlayerLooper] } set { layerState[unchecked: \.avPlayerLooper] = newValue } }

    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free au démontage hors d'une tâche. Garde :
    // MeeshyUIDeinitSourceGuardTests. (La boucle est l'affaire de
    // l'`AVPlayerLooper`, aucun observateur de boucle à retirer.)
    nonisolated deinit {}

    /// `true` quand `configure(kind:)` a stampé `contentLayer.contents` avec
    /// une image FINALE (warm L1 cache hit OU bytes téléchargés via HTTP),
    /// pas juste un placeholder ThumbHash. Lu par
    /// `StoryCanvasUIView.scheduleContentReadyEvaluation(.image)` pour
    /// court-circuiter le KVO observer : quand le NSCache rend la même
    /// instance UIImage entre le warm-hit synchrone et le re-stamp async,
    /// `contents` ne change pas d'identité et l'observer ne fire jamais —
    /// d'où le loader infini à 0% sur les stories image.
    @MainActor public internal(set) var hasFinalContentStamped: Bool = false

    /// Fired exactly when the FINAL background image bitmap is stamped (warm hit
    /// or async download) — NOT for the ThumbHash placeholder. The composer
    /// canvas uses this to re-apply its CoreImage filter overlay once the real
    /// photo lands: in `.play` the image loads asynchronously, so the filter
    /// snapshot taken during the initial layout captured only the blurry
    /// ThumbHash, and the opaque overlay then covered the loaded photo with that
    /// placeholder.
    @MainActor public var onFinalImageStamped: (() -> Void)?

    /// Fired chaque fois qu'un `AVPlayer` de fond vient d'être attaché —
    /// chemin chaud (fichier local immédiat) comme chemin froid (attach
    /// différé après download). Le canvas s'en sert pour (ré)armer son
    /// observation de readiness vidéo : sans ce signal, un download plus
    /// long que la fenêtre de sondage initiale (~1,5 s) laisserait la slide
    /// gelée sur son thumbnail, progression sans frames ni audio.
    @MainActor public var onPlayerAttached: (() -> Void)?

    /// La session de qualité de lecture du fond vidéo (#11287) : la couche
    /// possède le player, elle en ouvre et en ferme la session. Pas de valeur
    /// par défaut : son évaluation est MainActor, et les deux initialiseurs de
    /// cette classe sont `nonisolated` pour interopérer avec `CALayer` — elle
    /// est donc posée après `super.init()`, jamais avant (voir les deux inits).
    @MainActor public let playbackQoE: StoryBackgroundPlaybackQoE
    /// Le voile d'un fond vidéo qui attend sa première image (#14180).
    @MainActor lazy var videoWaitVeil = StoryVideoWaitVeil()

    /// Marks the final bitmap as stamped and notifies `onFinalImageStamped`.
    @MainActor
    private func markFinalContentStamped() {
        hasFinalContentStamped = true
        onFinalImageStamped?()
    }

    /// Active background filter baked into the displayed bitmap (story effects).
    /// The filter is applied to the IMAGE itself at stamp time (not via a
    /// separate overlay) so it renders identically in the composer, the Play
    /// preview, the reader and published stories — and so an in-place image edit
    /// re-filters correctly. Set by `configure(...)`. Applies to image
    /// backgrounds only (text/sticker overlays are intentionally NOT filtered —
    /// standard photo-filter behaviour).
    @MainActor public private(set) var activeFilter: StoryFilter?
    @MainActor public private(set) var activeFilterIntensity: Float = 1.0
    /// **Les réglages du média de fond**, déjà projetés sur son genre
    /// (`StoryBackgroundLook.painted`) : cuits après le filtre dans le bitmap
    /// d'un fond image, posés en composition sur l'item d'un fond vidéo.
    @MainActor public private(set) var activeAdjustments: ImageAdjustments?
    /// Le look de la retouche du média de fond (#13840), peint avant le filtre.
    @MainActor public private(set) var activeMediaLook: StoryMediaLook?
    /// Le bitmap BRUT du dernier stamp final et sa clé de filtre — ce qu'un
    /// changement de rendu seul (filtre, réglages) repeint en place. Une autre
    /// source rend caduque toute cuisson en vol.
    @MainActor var stampedSource: (image: UIImage, imageId: String?)? { didSet { liveLookStorage?.supersede() } }
    /// **Le canvas du COMPOSER lève ce drapeau** (`StoryComposerCanvasView`) :
    /// un changement de rendu seul (curseur de filtre, d'intensité, de réglage)
    /// se cuit alors HORS du fil principal, le bitmap affiché restant jusqu'au
    /// suivant (`StoryBackgroundLayer+Look`). Baissé — lecteur et son prefetcher,
    /// export, instantanés —, le repeint reste synchrone.
    @MainActor public var bakesLookOffMainThread = false
    /// L'outil de cuisson hors du fil principal, monté au premier glissé.
    @MainActor var liveLookStorage: StoryLiveLook?
    /// La composition posée sur les items du player de fond : quel player, pour
    /// quels réglages — rien ne se refait tant que les deux sont les mêmes.
    nonisolated var appliedBackgroundVideoLook: (player: ObjectIdentifier, signature: String)? { get { layerState[unchecked: \.appliedBackgroundVideoLook] } set { layerState[unchecked: \.appliedBackgroundVideoLook] = newValue } }
    nonisolated var backgroundVideoLookTask: Task<Void, Never>? { get { layerState[unchecked: \.backgroundVideoLookTask] } set { layerState[unchecked: \.backgroundVideoLookTask] = newValue } }
    /// L'asset que la dernière attache a ouvert — la source de la composition
    /// quand aucun item n'est encore en file.
    nonisolated var attachedVideoAsset: AVAsset? { get { layerState[unchecked: \.attachedVideoAsset] } set { layerState[unchecked: \.attachedVideoAsset] = newValue } }
    /// Monotonic token from the composer (`loadedImagesVersion`); a change forces
    /// a re-fetch + re-stamp even when the media identity is unchanged, so an
    /// in-place bitmap edit under the same id is reflected on the canvas.
    @MainActor var lastContentVersion: UInt64 = 0

    /// **La taille à laquelle cette couche a été CONFIGURÉE pour la dernière
    /// fois** — et non celle de son cadre, que l'hôte réécrit avant d'appeler
    /// `configure`.
    ///
    /// `StoryCanvasUIView.rebuildLayers` pose `backgroundLayer.frame` à la
    /// nouvelle taille douze lignes avant son `configure`. Un diff qui lirait
    /// `self.frame.size` comparerait donc la géométrie à ce que son APPELANT
    /// vient d'y écrire : toujours égale, y compris sur la passe où le canvas
    /// vient de changer de cotes. Le fond resterait alors peint aux cotes
    /// précédentes, ancré en haut à gauche (canvas 378 × 672 conservé dans des
    /// bornes de 402 × 714,67 sur le plein écran immersif de la galerie).
    ///
    /// `nil` tant qu'aucune configuration n'a abouti : une couche neuve ne
    /// prétend pas avoir déjà projeté quoi que ce soit.
    @MainActor var configuredRenderSize: CGSize?

    /// Pose le RENDU courant — filtre, intensité, réglages — sans rien peindre.
    @MainActor
    func setLook(filter: StoryFilter?, filterIntensity: Float, adjustments: ImageAdjustments?,
                 mediaLook: StoryMediaLook? = nil) {
        activeFilter = filter
        activeFilterIntensity = filterIntensity
        activeAdjustments = adjustments
        activeMediaLook = mediaLook
    }

    /// Applies the active look — slide filter, then the background media's
    /// adjustments, through `StoryBackgroundLook` — to `image`, stamps it
    /// into `img.contents` with the resolved gravity, and marks final content.
    /// The single choke point for every FINAL image stamp (warm hit / composer
    /// cache / URL load) so the look is baked uniformly; the raw bitmap is kept
    /// (`stampedSource`) so a look-only change repaints in place. The look
    /// preserves dimensions, so gravity is computed from the painted bitmap size.
    @MainActor
    func stampFinalImage(_ image: UIImage, imageId: String?, on img: CALayer?) {
        stampedSource = (image, imageId)
        stampDisplay(StoryBackgroundLook.image(image, filter: activeFilter, intensity: activeFilterIntensity,
                                               adjustments: activeAdjustments, imageId: imageId,
                                               look: activeMediaLook), on: img)
    }

    /// Pose un bitmap DÉJÀ peint — par `stampFinalImage`, ou par la cuisson
    /// hors du fil principal d'un curseur.
    @MainActor
    func stampDisplay(_ display: UIImage, on img: CALayer?) {
        Self.withDisabledCAActions {
            // **Le FOND porte l'orientation comme les autres couches.**
            // Le média d'un post-photo est un FOND (`isBackground`), donc c'est ICI
            // qu'il se peint — et pas dans `StoryMediaLayer` : un `.cgImage` nu
            // ferait afficher la même photo droite en détail à 180° dans la carte
            // (`EXIF Orientation = 3`).
            //
            // > **Un correctif posé sur « la couche des médias » ne couvre pas
            // > le média qui n'est pas dans cette couche.** Le nom du fichier
            // > décrit la famille qu'on croit viser ; la géographie du
            // > rendu en décide autrement, et le fond a sa propre couche.
            let redresse = CanvasImageOrientation.displayCGImage(display)
            img?.contents = redresse
            if let layer = img, let cg = redresse {
                layer.contentsGravity = StoryBackgroundLayer.resolveImageGravity(
                    naturalSize: CGSize(width: cg.width, height: cg.height),
                    canvasSize: self.bounds.size,
                    override: self.transform3D.videoFitMode)
            }
        }
        noteStampedBackground(display)
        markFinalContentStamped()
    }

    public override nonisolated init() {
        self.playbackQoE = StoryBackgroundPlaybackQoE()
        super.init()
        // Clip le contenu interne aux bounds du backgroundLayer pour le
        // pinch/pan "INSIDE the bg" (style Instagram) — sinon scaler le
        // content fait déborder l'image / vidéo au-delà du canvas et le user
        // perçoit "tout le canvas zoom".
        self.masksToBounds = true
    }
    public override nonisolated init(layer: Any) {
        self.playbackQoE = StoryBackgroundPlaybackQoE()
        super.init(layer: layer)
        self.masksToBounds = true
    }

    @available(*, unavailable)
    public required nonisolated init?(coder: NSCoder) {
        fatalError("StoryBackgroundLayer does not support NSCoder")
    }

}
