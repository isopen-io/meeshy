import MeeshySDK

// MARK: - Épingler une personne sur la scène (#26805)

/// **Pose la mention d'une personne, dans une variante.** Le badge et sa
/// référence sont ceux d'`addReference` : la publication la déclare `PINNED`,
/// la personne est prévenue. Une personne n'a qu'UN badge par scène — choisir
/// une autre variante change le sien.
public enum SceneMentionPose {

    @discardableResult
    public static func pose(userId: String, username: String, variant: SceneMentionVariant,
                            on viewModel: StoryComposerViewModel) -> String? {
        let alreadyPosed = badgeId(of: userId, on: viewModel) != nil
        guard alreadyPosed || viewModel.canAddText else { viewModel.refuse(.text); return nil }
        if !alreadyPosed {
            // Une référence restée sans badge sur cette scène empêcherait la pose : elle s'efface d'abord.
            viewModel.references = ComposerReferences.remove(username: username, from: viewModel.references,
                                                             publicationKey: viewModel.currentSlide.id)
            viewModel.addReference(ComposerReference(username: username, userId: userId, display: .pinned))
        }
        guard let id = badgeId(of: userId, on: viewModel) else { return nil }
        var effects = viewModel.currentEffects
        if let index = effects.textObjects.firstIndex(where: { $0.id == id }) {
            effects.textObjects[index].applyMentionLook(variant.look)
        }
        viewModel.currentEffects = effects
        viewModel.selectedElementId = id
        return id
    }

    private static func badgeId(of userId: String, on viewModel: StoryComposerViewModel) -> String? {
        viewModel.currentEffects.textObjects.first { $0.referenceUserId == userId }?.id
    }
}
