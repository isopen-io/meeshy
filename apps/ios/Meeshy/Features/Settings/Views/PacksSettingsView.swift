import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le lanceur de la vitrine (#10632)

/// **Porte la demande « ouvre la vitrine sur tel domaine »** de la porte (lien
/// profond, « Plus dans la boutique ») jusqu'à `SettingsView`, qui la consomme
/// une fois et présente `PacksSettingsView(initialDomain:)`.
@MainActor
final class PackShopLauncher: ObservableObject {
    nonisolated deinit {}
    static let shared = PackShopLauncher()

    struct Request: Equatable, Identifiable {
        let id = UUID()
        let domain: PackDomain?
        let pack: String?
        var page: PacksPage = .shop
    }

    @Published private(set) var pending: Request?

    func request(domain: PackDomain?, pack: String? = nil, page: PacksPage = .shop) {
        pending = Request(domain: domain, pack: pack, page: page)
    }

    func consume() -> Request? {
        defer { pending = nil }
        return pending
    }
}

// MARK: - Réglages › Boutique (#10150)

/// Les deux pages de la vitrine : ce qui s'acquiert, ce que j'ai (#16433).
enum PacksPage: Hashable, CaseIterable {
    case shop
    case mine
}

/// **Les deux Boutiques au même endroit** — Stickers et Cadres du jeu — à côté
/// du téléchargement automatique : un pack est d'abord des octets qu'on garde
/// sur l'appareil. « Mes packs » range ce qui est installé (#16433).
struct PacksSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.routerCommands) private var router
    @State private var domain: PackDomain
    @State private var page: PacksPage
    private let focusedPack: String?
    private let leadsToMinting: Bool
    /// La Boutique ouverte sans domaine s'ouvre par ses CRÉATEURS (#24017) ; un domaine demandé (lien
    /// profond, « Plus dans la boutique », fonds d'une conversation) garde sa vitrine filtrée.
    private let browsesCreators: Bool
    private var theme: ThemeManager { ThemeManager.shared }

    /// `initialDomain` ouvre la vitrine FILTRÉE (lien profond `meeshy://settings/packs?domaine=…`,
    /// « Plus dans la boutique ») ; absent, la vitrine s'ouvre sur les stickers (#10632).
    /// `focusedPack` met CE pack en avant (#10703) : sa rangée est centrée et contourée.
    /// `initialPage` ouvre directement « Mes packs » depuis un accès direct (#16433).
    /// `leadsToMinting` : un pack trop cher mène à la frappe des Meeshes (#20528) ; `false` quand la vitrine
    /// s'ouvre dans une autre feuille, d'où le Jeu s'ouvrirait derrière elle — la ligne dit alors l'écart seul.
    init(initialDomain: PackDomain? = nil, focusedPack: String? = nil, initialPage: PacksPage = .shop,
         leadsToMinting: Bool = true) {
        self.leadsToMinting = leadsToMinting
        self.browsesCreators = initialDomain == nil && focusedPack == nil
        let opened = initialDomain.flatMap { PackDomain.allCases.contains($0) ? $0 : nil } ?? .sticker
        _domain = State(initialValue: opened)
        _page = State(initialValue: initialPage)
        self.focusedPack = focusedPack
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "settings.packs.shop", defaultValue: "Boutique", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: MeeshyColors.brandPrimaryHex),
                backgroundColor: theme.backgroundPrimary,
                content: { content }
            )
        }
        .packOwnerProfile(PackOwnerProfileContext(
            presence: { PresenceManager.shared.knownPresenceState(for: $0) },
            dependencies: .live
        ))
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            Picker(String(localized: "settings.packs.page", defaultValue: "Page", bundle: .main), selection: $page) {
                Text(String(localized: "settings.packs.shop", defaultValue: "Boutique", bundle: .main)).tag(PacksPage.shop)
                Text(String(localized: "settings.packs.mine", defaultValue: "Mes packs", bundle: .main)).tag(PacksPage.mine)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, MeeshySpacing.lg)
            .accessibilityIdentifier("settings.packs.page")

            switch page {
            case .shop where browsesCreators:
                PackCreatorsView(language: PackShopScreen.language, usageText: FrameUsageCopy.text,
                                 rankName: GameCopy.rankName, designs: GameFramePackElementDesigns(),
                                 onEarnMeeshes: earnMeeshesAction)
                    .padding(.horizontal, MeeshySpacing.lg)
            case .shop: shop
            case .mine:
                MyPacksView(language: PackShopScreen.language, usageText: FrameUsageCopy.text,
                            rankName: GameCopy.rankName, designs: GameFramePackElementDesigns(),
                            onOpenShop: { page = .shop })
                    .padding(.horizontal, MeeshySpacing.lg)
            }
        }
        .padding(.vertical, MeeshySpacing.md)
    }

    private var shop: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.sm) {
                    ForEach(PackDomain.allCases, id: \.self) { entry in
                        domainChip(entry)
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
            }
            .accessibilityLabel(String(localized: "settings.packs.domain", defaultValue: "Type de pack", bundle: .main))

            PackShopScreen(domain: domain, focusedPack: focusedPack, onEarnMeeshes: earnMeeshesAction)
        }
    }

    /// Le chemin vers la frappe, absent quand la vitrine s'ouvre dans une autre feuille (#20528).
    private var earnMeeshesAction: (() -> Void)? {
        guard leadsToMinting else { return nil }
        return { earnMeeshes() }
    }

    /// La frappe vit dans la fiche de l'Héritage : la vitrine se referme et le Jeu s'y ouvre (#20528).
    private func earnMeeshes() {
        dismiss()
        router.openGame(at: .progressionConcept(.meesh))
    }
}

