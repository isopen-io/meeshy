import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'aperçu du viseur — un seul montage de `CameraPreviewLayer` pour les deux
/// présentations** (#9134). La carte en scène et le plein écran le posent à la
/// taille qu'ils choisissent, et il la REMPLIT (#9557) : le plein écran est le
/// plein écran, la toile peinte prend les proportions de ce rectangle, et ce
/// qui part les garde. Il n'en prend aucun doigt : l'appui long qui a
/// armé le viseur est toujours en cours SOUS lui, et c'est sa levée qui décide.
///
/// **En édition, la même toile montre la source retouchée** (#9352, spec § 3.3) :
/// la vue Metal lit la photo figée ou la boucle, avec le cadrage réglé au doigt,
/// à la cadence du palier. La couche système reste montée dessous — l'objectif
/// se repose, il n'est pas démonté — et rien de l'objectif (couverture de
/// bascule, mention thermique) ne se pose sur un média qui ne vient plus de lui.
struct ComposerCapturePreview: View {
    @ObservedObject var session: ComposerCaptureSession
    let size: ComposerSceneCameraSize
    /// La vue Metal a présenté sa première image : la couche système peut se
    /// détacher sans laisser un écran noir (#9349).
    @State private var metalHasFrame = false

    private var showsThermalNotice: Bool {
        !session.phase.isEditing
            && ComposerCaptureSurfaceRule.showsThermalNotice(look: session.look, budget: session.thermalBudget)
    }

    /// La couche système montre-t-elle l'objectif ? Le vœu suit aussi la bascule,
    /// qui règle la connexion neuve dans sa transaction (#10308).
    private var mirrorsSystemLayer: Bool {
        ComposerCaptureSurfaceRule.mirrorsSystemLayer(paintsWithMetal: session.paintsWithMetal,
                                                      metalHasFrame: metalHasFrame)
    }

    /// Une retouche n'a pas besoin de l'objectif (#11133).
    private var surface: ComposerSceneCameraSurface.Shown {
        guard !session.phase.isEditing else { return .viewfinder }
        return ComposerSceneCameraSurface.shown(stage: session.stage, permission: session.camera.permission)
    }

    /// La retouche peinte : la prise, son look, et la prise floutée sous les vitres des textes (#12602).
    private func editSurface(_ source: any ComposerFrameSourcing, canvas: CGSize) -> some View {
        ComposerLiveLookSurface(look: session.look, person: session.lookPerson,
                                date: session.lookDate, framing: session.framing,
                                source: source, canvas: canvas,
                                fps: ComposerCaptureSurfaceRule.editFPS(session.thermalBudget),
                                overlay: session.retouchTexts.previewGlass(canvas: canvas))
            .id(session.phase)
    }

    /// Ce que le peintre lit en édition : la photo figée, ou la boucle.
    private var editedSource: (any ComposerFrameSourcing)? {
        session.phase.isEditing ? session.editSource : nil
    }

    var body: some View {
        ZStack {
            Color.black
            switch surface {
            case .scene:
                EmptyView()
            case .viewfinder:
                GeometryReader { exterieur in
                    let toile = CGRect(origin: .zero, size: exterieur.size)
                    let proportions = ComposerLookPainter.aspect(of: exterieur.size)
                    let canevas = ComposerLookPainter.previewCanvas(aspect: proportions)
                    ZStack {
                        CameraPreviewLayer(session: session.camera.session, sessionQueue: session.camera.sessionQueue,
                                           focusPoints: session.focusPoints, mirrorsFrames: mirrorsSystemLayer,
                                           connectionEpoch: session.camera.inputEpoch)
                            .background(GeometryReader { proxy in
                                Color.clear.adaptiveOnChange(of: proxy.frame(in: .global), initial: true) { _, cadre in
                                    session.focusPoints.previewFrame = cadre
                                }
                            })
                        if let source = editedSource {
                            editSurface(source, canvas: canevas)
                        } else {
                            if session.paintsWithMetal {
                                ComposerLiveLookSurface(look: session.look, person: session.lookPerson,
                                                        date: session.lookDate, framing: .identity,
                                                        source: session.camera.liveFeed, canvas: canevas,
                                                        fps: session.thermalBudget.previewFPS,
                                                        surfaceScale: session.thermalBudget.surfaceScale,
                                                        onFirstFrame: { metalHasFrame = true })
                            }
                            if let couverture = session.camera.switchCover {
                                Image(decorative: couverture, scale: 1)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: toile.width, height: toile.height)
                                    .clipped()
                                    .transition(.opacity)
                            }
                            if showsThermalNotice {
                                VStack {
                                    Text(ComposerCaptureCopy.thermalNotice)
                                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, MeeshySpacing.md)
                                        .padding(.vertical, MeeshySpacing.sm)
                                        .adaptiveLiquidGlass(in: Capsule())
                                        .padding(.top, MeeshySpacing.xl * 2)
                                    Spacer()
                                }
                            }
                        }
                    }
                    .frame(width: toile.width, height: toile.height)
                    .modifier(ComposerCameraSwitchVeilStyle(switching: editedSource == nil
                                                            && session.camera.isSwitchingCamera))
                    .animation(.easeOut(duration: 0.15), value: session.camera.switchCover != nil)
                    .position(x: toile.midX, y: toile.midY)
                    .adaptiveOnChange(of: proportions, initial: true) { _, vues in
                        session.canvasAspect = vues
                    }
                }
            case .permissionRefused:
                CameraPermissionPanel()
            }
        }
        .adaptiveOnChange(of: mirrorsSystemLayer, initial: true) { _, montre in
            session.camera.previewMirroring.isWanted = montre
        }
        .adaptiveOnChange(of: session.paintsWithMetal) { _, peint in
            if !peint { metalHasFrame = false }
        }
        .adaptiveOnChange(of: session.phase.isEditing) { _, _ in
            metalHasFrame = false
        }
        .adaptiveOnChange(of: showsThermalNotice) { _, montree in
            if montree { UIAccessibility.post(notification: .announcement, argument: ComposerCaptureCopy.thermalNotice) }
        }
        .clipShape(RoundedRectangle(
            cornerRadius: ComposerCapturePlacement.radius(for: size, editing: session.phase.isEditing,
                                                           framed: session.editFramesScene),
            style: .continuous))
        .allowsHitTesting(false)
        .offset(y: ComposerSceneCameraFrame.dismissOffset(translationY: session.dismissDrag))
        .opacity(ComposerSceneCameraFrame.dismissOpacity(translationY: session.dismissDrag))
    }
}

