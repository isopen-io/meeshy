import SwiftUI
import MeeshySDK
import MeeshyUI

/// La vignette de l'appel réduit — forme repliée de l'appel en cours, atteinte par
/// swipe depuis `FloatingCallPillView`. #19701 — UNE seule forme, la vignette
/// rectangulaire, en audio (l'avatar) comme en vidéo (la vidéo de l'autre) ; plus
/// de disque. Déplaçable (le doigt la porte image par image ; au lâcher, elle
/// glisse selon l'élan puis se pose au bord le plus proche), pinçable (3 paliers
/// small → medium → large, morphing continu — spec
/// 2026-08-03-call-bubble-pip-resize-morph-design.md), tap → plein écran
/// déployé depuis l'endroit où elle flotte (P18.4). #19696 — réduit, l'appel
/// ne porte AUCUN bouton d'appel ; toutes les commandes vivent en plein écran.
/// #24128 — elle ne montre que des IMAGES : l'autre (sa vidéo, sinon son
/// avatar), ma caméra en incrustation quand elle est allumée, et une icône
/// seulement pour un état anormal ou pour mon partage d'écran, dont le toucher
/// propose de l'arrêter (`CallReducedFrame`). Ni nom ni durée. Montée dans la fenêtre
/// passe-plat du point de retour (`CallReturnPointWindowHost`, #8739), au-dessus
/// de tout plein écran ; elle se montre selon `CallReturnPoint.showsBubble` —
/// en mode bulle, et en mode pastille quand un plein écran recouvre la pastille.
struct CallBubbleView: View {
    // Audit P1-16 parity (see CallView.swift / FloatingCallPillView.swift) —
    // injected by the caller instead of a `= CallManager.shared` default, so
    // the parent's body re-evaluating for unrelated churn (unread counts,
    // presence, navigation) doesn't tear down and rebuild this view's
    // objectWillChange subscription. Both mount sites (RootView,
    // iPadRootView+Sheets) already hold their own @ObservedObject callManager.
    @ObservedObject var callManager: CallManager
    let isMainScreenCovered: Bool
    /// L'écran principal montre la conversation de l'appel (#18457) : en audio
    /// la bulle se tait (la puce d'en-tête suffit), en vidéo elle est la
    /// vignette, jamais le cercle.
    var isInCallConversation: Bool = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// #24156 — les marges de la FENÊTRE : sous `.ignoresSafeArea()`, `GeometryProxy.safeAreaInsets` vaut zéro et la
    /// vignette se posait sous l'îlot dynamique. Même source que le bandeau (`TopChromeTint`).
    @Environment(\.sceneSafeAreaInsets) private var sceneSafeAreaInsets
    private var windowInsets: WindowInsets { WindowInsets(published: sceneSafeAreaInsets) }

    @State private var dragTranslation: CGSize = .zero
    /// #24156 — 0 loin du bord haut, 1 contre lui : la vignette s'étire vers le bandeau.
    @State private var dockProgress: CGFloat = 0
    @State private var pinchScale: CGFloat = 1.0
    @State private var pinchLastSample: (time: Date, progress: CGFloat)?
    @State private var isProposingShareStop = false
    @State private var isHandingOff = false
    /// #24310 — la vignette est devenue la pilule de bord ; `edgeTravel` suit le doigt (poussée vers le bord
    /// tant qu'elle est vignette, arrachement du bord une fois pilule).
    @State private var isOnEdge = false
    @State private var edgeTravel: CGFloat = 0
    /// #24389 — la vignette telle qu'on la voyait pendant l'appel : à la fin, elle dit « Appel terminé » à cette place.
    @State private var lastLive: CallReducedSnapshot?
    @State private var isLeaving = false
    @State private var hasLeft = false
    /// #24388 — la carte de la bannière décrochée par le bouton vert : la vignette en part (1) et se pose à sa place (0).
    @State private var arrival: CallBannerArrival?
    @State private var arrivalProgress: CGFloat = 0

