import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Avatar d'une ligne de conversation (partagé par les deux rangs)

/// Avatar des DEUX rangs de la liste de conversations (`ThemedConversationRow`,
/// `LentilleConversationRow`) : mêmes propriétés, même menu contextuel (rôles
/// de `ConversationAvatarMenu`), même appel à `MeeshyAvatar`. Ce qui diffère
/// d'un rang à l'autre se range dans `Style`, jamais dans une seconde copie.
///
/// Struct extraite (et non une propriété calculée du rang) pour éviter les
/// problèmes PAC entre `@State` et les closures échappantes.
struct ConversationRowAvatar: View {
    @State private var delayed = DelayedActions()

    /// Les quatre réglages qui distinguent les deux rangs.
    struct Style {
        /// Contexte d'avatar passé à `MeeshyAvatar` (taille de l'avatar).
        let context: AvatarContext
        /// `true` : la présence n'est servie qu'aux conversations directes ;
        /// `false` : un groupe reçoit aussi son agrégat de présence.
        let presenceOnlyForDirect: Bool
        /// `nil` : le défaut du contexte ; `false` : jamais de pulsation au repos.
        let enablePulse: Bool?
        /// Le tap sur le point « en ligne » affiche « vu il y a … ».
        let showsLastSeenTooltip: Bool

        /// Rang historique (`ThemedConversationRow`) : 52 pt, présence des directes seules.
        static let classic = Style(
            context: .conversationList,
            presenceOnlyForDirect: true,
            enablePulse: nil,
            showsLastSeenTooltip: true
        )

        /// Rang plat Lentille : 44 pt, présence aussi pour les groupes, aucune pulsation (#9868).
        static let lentille = Style(
            context: LentilleMetrics.Avatar.context,
            presenceOnlyForDirect: false,
            enablePulse: false,
            showsLastSeenTooltip: false
        )
    }

    let style: Style
    let conversation: Conversation
    let palette: ConversationColorPalette
    let presenceState: PresenceState?
    let isPeerHere: ConversationHere
    let storyRingState: StoryRingState
    let moodStatus: StatusEntry?
    var onViewStory: (() -> Void)? = nil
    var onViewProfile: (() -> Void)? = nil
    var onViewConversationInfo: (() -> Void)? = nil
    var onMoodBadgeTap: ((CGPoint) -> Void)? = nil
    var onCreateShareLink: (() -> Void)? = nil
    var avatarRoute: ConversationAvatarRoute = .info

    @State private var showLastSeenTooltip = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var isDirect: Bool { conversation.type == .direct }

    private var listenedUserId: String? { ConversationRowListening.userId(for: conversation) }

    private var servedPresenceState: PresenceState? {
        style.presenceOnlyForDirect && !isDirect ? nil : presenceState
    }

    /// Le pair d'une directe dont la fiche s'ouvre : son avatar offre le menu de la personne (#24911) — ses stories,
    /// sa photo, sa fiche, écrire. Pair bloqué, compte fermé, anonyme ou conversation verrouillée : rien de plus.
    private var personId: String? { avatarRoute.opensProfile ? listenedUserId : nil }

    private var contextMenuItems: [AvatarContextMenuItem] {
        ConversationAvatarMenu.roles(
            type: conversation.type, opensProfile: avatarRoute.opensProfile, hasShareAction: onCreateShareLink != nil
        )
        .filter { personId == nil || $0 != .profile }
        .map { menuItem(for: $0) }
    }

    private func menuItem(for role: AvatarMenuRole) -> AvatarContextMenuItem {
        let action: (() -> Void)? = switch role {
        case .conversationInfo: onViewConversationInfo
        case .profile: onViewProfile
        case .shareLink: onCreateShareLink
        }
        return AvatarContextMenuItem(label: role.label, icon: role.icon) { action?() }
    }

    private var onlineTapAction: (() -> Void)? {
        guard style.showsLastSeenTooltip else { return nil }
        let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
        return {
            meeshyWithMotion(.rise, reduceMotion: reduce) { showLastSeenTooltip = true }
            delayed.run(after: .seconds(2)) {
                meeshyWithMotion(.rise, reduceMotion: reduce) { showLastSeenTooltip = false }
            }
        }
    }