extension PacksSettingsView {
    fileprivate func domainChip(_ entry: PackDomain) -> some View {
        let isSelected = entry == domain
        return Button {
            HapticFeedback.light()
            domain = entry
        } label: {
            Text(UnifiedShopView.title(of: entry))
                .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
                .foregroundStyle(isSelected ? Color.white : theme.textPrimary)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background {
                    if isSelected {
                        Capsule().fill(MeeshyColors.brandGradient)
                    } else {
                        Capsule().fill(theme.textPrimary.opacity(0.08))
                    }
                }
                .frame(minHeight: 44)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

// MARK: - La Boutique d'un domaine

/// **La Boutique d'un domaine, branchée sur son magasin.** Stickers : la
/// Boutique de la feuille de stickers, telle quelle. Cadres : la Boutique, puis
/// un ONGLET par pack installé qui montre ses cadres et leur usage.
struct PackShopScreen: View {
    let domain: PackDomain
    var focusedPack: String?
    /// Mène à la frappe des Meeshes depuis un pack que le solde ne couvre pas (#20528).
    var onEarnMeeshes: (() -> Void)?

    /// La langue dans laquelle la vitrine nomme ses packs — celle du magasin des cadres qu'elle remplace.
    static var language: String { AuthManager.shared.currentUser?.systemLanguage ?? "fr" }

    var body: some View {
        switch domain {
        case .gloryFrame:
            FramePackShopScreen(store: .shared, shelf: .shared, focusedPack: focusedPack, onEarnMeeshes: onEarnMeeshes)
        case .sticker, .wallpaper, .avatarRing, .banner, .bannerFrame:
            // La vitrine unique (#10632, #10711) : prix en Meeshes, possession, achat optimiste —
            // les stickers y passent comme les fonds, plus de seconde Boutique.
            UnifiedShopView(initialDomain: domain, domains: [domain], focusedSlug: focusedPack,
                            language: PackShopScreen.language, rankName: GameCopy.rankName,
                            designs: GameFramePackElementDesigns(), readsAllDomains: true,
                            onEarnMeeshes: onEarnMeeshes)
                .id(domain)
                .padding(.horizontal, MeeshySpacing.lg)
        case .unknown:
            EmptyView()
        }
    }
}

struct FramePackShopScreen: View {
    @ObservedObject var store: FramePackStore
    @ObservedObject var shelf: FramePackShelfLoader
    var focusedPack: String?
    var onEarnMeeshes: (() -> Void)?
    @State private var selected: PackShopPage = .shop
    /// La vitrine unique des cadres (#10711) : l'achat et l'installation passent par elle, et
    /// les onglets des packs installés suivent ce qu'elle installe.
    @StateObject private var vitrine = PackShopStore()

    private var language: String { AuthManager.shared.currentUser?.systemLanguage ?? "fr" }
    private var installed: [FramePack] { store.state.installed ?? [] }

    var body: some View {
        let offered = PackShopPage.offered(installed: installed.map(\.slug))
        let page = PackShopPage.resolved(selected, among: offered)
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            PackShopTabBar(selection: $selected, entries: offered.map { entry($0) })
            Group {
                switch page {
                case .shop:
                    UnifiedShopView(initialDomain: .gloryFrame, domains: [.gloryFrame],
                                    focusedSlug: focusedPack, language: language,
                                    usageText: FrameUsageCopy.text, store: vitrine,
                                    designs: GameFramePackElementDesigns(shelf: shelf), readsAllDomains: true,
                                    onEarnMeeshes: onEarnMeeshes)
                case .pack(let slug):
                    FramePackShelfView(content: shelf.contents[slug] ?? .loading)
                        .task(id: slug) {
                            if let pack = installed.first(where: { $0.slug == slug }) { await shelf.load(pack) }
                        }
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
        .task { await store.loadInstalled() }
        .onReceive(vitrine.$state.map { Self.installedSlugs(in: $0) }.removeDuplicates().dropFirst()) { _ in
            Task { await store.loadInstalled() }
        }
    }

    /// Ce que la vitrine tient pour installé — un changement relit les packs installés des onglets.
    static func installedSlugs(in state: PackShopState) -> [String] {
        (state.packs(in: .gloryFrame) ?? []).filter(\.installed).map(\.slug)
    }

    private func entry(_ page: PackShopPage) -> PackShopTabBar.Entry {
        switch page {
        case .shop:
            PackShopTabBar.Entry(page: page, title: String(localized: "settings.packs.shop", defaultValue: "Boutique", bundle: .main))
        case .pack(let slug):
            PackShopTabBar.Entry(page: page, title: installed.first { $0.slug == slug }?.localizedName(language: language) ?? slug)
        }
    }
}
