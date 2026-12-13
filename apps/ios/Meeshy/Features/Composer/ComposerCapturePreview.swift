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

    /// L'alerte thermique s'ÉCRIT dans la capsule d'état du chrome (OPUS-19) ; l'aperçu
    /// garde son annonce VoiceOver, qu'une prise la cache à l'écran ou non.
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
