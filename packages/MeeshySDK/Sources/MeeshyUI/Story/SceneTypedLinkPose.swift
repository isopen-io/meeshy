import UIKit
import MeeshySDK

// MARK: - Un texte tapé qui est une adresse devient un lien posé (#26804)

/// **Quand la saisie d'un texte se termine, un texte qui EST une adresse
/// devient un sticker cliquable**, à sa place et à son échelle. Une phrase qui
/// contient une adresse reste une phrase.
///
/// Seule une saisie qui a CHANGÉ le texte convertit : annuler rend son texte à
/// l'auteur, et rouvrir puis refermer ce texte ne le lui reprend pas.
public struct SceneTypedLinkPose {

    /// Faux là où le texte finit CUIT dans une image (la retouche d'une photo) :
    /// un lien n'y serait pas cliquable.
    public var isEnabled = true

    private var textAtEntry: String?

    public init() {}

    mutating func begin(with text: StoryTextObject) { textAtEntry = text.text }

    /// Le lien que ce texte doit devenir ; `nil` : il reste un texte.
    func link(in text: StoryTextObject) -> SceneTypedLink? {
        guard isEnabled, text.text != textAtEntry, text.isLocked != true, !text.isMentionBadge else { return nil }
        return SceneLink.recognized(in: text.text)
    }

    /// La saisie de `text` vient de finir : le lien prend sa place, en UNE
    /// écriture — donc une seule annulation. `nil` : rien n'a bougé.
    @discardableResult
    static func finish(_ text: StoryTextObject, on viewModel: StoryComposerViewModel) -> String? {
        guard let link = viewModel.typedLinkPose.link(in: text), viewModel.canAddSticker,
              let sticker = sticker(for: link, replacing: text) else { return nil }
        var effects = viewModel.currentEffects
        effects.textObjects.removeAll { $0.id == text.id }
        effects.stickerObjects = (effects.stickerObjects ?? []) + [sticker]
        viewModel.currentEffects = effects
        viewModel.zIndexMap[text.id] = nil
        viewModel.zIndexMap[sticker.id] = sticker.zIndex
        viewModel.selectedElementId = sticker.id
        UIAccessibility.post(notification: .announcement, argument: String(
            localized: "story.canvas.a11y.textBecameLink",
            defaultValue: "Le texte est devenu un lien", bundle: .module))
        complete(sticker.id, url: link.url, on: viewModel)
        return sticker.id
    }

    /// La première forme de lien, là où était le texte, pour le même temps.
    private static func sticker(for link: SceneTypedLink, replacing text: StoryTextObject) -> StorySticker? {
        guard let template = StickerTemplateCatalog.template(id: SceneLinkStyle.ordered[0]) else { return nil }
        let slots = SceneLink.posedSlots(url: link.url)
        return StorySticker(emoji: template.fallbackEmoji, templateId: template.id,
                            slots: slots, animation: template.animation,
                            sourceLanguage: text.sourceLanguage,
                            x: text.x, y: text.y,
                            scale: template.posedScale * SceneLink.posedScale(slots) * text.scale,
                            rotation: text.rotation, zIndex: text.zIndex,
                            startTime: text.startTime, duration: text.duration,
                            fadeIn: text.fadeIn, fadeOut: text.fadeOut)
    }

    /// Le titre de la page, ou la publication derrière un lien suivi, arrivent
    /// après la pose : le lien est déjà là, il se complète.
    private static func complete(_ id: String, url: URL, on viewModel: StoryComposerViewModel) {
        guard let provider = SceneContentCards.provider, SceneContentRef(link: url.absoluteString) == nil else { return }
        Task { [weak viewModel] in
            let facts = await provider.facts(about: url)
            guard facts != .none, let viewModel else { return }
            apply(facts, to: id, url: url, on: viewModel)
        }
    }

    /// N'écrit que si le lien est encore là, avec la même adresse. Un titre qui
    /// arrive ne fait pas déborder la carte, et le grossissement que l'auteur
    /// lui a donné depuis reste.
    static func apply(_ facts: SceneLinkFacts, to id: String, url: URL, on viewModel: StoryComposerViewModel) {
        guard let slide = viewModel.slides.firstIndex(where: { slide in
            (slide.effects.stickerObjects ?? []).contains { $0.id == id && SceneLink.url(of: $0) == url }
        }) else { return }
        var effects = viewModel.slides[slide].effects
        guard var stickers = effects.stickerObjects,
              let index = stickers.firstIndex(where: { $0.id == id }) else { return }
        let slots = SceneLink.posedSlots(url: url, facts: facts)
        stickers[index].scale *= SceneLink.posedScale(slots) / SceneLink.posedScale(stickers[index].slots)
        stickers[index].slots = slots
        effects.stickerObjects = stickers
        viewModel.slides[slide].effects = effects
    }
}
