import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// #8394 — la pilule du bas, identique en audio, en vidéo et en groupe :
// (…) · Micro · Sortie · Fin. #8459 — la pilule est UN bloc de verre réel,
// #17323 — et chacun de ses boutons un verre interactif à lui.
// #8550 — en groupe, le (…) empile au-dessus de la rangée de base une rangée
// par famille (« Mon image », « L'appel »). #17327 — à deux, il fait sortir
// deux rails sur les bords (`CallView+Rails.swift`) et la pilule ne grandit
// pas ; `CallControlsDisposition` choisit. #8578 — un panneau REMPLACE les
// rangées, jamais empilé. La conversation n'est pas une action : sa seule
// porte est l'en-tête (#8436).

enum CallControlsCopy {
    static func moreLabel(isExpanded: Bool) -> String {
        isExpanded
            ? String(localized: "call.control.more.hide", defaultValue: "Masquer les actions", bundle: .main)
            : String(localized: "call.control.more.show", defaultValue: "Afficher les actions", bundle: .main)
    }

    static func cameraLabel(isEnabled: Bool) -> String {
        isEnabled
            ? String(localized: "call.control.camera.off", defaultValue: "Couper la caméra", bundle: .main)
            : String(localized: "call.control.camera.on", defaultValue: "Activer la caméra", bundle: .main)
    }

    static func cameraCaptionKey(isPaused: Bool) -> String {
        isPaused ? "call.control.video.paused.caption" : "call.control.camera.caption"
    }

    static func cameraCaption(isPaused: Bool) -> String {
        String(localized: String.LocalizationValue(cameraCaptionKey(isPaused: isPaused)), bundle: .main)
    }

    static var outputAudioLabel: String {
        String(localized: "call.control.output.a11y", defaultValue: "Sortie audio", bundle: .main)
    }

    static var moreCaption: String {
        String(localized: "call.control.more.caption", defaultValue: "Plus", bundle: .main)
    }

    static var moreHint: String {
        String(localized: "call.control.more.hint", defaultValue: "Affiche ou range les actions de l'appel", bundle: .main)
    }

    static func moreValue(isExpanded: Bool) -> String {
        isExpanded
            ? String(localized: "message.long.expanded", defaultValue: "Déplié", bundle: .main)
            : String(localized: "message.long.collapsed", defaultValue: "Replié", bundle: .main)
    }

    static var myImage: String {
        String(localized: "call.actions.myImage", defaultValue: "Mon image", bundle: .main)
    }

    static var theCall: String {
        String(localized: "call.actions.theCall", defaultValue: "L'appel", bundle: .main)
    }

    static var actions: String {
        String(localized: "call.actions", defaultValue: "Actions de l'appel", bundle: .main)
    }

    static var flipCaption: String {
        String(localized: "call.control.flipCamera.caption", defaultValue: "Retourner", bundle: .main)
    }

    static var effectsCaption: String {
        String(localized: "call.control.effects.caption", defaultValue: "Effets", bundle: .main)
    }

    static var closePanel: String {
        String(localized: "call.panel.close", defaultValue: "Fermer", bundle: .main)
    }

    static var backToMenu: String {
        String(localized: "call.panel.back", defaultValue: "Retour aux actions", bundle: .main)
    }

    static var effects: String {
        String(localized: "call.control.effects", defaultValue: "Effets de ma caméra", bundle: .main)
    }

    static var effectsHint: String {
        String(localized: "call.control.effects.hint", defaultValue: "Libère l'écran pour choisir un effet, un à la fois", bundle: .main)
    }

    static func familyTitle(_ family: CallActionFamily) -> String {
        switch family {
        case .myImage: return myImage
        case .theCall: return theCall
        }
    }
}

extension CallView {
    private static let pillGlyphDiameter: CGFloat = 48
    private static let rowGlyphDiameter: CGFloat = 44
    private static let rowCellWidth: CGFloat = 68

    private var actionContext: CallActionContext {
        let isConnected: Bool = {
            if case .connected = callManager.callState { return true }
            return false
        }()
        return CallActionContext(
            isOnMac: isOnMac,
            isVideoEnabled: callManager.isVideoEnabled,
            hasSelectableCameras: callManager.availableCameras.count > 1
                && (isOnMac || callManager.availableCameras.contains(where: { $0.isExternal })),
            isConnected: isConnected,
            mayRecord: callManager.mayRequestRecording || callManager.recording.phase.isActive,
            showsVideo: callManager.isVideoUIActive
        )
    }

    var currentActionSet: CallActionSet {
        CallActionSet.resolve(actionContext)
    }

