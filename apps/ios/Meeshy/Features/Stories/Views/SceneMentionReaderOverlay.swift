import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les mentions d'une scène lue** (#26805) : toucher le badge d'une personne
/// ouvre son profil.
struct SceneMentionReaderOverlay: View {
    let mentions: [StorySceneMentionFrame.Posed]
    let willOpen: () -> Void
    let onProfile: (ProfileSheetUser) -> Void

    var body: some View {
        GeometryReader { geo in
            ForEach(mentions) { mention in
                SceneObjectTapTarget(objectId: mention.id,
                                     frame: StorySceneMentionFrame.frame(for: mention.text, canvasSize: geo.size),
                                     label: mention.text.text, willOpen: willOpen) { onProfile(Self.person(of: mention)) }
            }
        }
    }

    /// La personne du badge ; le pseudo manque si l'auteur a changé ses mots,
    /// l'identité, jamais.
    static func person(of mention: StorySceneMentionFrame.Posed) -> ProfileSheetUser {
        ProfileSheetUser(userId: mention.userId, username: mention.handle ?? mention.userId)
    }
}
