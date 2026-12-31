import Foundation
import Testing
@testable import MeeshySDK

/// **Un son publié garde ce qu'il est** (#21810) : un fichier son porté par une publication, un commentaire, un réel ou
/// une carte arrivait au lecteur sans nature, et se jouait comme un vocal sans nom. Absente, la nature n'est jamais
/// inventée ; inconnue ou mal formée, elle ne fait pas disparaître son porteur.
@Suite("La nature d'un son publié")
struct PublishedAudioKindTests {

    private static func media(_ extra: String = "") -> String {
        #"{"id":"pm1","mimeType":"audio/mpeg","fileUrl":"https://cdn.meeshy.me/x.mp3","originalName":"Podcast.mp3"\#(extra)}"#
    }

    private static func served(_ extra: String = "") throws -> APIPostMedia {
        try JSONDecoder().decode(APIPostMedia.self, from: Data(media(extra).utf8))
    }

    @Test("la nature servie arrive au lecteur", arguments: AudioKind.allCases)
    func servedKind_reachesThePlayer(kind: AudioKind) throws {
        let media = try Self.served(#","audioKind":"\#(kind.rawValue)""#).toFeedMedia()
        #expect(media.audioKind == kind)
        #expect(media.toMessageAttachment().audioKind == kind)
        #expect(media.toMessageAttachment().originalName == "Podcast.mp3")
    }

    @Test("absente, inconnue ou mal formée : aucune nature, et le média reste", arguments: [
        "", #","audioKind":null"#, #","audioKind":"hologram""#, #","audioKind":7"#, #","audioKind":{"a":1}"#
    ])
    func unusableKind_isAbsent_andKeepsItsMedia(extra: String) throws {
        let media = try Self.served(extra).toFeedMedia()
        #expect(media.id == "pm1")
        #expect(media.audioKind == nil)
        #expect(media.toMessageAttachment().audioKind == nil)
    }

    @Test("le cache garde la nature, et une ligne d'avant le champ se relit")
    func cache_keepsTheKind() throws {
        let file = FeedMedia(type: .audio, url: "https://cdn.meeshy.me/x.mp3", fileName: "Podcast.mp3", audioKind: .file)
        let kept = try JSONDecoder().decode(FeedMedia.self, from: JSONEncoder().encode(file))
        #expect(kept.audioKind == .file)
        let before = #"{"id":"m1","type":"audio","url":"https://cdn.meeshy.me/x.mp3","thumbnailColor":"4ECDC4"}"#
        #expect(try JSONDecoder().decode(FeedMedia.self, from: Data(before.utf8)).audioKind == nil)
    }

    @Test("le modèle servi se réécrit et se relit avec sa nature, ou sans")
    func servedModel_roundTrips() throws {
        let talkie = try Self.served(#","audioKind":"talkie""#)
        #expect(try JSONDecoder().decode(APIPostMedia.self, from: JSONEncoder().encode(talkie)).audioKind == .talkie)
        #expect(try JSONDecoder().decode(APIPostMedia.self, from: JSONEncoder().encode(Self.served())).audioKind == nil)
    }

    @Test("un commentaire garde la nature de son son")
    func comment_keepsTheKind() throws {
        let json = #"{"id":"c1","content":"","createdAt":"2026-12-30T00:00:00.000Z","author":{"id":"u1","username":"awa"},"media":[\#(Self.media(#","audioKind":"file""#))]}"#
        let comment = try MeeshyCoders.decoder(.api).decode(APIPostComment.self, from: Data(json.utf8))
        #expect(comment.media?.first?.audioKind == .file)
    }

    private static func cardSound(_ extra: String = "") throws -> ContentCard.Sound? {
        let json = #"{"id":"p1","type":"POST","createdAt":"2026-12-30T00:00:00.000Z","author":{"id":"u1","username":"awa"},"media":[\#(media(extra))]}"#
        let post = try MeeshyCoders.decoder(.api).decode(APIPost.self, from: Data(json.utf8))
        guard case .sound(let sound) = ContentCard(post: post, preferredLanguages: []).visual else { return nil }
        return sound
    }

    @Test("la carte d'un son porte sa nature, et le nom d'un fichier seulement")
    func card_carriesTheKind() throws {
        let file = try #require(try Self.cardSound(#","audioKind":"file""#))
        #expect(file.audioKind == .file)
        #expect(file.fileName == "Podcast.mp3")
        let voice = try #require(try Self.cardSound(#","audioKind":"voice""#))
        #expect(voice.audioKind == .voice)
        #expect(voice.fileName == nil)
        let undeclared = try #require(try Self.cardSound())
        #expect(undeclared.audioKind == nil)
        #expect(undeclared.fileName == nil)
    }
}

/// Ce qu'un envoi déclare : un fichier choisi est un `file`, une prise du micro ne déclare rien.
@Suite("La nature déclarée à l'envoi d'un son publié")
struct PublishedUploadProvenanceTests {

    private func copy(_ name: String) -> URL {
        URL(fileURLWithPath: "/tmp").appendingPathComponent(ImportedCopyName.copyName(of: name, through: .composerSound))
    }

    @Test("une copie importée se déclare fichier son")
    func importedCopy_isAFile() {
        #expect(UploadProvenance.published(fileURL: copy("Podcast.mp3"), mimeType: "audio/mpeg").audioKind == .file)
    }

    @Test("le nom gardé en file suffit, quand le fichier s'appelle 0.mp3")
    func queuedName_isEnough() {
        let queued = URL(fileURLWithPath: "/tmp/0.mp3")
        #expect(UploadProvenance.published(fileURL: queued, mimeType: "audio/mpeg", chosenName: "Podcast.mp3").audioKind == .file)
        #expect(UploadProvenance.published(fileURL: queued, mimeType: "audio/mpeg").audioKind == nil)
    }

    @Test("une photo choisie ne déclare aucune nature de son")
    func pickedPhoto_declaresNothing() {
        #expect(UploadProvenance.published(fileURL: copy("plage.jpg"), mimeType: "image/jpeg").audioKind == nil)
    }
}
