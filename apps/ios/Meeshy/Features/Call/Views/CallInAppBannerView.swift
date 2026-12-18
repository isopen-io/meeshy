import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La grande bannière d'un appel au premier plan** (#23183, demande du porteur).
///
/// Elle remplace le plein écran quand l'app est ouverte : l'aperçu de l'appelant (sa vidéo, sinon
/// son avatar), son nom et l'état, puis les contrôles de la loi `CallInAppBannerRule.controls`.
/// Avant le décroché, micro et caméra sont des CHOIX locaux (`IncomingPreAnswer`) : rien ne part
/// au pair avant la réponse. #24156 — elle descend du bord haut ; sa poignée tirée vers le bas
/// décroche en plein écran, « Décrocher » décroche réduit, un jet vers le haut la range sans rien
/// couper. Elle vit dans la fenêtre passe-plat du point de retour (`CallReturnPointRoot`) :
/// l'écran d'en dessous reste touchable, aucune feuille ni clavier n'est fermé.
struct CallInAppBannerView: View {
    @ObservedObject var callManager: CallManager
    var composer: CallDeclineComposing = CallDeclineComposer.shared

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var preAnswer = IncomingPreAnswer()
    @State private var dragTranslation: CGFloat = 0
    /// #24303 — la place sous la carte au départ du tirage ; `nil` hors tirage.
    @State private var stretchRoom: CGFloat?
    @State private var cardFrame: CGRect = .zero
    @State private var tray: CallInAppBannerTray?
    @State private var isComposing = false
    /// #24303 — le relais vers l'écran d'appel : la carte tient, dans la phase où on l'a lâchée.
    @State private var isHandingOff = false
    @State private var handoffPhase: CallInAppBannerPhase?
    /// #24388 — décrochée par le bouton vert, la carte devient la vignette : elle ne glisse ni ne s'efface.
    @State private var isHandingToVignette = false
    /// #24396 — le bandeau d'un appel qui sonne, d'où la carte revient (1) jusqu'à sa place (0).
    @State private var returnArrival: CallBannerArrival?
    @State private var returnProgress: CGFloat = 0
    /// La carte au repos — ni tirée, ni en train de revenir : la forme que vise le retour du bandeau.
    @State private var restingCardFrame: CGRect = .zero

    private var actions: CallInAppBannerActions { CallInAppBannerActions(call: CallInAppBannerLiveCall(callManager)) }

    private var isShowing: Bool {
        CallInAppBannerRule.isShowing(
            displayMode: callManager.displayMode,
            callState: callManager.callState,
            isSystemPiPActive: callManager.isSystemPiPActive,
            isHandingOff: isHandingOff
        ) && !isComposing
    }

