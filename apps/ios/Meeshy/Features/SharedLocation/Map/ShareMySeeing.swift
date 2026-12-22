import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les deux faces de « Partager ma position » (#24948) : tout le monde, pour ajouter une personne au partage ; ceux
/// qui me voient, pour savoir depuis quand et pour combien de temps.
nonisolated enum ShareMyLocationTab: String, Hashable, Sendable, CaseIterable {
    case all
    case seeing

    /// Un partage court déjà : la feuille s'ouvre sur ceux qui me voient. Sinon, sur tout le monde.
    static func opening(isSharing: Bool) -> ShareMyLocationTab { isSharing ? .seeing : .all }
}

/// Une personne qui voit ma position : par un partage (sa précision, son début s'il est connu d'ici, son terme), ou
/// parce qu'elle est de mon Sang et me voit en direct sans terme.
nonisolated struct ShareMySeeingRow: Equatable, Identifiable, Sendable {
    let person: ShareMyLocationRecipient
    /// `nil` : elle me voit par le Sang, sans partage à régler.
    let precision: SharedLocationPrecision?
    let since: Date?
    /// `nil` : jusqu'à ce que j'arrête.
    let until: Date?

    var id: String { person.userId }
    var isShare: Bool { precision != nil }
}

/// **Qui me voit**, en valeurs. En fantôme, personne — Sang compris ; mes partages reprendront avec moi.
nonisolated enum ShareMySeeing {
    struct Share: Equatable, Sendable {
        let userId: String
        let precision: SharedLocationPrecision
        let since: Date?
        let until: Date?
    }

    @MainActor
    static func shares(of roster: SharedLocationRoster, now: Date) -> [Share] {
        let live = roster.pruned(now: now)
        return live.recipients.compactMap { recipient in
            live.entry(for: recipient.userId).map { entry in
                Share(userId: recipient.userId, precision: entry.precision, since: entry.since,
                      until: entry.isOpenEnded ? nil : entry.until)
            }
        }
    }

    static func rows(shares: [Share], known: [ShareMyLocationRecipient], someone: String, isGhost: Bool,
                     now: Date) -> [ShareMySeeingRow] {
        guard !isGhost else { return [] }
        let knownById = Dictionary(known.map { ($0.userId.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        let live = shares.filter { share in share.until.map { $0 > now } ?? true }
        let shared = live.map { share -> ShareMySeeingRow in
            let person = knownById[share.userId.lowercased()]
                ?? ShareMyLocationRecipient(userId: share.userId, name: someone, circle: nil)
            return ShareMySeeingRow(person: person, precision: share.precision, since: share.since, until: share.until)
        }
        let sharedIds = Set(shared.map { $0.id.lowercased() })
        let bloods = known
            .filter { $0.circle == .blood && !sharedIds.contains($0.userId.lowercased()) }
            .map { ShareMySeeingRow(person: $0, precision: nil, since: nil, until: nil) }
        let byId = Dictionary((shared + bloods).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return ShareRecipientBoard.ordered((shared + bloods).map(\.person)).compactMap { byId[$0.userId] }
    }

    /// Les minutes qui restent, arrondies vers le haut : un partage qui court encore n'affiche jamais zéro.
    static func remainingMinutes(until: Date, now: Date) -> Int {
        max(1, Int((until.timeIntervalSince(now) / 60).rounded(.up)))
    }

    /// Seule la ligne dont l'arrêt attend la passerelle attend (#25808) : les autres restent vivantes, et un second
    /// toucher sur celle-ci ne repart pas.
    static func isStopping(_ rowId: String, busyId: String?) -> Bool {
        busyId == rowId
    }
}

/// Les mots de « Me voient » (sept langues dans `Localizable.xcstrings`).
enum ShareMySeeingCopy {
    static var tabsLabel: String {
        String(localized: "locationMap.share.tab.label", defaultValue: "Personnes à montrer", bundle: .main)
    }

    static func title(_ tab: ShareMyLocationTab, seeing: Int, locale: Locale) -> String {
        switch tab {
        case .all: return String(localized: "locationMap.share.tab.all", defaultValue: "Tous", bundle: .main)
        case .seeing:
            let name = String(localized: "locationMap.share.tab.seeing", defaultValue: "Me voient", bundle: .main)
            return seeing > 0 ? SectionRailCopy.title(name, count: seeing) : name
        }
    }

    static var none: String {
        String(localized: "locationMap.share.seeing.none", defaultValue: "Personne ne voit ta position pour l'instant.",
               bundle: .main)
    }

    static var ghost: String {
        String(localized: "locationMap.share.seeing.ghost", defaultValue: "En fantôme, personne ne voit ta position.",
               bundle: .main)
    }

    static var blood: String {
        String(localized: "locationMap.share.seeing.blood", defaultValue: "En direct, sans terme", bundle: .main)
    }

    static var untilStopped: String {
        String(localized: "locationMap.share.seeing.untilStopped", defaultValue: "jusqu'à l'arrêt", bundle: .main)
    }

    static func since(_ date: Date, locale: Locale) -> String {
        String(format: String(localized: "locationMap.share.seeing.since", defaultValue: "Depuis %@", bundle: .main),
               date.formatted(Date.FormatStyle(time: .shortened).locale(locale)))
    }

    static func stop(_ name: String) -> String {
        String(format: String(localized: "locationMap.share.seeing.stop", defaultValue: "Arrêter le partage avec %@",
                              bundle: .main), name)
    }

    static var stopping: String {
        String(localized: "locationMap.share.seeing.stopping", defaultValue: "Arrêt en cours", bundle: .main)
    }

    /// « Depuis 14:05 · encore 1 h 20 », « encore 42 min » quand le début n'est pas connu d'ici, « En direct, sans
    /// terme » pour un Sang qui me voit sans partage.
    static func detail(_ row: ShareMySeeingRow, now: Date, locale: Locale) -> String {
        guard row.isShare else { return blood }
        let end = row.until.map { LocationMapCopy.remaining(minutes: ShareMySeeing.remainingMinutes(until: $0, now: now)) }
            ?? untilStopped
        return ([row.since.map { since($0, locale: locale) }].compactMap { $0 } + [end]).joined(separator: " · ")
    }
}

/// **Ceux qui me voient** : chacun à la couleur de son profil, depuis quand et pour combien de temps, la précision en un
/// signe, la batterie quand elle part avec, et « Arrêter » à un geste pour un partage.
struct ShareMySeeingList: View {
    let rows: [ShareMySeeingRow]
    let isGhost: Bool
    let sharesBattery: Bool
    /// La ligne dont l'arrêt attend la passerelle : elle seule attend, les autres restent vivantes.
    let busyId: String?
    /// L'issue du dernier arrêt, dite sous sa ligne.
    @Binding var note: AnchoredOutcomeNote?
    let onStop: (String) -> Void

    @State private var notedId: String?
    @Environment(\.locale) private var locale

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                if rows.isEmpty {
                    MeeshyNote(isGhost ? ShareMySeeingCopy.ghost : ShareMySeeingCopy.none,
                               lead: .systemImage(isGhost ? "theatermasks" : "eye.slash"))
                } else {
                    TimelineView(.periodic(from: .now, by: 30)) { context in
                        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                            ForEach(rows) { row in
                                ShareMySeeingRowView(row: row,
                                                     detail: ShareMySeeingCopy.detail(row, now: context.date, locale: locale),
                                                     sharesBattery: sharesBattery,
                                                     isStopping: ShareMySeeing.isStopping(row.id, busyId: busyId),
                                                     onStop: {
                                                         notedId = row.id
                                                         onStop(row.id)
                                                     })
                                if notedId == row.id { InlineOutcomeNote(note: $note) }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.bottom, MeeshySpacing.md)
        }
        .frame(maxHeight: .infinity)
        .accessibilityIdentifier("sharedLocation.share.seeing")
    }
}

private struct ShareMySeeingRowView: View {
    let row: ShareMySeeingRow
    let detail: String
    let sharesBattery: Bool
    let isStopping: Bool
    let onStop: () -> Void

    private var accentColor: String { ShareRecipientDetails.accentHex(of: row.person) }

    var body: some View {
        let tint = Color(hex: accentColor)
        HStack(spacing: MeeshySpacing.sm) {
            ShareMyLocationRecipientAvatar(recipient: row.person, side: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.person.name)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                Text(detail)
                    .meeshyScaledFont(MeeshyFont.captionSize)
                    .foregroundStyle(Color.secondary)
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            if let precision = row.precision {
                LocationPrecisionGlyph(precision: precision, tint: tint)
                if sharesBattery {
                    Image(systemName: "battery.50")
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(tint)
                        .accessibilityLabel(UnifiedMapSelfCopy.battery)
                }
                Button(action: onStop) {
                    ZStack {
                        if isStopping {
                            MeeshyProgressRing(progress: nil, label: nil, diameter: MeeshyIconSize.lg, showsPercent: false)
                        } else {
                            Image(systemName: "location.slash")
                                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                                .foregroundStyle(MeeshyColors.error)
                        }
                    }
                    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isStopping)
                .accessibilityLabel(ShareMySeeingCopy.stop(row.person.name))
                .accessibilityValue(isStopping ? ShareMySeeingCopy.stopping : "")
                .accessibilityIdentifier("sharedLocation.share.seeing.stop." + row.id)
            }
        }
        .padding(MeeshySpacing.sm)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous), tone: .theme)
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .strokeBorder(tint.opacity(0.55), lineWidth: 1)
        )
        .accessibilityIdentifier("sharedLocation.share.seeing.row." + row.id)
    }
}
