import SwiftUI
import Combine
import MeeshySDK

public struct CommunityCreateScreen<ViewModel: CommunityCreateModeling>: View {
    @ObservedObject private var viewModel: ViewModel
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    public var onCreated: ((MeeshyCommunity) -> Void)?
    public var onDismiss: (() -> Void)?

    public static var popularEmojis: [String] {
        [
            "\u{1F680}", "\u{1F3AE}", "\u{1F3B5}", "\u{1F4DA}", "\u{1F4BB}",
            "\u{1F3A8}", "\u{2764}\u{FE0F}", "\u{1F525}", "\u{2B50}", "\u{1F331}",
            "\u{1F30D}", "\u{1F3C6}", "\u{1F4F8}", "\u{1F37F}", "\u{1F389}"
        ]
    }

    public init(
        viewModel: ViewModel,
        onCreated: ((MeeshyCommunity) -> Void)? = nil,
        onDismiss: (() -> Void)? = nil
    ) {
        self.viewModel = viewModel
        self.onCreated = onCreated
        self.onDismiss = onDismiss
    }

    public var body: some View {
        ZStack {
            theme.backgroundPrimary.ignoresSafeArea()

            VStack(spacing: 0) {
                navigationHeader
                scrollContent
            }
        }
        .alert(Text(viewModel.errorMessage ?? String(localized: "community.create.error.default", defaultValue: "Une erreur est survenue", bundle: .module)), isPresented: $viewModel.showError) {
            Button(String(localized: "common.ok", defaultValue: "OK", bundle: .module)) {}
        }
    }

    // MARK: - Navigation Header

