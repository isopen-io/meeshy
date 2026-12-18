import Foundation

// MARK: - Notification Preferences

public struct UserNotificationPreferences: Codable, Equatable, Sendable {
    public var pushEnabled: Bool
    public var emailEnabled: Bool
    public var soundEnabled: Bool
    public var vibrationEnabled: Bool
    public var newMessageEnabled: Bool
    public var missedCallEnabled: Bool
    /// Sonnerie des appels entrants (pushes VoIP/ring). Catégorie dédiée côté
    /// gateway (GW6) : ni `pushEnabled:false` ni le DND ne coupent les appels —
    /// seul ce toggle le fait.
    public var callsEnabled: Bool
    public var voicemailEnabled: Bool
    public var systemEnabled: Bool
    public var conversationEnabled: Bool
    public var replyEnabled: Bool
    public var mentionEnabled: Bool
    public var reactionEnabled: Bool
    public var contactRequestEnabled: Bool
    public var groupInviteEnabled: Bool
    public var memberJoinedEnabled: Bool
    public var memberLeftEnabled: Bool
    public var postLikeEnabled: Bool
    public var postCommentEnabled: Bool
    public var postRepostEnabled: Bool
    public var storyReactionEnabled: Bool
    public var commentReplyEnabled: Bool
    public var commentLikeEnabled: Bool
    public var friendContentEnabled: Bool
    /// « Quand un contact revient sur Meeshy » (`contact_recently_active`,
    /// #8285). Activé par défaut.
    public var contactActivityEnabled: Bool
    /// « Notifications du jeu » (`game_duo_invited`, `game_duo_accepted`, `game_league_result`,
    /// `game_season_step`, #9490) : au plus deux par jour, hors hauts faits et Alliance (#17368). Activé par défaut ; ABSENT = reçu.
    public var gameEnabled: Bool
    /// « Recevoir des Bring » (`notification.bringEnabled`, #14441, #16609) tel
    /// que le serveur l'a servi ou que l'utilisateur l'a choisi ; `nil` = jamais
    /// appris. Absent du corps envoyé tant qu'il est `nil` : la passerelle garde
    /// alors la valeur qu'elle a (`keptWhenUnnamed`), et un cache relu d'avant le
    /// champ ne rallume pas un refus posé ailleurs. L'écran lit `receivesBrings`.
    public var bringEnabled: Bool?
    public var receivesBrings: Bool {
        get { bringEnabled ?? true }
        set { bringEnabled = newValue }
    }
    /// « Recevoir le talkie » (`notification.talkieEnabled`, #14407, #20707) — la porte `talkieGate` refuse la voix
    /// de mes Proches quand il est `false` (un Sang qui a donné l'accord du palier passe encore, #20361). `nil` = jamais
    /// appris, absent du corps envoyé (même règle que `bringEnabled`). L'écran lit `receivesTalkie`.
    public var talkieEnabled: Bool?
    public var receivesTalkie: Bool {
        get { talkieEnabled ?? true }
        set { talkieEnabled = newValue }
    }
    /// « Recevoir les invitations « ensemble » » (`notification.togetherEnabled`, #17023, #17988) — `togetherReception`
    /// refuse les invitations à regarder ou écouter ensemble quand il est `false`. `nil` = jamais appris, absent du corps
    /// envoyé (même règle que `bringEnabled`). L'écran lit `receivesTogether`.
    public var togetherEnabled: Bool?
    public var receivesTogether: Bool {
        get { togetherEnabled ?? true }
        set { togetherEnabled = newValue }
    }
    /// « Batterie de mes proches » (`notification.deviceBatteryEnabled`, #14147) — le push `device_battery`.
    /// `nil` = jamais appris, absent du corps envoyé (même règle que `bringEnabled`). L'écran lit
    /// `receivesDeviceBattery`. Ne coupe que le PUSH : la SyncPill et l'icône d'état suivent le mode de chaque
    /// conversation.
    public var deviceBatteryEnabled: Bool?
    public var receivesDeviceBattery: Bool {
        get { deviceBatteryEnabled ?? true }
        set { deviceBatteryEnabled = newValue }
    }
    /// « Téléphone injoignable de mes Proches » (`notification.deviceUnreachableEnabled`, #18737) — le push
    /// `device_unreachable`. `nil` = jamais appris, absent du corps envoyé (même règle que `bringEnabled`). L'écran
    /// lit `receivesDeviceUnreachable`. Ne coupe que le PUSH : la SyncPill et l'icône d'état restent.
    public var deviceUnreachableEnabled: Bool?
    public var receivesDeviceUnreachable: Bool {
        get { deviceUnreachableEnabled ?? true }
        set { deviceUnreachableEnabled = newValue }
    }
    /// « Quand un Sang s'approche » (`notification.bloodProximityEnabled`, #20540) — le push `blood_proximity`.
    /// `nil` = jamais appris, absent du corps envoyé (même règle que `bringEnabled`). L'écran lit
    /// `receivesBloodProximity`.
    public var bloodProximityEnabled: Bool?
    public var receivesBloodProximity: Bool {
        get { bloodProximityEnabled ?? true }
        set { bloodProximityEnabled = newValue }
    }
    public var dndEnabled: Bool
    public var dndStartTime: String
    public var dndEndTime: String
    public var dndDays: [DndDay]
    /// Offset UTC du device en minutes, estampillé à chaque écriture par
    /// `UserPreferencesManager.updateNotification` : le gateway évalue la
    /// fenêtre DND dans l'heure LOCALE de l'utilisateur (`isWithinDnd`,
    /// packages/shared). 0 = comportement UTC historique.
    public var dndUtcOffsetMinutes: Int
    public var showPreview: Bool
    public var showSenderName: Bool
    public var groupNotifications: Bool
    public var notificationBadgeEnabled: Bool
    public var extras: [String: CodableValue]

