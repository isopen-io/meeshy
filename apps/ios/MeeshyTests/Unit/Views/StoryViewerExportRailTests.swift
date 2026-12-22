import XCTest
@testable import Meeshy

// MARK: - StoryViewerExportRailTests
//
// Le rail ne porte plus « Enregistrer » (#25565) : la même clé y rangeait la
// story dans la photothèque quand l'entrée du menu « … » la rend habillée puis
// ouvre la feuille du système — deux effets sous un même mot. Le rail garde
// l'ANNEAU d'un enregistrement en cours, pour toute story, et son annulation.
//
// `StoryExportRailButtons.resolve` est un résolveur PUR, testé sans monter de
// vue SwiftUI (pas de cible UI-test dans ce projet).
final class StoryViewerExportRailTests: XCTestCase {

    func test_resolve_noSaveInFlight_showsNothing() {
        XCTAssertFalse(StoryExportRailButtons.resolve(saveProgress: nil).showsSaveProgressRing)
    }

    /// #13871 : le menu « … » enregistre ou image la story — son anneau doit
    /// tourner au rail, sinon ni progression ni annulation.
    func test_resolve_exportInFlight_showsTheRing() {
        XCTAssertTrue(StoryExportRailButtons.resolve(saveProgress: 0.5).showsSaveProgressRing)
    }

    func test_resolve_progressAtBounds_stillShowsTheRing() {
        XCTAssertTrue(StoryExportRailButtons.resolve(saveProgress: 0).showsSaveProgressRing)
        XCTAssertTrue(StoryExportRailButtons.resolve(saveProgress: 1).showsSaveProgressRing)
    }

    func test_theRailReadsTheProgress_ofEveryStory_andOffersNoSecondSave() throws {
        let control = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryExportRailControl.swift")
        XCTAssertTrue(control.contains("let exportSaveProgress = story.flatMap { saveService.progress(for: $0.id) }"))
        XCTAssertTrue(control.contains("saveService.cancel(storyId: story.id)"), "L'anneau du rail reste annulable.")
        XCTAssertFalse(control.contains("saveService.save(story:"), "Un seul « Enregistrer » par écran : celui du menu.")
        XCTAssertFalse(control.contains("\"story.viewer.action.save\""))
        let rail = MyStoriesSourceCorpus.strippingComments(try sidebar())
        XCTAssertTrue(rail.contains("StoryExportRailControl(story: currentStory, saveService: saveService)"))
        XCTAssertFalse(rail.contains("let exportSaveProgress"), "la progression se lit dans le contrôle, pas dans le rail")
        XCTAssertFalse(rail.contains("\"story.viewer.action.save\""))
    }

    /// « Mes stories » garde l'enregistrement en photothèque et son anneau.
    func test_myStories_keepsThePhotoLibrarySave() {
        XCTAssertTrue(MyStoriesSourceCorpus.text().contains("StoryPhotoSaveService.shared.save(story: story)"),
                      "« Mes stories » enregistre toujours en photothèque.")
    }

    // MARK: - #9953 : plus de « Partager » au rail de l'auteur, « Envoyer » reste

    private func sidebar() throws -> String {
        try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift")
    }

    func test_theAuthorRail_noLongerCarriesTheShareButton() throws {
        let rail = try sidebar()
        XCTAssertFalse(rail.contains("storySaveRequested"), "Le rail n'ouvre plus la feuille d'export.")
        XCTAssertFalse(rail.contains("story.viewer.action.share"), "Plus de bouton « Partager » au rail.")
        XCTAssertFalse(rail.contains("square.and.arrow.up.fill"))
    }

    func test_send_staysOnTheRail_forEveryReader() throws {
        XCTAssertTrue(try sidebar().contains("story.viewer.action.send"))
        let plan = StoryActionRailPlan.resolve(isOwnStory: true, canReply: false, isPublicStory: false,
                                               hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false)
        XCTAssertTrue(plan.showsForward, "« Envoyer » transfère n'importe où dans l'app — auteur compris.")
        let other = StoryActionRailPlan.resolve(isOwnStory: false, canReply: true, isPublicStory: false,
                                                hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false)
        XCTAssertTrue(other.showsForward)
    }
}
