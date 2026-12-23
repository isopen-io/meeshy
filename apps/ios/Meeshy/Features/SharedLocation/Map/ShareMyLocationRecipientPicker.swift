import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La liste à cocher** de « Partager ma position » (#22733, #24829) : la recherche et le rail de tri restent en tête,
/// et la liste est la SEULE zone qui défile — la barre d'action de la feuille reste visible sous elle. `leading` se pose
/// en tête du défilement (la carte du point choisi à la main). Avec `searchesPlatform`, la recherche interroge aussi
/// l'annuaire de la plateforme, sous mes cercles (#25032) ; ce qu'elle trouve remonte par `onFound`.
struct ShareMyLocationRecipientPicker<Leading: View>: View {
    static var accessibilityIdentifier: String { ShareMyLocationRecipientPickerID.root }

    let recipients: [ShareMyLocationRecipient]
    let recents: [String]
    let chosen: Set<String>
    let onToggle: (String) -> Void
    private let searchesPlatform: Bool
    private let onFound: ([ShareMyLocationRecipient]) -> Void
    private let leading: () -> Leading

    @State private var query = ""
    @State private var requested: MeeshySectionRailItem<ShareRecipientSection> = .all
    @State private var found: [ShareMyLocationRecipient] = []

    init(recipients: [ShareMyLocationRecipient], recents: [String], chosen: Set<String>, onToggle: @escaping (String) -> Void,
         searchesPlatform: Bool = false, onFound: @escaping ([ShareMyLocationRecipient]) -> Void = { _ in },
         @ViewBuilder leading: @escaping () -> Leading) {
        self.recipients = recipients
        self.recents = recents
        self.chosen = chosen
        self.onToggle = onToggle
        self.searchesPlatform = searchesPlatform
        self.onFound = onFound
        self.leading = leading
    }

    var body: some View {
        let board = ShareRecipientBoard(recipients: recipients, recents: recents, requested: requested, query: query,
                                        found: found)
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                MeeshyField(ShareMyLocationCopy.searchLabel, text: query, input: .search,
                            prompt: ShareMyLocationCopy.searchPrompt, onChange: { query = $0 })
                    .accessibilityIdentifier(Self.accessibilityIdentifier + ".search")
                if board.rail.showsRail {
                    ShareMyLocationRecipientRail(board: board, onSelect: { requested = $0 })
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    leading()
                    if board.people.isEmpty {
                        MeeshyNote(ShareMyLocationCopy.searchNone, lead: MeeshyNoteLead.none)
                    } else {
                        ShareMyLocationRecipientList(people: board.people, chosen: chosen, onToggle: onToggle)
                    }
                }
                .padding(.horizontal, MeeshySpacing.xl)
                .padding(.bottom, MeeshySpacing.md)
            }
            .scrollDismissesKeyboard(.interactively)
            .frame(maxHeight: .infinity)
        }
        .accessibilityIdentifier(Self.accessibilityIdentifier)
        .task(id: query) { await searchPlatform(query) }
    }

    /// L'annuaire de la plateforme, une fois la frappe posée ; une recherche dépassée par la suivante ne sert rien.
    private func searchPlatform(_ text: String) async {
        guard searchesPlatform, ShareMyLocationPlatformSearch.searches(text) else {
            found = []
            return
        }
        do { try await Task.sleep(for: ShareMyLocationPlatformSearch.settle) } catch { return }
        guard let users = try? await UserService.shared.searchUsers(
                query: text.trimmingCharacters(in: .whitespacesAndNewlines),
                limit: ShareMyLocationPlatformSearch.limit, offset: 0),
              !Task.isCancelled else { return }
        let me = AuthManager.shared.currentUser?.id ?? ""
        let blocked = BlockService.shared.blockedUserIds
        found = users.filter { !blocked.contains($0.id) }.compactMap { ShareMyLocationRecipient.platform($0, me: me) }
        onFound(found)
    }
}

extension ShareMyLocationRecipientPicker where Leading == EmptyView {
    init(recipients: [ShareMyLocationRecipient], recents: [String], chosen: Set<String>, onToggle: @escaping (String) -> Void) {
        self.init(recipients: recipients, recents: recents, chosen: chosen, onToggle: onToggle, leading: { EmptyView() })
    }
}

