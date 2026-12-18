import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la barre remet à l'onglet Stickers** : la lecture du texte et le
/// sticker de la barre en entrée ; les suggérés, la puce servie et les puces du
/// panneau en sortie, calculés une fois par passe. La vue à plat du SDK
/// (#23116) montre la puce que le panneau tient.
struct ComposerStickerDrawerState {
    let pick: ComposerStickerSuggestion.Pick?
    let suggested: ComposerStickerShelf.Suggested?
    let chips: [StickerFlatChip]
    let chip: StickerFlatChip
    let choose: (StickerFlatChip?) -> Void
    /// La vue des Instants (#23220) : ses onglets, celui montré, et le geste qui en choisit un autre.
    let instantTabs: [StickerInstantTab]
    /// Un Instant au moins peut partir EN DIRECT : la rangée des Instants porte la puce Vivant (#23669).
    let offersVivant: Bool
    let instantTab: StickerInstantTab?
    let chooseInstantTab: (StickerInstantTab) -> Void
    private let chosenInstantTab: StickerInstantTab?
    private let reading: ComposerTextReading
    private let moment: StickerMomentReading
    private let chosen: StickerFlatChip?
    private let usage: StickerUsageStore
    private let gif: Bool

    init(reading: ComposerTextReading, pick: ComposerStickerSuggestion.Pick?, chosen: StickerFlatChip?,
         usage: StickerUsageStore = .shared, catalogue: StickerCatalogueSource? = nil, gif: Bool = false,
         moment: StickerMomentReading = ComposerStickerShelf.momentNow(),
         instantTab chosenInstantTab: StickerInstantTab? = nil,
         chooseInstantTab: @escaping (StickerInstantTab) -> Void = { _ in },
         choose: @escaping (StickerFlatChip?) -> Void) {
        self.pick = pick
        self.chosenInstantTab = chosenInstantTab
        self.chooseInstantTab = chooseInstantTab
        let instantItems = ComposerStickerShelf.instantItems(catalogue: catalogue)
        let offersVivant = instantItems.contains { $0.chip == .vivant }
        let instantChip: StickerFlatChip? = switch chosen {
        case .some(.instant): .instant
        case .some(.vivant): offersVivant ? .vivant : .instant
        default: nil
        }
        self.offersVivant = offersVivant
        instantTabs = StickerInstantTabs.offered(ComposerStickerShelf.instantOffers(for: instantChip ?? .instant, in: instantItems))
        instantTab = StickerInstantTabs.resolved(chosenInstantTab, among: instantTabs)
        self.gif = gif
        self.reading = reading
        self.moment = moment
        self.chosen = chosen
        self.usage = usage
        let suggested = ComposerStickerShelf.suggested(reading: reading, catalog: MeeStickerCatalog.all,
                                                       catalogue: catalogue, moment: moment, pick: pick)
        let chips = ComposerStickerShelf.chips(suggested: suggested, recents: usage.recents, favorites: usage.favorites, gif: gif)
        self.suggested = suggested
        self.chips = chips
        chip = instantChip
            ?? StickerFlatChip.resolved(chosen, opening: ComposerStickerShelf.opening(for: pick, chips: chips), among: chips)
        self.choose = choose
    }

    /// Le même état, relu à l'instant où le panneau se dessine : ses suggérés servent le catalogue Meeshy une
    /// fois lu (#22939), et les récents et favoris tels que la palette les tient maintenant. La barre n'attend
    /// pas après le catalogue.
    func serving(_ catalogue: StickerCatalogueSource?) -> ComposerStickerDrawerState {
        ComposerStickerDrawerState(reading: reading, pick: pick, chosen: chosen, usage: usage,
                                   catalogue: catalogue, gif: gif, moment: moment, instantTab: chosenInstantTab,
                                   chooseInstantTab: chooseInstantTab, choose: choose)
    }

    /// La puce choisie qui vient de QUITTER l'offre s'oublie (#23326) : le panneau reste sur la puce où il est
    /// retombé, et épingler un favori ne le ramène plus sur Favoris. Une puce pas encore servie est gardée.
    func forgetsChoice(leaving previous: [StickerFlatChip]) {
        guard chosen != nil, StickerFlatChip.kept(chosen, before: previous, after: chips) == nil else { return }
        choose(nil)
    }

    /// Le sticker mis en valeur dans « Suggérés » : celui que la barre montre, en tête de la section (#23097).
    var highlighted: String? {
        pick.map { StickerShelfItem.mee($0.sticker).id }
    }

    /// Le panneau est sur la vue des Instants, figés ou en direct : l'appui long sur le sticker de la barre l'y a
    /// mené (#23220), la puce Vivant les fait vivre (#23669).
    var showsInstants: Bool { chip == .instant || chip == .vivant }

    /// En haut du panneau : les puces des stickers, ou les onglets des Instants précédés de la puce Vivant.
    var filters: MeeshyAddPanelFilters {
        guard showsInstants else { return stickerFilters }
        return MeeshyAddPanelFilters(chips: instantChips, selection: instantSelection, label: StickerInstantTab.rowLabel,
                                     mode: .multiple) { [chooseInstantTab, choose, chip] _, tapped in
            guard tapped != StickerFlatChip.vivant.rawValue else { return choose(chip == .vivant ? .instant : .vivant) }
            StickerInstantTab(rawValue: tapped).map(chooseInstantTab)
        }
    }