/// **Le chrome du viseur — la nappe de gestes, la rangée haute et le bas de la
/// capture, câblés une fois** (#9134, #9351).
///
/// Chaque geste de la nappe est DÉCIDÉ par la table (`ComposerCaptureGesture`) :
/// un toucher vise, le second d'un double photographie — lu par le seul
/// décideur du toucher, qui ne retarde jamais le premier (#9464, #9566) —, l'appui long
/// filme un segment, le glissé pilote la prise tenue, zoome une prise en cours
/// ou range le viseur hors prise, PROGRESSIF et ANNULABLE (directive
/// 2026-08-30), le pincement zoome. VoiceOver reçoit les mêmes prises en actions
/// nommées, projetées de la table.
///
/// **Une prise ne part jamais en silence** : pendant l'enregistrement (#9753)
/// comme avec des segments en attente, la croix ou le glissé qui fermerait le
/// viseur demande d'abord « Abandonner la vidéo ? ». La rangée haute reste donc
/// montée pendant la prise : la croix et le chrono y demeurent.
///
/// **En édition, la même nappe cadre le média** (#9352, spec § 3.3), dans sa
/// scène posée sur le sol (#9567) dont quatre crochets — que l'outil Crop fait
/// paraître et disparaître (#9754) — règlent la taille : un doigt
/// le déplace, deux le zooment — chaque image avance de l'écart depuis la
/// précédente, donc les deux gestes se composent sans se disputer une ancre.
/// La croix abandonne la retouche et revient viser ; elle reste vivante pendant
/// le rendu de « Terminé », quand le reste se tait.
struct ComposerCaptureChrome: View {
    @ObservedObject var session: ComposerCaptureSession
    let size: ComposerSceneCameraSize
    var offersSizeToggle = true
    var allowsPhoto = true
    var allowsVideo = true
    var onToggleSize: () -> Void = {}
    let onDisarm: () -> Void
    let onValidateSegments: () -> Void
    /// Les objets de la scène, posés sur l'aperçu à la place de la carte (#17432) — `nil` hors du composer.
    var sceneObjects: ComposerViewfinderSceneCanvas?
    var sceneObjectsFrame: CGRect?

    /// L'anneau de la dernière mise au point — un état de VUE, pas de la machine.
    @State private var focusMark: ComposerCaptureFocusMark?
    /// Le ticket du dernier effacement prévu de l'anneau : seul le plus récent
    /// l'efface, un glissé du soleil en repousse l'échéance (OPUS-5).
    @State private var markFadeTicket = 0
    @State private var exposureDragging = false
    /// Le biais posé au soleil — un état de VUE, comme l'anneau qu'il suit.
    @State private var exposure = ComposerCaptureExposureDial()
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    /// Retombe tout seul quand le pincement finit — y compris annulé par le
    /// système, qui n'appelle pas `onEnded`.
    @GestureState private var pinchActive = false
    /// Le dernier pas du glissé et du pincement de cadrage — des états de VUE.
    @State private var reframeStep: ComposerCaptureReframeStep?
    /// Ce qu'est le glissé de retouche en cours, fixé à son premier pas (#10930).
    @State private var editSwipeMode: ComposerEditSwipe.Mode?
    @State private var rezoomStep: CGFloat?
    /// La fin de la dernière tenue — sa levée ne compte pas pour un toucher.
    @State private var holdEndedAt: Date?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(ComposerCaptureGrid.storageKey) private var gridEnabled = false
    @Environment(\.composerViewfinderClosesLibrary) private var closesLibrary
    /// Le glisser d'un objet posé : ses cibles, la copie en haut, la poubelle en bas (#18712).
    @StateObject private var sceneDrag = ComposerSceneDragDrop()

