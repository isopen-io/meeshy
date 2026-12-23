import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La loi

/// **Ce que dit le pied d'une carte de position dans le fil** (#25086) : il ne vit que là où vivent les actions du
/// partage. Ma carte en direct dit le temps qu'il reste, à côté d'« Arrêter » ; un partage terminé dit quand il a pris
/// fin. Une position fixe et le partage d'un autre qui court n'ont pas de pied : la ligne sous le titre dit déjà depuis
/// quand, et l'heure du relevé n'y était qu'une redite.
enum BubbleLocationFootnote: Equatable {
    case remaining(minutes: Int)
    /// L'échéance du partage, passée.
    case endedAt(Date)
    /// Mon partage arrêté avant son échéance : le message ne porte pas l'heure de l'arrêt.
    case ended

    /// `phase` nil : une position fixe. `endsAt` : l'échéance que le message annonce.
    static func of(phase: BubbleLiveLocationPhase?, isMe: Bool, endsAt: Date, now: Date) -> BubbleLocationFootnote? {
        switch phase {
        case nil:
            return nil
        case .live(let until, _)?, .waiting(let until)?:
            return isMe ? .remaining(minutes: remainingMinutes(until: until, now: now)) : nil
        case .ended?:
            return endsAt <= now ? .endedAt(endsAt) : .ended
        }
    }

    static func remainingMinutes(until: Date, now: Date) -> Int {
        max(1, Int((until.timeIntervalSince(now) / 60).rounded(.up)))
    }

    var isRunning: Bool {
        if case .remaining = self { return true }
        return false
    }

    func text(now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        switch self {
        case .remaining(let minutes):
            return BubbleLocationFootnoteCopy.remaining(minutes: minutes, locale: locale)
        case .endedAt(let date):
            return BubbleLocationFootnoteCopy.ended(at: LocationDayTime.text(date, now: now, calendar: calendar,
                                                                              locale: locale))
        case .ended:
            return BubbleLocationFootnoteCopy.ended
        }
    }
}

// MARK: - Les mots

enum BubbleLocationFootnoteCopy {
    static func ended(at when: String) -> String {
        String(format: String(localized: "location.card.endedAt", defaultValue: "Fin du partage %@", bundle: .main),
               when)
    }

    static func remaining(minutes: Int, locale: Locale) -> String {
        String(format: String(localized: "location.card.remaining", defaultValue: "encore %@", bundle: .main),
               duration(minutes: minutes, locale: locale))
    }

    static func duration(minutes: Int, locale: Locale) -> String {
        MediaFormat.duration(TimeInterval(minutes * 60), style: .approximateAbbreviated, locale: locale)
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

    /// Mes propres messages portent mon nom et mon avatar ; à défaut, ceux du compte connecté.
    static func of(_ message: MeeshyMessage, name: String?, fallbackColor: String,
                   me: MeeshyUser? = AuthManager.shared.currentUser) -> BubbleLocationSender {
        let mine = message.isMe ? me : nil
        let resolvedName = name ?? message.senderName ?? mine?.displayName ?? mine?.username ?? "?"
        return BubbleLocationSender(userId: message.senderId, name: resolvedName,
                                    avatarURL: message.senderAvatarURL ?? mine?.avatar,
                                    accentColor: message.senderColor ?? fallbackColor, ring: message.senderRing)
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
                         avatarURL: sender.avatarURL, storyState: storyRing, ring: sender.ring,
                         circleUserId: sender.userId)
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

/// Le pied d'une carte de position, posé DANS la carte : le temps qui reste et l'arrêt de mon partage, ou la fin d'un
/// partage terminé.
struct BubbleLocationFooter: View {
    let footnote: BubbleLocationFootnote
    let now: Date
    let onStop: (() -> Void)?

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Circle()
                .fill(footnote.isRunning ? MeeshyColors.success : Color.secondary)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            Text(footnote.text(now: now))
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
        .accessibilityIdentifier("location.live.card")
    }
}
