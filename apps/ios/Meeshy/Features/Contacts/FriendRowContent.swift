import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - La ligne d'un ami, en valeurs (vue Amis v2, #22468)
//
// Ce que la ligne d'un ami montre, et ce que VoiceOver en dit, sans aucune vue : la flamme d'amitié, la ligne de
// détail, la place que l'orbite d'écoute demande autour de l'avatar. Un élément ne paraît que si sa donnée est servie ;
// rien n'est deviné. La ligne ne dit plus « En ligne » : le point vert le dit, et VoiceOver le lit.

/// La flamme d'amitié à côté du nom : la série de la conversation DIRECTE avec l'ami, tant qu'elle court. Même loi que la
/// flamme de l'en-tête de cette conversation (`HeaderFlameVisibility.hasRunningStreak`).
enum FriendRowFlame {
    /// Au-delà, la pastille dit « 999+ » ; VoiceOver dit le vrai nombre.
    static let cap = 999

    /// Les jours de série à montrer ; `nil` sans série en cours. L'instantané reçu est déjà relu au jour du lecteur
    /// (`ConversationEngagementStore.displayed`).
    static func days(_ snapshot: ConversationEngagementSnapshot?) -> Int? {
        guard let snapshot, HeaderFlameVisibility.hasRunningStreak(snapshot) else { return nil }
        return snapshot.streakDays
    }

    /// « Flamme de 12 jours ».
    static func spoken(days: Int) -> String {
        String(format: String(localized: "friends.row.flame.a11y", defaultValue: "Flamme de %@", bundle: .main),
               ConversationEngagementPill.streakDaysText(days))
    }
}

/// La ligne de détail, dans cet ordre et séparée par « · » : le cercle (glyphe et nom du niveau), la distance d'un Sang
/// qui la partage, puis « Vu il y a … » quand l'ami n'est pas en ligne.
enum FriendRowDetail {
    enum Part: Equatable {
        case circle(RelationLevel)
        case distance(BloodDistanceValue)
        case lastSeen(Date)
    }

    static func parts(
        circle: RelationLevel?,
        distance: BloodDistanceState?,
        presence: PresenceState,
        lastActiveAt: Date?,
        at now: Date
    ) -> [Part] {
        let level = AvatarCircleBadge.shownLevel(circle)
        var parts: [Part] = []
        if let level { parts.append(.circle(level)) }
        // La distance n'est servie qu'à un Sang : un lien redescendu ne la montre plus, même avant son échéance.
        if level == .blood, let shown = BloodDistanceDisplay.visible(distance, at: now) {
            parts.append(.distance(shown.distance))
        }
        if showsLastSeen(presence), let lastActiveAt {
            parts.append(.lastSeen(lastActiveAt))
        }
        return parts
    }

    /// « Vu il y a … » ne double pas le point vert : il ne se dit que lorsque l'ami n'est pas en ligne.
    static func showsLastSeen(_ presence: PresenceState) -> Bool {
        presence != .online
    }

    /// « Vu il y a 12 minutes ».
    static func lastSeenText(_ lastActiveAt: Date) -> String {
        String(format: String(localized: "contacts.list.last-seen", defaultValue: "Vu %@", bundle: .main),
               lastActiveAt.relativeTimeString.lowercased())
    }
}

/// Ce que VoiceOver dit de la ligne : son libellé, posé en bloc, remplace ce que ses éléments diraient. Il redit donc
/// tout ce que la ligne montre, et seulement cela : le nom, le pseudo, le cercle, la présence, la flamme, la distance,
/// la batterie et l'écoute.
enum FriendRowSpeech {
    static func label(
        name: String,
        username: String,
        presence: PresenceState,
        detail: [FriendRowDetail.Part],
        flameDays: Int?,
        battery: BatteryReaderState?,
        listening: AvatarListening?
    ) -> String {
        var said = [name, "@\(username)"]
        for case .circle(let level) in detail {
            said.append(AvatarCircleBadge.spoken(level))
        }
        said += presenceWords(presence, detail: detail)
        if let flameDays { said.append(FriendRowFlame.spoken(days: flameDays)) }
        for case .distance(let value) in detail {
            said.append(BloodDistanceWording.line(value))
        }
        if let battery { said.append(BatteryAnnouncementWording.spoken(battery)) }
        if let listening { said.append(listening.spoken) }
        return said.joined(separator: ", ")
    }