    private let shareStopGap: CGFloat = 8

    private var isVideo: Bool {
        callManager.isVideoEnabled || callManager.isRemoteVideoEnabled
    }

    private var showsLiveBubble: Bool {
        CallReturnPoint.showsBubble(
            displayMode: callManager.displayMode,
            callState: callManager.callState,
            isSystemPiPActive: callManager.isSystemPiPActive,
            isMainScreenCovered: isMainScreenCovered,
            isInCallConversation: isInCallConversation,
            isVideo: isVideo
        )
    }

    private var liveSnapshot: CallReducedSnapshot {
        CallReducedSnapshot(callId: callManager.currentCallId, isShowing: showsLiveBubble,
                            edge: callManager.bubbleEdge, verticalFraction: callManager.bubbleVerticalFraction)
    }

    /// #24389 — la vignette qu'on voyait quand l'appel s'est terminé, tant qu'elle n'est pas partie.
    private var ending: CallReducedSnapshot? {
        lastLive.flatMap { CallReducedEnding.farewell(from: $0, to: liveSnapshot, callState: callManager.callState) }
    }

    private var farewell: CallReducedSnapshot? {
        hasLeft ? nil : ending
    }

    /// La vignette de l'appel en cours, ou celle qui dit sa fin (#24389).
    private func isBubbleOrFarewellShown() -> Bool {
        showsLiveBubble || farewell != nil
    }

    private var placementEdge: BubbleHorizontalEdge { farewell?.edge ?? callManager.bubbleEdge }
    private var placementFraction: CGFloat { farewell?.verticalFraction ?? callManager.bubbleVerticalFraction }

