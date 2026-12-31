import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Qui épie (#26295)

/// Qui est un épieur, pour l'afficher : le pair d'un direct tel que la conversation le nomme, sinon ce que le client sait
/// de la personne. Un nom inconnu reste `nil` : l'écran dit « Quelqu'un », jamais un identifiant.
nonisolated struct ConversationPeekIdentity: Equatable {
    let name: String?
    let avatarURL: String?
    let ring: ServedProfileDecorItem?

    static func of(_ userId: String, in conversation: MeeshyConversation,
                   known: (String) -> KnownPerson? = { KnownPeopleCache.shared.person(for: $0) }) -> ConversationPeekIdentity {
        if conversation.type == .direct, conversation.participantUserId == userId {
            return ConversationPeekIdentity(name: conversation.displayName, avatarURL: conversation.participantAvatarURL,
                                            ring: conversation.participantRing)
        }
        let person = known(userId)
        return ConversationPeekIdentity(name: ConversationPeekWording.name(of: person), avatarURL: person?.avatarURL,
                                        ring: person?.ring)
    }

    var displayName: String { name ?? ConversationPeekSheetWording.someone }
}

/// Les mots de la modale.
nonisolated enum ConversationPeekSheetWording {
    static var someone: String {
        String(localized: "conversation.peek.someone", defaultValue: "Quelqu’un", bundle: .main)
    }

    static var nobody: String {
        String(localized: "conversation.peek.sheet.group.none", defaultValue: "Personne n’épie en ce moment", bundle: .main)
    }

    /// « 4 personnes épient en ce moment ».
    static func groupCount(_ count: Int) -> String {
        String.localizedStringWithFormat(String(localized: "conversation.peek.sheet.group.count", bundle: .main), count)
    }

    /// Le nombre, écrit comme la phrase l'écrit.
    static func number(_ count: Int) -> String {
        String.localizedStringWithFormat("%d", count)
    }

    /// Ce qui se lit à côté du grand nombre : la phrase sans lui. L'accord vient donc toujours de la phrase entière.
    static func groupCountCaption(_ count: Int) -> String {
        let sentence = groupCount(count)
        guard let digits = sentence.range(of: number(count)) else { return sentence }
        return sentence.replacingCharacters(in: digits, with: "").trimmingCharacters(in: .whitespaces)
    }

    static func privateTitle(name: String, isPeeking: Bool) -> String {
        let format = isPeeking
            ? String(localized: "conversation.peek.sheet.private.now", defaultValue: "%@ épie en ce moment", bundle: .main)
            : String(localized: "conversation.peek.sheet.private.ended", defaultValue: "%@ n’épie plus", bundle: .main)
        return String(format: format, name)
    }

    /// L'heure seule pour aujourd'hui ; un épiage commencé la veille dit son jour.
    static func clock(_ instant: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        calendar.isDate(instant, inSameDayAs: now)
            ? instant.formatted(date: .omitted, time: .shortened)
            : instant.formatted(date: .abbreviated, time: .shortened)
    }
}

/// Qui épie la conversation, en direct : un groupe dit combien puis qui ; un direct dit si l'autre épie, et chaque épiage
/// de la session. Tout vient de la mémoire de l'app.
struct ConversationPeekersSheet: View {
    let conversation: Conversation
    let peekers: ConversationPeekersStore
    @State private var reading: ConversationPeekReading
    @Environment(\.dismiss) private var dismiss
    @ResolvedThemePalette private var theme

    init(conversation: Conversation, peekers: ConversationPeekersStore) {
        self.conversation = conversation
        self.peekers = peekers
        _reading = State(initialValue: peekers.reading(of: conversation.id))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                HStack(alignment: .top, spacing: MeeshySpacing.md) {
                    header.frame(maxWidth: .infinity, alignment: .leading)
                    MeeshyGlassButton(systemImage: "xmark",
                                      label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) {
                        dismiss()
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                content
            }
            .padding(.top, MeeshySpacing.xl)
            .padding(.bottom, MeeshySpacing.xxl)
            .meeshyMotion(.rise, value: reading)
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .task(id: conversation.id) {
            for await next in peekers.readings(of: conversation.id).values {
                reading = next
            }
        }
    }

    private var isDirect: Bool { conversation.type == .direct }

    @ViewBuilder
    private var header: some View {
        if isDirect {
            ConversationPeekPrivateHeader(conversation: conversation, isPeeking: !reading.peekers.isEmpty)
        } else {
            ConversationPeekGroupHeader(count: reading.peekers.count)
        }
    }

    @ViewBuilder
    private var content: some View {
        if isDirect {
            ConversationPeekHistory(sessions: reading.sessions, accentColor: conversation.accentColor)
                .padding(.horizontal, MeeshySpacing.lg)
        } else {
            ConversationPeekPeople(userIds: reading.peekers, conversation: conversation)
        }
    }
}

// MARK: - Le groupe

/// « 4 » en grand, et à côté « personnes épient en ce moment » ; VoiceOver lit la phrase entière.
struct ConversationPeekGroupHeader: View {
    let count: Int
    @ResolvedThemePalette private var theme

    var body: some View {
        if count == 0 {
            Text(ConversationPeekSheetWording.nobody)
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
        } else {
            HStack(spacing: MeeshySpacing.md) {
                Text(verbatim: ConversationPeekSheetWording.number(count))
                    .font(MeeshyFont.relative(MeeshyFont.largeTitleSize, weight: .heavy, design: .rounded))
                    .monospacedDigit()
                Text(ConversationPeekSheetWording.groupCountCaption(count))
                    .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(theme.textPrimary)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ConversationPeekSheetWording.groupCount(count))
            .accessibilityAddTraits(.isHeader)
        }
    }
}

struct ConversationPeekPeople: View {
    let userIds: [String]
    let conversation: Conversation

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(userIds, id: \.self) { userId in
                let person = ConversationPeekIdentity.of(userId, in: conversation)
                MeeshyPersonRow(title: person.displayName, showsDivider: false) {
                    LivePresence {
                        MeeshyAvatar(name: person.displayName, context: .userListItem, avatarURL: person.avatarURL,
                                     presenceState: PresenceManager.shared.presenceState(for: userId), ring: person.ring)
                    }
                }
                .transition(.opacity)
            }
        }
    }
}