    private var navigationHeader: some View {
        HStack {
            Button {
                if let onDismiss {
                    onDismiss()
                } else {
                    dismiss()
                }
            } label: {
                Image(systemName: "chevron.backward")
                    .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                    .background(.ultraThinMaterial)
                    .clipShape(Circle())
                    .meeshyTapTarget()
            }
            .accessibilityLabel(String(localized: "common.back", bundle: .module))

            Spacer()

            Text(String(localized: "community.create.title", defaultValue: "Nouvelle communauté", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold, design: .rounded))
                .foregroundStyle(theme.textPrimary)

            Spacer()

            Color.clear.frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
        }
        .padding(.horizontal, MeeshySpacing.lg - MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.regular))
        .padding(.vertical, MeeshySpacing.smPlus - MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.regular))
    }

    // MARK: - Scroll Content

    private var scrollContent: some View {
        ScrollView {
            VStack(spacing: MeeshySpacing.xxl) {
                communityPreviewCard
                formFields
                emojiPicker
                privacyToggle
                memberSearchSection
                createButton
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, 40)
        }
    }

    // MARK: - Community Preview Card

    private var communityPreviewCard: some View {
        let color = viewModel.accentColor
        return ZStack(alignment: .bottomLeading) {
            LinearGradient(
                colors: [Color(hex: color), Color(hex: color).opacity(0.6)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )

            if !viewModel.selectedEmoji.isEmpty {
                CommunityEmojiMark(emoji: viewModel.selectedEmoji)
            }

            LinearGradient(
                colors: [.clear, .clear, Color.black.opacity(0.55)],
                startPoint: .top,
                endPoint: .bottom
            )

            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(viewModel.name.isEmpty ? String(localized: "community.create.preview.placeholder", defaultValue: "Ma communauté", bundle: .module) : viewModel.name)
                    .meeshyScaledFont(MeeshyFont.subtitleSize, weight: .bold, design: .rounded)
                    .foregroundStyle(Color.white)
                    .lineLimit(2)

                if !viewModel.description.isEmpty {
                    Text(viewModel.description)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, design: .rounded))
                        .foregroundStyle(Color.white.opacity(0.8))
                        .lineLimit(2)
                }

                HStack(spacing: MeeshySpacing.xsPlus) {
                    Image(systemName: viewModel.isPrivate ? "lock.fill" : "globe")
                        .font(.system(size: MeeshyIconSize.xxs, weight: .semibold))
                    Text(viewModel.isPrivate ? String(localized: "community.privacy.private", defaultValue: "Privée", bundle: .module) : String(localized: "community.privacy.public", defaultValue: "Publique", bundle: .module))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                }
                .foregroundStyle(Color.white.opacity(0.9))
                .padding(.top, MeeshySpacing.xxs)
            }
            .padding(MeeshySpacing.lg)
        }
        .frame(height: 160)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xl))
        .shadow(color: Color(hex: color).opacity(0.35), radius: 12, y: 6)
        .meeshyAnimation(MeeshyAnimation.springDefault, value: viewModel.name)
        .meeshyAnimation(MeeshyAnimation.springDefault, value: viewModel.selectedEmoji)
    }

    // MARK: - Form Fields

    private var formFields: some View {
        VStack(spacing: MeeshySpacing.lg) {
            fieldGroup(label: String(localized: "community.create.field.name", defaultValue: "Nom", bundle: .module), required: true) {
                TextField(String(localized: "community.create.field.name.placeholder", defaultValue: "Nom de la communauté", bundle: .module), text: $viewModel.name)
                    .textFieldStyle(.plain)
                    .font(MeeshyFont.relative(MeeshyFont.calloutSize, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
            }

            fieldGroup(label: String(localized: "community.create.field.identifier", defaultValue: "Identifiant", bundle: .module), required: false) {
                HStack(spacing: MeeshySpacing.xs) {
                    Text("mshy_")
                        .meeshyScaledFont(MeeshyFont.labelSize, weight: .medium, design: .monospaced)
                        .foregroundStyle(theme.textMuted)
                    TextField(String(localized: "community.create.field.identifier.placeholder", defaultValue: "mon-groupe", bundle: .module), text: $viewModel.identifier)
                        .textFieldStyle(.plain)
                        .font(MeeshyFont.relative(MeeshyFont.calloutSize, design: .rounded))
                        .foregroundStyle(theme.textPrimary)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                }
            }

            fieldGroup(label: String(localized: "community.create.field.description", defaultValue: "Description", bundle: .module), required: false) {
                TextField(String(localized: "community.create.field.description.placeholder", defaultValue: "De quoi parle cette communauté ?", bundle: .module), text: $viewModel.description, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(MeeshyFont.relative(MeeshyFont.calloutSize, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(3...6)
            }
        }
    }

    private func fieldGroup<Content: View>(label: String, required: Bool, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            HStack(spacing: MeeshySpacing.xxs) {
                Text(label)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
                if required {
                    Text("*")
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .bold))
                        .foregroundStyle(MeeshyColors.error)
                }
            }

            content()
                .padding(MeeshySpacing.md)
                .background(theme.backgroundSecondary.opacity(0.5))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
        }
    }

    // MARK: - Emoji Picker

    private var emojiPicker: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "community.create.field.emoji", defaultValue: "Emoji", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold, design: .rounded))
                .foregroundStyle(theme.textSecondary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.smPlus) {
                    ForEach(Self.popularEmojis, id: \.self) { emoji in
                        Button {
                            meeshyWithAnimation(MeeshyAnimation.springBouncy, reduceMotion: reduceMotion) {
                                viewModel.selectedEmoji = viewModel.selectedEmoji == emoji ? "" : emoji
                            }
                        } label: {
                            Text(emoji)
                                .font(.system(size: MeeshyFont.displaySize))
                                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                                .background(
                                    viewModel.selectedEmoji == emoji
                                        ? Color(hex: viewModel.accentColor).opacity(0.25)
                                        : theme.backgroundSecondary.opacity(0.5)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                                .overlay(
                                    RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                        .stroke(
                                            viewModel.selectedEmoji == emoji
                                                ? Color(hex: viewModel.accentColor)
                                                : Color.clear,
                                            lineWidth: 2
                                        )
                                )
                                .scaleEffect(viewModel.selectedEmoji == emoji ? 1.1 : 1.0)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Privacy Toggle

    private var privacyToggle: some View {
        HStack {
            Image(systemName: viewModel.isPrivate ? "lock.shield.fill" : "eye.fill")
                .font(.system(size: MeeshyIconSize.lg))
                .foregroundStyle(
                    LinearGradient(
                        colors: viewModel.isPrivate
                            ? [MeeshyColors.indigo500, MeeshyColors.indigo700]
                            : [MeeshyColors.success, MeeshyColors.successDeep],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: 32)

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(String(localized: "community.create.privacy.title", defaultValue: "Communauté privée", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                Text(viewModel.isPrivate ? String(localized: "community.settings.privacy.byInvitation", defaultValue: "Sur invitation", bundle: .module) : String(localized: "community.settings.privacy.openToAll", defaultValue: "Ouverte à tous", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
            }

            Spacer()

            Toggle("", isOn: $viewModel.isPrivate)
                .tint(MeeshyColors.brandPrimary)
                .labelsHidden()
        }
        .padding(MeeshySpacing.mdPlus)
        .background(theme.backgroundSecondary.opacity(0.5))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .meeshyAnimation(MeeshyAnimation.springFast, value: viewModel.isPrivate)
    }

    // MARK: - Member Search Section

    private var memberSearchSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            Text(String(localized: "community.create.members.title", defaultValue: "Ajouter des membres", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold, design: .rounded))
                .foregroundStyle(theme.textSecondary)

            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: MeeshyIconSize.sm))
                    .foregroundStyle(theme.textMuted)
                TextField(String(localized: "community.create.members.search.placeholder", defaultValue: "Rechercher par nom ou username...", bundle: .module), text: $viewModel.memberSearch)
                    .textFieldStyle(.plain)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                    .textInputAutocapitalization(.never)

                if !viewModel.memberSearch.isEmpty {
                    Button {
                        viewModel.memberSearch = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: MeeshyIconSize.sm))
                            .foregroundStyle(theme.textMuted)
                    }
                    .accessibilityLabel(String(localized: "common.clear_input", bundle: .module))
                    .meeshyTransition(.opacity)
                }
            }
            .meeshyAnimation(MeeshyAnimation.springFast, value: viewModel.memberSearch.isEmpty)
            .padding(MeeshySpacing.md)
            .background(theme.backgroundSecondary.opacity(0.5))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))

            // Selected members badges
            if !viewModel.selectedMembers.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: MeeshySpacing.sm) {
                        ForEach(viewModel.selectedMembers, id: \.id) { user in
                            selectedMemberBadge(user)
                        }
                    }
                }
            }

            // Search results
            if viewModel.isSearchingMembers {
                HStack {
                    Spacer()
                    ProgressView()
                        .tint(MeeshyColors.brandPrimary)
                    Spacer()
                }
                .padding(.vertical, MeeshySpacing.sm)
                .meeshyTransition(.opacity)
            } else if !viewModel.searchResults.isEmpty {
                VStack(spacing: 0) {
                    ForEach(viewModel.searchResults, id: \.id) { user in
                        searchResultRow(user)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
                .meeshyTransition(.opacity)
            }
        }
        .meeshyAnimation(MeeshyAnimation.springFast, value: viewModel.isSearchingMembers)
        .meeshyAnimation(MeeshyAnimation.springFast, value: viewModel.searchResults.count)
    }

    private func selectedMemberBadge(_ user: UserSearchResult) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            Text(user.displayName ?? user.username)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold, design: .rounded))
                .foregroundStyle(Color.white)
            Button {
                meeshyWithAnimation(MeeshyAnimation.springFast, reduceMotion: reduceMotion) {
                    viewModel.selectedMembers.removeAll { $0.id == user.id }
                }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.8))
            }
            .accessibilityLabel(String(localized: "community.members.remove", bundle: .module))
        }
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.xsPlus)
        .background(
            LinearGradient(
                colors: [MeeshyColors.indigo500, MeeshyColors.indigo700],
                startPoint: .leading,
                endPoint: .trailing
            )
        )
        .clipShape(Capsule())
        .meeshyPopTransition()
    }

    private func searchResultRow(_ user: UserSearchResult) -> some View {
        let isSelected = viewModel.selectedMembers.contains { $0.id == user.id }
        return Button {
            meeshyWithAnimation(MeeshyAnimation.springFast, reduceMotion: reduceMotion) {
                if isSelected {
                    viewModel.selectedMembers.removeAll { $0.id == user.id }
                } else {
                    viewModel.selectedMembers.append(user)
                }
            }
        } label: {
            HStack(spacing: MeeshySpacing.md) {
                MeeshyAvatar(
                    name: user.username,
                    context: .userListItem,
                    avatarURL: user.avatar,
                    presenceState: user.servedPresence,
                    ring: user.avatarRing
                )

                VStack(alignment: .leading, spacing: 1) {
                    Text(user.displayName ?? user.username)
                        .meeshyScaledFont(MeeshyFont.labelSize, weight: .semibold, design: .rounded)
                        .foregroundStyle(theme.textPrimary)
                    Text("@\(user.username)")
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, design: .rounded))
                        .foregroundStyle(theme.textMuted)
                }

                Spacer()

                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .meeshyScaledFont(MeeshyIconSize.xl)
                        .foregroundStyle(MeeshyColors.successDeep)
                        .meeshyPopTransition()
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .background(
                isSelected
                    ? MeeshyColors.successDeep.opacity(0.08)
                    : theme.backgroundSecondary.opacity(0.3)
            )
        }
    }

    // MARK: - Create Button

    private var createButton: some View {
        Button {
            Task {
                let community = await viewModel.createCommunity()
                if let community {
                    onCreated?(community)
                }
            }
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                if viewModel.isCreating {
                    ProgressView()
                        .tint(.white)
                } else {
                    Image(systemName: "plus.circle.fill")
                }
                Text(String(localized: "community.create.button", defaultValue: "Créer la communauté", bundle: .module))
            }
            .font(.system(size: 16, weight: .semibold, design: .rounded))
            .foregroundStyle(Color.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                LinearGradient(
                    colors: viewModel.isValid
                        ? [MeeshyColors.indigo500, MeeshyColors.indigo700]
                        : [Color.gray.opacity(0.4)],
                    startPoint: .leading,
                    endPoint: .trailing
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md))
            .shadow(
                color: viewModel.isValid ? MeeshyColors.brandPrimary.opacity(0.3) : .clear,
                radius: 10, y: 4
            )
        }
        .disabled(!viewModel.isValid || viewModel.isCreating)
        .padding(.top, MeeshySpacing.sm)
    }
}