    var body: some View {
        ZStack(alignment: .top) {
            if CallBannerAnswerMorph.keepsCard(isShowing: isShowing, handingOff: isHandingToVignette),
               let phase = CallInAppBannerRule.phase(of: callManager.callState) {
                card(phase: handoffPhase ?? phase)
                    .opacity(CallBannerAnswerMorph.cardOpacity(isShowing: isShowing))
                    .animation(nil, value: isShowing)
                    .transition(transition)
                    .onAppear(perform: playReturn)
            }
        }
        .frame(maxWidth: .infinity, alignment: .top)
        .onReceive(CallFormHandoff.shared.$holder) { endHandoff(stillHandingOff: $0 == .banner) }
        .onReceive(CallBannerReturnHandoff.shared.$arrival) { posted in
            returnArrival = posted
            returnProgress = posted == nil ? 0 : 1
        }
        .onAppear { preAnswer = IncomingPreAnswerMemory.shared.choice(for: callManager.currentCallId) }
        .adaptiveOnChange(of: callManager.currentCallId) { _, callId in
            preAnswer = IncomingPreAnswerMemory.shared.choice(for: callId)
        }
        .adaptiveOnChange(of: preAnswer) { _, choice in
            IncomingPreAnswerMemory.shared.remember(choice, for: callManager.currentCallId)
        }
        .adaptiveOnChange(of: isShowing) { _, showing in
            guard !showing, isHandingToVignette else { return }
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) {
                isHandingToVignette = false
                handoffPhase = nil
            }
        }
        .meeshyAnimation(MeeshyAnimation.springDefault, reduced: MeeshyMotion.reducedFade, value: isShowing)
    }

    private var transition: AnyTransition {
        if returningFrom != nil { return .asymmetric(insertion: .identity, removal: .opacity) }
        switch CallBannerAnswerMorph.bannerExit(handingOff: isHandingToVignette, reduceMotion: reduceMotion) {
        case .slide: return .move(edge: .top).combined(with: .opacity)
        case .fade: return .opacity
        case .handOff: return .asymmetric(insertion: .move(edge: .top).combined(with: .opacity), removal: .identity)
        }
    }

    // MARK: - La carte

    private func card(phase: CallInAppBannerPhase) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            header(phase: phase)
            switch tray {
            case .replies where phase == .incoming: replies
            case .filters: filters
            default: controls(phase: phase)
            }
            grabber
                .padding(.top, stretch)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.md)
        .padding(.bottom, MeeshySpacing.xs)
        .frame(maxWidth: 560)
        .background {
            if phase == .incoming {
                CallPreviewBackdrop(preview: .shared)
                    .clipShape(cardShape)
            }
        }
        .meeshyGlass(in: cardShape, tone: .deep)
        .environment(\.colorScheme, .dark)
        .shadow(color: Color.black.opacity(MeeshyOpacity.medium), radius: 18, y: 8)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { recordCardFrame($0) }
        .modifier(CallBannerReturnShaping(card: restingCardFrame, band: returningFrom?.form.rect, progress: returnProgress))
        .padding(.horizontal, MeeshySpacing.sm * CallInAppBannerStretch.marginScale(progress: stretchProgress))
        .padding(.top, MeeshySpacing.xs * CallInAppBannerStretch.marginScale(progress: stretchProgress))
        .offset(y: CallInAppBannerRule.dragOffset(translation: dragTranslation))
        .gesture(handleDrag)
        .background {
            GeometryReader { proxy in
                Color.clear.preference(key: CallReturnPointFrameKey.self, value: proxy.frame(in: .global))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(callerName)
        .accessibilityAction(named: CallInAppBannerCopy.stow) { stow() }
        .dismissOnEscape { stow() }
        .onAppear {
            UIAccessibility.post(notification: .layoutChanged, argument: nil)
        }
    }

    // MARK: - #24396 Le retour du bandeau d'un appel qui sonne

    private var returningFrom: CallBannerArrival? {
        CallBannerReturnMorph.accepts(returnArrival, currentCallId: callManager.currentCallId)
    }

    private func recordCardFrame(_ frame: CGRect) {
        cardFrame = frame
        guard returningFrom == nil, dragTranslation == 0, stretchRoom == nil else { return }
        restingCardFrame = frame
    }

    /// La carte paraît sur le bandeau, dans la même image, puis se pose à sa place au ressort `morph` du kit.
    private func playReturn() {
        guard returningFrom != nil, returnProgress > 0 else { return }
        withAnimation(MeeshyMotion.animation(CallBannerReturnMorph.motion, reduce: reduceMotion)) { returnProgress = 0 }
        Task { @MainActor in
            _ = await cancellableSleep(for: .seconds(CallBannerReturnMorph.seconds(reduce: reduceMotion)))
            CallBannerReturnHandoff.shared.clear()
        }
    }

    /// #24303 — étirée, la carte prend la forme de l'écran : son rayon se redresse avec elle.
    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: CallInAppBannerStretch.cornerRadius(progress: stretchProgress), style: .continuous)
    }

    private var stretch: CGFloat {
        CallInAppBannerStretch.stretch(translation: dragTranslation, room: stretchRoom ?? 0)
    }

    private var stretchProgress: CGFloat {
        CallInAppBannerStretch.progress(stretch: stretch, room: stretchRoom ?? 0)
    }

    private func header(phase: CallInAppBannerPhase) -> some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Button(action: actions.expand) { preview(phase: phase) }
                .buttonStyle(.plain)
                .accessibilityLabel(CallInAppBannerCopy.label(for: .fullScreen, isOn: true))
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(callerName)
                    .font(.headline)
                    .foregroundStyle(Color.white)
                    .lineLimit(2)
                Text(CallInAppBannerCopy.status(phase: phase, isVideo: callManager.isVideoEnabled, duration: callManager.formattedDuration))
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            if phase == .incoming {
                CallPreviewSoundButton(preview: .shared, style: .glyph)
            }
        }
    }

    @ViewBuilder
    private func preview(phase: CallInAppBannerPhase) -> some View {
        let size = CallInAppBannerMetrics.previewSize
        ZStack {
            CallParticipantVisual(width: size.width, height: size.height, cornerRadius: MeeshyRadius.lg, callManager: callManager)
        }
        .frame(width: size.width, height: size.height)
        .modifier(CallFrameEdgeShadow())
    }

    // MARK: - Contrôles

    private func controls(phase: CallInAppBannerPhase) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            ForEach(CallInAppBannerRule.controls(phase: phase, isVideo: callManager.isVideoEnabled), id: \.self) { control in
                controlButton(control, phase: phase)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    @ViewBuilder
    private func controlButton(_ control: CallInAppBannerControl, phase: CallInAppBannerPhase) -> some View {
        switch control {
        case .microphone:
            let isOn = phase == .incoming ? preAnswer.microphoneOn : !callManager.isMuted
            toggle(control, symbol: isOn ? "mic.fill" : "mic.slash.fill", isOn: isOn, lit: !isOn) {
                phase == .incoming ? (preAnswer = preAnswer.togglingMicrophone()) : actions.toggleMicrophone()
            }
        case .camera:
            let isOn = phase == .incoming ? preAnswer.cameraOn : callManager.isVideoEnabled
            toggle(control, symbol: isOn ? "video.fill" : "video.slash.fill", isOn: isOn, lit: isOn) {
                phase == .incoming ? (preAnswer = preAnswer.togglingCamera()) : actions.toggleCamera()
            }
        case .filter:
            plain(control, symbol: callManager.isVideoEnabled ? "camera.filters" : "waveform",
                  kind: actions.selectedFilter == .natural ? .normal : .active) { tray = .filters }
                .accessibilityValue(CallEffectsCopy.presetName(actions.selectedFilter))
        case .message:
            plain(control, symbol: "message.fill") { tray = .replies }
        case .fullScreen:
            plain(control, symbol: "arrow.up.left.and.arrow.down.right", action: actions.expand)
        case .decline:
            plain(control, symbol: "phone.down.fill", kind: .destructive, action: actions.decline)
        case .hangUp:
            plain(control, symbol: "phone.down.fill", kind: .destructive, action: actions.hangUp)
        case .answer:
            answerButton
        }
    }

    private func toggle(_ control: CallInAppBannerControl, symbol: String, isOn: Bool, lit: Bool, action: @escaping () -> Void) -> some View {
        CallPillButton(
            symbol: symbol,
            kind: lit ? .active : .normal,
            label: CallInAppBannerCopy.label(for: control, isOn: isOn),
            toggleState: lit,
            diameter: CallInAppBannerMetrics.glyphDiameter
        ) {
            HapticFeedback.light()
            action()
        }
    }

    private func plain(_ control: CallInAppBannerControl, symbol: String, kind: CallPillButtonKind = .normal, action: @escaping () -> Void) -> some View {
        CallPillButton(
            symbol: symbol,
            kind: kind,
            label: CallInAppBannerCopy.label(for: control, isOn: true),
            diameter: CallInAppBannerMetrics.glyphDiameter,
            action: action
        )
    }

    private var answerButton: some View {
        let glyph = IncomingCallChoices.acceptGlyph(
            isVideoCall: callManager.isVideoEnabled,
            route: preAnswer.route(isVideoCall: callManager.isVideoEnabled)
        )
        return Button {
            HapticFeedback.medium()
            handToVignette()
            IncomingCallAnswer.answer(callManager, choice: preAnswer, landing: CallInAppBannerRule.answeredMode(isVideo:))
        } label: {
            Image(systemName: glyph)
                .font(MeeshyFont.fixedGlyph(22, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: CallInAppBannerMetrics.primaryDiameter, height: CallInAppBannerMetrics.primaryDiameter)
                .meeshyGlass(in: Circle(), tint: MeeshyColors.success, isInteractive: true)
                .frame(minWidth: CallInAppBannerMetrics.tapTarget, minHeight: CallInAppBannerMetrics.tapTarget)
        }
        .buttonStyle(CallPressButtonStyle(glassPressesItself: true))
        .accessibilityLabel(CallInAppBannerCopy.label(for: .answer, isOn: true))
    }

    /// #24388 — décroché en vidéo, la carte remet son cadre à la vignette qui va paraître, et garde son visage d'appel
    /// entrant jusque-là.
    private func handToVignette() {
        let isVideo = callManager.isVideoEnabled
        guard let arrival = CallBannerAnswerMorph.arrival(
            callId: callManager.currentCallId,
            bannerFrame: cardFrame,
            cornerRadius: CallInAppBannerStretch.cornerRadius(progress: stretchProgress),
            container: DeviceLayout.windowSize,
            answersInVideo: CallInAppBannerRule.answeredMode(isVideo: isVideo && preAnswer.route(isVideoCall: isVideo) == .asOffered) == .bubble,
            reduceMotion: reduceMotion
        ) else { return }
        CallBannerAnswerHandoff.shared.post(arrival)
        handoffPhase = CallInAppBannerRule.phase(of: callManager.callState)
        isHandingToVignette = true
    }

    // MARK: - Plateaux : refuser avec un message, filtres

    private var replies: some View {
        trayRow {
            ForEach(CallDeclineQuickReply.allCases) { reply in
                chip(reply.text, isSelected: false) {
                    actions.decline(replying: reply.text, language: CallDeclineQuickReply.interfaceLanguage)
                }
                .accessibilityHint(String(localized: "call.decline.reply.hint", defaultValue: "Refuse l'appel et envoie ce message", bundle: .main))
            }
            chip(CallInAppBannerCopy.write, isSelected: false, action: composeReply)
        }
    }

    private var filters: some View {
        let selected = actions.selectedFilter
        return trayRow {
            ForEach(CallInAppBannerRule.filterTray(isVideo: callManager.isVideoEnabled), id: \.self) { entry in
                switch entry {
                case .voiceIsolation:
                    chip(CallMicrophoneMode.current.menuTitle, isSelected: CallMicrophoneMode.current.isolatesVoice) {
                        CallMicrophoneMode.presentSystemModes()
                    }
                case .look(let preset):
                    chip(CallEffectsCopy.presetName(preset), isSelected: preset == selected) {
                        HapticFeedback.light()
                        actions.applyFilter(preset)
                    }
                }
            }
        }
    }

    private func trayRow<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            CallPillButton(
                symbol: "xmark",
                kind: .normal,
                label: String(localized: "call.decline.cancel", defaultValue: "Annuler", bundle: .main),
                diameter: CallInAppBannerMetrics.glyphDiameter
            ) { tray = nil }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.sm) { content() }
            }
            .mask { ScrollEdgeFadeMask(axis: .horizontal, start: false, end: true) }
        }
    }

    private func chip(_ text: String, isSelected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text)
                .font(.subheadline.weight(isSelected ? .bold : .medium))
                .foregroundStyle(isSelected ? MeeshyColors.indigo950 : Color.white)
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .frame(minHeight: CallInAppBannerMetrics.tapTarget)
                .background(Capsule().fill(isSelected ? Color.white : Color.clear))
                .meeshyGlass(in: Capsule(), isInteractive: true)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func composeReply() {
        guard composer.present(for: callManager, onClose: { isComposing = false }) else { return }
        isComposing = true
        tray = nil
    }

    // MARK: - Ranger

    private var grabber: some View {
        Capsule()
            .fill(Color.white.opacity(MeeshyOpacity.strong))
            .frame(width: 36, height: 5)
            .frame(maxWidth: .infinity, minHeight: MeeshySpacing.lg)
            .contentShape(Rectangle())
            .accessibilityElement()
            .accessibilityLabel(CallInAppBannerCopy.stow)
            .accessibilityHint(CallInAppBannerCopy.stowHint)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { stow() }
    }

    /// #24156 — la poignée tirée vers le bas DÉCROCHE et ouvre le plein écran (progressif,
    /// élastique, annulable jusqu'au lâcher) ; un jet vers le haut range. #24303 — tirée vers le bas,
    /// la carte s'étire et laisse voir la personne de plus en plus.
    private var handleDrag: some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { value in
                if stretchRoom == nil {
                    stretchRoom = CallInAppBannerStretch.room(windowHeight: DeviceLayout.windowSize.height, cardBottom: cardFrame.maxY)
                }
                dragTranslation = value.translation.height
            }
            .onEnded { value in
                switch CallInAppBannerRule.dragOutcome(translation: value.translation.height, predictedTranslation: value.predictedEndTranslation.height) {
                case .open:
                    open()
                case .stow:
                    stow()
                case .settle:
                    withAnimation(reduceMotion ? nil : MeeshyAnimation.springDefault) {
                        dragTranslation = 0
                        stretchRoom = nil
                    }
                }
            }
    }

    /// #24303 — l'écran d'appel prend le relais de la carte étirée, au cadre et au rayon où le doigt
    /// l'a laissée : la carte reste étirée jusqu'à ce qu'il la recouvre.
    private func open() {
        HapticFeedback.medium()
        let form = CallForm(rect: cardFrame, cornerRadius: CallInAppBannerStretch.cornerRadius(progress: stretchProgress),
                            container: DeviceLayout.windowSize)
        handoffPhase = CallInAppBannerRule.phase(of: callManager.callState)
        CallPipMorph.handOff(callManager, from: form, reduceMotion: reduceMotion)
        switch CallInAppBannerRule.openStep(callState: callManager.callState) {
        case .answerFullScreen:
            IncomingCallAnswer.answer(callManager, choice: preAnswer, landing: { _ in .fullScreen })
        case .fullScreen:
            actions.expand()
        }
        tray = nil
    }

    /// Le relais fini, l'écran d'appel recouvre la carte : elle se retire sans mouvement et oublie son tirage.
    private func endHandoff(stillHandingOff: Bool) {
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) {
            isHandingOff = stillHandingOff
            guard !stillHandingOff else { return }
            handoffPhase = nil
            dragTranslation = 0
            stretchRoom = nil
        }
    }

    private func stow() {
        HapticFeedback.light()
        actions.stow()
        dragTranslation = 0
        stretchRoom = nil
        tray = nil
    }

    private var callerName: String {
        callManager.remoteUsername ?? String(localized: "call.incoming.unknown_caller", defaultValue: "Inconnu", bundle: .main)
    }
}

/// #24396 — la carte posée sur le cadre du bandeau d'où elle revient, image par image.
private struct CallBannerReturnShaping: ViewModifier, Animatable {
    let card: CGRect
    let band: CGRect?
    var progress: CGFloat

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        let shape = band.map { CallBannerReturnMorph.transform(card: card, band: $0, progress: progress) }
        content
            .scaleEffect(x: shape?.scale.width ?? 1, y: shape?.scale.height ?? 1, anchor: .topLeading)
            .offset(shape?.offset ?? .zero)
            .opacity(band == nil ? 1 : CallBannerReturnMorph.cardOpacity(progress: progress))
    }
}

/// Ce qui remplace la rangée de contrôles le temps d'un choix.
enum CallInAppBannerTray: Equatable {
    case replies
    case filters
}
