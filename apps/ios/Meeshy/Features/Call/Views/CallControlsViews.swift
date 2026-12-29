import SwiftUI
import MeeshySDK
import MeeshyUI

// #8433 · #8438 · #8439 — ce que l'écran d'appel montre des contrôles :
// la palette des réactions et leur envol, les invitations qui sonnent, le
// sélecteur d'amis à ajouter, le menu de modération et le mot de retour.
// Paramètres primitifs partout : chaque vue ne se réévalue que sur changement.

extension CallControlsCopy {
    static var invitedFormat: String {
        String(localized: "call.invite.format", defaultValue: "%@ vous invite à un appel de groupe", bundle: .main)
    }

    static var addPeopleCaption: String {
        String(localized: "call.control.addPeople.caption", defaultValue: "Ajouter", bundle: .main)
    }

    static var addPeople: String {
        String(localized: "call.control.addPeople", defaultValue: "Ajouter des personnes à l’appel", bundle: .main)
    }

    static var reactCaption: String {
        String(localized: "call.control.react.caption", defaultValue: "Réagir", bundle: .main)
    }

    static var react: String {
        String(localized: "call.control.react", defaultValue: "Envoyer une réaction", bundle: .main)
    }

    static var ringing: String {
        String(localized: "call.invite.ringing", defaultValue: "Sonne…", bundle: .main)
    }

    static var addPeopleTitle: String {
        String(localized: "call.invite.sheet.title", defaultValue: "Ajouter à l’appel", bundle: .main)
    }

    static var addPeopleEmpty: String {
        String(localized: "call.invite.sheet.empty", defaultValue: "Aucun ami à ajouter", bundle: .main)
    }

    static var muteParticipant: String {
        String(localized: "call.moderation.mute", defaultValue: "Couper le micro", bundle: .main)
    }

    static var removeParticipant: String {
        String(localized: "call.moderation.remove", defaultValue: "Retirer de l’appel", bundle: .main)
    }

    static func removeConfirm(name: String) -> String {
        String(format: String(localized: "call.moderation.remove.confirm", defaultValue: "Retirer %@ de l’appel ?", bundle: .main), name)
    }

    static var cancel: String {
        String(localized: "call.moderation.cancel", defaultValue: "Annuler", bundle: .main)
    }

    static func moderationMenu(name: String) -> String {
        String(format: String(localized: "call.moderation.menu", defaultValue: "Options pour %@", bundle: .main), name)
    }

    static func notice(_ notice: CallControlsNotice) -> String {
        switch notice {
        case .mutedBy(let name):
            return String(format: String(localized: "call.moderation.mutedBy", defaultValue: "%@ a coupé votre micro", bundle: .main), name)
        case .inviteFailed(let code, let name):
            return inviteRefusal(code: code, name: name)
        case .actionFailed:
            return String(localized: "call.moderation.failed", defaultValue: "Action impossible pour le moment", bundle: .main)
        case .removed(let name):
            return String(format: String(localized: "call.moderation.removed", defaultValue: "%@ a été retiré de l’appel", bundle: .main), name)
        case .inviteDeclined(let name):
            return String(format: String(localized: "call.invite.declined", defaultValue: "%@ a refusé", bundle: .main), name)
        case .inviteUnanswered(let name):
            return String(format: String(localized: "call.invite.unanswered", defaultValue: "%@ n’a pas répondu", bundle: .main), name)
        }
    }

