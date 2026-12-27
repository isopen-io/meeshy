import MeeshySDK

/// Ce qui est écrit dans une langue, scène par scène (#26317) : ce qu'on relit pour reconnaître la langue d'une
/// publication, et ce qui la suit quand l'auteur en confirme une autre.
public nonisolated enum StoryWrittenLanguage {
    public static func texts(of slides: [StorySlide], in language: String) -> [String] {
        slides.flatMap { slide in
            [slide.content].compactMap { $0 }
                + slide.effects.textObjects.filter { ($0.sourceLanguage ?? language) == language }.map(\.text)
        }
    }

    /// Les textes posés dans l'ancienne langue suivent la nouvelle ; les autres gardent la leur.
    public static func respoken(_ slides: [StorySlide], from old: String, to new: String) -> [StorySlide] {
        guard old != new else { return slides }
        return slides.map { slide in
            var slide = slide
            for index in slide.effects.textObjects.indices where slide.effects.textObjects[index].sourceLanguage == old {
                slide.effects.textObjects[index].sourceLanguage = new
            }
            return slide
        }
    }
}
