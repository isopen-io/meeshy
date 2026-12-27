import SwiftUI
import MeeshySDK

// MARK: - La Boutique s'ouvre par le créateur (#24017)

/// **Les créateurs de la Boutique** : chacun avec les boutiques qu'il remplit — stickers, décorations,
/// achievements. Toucher un créateur ouvre sa fiche, d'où s'ouvrent ses boutiques ; la fiche d'un
/// pack s'empile au-dessus. La liste vient de la vitrine unique, servie depuis son dernier contenu
/// connu (rien n'attend le réseau quand elle a déjà été lue).
///
/// **Un seul créateur : pas de liste** (#26352). Ses boutiques paraissent ici même, stickers d'abord ;
/// la liste revient d'elle-même dès qu'un second créateur signe un pack (`PackShopLanding`). Une
/// porte qui nomme les stickers arrive dans sa boutique de stickers, ou garde la vitrine de l'hôte.
public struct PackCreatorsView<Vitrine: View>: View {
    @StateObject private var store: PackShopStore
    @StateObject private var showcase: PackShowcaseModel
    @State private var opened: PackPublisherRef?
    private let language: String
    private let usageText: ((FrameUsage) -> String)?
    private let rankName: ((GloryRank) -> String)?
    private let onEarnMeeshes: (() -> Void)?
    private let designs: (any PackElementDesignProviding)?
    private let door: PackShopDoor
    private let inset: CGFloat
    private let vitrine: Vitrine

    /// `door` : par où l'on entre (sans domaine, ou en nommant les stickers). `inset` : la marge de la page,
    /// que la vitrine de l'hôte ne reçoit pas — elle porte la sienne. `vitrine` : ce que montre une porte
    /// qui garde sa vitrine filtrée, quand aucun créateur seul n'y répond.
    @MainActor
    public init(language: String = "fr", usageText: ((FrameUsage) -> String)? = nil,
                rankName: ((GloryRank) -> String)? = nil, store: PackShopStore? = nil,
                designs: (any PackElementDesignProviding)? = nil, onEarnMeeshes: (() -> Void)? = nil,
                door: PackShopDoor = PackShopDoor(), inset: CGFloat = 0,
                @ViewBuilder vitrine: () -> Vitrine) {
        self.language = language
        self.usageText = usageText
        self.rankName = rankName
        self.onEarnMeeshes = onEarnMeeshes
        self.designs = designs
        self.door = door
        self.inset = inset
        self.vitrine = vitrine()
        _store = StateObject(wrappedValue: store ?? PackShopStore())
        _showcase = StateObject(wrappedValue: PackShowcaseModel(designs: designs, language: language))
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            page
        }
        .task { if PackShopLanding.readsCreators(door) { await store.load() } }
        .packShowcase(showcase) { context(for: $0) }
        .sheet(item: $opened) { publisher in
            PackDetailStack(model: showcase, root: .publisher(publisher)) { context(for: $0) }
        }
    }

    @ViewBuilder
    private var page: some View {
        switch PackShopLanding.resolve(door: door, state: store.state, loadFailed: store.loadFailed) {
        case .vitrine:
            vitrine
        case .unavailable:
            framed { PublisherShopRetry { Task { await store.load() } } }
        case .loading:
            framed {
                ForEach(0..<3, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .fill(Color.primary.opacity(0.06))
                        .frame(height: 72)
                }
                .accessibilityHidden(true)
            }
        case .creatorShops(let creator, let opening):
            framed {
                PublisherShopsBrowser(creator: creator, opening: opening, language: language, usageText: usageText,
                                      rankName: rankName, designs: designs, onEarnMeeshes: onEarnMeeshes)
            }
        case .creators(let creators):
            framed {
                if creators.isEmpty {
                    Text(String(localized: "shop.empty", defaultValue: "Rien à découvrir ici pour l’instant.", bundle: .module))
                        .font(MeeshyFont.relative(13))
                        .foregroundStyle(.secondary)
                }
                ForEach(creators) { creator in
                    PackCreatorRow(creator: creator) { opened = creator.publisher }
                }
            }
        }
    }

    private func framed<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            content()
        }
        .padding(.horizontal, inset)
    }

    private func context(for domain: PackDomain) -> PackShowcaseContext {
        PackShowcaseContext.reading(store, domain: domain, language: language, usageText: usageText,
                                    rankName: rankName, onEarnMeeshes: onEarnMeeshes)
    }
}

/// Un créateur dans la liste : son nom, sa vérification, les boutiques qu'il remplit.
struct PackCreatorRow: View {
    let creator: PublisherDirectoryEntry
    let onOpen: () -> Void

    var body: some View {
        Button {
            onOpen()
        } label: {
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: creator.publisher.official ? "sparkles" : "paintpalette")
                    .font(MeeshyFont.relative(18, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(MeeshyColors.brandGradient))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(creator.publisher.name)
                            .font(MeeshyFont.relative(16, weight: .semibold, design: .rounded))
                            .foregroundStyle(.primary)
                        if creator.publisher.verified {
                            Image(systemName: "checkmark.seal.fill")
                                .foregroundStyle(MeeshyColors.indigo500)
                                .accessibilityHidden(true)
                        }
                    }
                    Text(Self.shopsLine(creator.shops))
                        .font(MeeshyFont.relative(12))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward")
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .padding(MeeshySpacing.md)
            .frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(Color.primary.opacity(0.05)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Self.voiceOver(creator))
        .accessibilityHint(String(localized: "shop.publisher.open.hint", defaultValue: "Ouvre la page de l’éditeur", bundle: .module))
        .accessibilityIdentifier("shop.creator.\(creator.publisher.slug)")
    }

    /// « Stickers · Décorations · Achievements » : les boutiques que le créateur remplit, seulement.
    static func shopsLine(_ shops: [PublisherShopKind]) -> String {
        shops.map(\.title).joined(separator: " · ")
    }

    static func voiceOver(_ creator: PublisherDirectoryEntry) -> String {
        let verified = String(localized: "shop.publisher.verified", defaultValue: "éditeur vérifié", bundle: .module)
        let name = creator.publisher.verified ? creator.publisher.name + ", " + verified : creator.publisher.name
        return name + ", " + shopsLine(creator.shops)
    }
}
