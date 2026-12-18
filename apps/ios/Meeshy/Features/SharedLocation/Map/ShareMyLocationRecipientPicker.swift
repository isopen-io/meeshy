import SwiftUI
import MeeshySDK
import MeeshyUI

struct ShareMyLocationRecipientPicker: View {
    static let accessibilityIdentifier = "sharedLocation.share.recipients"

    let recipients: [ShareMyLocationRecipient]
    let recents: [String]
    let chosen: Set<String>
    let onToggle: (String) -> Void

    @State private var query = ""
    @State private var requested: MeeshySectionRailItem<ShareRecipientSection> = .all

    var body: some View {
        let board = ShareRecipientBoard(recipients: recipients, recents: recents, requested: requested, query: query)
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshyField(ShareMyLocationCopy.searchLabel, text: query, input: .search,
                        prompt: ShareMyLocationCopy.searchPrompt, onChange: { query = $0 })
                .accessibilityIdentifier(Self.accessibilityIdentifier + ".search")
            if board.rail.showsRail {
                ShareMyLocationRecipientRail(board: board, onSelect: { requested = $0 })
            }
            if board.people.isEmpty {
                MeeshyNote(ShareMyLocationCopy.searchNone, lead: MeeshyNoteLead.none)
            } else {
                ShareMyLocationRecipientList(people: board.people, chosen: chosen, onToggle: onToggle)
            }
        }
        .accessibilityIdentifier(Self.accessibilityIdentifier)
    }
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
        let identifier = ShareMyLocationRecipientPicker.accessibilityIdentifier + ".rail"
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

private struct ShareMyLocationRecipientList: View {
    let people: [ShareMyLocationRecipient]
    let chosen: Set<String>
    let onToggle: (String) -> Void

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(people) { person in
                ShareMyLocationRecipientRow(person: person, isChosen: chosen.contains(person.userId),
                                            onToggle: { onToggle(person.userId) })
                    .equatable()
            }
        }
        .padding(.horizontal, -CGFloat(MeeshyPersonRowRecipe.leadingMargin))
    }
}

private struct ShareMyLocationRecipientRow: View, Equatable {
    let person: ShareMyLocationRecipient
    let isChosen: Bool
    let onToggle: () -> Void

    nonisolated static func == (lhs: ShareMyLocationRecipientRow, rhs: ShareMyLocationRecipientRow) -> Bool {
        lhs.person == rhs.person && lhs.isChosen == rhs.isChosen
    }

    var body: some View {
        MeeshyPersonRow(
            title: person.name,
            subtitle: ShareRecipientDetails.line(username: person.username,
                                                 circleTitle: person.circle.map { CircleLevelNames.title(of: $0) }),
            subtitleImage: person.circle.map { PersonLocationCard.circleSymbol($0) },
            selection: .multiple(isChosen),
            selectedLabel: ShareMyLocationCopy.rowChosen,
            onPress: onToggle,
            avatar: { ShareMyLocationRecipientAvatar(recipient: person, side: CGFloat(MeeshyPersonRowRecipe.avatarSize(for: .regular))) }
        )
        .accessibilityIdentifier(ShareMyLocationRecipientPicker.accessibilityIdentifier + ".row." + person.userId)
    }
}
