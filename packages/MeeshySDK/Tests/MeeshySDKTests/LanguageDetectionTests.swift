import Testing
@testable import MeeshySDK

struct LanguageDetectionTests {
    @Test func dominant_readsTheLanguageAndItsConfidence() throws {
        let english = try #require(LanguageDetection.dominant(in: "How are you doing today my friend?"))
        #expect(english.language == "en")
        #expect(english.confidence >= ComposeLanguageQuestion.confidence)
    }

    @Test func dominant_readsFrench() throws {
        let french = try #require(LanguageDetection.dominant(in: "Bonjour, est-ce que tu peux m'aider s'il te plaît ?"))
        #expect(french.language == "fr")
    }

    @Test func dominant_onEmojisAlone_saysNothing() {
        #expect(LanguageDetection.dominant(in: "😅🤣🤣") == nil)
    }

    @Test func dominant_onNothing_saysNothing() {
        #expect(LanguageDetection.dominant(in: "") == nil)
    }
}
