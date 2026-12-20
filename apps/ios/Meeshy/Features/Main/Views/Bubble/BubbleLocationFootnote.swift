import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La loi

/// **Ce que dit le pied d'une carte de position dans le fil** (#25010) : quand la position montrée a été relevée,
/// en heure courte, et, tant qu'un partage en direct court, combien de temps il reste.
struct BubbleLocationFootnote: Equatable {
    /// L'heure du relevé montré ; nil pour ma propre carte en direct, dont je suis la source à l'instant.
    let updatedAt: Date?
    /// Les minutes restantes, arrondies à la minute supérieure ; nil hors d'un partage qui court.
    let remainingMinutes: Int?
    let isEnded: Bool

    /// `phase` nil : une position fixe, relevée à l'envoi du message.
    static func of(phase: BubbleLiveLocationPhase?, sentAt: Date, now: Date) -> BubbleLocationFootnote {
        guard let phase else { return BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: nil, isEnded: false) }
        switch phase {
        case .live(let until, let updatedAt):
            return BubbleLocationFootnote(updatedAt: updatedAt.map { min($0, now) },
                                          remainingMinutes: remainingMinutes(until: until, now: now), isEnded: false)
        case .waiting(let until):
            return BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: remainingMinutes(until: until, now: now),
                                          isEnded: false)
        case .ended:
            return BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: nil, isEnded: true)
        }
    }

    static func remainingMinutes(until: Date, now: Date) -> Int {
        max(1, Int((until.timeIntervalSince(now) / 60).rounded(.up)))
    }

    func text(locale: Locale = .current) -> String {
        let head = updatedAt.map { BubbleLocationFootnoteCopy.updated(at: $0, locale: locale) }
            ?? BubbleLocationFootnoteCopy.live
        let tail: String? = isEnded
            ? BubbleLocationFootnoteCopy.ended
            : remainingMinutes.map { BubbleLocationFootnoteCopy.remaining(minutes: $0, locale: locale) }
        return [head, tail].compactMap { $0 }.joined(separator: " · ")
    }
}

// MARK: - Les mots

enum BubbleLocationFootnoteCopy {
    static func updated(at date: Date, locale: Locale) -> String {
        String(format: String(localized: "location.live.peers.updated", defaultValue: "Mise à jour %@", bundle: .main),
               date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale)))
    }

    static func remaining(minutes: Int, locale: Locale) -> String {
        String(format: String(localized: "location.card.remaining", defaultValue: "encore %@", bundle: .main),
               duration(minutes: minutes, locale: locale))
    }

    static func duration(minutes: Int, locale: Locale) -> String {
        let formatter = DateComponentsFormatter()
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        formatter.calendar = calendar
        formatter.allowedUnits = minutes >= 60 ? [.hour, .minute] : [.minute]
        formatter.unitsStyle = .abbreviated
        return formatter.string(from: TimeInterval(minutes * 60)) ?? "\(minutes) min"
    }

    static var live: String {
        String(localized: "location.card.live", defaultValue: "En direct", bundle: .main)
    }

    static var ended: String {
        String(localized: "location.card.ended", defaultValue: "Partage terminé", bundle: .main)
    }
}

// MARK: - Le visage de l'épingle

/// L'anneau de story de l'expéditeur d'une carte de position. Le fil le pose sur les seules cellules qui portent un
/// lieu, y compris les miennes, dont la bulle ne montre pas d'anneau.
private struct LocationPinStoryRingKey: EnvironmentKey {
    static let defaultValue: StoryRingState = .none
}

extension EnvironmentValues {
    var locationPinStoryRing: StoryRingState {
        get { self[LocationPinStoryRingKey.self] }
        set { self[LocationPinStoryRingKey.self] = newValue }
    }
}

/// Qui a posé le lieu : son visage remplace l'épingle d'accent sur la carte.
struct BubbleLocationSender: Equatable {
    let userId: String
    let name: String
    let avatarURL: String?
    let accentColor: String
    let ring: ServedProfileDecorItem?
    /// La présence SERVIE de l'expéditeur, la même que l'avatar de la bulle ; nil pour moi, ou absente ⇒ aucun point.
    let presence: PresenceState?

    /// Mes propres messages portent mon nom et mon avatar ; à défaut, ceux du compte connecté.
    static func of(_ message: MeeshyMessage, name: String?, fallbackColor: String, presence: PresenceState?,
                   me: MeeshyUser? = AuthManager.shared.currentUser) -> BubbleLocationSender {
        let mine = message.isMe ? me : nil
        let resolvedName = name ?? message.senderName ?? mine?.displayName ?? mine?.username ?? "?"
        return BubbleLocationSender(userId: message.senderId, name: resolvedName,
                                    avatarURL: message.senderAvatarURL ?? mine?.avatar,
                                    accentColor: message.senderColor ?? fallbackColor, ring: message.senderRing,
                                    presence: message.isMe ? nil : presence)
    }
}

/// L'avatar de l'expéditeur, son anneau de story et sa décoration, posé sur une pointe qui désigne le lieu.
struct BubbleLocationSenderPin: View {
    static let diameter: CGFloat = 34

    let sender: BubbleLocationSender
    @Environment(\.locationPinStoryRing) private var storyRing

    var body: some View {
        VStack(spacing: 0) {
            MeeshyAvatar(name: sender.name, context: .custom(Self.diameter), accentColor: sender.accentColor,
                         avatarURL: sender.avatarURL, storyState: storyRing, presenceState: sender.presence,
                         ring: sender.ring, circleUserId: sender.userId)
                .shadow(color: Color(hex: sender.accentColor).opacity(0.35), radius: 4, y: 2)
            BubbleLocationPinTip()
                .fill(Color(hex: sender.accentColor))
                .frame(width: 10, height: 7)
                .offset(y: -1)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// La pointe sous l'avatar : un triangle tourné vers le bas, dont le sommet désigne le lieu.
nonisolated private struct BubbleLocationPinTip: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
            path.closeSubpath()
        }
    }
}

// MARK: - Le pied

/// Le pied d'une carte de position, posé DANS la carte : l'état, l'heure du relevé, le temps restant, et pour ma
/// carte en direct, l'arrêt.
struct BubbleLocationFooter: View {
    let phase: BubbleLiveLocationPhase?
    let footnote: BubbleLocationFootnote
    let onStop: (() -> Void)?

    private var dotColor: Color? {
        switch phase {
        case .live?: return MeeshyColors.success
        case .waiting?: return MeeshyColors.warning
        case .ended?: return Color.secondary
        case nil: return nil
        }
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            if let dotColor {
                Circle()
                    .fill(dotColor)
                    .frame(width: 8, height: 8)
                    .accessibilityHidden(true)
            }
            Text(footnote.text())
                .meeshyScaledFont(MeeshyFont.captionSize)
                .foregroundStyle(Color.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("location.card.footnote")
            if let onStop {
                Button(LiveLocationShareCopy.stop, action: onStop)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .buttonStyle(.plain)
                    .accessibilityHint(LiveLocationShareCopy.stopHint)
                    .accessibilityIdentifier("location.live.card.stop")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(phase == nil ? "location.card" : "location.live.card")
    }
}