    /// Le mot d'un refus d'invitation, code par code, comme le web
    /// (`apps/web/src/lib/calls/call-control-text.ts`, #20821). Un code sans
    /// phrase propre dit « Impossible d’inviter cette personne ».
    private static func inviteRefusal(code: String, name: String) -> String {
        switch code {
        case "RATE_LIMITED":
            return String(localized: "call.invite.rateLimited", defaultValue: "Trop de tentatives : réessayez dans un instant", bundle: .main)
        case "SERVICE_UNAVAILABLE":
            return String(localized: "call.invite.unavailable", defaultValue: "La vérification n’a pas abouti : réessayez dans un instant", bundle: .main)
        case "NOT_A_CONTACT":
            return String(format: String(localized: "call.invite.notContact", defaultValue: "%@ n’est pas dans vos contacts", bundle: .main), name)
        case "ALREADY_IN_CALL":
            return String(format: String(localized: "call.invite.alreadyIn", defaultValue: "%@ est déjà dans l’appel", bundle: .main), name)
        case "MAX_PARTICIPANTS_REACHED":
            return String(localized: "call.invite.full", defaultValue: "L’appel est complet", bundle: .main)
        case "PERMISSION_DENIED":
            return String(localized: "call.invite.denied", defaultValue: "Vous n’avez pas ce droit dans cet appel", bundle: .main)
        case "CALL_NOT_ACTIVE":
            return String(localized: "call.invite.notActive", defaultValue: "L’appel n’est plus actif", bundle: .main)
        default:
            return String(localized: "call.invite.failed", defaultValue: "Impossible d’inviter cette personne", bundle: .main)
        }
    }

    static var reactionsTitle: String {
        String(localized: "call.history.reactions", defaultValue: "Réactions", bundle: .main)
    }

    static func reactionAuthor(_ author: CallReactionAuthor) -> String {
        switch author {
        case .me: return String(localized: "call.reaction.author.you", defaultValue: "Vous", bundle: .main)
        case .peer(let name): return name
        case .someone: return String(localized: "call.reaction.author.someone", defaultValue: "Un participant", bundle: .main)
        }
    }

    static func reactionAnnouncement(_ reaction: CallFloatingReaction) -> String {
        guard reaction.author != .me else {
            return String(format: String(localized: "call.reaction.mine", defaultValue: "Vous avez réagi %@", bundle: .main), reaction.emoji.rawValue)
        }
        return String(
            format: String(localized: "call.reaction.from", defaultValue: "%1$@ a réagi %2$@", bundle: .main),
            reactionAuthor(reaction.author),
            reaction.emoji.rawValue
        )
    }
}

/// L'envol des réactions : chacune monte avec le nom de son auteur sous
/// l'emoji et s'efface ; sous Réduire les animations, elle apparaît et
/// s'efface sur place. VoiceOver annonce qui a réagi.
struct CallFloatingReactionsLayer: View, Equatable {
    let reactions: [CallFloatingReaction]
    let reduceMotion: Bool

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                ForEach(reactions) { reaction in
                    CallFloatingReactionView(reaction: reaction, reduceMotion: reduceMotion)
                        .position(x: proxy.size.width * reaction.lane, y: proxy.size.height * 0.62)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// #24196 — un texte posé à même la vidéo : contour fin (quatre ombres d'un demi-point) et ombre
/// portée douce, lisible sur une mire claire comme sur une scène sombre, sans pastille de verre.
struct CallTextOnMediaOutline: ViewModifier {
    func body(content: Content) -> some View {
        content
            .shadow(color: MeeshyColors.mediaBackdrop.opacity(0.85), radius: 0, x: 0.6, y: 0)
            .shadow(color: MeeshyColors.mediaBackdrop.opacity(0.85), radius: 0, x: -0.6, y: 0)
            .shadow(color: MeeshyColors.mediaBackdrop.opacity(0.85), radius: 0, x: 0, y: 0.6)
            .shadow(color: MeeshyColors.mediaBackdrop.opacity(0.85), radius: 0, x: 0, y: -0.6)
            .shadow(color: MeeshyColors.mediaBackdrop.opacity(0.5), radius: 3, x: 0, y: 1)
    }
}

private struct CallFloatingReactionView: View {
    let reaction: CallFloatingReaction
    let reduceMotion: Bool
    @State private var launched = false

    var body: some View {
        VStack(spacing: MeeshySpacing.xs) {
            Text(reaction.emoji.rawValue)
                .font(MeeshyFont.relative(MeeshyFont.largeTitleSize))
                .scaleEffect(launched && !reduceMotion ? 2.4 : 1.6, anchor: .bottom)
            Text(CallControlsCopy.reactionAuthor(reaction.author))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .truncationMode(.tail)
                .frame(maxWidth: 128)
                .modifier(CallTextOnMediaOutline())
        }
        .offset(y: launched && !reduceMotion ? -260 : 0)
        .opacity(launched ? 0 : 1)
        .onAppear {
            UIAccessibility.post(notification: .announcement, argument: CallControlsCopy.reactionAnnouncement(reaction))
            withAnimation(.easeOut(duration: 2.5)) { launched = true }
        }
    }
}

/// Les invitations qui sonnent, au-dessus de la pilule.
struct CallInviteStrip: View, Equatable {
    let invites: [CallPendingInvite]

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ForEach(invites) { invite in
                HStack(spacing: MeeshySpacing.xsPlus) {
                    MeeshyKnownIdentity(invite.userId) { ring in
                        LivePresence { MeeshyAvatar(name: invite.displayName, context: .typingIndicator, avatarURL: invite.avatar,
                                                    presenceState: PresenceManager.shared.knownPresenceState(for: invite.userId),
                                                    ring: ring) }
                    }
                    Text(invite.displayName)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .lineLimit(1)
                    Text(CallControlsCopy.ringing)
                        .font(.caption)
                        .foregroundColor(MeeshyColors.mediaChromeTertiary)
                }
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .callChromeGlass(in: Capsule())
                .accessibilityElement(children: .combine)
            }
        }
        // #8735 — une information, pas un contrôle : elle ne vole aucun
        // toucher à ce qui est dessous.
        .allowsHitTesting(false)
    }
}

