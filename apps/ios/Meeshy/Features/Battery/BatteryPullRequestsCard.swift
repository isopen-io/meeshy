import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Mina demande ta batterie · Sang · à l'instant — Envoyer » (#19565, planche `Moi-Actions`) : une carte K39 par
/// demande NOMMÉE, sous « Ma batterie ». « Envoyer » la retire aussitôt ; un échec la rend et le dit. Une demande
/// échue disparaît d'elle-même. Sans demande nommée, rien ne s'affiche.
struct BatteryPullRequestsCard: View {
    @ObservedObject var inbox: BatteryPullInbox
    let send: @MainActor (String) async -> Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var pending: Set<String> = []
    @State private var failed: Set<String> = []

    var body: some View {
        TimelineView(.everyMinute) { context in
            let requests = inbox.visible(at: context.date)
            if !requests.isEmpty {
                VStack(spacing: MeeshySpacing.sm) {
                    ForEach(requests) { request in
                        row(request, now: context.date)
                    }
                }
            }
        }
    }

    /// Aux très grandes tailles, l'avatar passe au-dessus : les mots gardent toute la largeur.
    private var requestLayout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.md))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.md))
    }

    private func row(_ request: BatteryPullRequest, now: Date) -> some View {
        let isDark = colorScheme == .dark
        let name = request.requester.displayName
        let hasFailed = failed.contains(request.id)
        let detail = hasFailed
            ? BatteryPullWording.sendFailed
            : BatteryPullWording.detail(circle: request.requester.circle, requestedAt: request.requestedAt, now: now)
        let shape = RoundedRectangle(cornerRadius: MeeshyRadius.xl)
        return VStack(spacing: MeeshySpacing.lg) {
            requestLayout {
                LivePresence { MeeshyAvatar(name: name, context: .custom(56), avatarURL: request.requester.avatar,
                             presenceState: PresenceManager.shared.knownPresenceState(for: request.requester.id),
                             ring: KnownPeopleCache.shared.ring(for: request.requester.id), enablePulse: false, isDark: isDark) }
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(BatteryPullWording.title(name: name)).font(.headline)
                    Label(detail, systemImage: hasFailed ? "exclamationmark.triangle.fill" : "battery.50")
                        .font(.subheadline)
                        .foregroundStyle(hasFailed ? (isDark ? MeeshyColors.error : MeeshyColors.errorInk)
                            : MeeshyColors.textSecondary(isDark: isDark))
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([BatteryPullWording.title(name: name), detail].joined(separator: ", "))
            MeeshyButton(BatteryPullWording.send, kind: .primary, size: .s50, width: .fill,
                         isPending: pending.contains(request.id), action: { dispatch(request.id) })
                .disabled(pending.contains(request.id))
                .accessibilityHint(BatteryPullWording.sendHint(name: name))
                .accessibilityIdentifier("battery.pull.send.\(request.id)")
        }
        .padding(MeeshySpacing.lg)
        .background(shape.fill(MeeshyColors.controlFill(isDark: isDark))
            .overlay(shape.strokeBorder(MeeshyColors.hairline(isDark: isDark), lineWidth: 1)))
    }

    /// Un seul envoi par demande à la fois ; un échec s'écrit SUR la ligne rendue, à côté de « Envoyer ».
    private func dispatch(_ id: String) {
        guard !pending.contains(id) else { return }
        pending.insert(id)
        failed.remove(id)
        Task {
            let sent = await send(id)
            pending.remove(id)
            guard !sent else { return }
            failed.insert(id)
            UIAccessibility.post(notification: .announcement, argument: BatteryPullWording.sendFailed)
        }
    }
}

nonisolated enum BatteryPullWording {

    static func title(name: String) -> String {
        String(format: String(localized: "battery.pull.title", defaultValue: "%@ demande ta batterie", bundle: .main), name)
    }

    /// « Sang · à l'instant » : le cercle quand la passerelle le sert, puis depuis quand.
    static func detail(circle: RelationLevel?, requestedAt: Date, now: Date) -> String {
        let when = now.timeIntervalSince(requestedAt) < 60
            ? String(localized: "battery.pull.justNow", defaultValue: "à l'instant", bundle: .main)
            : requestedAt.formatted(.relative(presentation: .named, unitsStyle: .abbreviated))
        guard let circle else { return when }
        return "\(CircleLevelNames.title(of: circle)) · \(when)"
    }

    static var send: String {
        String(localized: "battery.pull.send", defaultValue: "Envoyer", bundle: .main)
    }

    static func sendHint(name: String) -> String {
        String(format: String(localized: "battery.pull.sendHint", defaultValue: "Envoie le niveau de ta batterie à %@", bundle: .main), name)
    }

    static var sendFailed: String {
        String(localized: "battery.pull.sendFailed", defaultValue: "Batterie non envoyée, réessaie", bundle: .main)
    }
}
