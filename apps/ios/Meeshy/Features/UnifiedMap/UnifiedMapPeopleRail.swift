import SwiftUI
import MeeshySDK
import MeeshyUI

/// LE RAIL, INDEX DES PERSONNES (#21325, vues A1 et P1), au bord de tête (à droite en RTL) : moi, les personnes dans
/// l'ordre du rail, puis, estompés, les partages qui viennent de finir. Côté publications il se replie en poignée.
/// Une liste pour VoiceOver ; des valeurs et des closures, aucun modèle observé.
struct UnifiedMapPeopleRail: View {
    let isExpanded: Bool
    let entries: [UnifiedMapRailEntry]
    let faces: [String: UnifiedMapPersonFace]
    /// Mon visage en tête de rail ; `nil` : la pastille « moi » montre le glyphe de position.
    let me: UnifiedMapPersonFace?
    let onMe: () -> Void
    let onPerson: (String) -> Void
    /// Toucher un partage fini : l'hôte propose de redemander.
    let onEnded: (String) -> Void
    let onExpand: () -> Void

    static let avatarSize: CGFloat = 36
    static let width: CGFloat = MeeshyControlSize.tapTarget + MeeshySpacing.sm * 2

    var body: some View {
        Group {
            if isExpanded {
                expanded
            } else {
                handle
            }
        }
        .meeshyGlass(in: Capsule(), tone: .theme)
    }

    private var expanded: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(spacing: MeeshySpacing.xsPlus) {
                ForEach(entries) { entry in
                    UnifiedMapRailCell(entry: entry, face: entry.kind == .me ? me : faces[entry.id],
                                       onTap: { tapped(entry) })
                        .equatable()
                }
            }
            .padding(.vertical, MeeshySpacing.sm)
        }
        .frame(width: Self.width)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(UnifiedMapPeopleCopy.railLabel)
        .accessibilityIdentifier("unifiedMap.rail")
    }

    private var handle: some View {
        let summary = UnifiedMapRailModel.handle(rail: entries.filter { $0.kind == .person }.map(\.id))
        return Button(action: onExpand) {
            VStack(spacing: MeeshySpacing.xsPlus) {
                if let leadId = summary.leadId, let face = faces[leadId] {
                    UnifiedMapPersonAvatar(userId: leadId, face: face, size: Self.avatarSize)
                        .allowsHitTesting(false)
                } else {
                    Image(systemName: "person.2.fill")
                        .foregroundStyle(ThemeManager.shared.textSecondary)
                }
                if summary.others > 0 {
                    Text(verbatim: "+\(summary.others)")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(ThemeManager.shared.textPrimary)
                }
            }
            .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
            .padding(MeeshySpacing.sm)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(UnifiedMapPeopleCopy.railHandle)
        .accessibilityIdentifier("unifiedMap.rail.handle")
    }

    private func tapped(_ entry: UnifiedMapRailEntry) {
        switch entry.kind {
        case .me: onMe()
        case .person: onPerson(entry.id)
        case .ended: onEnded(entry.id)
        }
    }
}

/// Une cellule du rail : un avatar dans une cible de 44 pt. Comparée sur ses valeurs : un rail qui ne change pas ne se
/// redessine pas.
struct UnifiedMapRailCell: View, Equatable {
    let entry: UnifiedMapRailEntry
    let face: UnifiedMapPersonFace?
    let onTap: () -> Void

    static func == (lhs: UnifiedMapRailCell, rhs: UnifiedMapRailCell) -> Bool {
        lhs.entry == rhs.entry && lhs.face == rhs.face
    }

    var body: some View {
        Button(action: onTap) {
            avatar
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .opacity(entry.kind == .ended ? MeeshyOpacity.heavy : 1)
                .overlay {
                    if entry.isSelected {
                        Circle().strokeBorder(MeeshyColors.brandPrimary, lineWidth: MeeshyBorder.strong)
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(entry.isSelected ? [.isButton, .isSelected] : .isButton)
    }

    @ViewBuilder
    private var avatar: some View {
        if let face {
            UnifiedMapPersonAvatar(userId: entry.id, face: face, size: UnifiedMapPeopleRail.avatarSize)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        } else {
            Image(systemName: entry.kind == .me ? "location.fill" : "person.fill")
                .foregroundStyle(ThemeManager.shared.textSecondary)
                .accessibilityHidden(true)
        }
    }

    private var label: String {
        guard entry.kind != .me else { return UnifiedMapPeopleCopy.railMe }
        return face.map { $0.spoken.isEmpty ? $0.name : $0.spoken } ?? LocationMapCopy.someone
    }
}