    /// Le déploiement du (…) : un ressort, ou un simple fondu avec Réduire
    /// les animations — jamais une bascule sèche.
    var disclosureAnimation: Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.35, dampingFraction: 0.85)
    }

    // MARK: - Pill

    private static let pillShape = RoundedRectangle(cornerRadius: 32, style: .continuous)

    /// Les rangées naissent du bas du bloc, là où est le (…) ; la rangée de base s'y retire par
    /// le même morphisme (le verre se resserre). Réduire les animations : un fondu, rien ne bouge.
    /// Loi 17.2 — la transition porte son mouvement : la mise en page, elle, se pose d'un coup.
    private var unfoldTransition: AnyTransition {
        (reduceMotion ? .opacity : AnyTransition.opacity.combined(with: .scale(scale: 0.94, anchor: .bottom))).animation(disclosureAnimation)
    }

    /// UN bloc de verre : le panneau ouvert OU (en groupe) les familles, PUIS les
    /// sous-titres (ou le journal, à leur place), PUIS la rangée de base. Le verre
    /// enveloppe le tout et grandit avec lui (#8459, #8550, #8578). À deux, `(…)` ne
    /// le fait pas grandir : ses actions sont sur les rails (#17327). #17343 — les
    /// sous-titres et le journal y vivent en duo comme en groupe ; (…) les range. Le journal,
    /// qui défile à sa hauteur, reste HORS du `ViewThatFits` des rangées (rendu asynchrone, #9456).
    var callControlsPill: some View {
        let actions = currentActionSet
        let disposition = controlsDisposition
        let text = pillText
        let unfoldsAbove = text.hasBaseRow && disposition.unfoldsPill(for: layer)
        return VStack(spacing: 0) {
            if unfoldsAbove {
                VStack(spacing: 0) {
                    if layer.pillPanel == .journal {
                        journalPanelRows
                    } else {
                        unfoldedRows {
                            if let panel = layer.pillPanel {
                                panelRows(panel)
                            } else {
                                familyRows(disposition.pillRows(actions, layer: layer))
                            }
                        }
                    }
                    pillHairline
                }
                .transition(unfoldTransition)
            }
            if text.showsCaptionsBand {
                VStack(spacing: 0) {
                    captionsBand(hasOwnGlass: false, showsFooter: callControls.plaques.current == nil)
                        .modifier(CallGlassFollow(reduceMotion: reduceMotion))
                    if text.hasBaseRow { pillHairline }
                }
                .transition(AnyTransition.opacity.animation(disclosureAnimation))
            }
            if let plaque = callControls.plaques.current, text.hasBaseRow {
                VStack(spacing: 0) {
                    CallPlaqueRow(plaque: plaque, onAnswer: { callControls.answerPlaque(id: plaque.id, accepted: $0) }, onDismiss: { callControls.dismissPlaque(id: plaque.id) }).equatable()
                    pillHairline
                }
                .transition(AnyTransition.opacity.combined(with: .scale(scale: 0.94, anchor: .bottom)))
            }
            if text.hasBaseRow {
                baseRow.transition(unfoldTransition)
            }
        }
        .modifier(CallGlassSpace())
        .modifier(CallMorphingGlass(shape: Self.pillShape, reduceMotion: reduceMotion) {
            Color.clear.callControlsGlass(in: Self.pillShape)
        })
        .frame(maxWidth: CallPillWidth.maxWidth(for: text, unfoldsAbove: unfoldsAbove))
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: text.hasBaseRow)
        .animation(nil, value: layer)
        .animation(nil, value: text)
        .meeshyMotion(.morph, value: callControls.plaques.current?.id)
    }

    var pillHairline: some View {
        Rectangle()
            .fill(Color.white.opacity(0.14))
            .frame(height: 0.5)
            .padding(.horizontal, MeeshySpacing.lg)
            .accessibilityHidden(true)
    }

    /// La pilule ; rangée, elle garde ses sous-titres dans le même verre qui se resserre (lois 11, 17).
    var callControlsBlock: some View {
        let isShown = isChromeVisible || pillText.staysWhenChromeStowed
        return callControlsPill
            .callChromeVisibility(isShown)
            .modifier(CallEdgeStow(edge: .bottom, margin: Self.chromeBottomInset, isVisible: isShown, reduceMotion: reduceMotion))
    }

    private func unfoldedRows<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        let rows = VStack(spacing: 0) { content() }
        return ViewThatFits(in: .vertical) {
            rows
            ScrollView(.vertical, showsIndicators: false) { rows }
        }
    }

    /// Les mêmes quatre boutons partout, légendés dès que les rangées
    /// légendées sont déployées au-dessus d'eux.
    private var baseRow: some View {
        let captioned = controlsDisposition.captionsBaseRow(for: layer)
        return AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing) {
            HStack(alignment: .top, spacing: 0) {
                moreButton(captioned: captioned)
                    .modifier(CallGlassFollow(reduceMotion: reduceMotion))
                    .frame(maxWidth: .infinity)
                muteButton(captioned: captioned)
                    .modifier(CallGlassFollow(reduceMotion: reduceMotion))
                    .frame(maxWidth: .infinity)
                // §7.1/§7.3 — sur Mac la sortie est celle du système : un
                // basculement de haut-parleur y serait un contrôle inerte.
                if !isOnMac {
                    CallOutputPillButton(
                        isSpeaker: callManager.isSpeaker, isVideoCall: callManager.isVideoUIActive,
                        caption: captioned ? String(localized: "call.control.output.caption", defaultValue: "Sortie", bundle: .main) : nil,
                        diameter: Self.pillGlyphDiameter,
                        onToggleSpeaker: { callManager.toggleSpeaker() }
                    )
                    .modifier(CallGlassFollow(reduceMotion: reduceMotion))
                    .frame(maxWidth: .infinity)
                }
                CallPillButton(
                    symbol: "phone.down.fill",
                    kind: .destructive,
                    label: String(localized: "call.end", defaultValue: "Raccrocher", bundle: .main),
                    caption: captioned ? String(localized: "call.end.caption", defaultValue: "Raccrocher", bundle: .main) : nil,
                    hint: String(localized: "call.end.hint", defaultValue: "Termine l'appel en cours", bundle: .main),
                    diameter: Self.pillGlyphDiameter
                ) {
                    callManager.endCall()
                }
                .modifier(CallGlassFollow(reduceMotion: reduceMotion))
                .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.smPlus)
    }

    private func moreButton(captioned: Bool) -> some View {
        let isExpanded = layer.isExpanded
        return Button {
            withAnimation(disclosureAnimation) {
                layer = layer.togglingMenu()
            }
            HapticFeedback.light()
        } label: {
            CallPillButtonLabel(
                symbol: "ellipsis",
                kind: isExpanded ? .active : .normal,
                caption: captioned ? CallControlsCopy.moreCaption : nil,
                diameter: Self.pillGlyphDiameter
            )
        }
        .buttonStyle(CallPressButtonStyle(glassPressesItself: true))
        .accessibilityLabel(CallControlsCopy.moreLabel(isExpanded: isExpanded))
        .accessibilityHint(CallControlsCopy.moreHint)
        .accessibilityValue(CallControlsCopy.moreValue(isExpanded: isExpanded))
    }

    func muteButton(captioned: Bool) -> some View {
        CallPillButton(
            symbol: callManager.isMuted ? "mic.slash.fill" : "mic.fill",
            kind: callManager.isMuted ? .active : .normal,
            label: callManager.isMuted
                ? String(localized: "call.control.unmute", defaultValue: "Réactiver le micro", bundle: .main)
                : String(localized: "call.control.mute", defaultValue: "Couper le micro", bundle: .main),
            caption: captioned ? String(localized: "call.control.mute.caption", defaultValue: "Micro", bundle: .main) : nil,
            hint: String(localized: "call.control.mute.hint", defaultValue: "Coupe votre micro pour le correspondant", bundle: .main),
            toggleState: callManager.isMuted,
            diameter: Self.pillGlyphDiameter
        ) {
            callManager.toggleMute()
        }
    }

    // MARK: - Family rows

    /// Les rangées et leurs boutons sont CONSTRUITS ici, sur le fil principal :
    /// `unfoldedRows` est un `ViewThatFits`, que la rotation ou une hauteur
    /// compacte fait mesurer sur le rendu asynchrone d'iOS 26, où un `ForEach`
    /// ne doit appeler aucune fermeture isolée (#9456, `AsyncRenderRow`).
    private func familyRows(_ rows: [CallActionFamilyRow]) -> some View {
        let sized = CallGroupStageSizing.rows(rows, isCompactHeight: isGroupStage && isStageCompactHeight)
        return VStack(spacing: 0) {
            ForEach(sized.map { AsyncRenderRow(id: $0.id, content: familyRow($0)) },
                    content: asyncRenderRowContent)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(CallControlsCopy.actions)
    }

    private func familyRow(_ row: CallPillRowContent) -> some View {
        let cells = row.actions.map { action in
            AsyncRenderRow(id: action, content: actionButton(action).frame(width: Self.rowCellWidth))
        }
        return CallPillRow(title: row.family.map { CallControlsCopy.familyTitle($0) }) {
            ForEach(cells, content: asyncRenderRowContent)
        }
    }

    // MARK: - Actions

    func actionButton(_ action: CallAction) -> some View {
        actionButtonBody(action, captioned: true)
    }

    /// #24186 — légendé comme dans les rangées : sur le rail aussi, chaque action se nomme.
    func railActionButton(_ action: CallAction) -> some View {
        actionButtonBody(action, captioned: true).frame(width: CallRailsLayout.cellWidth)
    }

    @ViewBuilder
    private func actionButtonBody(_ action: CallAction, captioned: Bool) -> some View {
        let diameter = Self.rowGlyphDiameter
        switch action {
        case .camera:
            cameraActionButton(captioned: captioned, diameter: diameter)
        case .flipCamera:
            CallPillButton(
                symbol: "arrow.triangle.2.circlepath.camera.fill",
                kind: .normal,
                label: String(localized: "call.control.flipCamera", defaultValue: "Basculer la caméra avant/arrière", bundle: .main),
                caption: captioned ? CallControlsCopy.flipCaption : nil,
                hint: String(localized: "call.control.flipCamera.hint", defaultValue: "Bascule entre la caméra avant et arrière", bundle: .main),
                diameter: diameter
            ) {
                callManager.cameraActuator.switchCamera()
                HapticFeedback.light()
            }
        case .cameraPicker:
            cameraPickerActionButton(captioned: captioned, diameter: diameter)
        case .effects:
            CallPillButton(
                symbol: "camera.filters",
                kind: hasActiveEffects ? .active : .normal,
                label: CallControlsCopy.effects,
                caption: captioned ? CallControlsCopy.effectsCaption : nil,
                hint: CallControlsCopy.effectsHint,
                diameter: diameter
            ) {
                enterMode(.effects)
            }
        case .screenShare:
            CallPillButton(
                symbol: callManager.screenShare.isSharing ? "rectangle.on.rectangle.slash" : "rectangle.on.rectangle",
                kind: callManager.screenShare.isSharing ? .active : .normal,
                label: CallScreenShareCopy.label(isSharing: callManager.screenShare.isSharing),
                caption: captioned ? CallScreenShareCopy.caption : nil,
                hint: CallScreenShareCopy.hint,
                toggleState: callManager.screenShare.isSharing,
                diameter: diameter
            ) {
                screenSharePicker.ask(controller: callManager.screenShare, controls: callControls)
            }
        case .captions:
            captionsActionButton(captioned: captioned, diameter: diameter)
        case .recording:
            recordingActionButton(captioned: captioned, diameter: diameter)
        case .addPeople:
            addPeopleActionButton(captioned: captioned, diameter: diameter)
        case .react:
            reactActionButton(captioned: captioned, diameter: diameter)
        case .capture:
            captureActionButton(captioned: captioned, diameter: diameter)
        }
    }

    /// §5.4 — toujours présente, pour qu'un appel AUDIO passe en vidéo. Quand
    /// la couche de survie a mis la vidéo en pause sur un lien faible, le
    /// glyphe passe à l'ambre et le libellé le dit.
    private func cameraActionButton(captioned: Bool, diameter: CGFloat) -> some View {
        let isPaused = videoAutoPaused
        let isEnabled = callManager.isVideoEnabled
        return CallPillButton(
            symbol: isPaused ? "video.slash.fill" : (isEnabled ? "video.fill" : "video.badge.plus"),
            kind: isPaused ? .warning : (isEnabled ? .active : .normal),
            label: isPaused
                ? String(localized: "call.control.video.paused", defaultValue: "Vidéo en pause (connexion faible)", bundle: .main)
                : CallControlsCopy.cameraLabel(isEnabled: isEnabled),
            caption: captioned ? CallControlsCopy.cameraCaption(isPaused: isPaused) : nil,
            hint: isPaused
                ? String(localized: "call.control.video.paused.hint", defaultValue: "Touchez pour éteindre la caméra. La vidéo reprend automatiquement si la connexion s'améliore.", bundle: .main)
                : nil,
            toggleState: isEnabled,
            diameter: diameter
        ) {
            HapticFeedback.light()
            callManager.cameraActuator.toggleVideo()
        }
        // Le partage d'écran remplace la piste caméra : la bascule attend.
        .disabled(callManager.screenShare.isSharing)
    }

    /// Mac / iPad avec caméra Continuity ou USB : un choix de caméra remplace
    /// le simple retournement avant/arrière.
    private func cameraPickerActionButton(captioned: Bool, diameter: CGFloat) -> some View {
        let choices = callManager.availableCameras.map { camera in
            AsyncRenderRow(id: camera.id, content: Button {
                callManager.cameraActuator.selectCamera(id: camera.id)
            } label: {
                Label(camera.displayName, systemImage: callManager.selectedCameraId == camera.id ? "checkmark" : "camera")
            })
        }
        return Menu {
            ForEach(choices, content: asyncRenderRowContent)
        } label: {
            CallPillButtonLabel(
                symbol: "camera.badge.ellipsis",
                kind: .normal,
                caption: captioned ? String(localized: "call.control.camera.caption", defaultValue: "Caméra", bundle: .main) : nil,
                diameter: diameter
            )
        }
        .menuIndicator(.hidden)
        .accessibilityLabel(String(localized: "call.control.camera", defaultValue: "Choisir la caméra", bundle: .main))
    }
}
