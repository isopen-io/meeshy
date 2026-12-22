import SwiftUI
import MeeshyUI

/// APP-1 — partage d'écran, enregistrement, capture (R1), pastilles de service (E3 · E4) et cadre en direct : UNE pile sous
/// la rangée d'en-tête de l'appel, dans l'ordre fixe de `CallTopBannerStack`,
/// au lieu de trois décalages figés (60, 110, 160 pt) qui passaient sous le
/// chevron « Réduire » et se chevauchaient. Vue à part : elle observe seule le
/// partage et l'enregistrement, sans réévaluer tout l'écran d'appel.
struct CallTopBannerStackView<LiveFrameStatus: View>: View {
    @ObservedObject var screenShare: CallScreenShareController
    @ObservedObject var recording: CallRecordingController
    @ObservedObject var captureJournal: CallCaptureJournal
    let remoteName: String
    let participantName: (String) -> String
    let chrome: CallChromeVisibility
    let hasLiveFrameStatus: Bool
    let topInset: CGFloat
    /// #17965 (L1.8) — le retrait de la zone sûre des bords, et ma vignette quand elle tient un coin du haut.
    var safeHorizontal: CGFloat = 0
    var selfTile: CallTopBannerTileNeighbor? = nil
    /// #18227 (E3 · E4) — « En attente » et « Vidéo réduite », telles que la loi les montre.
    var servicePills: CallServicePills = .none
    @ViewBuilder let liveFrameStatus: () -> LiveFrameStatus

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// #24194 — la question d'accord et les avis d'enregistrement passent par la plaque de la barre du bas.
    var body: some View {
        stack.modifier(CallRecordingPlaqueBridge(
            consent: CallRecordingPlaques.consent(phase: recording.phase, kind: recording.kind, requesterName: recording.phase.requesterName(resolvedBy: participantName)),
            waiting: CallRecordingPlaques.waiting(phase: recording.phase),
            notice: recording.notice,
            controls: CallControlsController.shared,
            onAnswer: { _ = recording.answer(accepted: $0) },
            onNoticeShown: recording.dismissNotice,
            onCancel: { _ = recording.stop() }
        ))
    }

    private var stack: some View {
        GeometryReader { geo in
            let span = CallTopBannerStack.span(window: geo.size, safeHorizontal: safeHorizontal, selfTile: selfTile)
            VStack(spacing: MeeshySpacing.sm) {
                ForEach(CallTopBannerStack.ordered(present), id: \.self) { banner in
                    content(banner)
                        .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                }
            }
            .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: CallTopBannerStack.ordered(present))
            .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: CallRecordingBannerStage.of(phase: recording.phase))
            .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: captureJournal.alert)
            .frame(maxWidth: span.stackMaxWidth)
            .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: span)
            .padding(.top, topInset)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
    }

    private var present: Set<CallTopBanner> {
        CallTopBannerStack.present(
            isScreenShareShown: screenShare.isSharing || screenShare.isRemoteSharing,
            isRecordingShown: recording.phase.showsTopCapsule,
            isCaptureAlertShown: captureJournal.alert != nil,
            isLiveFrameShown: hasLiveFrameStatus,
            service: servicePills.banners
        )
    }

    @ViewBuilder
    private func content(_ banner: CallTopBanner) -> some View {
        switch banner {
        case .screenShare:
            CallScreenShareBanner(isSharing: screenShare.isSharing, remoteSharerName: screenShare.isRemoteSharing ? remoteName : nil, onStop: screenShare.stopSharing)
                .equatable()
                .padding(.horizontal, CallTopBannerStack.horizontalMargin)
                .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: chrome.isVisible(.screenShareBanner), reduceMotion: reduceMotion))
                .callChromeVisibility(chrome.isVisible(.screenShareBanner))
        case .recording:
            CallRecordingOverlay(phase: recording.phase, onStop: { _ = recording.stop() }, showsStatus: chrome.isVisible(.recordingStatus), topInset: topInset)
                .equatable()
        case .capture:
            CallCaptureAlertCapsule(alert: captureJournal.alert, onDismiss: captureJournal.dismissFlash)
                .equatable()
                .padding(.horizontal, MeeshySpacing.lg)
                .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: chrome.isVisible(.captureAlert), reduceMotion: reduceMotion))
                .callChromeVisibility(chrome.isVisible(.captureAlert))
        case .hold:
            CallHoldPill()
                .padding(.horizontal, CallTopBannerStack.horizontalMargin)
                .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: chrome.isVisible(.servicePill), reduceMotion: reduceMotion))
                .callChromeVisibility(chrome.isVisible(.servicePill))
        case .videoNotice:
            CallVideoNoticePill(notice: servicePills.videoNotice)
                .equatable()
                .padding(.horizontal, CallTopBannerStack.horizontalMargin)
                .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: chrome.isVisible(.servicePill), reduceMotion: reduceMotion))
                .callChromeVisibility(chrome.isVisible(.servicePill))
        case .liveFrame:
            liveFrameStatus()
                .padding(.horizontal, CallTopBannerStack.horizontalMargin)
                .modifier(CallTopBannerHeightReporter(banner: .liveFrame))
        }
    }
}