// MARK: - Le direct

struct ConversationPeekPrivateHeader: View {
    let conversation: Conversation
    let isPeeking: Bool
    @ResolvedThemePalette private var theme

    private static let avatarContext = AvatarContext.conversationList

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            LivePresence {
                MeeshyAvatar(name: conversation.displayName, context: Self.avatarContext, accentColor: conversation.accentColor,
                             avatarURL: conversation.participantAvatarURL,
                             presenceState: conversation.participantUserId.map { PresenceManager.shared.presenceState(for: $0) },
                             ring: conversation.participantRing)
            }
                .overlay {
                    ConversationPeekOverlay(conversationId: conversation.id, avatarSize: Self.avatarContext.size,
                                            ring: conversation.participantRing)
                }
                .accessibilityHidden(true)
            Text(ConversationPeekSheetWording.privateTitle(name: conversation.displayName, isPeeking: isPeeking))
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
        }
    }
}

/// Chaque épiage de la session, le plus récent d'abord, et où cela est gardé.
struct ConversationPeekHistory: View {
    let sessions: [ConversationPeekSpell]
    let accentColor: String
    @ResolvedThemePalette private var theme

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            ForEach(sessions) { session in
                ConversationPeekSessionCard(session: session, accentColor: accentColor)
                    .transition(.opacity)
            }
            Text(String(localized: "conversation.peek.sheet.footer",
                        defaultValue: "Gardé sur ce téléphone seulement, effacé quand tu quittes Meeshy.", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.smallSize))
                .foregroundStyle(theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, MeeshySpacing.xs)
        }
    }
}

/// Un épiage : quand il a commencé, quand il s'est arrêté. Celui qui dure se détache, à l'accent de la conversation.
struct ConversationPeekSessionCard: View {
    let session: ConversationPeekSpell
    let accentColor: String
    @Environment(\.dynamicTypeSize) private var typeSize
    @ResolvedThemePalette private var theme

    private var layout: AnyLayout {
        typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.sm))
            : AnyLayout(HStackLayout(alignment: .top, spacing: MeeshySpacing.md))
    }

    private var stopped: String {
        session.endedAt.map { ConversationPeekSheetWording.clock($0) }
            ?? String(localized: "conversation.peek.sheet.ongoing", defaultValue: "En cours", bundle: .main)
    }

    var body: some View {
        layout {
            column(String(localized: "conversation.peek.sheet.started", defaultValue: "A commencé", bundle: .main),
                   ConversationPeekSheetWording.clock(session.startedAt), color: theme.textPrimary)
            column(String(localized: "conversation.peek.sheet.stopped", defaultValue: "A arrêté", bundle: .main),
                   stopped, color: session.isOngoing ? Color(hex: accentColor) : theme.textPrimary)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyRadius.card(MeeshyRadius.lg)
            .fill(Color(hex: accentColor).opacity(session.isOngoing ? MeeshyOpacity.light : MeeshyOpacity.faint)))
        .accessibilityElement(children: .combine)
    }

    private func column(_ caption: String, _ value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(caption)
                .font(MeeshyFont.relative(MeeshyFont.smallSize))
                .foregroundStyle(theme.textSecondary)
            Text(value)
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                .foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