    /// Le pas d'un balayage VoiceOver sur le média : un quart de plus, ou de moins.
    private static let accessibleZoomStep: CGFloat = 1.25

    private var context: ComposerCaptureGestureContext {
        session.gestureContext(allowsPhoto: allowsPhoto, allowsVideo: allowsVideo)
    }

    /// Sous un cadre, la rangée haute se pose sur un voile qui lui garde 4,5:1 (#9777),
    /// réglé sur la luminance mesurée de la bande du cadre qu'elle couvre ; le bas
    /// n'en a plus (#18639) — ses mots se tiennent par leur ombre portée.
    @State private var chromeBands: ComposerCaptureChromeBands?
    /// Le chrome au repos retombe à 35 % (CAM-8).
    @State private var chromeRest: Double = 1

    private var framed: Bool { session.look.frame != ComposerPhotoFrame.none }

    /// On écrit sur l'aperçu (#18638) : le bas du viseur et la phrase du geste cèdent au clavier.
    private var typing: Bool { sceneObjects?.typing != nil }

    private var chromeVeilTop: Double {
        ComposerCaptureChromeLegibility.veilOpacity(framed: framed, bandLuminance: chromeBands?.measuring(session.look.frame)?.top)
    }

    /// Le cadre de l'aperçu, à sa toile : la scène que la vue Metal peint déjà.
    private var chromeBandKey: ComposerLookSceneKey? {
        guard framed else { return nil }
        return ComposerLookSceneKey(look: session.look, canvas: ComposerLookPainter.previewCanvas(aspect: session.canvasAspect),
                                    date: session.lookDate, person: session.lookPerson)
    }

    /// Un objet sous le doigt : seuls l'objet et ses cibles restent (#18787).
    private var showsChrome: Bool {
        ComposerViewfinderScene.showsChrome(dragging: sceneDrag.isDragging)
    }

    /// « Terminé » rend : seule la croix répond encore.
    private var finishing: Bool {
        session.phase.isEditing && session.isRenderingLook
    }

