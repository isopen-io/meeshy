import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La liste à cocher** de « Partager ma position » (#22733, #24829) : la recherche et le rail de tri restent en tête,
/// et la liste est la SEULE zone qui défile — la barre d'action de la feuille reste visible sous elle. `leading` se pose
/// en tête du défilement (la carte du point choisi à la main).
struct ShareMyLocationRecipientPicker<Leading: View>: View {
    static var accessibilityIdentifier: String { ShareMyLocationRecipientPickerID.root }

    let recipients: [ShareMyLocationRecipient]
    let recents: [String]
    let chosen: Set<String>
    let onToggle: (String) -> Void
    private let leading: () -> Leading

    @State private var query = ""
    @State private var requested: MeeshySectionRailItem<ShareRecipientSection> = .all

    init(recipients: [ShareMyLocationRecipient], recents: [String], chosen: Set<String>, onToggle: @escaping (String) -> Void,
         @ViewBuilder leading: @escaping () -> Leading) {
        self.recipients = recipients
        self.recents = recents
        self.chosen = chosen
        self.onToggle = onToggle
        self.leading = leading
    }

    var body: some View {
        let board = ShareRecipientBoard(recipients: recipients, recents: recents, requested: requested, query: query)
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
/// deux fois plus de monde par écran. Chaque tuile porte trois gestes : ○ choisir, ✈ envoyer ma position en direct dans
/// notre conversation privée, › ouvrir son profil, par-dessus la feuille.
private struct ShareMyLocationRecipientList: View {
    static let columns = 2

    let people: [ShareMyLocationRecipient]
    let chosen: Set<String>
    let onToggle: (String) -> Void

    @State private var sendingTo: ShareMyLocationRecipient?
    @State private var profileUser: ProfileSheetUser?

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.sm, alignment: .top),
                                 count: Self.columns),
                  alignment: .leading, spacing: MeeshySpacing.sm) {
            ForEach(people) { person in
                ShareMyLocationRecipientTile(person: person, isChosen: chosen.contains(person.userId),
                                             onToggle: { onToggle(person.userId) },
                                             onSend: { sendingTo = person },
                                             onOpenProfile: { profileUser = ShareMyLocationRecipientTileCopy.profile(of: person) })
                    .equatable()
            }
        }
        .confirmationDialog(sendingTo.map { ShareMyLocationRecipientTileCopy.sendTitle(name: $0.name) } ?? "",
                            isPresented: Binding(get: { sendingTo != nil }, set: { if !$0 { sendingTo = nil } }),
                            titleVisibility: .visible, presenting: sendingTo) { person in
            ForEach(LiveLocationShareOffer.durations, id: \.self) { minutes in
                Button(LiveLocationShareCopy.durationAccessibility(minutes: minutes)) {
                    Task { await LiveLocationDirectSend.run(to: person.userId, durationMinutes: minutes) }
                }
            }
        } message: { _ in
            Text(ShareMyLocationRecipientTileCopy.sendMessage)
        }
        .profileCover(item: $profileUser) { user in
            UserProfileSheet(user: user, presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                             postsContent: ProfilePostsOpener.postsContent { profileUser = nil }, dependencies: .live)
        }
    }
}

private struct ShareMyLocationRecipientTile: View, Equatable {
    let person: ShareMyLocationRecipient
    let isChosen: Bool
    let onToggle: () -> Void
    let onSend: () -> Void
    let onOpenProfile: () -> Void

    nonisolated static func == (lhs: ShareMyLocationRecipientTile, rhs: ShareMyLocationRecipientTile) -> Bool {
        lhs.person == rhs.person && lhs.isChosen == rhs.isChosen
    }

    private var accent: Color { MeeshyColors.indigo500 }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Button(action: onToggle) {
                HStack(spacing: MeeshySpacing.sm) {
                    ShareMyLocationRecipientAvatar(recipient: person, side: 36)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(person.name)
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                            .foregroundStyle(Color.primary)
                            .lineLimit(2)
                        if let detail = ShareRecipientDetails.line(username: person.username,
                                                                   circleTitle: person.circle.map { CircleLevelNames.title(of: $0) }) {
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
            .accessibilityAddTraits(isChosen ? .isSelected : [])
            .accessibilityHint(isChosen ? ShareMyLocationCopy.rowChosen : "")
            HStack(spacing: 0) {
                gesture(isChosen ? "checkmark.circle.fill" : "circle", label: ShareMyLocationRecipientTileCopy.choose(person.name),
                        id: "choose", action: onToggle)
                gesture("paperplane", label: ShareMyLocationRecipientTileCopy.send(person.name), id: "send", action: onSend)
                Spacer(minLength: 0)
                gesture("chevron.right", label: ShareMyLocationRecipientTileCopy.openProfile(person.name),
                        id: "profile", action: onOpenProfile)
            }
        }
        .padding(MeeshySpacing.sm)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .strokeBorder(isChosen ? accent : Color.clear, lineWidth: 1.5)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + ".row." + person.userId)
    }

    private func gesture(_ symbol: String, label: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(symbol == "chevron.right" ? Color.secondary : accent)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(ShareMyLocationRecipientPickerID.root + "." + id + "." + person.userId)
    }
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

    static var sendMessage: String {
        String(localized: "sharedLocation.share.tile.sendMessage",
               defaultValue: "La carte part dans votre conversation privée et suit votre position pendant la durée choisie.",
               bundle: .main)
    }

    static func profile(of person: ShareMyLocationRecipient) -> ProfileSheetUser {
        ProfileSheetUser(userId: person.userId, username: person.username ?? "", displayName: person.name,
                         avatarURL: person.avatarURL)
    }
}
