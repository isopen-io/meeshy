import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

// MARK: - La bulle « revenir en bas » posée sur la barre, rendue dans une vraie fenêtre (#24961)

// La loi de position (`ConversationViewRules.scrollButtonBottom`) ne dit juste
// que si la bulle et la barre partagent leur repère. Ce témoin monte la VRAIE
// branche de la bulle à côté d'une barre posée comme `ConversationComposerDock`
// (zone sûre basse ignorée), dans une fenêtre de l'appareil — zone sûre réelle
// comprise —, et mesure l'écart qui sépare la bulle de la barre.
@MainActor
final class ScrollToBottomPlacementRenderTests: XCTestCase {

    private final class Frames {
        var pill: CGRect?
        var bar: CGRect?
    }

    private final class Clock {
        var now: TimeInterval = 100
    }

    private func flungPresence() -> ScrollToBottomPresence {
        let clock = Clock()
        let presence = ScrollToBottomPresence(clock: { clock.now })
        var distance: CGFloat = 400
        for _ in 0..<4 {
            clock.now += 0.016
            distance += 40
            presence.noteScroll(distanceFromBottom: distance, isUserDriven: true)
        }
        return presence
    }

    private func scene(presence: ScrollToBottomPresence, barHeight: CGFloat, frames: Frames) -> some View {
        ZStack {
            Color(white: 0.94)
            VStack {
                VStack(spacing: 0) {
                    RoundedRectangle(cornerRadius: 22)
                        .fill(Color(white: 0.82))
                        .padding(.horizontal, MeeshySpacing.md)
                        .frame(height: barHeight)
                        .background(GeometryReader { proxy in
                            Color.clear.onAppear { frames.bar = proxy.frame(in: .global) }
                        })
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .ignoresSafeArea(.container, edges: .bottom)
            }
            ConversationScrollToBottomBranch(
                presence: presence,
                facts: .none,
                stateStore: ConversationStateStore(),
                bottomAnchor: ConversationViewRules.scrollButtonBottom(composerContentHeight: barHeight)
            ) { typing in
                ConversationScrollControlsView(
                    unreadCount: 0, typingParticipants: typing, lastUnreadMessageContent: nil,
                    unreadAttachmentTypeLabel: nil, unreadAttachmentThumbHash: nil,
                    unreadAttachmentThumbnailUrl: nil, unreadAttachmentFullUrl: nil,
                    unreadAttachmentIsAudio: false, isAudioPlaying: false, isOffline: false,
                    accentColor: "6366F1", secondaryColor: "8B5CF6",
                    onScrollToBottom: {}, onPlayAudio: {}
                )
                .background(GeometryReader { proxy in
                    Color.clear.onAppear { frames.pill = proxy.frame(in: .global) }
                })
            }
        }
    }

    private func render<V: View>(_ view: V, named name: String) throws -> UIWindow {
        let windowScene = try XCTUnwrap(
            UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first,
            "Le bundle de tests est hébergé par l'app : une scène existe."
        )
        let window = UIWindow(windowScene: windowScene)
        window.frame = windowScene.screen.bounds
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return window
    }

    func test_duringAFling_theButtonSitsATightGapAboveTheBar() throws {
        let frames = Frames()
        let presence = flungPresence()
        XCTAssertTrue(presence.isShown)

        let window = try render(scene(presence: presence, barHeight: 96, frames: frames), named: "bulle-posee-sur-la-barre")
        defer { window.isHidden = true }

        let pill = try XCTUnwrap(frames.pill, "Pendant un lancer, la bulle est rendue.")
        let bar = try XCTUnwrap(frames.bar)
        XCTAssertEqual(bar.maxY, window.bounds.maxY, accuracy: 1, "La barre est posée sur le bord bas physique, comme le dock.")
        XCTAssertEqual(bar.minY - pill.maxY, ConversationViewRules.scrollButtonGap, accuracy: 1,
                       "La bulle se pose à l'écart serré au-dessus de la barre — ni zone sûre comptée deux fois, ni marge en plus.")
        XCTAssertGreaterThanOrEqual(pill.height, MeeshyControlSize.tapTarget, "Cible tactile de 44 pt au moins.")
    }

    func test_atRest_theButtonIsAbsent() throws {
        let frames = Frames()
        let presence = ScrollToBottomPresence()
        presence.noteScroll(distanceFromBottom: 1_200, isUserDriven: false)
        XCTAssertFalse(presence.isShown)

        let window = try render(scene(presence: presence, barHeight: 96, frames: frames), named: "bulle-absente-au-repos")
        defer { window.isHidden = true }

        XCTAssertNotNil(frames.bar)
        XCTAssertNil(frames.pill, "Fil immobile, sans non-lu : la bulle n'est pas rendue.")
    }
}