    var body: some View {
        ZStack {
            GeometryReader { proxy in
                let origine = proxy.frame(in: .global).origin
                Color.clear
                    .contentShape(Rectangle())
                    .gesture(holdGesture.simultaneously(with: tapGesture(origin: origine)))
                    .simultaneousGesture(dragGesture)
                    .simultaneousGesture(pinchGesture)
                    .adaptiveOnChange(of: pinchActive) { _, actif in
                        guard !actif else { return }
                        rezoomStep = nil
                        session.endPinchZoom()
                    }
                    .overlay(alignment: .topLeading) { viewfinderMarks }
                    .accessibilityElement()
                    .accessibilityLabel(session.phase.isEditing
                        ? ComposerCaptureCopy.reframe
                        : ComposerSceneCameraCopy.shutterLabel(mode: session.mode ?? .photo, stage: session.stage))
                    .accessibilityValue(session.phase.isEditing ? ComposerSceneCameraCopy.zoomValue(session.framing.scale) : "")
                    .composerCaptureAccessibilityActions(zone: .scene, context: context) { action in
                        performAccessible(action, origin: origine)
                    }
                    .accessibilityAdjustableAction { sens in
                        switch sens {
                        case .increment: adjustAccessible(up: true)
                        case .decrement: adjustAccessible(up: false)
                        @unknown default: break
                        }
                    }
                    .overlay(alignment: .topLeading) { exposureLayer(width: proxy.size.width) }
                    .allowsHitTesting(!finishing)
            }
            typingTouchCatcher
            sceneObjectsLayer
            cropBrackets
            if !finishing, session.offersEditPlayback { editPlayback }
            if showsChrome { cropPresets }
            ComposerEditTextLayer(session: session, board: session.retouchTexts)
            if !typing, showsChrome { ComposerCaptureGestureHint(session: session) }
            libraryTouchCatcher
            VStack(spacing: 0) {
                // Toujours montée : une rangée retirée peut rester peinte le temps
                // d'une transition, et porte la croix qui présente l'alerte.
                topRow.opacity(showsTopRow ? chromeRest : 0)
                    .allowsHitTesting(showsTopRow)
                    .accessibilityHidden(!showsTopRow)
                    .overlay(alignment: .topTrailing) { ComposerCropCancelButton(session: session) }
                Spacer(minLength: 0)
                if showsChrome { bottomRow }
            }
            .modifier(ComposerCaptureChromeBandWatch(key: chromeBandKey, bands: $chromeBands, veils: [chromeVeilTop], animation: reduceMotion ? nil : .easeOut(duration: 0.2)))
            sceneDragTargets
            if session.isRenderingLook { renderingSpinner }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: session.showsCropBrackets)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: showsTopRow)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: typing)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: showsChrome)
        .modifier(ComposerCaptureChromeRestWatch(session: session, timer: session.selfTimer, opacity: $chromeRest))
        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.85), value: session.editChromeShown)
        .modifier(ComposerCaptureDismissAndBudget(session: session))
        .alert(ComposerSceneCameraCopy.discardTitle(photo: session.discardPrompt.request?.photo ?? false),
               isPresented: Binding(get: { session.discardPrompt.isPresented },
                                    set: { montree in
                                        // Hors de la mise à jour de la vue (« Publishing changes from within
                                        // view updates », mesuré au test d'interface #10930).
                                        guard !montree else { return }
                                        Task { @MainActor in session.discardPrompt.dismiss() }
                                    })) {
            Button(ComposerSceneCameraCopy.discardConfirm, role: .destructive) {
                if ComposerCaptureDiscardFlow.confirm(session) { onDisarm() }
            }
            Button(ComposerSceneCameraCopy.discardKeep, role: .cancel) { ComposerCaptureDiscardFlow.keep(session) }
        }
    }

    /// En retouche, le bas suit le chrome (#10930) : la prise garde tout l'écran, les outils se
    /// posent par-dessus. Pendant la frappe sur l'aperçu, il cède au clavier (#18638).
    @ViewBuilder
    private var bottomRow: some View {
        if ComposerViewfinderScene.servesCaptureControls(typing: typing),
           !session.phase.isEditing || session.editChromeShown {
            ComposerCaptureBottomRow(session: session, context: context, railOpacity: chromeRest)
                .allowsHitTesting(!finishing)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    /// **Pendant la frappe sur l'aperçu, un toucher à vide termine la saisie** (#18638) : posée
    /// sur la nappe de capture, sous les objets, elle ne laisse partir ni photo ni vidéo.
    @ViewBuilder
    private var typingTouchCatcher: some View {
        if let saisie = sceneObjects?.typing {
            Color.black.opacity(ComposerViewfinderScene.typingVeilOpacity)
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { saisie.onDismiss() }
                .transition(.opacity)
                .accessibilityHidden(true)
        }
    }

    /// **La galerie ouverte par-dessus, un toucher sur le viseur la referme** (#18709) : posé
    /// au-dessus des objets et sous le chrome, le voile ne laisse partir ni photo, ni vidéo, ni zoom.
    @ViewBuilder
    private var libraryTouchCatcher: some View {
        if let refermer = closesLibrary,
           ComposerViewfinderScene.route(onChrome: false, onSceneObject: false, objectsTakeTouches: false, libraryOpen: true) == .closeLibrary {
            Color.clear
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0).onEnded { _ in refermer() })
                .accessibilityElement()
                .accessibilityLabel(ComposerCameraCopy.closeLibrary)
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { refermer() }
        }
    }

    /// **Les cibles du glisser d'un objet posé** (#18712) : au-dessus de tout, sans prendre aucun
    /// toucher ; elles ne paraissent que pendant le glisser.
    @ViewBuilder
    private var sceneDragTargets: some View {
        if let actions = sceneObjects?.dropActions {
            GeometryReader { proxy in
                let emplacements = sceneObjectsFrame.map {
                    ComposerSceneDragTargetSlots(scene: $0, container: proxy.size)
                }
                MeeshyDragTargets(state: sceneDrag.targets,
                                  topSlot: emplacements?.top, bottomSlot: emplacements?.bottom,
                                  labels: ComposerCameraCopy.dragTargets,
                                  onDuplicate: { sceneDrag.drop(.duplicate, actions: actions) },
                                  onRemove: { sceneDrag.drop(.remove, actions: actions) })
            }
        }
    }

    /// **La scène sur le viseur** (#17432) : ses objets, sans son fond, à la place de la carte —
    /// au-dessus de la nappe, sous le chrome. Un toucher sur un objet le prend, une zone vide
    /// traverse vers la capture.
    @ViewBuilder
    private var sceneObjectsLayer: some View {
        if let sceneObjects, let cadre = sceneObjectsFrame, !session.editFramesScene {
            ComposerViewfinderObjectsLayer(canvas: sceneObjects.feeding(sceneDrag), frame: cadre)
                .transition(.opacity)
        }
    }

    /// Les quatre crochets du recadrage, sur la scène.
    @ViewBuilder
    private var cropBrackets: some View {
        if !finishing, session.showsCropBrackets, let aspect = session.editAspect {
            GeometryReader { proxy in
                let zone = ComposerEditScene.area(container: proxy.size, top: 0, bottom: 0, panels: session.editPanels,
                                                  framed: session.editFramesScene, playback: session.offersEditPlayback)
                ComposerCropBrackets(scene: ComposerEditScene.rect(aspect: aspect, in: zone), area: zone) { cadre in
                    guard cadre.height > 0 else { return }
                    session.setEditAspect(cadre.width / cadre.height)
                }
            }
            .animation(reduceMotion ? nil : ComposerCaptureMount<EmptyView>.growth, value: session.editAspect)
            .animation(reduceMotion ? nil : ComposerCaptureMount<EmptyView>.growth, value: session.editPanels)
            .transition(.opacity)
        }
    }

    /// **Les formats, PAR-DESSUS le cadre** (#15193), au-dessus de ses crochets
    /// du bas, en puces et sans « Annuler » (#18639).
    @ViewBuilder
    private var cropPresets: some View {
        if !finishing, session.showsCropBrackets, let aspect = session.editAspect {
            GeometryReader { proxy in
                let zone = ComposerEditScene.area(container: proxy.size, top: 0, bottom: 0, panels: session.editPanels,
                                                  framed: session.editFramesScene, playback: session.offersEditPlayback)
                let rangee = ComposerEditPresetsLayout.frame(scene: ComposerEditScene.rect(aspect: aspect, in: zone))
                ScrollView(.horizontal, showsIndicators: false) {
                    ComposerCropPresetBar(selected: ComposerCropFlow.preset(of: session)) {
                        ComposerCropFlow.apply($0, to: session)
                    }
                }
                .frame(width: rangee.width, height: rangee.height)
                .position(x: rangee.midX, y: rangee.midY)
            }
            .animation(reduceMotion ? nil : ComposerCaptureMount<EmptyView>.growth, value: session.editAspect)
            .transition(.opacity)
        }
    }

    /// Le rendu du look est en cours : la prise attend, et le dit.
    private var renderingSpinner: some View {
        ProgressView()
            .progressViewStyle(.circular)
            .tint(.white)
            .controlSize(.large)
            .padding(MeeshySpacing.lg)
            .adaptiveLiquidGlass(in: Circle())
            .accessibilityLabel(ComposerCaptureCopy.rendering)
    }

    /// **(x) et « Terminé » cèdent la place aux éléments d'édition** (porteur
    /// 2026-10-20) : une famille ouverte ou un outil montré les cache. Pendant le
    /// glisser d'un objet, ils se retirent avec tout le chrome (#18787).
    private var showsTopRow: Bool {
        guard showsChrome else { return false }
        return !session.phase.isEditing
            || ComposerEditTools.showsTopRow(familyOpen: session.openFamily != nil, shownTools: session.shownEditTools)
    }

    private var topRow: some View {
        ComposerSceneCameraBar(
            stage: session.stage,
            flashMode: session.flash,
            onCycleFlash: { session.cycleFlash() },
            onFlipCamera: { session.flipCamera() },
            onDisarm: { requestDisarm() },
            size: size,
            onToggleSize: onToggleSize,
            offersSizeToggle: offersSizeToggle,
            segments: session.segments,
            onDropLastSegment: { session.dropLastSegment() },
            onValidateSegments: { validate() },
            liveDuration: session.camera.recordingDuration,
            recordingBudget: session.recordingBudget,
            holding: session.barCapture.holding,
            flashIntensity: session.barCapture.flashIntensity,
            onFlashIntensity: { session.setFlashIntensity($0) },
            cameraPosition: session.barCapture.cameraPosition,
            flipping: session.barCapture.flipping,
            editing: session.phase.isEditing,
            rendering: session.isRenderingLook || session.takeSaveState == .saving,
            onDone: { session.finishEditing() },
            saveState: session.takeSaveState,
            onSave: { session.saveTakeToPhotos() })
        .background(ComposerCaptureChromeVeil(opacity: chromeVeilTop))
    }

    /// **Lecture et volume d'une vidéo, en haut à droite sous « Terminé »,
    /// toujours visibles** (porteur 2026-10-20) — outil ouvert ou non, chrome
    /// montré ou non.
    private var editPlayback: some View {
        GeometryReader { proxy in
            let rangee = ComposerEditPlaybackLayout.frame(container: proxy.size, hasAudio: session.takeHasAudio)
            ComposerEditPlaybackControls(paused: session.editPaused,
                                         hasAudio: session.takeHasAudio,
                                         muted: session.takeSound.muted,
                                         onTogglePlayback: { session.toggleEditPlayback() },
                                         onToggleMute: { session.toggleTakeMute() })
                .frame(width: rangee.width, height: rangee.height)
                .position(x: rangee.midX, y: rangee.midY)
        }
        // Toujours montée pour une vidéo ; pendant le glisser d'un objet, elle
        // s'efface avec le chrome sans quitter l'arbre (#18787).
        .opacity(showsChrome ? 1 : 0)
        .allowsHitTesting(showsChrome)
        .accessibilityHidden(!showsChrome)
        .transition(.opacity)
    }

    /// **« ✓ Valider »** (A8, #17109) : des segments en attente se posent ;
    /// sans prise, rien ne se perd et la scène revient tout de suite.
    private func validate() {
        guard ComposerCaptureSegments.canValidate(session.segments) else { return onDisarm() }
        onValidateSegments()
    }

    /// La croix et le glissé de rangement passent par ici : un enregistrement
    /// en cours, des segments en attente (#9753) ou une prise en retouche qui
    /// n'est pas dans Photos (#9781) demandent confirmation ; sinon le viseur se
    /// range — ou, en retouche, on revient viser — tout de suite.
    private func requestDisarm() {
        let retouche = session.phase.isEditing
        guard ComposerCaptureDiscardRule.asksBeforeClosing(stage: session.stage, editing: retouche,
                                                           segments: session.segments,
                                                           takeSave: session.takeSaveState) else {
            return retouche ? session.cancelEditing() : onDisarm()
        }
        HapticFeedback.warning()
        session.discardPrompt.ask(take: retouche, photo: session.phase == .editing(.photo))
    }

    /// Un geste sur la scène, décidé par la table.
    private func scene(_ geste: ComposerCaptureGestureKind) {
        session.perform(ComposerCaptureGesture.action(zone: .scene, gesture: geste, context: context), item: nil)
    }

    /// **VoiceOver ne TIENT pas un doigt** : « Filmer » part verrouillé et
    /// « Arrêter » le termine ; « Mettre au point » vise le centre de l'image.
    private func performAccessible(_ action: ComposerCaptureAction, origin: CGPoint) {
        switch action {
        case .focus:
            let cadre = session.focusPoints.previewFrame
            focus(at: CGPoint(x: cadre.midX, y: cadre.midY), origin: origin)
        case .filmSegment, .filmToGallery:
            session.perform(action, item: nil)
            session.lockPendingTake()
        default:
            session.perform(action, item: nil)
        }
    }

    /// **VoiceOver ne pince pas : il incrémente** — le zoom de l'objectif pendant
    /// une prise, celui du média en édition.
    private func adjustAccessible(up: Bool) {
        guard !session.phase.isEditing else {
            let pas = up ? Self.accessibleZoomStep : 1 / Self.accessibleZoomStep
            return session.rezoom(from: session.framing, scale: pas)
        }
        guard session.stage == .recording else { return }
        session.stepZoom(up: up)
    }

    /// L'appui long et le toucher se reconnaissent CÔTE À CÔTE (#9566) : derrière
    /// un `exclusively(before:)`, le toucher ne partait jamais — ni mise au
    /// point, ni double. La levée d'une tenue, elle, n'est pas un toucher.
    private var holdGesture: some Gesture {
        LongPressGesture(minimumDuration: ComposerSceneQuickCapture.armedHoldDuration)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .onChanged { valeur in
                guard case .second(true, _) = valeur, session.holdStartedAt == nil else { return }
                session.selfTimer.cancel()
                scene(.longPress)
            }
            .onEnded { _ in
                holdEndedAt = Date()
                session.endHold()
            }
    }

    private var dragGesture: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { valeur in
                switch ComposerCaptureGesture.action(zone: .scene, gesture: .drag, context: context) {
                case .steerTake:
                    session.holdChanged(CGPoint(x: valeur.translation.width, y: valeur.translation.height))
                case .zoom:
                    session.dragZoom(translationY: valeur.translation.height)
                case .close:
                    session.followDismissDrag(translationY: valeur.translation.height)
                case .reframe:
                    let mode = editSwipeMode ?? ComposerEditSwipe.mode(translation: valeur.translation,
                                                                       zoomed: session.framing.scale > 1.001,
                                                                       cropping: session.editFramesScene)
                    editSwipeMode = mode
                    if mode == .reframe { reframe(valeur) }
                default:
                    return
                }
            }
            .onEnded { valeur in
                reframeStep = nil
                session.endZoomDrag()
                let glisse = editSwipeMode == .swipe
                editSwipeMode = nil
                if glisse, session.phase.isEditing {
                    switch ComposerEditSwipe.outcome(translationY: valeur.translation.height) {
                    case .reveal: session.revealEditChrome()
                    case .hide: session.hideEditChrome()
                    case .none: break
                    }
                    return
                }
                guard session.holdStartedAt == nil else { return }
                guard session.releaseDismissDrag(translationY: valeur.translation.height) else { return }
                HapticFeedback.light()
                requestDisarm()
            }
    }

    /// **Le doigt déplace le média** : il avance de l'écart depuis le pas
    /// précédent de CE glissé — reconnu à son point de départ, un glissé que le
    /// système annule sans fin ne lègue donc rien au suivant. La case mesurée est
    /// celle de l'aperçu, pas celle des commandes.
    private func reframe(_ valeur: DragGesture.Value) {
        let pas = ComposerCaptureReframeStep(start: valeur.startLocation, translation: valeur.translation)
        let avant = reframeStep.flatMap { $0.start == pas.start ? $0.translation : nil } ?? pas.translation
        reframeStep = pas
        session.reframe(from: session.framing,
                        translation: CGSize(width: pas.translation.width - avant.width,
                                            height: pas.translation.height - avant.height),
                        viewSize: session.focusPoints.previewFrame.size)
    }

    /// **Pincer zoome l'objectif** (#9295), dans les deux montages — et, en
    /// édition, le média, de l'écart depuis le pas précédent du pincement.
    private var pinchGesture: some Gesture {
        MagnificationGesture()
            .updating($pinchActive) { _, actif, _ in actif = true }
            .onChanged { echelle in
                switch ComposerCaptureGesture.action(zone: .scene, gesture: .pinch, context: context) {
                case .zoom:
                    session.pinchZoom(scale: echelle)
                case .reframe:
                    guard echelle > 0 else { return }
                    session.rezoom(from: session.framing, scale: echelle / (rezoomStep ?? 1))
                    rezoomStep = echelle
                default:
                    return
                }
            }
            .onEnded { _ in
                rezoomStep = nil
                session.endPinchZoom()
            }
    }

    /// **Un toucher vise, le second d'un double photographie** (#9464) — lu par
    /// le seul décideur du toucher, qui n'attend rien : le premier vise tout de
    /// suite. Le point part dans le repère global, celui où l'aperçu mesure son
    /// cadre ; l'anneau se pose dans celui de la nappe.
    private func tapGesture(origin: CGPoint) -> some Gesture {
        SpatialTapGesture(count: 1, coordinateSpace: .global).onEnded { toucher in
            guard !session.pinchSpoilsGestures, session.holdStartedAt == nil,
                  !ComposerCaptureTapRule.followsAHold(holdEndedAt, now: Date()),
                  !session.discardPrompt.swallowsTap(now: Date()) else { return }
            let geste = ComposerCaptureGesture.action(zone: .scene, gesture: .tap, context: context)
            guard geste != .toggleEditChrome else { return session.perform(geste, item: nil) }
            switch session.tapAction(context: context) {
            case .photo: session.perform(.photoToEdit, item: nil)
            case .focus: focus(at: toucher.location, origin: origin)
            }
        }
    }

    /// L'anneau ne paraît que si l'objectif a vraiment visé.
    private func focus(at location: CGPoint, origin: CGPoint) {
        guard session.focus(atGlobalPoint: location) else { return }
        let marque = ComposerCaptureFocusMark(
            id: UUID(), location: CGPoint(x: location.x - origin.x, y: location.y - origin.y))
        focusMark = marque
        exposureDragging = false
        exposure = ComposerCaptureExposureDial()
        scheduleMarkFade(marque)
    }

    /// La grille des tiers (CAM-2), sous l'anneau de mise au point, et le
    /// compte du retardateur (CAM-4), qui s'arrête quand le viseur s'en va.
    private var viewfinderMarks: some View {
        ZStack(alignment: .topLeading) {
            if ComposerCaptureGrid.shows(enabled: gridEnabled, editing: session.phase.isEditing) {
                ComposerCaptureGridOverlay()
                ComposerCaptureLevelLine()
            }
            focusRing
            ComposerCaptureCountdown(timer: session.selfTimer)
        }
        .onDisappear { session.selfTimer.cancel() }
        .modifier(ComposerCaptureAnnouncer(camera: session.camera, stage: session.stage))
        .modifier(ComposerFaceUprightFeed(feed: session.camera.liveFeed))
    }

    @ViewBuilder private var focusRing: some View {
        if let focusMark {
            ComposerCaptureFocusRing(reduceMotion: reduceMotion)
                .id(focusMark.id)
                .position(focusMark.location)
                .allowsHitTesting(false)
        }
    }

    private var offersExposure: Bool {
        ComposerCaptureExposure.offered(stage: session.stage, editing: session.phase.isEditing,
                                        range: session.controls.exposureBiasRange)
    }

    /// Posé APRÈS l'élément d'accessibilité de la scène : le soleil reste son
    /// propre élément VoiceOver, et les gestes de la scène ne le voient pas.
    @ViewBuilder private func exposureLayer(width: CGFloat) -> some View {
        if let focusMark, offersExposure {
            exposureSun(beside: focusMark, width: width)
        }
    }

    /// Le biais rendu par le cadran part à l'objectif ; le neutre se sent.
    private func sendExposure(_ valeur: Float?) {
        if ComposerCaptureExposure.send(valeur, to: session.controls) { HapticFeedback.light() }
    }

    /// L'anneau s'efface à son échéance — sauf si un effacement plus récent a
    /// été prévu, ou si le doigt tient le soleil.
    private func scheduleMarkFade(_ marque: ComposerCaptureFocusMark) {
        markFadeTicket += 1
        let ticket = markFadeTicket
        let duree = ComposerCaptureExposure.markLifetime(adjustable: offersExposure,
                                                         voiceOver: voiceOverEnabled)
        Task { @MainActor in
            _ = await cancellableSleep(for: .seconds(duree))
            guard ticket == markFadeTicket, !exposureDragging, focusMark == marque else { return }
            focusMark = nil
        }
    }

    /// **Le soleil d'exposition** (OPUS-5) : à côté de l'anneau, il monte quand
    /// l'image s'éclaircit. Son glissé lui est propre — il ne zoome pas et ne
    /// range pas le viseur, ceux de la scène ne le voient pas.
    private func exposureSun(beside marque: ComposerCaptureFocusMark, width: CGFloat) -> some View {
        let diametre = ComposerCaptureFocusRing.diameter
        let objectif = session.controls
        let biais = exposure.bias(on: objectif.currentPosition)
        return ComposerCaptureExposureSun(bias: biais)
            .position(x: ComposerCaptureExposure.sunX(ringX: marque.location.x, ringDiameter: diametre, width: width),
                      y: marque.location.y + ComposerCaptureExposure.sunOffsetY(biais))
            .highPriorityGesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .global)
                    .onChanged { valeur in
                        exposureDragging = true
                        sendExposure(exposure.drag(translationY: valeur.translation.height,
                                                   range: objectif.exposureBiasRange, lens: objectif.currentPosition))
                    }
                    .onEnded { _ in
                        exposureDragging = false
                        exposure.endDrag()
                        scheduleMarkFade(marque)
                    })
            .accessibilityAdjustableAction { sens in
                guard sens == .increment || sens == .decrement else { return }
                sendExposure(exposure.step(up: sens == .increment, range: objectif.exposureBiasRange,
                                           lens: objectif.currentPosition))
                scheduleMarkFade(marque)
            }
    }
}

