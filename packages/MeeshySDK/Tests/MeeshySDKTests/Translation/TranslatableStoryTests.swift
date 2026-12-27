import Foundation
import Testing
@testable import MeeshySDK

/// Ce qu'une story dit, et les langues où TOUS ses textes se lisent (#26316).
@Suite("TranslatableContent d'une story")
struct TranslatableStoryTests {

    private static func text(_ id: String, _ text: String, _ translations: [String: String] = [:], language: String? = nil) -> StoryTextObject {
        StoryTextObject(id: id, text: text, translations: translations, sourceLanguage: language)
    }

    private static func story(_ texts: [StoryTextObject], caption: String? = nil, versions: [StoryTranslation] = []) -> StoryItem {
        var story = StoryItem(id: "s1", content: caption, storyEffects: StoryEffects(textObjects: texts), translations: versions)
        story.originalLanguage = "en"
        return story
    }

    @Test("une story sans un mot n'a rien à traduire")
    func story_withoutWords() {
        #expect(TranslatableContent(story: Self.story([])) == nil)
        #expect(TranslatableContent(story: Self.story([Self.text("a", "  ")])) == nil)
    }

    @Test("une langue ne compte que si chaque texte de la story l'a")
    func story_countsALanguageOnlyWhenComplete() {
        let content = TranslatableContent(story: Self.story(
            [Self.text("a", "Hello", ["fr": "Bonjour", "es": "Hola"]), Self.text("b", "Bye", ["fr": "Au revoir"])],
            caption: "Sunset", versions: [StoryTranslation(language: "fr", content: "Coucher de soleil"), StoryTranslation(language: "es", content: "Atardecer")]
        ))
        #expect(content?.target == .init(kind: .storyText, id: "s1"))
        #expect(content?.place == .story(storyId: "s1", commentId: nil))
        #expect(content?.text == "Hello\nBye\nSunset")
        #expect(content?.translations == ["fr": "Bonjour\nAu revoir\nCoucher de soleil"])
    }

    @Test("un texte déjà écrit dans la langue ne retient pas les autres")
    func story_aTextAlreadyInTheLanguage() {
        let content = TranslatableContent(story: Self.story([Self.text("a", "Hello", ["fr": "Bonjour"]), Self.text("b", "Salut", language: "fr")]))
        #expect(content?.translations == ["fr": "Bonjour\nSalut"])
    }

    @Test("une légende tirée de la scène n'est pas un second texte")
    func story_derivedCaption() {
        let content = TranslatableContent(story: Self.story([Self.text("a", "Hello", ["fr": "Bonjour"])], caption: "Hello"))
        #expect(content?.text == "Hello")
        #expect(content?.translations == ["fr": "Bonjour"])
    }

    @Test("la langue d'origine servie survit aux traductions qui arrivent, et concourt à son rang")
    func story_originalLanguage() {
        let story = Self.story([Self.text("a", "Hello")], caption: "Sunset")
        #expect(story.mergingContentTranslation(language: "fr", content: "Coucher").originalLanguage == "en")
        let arrived = story.mergingTextObjectTranslations(at: 0, translations: ["fr": "Bonjour"])
        #expect(arrived.originalLanguage == "en")
        #expect(story.mergingContentTranslation(language: "fr", content: "Coucher").resolvedContent(preferredLanguages: ["en", "fr"]) == "Sunset")
    }

    @Test("un commentaire de story garde sa propre traduction, et s'ouvre dans la story")
    func storyComment_place() {
        let comment = FeedComment(id: "k1", author: "Ana", authorId: "a1", content: "Hi", originalLanguage: "en")
        let content = TranslatableContent(comment: comment, in: .story(storyId: "s1", commentId: "k1"))
        #expect(content.target == .init(kind: .comment, id: "k1"))
        #expect(content.place.contentId == "k1")
    }
}
