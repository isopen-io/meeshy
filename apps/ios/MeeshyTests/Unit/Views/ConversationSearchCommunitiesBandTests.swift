import XCTest
import SwiftUI
import MeeshySDK
@testable import Meeshy

/// **La bande des communautés de la recherche est deux fois plus petite et
/// disparaît dès que le champ perd le focus** (#10841, retour porteur
/// 2026-10-16 : « diminuer la card des communautés par 2, et faire disparaître
/// cette partie lorsqu'on perd le focus du champ de recherche automatiquement »).
final class ConversationSearchCommunitiesBandTests: XCTestCase {

    // MARK: - La bande suit le focus

    func test_band_isShownWhileTheSearchFieldHasFocus() {
        XCTAssertTrue(ConversationSearchCommunitiesBandLaw.isShown(afterFocusChangeTo: true))
    }

    /// Clavier fermé, toucher ailleurs, défilement qui rend le focus : la bande
    /// se retire d'elle-même, sans le bouton de fermeture.
    func test_band_isRemovedAsSoonAsTheSearchFieldLosesFocus() {
        XCTAssertFalse(ConversationSearchCommunitiesBandLaw.isShown(afterFocusChangeTo: false))
    }

    // MARK: - #10844 — toucher ailleurs rend le focus

    /// Hors recherche, aucun geste ne s'ajoute à la liste ; pendant la recherche, il s'ajoute sans remplacer ceux des
    /// rangées (`.all` = le sien ET les leurs).
    func test_tapAway_livesOnlyWhileSearching_andNeverReplacesTheRowsGestures() {
        XCTAssertEqual(ConversationSearchTapAway.mask(isSearching: false), .subviews)
        XCTAssertEqual(ConversationSearchTapAway.mask(isSearching: true), .all)
    }

    /// La liste et son en-tête rendent le focus ; la barre et sa bande, posées à côté, ne sont pas sous le geste.
    func test_tapAway_coversTheListAndItsHeader_neverTheSearchBar() throws {
        let list = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift"))
        let gesture = ".modifier(ConversationSearchTapAway(isSearching: isSearching) { isSearching = false })"
        XCTAssertEqual(list.components(separatedBy: gesture).count - 1, 2)
        let bar = try XCTUnwrap(list.range(of: "ConversationListBottomBar("))
        let header = try XCTUnwrap(list.range(of: "ConversationListHeaderOverlay("))
        XCTAssertFalse(list[bar.lowerBound..<header.lowerBound].contains("ConversationSearchTapAway"))
        let band = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationSearchCommunitiesBand.swift"))
        XCTAssertTrue(band.contains("content.simultaneousGesture(TapGesture()"), "le geste s'ajoute, il ne prend pas le toucher")
    }

    // MARK: - La carte fait la moitié de sa taille d'avant

    func test_card_isHalfItsFormerWidthAndHeight() {
        XCTAssertEqual(CommunityCardMetrics.width, CommunityCardMetrics.formerWidth / 2)
        XCTAssertEqual(CommunityCardMetrics.height, CommunityCardMetrics.formerHeight / 2)
        XCTAssertEqual(CommunityCardMetrics.formerWidth, 130)
        XCTAssertEqual(CommunityCardMetrics.formerHeight, 110)
    }

    /// Le contenu ajusté reste lisible : le nom tient sur deux lignes de
    /// caption2 dans la hauteur de la carte, marges comprises.
    func test_card_contentFitsTheHalvedCard() {
        let twoLines = 2 * (CommunityCardMetrics.nameSize * 1.2)
        XCTAssertLessThanOrEqual(twoLines + 2 * CommunityCardMetrics.padding, CommunityCardMetrics.height)
        XCTAssertGreaterThanOrEqual(CommunityCardMetrics.nameSize, 11, "plus petit que caption2, le nom ne se lit plus")
    }

    // MARK: - #10924 — des communautés, ou rien ; jamais les filtres en double

    private func community(_ id: String) -> MeeshyCommunity {
        MeeshyCommunity(id: id, identifier: "mshy_\(id)", name: "Communauté \(id)")
    }

