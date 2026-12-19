import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La loi

/// **Ce qu'une carte de position en direct dit d'elle-même** (#24831).
///
/// La fenêtre vient du message (`SharedPlaceLive`) ; ce qui la rend vivante vient de la conversation : les points de
/// l'expéditeur (`LiveSenderStates`) et, pour mes propres cartes, mon partage (`LiveLocationMyShare`). Une carte dont
/// l'échéance est passée est terminée ; ma carte l'est aussi dès que mon partage s'arrête.
enum BubbleLiveLocationPhase: Equatable {
    /// Le partage court et un point frais est arrivé (`updatedAt` nil : c'est ma carte, je suis la source).
    case live(until: Date, updatedAt: Date?)
    /// La fenêtre court, mais aucun point frais n'est arrivé : le dernier point connu reste affiché.
    case waiting(until: Date)
    case ended

    static func of(live: SharedPlaceLive, sentAt: Date, now: Date, isMe: Bool,
                   myShareExpiresAt: Date?, lastPoint: LiveSenderPoint?) -> BubbleLiveLocationPhase {
        guard case .live(let until) = live.state(sentAt: sentAt, now: now) else { return .ended }
        if isMe {
            guard let mine = myShareExpiresAt, mine > now else { return .ended }
            return .live(until: min(until, mine), updatedAt: nil)
        }
        guard let lastPoint else { return .waiting(until: until) }
        return .live(until: until, updatedAt: lastPoint.updatedAt)
    }

    var isLive: Bool {
        if case .ended = self { return false }
        return true
    }

    /// Le lieu que la carte montre : le dernier point frais de l'expéditeur tant que le partage court, sinon celui
    /// du message.
    static func shownPlace(_ place: SharedPlace, phase: BubbleLiveLocationPhase,
                           lastPoint: LiveSenderPoint?) -> SharedPlace {
        guard phase.isLive, let lastPoint else { return place }
        return SharedPlace(latitude: lastPoint.latitude, longitude: lastPoint.longitude, name: place.name,
                           address: place.address, category: place.category, id: place.id, live: place.live)
    }
}

// MARK: - Les mots

enum BubbleLiveLocationCopy {
    static func status(_ phase: BubbleLiveLocationPhase, locale: Locale = .current) -> String {
        switch phase {
        case .live(let until, _), .waiting(let until):
            return String(format: String(localized: "location.live.card.until",
                                         defaultValue: "En direct · jusqu'à %@", bundle: .main),
                          until.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale)))
        case .ended:
            return String(localized: "location.live.card.ended", defaultValue: "Position en direct terminée",
                          bundle: .main)
        }
    }

    static func detail(_ phase: BubbleLiveLocationPhase, now: Date) -> String? {
        switch phase {
        case .live(_, let updatedAt?):
            return String(format: String(localized: "location.live.peers.updated", defaultValue: "Mise à jour %@",
                                         bundle: .main),
                          RelativeTimeFormatter.longString(for: min(updatedAt, now), now: now))
        case .waiting:
            return String(localized: "location.live.card.waiting", defaultValue: "En attente de position",
                          bundle: .main)
        case .live(_, nil), .ended:
            return nil
        }
    }
}

// MARK: - La vue

/// **Le lieu d'une bulle** : la carte en direct quand le message en porte la fenêtre, la carte fixe sinon.
struct BubbleLocationCard: View {
    let place: SharedPlace
    let senderId: String
    let sentAt: Date
    let isMe: Bool
    let accentColor: String
    let onOpen: (SharedPlace) -> Void

    var body: some View {
        if let live = place.live {
            BubbleLiveLocationCard(place: place, live: live, senderId: senderId, sentAt: sentAt, isMe: isMe,
                                   accentColor: accentColor, onOpen: onOpen)
        } else {
            LocationMessageView(place: place, accentColor: accentColor, onTapFullscreen: { onOpen(place) })
        }
    }
}

/// **La carte d'un partage de position en direct dans le fil** (#24831) : la mini-carte suit l'expéditeur, l'état dit
/// jusqu'à quand, et l'émetteur l'arrête d'ici. Seules ces cartes lisent les points de la conversation : un relevé ne
/// réévalue jamais le reste du fil.
struct BubbleLiveLocationCard: View {
    let place: SharedPlace
    let live: SharedPlaceLive
    let senderId: String
    let sentAt: Date
    let isMe: Bool
    let accentColor: String
    let onOpen: (SharedPlace) -> Void

    @Environment(\.liveSenderStates) private var states
    @Environment(\.liveLocationMyShare) private var myShare

    var body: some View {
        if let states {
            BubbleLiveLocationFollow(store: states, senderId: senderId) { lastPoint, now in
                card(lastPoint: lastPoint, now: now)
            }
        } else {
            TimelineView(.periodic(from: .now, by: LiveSenderFollow<EmptyView>.recheck)) { context in
                card(lastPoint: nil, now: context.date)
            }
        }
    }

    private func card(lastPoint: LiveSenderPoint?, now: Date) -> some View {
        let phase = BubbleLiveLocationPhase.of(live: live, sentAt: sentAt, now: now, isMe: isMe,
                                               myShareExpiresAt: myShare?.expiresAt, lastPoint: lastPoint)
        let shown = BubbleLiveLocationPhase.shownPlace(place, phase: phase, lastPoint: lastPoint)
        return VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            LocationMessageView(place: shown, accentColor: accentColor, onTapFullscreen: { onOpen(shown) })
            BubbleLiveLocationStatusRow(phase: phase, now: now, accentColor: accentColor,
                                        onStop: isMe && phase.isLive ? myShare?.stop : nil)
        }
    }
}

/// Seule cette vue observe le registre des points, et elle se relit toutes les 30 s : un partage qui échoit ou se tait
/// change d'état sans attendre d'événement.
private struct BubbleLiveLocationFollow<Content: View>: View {
    @ObservedObject var store: LiveSenderStates
    let senderId: String
    @ViewBuilder let content: (LiveSenderPoint?, Date) -> Content

    var body: some View {
        TimelineView(.periodic(from: .now, by: LiveSenderFollow<EmptyView>.recheck)) { context in
            content(store.lastPoint(of: senderId, at: context.date), context.date)
        }
    }
}

private struct BubbleLiveLocationStatusRow: View {
    let phase: BubbleLiveLocationPhase
    let now: Date
    let accentColor: String
    let onStop: (() -> Void)?

    private var dotColor: Color {
        switch phase {
        case .live: return MeeshyColors.success
        case .waiting: return MeeshyColors.warning
        case .ended: return Color.secondary
        }
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(BubbleLiveLocationCopy.status(phase))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .foregroundStyle(Color.primary)
                if let detail = BubbleLiveLocationCopy.detail(phase, now: now) {
                    Text(detail)
                        .meeshyScaledFont(MeeshyFont.captionSize)
                        .foregroundStyle(Color.secondary)
                }
            }
            .accessibilityElement(children: .combine)
            .frame(maxWidth: .infinity, alignment: .leading)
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
        .padding(.horizontal, MeeshySpacing.xs)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("location.live.card")
    }
}
