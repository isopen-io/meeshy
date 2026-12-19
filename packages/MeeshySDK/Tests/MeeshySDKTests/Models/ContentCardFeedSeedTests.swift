import Foundation
import Testing
@testable import MeeshySDK

/// **La carte d'un post que le fil tient déjà** (#19365) : une bulle qui cite un post vu dans le fil le montre dès sa
/// première image, lu sur le `FeedPost` du cache. Chaque cas se lit en PARITÉ : la carte amorcée du `FeedPost` projeté
/// d'un `APIPost` est celle que `GET /posts/:id` aurait donnée pour ce même `APIPost` — la revalidation silencieuse ne
/// change donc rien à l'écran.
struct ContentCardFeedSeedTests {

    private static let author = #"{"id":"6ada27bf28983c39d9838be9","username":"amani","displayName":"Amani Diallo","avatar":"/u/a.jpg"}"#

    private func post(_ fields: String, author: String = Self.author) throws -> APIPost {
        let json = #"{"id":"66f0c0ffee0000000000c0de","createdAt":"2026-11-04T09:55:10.287Z","author":\#(author),\#(fields)}"#
        return try MeeshyCoders.decoder(.api).decode(APIPost.self, from: Data(json.utf8))
    }

    @discardableResult
    private func expectParity(_ fields: String, author: String = Self.author,
                              preferredLanguages: [String] = []) throws -> ContentCard {
        let api = try post(fields, author: author)
        let seeded = ContentCard(feedPost: api.toFeedPost(), preferredLanguages: preferredLanguages)
        let served = ContentCard(post: api, preferredLanguages: preferredLanguages)
        #expect(seeded == served)
        return seeded
    }

    private static let spanish = #""type":"POST","content":"Hola a todos","originalLanguage":"es","translations":{"en":{"text":"Hello everyone"},"fr":{"text":"Bonjour à tous"}}"#
    private static let image = #"{"id":"m-img","mimeType":"image/jpeg","fileUrl":"/f/i.jpg","thumbnailUrl":"/t/i.jpg","width":1200,"height":900}"#
    private static let video = #"{"id":"m-vid","mimeType":"video/mp4","fileUrl":"/f/v.mp4","thumbnailUrl":"/t/v.jpg","duration":12000}"#
    private static let audio = #"{"id":"m-aud","mimeType":"audio/mpeg","fileUrl":"/f/a.mp3","duration":31000}"#

    // MARK: - Prisme : le fil garde l'original et ses traductions

    @Test func feedSeed_servesTheReadersLanguage_onARankOtherThanTheFirst() throws {
        let card = try expectParity(Self.spanish, preferredLanguages: ["de", "en"])
        #expect(card.text == "Hello everyone")
        #expect(card.textVersions.servedLanguage == "en")
        #expect(card.textVersions.text(in: "es") == "Hola a todos")
    }

    @Test func feedSeed_withoutAMatchingTranslation_servesTheOriginal() throws {
        let card = try expectParity(Self.spanish, preferredLanguages: ["de"])
        #expect(card.text == "Hola a todos")
    }

    @Test func feedSeed_neverServesATranslationTheFeedResolvedForAnotherReader() throws {
        let api = try post(Self.spanish)
        let resolvedForAnother = api.toFeedPost(preferredLanguages: ["fr"])
        let card = ContentCard(feedPost: resolvedForAnother, preferredLanguages: ["en"])
        #expect(card.text == "Hello everyone", "la carte relit le Prisme de SON lecteur, jamais le texte déjà résolu du fil")
    }

    // MARK: - Ce que la carte montre

    @Test func feedSeed_authorStatsAndEngagement_areTheFeeds() throws {
        let card = try expectParity(
            #""type":"POST","content":"x","viewCount":40,"likeCount":7,"commentCount":2,"bookmarkCount":3,"isLikedByMe":true,"isBookmarkedByMe":true"#
        )
        #expect(card.author.name == "Amani Diallo")
        #expect(card.author.avatarURL == "/u/a.jpg")
        #expect(card.stats == ContentCard.Stats(views: 40, likes: 7, comments: 2, bookmarks: 3))
        #expect(card.isLikedByMe)
        #expect(card.isBookmarkedByMe)
        #expect(card.isViewedByMe == nil, "le fil ne garde pas la vue du lecteur : la carte n'affirme rien")
    }

    @Test func feedSeed_authorWithoutDisplayName_isTheHandle() throws {
        let card = try expectParity(#""type":"POST","content":"x""#, author: #"{"id":"a1","username":"lume"}"#)
        #expect(card.author.name == "@lume")
    }

    @Test func feedSeed_severalMedia_isTheSameSlideshowAsTheCard() throws {
        let card = try expectParity(#""type":"POST","media":[\#(Self.image),\#(Self.audio),\#(Self.video)]"#)
        #expect(card.media?.id == "m-img")
        #expect(card.extraMediaCount == 2)
    }

    @Test func feedSeed_reelClip_isPortraitWithItsDuration() throws {
        let card = try expectParity(#""type":"REEL","media":[\#(Self.video)]"#)
        #expect(card.kind == .reel)
        #expect(card.media?.aspectRatio == ContentCard.portraitAspectRatio)
        #expect(card.media?.durationSeconds == 12)
    }

    @Test func feedSeed_soundOnly_isTheSoundComponent() throws {
        let card = try expectParity(#""type":"POST","media":[\#(Self.audio)]"#)
        #expect(card.visual == .sound(ContentCard.Sound(attachmentId: "m-aud", url: "/f/a.mp3", durationSeconds: 31)))
    }

    @Test func feedSeed_bareRepost_showsTheOriginal_withTheLinkedPostsCounters() throws {
        let card = try expectParity(
            #""type":"POST","content":null,"viewCount":3,"repostOf":{"id":"66f0c0ffee0000000000beef","type":"REEL","content":"Le reel","originalLanguage":"fr","createdAt":"2026-11-01T08:00:00.000Z","author":{"id":"o1","username":"lume","displayName":"Lumé"},"media":[{"id":"v","mimeType":"video/mp4","thumbnailUrl":"/t/v.jpg","duration":9000}]}"#
        )
        #expect(card.author.name == "Lumé")
        #expect(card.text == "Le reel")
        #expect(card.stats.views == 3)
        #expect(card.ownerId == "6ada27bf28983c39d9838be9")
    }

    @Test func feedSeed_quote_keepsItsOwnText() throws {
        let card = try expectParity(
            #""type":"POST","content":"Mon avis","repostOf":{"id":"o","content":"L'original","createdAt":"2026-11-01T08:00:00.000Z","author":{"id":"o1","username":"lume"}}"#
        )
        #expect(card.text == "Mon avis")
    }

    @Test func feedSeed_untypedPost_takesTheAnnouncedKind() throws {
        let api = try post(#""content":"x""#)
        let card = ContentCard(feedPost: api.toFeedPost(), preferredLanguages: [], announcedKind: .reel)
        #expect(card.kind == .reel)
    }
}