/// Les identifiants que lisent les recettes : hors du type générique, qui ne porte pas de valeur statique stockée.
enum ShareMyLocationRecipientPickerID {
    static let root = "sharedLocation.share.recipients"
}

private struct ShareMyLocationRecipientRail: View {
    let board: ShareRecipientBoard
    let onSelect: (MeeshySectionRailItem<ShareRecipientSection>) -> Void

    var body: some View {
        MeeshyChipRow(
            board.rail.items.map(chip(for:)),
            selection: [board.rail.selection],
            label: ShareMyLocationCopy.railLabel,
            surface: .theme,
            size: .compact,
            onChange: { _, tapped in onSelect(tapped) }
        )
    }

    private func chip(
        for item: MeeshySectionRailItem<ShareRecipientSection>
    ) -> MeeshyChip<MeeshySectionRailItem<ShareRecipientSection>> {
        let identifier = ShareMyLocationRecipientPickerID.root + ".rail"
        switch item {
        case .all:
            return MeeshyChip(id: item, title: SectionRailCopy.all, accessibilityIdentifier: identifier + ".all")
        case .section(let section):
            let name = ShareMyLocationCopy.sectionTitle(section)
            let count = board.count(of: section)
            return MeeshyChip(
                id: item,
                title: SectionRailCopy.title(name, count: count),
                systemImage: section.level.map { PersonLocationCard.circleSymbol($0) },
                accessibilityLabel: SectionRailCopy.spoken(name, count: count),
                accessibilityIdentifier: identifier + "." + section.key
            )
        }
    }
}

/// **Les personnes en deux colonnes** (#24877), comme nos conversations en commun dans le profil (#24853) : on parcourt
/// deux fois plus de monde par écran. Toucher la tuile la choisit (son contour prend la couleur du profil, #24948) ; elle
/// porte deux gestes de plus : ✈ envoyer ma position en direct dans notre conversation privée, › ouvrir son profil.
private struct ShareMyLocationRecipientList: View {
    static let columns = 2

    let people: [ShareMyLocationRecipient]
    let chosen: Set<String>
    let onToggle: (String) -> Void

    @State private var profileUser: ProfileSheetUser?

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.sm, alignment: .top),
                                 count: Self.columns),
                  alignment: .leading, spacing: MeeshySpacing.sm) {
            ForEach(people) { person in
                ShareMyLocationRecipientTile(person: person, isChosen: chosen.contains(person.userId),
                                             onToggle: { onToggle(person.userId) },
                                             onSend: { minutes in
                                                 Task { await LiveLocationDirectSend.run(to: person.userId, durationMinutes: minutes) }
                                             },
                                             onOpenProfile: { profileUser = ShareMyLocationRecipientTileCopy.profile(of: person) })
                    .equatable()
            }
        }
        .profileCover(item: $profileUser) { user in
            UserProfileSheet(user: user,
                             moodEmoji: LiveProfileMoods.shared.mood(of: user.userId ?? ""),
                             onMoodTap: LiveProfileMoods.shared.moodTap(of: user.userId ?? ""),
                             presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                             postsContent: ProfilePostsOpener.postsContent { profileUser = nil }, dependencies: .live)
        }
    }
}

private struct ShareMyLocationRecipientTile: View, Equatable {
    let person: ShareMyLocationRecipient
    let isChosen: Bool
    let onToggle: () -> Void
    /// Envoyer ma position en direct, pour la durée choisie dans le menu ancré sur ✈ (#25808, règle 4).
    let onSend: (Int) -> Void
    let onOpenProfile: () -> Void

    nonisolated static func == (lhs: ShareMyLocationRecipientTile, rhs: ShareMyLocationRecipientTile) -> Bool {
        lhs.person == rhs.person && lhs.isChosen == rhs.isChosen
    }

    /// La couleur du profil de la personne : chaque tuile a la sienne (#24948).
    private var accentColor: String { ShareRecipientDetails.accentHex(of: person) }

