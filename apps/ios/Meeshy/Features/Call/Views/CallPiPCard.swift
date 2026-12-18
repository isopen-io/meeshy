import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La fenêtre PiP système d'un appel AUDIO** (#24156, directive porteur :
/// « en arrière-plan, afficher le PiP correctement en audio et vidéo »). Sans flux à montrer, la fenêtre flottante porte la personne : son
/// avatar, son nom et la durée de l'appel, sur le fond sombre de l'écran d'appel.
/// Elle n'a aucun bouton : la flèche système ramène à l'appel, la croix le garde
/// réduit.
struct CallPiPCard: View {
    @ObservedObject var callManager: CallManager

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height) * 0.46
            VStack(spacing: proxy.size.height * 0.04) {
                CallParticipantVisual(diameter: side, callManager: callManager)
                Text(callManager.remoteUsername ?? String(localized: "call.pill.unknown", defaultValue: "Inconnu", bundle: .main))
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.4)
                CallDurationClock {
                    Text(callManager.formattedDuration)
                        .font(.headline.monospacedDigit())
                        .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                }
            }
            .padding(.horizontal, proxy.size.width * 0.08)
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .background(MeeshyColors.indigo950)
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .combine)
    }

    /// L'hôte UIKit de la carte : la fenêtre AVKit reçoit sa vue, l'appelant garde l'hôte.
    static func host(for callManager: CallManager) -> UIViewController {
        let host = UIHostingController(rootView: CallPiPCard(callManager: callManager))
        host.view.backgroundColor = .clear
        return host
    }
}