    /// « Communautés · Voir tout » au-dessus d'une bande vide est un titre qui
    /// ment : sans communauté, la bande ne se peint pas du tout.
    func test_band_isNotDrawn_whenTheUserHasNoCommunity() {
        XCTAssertFalse(ConversationSearchCommunitiesBandLaw.drawsBand(for: [], queryIsEmpty: true))
    }

    func test_band_isDrawn_assoonAsTheUserHasOneCommunity() {
        XCTAssertTrue(ConversationSearchCommunitiesBandLaw.drawsBand(for: [community("a")], queryIsEmpty: true))
    }

    // MARK: - #11036 — taper replie la bande pour laisser voir les résultats

    func test_band_foldsAway_fromTheFirstTypedCharacter() {
        XCTAssertFalse(ConversationSearchCommunitiesBandLaw.drawsBand(for: [community("a")], queryIsEmpty: false))
    }

    func test_band_comesBack_whenTheFieldIsCleared() {
        let typed = ConversationSearchCommunitiesBandLaw.drawsBand(for: [community("a")], queryIsEmpty: false)
        let cleared = ConversationSearchCommunitiesBandLaw.drawsBand(for: [community("a")], queryIsEmpty: true)
        XCTAssertFalse(typed)
        XCTAssertTrue(cleared)
    }

    // MARK: - #11036 — la barre de recherche suit le SENS du défilement
    // `offset` est celui de `MeeshyRefreshableScroll` : négatif vers le bas.

    private func replay(_ offsets: [CGFloat]) -> ConversationSearchBarScrollLaw.State {
        offsets.reduce(ConversationSearchBarScrollLaw.State.initial) { ConversationSearchBarScrollLaw.next($0, offset: $1) }
    }

    func test_bar_isVisible_atRestAtTheTopOfTheList() {
        XCTAssertFalse(ConversationSearchBarScrollLaw.State.initial.hidden)
        XCTAssertFalse(replay([0, -(ConversationSearchBarScrollLaw.topZone - 1)]).hidden)
    }

    func test_bar_hides_whenScrollingDownPastTheTopZone() {
        XCTAssertTrue(replay([0, -100, -200]).hidden)
    }

    func test_bar_comesBack_onAPartialScrollUp_farFromTheTop() {
        let hidden = replay([0, -400, -800])
        XCTAssertTrue(hidden.hidden)
        XCTAssertFalse(ConversationSearchBarScrollLaw.next(hidden, offset: -800 + ConversationSearchBarScrollLaw.hysteresis).hidden)
    }

    func test_bar_ignoresAJitterShorterThanTheHysteresis() {
        let hidden = replay([0, -400, -800])
        XCTAssertTrue(ConversationSearchBarScrollLaw.next(hidden, offset: -800 + ConversationSearchBarScrollLaw.hysteresis - 1).hidden)
        let shown = replay([0, -400, -800, -600])
        XCTAssertFalse(shown.hidden)
        XCTAssertFalse(ConversationSearchBarScrollLaw.next(shown, offset: -600 - ConversationSearchBarScrollLaw.hysteresis + 1).hidden)
    }

    func test_bar_measuresTheScrollUpFromTheDeepestPointReached() {
        let state = replay([0, -400, -800, -1200, -1195])
        XCTAssertTrue(state.hidden)
        XCTAssertFalse(ConversationSearchBarScrollLaw.next(state, offset: -1200 + ConversationSearchBarScrollLaw.hysteresis).hidden)
    }

    /// La liste remet la barre par programme (filtre, retour du fil) : la loi
    /// part de l'état AFFICHÉ, pas de son souvenir.
    func test_bar_followsTheDisplayedState_whenTheListShowsItProgrammatically() {
        let hidden = replay([0, -400, -800])
        let shownByTheList = ConversationSearchBarScrollLaw.State(hidden: false, anchor: hidden.anchor)
        XCTAssertFalse(ConversationSearchBarScrollLaw.next(shownByTheList, offset: -805).hidden)
    }

