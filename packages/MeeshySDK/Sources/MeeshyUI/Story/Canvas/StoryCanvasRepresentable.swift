import SwiftUI
import UIKit
import MeeshySDK

/// Pont entre les bitmaps édités/foreground du composer (`viewModel.loadedImages`
/// keyés par `media.id`) et l'`ImageCacheReader` consommé par `StoryMediaLayer`.
///
/// Le composer mute `loadedImages[id] = edited` quand une image est
/// retouchée. Sans ce pont, le `StoryCanvasUIView` ne voyait que `media.mediaURL`
/// (URL inchangée → `ImageLoader` cache servait l'ancien bitmap) et le canvas
/// principal restait stale après édition. Les vignettes marchaient déjà car
/// elles lisent `loadedImages` direct.
///
/// `version` est un cookie monotone que le composer bump à chaque mutation
/// utile pour permettre au `Coordinator` de SwiftUI de déclencher un rebuild
/// canvas — comparer deux dictionnaires `[String: UIImage]` étant impossible
/// (UIImage non Equatable, dict hashable seulement via clés).
struct ComposerImageCacheReader: ImageCacheReader {
    let images: [String: UIImage]
    /// **Les octets ANIMÉS des stickers collés, keyés comme les bitmaps**
    /// (#3956) — vide tant qu'aucun GIF n'a été posé.
    ///
    /// Ils voyagent À CÔTÉ des images, jamais à leur place : `images[key]` reste
    /// la première image du même sticker, et c'est elle que peignent la cover,
    /// l'export et le thumbHash. La couche essaie les octets d'abord ; leur
    /// absence n'est pas un échec, c'est le cas nominal d'une image fixe.
    var animations: [String: Data] = [:]
    let version: UInt64
    /// **Ce lecteur sert-il un rendu EN UN COUP ?** (#23146) Vrai pour l'export, la couverture du brouillon et
    /// l'instantané : ils peignent ce qui est déjà là et ne lancent aucune lecture. Faux pour le canevas VIVANT
    /// du composer (`makeComposerContext`) : un sticker posé par sa référence s'y lit et s'y anime. Le type du
    /// lecteur ne suffit pas à le dire — les deux usages partagent ce lecteur.
    var rendersOnce = true

    func cachedImage(for key: String) async -> UIImage? {
        images[key]
    }
}

