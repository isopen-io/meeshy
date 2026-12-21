import ActivityKit
import WidgetKit
import SwiftUI

/// **L'heure d'arrivée d'un Proche, dans l'îlot et sur l'écran verrouillé** (#24881, moitié iOS de #24709).
///
/// Compacte : l'avatar et l'heure d'arrivée. Étendue et écran verrouillé : « En route », le nom, l'heure d'arrivée et
/// la distance qui reste. Un appui ouvre la vitrine du Proche, d'où la carte part. La passerelle met l'état à jour à
/// chaque relevé, app suspendue ; une Activité close ne montre plus d'heure, seulement « Arrivé·e ».
struct SharedLocationArrivalLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SharedLocationArrivalActivityAttributes.self) { context in
            ArrivalLockScreenView(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.55))
                .activitySystemActionForegroundColor(LiveActivityStyle.brand)
                .widgetURL(WidgetDeepLink.profile(context.attributes.username))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ArrivalAvatar(attributes: context.attributes, size: 44)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    ArrivalTitle(name: context.attributes.name)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    ArrivalTime(state: context.state)
                        .font(.title3.weight(.bold))
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    ArrivalDistance(state: context.state, accentHex: context.attributes.accentHex)
                }
            } compactLeading: {
                ArrivalAvatar(attributes: context.attributes, size: 22)
            } compactTrailing: {
                ArrivalTime(state: context.state)
                    .font(.caption.weight(.semibold))
                    .frame(maxWidth: 52)
            } minimal: {
                ArrivalAvatar(attributes: context.attributes, size: 22)
            }
            .widgetURL(WidgetDeepLink.profile(context.attributes.username))
            .keylineTint(LiveActivityStyle.color(hex: context.attributes.accentHex))
        }
    }
}

enum ArrivalWording {
    static var onTheWay: String { String(localized: "widget.arrival.onTheWay", defaultValue: "On the way") }
    static var arrived: String { String(localized: "widget.arrival.arrived", defaultValue: "Arrived") }

    static func onTheWay(_ name: String) -> String {
        String(format: String(localized: "widget.arrival.onTheWayNamed", defaultValue: "%@ is on the way"), name)
    }

    static func arrivesAt(_ time: String) -> String {
        String(format: String(localized: "widget.arrival.arrivesAt", defaultValue: "Arrives at %@"), time)
    }
}

private struct ArrivalAvatar: View {
    let attributes: SharedLocationArrivalActivityAttributes
    let size: CGFloat

    var body: some View {
        LiveActivityAvatar(initials: attributes.initials, accentHex: attributes.accentHex,
                           fallbackSymbol: "figure.walk", size: size)
    }
}

private struct ArrivalTitle: View {
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(ArrivalWording.onTheWay)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.white.opacity(0.7))
            Text(name)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ArrivalWording.onTheWay(name))
    }
}

/// L'heure d'arrivée, dans le format horaire de l'appareil ; « Arrivé·e » une fois l'Activité close.
private struct ArrivalTime: View {
    let state: SharedLocationArrivalActivityState

    var body: some View {
        Group {
            if let arrivesAt = state.arrivesAt {
                Text(arrivesAt, style: .time)
                    .monospacedDigit()
                    .accessibilityLabel(ArrivalWording.arrivesAt(arrivesAt.formatted(date: .omitted, time: .shortened)))
            } else {
                Text(ArrivalWording.arrived)
            }
        }
        .multilineTextAlignment(.trailing)
        .foregroundStyle(.white)
        .lineLimit(1)
    }
}

/// « à 2,4 km » : la distance que la passerelle a servie, dans l'unité et la langue de l'appareil.
private struct ArrivalDistance: View {
    let state: SharedLocationArrivalActivityState
    let accentHex: String

    var body: some View {
        if state.arrivesAt != nil, let meters = state.remainingMeters {
            Label(LocationShareWording.away(meters), systemImage: "location.north.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Capsule().fill(LiveActivityStyle.color(hex: accentHex).opacity(0.85)))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct ArrivalLockScreenView: View {
    let attributes: SharedLocationArrivalActivityAttributes
    let state: SharedLocationArrivalActivityState

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                ArrivalAvatar(attributes: attributes, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(ArrivalWording.onTheWay(attributes.name))
                        .font(.headline)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    if state.arrivesAt == nil {
                        Text(ArrivalWording.arrived)
                            .font(.subheadline)
                            .foregroundStyle(.white.opacity(0.75))
                    }
                }
                Spacer(minLength: 8)
                ArrivalTime(state: state)
                    .font(.title3.weight(.bold))
                    .frame(maxWidth: 90)
            }
            .accessibilityElement(children: .combine)
            ArrivalDistance(state: state, accentHex: attributes.accentHex)
        }
        .padding(16)
    }
}