    /// Le détecteur ne bascule `isScrollingDown` qu'au changement de sens :
    /// aucune écriture d'état publié à chaque image.
    func test_list_drivesTheBarWithTheDirectionLaw_andWritesOnlyOnAToggle() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift")
        )
        XCTAssertTrue(code.contains("ConversationSearchBarScrollLaw.next("))
        XCTAssertTrue(code.contains("if next.hidden != isScrollingDown"))
        XCTAssertFalse(code.contains("let scrollingDown = offset < -30"), "la position seule ne ramenait la barre qu'en tête de liste")
    }

    /// Les filtres vivent EN TÊTE de liste, en continu (#4069) : le panneau de
    /// recherche les répétait sous la bande des communautés.
    func test_searchPanel_carriesNoFilterChips() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+BottomBar.swift")
        )
        let start = try XCTUnwrap(code.range(of: "struct ConversationListBottomBar"))
        let end = try XCTUnwrap(code.range(of: "struct ConversationSearchFieldHost"))
        let bar = String(code[start.upperBound..<end.lowerBound])
        XCTAssertFalse(bar.contains("ThemedFilterChip("), "le panneau de recherche ne répète pas les filtres de tête de liste")
        XCTAssertFalse(bar.contains("ConversationFilter.allCases"))
        XCTAssertTrue(bar.contains("ConversationSearchCommunitiesBandLaw.drawsBand(for: userCommunities, queryIsEmpty: searchTextIsEmpty)"))
    }

    // MARK: - #21692 — la barre suit le kit, la recherche globale quitte le repos

    func test_quotedQuery_blankQuery_isNil() {
        XCTAssertNil(ConversationSearchEverywhereLaw.quotedQuery(""))
        XCTAssertNil(ConversationSearchEverywhereLaw.quotedQuery("  \n "))
    }

    func test_quotedQuery_paddedQuery_isTrimmed() {
        XCTAssertEqual(ConversationSearchEverywhereLaw.quotedQuery("  marché "), "marché")
    }

    func test_searchBarGlyphs_reach44InHeight_andStayWithinHalfTheGap() {
        XCTAssertEqual(ConversationSearchBarGlyphs.drawnSide + 2 * ConversationSearchBarGlyphs.verticalMargin, 44)
        XCTAssertLessThanOrEqual(ConversationSearchBarGlyphs.horizontalMargin, 6)
    }

    func test_bottomBar_drawsKitGlassAndKitMotion_only() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+BottomBar.swift")
        )
        XCTAssertFalse(code.contains(".ultraThinMaterial"), "le verre de la barre et du panneau vient de .meeshyGlass")
        XCTAssertFalse(code.contains(".spring("), "le mouvement vient des jetons de MeeshyMotion")
        XCTAssertTrue(code.contains("RoundedRectangle(cornerRadius: MeeshyRadius.xxl"))
        XCTAssertTrue(code.contains("MeeshyMotion.shouldReduce(system:"))
    }

    // MARK: - #25385 — la recherche se fait petite au repos, et porte ses communautés dans son verre

    func test_plate_atRest_isAtMostHalfTheWidth() {
        for available in [320, 358, 398, 700] as [CGFloat] {
            XCTAssertLessThanOrEqual(ConversationSearchRestLaw.plateWidth(available: available, expanded: false), available / 2)
        }
    }

    func test_plate_expanded_takesTheWholeWidth() {
        XCTAssertEqual(ConversationSearchRestLaw.plateWidth(available: 358, expanded: true), .infinity)
    }

    func test_plate_unmeasured_neverCollapses() {
        XCTAssertEqual(ConversationSearchRestLaw.plateWidth(available: 0, expanded: false), .infinity)
    }

    func test_plate_growsOnlyWithTheFocus_orWhileAQueryFilters() {
        XCTAssertFalse(ConversationSearchRestLaw.isExpanded(focused: false, queryIsEmpty: true), "au repos, petite")
        XCTAssertTrue(ConversationSearchRestLaw.isExpanded(focused: true, queryIsEmpty: true), "au focus, grande")
        XCTAssertTrue(ConversationSearchRestLaw.isExpanded(focused: false, queryIsEmpty: false), "une requête reste lisible")
    }

    /// Le panneau des communautés vit DANS le verre du champ : une seule plaque, qui se change de l'une à l'autre.
    func test_communitiesPanel_livesInsideTheSearchGlass() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+BottomBar.swift")
        )
        let start = try XCTUnwrap(code.range(of: "struct ConversationListBottomBar"))
        let end = try XCTUnwrap(code.range(of: "nonisolated enum ConversationSearchBarGlyphs"))
        let bar = String(code[start.upperBound..<end.lowerBound])
        XCTAssertEqual(bar.components(separatedBy: ".meeshyGlass(").count - 1, 1, "un seul verre pour le champ et ses communautés")
        let plate = try XCTUnwrap(bar.components(separatedBy: "private var searchPlate: some View {").dropFirst().first)
        let glass = try XCTUnwrap(plate.components(separatedBy: ".meeshyGlass(").first)
        XCTAssertTrue(glass.contains("searchPanel") && glass.contains("themedSearchBar"), "le panneau et le champ sont dans la plaque")
        XCTAssertTrue(bar.contains("ConversationSearchRestLaw.plateWidth(available: availableWidth, expanded: isExpanded)"))
        XCTAssertTrue(bar.contains(".meeshyMotion(.morph, value: isExpanded)"))
    }

    func test_globalSearch_leavesTheRestingBar_forTheFocusPanel() throws {
        let code = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+BottomBar.swift")
        )
        let start = try XCTUnwrap(code.range(of: "private var themedSearchBar"))
        let end = try XCTUnwrap(code.range(of: "nonisolated enum ConversationSearchBarGlyphs"))
        let bar = String(code[start.upperBound..<end.lowerBound])
        XCTAssertFalse(bar.contains("showGlobalSearch = true"), "une seule loupe au repos")
        XCTAssertTrue(code.contains("ConversationSearchEverywhereRow(searchTextModel: conversationViewModel.searchTextModel)"))
        let empty = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+EmptyState.swift")
        )
        XCTAssertTrue(empty.contains("String(localized: \"search.everywhere\""), "« Aucun résultat » propose d'élargir la recherche")
    }

    /// #21692, règle 3 — champ actif, le panneau montre déjà « Chercher partout » : l'état vide ne le
    /// redit pas. Il ne le propose qu'une fois le panneau replié (clavier fermé).
    func test_noResultsState_offersSearchEverywhere_onlyWhenThePanelDoesNot() throws {
        let list = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift")
        )
        XCTAssertTrue(list.contains("onSearchEverywhere: showSearchOverlay ? nil : { showGlobalSearch = true }"))
        let empty = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+EmptyState.swift")
        )
        XCTAssertTrue(empty.contains("let onSearchEverywhere: (() -> Void)?"))
        XCTAssertTrue(empty.contains("actionLabel: onSearchEverywhere.map {"), "sans action, aucun libellé de bouton")
    }

    /// #21692 — la liste, ses en-têtes de section, ses filtres et le dépôt d'une
    /// conversation sur une section bougent aux jetons de MeeshyMotion, donc
    /// sous « Réduire les animations ».
    func test_listFamily_carriesNoLocalSpringOrEase() throws {
        let files = ["ConversationListView.swift", "ConversationListView+Overlays.swift", "ConversationListView+DragDrop.swift",
                     "ConversationListView+SectionHeader.swift", "ConversationListView+FilterChips.swift",
                     "ConversationListView+Rows.swift", "ConversationRowAvatar.swift"]
        for file in files {
            let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/\(file)"))
            XCTAssertFalse(code.contains(".spring("), "\(file) : ressort local")
            XCTAssertFalse(code.contains(".easeInOut("), "\(file) : courbe locale")
        }
        let helpers = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListHelpers.swift"))
        let header = String(try XCTUnwrap(helpers.components(separatedBy: "struct ConversationPreviewView").first))
        XCTAssertFalse(header.contains(".spring(") || header.contains(".easeInOut(") || header.contains(".easeOut("), "SectionHeaderView suit MeeshyMotion")
        let drop = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+SectionHeader.swift"))
        XCTAssertTrue(drop.contains("reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }
}
