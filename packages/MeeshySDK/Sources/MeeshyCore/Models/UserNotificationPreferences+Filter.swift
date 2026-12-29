import Foundation

/// Minimal, SDK-visible shape of the Focus filter snapshot. The real type
/// (`MeeshyFocusSnapshot`) lives in the app target because it's bound to an
/// iOS `SetFocusFilterIntent`; the SDK just needs to know which categories
/// are currently allowed.
public struct FocusFilterSnapshot: Sendable, Equatable {
    public var allowDirectMessages: Bool
    public var allowGroupMessages: Bool
    public var allowMentions: Bool
    public var allowReactions: Bool
    public var allowSocial: Bool
    public var allowCalls: Bool
    public var isActive: Bool

    public init(
        allowDirectMessages: Bool = true,
        allowGroupMessages: Bool = true,
        allowMentions: Bool = true,
        allowReactions: Bool = true,
        allowSocial: Bool = true,
        allowCalls: Bool = true,
        isActive: Bool = false
    ) {
        self.allowDirectMessages = allowDirectMessages
        self.allowGroupMessages = allowGroupMessages
        self.allowMentions = allowMentions
        self.allowReactions = allowReactions
        self.allowSocial = allowSocial
        self.allowCalls = allowCalls
        self.isActive = isActive
    }

    public static let permissive = FocusFilterSnapshot()

    /// Returns true if the Focus filter allows this notification type.
    /// When `isActive` is false the filter is a no-op and everything passes.
    public func allows(type: MeeshyNotificationType, isDirectConversation: Bool) -> Bool {
        guard isActive else { return true }

        switch type {
        case .newMessage, .legacyNewMessage, .voicemail, .messageReply, .reply,
             .messageEdited, .messageDeleted, .messagePinned, .messageForwarded:
            return isDirectConversation ? allowDirectMessages : allowGroupMessages

        case .userMentioned, .mention, .legacyMention:
            return allowMentions

        case .messageReaction, .reaction, .legacyMessageReaction,
             .storyReaction, .statusReaction, .commentLike, .postLike, .legacyPostLike:
            return allowReactions

        case .postComment, .legacyPostComment, .postRepost, .commentReply, .legacyStoryReply:
            return allowSocial

        case .missedCall, .legacyCallMissed, .incomingCall, .incomingCallAlert, .callEnded, .callDeclined, .legacyCallIncoming:
            return allowCalls

        default:
            // Contacts, communities, system, achievements: always allowed while
            // a Focus filter is active — those are rare and worth surfacing.
            return true
        }
    }
}

/// Client-side filtering rules for notifications based on the user's
/// `UserNotificationPreferences`. The gateway also applies these filters before
/// sending pushes, but we double-check locally so:
///   1. Toggling a preference off is immediate — no wait for backend sync.
///   2. DND windows honour the device clock (user's local timezone).
///   3. The active iOS Focus filter (if any) can further restrict.
///
/// **La bannière IN-APP n'obéit pas à cette règle** — elle a la sienne,
/// `allowsInAppBanner(type:)`. Ne pas rétablir l'amalgame : voir son
/// doc-comment pour la raison.
public extension UserNotificationPreferences {
    /// Returns `true` when an incoming notification of this type should surface
    /// as a BACKGROUND alert (push banner, sound, lock screen).
    func allowsNotification(
        type: MeeshyNotificationType,
        isDirectConversation: Bool = false,
        focus: FocusFilterSnapshot = .permissive,
        now: Date = Date()
    ) -> Bool {
        guard pushEnabled else { return false }
        if isInDoNotDisturbWindow(now: now) { return false }
        guard isTypeEnabled(type) else { return false }
        guard focus.allows(type: type, isDirectConversation: isDirectConversation) else { return false }
        return true
    }

    /// Returns `true` when an incoming notification of this type should surface
    /// as an IN-APP banner — l'utilisateur a l'application SOUS LES YEUX.
    ///
    /// Volontairement plus permissif que `allowsNotification` : seuls les
    /// interrupteurs PAR TYPE s'appliquent. Sont écartés —
    ///
    /// * `pushEnabled` — gouverne les notifications PUSH. Couper les push, c'est
    ///   demander à ne pas être interrompu quand on n'est PAS dans l'app ; ce
    ///   n'est pas demander à devenir aveugle dedans.
    /// * la fenêtre « Ne pas déranger » et le Focus iOS — même raison, portée à
    ///   son terme : on ne dérange pas quelqu'un en lui montrant ce qu'il est
    ///   venu regarder. Ces deux filtres protègent l'attention de l'utilisateur
    ///   ABSENT ; ici il est présent.
    ///
    /// Les interrupteurs par type restent honorés : ce sont eux, et eux seuls,
    /// que l'écran Réglages ▸ Notifications promet à l'utilisateur de faire
    /// respecter à l'intérieur de l'app. Les retirer aussi ferait de ces
    /// bascules des contrôles sans effet.
    ///
    /// L'appelant garde deux exceptions, qu'aucune préférence ne porte : la
    /// conversation OUVERTE ne se signale jamais — son contenu est déjà à
    /// l'écran — et la conversation PROTÉGÉE (code, Kernel) non plus, directe
    /// ou de groupe (#26802, `NotificationToastManager.handleNewNotification`).
    func allowsInAppBanner(type: MeeshyNotificationType) -> Bool {
        isTypeEnabled(type)
    }

