import Testing
import Foundation
import SwiftUI
@testable import MeeshyUI

/// K56 — le panneau d'ajout lu comme des VALEURS : l'onglet courant, la rangée
/// d'onglets, le verbe, le montage des pages, la sélection numérotée et son
/// plafond, puis la poignée de défilement rapide. Les lignes viennent du fichier
/// de vecteurs que liront Android et le web.
@Suite("MeeshyAddPanel")
struct MeeshyAddPanelTests {

    private static let file = "K56-MeeshyAddPanel"

    // MARK: - Les onglets

    @Test("l'onglet courant est celui choisi s'il est servi, sinon le premier")
    func current_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "courant") {
            let order = try #require(row["ordre"] as? [String])
            let current = MeeshyAddPanelRule.current(chosen: row["choisi"] as? String, order: order)
            #expect(current == row["courant"] as? String, "\(row)")
        }
    }

    @Test("la rangée d'onglets ne se pose qu'à partir de deux onglets")
    func tabRow_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "rangee_onglets") {
            let count = try #require(row["onglets"] as? Int)
            #expect(MeeshyAddPanelRule.showsTabRow(tabCount: count) == (row["montre"] as? Bool), "\(row)")
        }
    }

    @Test("le verbe de l'hôte se montre dès qu'il en passe un, en feuille comme sous la barre")
    func verb_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "verbe") {
            let raw = try #require(row["presentation"] as? String)
            let presentation = try #require(MeeshyAddPanelPresentation(rawValue: raw))
            let hasVerb = try #require(row["verbe"] as? Bool)
            #expect(MeeshyAddPanelRule.showsVerb(presentation: presentation, hasVerb: hasVerb)
                    == (row["montre"] as? Bool), "\(row)")
        }
    }

    @Test("une page lourde attend sa première visite, ou d'être la voisine d'un panneau posé")
    func mount_followsTheVectors() throws {
        let order = try #require(try KitAtomVectors.load(Self.file)["ordre_montage"] as? [String])
        for row in try KitAtomVectors.rows(Self.file, "montage") {
            let tab = try #require(row["onglet"] as? String)
            let current = try #require(row["courant"] as? String)
            let visited = Set(try #require(row["visites"] as? [String]))
            let settled = try #require(row["pose"] as? Bool)
            let defers = try #require(row["differe"] as? Bool)
            let mounted = MeeshyAddPanelRule.isMounted(tab, current: current, visited: visited, settled: settled,
                                                       order: order, defersMount: defers)
            #expect(mounted == (row["monte"] as? Bool), "\(row)")
        }
    }

    @Test("un onglet est une puce du kit : son nom, son glyphe et sa voix passent tels quels")
    func tab_isAKitChip() {
        let tab = MeeshyAddPanelTab(id: "emoji", title: "Emoji", systemImage: "face.smiling",
                                    accessibilityLabel: "Onglet Emoji", defersMount: true)
        #expect(tab.id == "emoji")
        #expect(tab.chip.title == "Emoji")
        #expect(tab.chip.systemImage == "face.smiling")
        #expect(tab.chip.accessibilityLabel == "Onglet Emoji")
        #expect(tab.defersMount)
        #expect(!MeeshyAddPanelTab(id: "files", title: "Fichiers").defersMount)
    }

    @Test("seule la rangée d'onglets fait glisser sa sélection ; la rangée de filtres la bascule sur place")
    func glide_onlyTheTabRow() {
        #expect(MeeshyAddPanelRule.selectionGlides(row: .tabs))
        #expect(!MeeshyAddPanelRule.selectionGlides(row: .filters))
    }

    @Test("le champ de recherche s'ouvre avec le panneau, et un texte écrit le garde ouvert (#26246)")
    func search_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "recherche") {
            let measure = { (key: String) throws -> CGFloat in CGFloat(try #require(row[key] as? NSNumber).doubleValue) }
            let reveal = MeeshyAddPanelRule.searchReveal(panelHeight: try measure("panneau"), restingHeight: try measure("pose"),
                                                         bandHeight: try measure("bande"), searchHeight: try measure("champ"),
                                                         hasText: try #require(row["texte"] as? Bool))
            #expect(abs(reveal - (try measure("part"))) < 0.001, "\(row)")
        }
    }

    @Test("le texte cherché s'écrit dans l'encre du panneau : celle du thème, ou celle du média sur un panneau sombre")
    func search_inkFollowsThePanel() {
        #expect(MeeshyFieldRecipe.ink(for: MeeshyAddPanelSearchField.tone(on: .theme)) == .themeInk)
        #expect(MeeshyFieldRecipe.ink(for: MeeshyAddPanelSearchField.tone(on: .onMedia)) == .onMedia)
    }

    @Test("un champ qui tient la frappe n'est jamais désactivé, même refermé d'une fraction par l'arrivée du clavier")
    func search_focusedFieldStaysReachable() {
        for share in [0, 0.4, 0.98, 1] as [CGFloat] {
            #expect(MeeshyAddPanelRule.searchIsReachable(share: share, isFocused: true))
        }
        #expect(MeeshyAddPanelRule.searchIsReachable(share: 1, isFocused: false))
        #expect(!MeeshyAddPanelRule.searchIsReachable(share: 0.4, isFocused: false))
        #expect(!MeeshyAddPanelRule.searchIsReachable(share: 0, isFocused: false))
    }

    // MARK: - La sélection numérotée

    @Test("le numéro d'un choix : la zone de l'hôte d'abord, puis l'ordre du choix")
    func number_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "numero") {
            let selection = try Self.selection(row)
            let id = try #require(row["id"] as? String)
            #expect(selection.number(of: id) == row["numero"] as? Int, "\(row)")
        }
    }

    @Test("toucher un élément le choisit, le retire, ou le refuse (déjà dans la zone, plafond atteint)")
    func toggle_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "bascule") {
            let selection = try Self.selection(row)
            let id = try #require(row["id"] as? String)
            let after = try #require(row["choix_apres"] as? [String])
            let toggle = selection.toggled(id)
            #expect(Self.word(toggle) == row["resultat"] as? String, "\(row)")
            #expect((toggle.selection ?? selection).picked == after, "\(row)")
            #expect(toggle.number == row["numero"] as? Int, "\(row)")
        }
    }

    @Test("ce qui reste avant le plafond, et le plein")
    func remaining_followsTheVectors() throws {
        for row in try KitAtomVectors.rows(Self.file, "reste") {
            let selection = try Self.selection(row)
            #expect(selection.remaining == row["reste"] as? Int, "\(row)")
            #expect(selection.isFull == (row["plein"] as? Bool), "\(row)")
        }
    }

    @Test("un élément déjà dans la zone ne compte qu'une fois")
    func count_deduplicatesTheZone() {
        let selection = MeeshyAddPanelSelection(committed: ["a"], picked: ["a", "b"], cap: 3)
        #expect(selection.count == 2)
        #expect(selection.remaining == 1)
        #expect(selection.number(of: "b") == 2)
    }

    // MARK: - La poignée de défilement rapide

    @Test("la poignée ne se pose qu'à partir de deux repères")
    func handle_followsTheVectors() throws {
        let scroll = try Self.scroll()
        #expect(MeeshyAddPanelScrollRule.minimumMarks == scroll["reperes_min"] as? Int)
        for row in try #require(scroll["poignee"] as? [[String: Any]]) {
            let count = try #require(row["reperes"] as? Int)
            #expect(MeeshyAddPanelScrollRule.showsHandle(markCount: count) == (row["montre"] as? Bool), "\(row)")
        }
    }

    @Test("le repère sous le doigt suit la hauteur de la piste, bornée à ses deux bouts")
    func indexUnderFinger_followsTheVectors() throws {
        for row in try #require(try Self.scroll()["sous_le_doigt"] as? [[String: Any]]) {
            let y = try #require(row["y"] as? Double)
            let height = try #require(row["hauteur"] as? Double)
            let count = try #require(row["reperes"] as? Int)
            let index = MeeshyAddPanelScrollRule.index(atLocation: CGFloat(y), height: CGFloat(height), count: count)
            #expect(index == row["indice"] as? Int, "\(row)")
        }
    }

    @Test("le curseur se pose à la fraction de son repère")
    func thumbFraction_followsTheVectors() throws {
        for row in try #require(try Self.scroll()["curseur"] as? [[String: Any]]) {
            let index = try #require(row["indice"] as? Int)
            let count = try #require(row["reperes"] as? Int)
            let expected = try #require(row["fraction"] as? Double)
            let fraction = MeeshyAddPanelScrollRule.fraction(ofIndex: index, count: count)
            #expect(KitAssemblyGuards.close(Double(fraction), expected), "\(row)")
        }
    }

    @Test("VoiceOver avance ou recule d'un repère, sans dépasser les bouts")
    func step_followsTheVectors() throws {
        for row in try #require(try Self.scroll()["pas"] as? [[String: Any]]) {
            let count = try #require(row["reperes"] as? Int)
            let forward = try #require(row["sens"] as? String) == "suivant"
            let next = MeeshyAddPanelScrollRule.stepped(from: row["indice"] as? Int, count: count, forward: forward)
            #expect(next == row["resultat"] as? Int, "\(row)")
        }
    }

    /// Le pas VoiceOver part du repère que la liste MONTRE (`current`) : sans lui, chaque balayage
    /// ramenait au premier ou au dernier repère (#22494, onglet Contact).
    @MainActor
    @Test("le pas VoiceOver part du repère courant des repères servis")
    func marksStep_startsFromTheCurrentMark() {
        let marks = MeeshyAddPanelMarks(marks: ["A", "B", "C"].map { MeeshyAddPanelMark(id: $0, label: $0) },
                                        current: "B", label: "lettres") { _ in }
        #expect(marks.stepped(forward: true)?.id == "C")
        #expect(marks.stepped(forward: false)?.id == "A")
        let atEnd = MeeshyAddPanelMarks(marks: marks.marks, current: "C", label: "lettres") { _ in }
        #expect(atEnd.stepped(forward: true) == nil)
    }

    /// Les repères d'une liste peuvent changer pendant le geste (la photothèque
    /// change, une section se vide) : un repère tiré qui n'existe plus ne se lit
    /// pas, sans quoi la valeur VoiceOver lisait hors du tableau.
    @Test("le repère montré : celui sous le doigt s'il existe encore, sinon celui de la liste")
    func shownMark_followsTheVectors() throws {
        for row in try #require(try Self.scroll()["repere_montre"] as? [[String: Any]]) {
            let count = try #require(row["reperes"] as? Int)
            let shown = MeeshyAddPanelScrollRule.shown(dragged: row["tire"] as? Int, current: row["courant"] as? Int,
                                                       count: count)
            #expect(shown == row["montre"] as? Int, "\(row)")
        }
    }

    @Test("la poignée ne lit le repère tiré qu'à travers la loi")
    func scroller_readsTheDraggedMarkThroughTheRule() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanelScroller.swift")
        #expect(source.contains("MeeshyAddPanelScrollRule.shown("))
        #expect(!source.contains("dragged ?? currentIndex"))
    }

    @Test("les mesures de la poignée viennent des vecteurs")
    func metrics_followTheVectors() throws {
        let metrics = try #require(try Self.scroll()["mesures"] as? [String: Any])
        #expect(Double(MeeshyAddPanelScrollRule.trackWidth) == metrics["piste"] as? Double)
        #expect(Double(MeeshyAddPanelScrollRule.thumbWidth) == metrics["curseur_largeur"] as? Double)
        #expect(Double(MeeshyAddPanelScrollRule.thumbHeight) == metrics["curseur_hauteur"] as? Double)
        #expect(Double(MeeshyAddPanelScrollRule.touchWidth) == metrics["zone"] as? Double)
        #expect(Double(MeeshyAddPanelScrollRule.sectionGap) == metrics["ecart_sections"] as? Double)
    }

    @Test("les sections (les années) se posent le long de la piste, au premier repère de chacune, sans se chevaucher")
    func sections_followTheVectors() throws {
        for row in try #require(try Self.scroll()["sections_le_long"] as? [[String: Any]]) {
            let sections = try #require(row["sections"] as? [Any]).map { $0 as? String }
            let height = try #require(row["hauteur"] as? Double)
            let expected = try #require(row["attendu"] as? [[String: Any]])
            let placed = MeeshyAddPanelScrollRule.sections(sections, height: CGFloat(height))
            #expect(placed.map(\.label) == expected.compactMap { $0["libelle"] as? String }, "\(row)")
            for (got, want) in zip(placed, expected) {
                #expect(KitAssemblyGuards.close(Double(got.fraction), try #require(want["fraction"] as? Double)), "\(row)")
            }
        }
    }

    @Test("la poignée vit dans une marge réservée à droite de la page, jamais posée sur elle")
    func scroller_livesInAReservedMargin() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanel.swift")
        #expect(!source.contains(".overlay(alignment: .trailing) { scroller("))
        #expect(source.contains(".frame(width: MeeshyAddPanelScrollRule.touchWidth)"))
    }

    // MARK: - La géographie : les onglets au-dessus de l'indicateur, les filtres qui flottent (#23181)

    @Test("sous les onglets : 60 % de la zone recouverte plus la demi-puce, jamais moins de xsPlus, la cible au-dessus de l'indicateur")
    func tabRowBottomInset_clearsTheHomeIndicator() {
        let chip = MeeshyChipRowSize.compact.height
        let inset = { (chipHeight: CGFloat, safe: CGFloat) in
            MeeshyAddPanelRule.tabRowBottomInset(chipHeight: chipHeight, safeAreaBottom: safe)
        }
        #expect(MeeshyAddPanelRule.tabRowLowering == 0.6)
        #expect(abs(inset(chip, 34) - 28.8) < 0.001)
        #expect(abs(inset(chip, 0) - 8.4) < 0.001)
        #expect(abs(inset(chip, 34) - 0.6 * (34 + chip / 2)) < 0.001)
        #expect(abs(inset(chip, 0) - 0.6 * chip / 2) < 0.001)
        #expect(abs(inset(8, 34) - 0.6 * (34 + MeeshySpacing.xsPlus)) < 0.001)
        #expect(inset(8, 0) == MeeshySpacing.xsPlus)
        #expect(inset(0, -10) == MeeshySpacing.xsPlus)
        let homeIndicatorTop: CGFloat = 13
        #expect(inset(chip, 34) - MeeshyChipRowSize.compact.verticalSlack > homeIndicatorTop)
    }

    @Test("Étendu, les pages s'arrêtent au-dessus de l'indicateur d'accueil (#26237)")
    func pageBottomInset_onlyWhenThePageReachesTheIndicator() {
        #expect(MeeshyAddPanelRule.pageBottomInset(showsTabs: false, homeOverlap: 30) == 30)
        #expect(MeeshyAddPanelRule.pageBottomInset(showsTabs: true, homeOverlap: 30) == 0)
    }

    @Test("ce que le panneau recouvre de la zone de l'indicateur : rien en feuille, toute la zone sous la barre")
    func homeIndicatorOverlap_measuresWhatThePanelCovers() {
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 852, windowHeight: 852, windowSafeBottom: 34) == 34)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 830, windowHeight: 852, windowSafeBottom: 34) == 12)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 818, windowHeight: 852, windowSafeBottom: 34) == 0)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 600, windowHeight: 852, windowSafeBottom: 34) == 0)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 852, windowHeight: 852, windowSafeBottom: 0) == 0)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 900, windowHeight: 852, windowSafeBottom: 34) == 34)
        #expect(MeeshyAddPanelRule.homeIndicatorOverlap(panelMaxY: 500, windowHeight: 0, windowSafeBottom: 0) == 0)
    }

    @Test("la bande des filtres, avant d'être mesurée : la capsule et sa marge de part et d'autre")
    func filtersBandHeight_isTheCapsuleAndItsMargins() {
        let chip = MeeshyChipRowSize.compact.height
        #expect(MeeshyAddPanelRule.filtersBandHeight(chipHeight: chip) == chip + 2 * MeeshySpacing.xs)
    }

    @Test("une page ne descend sous la bande que si son onglet sert des filtres")
    func pageTopInset_onlyUnderServedFilters() {
        let chip = MeeshyChipRowSize.compact.height
        let band = MeeshyAddPanelRule.filtersBandHeight(chipHeight: chip)
        #expect(MeeshyAddPanelRule.pageTopInset(hasFilters: true, bandHeight: band) - MeeshySpacing.xs - chip == MeeshySpacing.md)
        #expect(MeeshyAddPanelRule.pageTopInset(hasFilters: false, bandHeight: 36) == 0)
        #expect(MeeshyAddPanelRule.pageTopInset(hasFilters: true, bandHeight: -4) == MeeshyAddPanelRule.pageTopInset(hasFilters: true, bandHeight: 0))
    }

    @Test("le panneau ne pose aucune matière à lui : le fond de l'hôte porte le titre, les filtres et les pages")
    func panel_paintsNoMaterialOfItsOwn() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanel.swift")
        #expect(!source.contains("Material"))
        #expect(source.contains(".mask { pageFade }"))
        #expect(source.contains("Color.black.opacity(filtered ? 0 : 1)\n                .frame(height: bandHeight)"),
                "une page a fini de s'effacer avant la bande des filtres")
    }

    @Test("les filtres flottent sur le haut des pages, et chaque page monte sa marge, pas le pager")
    func filters_floatOverThePages() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanel.swift")
        #expect(source.contains("ZStack(alignment: .top)"))
        #expect(source.contains(".safeAreaInset(edge: .top, spacing: 0)"))
        #expect(source.contains("MeeshyAddPanelRule.pageTopInset("))
        #expect(source.contains("MeeshyAddPanelRule.tabRowBottomInset("))
        #expect(source.contains("MeeshyAddPanelRule.homeIndicatorOverlap("))
        #expect(!source.contains(".padding(.vertical, MeeshySpacing.xsPlus)"))
    }

    @Test("la recherche des stickers flotte au-dessus de la liste, qui défile dessous")
    func stickerSearch_floatsOverTheList() throws {
        let url = KitAtomVectors.repositoryRoot
            .appendingPathComponent("packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Flat.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        let inset = try #require(source.range(of: ".safeAreaInset(edge: .top, spacing: 0)"))
        let field = try #require(source.range(of: "StickerFlatSearchField("))
        let list = try #require(source.range(of: "LazyVStack("))
        #expect(inset.lowerBound < field.lowerBound)
        #expect(list.lowerBound < inset.lowerBound)
    }

    // MARK: - Les gardes de source

    @Test("le panneau est agnostique : ni singleton, ni type du domaine, ni couleur en dur")
    func panel_isAgnostic() throws {
        try KitAssemblyGuards.assertAgnostic(Self.sources)
    }

    @Test("le panneau assemble le kit existant : puces K04 en haut et en bas, pager du SDK entre les deux")
    func panel_reusesTheKit() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanel.swift")
        #expect(source.contains("MeeshyChipRow("))
        #expect(source.contains("AdaptiveHorizontalPager("))
        #expect(!source.contains("TabView("))
        let filters = try #require(source.range(of: "filterRow"))
        let pages = try #require(source.range(of: "pager"))
        let tabs = try #require(source.range(of: "tabRow"))
        #expect(filters.lowerBound < pages.lowerBound)
        #expect(pages.lowerBound < tabs.lowerBound)
    }

    @Test("la poignée de défilement se dit à VoiceOver comme un réglage")
    func scroller_isAdjustable() throws {
        let source = try KitAtomVectors.code("MeeshyAddPanelScroller.swift")
        #expect(source.contains(".accessibilityAdjustableAction"))
        #expect(source.contains("MeeshyAddPanelScrollRule.stepped("))
    }

    // MARK: - Lecture des lignes

    private static let sources = ["MeeshyAddPanel.swift", "MeeshyAddPanelRule.swift", "MeeshyAddPanelSelection.swift",
                                  "MeeshyAddPanelScrollRule.swift", "MeeshyAddPanelScroller.swift"]

    private static func selection(_ row: [String: Any]) throws -> MeeshyAddPanelSelection<String> {
        MeeshyAddPanelSelection(committed: try #require(row["zone"] as? [String]),
                                picked: try #require(row["choix"] as? [String]),
                                cap: row["plafond"] as? Int)
    }

    private static func scroll() throws -> [String: Any] {
        try #require(try KitAtomVectors.load(file)["defilement"] as? [String: Any])
    }

    private static func word(_ toggle: MeeshyAddPanelToggle<String>) -> String {
        switch toggle {
        case .picked: return "choisi"
        case .unpicked: return "retire"
        case .refused(.committed): return "refuse-zone"
        case .refused(.full): return "refuse-plafond"
        }
    }
}