/// **Le soleil d'exposition** (OPUS-5) : glisser vers le haut éclaircit, vers
/// le bas assombrit. La zone de toucher fait 44 pt, le dessin moins.
/// Le glissé de rangement déplace le chrome, et **le maximum du format clôt la prise** (A9,
/// #17109) : la durée vue par le chrono, segments compris.
private struct ComposerCaptureDismissAndBudget: ViewModifier {
    @ObservedObject var session: ComposerCaptureSession

    func body(content: Content) -> some View {
        content
            .offset(y: ComposerSceneCameraFrame.dismissOffset(translationY: session.dismissDrag))
            .opacity(ComposerSceneCameraFrame.dismissOpacity(translationY: session.dismissDrag))
            .adaptiveOnChange(of: session.camera.recordingDuration) { _, duree in
                ComposerCaptureRecordingBudget.enforce(on: session, elapsed: ComposerCaptureSegments.elapsed(
                    segments: session.segments, live: duree, recording: session.stage == .recording))
            }
    }
}

private struct ComposerCaptureExposureSun: View {
    let bias: Float

    var body: some View {
        Image(systemName: "sun.max.fill")
            .font(.title3.weight(.semibold))
            .foregroundStyle(Color.white)
            .shadow(color: .black.opacity(0.45), radius: 3)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
            .accessibilityElement()
            .accessibilityLabel(ComposerCaptureCopy.exposure)
            .accessibilityValue(ComposerCaptureExposure.valueText(bias))
    }
}

/// Un pas du glissé de cadrage : le glissé auquel il appartient, et sa course.
nonisolated private struct ComposerCaptureReframeStep: Equatable, Sendable {
    let start: CGPoint
    let translation: CGSize
}

/// **L'anneau de mise au point** (#9295) : il se pose où le doigt a visé, se
/// resserre pendant que l'objectif mesure, puis s'efface. Sans animation quand
/// l'auteur a réduit les mouvements — il paraît, et s'efface.
private struct ComposerCaptureFocusRing: View {
    let reduceMotion: Bool

    static let diameter: CGFloat = 72
    @State private var settled = false

    var body: some View {
        Circle()
            .stroke(Color.white, lineWidth: 2)
            .frame(width: Self.diameter, height: Self.diameter)
            .shadow(color: .black.opacity(0.45), radius: 3)
            .scaleEffect(settled || reduceMotion ? 1 : 1.35)
            .opacity(settled || reduceMotion ? 1 : 0)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { settled = true }
            }
            .accessibilityHidden(true)
    }
}