/// Les amis acceptés qu'on peut encore faire sonner : ni moi, ni ceux déjà
/// dans l'appel, ni ceux qui sonnent déjà.
enum CallInviteCandidates {
    static func filter(_ friends: [FriendRequestUser], excluding ids: Set<String>) -> [FriendRequestUser] {
        friends.filter { !ids.contains($0.id) }
    }
}

struct CallAddPeopleSheet: View {
    let excludedIds: Set<String>
    let onInvite: (CallInvitedUser) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var friends: [FriendRequestUser] = []
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Group {
                let candidates = CallInviteCandidates.filter(friends, excluding: excludedIds)
                if loaded && candidates.isEmpty {
                    Text(CallControlsCopy.addPeopleEmpty)
                        .font(.body)
                        .foregroundStyle(Color.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List(candidates, id: \.id) { friend in
                        Button {
                            onInvite(CallInvitedUser(userId: friend.id, username: friend.username, displayName: friend.displayName, avatar: friend.avatar))
                            dismiss()
                        } label: {
                            HStack(spacing: MeeshySpacing.md) {
                                LivePresence { MeeshyAvatar(name: friend.displayName ?? friend.username, context: .userListItem, avatarURL: friend.avatar,
                                             presenceState: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt),
                                             ring: friend.avatarRing) }
                                Text(friend.displayName ?? friend.username)
                                    .font(.body)
                                Spacer()
                                Image(systemName: "phone.badge.plus")
                                    .foregroundStyle(MeeshyColors.indigo500)
                                    .accessibilityHidden(true)
                            }
                            .frame(minHeight: 44)
                        }
                    }
                }
            }
            .navigationTitle(CallControlsCopy.addPeopleTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CallControlsCopy.cancel) { dismiss() }
                }
            }
        }
        .task {
            await CallInviteFriendsLoader.load(show: { friends = $0 })
            loaded = true
        }
    }
}

/// Mes amis pour la feuille : le cache d'abord, puis la lecture commune quand il est périmé ou vide (#26653). Hors
/// ligne, ce que le cache a montré reste.
enum CallInviteFriendsLoader {
    static func load(
        reader: AcceptedFriendsReader = .shared,
        currentUserId: String? = AuthManager.shared.currentUser?.id,
        cached: @MainActor () async -> CacheResult<[FriendRequestUser]> = AcceptedFriendsReader.loadCache,
        show: @MainActor ([FriendRequestUser]) -> Void
    ) async {
        guard let currentUserId else { return }
        switch await cached() {
        case .fresh(let friends, _):
            show(friends)
            return
        case .stale(let friends, _):
            show(friends)
        case .expired, .empty:
            break
        }
        guard let served = try? await reader.friends(currentUserId: currentUserId) else { return }
        show(served)
    }
}