    var body: some View {
        ZStack {
            if isBubbleOrFarewellShown() || isHandingOff {
                GeometryReader { geometry in
                    bubbleCluster(in: geometry)
                        .position(bubbleCenter(in: geometry, size: CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)))
                }
                .ignoresSafeArea()
                .transition(arrivingFrom != nil ? .identity : reduceMotion ? .opacity : .scale.combined(with: .opacity))
                .animation(reduceMotion ? nil : .spring(response: 0.4, dampingFraction: 0.75), value: callManager.displayMode)
                .onAppear { playArrival() }
            }
        }
        .onReceive(CallBannerAnswerHandoff.shared.$arrival) { posted in
            arrival = posted
            arrivalProgress = posted == nil ? 0 : 1
        }
        .onAppear { recordLive(liveSnapshot) }
        .adaptiveOnChange(of: liveSnapshot) { _, snapshot in
            recordLive(snapshot)
            guard !callManager.callState.isActive, ending == nil else { return }
            isOnEdge = false
            edgeTravel = 0
        }
        .task(id: ending) { await playFarewell() }
        // #24322 — rouverte, la vignette reste sous l'écran d'appel le temps qu'il se pose sur elle.
        .onReceive(CallFormHandoff.shared.$holder) { holder in
            guard holder != .vignette else { return }
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) {
                isHandingOff = false
                guard holder == nil, !CallReturnPoint.showsBubble(
                    displayMode: callManager.displayMode, callState: callManager.callState,
                    isSystemPiPActive: callManager.isSystemPiPActive, isMainScreenCovered: isMainScreenCovered,
                    isInCallConversation: isInCallConversation, isVideo: isVideo
                ) else { return }
                isOnEdge = false
                edgeTravel = 0
            }
        }
    }

    // MARK: - Pinch progress

    /// Progression continue (0...2, `.small...large`) — ancrée sur le
    /// palier snappé au repos (`pinchScale == 1`), suit l'échelle du doigt en
    /// direct pendant un pinch actif.
    private var currentProgress: CGFloat {
        CallBubbleGestureResolver.progress(
            startingTier: callManager.bubbleSizeTier,
            scale: pinchScale
        )
    }

    // MARK: - Cluster (la personne, ma caméra, « Arrêter le partage » sur demande)

    private var reducedFrame: CallReducedFrame {
        CallReducedFrame.resolve(
            isLocalVideoEnabled: callManager.isVideoEnabled,
            hasLocalVideoTrack: callManager.hasLocalVideoTrack,
            isLocalVideoSuspended: callManager.isVideoSuspended,
            isSharingScreen: callManager.screenShare.isSharing,
            isPeerMuted: !callManager.isRemoteAudioEnabled
        )
    }

    @ViewBuilder
    private func bubbleCluster(in geometry: GeometryProxy) -> some View {
        let progress = currentProgress
        let size = CallBubbleGestureResolver.interpolatedSize(progress: progress)
        let docked = arrivalFrame(dockMorphFrame(in: geometry, size: size), in: geometry)
        let pillFrame = edgePillFrame(in: geometry, docked: docked)
        // #24371 — la vignette et la pilule sont UNE forme : la pose s'anime d'un bloc, cadre et coins compris.
        let pose = CallEdgePill.pose(
            vignette: docked, pill: pillFrame, edge: pillEdge(in: geometry, docked: docked),
            vignetteRadius: arrivalRadius(CallDockMorph.cornerRadius(from: CallBubbleGestureResolver.rectangleCornerRadius, to: 0, progress: dockProgress)),
            progress: edgeMorph
        )
        let shown = reducedFrame

        ZStack {
            shareStopSlot(size: size)

            CallEdgeMorphStage(pose: pose) { size, corners in
                participantVisual(size: size, corners: corners, frame: shown)
            } pill: { corners in
                CallEdgePillView(callManager: callManager, corners: corners)
            }
            .overlay { farewellFace(corners: pose.corners) }
            .overlay { arrivalVeil(corners: pose.corners) }
        }
        .scaleEffect(isLeaving ? leavingExit.scale : 1, anchor: leavingExit.anchor)
        .opacity(isLeaving ? leavingExit.opacity : 1)
        // Le cadre touchable de la fenêtre passe-plat, mesuré AVANT les
        // décalages pour les suivre : élargi aux icônes et à « Arrêter le partage ».
        // #24389 — pendant la fin, aucun : les touches descendent à l'app.
        .background {
            if farewell == nil {
                GeometryReader { proxy in
                    Color.clear.preference(
                        key: CallReturnPointFrameKey.self,
                        value: proxy.frame(in: .global).insetBy(dx: -(touchReach + shareStopReachX), dy: -touchReach)
                    )
                }
            }
        }
        .allowsHitTesting(farewell == nil)
        .offset(dockMorphOffset(pose.frame, in: geometry, size: size))
        .simultaneousGesture(dragGesture(in: geometry))
        .simultaneousGesture(pinchGesture)
        .onTapGesture { expandToFullScreen(in: geometry) }
        .adaptiveOnChange(of: shown.showsShareBadge) { _, isSharing in
            if !isSharing { isProposingShareStop = false }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(farewellTitle.map { farewellSpoken(title: $0) } ?? shown.accessibilityLabel(
            callState: String(localized: "call.bubble.ongoing", defaultValue: "Appel en cours"),
            peerName: callManager.remoteUsername
        ))
        .accessibilityValue(accessibilityTierLabel(for: callManager.bubbleSizeTier))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: String(localized: "a11y.call.bubble.expand", defaultValue: "Revenir au plein écran", bundle: .main)) {
            expandToFullScreen(in: geometry)
        }
        .accessibilityAdjustableAction { direction in
            adjustTier(direction)
        }
    }

    /// La vignette : la vidéo de l'autre, sinon son avatar (`CallParticipantVisual`) ; ma caméra
    /// en incrustation quand elle est allumée ; une icône d'état anormal ; l'icône de mon partage.
    /// Aucun bouton d'appel (#19696), aucun disque (#19701), ni nom ni durée (#24128).
    private func participantVisual(size: CGSize, corners: CallEdgeCorners, frame shown: CallReducedFrame) -> some View {
        CallDockMorphFace(size: size, cornerRadius: corners.smallest, progress: dockProgress, callManager: callManager)
            .clipShape(CallEdgeTabShape(corners: corners))
            .overlay(alignment: .bottomTrailing) {
                if shown.showsSelfInset, dockProgress == 0 {
                    CallReducedSelfInset(track: callManager.localVideoTrack, intendedFront: callManager.isUsingFrontCamera, frameWidth: size.width)
                }
            }
            .modifier(CallFrameEdgeShadow())
            .overlay(alignment: .topTrailing) {
                if let abnormal = shown.abnormal {
                    CallReducedStateBadge(icon: abnormal).offset(x: 12, y: -12)
                }
            }
            .overlay(alignment: .topLeading) {
                if shown.showsShareBadge {
                    CallReducedShareBadge(isProposingStop: isProposingShareStop) {
                        isProposingShareStop.toggle()
                    }
                    .offset(x: -12, y: -12)
                }
            }
    }

    // MARK: - #24388 L'arrivée : la carte de la bannière décrochée devient la vignette

    private var arrivingFrom: CallBannerArrival? {
        CallBannerAnswerMorph.accepts(arrival, currentCallId: callManager.currentCallId)
    }

    private func arrivalFrame(_ vignette: CGRect, in geometry: GeometryProxy) -> CGRect {
        guard let form = arrivingFrom?.form else { return vignette }
        let origin = geometry.frame(in: .global).origin
        return CallBannerAnswerMorph.frame(vignette: vignette, banner: form.rect.offsetBy(dx: -origin.x, dy: -origin.y), progress: arrivalProgress)
    }

    private func arrivalRadius(_ vignette: CGFloat) -> CGFloat {
        guard let form = arrivingFrom?.form else { return vignette }
        return CallBannerAnswerMorph.cornerRadius(vignette: vignette, banner: form.cornerRadius, progress: arrivalProgress)
    }

    /// Le verre de la carte, qui se fond à mesure que la forme devient la vignette.
    @ViewBuilder
    private func arrivalVeil(corners: CallEdgeCorners) -> some View {
        if arrivingFrom != nil {
            Color.clear
                .meeshyGlass(in: CallEdgeTabShape(corners: corners), tone: .deep)
                .environment(\.colorScheme, .dark)
                .opacity(CallBannerAnswerMorph.veilOpacity(progress: arrivalProgress))
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// La vignette paraît sur la carte, dans la même image, puis se pose à sa place au ressort `morph` du kit.
    private func playArrival() {
        guard arrivingFrom != nil, arrivalProgress > 0 else { return }
        withAnimation(MeeshyMotion.animation(CallBannerAnswerMorph.motion, reduce: reduceMotion)) { arrivalProgress = 0 }
        Task { @MainActor in
            _ = await cancellableSleep(for: .seconds(CallBannerAnswerMorph.seconds(reduce: reduceMotion)))
            CallBannerAnswerHandoff.shared.clear()
        }
    }

    // MARK: - #24389 La fin : « Appel terminé · durée », puis la vignette se résorbe vers son bord

    private var farewellTitle: String? {
        farewell == nil ? nil : CallReducedEnding.title(for: callManager.callState)
    }

    private var farewellDuration: String? {
        callManager.callDuration > 0 ? callManager.formattedDuration : nil
    }

    private var leavingExit: CallReducedExit {
        CallReducedEnding.exit(edge: placementEdge, reduce: reduceMotion)
    }

    private func farewellSpoken(title: String) -> String {
        guard callManager.callDuration > 0 else { return title }
        return "\(title), \(callManager.spokenDuration)"
    }

    @ViewBuilder
    private func farewellFace(corners: CallEdgeCorners) -> some View {
        ZStack {
            if let title = farewellTitle {
                CallReducedFarewellFace(title: title, duration: farewellDuration, corners: corners)
                    .transition(.opacity)
            }
        }
        .animation(MeeshyMotion.animation(CallReducedEnding.motion, reduce: reduceMotion), value: farewellTitle != nil)
    }

    /// L'appel en cours tient sa vignette à jour ; terminé, il la fige : c'est elle qui dit la fin.
    private func recordLive(_ snapshot: CallReducedSnapshot) {
        guard callManager.callState.isActive else { return }
        lastLive = snapshot
    }

    private func playFarewell() async {
        guard ending != nil else {
            isLeaving = false
            hasLeft = false
            return
        }
        guard await cancellableSleep(for: .seconds(CallReducedEnding.holdSeconds)) else { return }
        withAnimation(MeeshyMotion.animation(CallReducedEnding.motion, reduce: reduceMotion)) { isLeaving = true }
        guard await cancellableSleep(for: .seconds(CallReducedEnding.exitSeconds(reduce: reduceMotion))) else { return }
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) {
            hasLeft = true
            isOnEdge = false
            edgeTravel = 0
            dragTranslation = .zero
            dockProgress = 0
        }
    }

    private func adjustTier(_ direction: AccessibilityAdjustmentDirection) {
        let newRawValue: Int
        switch direction {
        case .increment: newRawValue = callManager.bubbleSizeTier.rawValue + 1
        case .decrement: newRawValue = callManager.bubbleSizeTier.rawValue - 1
        @unknown default: return
        }
        guard let newTier = CallBubbleSizeTier(rawValue: newRawValue) else { return }
        withAnimation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.8)) {
            callManager.bubbleSizeTier = newTier
        }
    }

    private var touchReach: CGFloat {
        max(16, shareStopReach)
    }

    // MARK: - « Arrêter le partage », proposé par l'icône du partage (#17763, #24128)

    private let shareStopHeight: CGFloat = 44

    private var showsShareStop: Bool {
        isProposingShareStop && CallReturnPoint.showsShareStop(isSharing: callManager.screenShare.isSharing)
    }

    /// Le cadre touchable de la fenêtre passe-plat s'étend jusqu'à « Arrêter le partage » :
    /// une feuille ou un menu système tomberait hors de lui, donc hors d'atteinte du doigt.
    private var shareStopReach: CGFloat {
        guard showsShareStop else { return 0 }
        return shareStopGap + shareStopHeight + MeeshySpacing.sm
    }

    /// La capsule déborde la bulle du côté de l'écran : le cadre touchable s'y étend aussi.
    private var shareStopReachX: CGFloat {
        shareStopReach > 0 ? 100 : 0
    }

    @ViewBuilder
    private func shareStopSlot(size: CGSize) -> some View {
        Group {
            if showsShareStop {
                CallStopButton(
                    caption: CallReducedFrame.stopShareLabel,
                    systemImage: "rectangle.on.rectangle.slash",
                    accessibilityLabel: CallReducedFrame.stopShareLabel
                ) {
                    isProposingShareStop = false
                    callManager.screenShare.stopSharing()
                }
                .fixedSize()
                .environment(\.colorScheme, .dark)
                .frame(width: size.width, alignment: callManager.bubbleEdge == .trailing ? .trailing : .leading)
                .offset(y: size.height / 2 + shareStopGap + shareStopHeight / 2)
                .transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
            }
        }
        .animation(CallShareCapsuleMotion.swapAnimation(reduceMotion: reduceMotion), value: showsShareStop)
    }

    private func accessibilityTierLabel(for tier: CallBubbleSizeTier) -> String {
        switch tier {
        case .small: return String(localized: "call.bubble.size.small", defaultValue: "Petit", bundle: .main)
        case .medium: return String(localized: "call.bubble.size.medium", defaultValue: "Moyen", bundle: .main)
        case .large: return String(localized: "call.bubble.size.large", defaultValue: "Grand", bundle: .main)
        }
    }

    // MARK: - P18.4 — l'appel se redéploie depuis l'endroit où la bulle flotte

    /// #24303 — l'écran part de la vignette elle-même, cadre et rayon : elle s'agrandit jusqu'au plein écran.
    private func expandToFullScreen(in geometry: GeometryProxy) {
        let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
        let docked = dockMorphFrame(in: geometry, size: size)
        let origin = geometry.frame(in: .global).origin
        let rect = CallDockMorph.frame(from: docked, to: edgePillFrame(in: geometry, docked: docked), progress: edgeMorph)
            .offsetBy(dx: origin.x, dy: origin.y)
        let radius = CallDockMorph.cornerRadius(from: CallBubbleGestureResolver.rectangleCornerRadius, to: CallEdgePill.cornerRadius, progress: edgeMorph)
        let form = CallForm(rect: rect, cornerRadius: radius, container: DeviceLayout.windowSize)
        CallPipMorph.expand(callManager, from: CallShareCapsuleMotion.window(reduceMotion: reduceMotion, from: form), reduceMotion: reduceMotion)
        isHandingOff = CallFormHandoff.shared.holder == .vignette
    }

    // MARK: - Positioning

    /// #24309 — la vignette, là où le doigt l'a menée, devient le bandeau à mesure qu'elle approche du haut.
    private func dockMorphFrame(in geometry: GeometryProxy, size: CGSize) -> CGRect {
        let center = bubbleCenter(in: geometry, size: size)
        let vignette = CGRect(x: center.x + dragTranslation.width - size.width / 2,
                              y: center.y + dragTranslation.height - size.height / 2,
                              width: size.width, height: size.height)
        let expected = CallFormMorph.pillForm(container: geometry.size, top: windowInsets.top, height: FloatingCallPillView.bandHeight).rect
        let band = CallDockMorph.band(measured: CallBandGeometry.shared.frame, fallback: expected)
        return CallDockMorph.frame(from: vignette, to: band, progress: dockProgress)
    }

    /// #24310 — 0 la vignette, 1 la pilule de bord.
    private var edgeMorph: CGFloat {
        isOnEdge ? 1 - edgeTravel : edgeTravel
    }

    /// La pilule, collée au bord que la vignette touche (ou qu'elle occupe déjà), à la hauteur du doigt.
    private func edgePillFrame(in geometry: GeometryProxy, docked: CGRect) -> CGRect {
        CallEdgePill.frame(edge: pillEdge(in: geometry, docked: docked), centerY: docked.midY, containerSize: geometry.size,
                           safeTop: windowInsets.top, safeBottom: windowInsets.bottom)
    }

    private func pillEdge(in geometry: GeometryProxy, docked: CGRect) -> BubbleHorizontalEdge {
        isOnEdge ? placementEdge : CallEdgePill.overshoot(of: docked, containerWidth: geometry.size.width).edge
    }

    private func dockMorphOffset(_ morph: CGRect, in geometry: GeometryProxy, size: CGSize) -> CGSize {
        let center = bubbleCenter(in: geometry, size: size)
        return CGSize(width: morph.midX - center.x, height: morph.midY - center.y)
    }

    private func bubbleCenter(in geometry: GeometryProxy, size: CGSize) -> CGPoint {
        CallBubbleGestureResolver.center(
            container: geometry.size, safeTop: windowInsets.top, safeBottom: windowInsets.bottom,
            edge: placementEdge, verticalFraction: placementFraction, size: size
        )
    }

    // MARK: - Reposition drag

    private func dragGesture(in geometry: GeometryProxy) -> some Gesture {
        // `minimumDistance: 10` — matches the pill's own collapse gesture
        // (`FloatingCallPillView.collapseDragGesture`). A near-zero threshold
        // co-fires with `.onTapGesture` on ordinary finger jitter during a
        // tap, causing a redundant edge-snap + haptic alongside the tap's
        // own full-screen expansion.
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .onChanged { value in
                guard !isOnEdge else {
                    dragTranslation = CGSize(width: value.translation.width, height: value.translation.height)
                    edgeTravel = CallEdgePill.pullOffProgress(away: CallEdgePill.away(translationX: value.translation.width, edge: callManager.bubbleEdge))
                    return
                }
                let room = topEdge(in: geometry)
                let height = CallReducedForm.elasticVerticalTranslation(value.translation.height, room: room)
                dragTranslation = CGSize(width: value.translation.width, height: height)
                let progress = CallReducedForm.dockProgress(topEdge: room + value.translation.height)
                if (progress >= 1) != (dockProgress >= 1) { HapticFeedback.light() }
                dockProgress = progress
                edgeTravel = progress > 0 ? 0 : CallEdgePill.pushProgress(overshoot: vignetteOvershoot(in: geometry).amount)
            }
            .onEnded { value in
                guard !isOnEdge else {
                    endEdgeDrag(value, in: geometry)
                    return
                }
                let room = topEdge(in: geometry)
                // #24156 — contre le bord haut, la vignette devient le bandeau.
                if CallReducedForm.vignetteRelease(
                    topEdge: room + value.translation.height,
                    predictedTopEdge: room + value.predictedEndTranslation.height
                ) == .dock {
                    dock()
                    return
                }
                if enterEdgeIfPushed(value, in: geometry) { return }
                let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
                let center = bubbleCenter(in: geometry, size: size)
                // #19701 — l'élan du geste emporte la vignette au-delà du point de lâcher.
                let glided = CallBubbleGestureResolver.glidedTranslation(
                    translation: value.translation, predicted: value.predictedEndTranslation
                )
                let edge = CallBubbleGestureResolver.snappedEdge(centerX: center.x + glided.width, screenWidth: geometry.size.width)
                let fraction = verticalFraction(centerY: center.y + glided.height, size: size, in: geometry)
                let glide = Animation.spring(
                    response: CallBubbleGestureResolver.glideResponse,
                    dampingFraction: CallBubbleGestureResolver.glideDamping
                )
                withAnimation(reduceMotion ? nil : glide) {
                    dragTranslation = .zero
                    dockProgress = 0
                    edgeTravel = 0
                    callManager.bubbleEdge = edge
                    callManager.bubbleVerticalFraction = fraction
                }
                HapticFeedback.light()
            }
    }

    private func verticalFraction(centerY: CGFloat, size: CGSize, in geometry: GeometryProxy) -> CGFloat {
        let insets = windowInsets
        let availableHeight = geometry.size.height - insets.top - insets.bottom
        let clampedY = CallBubbleGestureResolver.clampedVerticalPosition(
            centerY - insets.top, availableHeight: availableHeight, bubbleRadius: size.height / 2
        )
        return availableHeight > 0 ? clampedY / availableHeight : 0
    }

    // MARK: - #24310 La pilule de bord

    private func vignetteOvershoot(in geometry: GeometryProxy, extraX: CGFloat = 0) -> (edge: BubbleHorizontalEdge, amount: CGFloat) {
        let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
        let frame = dockMorphFrame(in: geometry, size: size).offsetBy(dx: extraX, dy: 0)
        return CallEdgePill.overshoot(of: frame, containerWidth: geometry.size.width)
    }

    /// Forcée au-delà d'un bord, ou jetée vers lui, la vignette finit de devenir la pilule collée à ce bord.
    private func enterEdgeIfPushed(_ value: DragGesture.Value, in geometry: GeometryProxy) -> Bool {
        let now = vignetteOvershoot(in: geometry)
        let predicted = vignetteOvershoot(in: geometry, extraX: value.predictedEndTranslation.width - value.translation.width)
        let edge = now.amount > 0 ? now.edge : predicted.edge
        guard CallEdgePill.becomesPill(overshoot: now.amount, predictedOvershoot: predicted.edge == edge ? predicted.amount : 0) else {
            return false
        }
        let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
        let fraction = verticalFraction(centerY: bubbleCenter(in: geometry, size: size).y + dragTranslation.height, size: size, in: geometry)
        HapticFeedback.success()
        withAnimation(reduceMotion ? nil : CallReducedFormMotion.dockSpring) {
            callManager.bubbleEdge = edge
            callManager.bubbleVerticalFraction = fraction
            isOnEdge = true
            edgeTravel = 0
            dragTranslation = .zero
        }
        return true
    }

    /// La pilule glisse le long de son bord ; tirée assez loin hors du bord, elle redevient la vignette.
    private func endEdgeDrag(_ value: DragGesture.Value, in geometry: GeometryProxy) {
        let edge = callManager.bubbleEdge
        let leaves = CallEdgePill.leavesEdge(
            away: CallEdgePill.away(translationX: value.translation.width, edge: edge),
            predictedAway: CallEdgePill.away(translationX: value.predictedEndTranslation.width, edge: edge)
        )
        let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
        let fraction = verticalFraction(centerY: bubbleCenter(in: geometry, size: size).y + value.translation.height, size: size, in: geometry)
        if leaves { HapticFeedback.light() }
        withAnimation(reduceMotion ? nil : CallReducedFormMotion.undockSpring) {
            callManager.bubbleVerticalFraction = fraction
            isOnEdge = !leaves
            edgeTravel = 0
            dragTranslation = .zero
        }
    }

    /// Le haut de la vignette, mesuré depuis le haut de la zone sûre.
    private func topEdge(in geometry: GeometryProxy) -> CGFloat {
        let size = CallBubbleGestureResolver.interpolatedSize(progress: currentProgress)
        return bubbleCenter(in: geometry, size: size).y - size.height / 2 - windowInsets.top
    }

    /// #24156 — la vignette se fond dans le bandeau du haut, d'un ressort qui rebondit : le
    /// bandeau descend du bord, la vidéo de l'autre à la place de son avatar.
    private func dock() {
        HapticFeedback.success()
        guard dockProgress < 1 else {
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) {
                callManager.displayMode = .pip
                dragTranslation = .zero
                dockProgress = 0
            }
            return
        }
        withAnimation(reduceMotion ? nil : CallReducedFormMotion.dockSpring) {
            callManager.displayMode = .pip
            dragTranslation = .zero
            dockProgress = 0
        }
    }

    // MARK: - Pinch resize

    private var pinchGesture: some Gesture {
        MagnificationGesture()
            .onChanged { value in
                // Sample BEFORE updating pinchScale, so onEnded can diff
                // against the second-to-last progress — an instantaneous
                // velocity estimate, matching dragGesture's own pre-update
                // sampling convention in FloatingCallPillView.
                pinchLastSample = (Date(), currentProgress)
                pinchScale = value
            }
            .onEnded { value in
                let finalProgress = CallBubbleGestureResolver.progress(startingTier: callManager.bubbleSizeTier, scale: value)
                let velocity: CGFloat
                if let sample = pinchLastSample {
                    let elapsed = Date().timeIntervalSince(sample.time)
                    velocity = elapsed > 0 ? (finalProgress - sample.progress) / CGFloat(elapsed) : 0
                } else {
                    velocity = 0
                }
                pinchLastSample = nil
                let resolvedTier = CallBubbleGestureResolver.nextTier(progress: finalProgress, velocity: velocity)
                withAnimation(reduceMotion ? nil : .spring(response: 0.4, dampingFraction: 0.75)) {
                    callManager.bubbleSizeTier = resolvedTier
                    pinchScale = 1.0
                }
                HapticFeedback.light()
            }
    }
}