    /// Pure predicate for the per-type toggles.
    func isTypeEnabled(_ type: MeeshyNotificationType) -> Bool {
        switch type {
        case .newMessage, .legacyNewMessage:
            return newMessageEnabled
        case .voicemail:
            return voicemailEnabled
        case .messageReply, .reply:
            return replyEnabled
        case .messageEdited, .messageDeleted, .messagePinned, .messageForwarded:
            return newMessageEnabled
        case .missedCall, .legacyCallMissed, .callEnded, .callDeclined:
            return missedCallEnabled
        case .incomingCall, .incomingCallAlert, .legacyCallIncoming:
            return callsEnabled
        case .userMentioned, .mention, .legacyMention:
            return mentionEnabled
        case .messageReaction, .reaction, .legacyMessageReaction:
            return reactionEnabled
        case .contactRequest, .friendRequest, .legacyFriendRequest:
            return contactRequestEnabled
        case .contactAccepted, .friendAccepted, .legacyFriendAccepted, .contactJoined, .relationAcquaintance:
            return contactRequestEnabled
        case .contactRecentlyActive:
            return contactActivityEnabled
        case .deviceBattery, .deviceBatteryAsk:
            return receivesDeviceBattery
        case .deviceUnreachable:
            return receivesDeviceUnreachable
        case .bloodProximity:
            return receivesBloodProximity
        case .gameDuoInvited, .gameDuoAccepted, .gameLeagueResult, .gameSeasonStep, .gameMissionWindow, .gameFlameEvening:
            return gameEnabled
        case .newConversation, .newConversationDirect, .newConversationGroup,
             .addedToConversation, .removedFromConversation:
            return conversationEnabled
        case .communityInvite, .legacyGroupInvite:
            return groupInviteEnabled
        case .memberJoined:
            return memberJoinedEnabled
        case .memberLeft, .memberRemoved, .memberPromoted, .memberDemoted, .memberRoleChanged,
             .communityJoined, .communityLeft, .legacyGroupJoined, .legacyGroupLeft:
            return memberLeftEnabled
        case .postLike, .legacyPostLike:
            return postLikeEnabled
        case .postComment, .legacyPostComment:
            return postCommentEnabled
        case .postRepost:
            return postRepostEnabled
        case .storyReaction, .statusReaction, .legacyStoryReply:
            return storyReactionEnabled
        case .commentReply:
            return commentReplyEnabled
        case .commentLike, .commentReaction:
            return commentLikeEnabled
        case .storyNewComment, .friendStoryComment, .storyThreadReply:
            return postCommentEnabled
        case .friendNewPost, .friendNewStory, .friendNewMood,
             .friendContentReaction, .friendContentShare, .friendContentRepost, .friendContentQuote:
            return friendContentEnabled
        case .securityAlert, .loginNewDevice, .legacySystemAlert, .passwordChanged,
             .twoFactorEnabled, .twoFactorDisabled, .system, .maintenance, .updateAvailable:
            return systemEnabled
        case .translationCompleted, .translationReady, .legacyTranslationReady,
             .transcriptionCompleted, .voiceCloneReady:
            return true  // power-user features: no toggle yet, always allow
        case .achievementUnlocked, .legacyAchievementUnlocked, .streakMilestone, .levelUp, .badgeEarned,
             .legacyStatusUpdate, .legacyAffiliateSignup:
            return true
        case .reportResolved:
            return true  // art. 16 DSA : le déclarant apprend TOUJOURS l'issue de son signalement
        case .contentRemoved:
            return true  // art. 17 DSA : l'auteur reçoit TOUJOURS l'exposé des motifs d'un retrait
        case .wellnessCheck, .inactivityAlert:
            return true  // signaux de sécurité (#18738) : le délai et le partage par personne les règlent, aucun type
        }
    }

    /// True when `now` falls inside the configured DND window. The window wraps
    /// midnight correctly (22:00 → 08:00 is two disjoint intervals per day).
    /// Returns false if `dndEnabled` is off or the day is not in `dndDays` (or
    /// `dndDays` is empty, meaning "every day").
    func isInDoNotDisturbWindow(now: Date = Date()) -> Bool {
        guard dndEnabled else { return false }

        let calendar = Calendar.current
        guard let start = parseTime(dndStartTime, on: now, calendar: calendar),
              let end = parseTime(dndEndTime, on: now, calendar: calendar) else {
            return false
        }

        // Après minuit, on est encore dans la nuit COMMENCÉE la veille : c'est ce jour-là que la personne a choisi
        // (même règle que `isWithinDnd`, packages/shared/utils/notification-dnd.ts, #26126).
        let inMorningTail = start > end && now < end
        let windowStart = inMorningTail ? calendar.date(byAdding: .day, value: -1, to: now) ?? now : now
        if !dndDays.isEmpty,
           let startDay = DndDay.fromCalendarWeekday(calendar.component(.weekday, from: windowStart)),
           !dndDays.contains(startDay) {
            return false
        }

        if start <= end {
            return now >= start && now < end
        } else {
            // Window crosses midnight. Split into [start..endOfDay) ∪ [startOfDay..end).
            return now >= start || now < end
        }
    }

    private func parseTime(_ hhmm: String, on reference: Date, calendar: Calendar) -> Date? {
        let components = hhmm.split(separator: ":")
        guard components.count == 2,
              let hour = Int(components[0]),
              let minute = Int(components[1]) else { return nil }
        return calendar.date(
            bySettingHour: hour, minute: minute, second: 0, of: reference
        )
    }
}
