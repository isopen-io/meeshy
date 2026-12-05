import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les mots de la carte de sondage (#12640), les mêmes que `poll-card.tsx`.
nonisolated enum PollCardCopy {
    static var loading: String { String(localized: "poll.card.loading", defaultValue: "Chargement du sondage…", bundle: .main) }
    static var unavailable: String { String(localized: "poll.card.unavailable", defaultValue: "Sondage indisponible", bundle: .main) }
    static var multiple: String { String(localized: "poll.card.multiple", defaultValue: "Plusieurs réponses possibles", bundle: .main) }
    static var single: String { String(localized: "poll.card.single", defaultValue: "Une seule réponse", bundle: .main) }
    static var anonymous: String { String(localized: "poll.card.anonymous", defaultValue: "Anonyme", bundle: .main) }
    static var closed: String { String(localized: "poll.card.closed", defaultValue: "Sondage clos", bundle: .main) }
    static var viewResults: String { String(localized: "poll.card.viewResults", defaultValue: "Voir les résultats", bundle: .main) }
    static var mine: String { String(localized: "poll.option.mine", defaultValue: "Votre choix", bundle: .main) }

    static func voters(_ count: Int) -> String {
        String(format: String(localized: "poll.card.voters", defaultValue: "Votants : %@", bundle: .main), LocalizedNumber.exact(count))
    }

    /// Ce que VoiceOver dit d'une option : son texte, sa part, son décompte,
    /// et « Votre choix » quand le lecteur l'a choisie.
    static func optionSummary(_ row: PollOptionRow) -> String {
        let summary = String(
            format: String(localized: "poll.option.summary", defaultValue: "%1$@ : %2$@ (%3$@)", bundle: .main),
            row.text, LocalizedNumber.percent(row.percent), LocalizedNumber.exact(row.votes)
        )
        return row.isMine ? [summary, mine].joined(separator: ", ") : summary
    }

    static func mode(of face: PollCardFace) -> String {
        guard face.isOpen else { return closed }
        return face.multipleChoice ? multiple : single
    }

    static func notice(_ notice: PollVoteNotice) -> String {
        switch notice {
        case .closed:
            return String(localized: "poll.vote.closed", defaultValue: "Ce sondage est clos", bundle: .main)
        case .offline:
            return String(localized: "poll.vote.offline", defaultValue: "Hors ligne : votre vote n’est pas parti", bundle: .main)
        case .failed:
            return String(localized: "poll.vote.failed", defaultValue: "Votre vote n’a pas été pris en compte", bundle: .main)
        }
    }

    /// Rond pour un choix unique, case pour un choix multiple — la convention
    /// des formulaires, pour que le mode se lise sans la ligne qui le dit.
    static func symbol(isMine: Bool, multipleChoice: Bool) -> String {
        switch (multipleChoice, isMine) {
        case (false, false): return "circle"
        case (false, true): return "checkmark.circle.fill"
        case (true, false): return "square"
        case (true, true): return "checkmark.square.fill"
        }
    }
}

/// La carte d'un message de sondage (#12640), sous sa question, dans la bulle
/// comme dans les rangées Script et Focal.
///
/// Elle ne possède rien : le sondage vit dans le magasin de sa conversation,
/// qui le garde d'une apparition à l'autre — une carte déjà vue se montre sans
/// attendre et se relit en silence.
struct BubblePollCard: View {
    let poll: PollReference
    let accentColor: String
    let isDark: Bool
    let onSentBubble: Bool

    @ObservedObject private var store: ConversationPollStore

    init(poll: PollReference, accentColor: String, isDark: Bool, onSentBubble: Bool,
         store: ConversationPollStore? = nil) {
        self.poll = poll
        self.accentColor = accentColor
        self.isDark = isDark
        self.onSentBubble = onSentBubble
        _store = ObservedObject(wrappedValue: store ?? ConversationPollStores.shared.store(for: poll.conversationId))
    }

    var body: some View {
        let store = store
        let messageId = poll.messageId
        PollCardView(
            phase: store.phase(of: messageId),
            notice: store.notices[messageId],
            accentColor: accentColor,
            isDark: isDark,
            onSentBubble: onSentBubble,
            onVote: { optionId in Task { await store.vote(messageId: messageId, optionId: optionId) } },
            onViewResults: { store.openResults(messageId) }
        )
        .task(id: messageId) { await store.appeared(messageId) }
    }
}

/// Le rendu de la carte, sans magasin : une phase entre, des gestes sortent.
struct PollCardView: View {
    let phase: PollCardPhase
    let notice: PollVoteNotice?
    let accentColor: String
    let isDark: Bool
    let onSentBubble: Bool
    let onVote: (String) -> Void
    let onViewResults: () -> Void

    @Environment(\.bubbleSkin) private var skin

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            switch phase {
            case .loading:
                status(PollCardCopy.loading)
            case .unavailable:
                status(PollCardCopy.unavailable)
            case .shown(let face):
                shown(face)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("poll.card")
    }

    @ViewBuilder
    private func shown(_ face: PollCardFace) -> some View {
        modeLine(face)
        ForEach(face.rows) { row in
            PollOptionRowView(
                row: row,
                multipleChoice: face.multipleChoice,
                ink: ink,
                tint: tint,
                onVote: face.isOpen ? { onVote(row.id) } : nil
            )
        }
        footer(face)
        if let notice {
            Text(PollCardCopy.notice(notice))
                .font(MeeshyFont.relative(12, weight: .medium))
                .foregroundStyle(onSentBubble ? ink : MeeshyColors.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("poll.card.notice")
        }
    }

    /// Le nombre de votants, et l'entrée des résultats en direct — la même
    /// feuille que « Voir les résultats » du menu d'appui long.
    private func footer(_ face: PollCardFace) -> some View {
        let voters = PollCardCopy.voters(face.totalVoters)
        let viewResults = PollCardCopy.viewResults
        return HStack(spacing: MeeshySpacing.sm) {
            Text(voters)
                .font(MeeshyFont.relative(12, weight: .medium))
                .foregroundStyle(mutedInk)
            Spacer(minLength: MeeshySpacing.sm)
            Button(action: onViewResults) {
                Text(viewResults)
                    .font(MeeshyFont.relative(13, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(minHeight: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("poll.card.viewResults")
        }
    }

    private func modeLine(_ face: PollCardFace) -> some View {
        let mode = PollCardCopy.mode(of: face)
        let anonymous = PollCardCopy.anonymous
        return HStack(spacing: MeeshySpacing.xs) {
            Text(mode)
            if face.anonymous {
                MetaSeparator()
                Text(anonymous)
            }
        }
        .font(MeeshyFont.relative(12, weight: .medium))
        .foregroundStyle(mutedInk)
        .accessibilityElement(children: .combine)
    }

    private func status(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(13))
            .foregroundStyle(mutedInk)
    }

    private var ink: Color {
        onSentBubble ? skin.ink : MeeshyColors.textPrimary(isDark: isDark)
    }

    private var mutedInk: Color {
        onSentBubble ? skin.ink(MeeshyOpacity.heavy) : MeeshyColors.textSecondary(isDark: isDark)
    }

    /// La teinte de la part et du choix : l'accent de la conversation, sauf
    /// sur une bulle envoyée, déjà peinte de cet accent — l'encre de la bulle
    /// y reste lisible.
    private var tint: Color {
        onSentBubble ? skin.ink : Color(hex: accentColor)
    }
}

/// Une option : son texte, sa part, son décompte, et le choix du lecteur.
/// Touchable tant que le sondage est ouvert (`onVote` non nul).
struct PollOptionRowView: View {
    let row: PollOptionRow
    let multipleChoice: Bool
    let ink: Color
    let tint: Color
    let onVote: (() -> Void)?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let summary = PollCardCopy.optionSummary(row)
        Group {
            if let onVote {
                Button {
                    HapticFeedback.light()
                    onVote()
                } label: {
                    face
                }
                .buttonStyle(.plain)
                .accessibilityLabel(summary)
                .accessibilityAddTraits(row.isMine ? .isSelected : [])
            } else {
                face
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(summary)
                    .accessibilityAddTraits(row.isMine ? [.isStaticText, .isSelected] : .isStaticText)
            }
        }
        .accessibilityIdentifier("poll.card.option.\(row.id)")
    }

    private var face: some View {
        let percent = LocalizedNumber.percent(row.percent)
        let votes = LocalizedNumber.exact(row.votes)
        let symbol = PollCardCopy.symbol(isMine: row.isMine, multipleChoice: multipleChoice)
        return HStack(alignment: .center, spacing: MeeshySpacing.sm) {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(16, weight: .medium))
                .foregroundStyle(tint)
            Text(row.text)
                .font(MeeshyFont.relative(15, weight: row.isMine ? .semibold : .regular))
                .foregroundStyle(ink)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: MeeshySpacing.sm)
            Text(votes)
                .font(MeeshyFont.relative(12))
                .foregroundStyle(ink.opacity(MeeshyOpacity.heavy))
                .monospacedDigit()
            Text(percent)
                .font(MeeshyFont.relative(13, weight: .semibold))
                .foregroundStyle(ink)
                .monospacedDigit()
        }
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.sm)
        .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
        .background(alignment: .leading) { share }
        .background(tint.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
    }

    /// La part de l'option, peinte derrière son texte sur la largeur de la rangée.
    private var share: some View {
        let fraction = CGFloat(min(100, max(0, row.percent))) / 100
        return GeometryReader { geometry in
            Rectangle()
                .fill(tint.opacity(row.isMine ? MeeshyOpacity.medium : MeeshyOpacity.light))
                .frame(width: geometry.size.width * fraction)
                .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: row.percent)
        }
        .accessibilityHidden(true)
    }
}
