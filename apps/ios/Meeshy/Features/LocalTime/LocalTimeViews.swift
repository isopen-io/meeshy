import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le fuseau d'une personne, vivant : la valeur du cache tout de suite, puis chacun de ses changements (#18739).
enum LocalTimeLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in zones: AnyPublisher<[String: String], Never>
    ) -> AnyPublisher<String?, Never> {
        zones
            .map { @Sendable all in all[userId] }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<String?, Never> {
        stream(of: userId, in: LocalTimeStateStore.shared.$zones.eraseToAnyPublisher())
    }
}

/// La personne dont l'en-tête d'une conversation DIRECTE dit l'heure.
struct LocalTimePeer: Equatable, Sendable {
    let userId: String
    let name: String

    /// Le pair d'une conversation DIRECTE, `nil` ailleurs.
    static func direct(in conversation: Conversation?) -> LocalTimePeer? {
        guard let conversation, conversation.type == .direct,
              let peer = conversation.participantUserId, !peer.isEmpty else { return nil }
        return LocalTimePeer(userId: peer, name: conversation.displayName)
    }
}

/// La ligne discrète sous le titre d'une conversation directe : « Il est 03:10 chez Awa ». Rien sans fuseau servi, rien
/// quand son heure est la mienne ; elle avance avec l'horloge, à la minute.
struct LocalTimeHeaderLine: View {
    let peer: LocalTimePeer
    @State private var timeZone: String?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let timeZone {
                TimelineView(.everyMinute) { context in
                    if let line = LocalTimeDisplay.line(theirs: timeZone, mine: TimeZone.current.identifier, at: context.date) {
                        LocalTimeHeaderText(text: LocalTimeWording.headerLine(clock: line.clock, name: peer.name),
                                            isDark: colorScheme == .dark)
                            .equatable()
                    }
                }
            }
        }
        .task(id: peer.userId) {
            timeZone = nil
            for await next in LocalTimeLiveState.stream(of: peer.userId).values {
                timeZone = next
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte et le thème, rien d'autre.
private struct LocalTimeHeaderText: View, Equatable {
    let text: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: LocalTimeWording.iconName)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("localTime.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Heure locale · 03:10 (UTC+9) ». Feuille
/// Equatable.
struct LocalTimeDetailCard: View, Equatable {
    let line: LocalTimeDisplay.Line
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: LocalTimeWording.iconName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.info)
                .accessibilityHidden(true)
            Text(LocalTimeWording.detailTitle)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
            Spacer(minLength: MeeshySpacing.sm)
            Text(LocalTimeWording.detailValue(line))
                .font(.subheadline.monospacedDigit())
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .multilineTextAlignment(.trailing)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.info.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("localTime.detail")
    }
}

/// Le détail vivant d'une personne : rien sans fuseau servi ni quand son heure est la mienne, le cache tout de suite,
/// puis chaque changement ; l'heure avance à la minute.
struct LocalTimeDetailSection: View {
    let userId: String
    @State private var timeZone: String?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let timeZone {
                TimelineView(.everyMinute) { context in
                    if let line = LocalTimeDisplay.line(theirs: timeZone, mine: TimeZone.current.identifier, at: context.date) {
                        LocalTimeDetailCard(line: line, isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            timeZone = nil
            for await next in LocalTimeLiveState.stream(of: userId).values {
                timeZone = next
            }
        }
    }
}
