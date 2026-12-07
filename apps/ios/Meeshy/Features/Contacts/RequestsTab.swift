import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Les lignes d'UNE section de demandes de la vue Amis (#21317) : « À répondre » (les demandes reçues) ou
/// « En attente » (les demandes envoyées, sous la section « Amis »).
/// La vue Amis porte le titre, le défilement et l'absence de la section ; ici, seulement les lignes — la ligne
/// plate d'une demande (`FriendRequestRow`, #22108), la même que dans Mes cercles.
struct RequestsTab: View {
    @ObservedObject var viewModel: RequestsViewModel
    let section: RequestFilter
    /// Les demandes de la section, déjà filtrées par la vue Amis (`FriendsSections`).
    let requests: [FriendRequest]
    var onOpen: (FriendRequestUser) -> Void = { _ in }
    /// Écrire à la personne, depuis le menu de son aperçu ; `nil` : le chemin commun de l'aperçu.
    var onWrite: ((FriendRequestUser) -> Void)?
    var onRitual: (CircleRitualTarget) -> Void = { _ in }
    @EnvironmentObject private var statusViewModel: StatusViewModel

    private var direction: FriendRequestRowContent.Direction { section == .received ? .received : .sent }

    var body: some View {
        ForEach(requests) { request in
            row(FriendRequestRowContent.make(request: request, direction: direction), request: request)
                .onAppear { Task { await appeared(request) } }
        }
    }

    private func row(_ content: FriendRequestRowContent, request: FriendRequest) -> some View {
        let status = statusViewModel.statusForUser(userId: content.personId)
        return LivePresence { FriendRequestRow(
            content: content,
            moodEmoji: status?.moodEmoji,
            presence: PresenceManager.shared.knownPresenceState(for: content.personId),
            onOpen: content.person.map { person in { onOpen(person) } },
            onWrite: writeGesture(to: content.person),
            onMoodTap: statusViewModel.moodTapHandler(for: content.personId),
            onAction: { act($0, on: request, content: content) }
        )
        .equatable() }
        .countsImpression(of: status?.id) { statusViewModel.trackImpression($0) }
    }

    private func writeGesture(to person: FriendRequestUser?) -> (() -> Void)? {
        guard let onWrite, let person else { return nil }
        return { onWrite(person) }
    }

    private func appeared(_ request: FriendRequest) async {
        switch section {
        case .received: await viewModel.receivedRowAppeared(id: request.id)
        case .sent: await viewModel.sentRowAppeared(id: request.id)
        }
    }

    private func act(_ action: FriendRequestRowContent.Action, on request: FriendRequest, content: FriendRequestRowContent) {
        switch action {
        case .decline: Task { await viewModel.reject(requestId: request.id) }
        case .accept: Task { await viewModel.accept(requestId: request.id) }
        case .cancel: Task { await viewModel.cancel(requestId: request.id) }
        case .ritual: onRitual(CircleRitualTarget(userId: content.personId, name: content.name))
        }
    }
}

// MARK: - Ce que dit la ligne d'une demande

