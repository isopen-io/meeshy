// Extrait de BubbleStandardLayout.swift (#10678) : voile, drapeaux de langue, révélation et auteur vidéo.
// Découpe par responsabilité, sans changement de comportement.

import SwiftUI
import MeeshySDK
import MeeshyUI

extension BubbleStandardLayout {

    // MARK: - Fog overlay (blur reveal disappearance)

    @ViewBuilder
    var fogOverlay: some View {
        ZStack {
            RadialGradient(
                gradient: Gradient(colors: [
                    Color.white.opacity(0.35),
                    Color.white.opacity(MeeshyOpacity.light),
                    Color.clear
                ]),
                center: .center,
                startRadius: 5,
                endRadius: 120
            )
            .blur(radius: 18)
            .scaleEffect(1.3)

            Circle()
                .fill(Color.white.opacity(MeeshyOpacity.light))
                .blur(radius: 25)
                .frame(width: 70, height: 70)
                .offset(x: -25, y: -18)

            Circle()
                .fill(Color.white.opacity(MeeshyOpacity.light))
                .blur(radius: 30)
                .frame(width: 55, height: 55)
                .offset(x: 20, y: 12)
        }
        .opacity(blurController.fogOpacity)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lgPlus))
        .allowsHitTesting(false)
    }

    /// La langue à montrer ; `nil` : l'original. La bulle décide de la portée : ce message, ou sa suite (#26424).
    func showLanguage(_ language: String?) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            activeDisplayLangCode = language
        }
    }

    // MARK: - Blur reveal action (delegated to controller)

    /// #8389 — le voile se lève SUR PLACE, médias compris : chaque case
    /// révélée ouvre ensuite son plein écran par son propre toucher.
    func revealBlurredContent() {
        blurController.requestReveal(
            request: BubbleBlurRevealLifecycle.RevealRequest(
                messageId: content.messageId,
                isViewOnce: content.veilConsumesViewOnce
            ),
            consumeViewOnce: onConsumeViewOnce,
            reduceMotion: reduceMotion
        )
    }

    // MARK: - Fullscreen video author chip

    func makeFullscreenVideoAuthor() -> MeeshyVideoPlayer.VideoAuthor? {
        let name = message.senderName ?? ""
        guard !name.isEmpty else { return nil }
        return MeeshyVideoPlayer.VideoAuthor(
            displayName: name,
            avatarUrl: message.senderAvatarURL,
            userId: message.senderUserId ?? message.senderId
        )
    }
}
