import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une publication dans la liste d'une zone : son contenu dans la langue du lecteur (Prisme), son type, et sa distance
/// à MOI, calculée sur l'appareil depuis le point que son auteur a consenti.
struct UnifiedMapZonePublication: Identifiable {
    let post: FeedPost
    let kind: PublicationKind
    let distanceMeters: Double?

    var id: String { post.id }

    /// Les lignes des publications servies. Une publication sans point consenti ou d'un type sans couche n'en a pas.
    static func rows(_ posts: [NearbyPost], me: UnifiedMapPoint?,
                     preferredLanguages: [String]) -> [UnifiedMapZonePublication] {
        posts.compactMap { served in
            UnifiedMapPublicationPin(served).map { pin in
                UnifiedMapZonePublication(
                    post: served.post.toFeedPost(preferredLanguages: preferredLanguages),
                    kind: pin.kind,
                    distanceMeters: me.map { me in
                        LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                                        toLatitude: pin.point.latitude, toLongitude: pin.point.longitude)
                    }
                )
            }
        }
    }
}

/// LA FEUILLE D'UNE ZONE (#21324, vues P3 et P3 bis) : son intitulé (« surtout des réels », jamais un compte), puis un
/// choix — ses publications, ou mes amis, mes proches, mon sang, de la plus proche de la zone à la plus éloignée.
/// Toucher une publication l'ouvre ; toucher une personne la choisit et repasse côté amis. Chaque personne porte
/// l'avatar complet du rail et des épingles (contour de story, décor — #21397). Des valeurs et des closures : la vue ne
/// connaît ni le modèle ni un service.
struct UnifiedMapZoneSheet: View {
    let headline: UnifiedMapZoneHeadline
    let publications: [UnifiedMapZonePublication]
    let isLoadingPublications: Bool
    /// Les visages complets des personnes localisées, ceux du rail.
    let faces: [String: UnifiedMapPersonFace]
    let peopleByTab: [UnifiedMapZoneTab: [UnifiedMapZonePersonRow]]
    let onOpenPublication: (String) -> Void
    let onPickPerson: (String) -> Void
    let onClose: () -> Void

    static let avatarSize: CGFloat = 44

    @State private var tab: UnifiedMapZoneTab = .publications
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.locale) private var locale

    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            header
            MeeshySegmented(UnifiedMapPublicationCopy.zoneTitle, selection: $tab,
                            options: UnifiedMapZoneTab.allCases.map { tab in
                                MeeshySegmentedOption(id: tab, title: UnifiedMapPublicationCopy.tab(tab))
                            }, role: .tabs, tone: .theme)
            ScrollView {
                LazyVStack(spacing: MeeshySpacing.sm) {
                    content
                }
                .padding(.bottom, MeeshySpacing.xl)
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.lg)
        .accessibilityIdentifier("unifiedMap.zone.sheet")
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(UnifiedMapPublicationCopy.zoneTitle)
                    .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                Text(UnifiedMapPublicationCopy.headline(headline))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            MeeshyGlassButton(systemImage: "xmark", label: UnifiedMapPublicationCopy.zoneClose, size: .s36,
                              action: onClose)
        }
    }

    @ViewBuilder
    private var content: some View {
        if tab == .publications {
            publicationRows
        } else {
            personRows(peopleByTab[tab] ?? [])
        }
    }

    @ViewBuilder
    private var publicationRows: some View {
        if publications.isEmpty, isLoadingPublications {
            UnifiedMapZoneSkeleton(isDark: isDark)
        } else if publications.isEmpty {
            emptyLine(UnifiedMapPublicationCopy.empty(.publications))
        } else {
            ForEach(publications) { publication in
                NearbyPostRow(post: publication.post, distanceMeters: publication.distanceMeters,
                              onOpen: { onOpenPublication(publication.id) })
                    .overlay(alignment: .bottomTrailing) {
                        UnifiedMapKindTag(kind: publication.kind)
                            .padding(MeeshySpacing.sm)
                    }
            }
        }
    }

    @ViewBuilder
    private func personRows(_ rows: [UnifiedMapZonePersonRow]) -> some View {
        if rows.isEmpty {
            emptyLine(UnifiedMapPublicationCopy.empty(tab))
        } else {
            ForEach(rows) { row in
                MeeshyPersonRow(
                    title: row.name,
                    subtitle: UnifiedMapPublicationCopy.distances(row, locale: locale),
                    levelImage: PersonLocationCard.circleSymbol(row.circle),
                    levelLabel: CircleLevelNames.title(of: row.circle),
                    showsDivider: row.id != rows.last?.id,
                    onPress: { onPickPerson(row.id) },
                    avatar: {
                        UnifiedMapPersonAvatar(
                            userId: row.id,
                            face: faces[row.id] ?? UnifiedMapPersonFace(name: row.name, avatarURL: row.avatarURL),
                            size: Self.avatarSize)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    },
                    trailing: { EmptyView() }
                )
                .accessibilityIdentifier("unifiedMap.zone.person.\(row.id)")
            }
        }
    }

    private func emptyLine(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize))
            .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, MeeshySpacing.lg)
    }
}

/// L'étiquette de type d'une publication : son nom ET sa teinte.
struct UnifiedMapKindTag: View {
    let kind: PublicationKind

    var body: some View {
        Text(UnifiedMapPublicationCopy.kindTag(kind))
            .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .bold))
            .foregroundStyle(MeeshyColors.indigo950)
            .padding(.horizontal, MeeshySpacing.sm)
            .padding(.vertical, MeeshySpacing.xxs)
            .background(UnifiedMapKindChip.color(of: kind), in: Capsule())
    }
}

/// Trois lignes d'attente, sur une zone dont rien n'est encore connu : jamais un indicateur plein écran.
struct UnifiedMapZoneSkeleton: View {
    static let rowHeight: CGFloat = 72
    static let rowCount = 3

    let isDark: Bool

    var body: some View {
        ForEach(0..<Self.rowCount, id: \.self) { _ in
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .fill(MeeshyColors.backgroundSecondary(isDark: isDark))
                .frame(height: Self.rowHeight)
        }
        .accessibilityHidden(true)
    }
}
