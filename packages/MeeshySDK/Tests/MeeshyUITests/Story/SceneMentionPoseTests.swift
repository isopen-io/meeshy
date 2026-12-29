import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #26805 — la feuille pose une mention dans une variante : la personne est
/// référencée, donc prévenue, et n'a qu'un badge par scène.
@MainActor
final class SceneMentionPoseTests: XCTestCase {

    private func variant(_ id: String) throws -> SceneMentionVariant {
        try XCTUnwrap(SceneMentionVariant.ordered.first { $0.id == id })
    }

    private func badges(_ viewModel: StoryComposerViewModel) -> [StoryTextObject] {
        viewModel.currentEffects.textObjects.filter(\.isMentionBadge)
    }

    func test_pose_pinsThePerson_inTheChosenVariant() throws {
        let viewModel = StoryComposerViewModel()
        let id = SceneMentionPose.pose(userId: "u-a", username: "amani", variant: try variant("neon"), on: viewModel)
        let badge = try XCTUnwrap(badges(viewModel).first)
        XCTAssertEqual(badge.id, id)
        XCTAssertEqual(badge.text, "@amani")
        XCTAssertEqual(SceneMentionVariant.of(badge.mentionLook)?.id, "neon")
        XCTAssertEqual(viewModel.references.map(\.display), [.pinned])
        XCTAssertEqual(viewModel.selectedElementId, id)
    }

    func test_pose_theSamePersonAgain_changesTheBadgeInsteadOfAddingOne() throws {
        let viewModel = StoryComposerViewModel()
        let first = SceneMentionPose.pose(userId: "u-a", username: "amani", variant: try variant("brand"), on: viewModel)
        let second = SceneMentionPose.pose(userId: "u-a", username: "amani", variant: try variant("note"), on: viewModel)
        XCTAssertEqual(first, second)
        XCTAssertEqual(badges(viewModel).count, 1)
        XCTAssertEqual(viewModel.references.count, 1)
        XCTAssertEqual(SceneMentionVariant.of(try XCTUnwrap(badges(viewModel).first).mentionLook)?.id, "note")
    }

    /// Une personne citée sans badge (une note au pied) passe au badge.
    func test_pose_aPersonAlreadyNoted_getsTheBadge() throws {
        let viewModel = StoryComposerViewModel()
        viewModel.addReference(ComposerReference(username: "amani", userId: "u-a", display: .note))
        XCTAssertNotNil(SceneMentionPose.pose(userId: "u-a", username: "amani", variant: try variant("dark"), on: viewModel))
        XCTAssertEqual(badges(viewModel).count, 1)
        XCTAssertEqual(viewModel.references.map(\.display), [.pinned])
    }

    func test_pose_onAFullScene_refuses_withoutDeclaringThePerson() throws {
        let viewModel = StoryComposerViewModel()
        while viewModel.canAddText { _ = viewModel.addText() }
        XCTAssertNil(SceneMentionPose.pose(userId: "u-a", username: "amani", variant: try variant("brand"), on: viewModel))
        XCTAssertTrue(viewModel.references.isEmpty)
    }

    func test_everyVariant_hasItsOwnName() {
        let names = SceneMentionVariant.ordered.map(\.title)
        XCTAssertEqual(Set(names).count, SceneMentionVariant.ordered.count)
        XCTAssertFalse(names.contains(where: \.isEmpty))
    }
}