    /// Le contour du pair d'un direct : l'avatar le porte, chaque badge se pose hors de lui (#20532).
    private var peerRing: ServedProfileDecorItem? { isDirect ? conversation.participantRing : nil }

    var body: some View {
        let outerRadius = MeeshyAvatar.paintedOuterRadius(ring: peerRing, footprint: style.context.size)
        ZStack {
            MeeshyAvatar(
                name: conversation.name,
                context: style.context,
                accentColor: palette.primary,
                secondaryColor: palette.secondary,
                avatarURL: ConversationListAvatarWarmup.avatarURL(of: conversation),
                storyState: storyRingState,
                moodEmoji: moodStatus?.moodEmoji,
                // behaviour-matrix:L10 — la règle « un seul coin, mood gagne, présence
                // sinon » vit dans MeeshyAvatar (§1.3, frozen) ; `presenceState` porte
                // déjà `.offline` = aucun dot. Le style décide seulement si un groupe
                // reçoit son agrégat (Lentille) ou non (rang historique).
                presenceState: servedPresenceState,
                isHere: isDirect ? isPeerHere : .absent,
                // LE CONTOUR DU PAIR (#10713, #10757) — l'avatar le pose dans son empreinte,
                // l'anneau de story concentrique à l'intérieur (#10714).
                ring: peerRing,
                // Le cercle du pair d'un direct (#20178) : sa pastille en bas à gauche, servie par mes liens.
                circleUserId: listenedUserId,
                personId: personId,
                enablePulse: style.enablePulse,
                // Tap → story (si non lue) sinon ce que la loi décide (#15887) : le
                //   profil du pair, sinon les détails — jamais rien. Le handler profil
                //   passe par `onTap` (et NON `onViewProfile`) pour ne pas déclencher
                //   l'auto-injection d'une entrée « Voir le profil » codée en dur
                //   par MeeshyAvatar. L'entrée localisée vient de `contextMenuItems`.
                //   Le pair connu, son menu de personne reprend la fiche de la ligne.
                onTap: avatarRoute.opensProfile ? onViewProfile : onViewConversationInfo,
                onViewProfile: personId == nil ? nil : onViewProfile,
                onViewStory: (isDirect && storyRingState != .none) ? onViewStory : nil,
                onMoodTap: onMoodBadgeTap,
                onOnlineTap: onlineTapAction,
                contextMenuItems: contextMenuItems
            )
            // Ce qu'écoute le pair d'un direct (#16733), sur les DEUX rangs : le bandeau que le serveur a servi.
            .overlay { AvatarListeningOverlay(userId: listenedUserId, avatarSize: style.context.size, outerRadius: outerRadius) }
            // La batterie du pair d'un direct (#14147) : l'icône d'état pendant un épisode, rien hors épisode.
            .modifier(AvatarBatteryOverlay(userId: listenedUserId, avatarSize: style.context.size, outerRadius: outerRadius))
            // Le téléphone injoignable du pair d'un direct (#18737) : le glyphe tant qu'il ne répond pas.
            .modifier(AvatarPhoneReachabilityOverlay(userId: listenedUserId, avatarSize: style.context.size,
                                                     outerRadius: outerRadius))
            // 👀 quelqu'un épie la conversation (#26257), directe ou groupe : en haut côté fin, le temps que ça dure ;
            // le toucher dit qui (#26295).
            .overlay {
                ConversationPeekOverlay(conversationId: conversation.id, avatarSize: style.context.size, ring: peerRing,
                                        onOpen: { ConversationPeekersPresenter.present(conversation) })
            }

            if showLastSeenTooltip, let text = conversation.lastSeenLabel {
                Text(text)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.vertical, MeeshySpacing.xs)
                    .background(
                        Capsule()
                            .fill(Color.black.opacity(MeeshyOpacity.heavy))
                    )
                    .offset(x: 0, y: -34)
                    .meeshyPopTransition()
                    .accessibilityHidden(true)
            }
        }
        // Hors de la fusion VoiceOver de la ligne : l'élément frère posé par
        // `ConversationRowItem` parle pour lui (#15887).
        .accessibilityHidden(true)
    }
}