/// Ce que la ligne d'une demande dit et offre, par sens (#22108). Reçue : refuser puis accepter — ou le rituel pour
/// un Sang, qui ne s'accepte pas autrement. Envoyée : annuler, précédé du rituel pour un Sang. Aucune pastille
/// « En attente » : le titre de la section le dit déjà.
///
/// O2 (#22739) : « Refuser » et « Accepter » d'une demande reçue sont des boutons LIBELLÉS (`answers`), sous le
/// texte ; le rituel et l'annulation restent des ronds à glyphe (`glyphs`), au bout de la ligne.
nonisolated struct FriendRequestRowContent: Equatable, Sendable {
    nonisolated enum Direction: Equatable, Sendable { case received, sent }
    nonisolated enum Action: Equatable, Sendable { case decline, accept, ritual, cancel }

    let direction: Direction
    let requestId: String
    let personId: String
    let person: FriendRequestUser?
    let name: String
    let username: String?
    /// Le mot de l'expéditeur, quand il en a écrit un (demande reçue seulement).
    let note: String?
    /// Le cran visé par une montée (#13938) ; `nil` pour une demande d'Ami.
    let levelCaption: String?
    let createdAt: Date
    let actions: [Action]

    /// Les textes que la ligne montre, dans l'ordre.
    var lines: [String] { [name, username, note, levelCaption].compactMap { $0 } }

    /// Les réponses libellées d'une demande reçue : « Refuser », puis « Accepter » quand elle s'accepte d'ici.
    var answers: [Action] { actions.filter { $0 == .decline || $0 == .accept } }

    /// Les gestes qui restent des ronds à glyphe : le rituel du Sang, l'annulation d'une demande envoyée.
    var glyphs: [Action] { actions.filter { $0 == .ritual || $0 == .cancel } }

    /// Ce qu'est la personne pour moi : le menu de son aperçu n'offre que les gestes de cette relation.
    var relation: PersonPreviewRelation { direction == .received ? .requestReceived : .requestSent }

    /// - Parameter knownName: le nom que je donne à la personne, quand l'hôte le connaît.
    static func make(request: FriendRequest, direction: Direction, knownName: String? = nil) -> FriendRequestRowContent {
        let person = direction == .received ? request.sender : request.receiver
        let isBlood = request.requestedLevel == .blood
        return FriendRequestRowContent(
            direction: direction,
            requestId: request.id,
            personId: direction == .received ? request.senderId : request.receiverId,
            person: person,
            name: knownName ?? person?.shownName
                ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main),
            username: person.map { "@\($0.username)" },
            note: direction == .received ? request.message.flatMap { $0.isEmpty ? nil : $0 } : nil,
            levelCaption: levelCaption(request.requestedLevel, direction: direction),
            createdAt: request.createdAt,
            actions: actions(direction: direction, isBlood: isBlood)
        )
    }

    private static func actions(direction: Direction, isBlood: Bool) -> [Action] {
        switch direction {
        case .received: return [.decline, isBlood ? .ritual : .accept]
        case .sent: return isBlood ? [.ritual, .cancel] : [.cancel]
        }
    }

    private static func levelCaption(_ level: RelationLevel?, direction: Direction) -> String? {
        guard let level, level != .friend else { return nil }
        let format = direction == .received
            ? String(localized: "circles.requests.incoming", defaultValue: "Demande le niveau %@", bundle: .main)
            : String(localized: "circles.pending", defaultValue: "Demande envoyée · %@", bundle: .main)
        return String(format: format, CircleLevelNames.title(of: level))
    }
}

// MARK: - La ligne d'une demande

