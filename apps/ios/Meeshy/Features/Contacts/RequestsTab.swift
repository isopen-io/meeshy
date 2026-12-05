import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Les lignes d'UNE section de demandes de la vue Amis (#21317) : « À répondre » (les demandes reçues,
/// Accepter / Refuser) ou « En attente » (les demandes envoyées, sous la section « Amis » : la puce « En attente »
/// et Annuler).
/// La vue Amis porte le titre, le défilement et l'absence de la section ; ici, seulement les lignes — chacune
/// une ligne de verre à la teinte de la personne, sa photo sous son contour équipé (#21354).
struct RequestsTab: View {
    @ObservedObject var viewModel: RequestsViewModel
    let section: RequestFilter
    /// Les demandes de la section, déjà filtrées par la vue Amis (`FriendsSections`).
    let requests: [FriendRequest]
    private var theme: ThemeManager { ThemeManager.shared }
    @EnvironmentObject private var statusViewModel: StatusViewModel

    var body: some View {
        LazyVStack(spacing: 0) {
            switch section {
            case .received:
                ForEach(Array(requests.enumerated()), id: \.element.id) { index, request in
                    receivedRow(request, index: index)
                        .onAppear { Task { await viewModel.receivedRowAppeared(id: request.id) } }
                }
            case .sent:
                ForEach(Array(requests.enumerated()), id: \.element.id) { index, request in
                    sentRow(request, index: index)
                        .onAppear { Task { await viewModel.sentRowAppeared(id: request.id) } }
                }
            }
        }
    }

    // MARK: - Received Row

    private func receivedRow(_ request: FriendRequest, index: Int) -> some View {
        let sender = request.sender
        let name = sender?.name ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main)
        let accentColor = DynamicColorGenerator.colorForName(name)

        return HStack(spacing: MeeshySpacing.mdPlus) {
            MeeshyAvatar(
                name: name,
                context: .userListItem,
                accentColor: accentColor,
                avatarURL: sender?.avatar,
                moodEmoji: statusViewModel.statusForUser(userId: request.senderId)?.moodEmoji,
                ring: sender?.avatarRing,
                onMoodTap: statusViewModel.moodTapHandler(for: request.senderId)
            )
            .countsImpression(of: statusViewModel.statusForUser(userId: request.senderId)?.id) {
                statusViewModel.trackImpression($0)
            }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                if let username = sender?.username {
                    Text("@\(username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textMuted)
                }

                receivedIntent(request)

                levelCaption(for: request, key: String(localized: "circles.requests.incoming", defaultValue: "Demande le niveau %@", bundle: .main))

                Text(request.createdAt.relativeTimeString)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(theme.textMuted)
            }

            Spacer()

            receivedActions(request, name: name)
        }
        .padding(MeeshySpacing.md)
        .modifier(FriendsGlass(tint: Color(hex: accentColor)))
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .transition(.opacity.combined(with: .move(edge: .trailing)))
        .animation(.easeOut(duration: 0.2).delay(Double(index) * 0.02), value: viewModel.receivedRequests.count)
    }

    /// Refuser, puis Accepter.
    private func receivedActions(_ request: FriendRequest, name: String) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Button {
                Task { await viewModel.reject(requestId: request.id) }
            } label: {
                Image(systemName: "xmark")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(theme.textMuted)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .background(Circle().fill(theme.textMuted.opacity(MeeshyOpacity.light)))
            }
            .accessibilityLabel(String(format: String(localized: "contacts.requests.reject-a11y", defaultValue: "Refuser la demande de %@", bundle: .main), name))

            Button {
                Task { await viewModel.accept(requestId: request.id) }
            } label: {
                Image(systemName: "checkmark")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.white)
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .background(
                        Circle().fill(
                            LinearGradient(
                                colors: [MeeshyColors.success, MeeshyColors.success.opacity(MeeshyOpacity.heavy)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                    )
            }
            .accessibilityLabel(String(format: String(localized: "contacts.requests.accept-a11y", defaultValue: "Accepter la demande de %@", bundle: .main), name))
        }
    }

    // MARK: - Sent Row

    private func sentRow(_ request: FriendRequest, index: Int) -> some View {
        let receiver = request.receiver
        let name = receiver?.name ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main)
        let accentColor = DynamicColorGenerator.colorForName(name)

        return HStack(spacing: MeeshySpacing.mdPlus) {
            MeeshyAvatar(
                name: name,
                context: .userListItem,
                accentColor: accentColor,
                avatarURL: receiver?.avatar,
                ring: receiver?.avatarRing
            )

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                if let username = receiver?.username {
                    Text("@\(username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textMuted)
                }

                levelCaption(for: request, key: String(localized: "circles.requests.outgoing", defaultValue: "Niveau %@", bundle: .main))

                Text(request.createdAt.relativeTimeString)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(theme.textMuted)
            }

            Spacer()

            Text(String(localized: "contacts.requests.pending", defaultValue: "En attente", bundle: .main))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(MeeshyColors.warning)
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.vertical, MeeshySpacing.xs)
                .background(
                    Capsule().fill(MeeshyColors.warning.opacity(MeeshyOpacity.light))
                )

            Button {
                Task { await viewModel.cancel(requestId: request.id) }
            } label: {
                Text(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                    .background(
                        Capsule().stroke(MeeshyColors.error.opacity(MeeshyOpacity.medium), lineWidth: 1)
                    )
            }
            .accessibilityLabel(String(format: String(localized: "contacts.requests.cancel-a11y", defaultValue: "Annuler la demande envoyée à %@", bundle: .main), name))
        }
        .padding(MeeshySpacing.md)
        .modifier(FriendsGlass(tint: Color(hex: accentColor)))
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .animation(.easeOut(duration: 0.2).delay(Double(index) * 0.02), value: viewModel.sentRequests.count)
    }

    /// Le message de l'expéditeur, quand il en a écrit un : sans message, la ligne n'a rien à redire, la section
    /// « À répondre » dit déjà d'où vient la demande (épure #18088).
    @ViewBuilder
    private func receivedIntent(_ request: FriendRequest) -> some View {
        if let message = request.message, !message.isEmpty {
            Text(message)
                .font(.footnote)
                .foregroundStyle(theme.textSecondary)
                .lineLimit(2)
        }
    }

    /// Le cran que vise une demande de montée (#13938) : Connaissance, Proche ou Sang. Une demande d'Ami (le sens
    /// historique, `targetLevel` absent) ou illisible reste une demande simple — rien n'est ajouté.
    @ViewBuilder
    private func levelCaption(for request: FriendRequest, key: String) -> some View {
        if let level = request.requestedLevel, level != .friend {
            Text(String(format: key, CircleLevelNames.title(of: level)))
                .font(.caption.weight(.semibold))
                .foregroundStyle(CircleLevelColor.color(for: level))
        }
    }
}
