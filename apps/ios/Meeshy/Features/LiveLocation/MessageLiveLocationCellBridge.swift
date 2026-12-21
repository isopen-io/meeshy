import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la conversation pose au-dessus de son fil pour ses cartes de position** (#25010).
///
/// Le fil est un `UICollectionView` dont les cellules sont hébergées par `UIHostingConfiguration` : elles ne reçoivent
/// pas l'environnement SwiftUI de la conversation. Le registre des points (`LiveSenderStatesHost`) et mon partage
/// (`LiveLocationMyShareHost`) n'atteignaient donc aucune bulle : une carte en direct n'y voyait ni les points frais,
/// ni mon partage en cours. La vue du fil lit ces valeurs et les confie au contrôleur, qui les repose sur chaque cellule.
struct MessageLiveLocationBridge {
    var states: LiveSenderStates?
    var conversationId: String?
}

/// Repose sur une cellule du fil ce que ses cartes de position lisent. Seules les cellules qui portent un lieu
/// reçoivent l'anneau de story de l'expéditeur et observent mon partage : les autres ne se réévaluent jamais pour eux.
struct MessageLiveLocationCellBridge: ViewModifier {
    let bridge: MessageLiveLocationBridge
    let message: MeeshyMessage
    let stories: StoryViewModel

    @ViewBuilder
    func body(content: Content) -> some View {
        let relayed = content.environment(\.liveSenderStates, bridge.states)
        if message.location != nil {
            relayed
                .environment(\.locationPinStoryRing, stories.storyRingState(forUserId: message.senderId))
                .modifier(MyShareRelay(conversationId: message.location?.live == nil ? nil : bridge.conversationId))
        } else {
            relayed
        }
    }
}

private struct MyShareRelay: ViewModifier {
    let conversationId: String?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let conversationId {
            content.modifier(LiveLocationMyShareHost(conversationId: conversationId, sharer: .shared))
        } else {
            content
        }
    }
}