/// La ligne plate d'une demande, dans la vue Amis et dans Mes cercles (#22108) : la coque de `FriendRow` (photo
/// sous son contour, présence vivante, nom, @pseudo) ; sous le texte, « Refuser » et « Accepter » en boutons libellés
/// du kit (O2) ; à droite, le rituel et l'annulation en ronds de 44 pt à glyphe. Un appui long, où que le doigt se
/// pose, ouvre l'aperçu de la personne et le menu de la demande (K1).
///
/// Cellule feuille : `==` sur ses seules entrées de VALEUR (closures exclues).
struct FriendRequestRow: View, Equatable {
    let content: FriendRequestRowContent
    var moodEmoji: String?
    let presence: PresenceState?
    var onOpen: (() -> Void)?
    /// Écrire, depuis le menu de l'aperçu ; `nil` : le chemin commun de l'aperçu.
    var onWrite: (() -> Void)?
    var onMoodTap: ((CGPoint) -> Void)?
    let onAction: (FriendRequestRowContent.Action) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: FriendRequestRow, rhs: FriendRequestRow) -> Bool {
        lhs.content == rhs.content && lhs.moodEmoji == rhs.moodEmoji && lhs.presence == rhs.presence
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                identityTarget
                HStack(spacing: MeeshySpacing.sm) {
                    ForEach(content.glyphs, id: \.self) { roundButton($0) }
                }
            }
            if content.answers.contains(.decline) {
                FriendRequestAnswerButtons(
                    name: content.name,
                    requestId: content.requestId,
                    onAccept: content.answers.contains(.accept) ? { onAction(.accept) } : nil,
                    onDecline: { onAction(.decline) }
                )
                .padding(.leading, AvatarContext.userListItem.size + MeeshySpacing.mdPlus)
            }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .modifier(PersonPreview(preview))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("friends.request.row.\(content.requestId)")
        .transition(.opacity.combined(with: .move(edge: .trailing)))
    }

    /// L'aperçu de la personne et le menu de la demande ; `nil` quand la personne n'est pas servie avec la demande.
    private var preview: PersonPreviewMenu? {
        guard let person = content.person else { return nil }
        var requests: [PersonPreviewAction: () -> Void] = [:]
        for action in content.actions {
            requests[Self.menuAction(action)] = { onAction(action) }
        }
        return PersonPreviewMenu(person: person, relation: content.relation, moodEmoji: moodEmoji, presence: presence,
                                 onOpen: onOpen, onWrite: onWrite, onRequest: requests)
    }

    private static func menuAction(_ action: FriendRequestRowContent.Action) -> PersonPreviewAction {
        switch action {
        case .decline: return .decline
        case .accept: return .accept
        case .ritual: return .ritual
        case .cancel: return .cancel
        }
    }

    @ViewBuilder
    private var identityTarget: some View {
        if let onOpen {
            Button(action: onOpen) { identity }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(content.lines.joined(separator: ", "))
                .accessibilityAddTraits(.isButton)
        } else {
            identity
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(content.lines.joined(separator: ", "))
        }
    }

    private var identity: some View {
        HStack(spacing: MeeshySpacing.mdPlus) {
            MeeshyAvatar(
                name: content.name,
                context: .userListItem,
                accentColor: DynamicColorGenerator.colorForName(content.name),
                avatarURL: content.person?.avatar,
                moodEmoji: moodEmoji,
                presenceState: presence,
                ring: content.person?.avatarRing,
                circleUserId: content.personId,
                onMoodTap: onMoodTap
            )
            texts
            Spacer(minLength: MeeshySpacing.xs)
        }
        .contentShape(Rectangle())
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(content.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)
                .lineLimit(1)
            if let username = content.username {
                Text(username)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(theme.textMuted)
                    .lineLimit(1)
            }
            if let note = content.note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(2)
            }
            if let caption = content.levelCaption {
                Text(caption)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(1)
            }
            Text(content.createdAt.relativeTimeString)
                .font(.caption2.weight(.medium))
                .foregroundStyle(theme.textMuted)
        }
    }

    private func roundButton(_ action: FriendRequestRowContent.Action) -> some View {
        let tint = tint(of: action)
        return Button { onAction(action) } label: {
            Image(systemName: icon(of: action))
                .font(.caption.weight(.bold))
                .foregroundStyle(tint)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .background(Circle().fill(tint.opacity(MeeshyOpacity.light)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label(of: action))
        .accessibilityIdentifier("friends.request.\(action).\(content.requestId)")
    }

    private func icon(of action: FriendRequestRowContent.Action) -> String {
        switch action {
        case .decline, .cancel: return "xmark"
        case .accept: return "checkmark"
        case .ritual: return "drop.fill"
        }
    }

    private func tint(of action: FriendRequestRowContent.Action) -> Color {
        switch action {
        case .decline, .cancel: return theme.textMuted
        case .accept: return MeeshyColors.success
        case .ritual: return MeeshyColors.error
        }
    }

    private func label(of action: FriendRequestRowContent.Action) -> String {
        let name = content.name
        switch action {
        case .decline:
            return FriendRequestAnswerCopy.declineSpoken(name: name)
        case .accept:
            return FriendRequestAnswerCopy.acceptSpoken(name: name)
        case .cancel:
            return String(format: String(localized: "contacts.requests.cancel-a11y", defaultValue: "Annuler la demande envoyée à %@", bundle: .main), name)
        case .ritual:
            return "\(String(localized: "circles.requests.ritual", defaultValue: "Ouvrir le rituel", bundle: .main)) — \(name)"
        }
    }
}