/// SwiftUI wrapper around `StoryCanvasUIView` for embedded composer use.
///
/// Wraps the bare `StoryCanvasUIView` so the SwiftUI composer can supply its
/// own top bar, bottom toolbars, and viewport scaling. Mounted through
/// `EmbeddedSceneCanvas`.
public struct StoryComposerCanvasView: UIViewRepresentable {
    @Binding public var slide: StorySlide
    public var onItemTapped: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)?
    public var onItemDoubleTapped: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)?
    /// Les kinds dont CET hôte sait ouvrir un éditeur — voir
    /// `StoryCanvasUIView.editableKinds`. Un hôte qui ne traite que le texte le
    /// dit ici, plutôt que d'offrir « Modifier » sur un objet qu'il ignore.
    public var editableKinds: Set<StoryCanvasUIView.CanvasItemKind> = [.text, .media]
    /// #4046 — l'objet SORT de la scène ; l'hôte décide ce qu'il devient.
    public var onItemLeftScene: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)?
    /// « Rogner » dans l'appui long — voir `StoryCanvasUIView.onItemTrimRequested`.
    public var onItemTrimRequested: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)?
    /// Le menu d'appui long peint par l'hôte (#8717) — voir
    /// `StoryCanvasUIView.onItemMenuRequested`.
    public var onItemMenuRequested: ((String, StoryCanvasUIView.CanvasItemKind, CGPoint) -> Void)?
    public var onItemDuplicated: ((_ oldId: String, _ newId: String, _ kind: StoryCanvasUIView.CanvasItemKind) -> Void)?
    public var editingTextId: String?
    public var onInlineTextChanged: ((String, String) -> Void)?
    public var onInlineTextEditEnded: ((String) -> Void)?

    /// **L'objet SÉLECTIONNÉ, et ce que le badge en dit** (#4073, vue `1c`).
    ///
    /// Le canvas n'en avait aucune notion : taper un objet remontait bien un
    /// `onItemTapped` à l'hôte, mais RIEN ne revenait le désigner à l'écran.
    /// L'inspecteur, les contrôleurs du rail et le menu d'appui long portaient
    /// donc tous sur un objet invisible.
    ///
    /// Le libellé vient de l'HÔTE et n'est pas déduit ici : « TEXTE · PLAN FG ·
    /// z 2 » est du vocabulaire produit, localisé, que le SDK n'a pas à
    /// connaître. Le canvas tient la GÉOMÉTRIE, l'app tient les MOTS.
    public var selectedItemId: String?
    public var selectionBadge: String?
    /// Y (écran) du haut des contrôleurs de l'outil texte — le texte en cours
    /// d'édition reste au-dessus (cf. `StoryCanvasUIView.inlineEditFloorGlobalY`).
    /// `.greatestFiniteMagnitude` = pas de plafond (texte centré, comportement
    /// historique).
    public var inlineEditFloorGlobalY: CGFloat = .greatestFiniteMagnitude
    /// Y (écran) du BAS du bouton « Terminé ». Avec `inlineEditFloorGlobalY`,
    /// borne la zone dans laquelle le texte édité se centre
    /// (cf. `StoryCanvasUIView.inlineEditCeilingGlobalY`).
    public var inlineEditCeilingGlobalY: CGFloat = .greatestFiniteMagnitude
    /// Notifié quand la couche manipulable change (`.canvas` / `.background` /
    /// `.foreground`), pour un hôte qui veut dire quelle couche il manipule.
    public var onManipulationLayerChanged: ((CanvasManipulationLayer) -> Void)?
    /// Le glisser d'un objet de premier plan, pour les cibles de l'hôte (#18712).
    public var onItemDragged: ((StoryCanvasItemDrag) -> Void)?
    /// Le canvas passe en veille, ou en sort (#3915) — la couche SwiftUI
    /// posée par-dessus doit suspendre ses propres animations, que la mise
    /// en veille d'`editDisplayLink` n'atteint pas.
    public var onEditClockThrottleChanged: ((Bool) -> Void)?
    /// Notifié pendant un pinch à 3 doigts sur le canvas. Pilote
    /// `canvasScale` + l'overlay éphémère `viewportPinchDelta` côté
    /// composer. Le composer applique son propre clamp + commit à `.ended`.
    public var onCanvasZoomScaleChanged: ((CGFloat, UIGestureRecognizer.State) -> Void)?
    public var onBackgroundTapped: (() -> Void)?
    /// Appui long sur une zone VIDE — inerte chez qui ne le branche pas.
    public var onBackgroundLongPressed: (() -> Void)?
    /// L'appui long sur un média DE FOND — voir `StoryCanvasBackgroundLongPress`.
    public var onBackgroundMediaLongPressed: ((String) -> Void)?
    /// La translation pendant qu'un appui long ARMÉ est tenu.
    public var onBackgroundLongPressChanged: ((CGPoint) -> Void)?
    /// Le relâchement — ou l'annulation — d'un appui long armé.
    public var onBackgroundLongPressEnded: (() -> Void)?
    /// Notifié quand le drag du background se termine (.ended). Le composer
    /// l'utilise pour resynchroniser son cache `viewModel.backgroundTransform`
    /// avec la nouvelle valeur typée. Le `slide` lui-même est déjà mis à jour
    /// via `onItemModified` → `@Binding`, ce callback est complémentaire et
    /// fournit la valeur structurée sans avoir à re-parser le slide.
    public var onBackgroundTransformChanged: ((StoryBackgroundTransform) -> Void)?
    /// Miroir de `viewModel.isCanvasZoomed` du composer. Route le double-tap
    /// fond vers le reset viewport quand le canvas est zoomé (C4).
    public var isViewportZoomed: Bool = false
    /// Demande de reset du zoom viewport (double-tap fond en état zoomé).
    public var onViewportZoomResetRequested: (() -> Void)?
    /// Miroir de `viewModel.isDrawingActive` du composer. Quand `true`, le
    /// canvas supprime son drawingLayer persisté pour éviter le double rendu
    /// avec le PKCanvasView SwiftUI overlay.
    public var isDrawingOverlayActive: Bool = false
    /// Side-cache des bitmaps édités/foreground du composer keyé par `media.id`.
    /// Wired vers `StoryCanvasUIView.readerContext.imageCache` via le pont
    /// `ComposerImageCacheReader` pour que le canvas principal reflète les
    /// éditions image (bug 2026-05-27 : main canvas stale après image edit).
    public var loadedImages: [String: UIImage] = [:]
    /// Cookie monotone à bumper côté composer à chaque mutation utile de
    /// `loadedImages` (typiquement une image retouchée).
    /// Le `Coordinator` compare la valeur reçue à `lastVersionSeen` pour
    /// décider si un rebuild canvas est nécessaire (les dicts UIImage ne sont
    /// pas Equatable).
    public var loadedImagesVersion: UInt64 = 0
    /// Octets animés des stickers collés, keyés par `sticker.id` (miroir de
    /// `viewModel.loadedStickerAnimations`, #3956). Sans ce fil, un GIF posé sur
    /// la scène s'y peint FIGÉ sur son image 1 pendant que la publication, elle,
    /// l'envoie animé — l'aperçu mentirait sur ce qui va être publié (loi 6).
    /// Le cookie ci-dessus couvre aussi ce dictionnaire :
    /// `registerLoadedStickerAnimation` le bump.
    public var loadedStickerAnimations: [String: Data] = [:]
    /// URLs locales (file://) des clips audio importés, keyées par `audio.id`
    /// (miroir de `viewModel.loadedAudioURLs`). Wiré vers
    /// `readerContext.localAudioURLResolver` pour que le mixer joue le son en
    /// preview d'édition. `postMediaId` étant vide
    /// pour un clip non publié, le resolver par `postMediaId` échouait.
    public var loadedAudioURLs: [String: URL] = [:]
    /// Les médias adoptés rendus à leur fichier (`StoryReaderContext.localMediaAliases`).
    public var localMediaAliases: [String: URL] = [:]
    /// La saisie en ligne cède au doigt (voir `StoryCanvasUIView+InlineEditYield`).
    public var inlineEditYieldsToManipulation: Bool = false
    /// Corner radius applied to the embedded `StoryCanvasUIView`'s backing layer
    /// so the rounded « card » actually clips the CALayer story content. A
    /// SwiftUI `.clipShape` on this representable cannot round the embedded
    /// UIKit CALayer tree, so the radius is plumbed down to the UIView. The
    /// composer passes a scale-compensated value (see `canvasComposerLayer`).
    public var canvasCornerRadius: CGFloat = 0
    /// Preview vivante : le bridge (owné par le composer VM) reçoit une
    /// référence faible vers le `StoryCanvasUIView` créé, pour que les
    /// callbacks playhead du timeline VM poussent directement dans la vue
    /// (aucun body SwiftUI re-évalué à 60 Hz).
    public var timelineBridge: StoryCanvasTimelineBridge?
    /// `false` : le canvas ne peint AUCUN fond — pas la couleur de la slide, pas son média — et
    /// reste transparent hors de ce que la slide pose. Un hôte qui superpose les objets à un média
    /// qu'il peint lui-même (la retouche de la caméra, pour son texte) le demande ; le défaut
    /// garde le canvas du composer tel qu'il était.
    public var paintsSceneBackground: Bool = true
    /// Le canvas posé sur le viseur ne garde que les touchers qui tombent sur un objet (#17432).
    public var passesThroughEmptyTouches: Bool = false
    /// La barre collée au clavier et le panneau d'options de l'hôte (#13839, L4).
    public var inlineEditInputLink: StoryInlineEditInputLink?

    public init(slide: Binding<StorySlide>,
                onItemTapped: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)? = nil,
                onItemDoubleTapped: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)? = nil,
                editableKinds: Set<StoryCanvasUIView.CanvasItemKind> = [.text, .media],
                onItemLeftScene: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)? = nil,
                onItemTrimRequested: ((String, StoryCanvasUIView.CanvasItemKind) -> Void)? = nil,
                onItemMenuRequested: ((String, StoryCanvasUIView.CanvasItemKind, CGPoint) -> Void)? = nil,
                onItemDuplicated: ((String, String, StoryCanvasUIView.CanvasItemKind) -> Void)? = nil,
                editingTextId: String? = nil,
                onInlineTextChanged: ((String, String) -> Void)? = nil,
                onInlineTextEditEnded: ((String) -> Void)? = nil,
                selectedItemId: String? = nil,
                selectionBadge: String? = nil,
                inlineEditFloorGlobalY: CGFloat = .greatestFiniteMagnitude,
                inlineEditCeilingGlobalY: CGFloat = .greatestFiniteMagnitude,
                onManipulationLayerChanged: ((CanvasManipulationLayer) -> Void)? = nil,
                onEditClockThrottleChanged: ((Bool) -> Void)? = nil,
                onCanvasZoomScaleChanged: ((CGFloat, UIGestureRecognizer.State) -> Void)? = nil,
                onBackgroundTapped: (() -> Void)? = nil,
                onBackgroundLongPressed: (() -> Void)? = nil,
                onBackgroundMediaLongPressed: ((String) -> Void)? = nil,
                onBackgroundLongPressChanged: ((CGPoint) -> Void)? = nil,
                onBackgroundLongPressEnded: (() -> Void)? = nil,
                onBackgroundTransformChanged: ((StoryBackgroundTransform) -> Void)? = nil,
                isViewportZoomed: Bool = false,
                onViewportZoomResetRequested: (() -> Void)? = nil,
                isDrawingOverlayActive: Bool = false,
                loadedImages: [String: UIImage] = [:],
                loadedStickerAnimations: [String: Data] = [:],
                loadedImagesVersion: UInt64 = 0,
                loadedAudioURLs: [String: URL] = [:],
                canvasCornerRadius: CGFloat = 0,
                timelineBridge: StoryCanvasTimelineBridge? = nil,
                localMediaAliases: [String: URL] = [:],
                inlineEditYieldsToManipulation: Bool = false,
                paintsSceneBackground: Bool = true,
                passesThroughEmptyTouches: Bool = false,
                inlineEditInputLink: StoryInlineEditInputLink? = nil, onItemDragged: ((StoryCanvasItemDrag) -> Void)? = nil) {
        self.inlineEditInputLink = inlineEditInputLink
        self.onItemDragged = onItemDragged
        self.passesThroughEmptyTouches = passesThroughEmptyTouches
        self.paintsSceneBackground = paintsSceneBackground
        self.localMediaAliases = localMediaAliases
        self.inlineEditYieldsToManipulation = inlineEditYieldsToManipulation
        self._slide = slide
        self.onItemTapped = onItemTapped
        self.onItemDoubleTapped = onItemDoubleTapped
        self.editableKinds = editableKinds
        self.onItemLeftScene = onItemLeftScene
        self.onItemTrimRequested = onItemTrimRequested
        self.onItemMenuRequested = onItemMenuRequested
        self.onItemDuplicated = onItemDuplicated
        self.editingTextId = editingTextId
        self.onInlineTextChanged = onInlineTextChanged
        self.onInlineTextEditEnded = onInlineTextEditEnded
        self.selectedItemId = selectedItemId
        self.selectionBadge = selectionBadge
        self.inlineEditFloorGlobalY = inlineEditFloorGlobalY
        self.inlineEditCeilingGlobalY = inlineEditCeilingGlobalY
        self.onManipulationLayerChanged = onManipulationLayerChanged
        self.onEditClockThrottleChanged = onEditClockThrottleChanged
        self.onCanvasZoomScaleChanged = onCanvasZoomScaleChanged
        self.onBackgroundTapped = onBackgroundTapped
        self.onBackgroundLongPressed = onBackgroundLongPressed
        self.onBackgroundMediaLongPressed = onBackgroundMediaLongPressed
        self.onBackgroundLongPressChanged = onBackgroundLongPressChanged
        self.onBackgroundLongPressEnded = onBackgroundLongPressEnded
        self.onBackgroundTransformChanged = onBackgroundTransformChanged
        self.isViewportZoomed = isViewportZoomed
        self.onViewportZoomResetRequested = onViewportZoomResetRequested
        self.isDrawingOverlayActive = isDrawingOverlayActive
        self.loadedImages = loadedImages
        self.loadedStickerAnimations = loadedStickerAnimations
        self.loadedImagesVersion = loadedImagesVersion
        self.loadedAudioURLs = loadedAudioURLs
        self.canvasCornerRadius = canvasCornerRadius
        self.timelineBridge = timelineBridge
    }

    public final class Coordinator {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
        var lastLoadedImagesVersion: UInt64?
        var lastLoadedAudioURLs: [String: URL]?
        var lastLocalMediaAliases: [String: URL]?
        /// Cadence d'écriture du binding (#9874) — retenu ici pour que le
        /// front de queue d'un geste survive aux réévaluations de la vue.
        var slideWrites: BindingWriteThrottle<StorySlide>?
    }

    /// Construit le `StoryReaderContext` d'édition : pont image (bitmaps édités
    /// keyés `media.id`) + resolver audio local (URLs keyées `audio.id`).
    private func makeComposerContext() -> StoryReaderContext {
        let audioURLs = loadedAudioURLs
        let audioResolver: @Sendable (String) -> URL? = { audioURLs[$0] }
        let reader = ComposerImageCacheReader(images: loadedImages,
                                              animations: loadedStickerAnimations,
                                              version: loadedImagesVersion,
                                              rendersOnce: false)
        // Un média POSÉ adopté se résout par son `postMediaId` vers son fichier
        // local (`StoryMediaLayer.resolvedMediaURL`) ; sans alias, aucun
        // résolveur, comme avant — la garde d'existence des `file://` reste
        // celle du composer.
        let aliases = localMediaAliases
        var mediaResolver: (@Sendable (String) -> URL?)?
        if !aliases.isEmpty {
            mediaResolver = { (cle: String) -> URL? in
                guard let local = aliases[cle], FileManager.default.fileExists(atPath: local.path) else { return nil }
                return local
            }
        }
        return StoryReaderContext(postMediaURLResolver: mediaResolver,
                                  imageCache: reader,
                                  localAudioURLResolver: audioResolver,
                                  localMediaAliases: aliases)
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    /// Le fond n'est peint que si l'hôte le veut : sinon le canvas est transparent hors des objets.
    static func applyBackgroundPolicy(to view: StoryCanvasUIView, paintsSceneBackground: Bool) {
        view.backgroundLayer.isHidden = !paintsSceneBackground
        guard !paintsSceneBackground else { return }
        view.backgroundColor = .clear
        view.isOpaque = false
    }

    public func makeUIView(context: Context) -> StoryCanvasUIView {
        let view = StoryCanvasUIView(slide: slide, mode: .edit)
        // Live preview : sur le canvas d'édition les vidéos (fond + foreground)
        // jouent et bouclent — la dernière vidéo posée tourne en boucle jusqu'à
        // la suivante. Le prefetcher hors-écran, lui aussi en `.edit`, ne lève
        // jamais ce drapeau et reste silencieux.
        view.playsVideoInEditMode = true
        Self.applyBackgroundPolicy(to: view, paintsSceneBackground: paintsSceneBackground)
        view.passesThroughEmptyTouches = passesThroughEmptyTouches
        // Troisième famille vivante sur le canvas d'édition (#4999) : une
        // décoration qui déclare un mouvement le JOUE pendant qu'on compose,
        // comme la vidéo et le son juste au-dessus et juste en dessous.
        view.playsStickerMotionInEditMode = true
        // Les curseurs de look du composer repeignent le fond HORS du fil
        // principal (#9873). Le prefetcher du lecteur, lui aussi en `.edit`, non.
        view.backgroundLayer.bakesLookOffMainThread = true
        // Un fond vidéo y attend sa première image sous son affiche (#14180).
        view.backgroundLayer.videoWaitVeil.isEnabled = true
        // Pincer ou tourner un calque modifie la slide à la cadence du doigt :
        // le canvas UIKit la dessine depuis sa propre copie, et le binding —
        // dont chaque écriture réévalue le composer — suit à 30 Hz au plus.
        // La valeur finale part toujours (front de queue du throttle).
        let slideWrites = BindingWriteThrottle<StorySlide> { modified in
            DispatchQueue.main.async { self.slide = modified }
        }
        context.coordinator.slideWrites = slideWrites
        view.onItemModified = { modified in slideWrites.submit(modified) }
        view.onItemTapped = onItemTapped
        view.onItemDoubleTapped = onItemDoubleTapped
        view.editableKinds = editableKinds
        view.onItemLeftScene = onItemLeftScene
        view.onItemTrimRequested = onItemTrimRequested
        view.onItemMenuRequested = onItemMenuRequested
        view.onItemDuplicated = onItemDuplicated
        view.onItemDragged = onItemDragged
        view.onInlineTextChanged = onInlineTextChanged
        view.onInlineTextEditEnded = onInlineTextEditEnded
        view.inlineEditFloorGlobalY = inlineEditFloorGlobalY
        view.inlineEditCeilingGlobalY = inlineEditCeilingGlobalY
        view.onManipulationLayerChanged = onManipulationLayerChanged
        view.onEditClockThrottleChanged = onEditClockThrottleChanged
        view.onCanvasZoomScaleChanged = onCanvasZoomScaleChanged
        view.onBackgroundTapped = onBackgroundTapped
        view.onBackgroundLongPressed = onBackgroundLongPressed
        view.onBackgroundMediaLongPressed = onBackgroundMediaLongPressed
        view.onBackgroundLongPressChanged = onBackgroundLongPressChanged
        view.onBackgroundLongPressEnded = onBackgroundLongPressEnded
        view.onBackgroundTransformChanged = onBackgroundTransformChanged
        view.isViewportZoomed = isViewportZoomed
        view.onViewportZoomResetRequested = onViewportZoomResetRequested
        view.isDrawingOverlayActive = isDrawingOverlayActive
        view.canvasCornerRadius = canvasCornerRadius
        // Wire le pont ImageCacheReader dès la première frame pour que le
        // `StoryRenderer.render(...)` initial (déclenché par le slide.didSet
        // du init StoryCanvasUIView) puisse déjà résoudre les bitmaps
        // foreground via `loadedImages[media.id]`.
        view.setReaderContext(makeComposerContext())
        // Après le context (le resolver audio doit être en place) : opt-in audio
        // d'édition → le mixer joue les clips/voix comme les vidéos.
        view.playsAudioInEditMode = true
        context.coordinator.lastLoadedImagesVersion = loadedImagesVersion
        context.coordinator.lastLoadedAudioURLs = loadedAudioURLs
        context.coordinator.lastLocalMediaAliases = localMediaAliases
        timelineBridge?.canvas = view
        // Bootstrap : la couche initiale calculée par `init` n'a pas pu être
        // poussée au callback (nil à ce moment). On force l'émission après
        // une frame pour que le chip indicator reflète bien la couche
        // courante dès le premier rendu SwiftUI.
        DispatchQueue.main.async {
            view.emitCurrentManipulationLayer()
        }
        return view
    }

    public func updateUIView(_ uiView: StoryCanvasUIView, context: Context) {
        // Refresh the latest closure on every update so closures captured by
        // the SwiftUI parent see the freshest @State (mutating viewModel,
        // pushing sheets, etc.). This is cheap — just a property assignment.
        uiView.onItemTapped = onItemTapped
        uiView.onItemDoubleTapped = onItemDoubleTapped
        uiView.onItemTrimRequested = onItemTrimRequested
        uiView.onItemMenuRequested = onItemMenuRequested
        // **Remis à jour à CHAQUE passe** : une closure posée au seul `makeUIView` capture l'état
        // de la première composition — figée, elle agirait sur une slide périmée.
        uiView.onBackgroundMediaLongPressed = onBackgroundMediaLongPressed
        uiView.onBackgroundLongPressChanged = onBackgroundLongPressChanged
        uiView.onBackgroundLongPressEnded = onBackgroundLongPressEnded
        uiView.editableKinds = editableKinds
        uiView.onItemDuplicated = onItemDuplicated
        uiView.onItemDragged = onItemDragged
        uiView.onManipulationLayerChanged = onManipulationLayerChanged
        uiView.onEditClockThrottleChanged = onEditClockThrottleChanged
        uiView.onCanvasZoomScaleChanged = onCanvasZoomScaleChanged
        uiView.onBackgroundTapped = onBackgroundTapped
        uiView.onBackgroundTransformChanged = onBackgroundTransformChanged
        uiView.isViewportZoomed = isViewportZoomed
        uiView.onViewportZoomResetRequested = onViewportZoomResetRequested
        uiView.isDrawingOverlayActive = isDrawingOverlayActive
        uiView.canvasCornerRadius = canvasCornerRadius
        uiView.formatWording = context.environment.composerFormatWording
        // **Le cadre de sélection** (#4073). `setSelectionMarker` se garde
        // lui-même contre la réassignation identique : `updateUIView` est
        // appelée à chaque évaluation du corps SwiftUI, et reposer le cadre à
        // chaque passe le ferait clignoter sous le doigt.
        uiView.setSelectionMarker(id: selectedItemId, badge: selectionBadge)

        // Bridge des bitmaps édités/foreground du composer vers
        // `StoryCanvasUIView.readerContext.imageCache`. On reconstruit le
        // reader UNIQUEMENT quand `loadedImagesVersion` change pour éviter
        // un rebuild par body eval (updateUIView est appelé fréquemment).
        // Le bump de version est piloté par le composer (cf.
        // une retouche → `viewModel.loadedImagesVersion &+= 1`).
        //
        // `invalidateImageCache()` bump la révision pour forcer le re-stamp
        // des layers du `StoryRendererCache` — cet appel EST réservé au
        // composer ; le reader passe par `setReaderContext` direct qui ne
        // bump plus (sinon ça gèle la progress bar et le canvas reader, cf.
        // régression 2026-05-27).
        // Reconstruit le context quand les bitmaps édités OU les URLs audio
        // locales changent. L'audio doit être à jour AVANT le slice de sync du
        // `slide` plus bas : le `slide.didSet` déclenche `applyEditPlayback` →
        // `reconfigureAudioForPlayback`, qui lit alors le resolver à jour.
        let imageChanged = context.coordinator.lastLoadedImagesVersion != loadedImagesVersion
        let audioChanged = context.coordinator.lastLoadedAudioURLs != loadedAudioURLs
        let aliasesChanged = context.coordinator.lastLocalMediaAliases != localMediaAliases
        if imageChanged || audioChanged || aliasesChanged {
            context.coordinator.lastLoadedImagesVersion = loadedImagesVersion
            context.coordinator.lastLoadedAudioURLs = loadedAudioURLs
            context.coordinator.lastLocalMediaAliases = localMediaAliases
            uiView.setReaderContext(makeComposerContext())
            if imageChanged { uiView.invalidateImageCache() }
        }

        // Re-emit la couche courante après chaque body eval (deferred via
        // async pour ne pas muter le @State pendant la phase d'update
        // SwiftUI). SwiftUI dédupe les writes égaux côté @State, donc le
        // coût est nul quand la valeur ne change pas. Indispensable parce
        // que le bootstrap async unique du `makeUIView` peut perdre la
        // course avec un premier re-render — et l'indicator restait
        // scotché sur `.canvas` même quand `currentManipulationLayer` était
        // passé à `.foreground` côté UIKit. Cf. spec § 4.4.
        DispatchQueue.main.async { [weak uiView] in
            uiView?.emitCurrentManipulationLayer()
        }

        // Skip de synchronisation pendant un geste actif : UIKit possède la
        // vérité de `slide`, propager une re-écriture parent provoquerait un
        // scintillement et un conflit (cf. spec § 2.5 A.4.c). L'`onItemModified`
        // de fin de geste resync naturellement le parent.
        if uiView.isGestureActive { return }

        pushOutsideSlide(into: uiView, coordinator: context.coordinator)
        syncInlineEdit(into: uiView)
    }

    /// La saisie en ligne : ses rappels, ses bornes, ses vues d'entrée, puis
    /// son ouverture ou sa fermeture.
    private func syncInlineEdit(into uiView: StoryCanvasUIView) {
        uiView.onInlineTextChanged = onInlineTextChanged
        uiView.onInlineTextEditEnded = onInlineTextEditEnded
        // Posé AVANT `beginInlineTextEdit` : l'ouverture ancre le bloc d'après
        // ce plafond, sinon le premier placement partirait du centre et
        // sauterait à la première frappe.
        uiView.inlineEditFloorGlobalY = inlineEditFloorGlobalY
        uiView.inlineEditCeilingGlobalY = inlineEditCeilingGlobalY
        uiView.inlineEditYieldsToManipulation = inlineEditYieldsToManipulation
        // Posé AVANT `beginInlineTextEdit` : la barre monte avec le clavier.
        uiView.inlineEditInputLink = inlineEditInputLink
        if editingTextId == nil, uiView.pendingInlineEditTextId != nil {
            uiView.endInlineTextEdit()
        }
        if uiView.inlineEditingTextId != editingTextId {
            if let id = editingTextId {
                // Une saisie SUSPENDUE par le doigt ne se rouvre pas d'elle-même :
                // c'est le tap sur le texte qui la reprend.
                if uiView.suspendedInlineEditId != id {
                    uiView.suspendedInlineEditId = nil
                    uiView.beginInlineTextEdit(textId: id)
                }
            } else {
                uiView.suspendedInlineEditId = nil
                uiView.endInlineTextEdit()
            }
        }
    }

    /// Push outside-driven slide changes (e.g. toolbar mutations of
    /// `slide.effects`) into the canvas. Skip pushes when the slide is
    /// semantically identical to avoid redundant `rebuildLayers()` calls.
    ///
    /// Au lâcher, la dernière valeur du geste peut encore attendre son front
    /// de queue (#9874) : le canvas est alors EN AVANCE sur le binding, et lui
    /// repousser la valeur périmée le ferait reculer d'une image. On écrit la
    /// valeur en attente et on ne pousse rien.
    private func pushOutsideSlide(into uiView: StoryCanvasUIView, coordinator: Coordinator) {
        let canvasIsAhead = coordinator.slideWrites?.flush() ?? false
        guard !canvasIsAhead, !Self.slidesEqualForCanvas(uiView.slide, slide) else { return }
        uiView.slide = slide
    }

    /// Semantic equality used to decide whether to forward a slide change into
    /// `StoryCanvasUIView` (which rebuilds all CALayers via `slide.didSet`).
    ///
    /// The previous heuristic compared only element counts and silently skipped
    /// inline edits — colour, text content, position via slider, rotation,
    /// keyframes, drawing data, filters. We now compare via stable JSON
    /// fingerprints (`.sortedKeys`) so any encoded field flip yields a
    /// different `Data`. `StorySlide.mediaData` is omitted from `CodingKeys`
    /// and therefore intentionally ignored — it is composer ephemeral state
    /// that does not influence canvas rendering.
    ///
    /// On encoding failure (effectively impossible for these Codable structs)
    /// we fall back to "not equal" so the canvas always reflects the latest
    /// state rather than silently dropping a real update.
    internal static func slidesEqualForCanvas(_ a: StorySlide, _ b: StorySlide) -> Bool {
        guard a.id == b.id else { return false }
        guard let lhs = canvasFingerprint(a), let rhs = canvasFingerprint(b) else {
            return false
        }
        return lhs == rhs
    }

    /// L'empreinte joint les DEUX formes : celle du fil (canvas v3, qui porte
    /// les objets) et la forme runtime des effets. Le fil absorbe le ratio de
    /// canvas, le thumbHash, le dessin legacy et le stylage racine — s'y fier
    /// seul rendrait le canvas aveugle à ces éditions, exactement le défaut
    /// que l'empreinte a été écrite pour fermer.
    private static let fingerprintEncoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return encoder
    }()

    private static func canvasFingerprint(_ slide: StorySlide) -> Data? {
        let encoder = fingerprintEncoder
        guard let wire = try? encoder.encode(slide),
              let runtime = try? encoder.encode(slide.effects.runtimeSnapshot) else {
            return nil
        }
        return wire + runtime
    }
}
