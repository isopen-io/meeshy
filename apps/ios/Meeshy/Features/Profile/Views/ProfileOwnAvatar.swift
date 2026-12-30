import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'avatar de MON profil, avec mon humeur (#10529).
///
/// `ProfileView` peignait l'avatar nu : l'humeur que tous les autres écrans
/// montrent sur mon avatar manquait sur le seul écran qui me présente. Elle
/// vient des résolveurs de chrome social (`meeshySocialChrome`), déjà servis
/// par le cache des statuts — aucune requête. Absents, ils DÉGRADENT : pas de
/// pastille.
///
/// L'humeur se pose HORS du cadre (#20532) : avec `wearsRing`, l'avatar porte les deux ; sans lui, l'hôte pose
/// le cadre puis l'humeur (`ProfileOwnRing`, `ProfileOwnMood`).
struct ProfileOwnAvatar: View {
    let user: MeeshyUser?
    let accentColor: String
    /// En édition, le crayon occupe le coin de la pastille.
    let isEditing: Bool
    /// Le diamètre que l'en-tête repliable (K28) lui donne : 112 sous la bannière, 36 dans la barre (#19589).
    var size: CGFloat = ProfileOwnAvatar.size
    /// Le cadre équipé et l'humeur se posent ici, sauf quand l'hôte les pose lui-même hors d'un conteneur qui
    /// découpe (#19925).
    var wearsRing = true

    @Environment(\.meeshyMoodEmojiResolver) private var moodEmojiResolver
    @Environment(\.meeshyMoodTapResolver) private var moodTapResolver

    /// L'humeur peinte : la mienne, sauf pendant l'édition.
    static func shownMood(_ emoji: String?, isEditing: Bool) -> String? {
        isEditing ? nil : emoji
    }

    var body: some View {
        let userId = user?.id ?? ""
        let mood = wearsRing ? Self.shownMood(moodEmojiResolver?(userId), isEditing: isEditing) : nil
        MeeshyAvatar(
            name: user?.displayName ?? user?.username ?? "?",
            context: .custom(size),
            accentColor: accentColor,
            secondaryColor: MeeshyColors.indigo300Hex,
            avatarURL: user?.avatar,
            moodEmoji: mood,
            ring: wearsRing ? user?.profileDecor?.avatarRing : nil,
            onMoodTap: mood == nil ? nil : moodTapResolver?(userId)
        )
    }

    static let size: CGFloat = AvatarContext.profileBanner.size

    static func ring(of user: MeeshyUser?) -> AvatarRingDesign? {
        ProfileDecorResolver.ring(user?.profileDecor?.avatarRing)
    }

    /// Ce que le cadre et l'humeur posée hors de lui peignent sous un avatar de `avatarSize` : l'écran le réserve avant
    /// le nom.
    /// Vers le haut, le cadre déborde sur la bannière ; sur les côtés, l'écran est libre.
    static func reserveBelow(_ user: MeeshyUser?, avatarSize: CGFloat) -> CGFloat {
        AvatarBadgeLayout.decoratedSpill(ring(of: user), footprint: avatarSize)
    }
}

/// Le cadre équipé, à la taille normalisée de tous les avatars décorés (#19988).
struct ProfileOwnRing: ViewModifier {
    let ring: AvatarRingDesign?
    let size: CGFloat

    func body(content: Content) -> some View {
        content.avatarRing(ring, avatarSize: size)
    }
}

/// Mon humeur, posée APRÈS le cadre que l'hôte pose lui-même, et hors de ce qu'il peint (#20532) : un badge ne se
/// réduit pas avec le visage (#22622). Sa taille et sa place viennent de la loi, sur l'empreinte de l'avatar.
struct ProfileOwnMood: ViewModifier {
    let user: MeeshyUser?
    let isEditing: Bool
    let size: CGFloat

    @Environment(\.meeshyMoodEmojiResolver) private var moodEmojiResolver
    @Environment(\.meeshyMoodTapResolver) private var moodTapResolver

    func body(content: Content) -> some View {
        let userId = user?.id ?? ""
        let layout = AvatarBadgeLayout.wearing(user?.profileDecor?.avatarRing, footprint: size)
        return content.overlay {
            if let mood = ProfileOwnAvatar.shownMood(moodEmojiResolver?(userId), isEditing: isEditing) {
                MeeshyMoodBadge(emoji: mood, layout: layout, animates: false, onTap: moodTapResolver?(userId))
                    .avatarBadge(centeredAt: layout.moodCenter, footprint: layout.footprint)
            }
        }
    }
}