    /// **Vivant est une BASCULE sur les onglets**, pas un onglet de plus : allumée, la vue montre les mêmes
    /// Instants EN DIRECT, rangés par les mêmes données ; éteinte, ils reviennent figés. Elle ouvre la rangée,
    /// où on la voit sans faire défiler les sept onglets.
    private var instantChips: [MeeshyChip<String>] {
        let vivant = MeeshyChip(id: StickerFlatChip.vivant.rawValue, title: StickerFlatChip.vivant.title,
                                systemImage: StickerFlatChip.vivant.symbolName,
                                accessibilityIdentifier: "sticker.instants.vivant")
        return (offersVivant ? [vivant] : []) + instantTabs.map(\.chip)
    }

    private var instantSelection: Set<String> {
        Set([instantTab?.rawValue, chip == .vivant ? StickerFlatChip.vivant.rawValue : nil].compactMap { $0 })
    }

    private var stickerFilters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: chips.map { MeeshyChip(id: $0.rawValue, title: $0.title) },
            selection: [chip.rawValue],
            label: ComposerStickerShelfCopy.filtersLabel
        ) { [choose] _, tapped in choose(StickerFlatChip(rawValue: tapped)) }
    }

    /// Ce que la vue à plat reçoit du panneau : sa puce, les suggérés, le sticker mis en valeur, le message de la
    /// zone de saisie (#23188), l'accent.
    func host(accent: Color) -> StickerFlatHost {
        StickerFlatHost(chip: chip, suggested: suggested?.items.map(\.shelfItem) ?? [],
                        suggestedWord: suggested?.word, suggestedFromText: suggested?.fromText == true,
                        highlighted: highlighted,
                        fromRecent: pick?.origin == .recent, draft: reading.text,
                        instantTab: showsInstants ? instantTab : nil, accent: accent)
    }
}

enum ComposerStickerShelfCopy {
    static var filtersLabel: String {
        String(localized: "composer.stickerShelf.filters", defaultValue: "Filtres des stickers", bundle: .main)
    }
}

/// **Ce que le panneau garde de son ouverture** : l'onglet (que le panneau
/// tient à jour) et la puce de Stickers (`nil` : celle d'ouverture). (+) ouvre
/// sur le premier onglet servi ; le sticker, sur Stickers et « Suggérés ».
struct ComposerDrawerSelection: Equatable {
    var tab: ComposerDrawerTab?
    var stickerFilter: StickerFlatChip?
    /// L'onglet de la vue des Instants touché ; `nil` : le premier servi (#23220).
    var instantTab: StickerInstantTab?
    /// Le filtre de la grille des médias touché ; `nil` : celui de la graine.
    var mediaFilter: RecentMediaFilter?
    /// La collection de la Galerie choisie (#22445) ; elle l'emporte sur `mediaFilter`.
    var galleryCollection: ComposerGalleryCollection?
    /// Le dernier repère tiré sur la poignée de la Galerie, et son saut.
    var galleryMark: String?
    var galleryJump: RecentMediaJump?
    /// La section de Récents que sa puce montre seule ; `nil` : toutes.
    var recentsSector: ComposerRecentsSector?
    /// La puce de l'onglet Meeshy, fichiers ou espace (#22447, #22448, #23087) ; `nil` : la première servie.
    var meeshyChip: ComposerMeeshyChip?
    /// La puce de l'onglet Contact (#22494) ; `nil` : la première servie.
    var contactsFilter: ComposerContactsFilter?
    /// La puce de l'onglet Emoji (#22112) ; `nil` : Récents s'il y en a, sinon la première catégorie.
    var emojiFilter: ComposerEmojiShelf.Filter?
    /// Ce que Récents a lu à l'ouverture du panneau : l'ordre de ses sections
    /// ne bouge pas tant que le panneau reste ouvert.
    var recents = ComposerRecentsSnapshot()
    /// Ce que le panneau sait du Kernel, lu à son ouverture (`ComposerKernelVerdictWatch`, #23181).
    var kernelVerdict: GatewayCapabilityVerdict = .unknown

    /// Le sticker de la barre ouvre Stickers sur « Suggérés », qu'il mène (#23097) ; un panneau déjà ouvert
    /// garde ce qu'il a lu.
    static func stickers(keeping current: ComposerDrawerSelection) -> ComposerDrawerSelection {
        ComposerDrawerSelection(tab: .stickers, stickerFilter: .suggested, recents: current.recents,
                                kernelVerdict: current.kernelVerdict)
    }

    /// L'appui long sur l'emoji ou le sticker de la ligne ouvre le panneau d'emojis en grand (#24353, C3, F2).
    static func emojis(keeping current: ComposerDrawerSelection) -> ComposerDrawerSelection {
        ComposerDrawerSelection(tab: .emoji, recents: current.recents, kernelVerdict: current.kernelVerdict)
    }

    /// L'appui long sur le sticker de la barre ouvre Stickers sur la vue des Instants, au premier onglet (#23220).
    static func instants(keeping current: ComposerDrawerSelection) -> ComposerDrawerSelection {
        ComposerDrawerSelection(tab: .stickers, stickerFilter: .instant, recents: current.recents,
                                kernelVerdict: current.kernelVerdict)
    }
}
