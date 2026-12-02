import Testing
@testable import MeeshySDK

/// La carte REMPLACE le lien (#21306, parapluie #21305) : le texte affiché perd
/// l'adresse que la carte montre, et la phrase « 🔗 Réel de X : » qui l'annonçait ;
/// le texte autour reste.
@Suite struct ContentLinkDisplayTextTests {

    private let reel = "https://meeshy.me/l/VePnU2"

    @Test func linkAloneOnItsLineLeavesTheSurroundingText() {
        let text = "Ca met the videos as you propose?\nhttps://meeshy.me/l/VFaEgP"
        #expect(ContentLinkDisplayText.hiding("https://meeshy.me/l/VFaEgP", in: text) == "Ca met the videos as you propose?")
    }

    @Test func generatedSharePhraseLeavesWithItsLink() {
        let text = "Test for reels\n🔗 Reel by elvira ndjiki: \(reel)"
        #expect(ContentLinkDisplayText.hiding(reel, in: text) == "Test for reels")
    }

    @Test func translatedSharePhraseLeavesToo() {
        #expect(ContentLinkDisplayText.hiding(reel, in: "🔗 Réel de elvira ndjiki : \(reel)") == "")
        #expect(ContentLinkDisplayText.hiding(reel, in: "🔗 مقطع elvira: \(reel)") == "")
    }

    @Test func linkInsideASentenceLeavesTheSentenceWhole() {
        #expect(ContentLinkDisplayText.hiding(reel, in: "regarde \(reel) ce soir") == "regarde ce soir")
        #expect(ContentLinkDisplayText.hiding(reel, in: "regarde ça \(reel)") == "regarde ça")
    }

    @Test func linkAloneBecomesEmpty() {
        #expect(ContentLinkDisplayText.hiding(reel, in: "  \(reel)  ") == "")
    }

    @Test func aLinePrefixedByTheLinkGlyphButCarryingMoreTextKeepsThatText() {
        #expect(ContentLinkDisplayText.hiding(reel, in: "🔗 \(reel) à voir absolument") == "🔗 à voir absolument")
    }

    @Test func otherLinksAndTextWithoutTheLinkAreUntouched() {
        let text = "voir https://example.com/a\net merci"
        #expect(ContentLinkDisplayText.hiding(reel, in: text) == text)
        let both = "\(reel) et https://example.com/a"
        #expect(ContentLinkDisplayText.hiding(reel, in: both) == "et https://example.com/a")
    }

    @Test func everyOccurrenceOfTheCardLinkLeaves() {
        #expect(ContentLinkDisplayText.hiding(reel, in: "\(reel)\nhaut\n\(reel)") == "haut")
    }

    @Test func emptyURLChangesNothing() {
        #expect(ContentLinkDisplayText.hiding("", in: "bonjour") == "bonjour")
    }
}