    var body: some View {
        let tint = Color(hex: accentColor)
        let shape = RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Button(action: onToggle) {
                HStack(spacing: MeeshySpacing.sm) {
                    ShareMyLocationRecipientAvatar(recipient: person, side: 36)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(person.name)
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                            .foregroundStyle(isChosen ? tint : Color.primary)
                            .lineLimit(2)
                        if let detail = ShareRecipientDetails.line(
                            username: person.username,
                            circleTitle: person.reach == .conversation ? ShareMyLocationRecipientTileCopy.inConversation : nil) {
                            Text(detail)
                                .meeshyScaledFont(MeeshyFont.captionSize)
                                .foregroundStyle(Color.secondary)
                                .lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ShareMyLocationRecipientTileCopy.choose(person.name))
            .accessibilityAddTraits(isChosen ? .isSelected : [])
            .accessibilityHint(isChosen ? ShareMyLocationCopy.rowChosen : "")
            .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + ".choose." + person.userId)
            HStack(spacing: 0) {
                sendMenu(tint: tint)
                Spacer(minLength: 0)
                gesture("chevron.forward", label: ShareMyLocationRecipientTileCopy.openProfile(person.name),
                        id: "profile", tint: Color.secondary, action: onOpenProfile)
            }
        }
        .padding(MeeshySpacing.sm)
        .background(shape.fill(tint.opacity(isChosen ? ShareRecipientTileLaw.chosenWash : 0)))
        .meeshyGlass(in: shape, tone: .theme, isInteractive: true)
        .overlay(
            shape.strokeBorder(tint.opacity(ShareRecipientTileLaw.borderOpacity(isChosen: isChosen)),
                               lineWidth: ShareRecipientTileLaw.borderWidth(isChosen: isChosen))
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + ".row." + person.userId)
    }

    /// ✈ ouvre ses durées SUR lui : un menu ancré, jamais une fiche au bas de la grille.
    private func sendMenu(tint: Color) -> some View {
        Menu {
            Section {
                Text(ShareMyLocationRecipientTileCopy.sendMessage)
                ForEach(LiveLocationShareOffer.durations, id: \.self) { minutes in
                    Button(LiveLocationShareCopy.durationAccessibility(minutes: minutes)) { onSend(minutes) }
                }
            } header: {
                Text(ShareMyLocationRecipientTileCopy.sendTitle(name: person.name))
            }
        } label: {
            gestureGlyph("paperplane", tint: tint)
        }
        .accessibilityLabel(ShareMyLocationRecipientTileCopy.send(person.name))
        .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + ".send." + person.userId)
    }

    private func gestureGlyph(_ symbol: String, tint: Color) -> some View {
        Image(systemName: symbol)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
    }

    private func gesture(_ symbol: String, label: String, id: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) { gestureGlyph(symbol, tint: tint) }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + "." + id + "." + person.userId)
    }
}

/// **Ce qui dit qu'une tuile est choisie** (#24948) : son contour, à la couleur du profil — un filet discret au repos,
/// un trait franc une fois choisie, sur un voile de la même couleur. Aucune pastille à cocher.
nonisolated enum ShareRecipientTileLaw {
    static let chosenWash = 0.12

    static func borderWidth(isChosen: Bool) -> CGFloat { isChosen ? 2.5 : 1 }

    static func borderOpacity(isChosen: Bool) -> Double { isChosen ? 1 : 0.3 }
}

/// Les mots et les passages de la tuile.
enum ShareMyLocationRecipientTileCopy {
    static func choose(_ name: String) -> String {
        String(format: String(localized: "sharedLocation.share.tile.choose", defaultValue: "Choisir %@", bundle: .main), name)
    }

    static func send(_ name: String) -> String {
        String(format: String(localized: "sharedLocation.share.tile.send",
                              defaultValue: "Envoyer ma position en direct à %@", bundle: .main), name)
    }

    static func openProfile(_ name: String) -> String {
        String(format: String(localized: "sharedLocation.share.tile.profile", defaultValue: "Voir le profil de %@",
                              bundle: .main), name)
    }

    static func sendTitle(name: String) -> String { send(name) }

    /// Une personne de la plateforme, hors de mes cercles : ma position lui part dans notre conversation (#25032).
    static var inConversation: String {
        String(localized: "sharedLocation.share.tile.inConversation", defaultValue: "Dans votre conversation",
               bundle: .main)
    }

    static var sendMessage: String {
        String(localized: "sharedLocation.share.tile.sendMessage",
               defaultValue: "Votre position part en direct dans la conversation, le temps choisi.",
               bundle: .main)
    }

    static func profile(of person: ShareMyLocationRecipient) -> ProfileSheetUser {
        ProfileSheetUser(userId: person.userId, username: person.username ?? "", displayName: person.name,
                         avatarURL: person.avatarURL)
    }
}