    public static let defaults = UserNotificationPreferences(
        pushEnabled: true, emailEnabled: true, soundEnabled: true, vibrationEnabled: true,
        newMessageEnabled: true, missedCallEnabled: true, callsEnabled: true, voicemailEnabled: true, systemEnabled: true,
        conversationEnabled: true, replyEnabled: true, mentionEnabled: true, reactionEnabled: true,
        contactRequestEnabled: true, groupInviteEnabled: true, memberJoinedEnabled: true, memberLeftEnabled: true,
        postLikeEnabled: true, postCommentEnabled: true, postRepostEnabled: true, storyReactionEnabled: true,
        commentReplyEnabled: true, commentLikeEnabled: true, friendContentEnabled: true,
        contactActivityEnabled: true, gameEnabled: true,
        dndEnabled: false, dndStartTime: "22:00", dndEndTime: "08:00", dndDays: [], dndUtcOffsetMinutes: 0,
        showPreview: true, showSenderName: true, groupNotifications: true, notificationBadgeEnabled: true,
        extras: [:]
    )

    public init(
        pushEnabled: Bool = true, emailEnabled: Bool = true, soundEnabled: Bool = true, vibrationEnabled: Bool = true,
        newMessageEnabled: Bool = true, missedCallEnabled: Bool = true, callsEnabled: Bool = true, voicemailEnabled: Bool = true,
        systemEnabled: Bool = true, conversationEnabled: Bool = true, replyEnabled: Bool = true,
        mentionEnabled: Bool = true, reactionEnabled: Bool = true, contactRequestEnabled: Bool = true,
        groupInviteEnabled: Bool = true, memberJoinedEnabled: Bool = true, memberLeftEnabled: Bool = true,
        postLikeEnabled: Bool = true, postCommentEnabled: Bool = true, postRepostEnabled: Bool = true,
        storyReactionEnabled: Bool = true, commentReplyEnabled: Bool = true, commentLikeEnabled: Bool = true,
        friendContentEnabled: Bool = true, contactActivityEnabled: Bool = true, gameEnabled: Bool = true,
        bringEnabled: Bool? = nil, talkieEnabled: Bool? = nil, togetherEnabled: Bool? = nil, deviceBatteryEnabled: Bool? = nil, deviceUnreachableEnabled: Bool? = nil, bloodProximityEnabled: Bool? = nil, dndEnabled: Bool = false, dndStartTime: String = "22:00", dndEndTime: String = "08:00", dndDays: [DndDay] = [],
        dndUtcOffsetMinutes: Int = 0,
        showPreview: Bool = true, showSenderName: Bool = true, groupNotifications: Bool = true,
        notificationBadgeEnabled: Bool = true, extras: [String: CodableValue] = [:]
    ) {
        self.pushEnabled = pushEnabled; self.emailEnabled = emailEnabled
        self.soundEnabled = soundEnabled; self.vibrationEnabled = vibrationEnabled
        self.newMessageEnabled = newMessageEnabled; self.missedCallEnabled = missedCallEnabled
        self.callsEnabled = callsEnabled
        self.voicemailEnabled = voicemailEnabled; self.systemEnabled = systemEnabled
        self.conversationEnabled = conversationEnabled; self.replyEnabled = replyEnabled
        self.mentionEnabled = mentionEnabled; self.reactionEnabled = reactionEnabled
        self.contactRequestEnabled = contactRequestEnabled; self.groupInviteEnabled = groupInviteEnabled
        self.memberJoinedEnabled = memberJoinedEnabled; self.memberLeftEnabled = memberLeftEnabled
        self.postLikeEnabled = postLikeEnabled; self.postCommentEnabled = postCommentEnabled
        self.postRepostEnabled = postRepostEnabled; self.storyReactionEnabled = storyReactionEnabled
        self.commentReplyEnabled = commentReplyEnabled; self.commentLikeEnabled = commentLikeEnabled
        self.friendContentEnabled = friendContentEnabled
        self.contactActivityEnabled = contactActivityEnabled
        self.gameEnabled = gameEnabled
        self.bringEnabled = bringEnabled
        self.talkieEnabled = talkieEnabled
        self.togetherEnabled = togetherEnabled
        self.deviceBatteryEnabled = deviceBatteryEnabled
        self.deviceUnreachableEnabled = deviceUnreachableEnabled
        self.bloodProximityEnabled = bloodProximityEnabled
        self.dndEnabled = dndEnabled; self.dndStartTime = dndStartTime; self.dndEndTime = dndEndTime
        self.dndUtcOffsetMinutes = dndUtcOffsetMinutes
        self.dndDays = dndDays; self.showPreview = showPreview; self.showSenderName = showSenderName
        self.groupNotifications = groupNotifications; self.notificationBadgeEnabled = notificationBadgeEnabled
        self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case pushEnabled, emailEnabled, soundEnabled, vibrationEnabled
        case newMessageEnabled, missedCallEnabled, callsEnabled, voicemailEnabled, systemEnabled
        case conversationEnabled, replyEnabled, mentionEnabled, reactionEnabled
        case contactRequestEnabled, groupInviteEnabled, memberJoinedEnabled, memberLeftEnabled
        case postLikeEnabled, postCommentEnabled, postRepostEnabled, storyReactionEnabled
        case commentReplyEnabled, commentLikeEnabled, friendContentEnabled, contactActivityEnabled, gameEnabled
        case bringEnabled, talkieEnabled, togetherEnabled, deviceBatteryEnabled, deviceUnreachableEnabled, bloodProximityEnabled
        case dndEnabled, dndStartTime, dndEndTime, dndDays, dndUtcOffsetMinutes
        case showPreview, showSenderName, groupNotifications, notificationBadgeEnabled
        case extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pushEnabled = try c.decodeIfPresent(Bool.self, forKey: .pushEnabled) ?? Self.defaults.pushEnabled
        emailEnabled = try c.decodeIfPresent(Bool.self, forKey: .emailEnabled) ?? Self.defaults.emailEnabled
        soundEnabled = try c.decodeIfPresent(Bool.self, forKey: .soundEnabled) ?? Self.defaults.soundEnabled
        vibrationEnabled = try c.decodeIfPresent(Bool.self, forKey: .vibrationEnabled) ?? Self.defaults.vibrationEnabled
        newMessageEnabled = try c.decodeIfPresent(Bool.self, forKey: .newMessageEnabled) ?? Self.defaults.newMessageEnabled
        missedCallEnabled = try c.decodeIfPresent(Bool.self, forKey: .missedCallEnabled) ?? Self.defaults.missedCallEnabled
        callsEnabled = try c.decodeIfPresent(Bool.self, forKey: .callsEnabled) ?? Self.defaults.callsEnabled
        voicemailEnabled = try c.decodeIfPresent(Bool.self, forKey: .voicemailEnabled) ?? Self.defaults.voicemailEnabled
        systemEnabled = try c.decodeIfPresent(Bool.self, forKey: .systemEnabled) ?? Self.defaults.systemEnabled
        conversationEnabled = try c.decodeIfPresent(Bool.self, forKey: .conversationEnabled) ?? Self.defaults.conversationEnabled
        replyEnabled = try c.decodeIfPresent(Bool.self, forKey: .replyEnabled) ?? Self.defaults.replyEnabled
        mentionEnabled = try c.decodeIfPresent(Bool.self, forKey: .mentionEnabled) ?? Self.defaults.mentionEnabled
        reactionEnabled = try c.decodeIfPresent(Bool.self, forKey: .reactionEnabled) ?? Self.defaults.reactionEnabled
        contactRequestEnabled = try c.decodeIfPresent(Bool.self, forKey: .contactRequestEnabled) ?? Self.defaults.contactRequestEnabled
        groupInviteEnabled = try c.decodeIfPresent(Bool.self, forKey: .groupInviteEnabled) ?? Self.defaults.groupInviteEnabled
        memberJoinedEnabled = try c.decodeIfPresent(Bool.self, forKey: .memberJoinedEnabled) ?? Self.defaults.memberJoinedEnabled
        memberLeftEnabled = try c.decodeIfPresent(Bool.self, forKey: .memberLeftEnabled) ?? Self.defaults.memberLeftEnabled
        postLikeEnabled = try c.decodeIfPresent(Bool.self, forKey: .postLikeEnabled) ?? Self.defaults.postLikeEnabled
        postCommentEnabled = try c.decodeIfPresent(Bool.self, forKey: .postCommentEnabled) ?? Self.defaults.postCommentEnabled
        postRepostEnabled = try c.decodeIfPresent(Bool.self, forKey: .postRepostEnabled) ?? Self.defaults.postRepostEnabled
        storyReactionEnabled = try c.decodeIfPresent(Bool.self, forKey: .storyReactionEnabled) ?? Self.defaults.storyReactionEnabled
        commentReplyEnabled = try c.decodeIfPresent(Bool.self, forKey: .commentReplyEnabled) ?? Self.defaults.commentReplyEnabled
        commentLikeEnabled = try c.decodeIfPresent(Bool.self, forKey: .commentLikeEnabled) ?? Self.defaults.commentLikeEnabled
        friendContentEnabled = try c.decodeIfPresent(Bool.self, forKey: .friendContentEnabled) ?? Self.defaults.friendContentEnabled
        contactActivityEnabled = try c.decodeIfPresent(Bool.self, forKey: .contactActivityEnabled) ?? Self.defaults.contactActivityEnabled
        gameEnabled = try c.decodeIfPresent(Bool.self, forKey: .gameEnabled) ?? Self.defaults.gameEnabled
        bringEnabled = try c.decodeIfPresent(Bool.self, forKey: .bringEnabled)
        talkieEnabled = try c.decodeIfPresent(Bool.self, forKey: .talkieEnabled)
        togetherEnabled = try c.decodeIfPresent(Bool.self, forKey: .togetherEnabled)
        deviceBatteryEnabled = try c.decodeIfPresent(Bool.self, forKey: .deviceBatteryEnabled)
        deviceUnreachableEnabled = try c.decodeIfPresent(Bool.self, forKey: .deviceUnreachableEnabled)
        bloodProximityEnabled = try c.decodeIfPresent(Bool.self, forKey: .bloodProximityEnabled)
        dndEnabled = try c.decodeIfPresent(Bool.self, forKey: .dndEnabled) ?? Self.defaults.dndEnabled
        dndStartTime = try c.decodeIfPresent(String.self, forKey: .dndStartTime) ?? Self.defaults.dndStartTime
        dndEndTime = try c.decodeIfPresent(String.self, forKey: .dndEndTime) ?? Self.defaults.dndEndTime
        dndDays = try c.decodeIfPresent([DndDay].self, forKey: .dndDays) ?? Self.defaults.dndDays
        dndUtcOffsetMinutes = try c.decodeIfPresent(Int.self, forKey: .dndUtcOffsetMinutes) ?? Self.defaults.dndUtcOffsetMinutes
        showPreview = try c.decodeIfPresent(Bool.self, forKey: .showPreview) ?? Self.defaults.showPreview
        showSenderName = try c.decodeIfPresent(Bool.self, forKey: .showSenderName) ?? Self.defaults.showSenderName
        groupNotifications = try c.decodeIfPresent(Bool.self, forKey: .groupNotifications) ?? Self.defaults.groupNotifications
        notificationBadgeEnabled = try c.decodeIfPresent(Bool.self, forKey: .notificationBadgeEnabled) ?? Self.defaults.notificationBadgeEnabled
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}