    /// « en ligne » ; « Absent » puis « Vu il y a … » ; « Vu il y a … » ; « hors ligne » quand rien n'est servi.
    private static func presenceWords(_ presence: PresenceState, detail: [FriendRowDetail.Part]) -> [String] {
        let lastSeen = detail.compactMap { part -> String? in
            if case .lastSeen(let date) = part { return FriendRowDetail.lastSeenText(date) }
            return nil
        }
        switch presence {
        case .online:
            return [String(localized: "contacts.list.online.lower", defaultValue: "en ligne", bundle: .main)]
        case .away, .idle:
            return [presence.localizedLabel] + lastSeen
        case .offline:
            return lastSeen.isEmpty
                ? [String(localized: "contacts.list.offline.lower", defaultValue: "hors ligne", bundle: .main)]
                : lastSeen
        }
    }
}

/// La place de la ligne autour de l'avatar : l'orbite d'écoute (`AvatarListeningOrbit`) déborde du cercle ; elle ne
/// chevauche ni le nom, ni le bord de l'écran, ni la ligne voisine.
enum FriendRowLayout {
    static let avatarContext: AvatarContext = .userListItem

    static var avatarSize: CGFloat { avatarContext.size }

    /// La loi des badges sur l'empreinte de l'avatar de la ligne : la batterie et l'orbite y lisent taille et place.
    static var badgeLayout: AvatarBadgeLayout { avatarContext.badgeLayout }

    /// Ce que l'orbite déborde de l'avatar : jusqu'au haut de ses lettres (la loi des badges le donne).
    static func orbitReach(avatarSize: CGFloat) -> CGFloat {
        AvatarBadgeLayout(footprint: avatarSize).orbitReach
    }

    /// L'écart entre l'avatar et le nom, le même avec ou sans écoute : le nom ne bouge pas quand l'orbite paraît.
    static func identityGap(avatarSize: CGFloat) -> CGFloat {
        max(MeeshySpacing.mdPlus, (orbitReach(avatarSize: avatarSize) + MeeshySpacing.xs).rounded(.up))
    }

    /// Le haut et le bas de la ligne : l'orbite ne mord pas sur la ligne voisine.
    static func verticalPadding(isListening: Bool, avatarSize: CGFloat) -> CGFloat {
        guard isListening else { return MeeshySpacing.md }
        return max(MeeshySpacing.md, (orbitReach(avatarSize: avatarSize) + MeeshySpacing.xxs).rounded(.up))
    }

    /// Le bord de la ligne, devant l'avatar : l'orbite y tient.
    static let leadingInset: CGFloat = MeeshySpacing.xl
}

// MARK: - La flamme d'amitié à tenir aujourd'hui (pastille du bouton Amis)

/// Une flamme d'amitié À TENIR : une série court dans la conversation directe avec un ami, et aucun geste ne l'a encore
/// entretenue aujourd'hui — le dernier geste crédité date d'hier. La donnée est servie (`viewerEngagement`, socket) ; la
/// règle se déduit de son jour, comme `ConversationEngagementSnapshot.forDay`.
enum FriendFlameToKeep {
    static func isToKeep(_ snapshot: ConversationEngagementSnapshot?, today: String) -> Bool {
        guard let snapshot, let day = snapshot.day, day != today else { return false }
        return snapshot.forDay(today).streakDays > 0
    }

    static func any(_ snapshots: [ConversationEngagementSnapshot?], today: String) -> Bool {
        snapshots.contains { isToKeep($0, today: today) }
    }
}

/// La flamme sans chiffre du bouton Amis : le duo en cours (#21604), ou, quand rien n'attend de réponse, une flamme
/// d'amitié à tenir aujourd'hui. Le chiffre rouge passe avant : sous lui, la flamme d'amitié ne se pose pas.
enum FriendsHeaderFlame {
    static func shows(_ attention: FriendsAttention, friendshipFlameToKeep: Bool) -> Bool {
        attention.play || keepsFriendshipFlame(attention, friendshipFlameToKeep: friendshipFlameToKeep)
    }

    /// La flamme dit une flamme d'amitié à tenir : rien n'attend de réponse, et une série est à entretenir aujourd'hui.
    static func keepsFriendshipFlame(_ attention: FriendsAttention, friendshipFlameToKeep: Bool) -> Bool {
        attention.count == 0 && friendshipFlameToKeep
    }
}
