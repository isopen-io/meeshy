import Foundation
import Testing
@testable import MeeshySDK

/// **Le destinataire prouve le sticker scellé (#23431, décision #23141 § 6).** La passerelle ne voit pas la
/// référence : l'empreinte du manifeste scellée par l'expéditeur est l'ancre contre un serveur qui servirait un
/// autre manifeste sous la même paire `(pack, rev)`. Tout ce qui ne se prouve pas tombe dans le repli.
@Suite("Preuve d'un sticker scellé")
struct SealedStickerProofTests {

    private typealias Fixtures = StickerRefReadingTests

    private static let digest = String(repeating: "c3", count: 32)

    private func manifest(digest: String = Self.digest, rev: Int = 1) throws -> StickerPackManifest {
        StickerPackManifest(revision: try Fixtures.revision(rev: rev), digest: digest)
    }

    private func claim(_ ref: PackStickerRef, revision: String? = Self.digest) -> SealedStickerClaim {
        SealedStickerClaim(ref: .pack(ref), revision: revision)
    }

    // MARK: - Le destinataire

    @Test("un pack prouvé rend sa référence avec l'alt du MANIFESTE, jamais celui du contenu")
    func provenPackTakesTheManifestAlt() throws {
        let forged = try Fixtures.pack("salut", alt: "💣")
        let verdict = SealedStickerProof.verdict(of: claim(forged), manifest: try manifest(), prism: ["fr"])
        let proven = try #require(verdict.provenReference)
        guard case .pack(let ref) = proven else { Issue.record("un pack prouvé reste un pack"); return }
        #expect(ref.alt == "👋")
        #expect(ref.key == "salut")
    }

    @Test("une empreinte altérée fait tomber le sticker")
    func alteredDigestIsRefused() throws {
        let altered = String(repeating: "c4", count: 32)
        #expect(SealedStickerProof.verdict(of: claim(try Fixtures.pack("salut"), revision: altered),
                                           manifest: try manifest(), prism: ["fr"]) == .refused)
    }

    @Test("un pack sans empreinte, ou sans manifeste joignable, tombe")
    func missingDigestOrManifestIsRefused() throws {
        let ref = try Fixtures.pack("salut")
        #expect(SealedStickerProof.verdict(of: claim(ref, revision: nil), manifest: try manifest(), prism: ["fr"]) == .refused)
        #expect(SealedStickerProof.verdict(of: claim(ref), manifest: nil, prism: ["fr"]) == .refused)
    }

    @Test("un item absent du manifeste tombe")
    func unknownItemIsRefused() throws {
        #expect(SealedStickerProof.verdict(of: claim(try Fixtures.pack("inconnu")), manifest: try manifest(),
                                           prism: ["fr"]) == .refused)
    }

    @Test("une autre version que celle citée tombe")
    func otherRevisionIsRefused() throws {
        #expect(SealedStickerProof.verdict(of: claim(try Fixtures.pack("salut", rev: 2)), manifest: try manifest(rev: 1),
                                           prism: ["fr"]) == .refused)
    }

    @Test("une langue que l'item ne sert pas tombe, même si une autre variante se servirait")
    func unservedLangIsRefused() throws {
        #expect(SealedStickerProof.verdict(of: claim(try Fixtures.pack("salut", lang: "ja")), manifest: try manifest(),
                                           prism: ["fr"]) == .refused)
    }

    @Test("un texte qui déborde sa zone, ou une zone inconnue, tombe")
    func slotsThatDoNotMatchAreRefused() throws {
        let long = try Fixtures.pack("carte", alt: "💌", slots: ["prenom": "Un prénom bien trop long"])
        let stranger = try Fixtures.pack("carte", alt: "💌", slots: ["ville": "Dakar"])
        #expect(SealedStickerProof.verdict(of: claim(long), manifest: try manifest(), prism: ["ar"]) == .refused)
        #expect(SealedStickerProof.verdict(of: claim(stranger), manifest: try manifest(), prism: ["ar"]) == .refused)
    }

    @Test("un emoji et un média de fournisseur se prouvent par leur forme, jamais avec une empreinte")
    func emojiAndProviderAreProvenByShape() throws {
        let emoji = StickerReference.emoji(try #require(EmojiStickerRef(glyph: "😀")))
        #expect(SealedStickerProof.verdict(of: SealedStickerClaim(ref: emoji, revision: nil), manifest: nil, prism: []) == .proven(emoji))
        #expect(SealedStickerProof.verdict(of: SealedStickerClaim(ref: emoji, revision: Self.digest), manifest: nil, prism: []) == .refused)
    }

    @Test("un sticker de bibliothèque ne se prouve jamais scellé (#10789)")
    func userStickerIsRefused() throws {
        let user = StickerReference.user(try #require(UserStickerRef(id: String(repeating: "b2", count: 16), alt: "🐱")))
        #expect(SealedStickerProof.verdict(of: SealedStickerClaim(ref: user, revision: nil), manifest: nil, prism: []) == .refused)
    }

    // MARK: - L'expéditeur

    @Test("l'expéditeur scelle la référence prouvée, l'empreinte de SON manifeste et l'alt suivi des zones")
    func sealingCarriesDigestAndFallback() throws {
        let ref = try Fixtures.pack("carte", alt: "💌", slots: ["prenom": "Awa"])
        let sealed = try #require(SealedStickerProof.sealing(.pack(ref), manifest: try manifest(), prism: ["ar"]))
        #expect(sealed.claim.revision == Self.digest)
        #expect(sealed.fallbackText == "💌 Awa")
    }

    @Test("une zone laissée vide montre son texte par défaut dans le repli")
    func sealingFallbackUsesTheZoneDefault() throws {
        let sealed = try #require(SealedStickerProof.sealing(.pack(try Fixtures.pack("carte", alt: "💌")),
                                                             manifest: try manifest(), prism: ["ar"]))
        #expect(sealed.fallbackText == "💌 Toi")
    }

    @Test("sans manifeste sur l'appareil, rien ne se scelle")
    func sealingWithoutManifestIsNil() throws {
        #expect(SealedStickerProof.sealing(.pack(try Fixtures.pack("salut")), manifest: nil, prism: ["fr"]) == nil)
    }

    @Test("le repli d'un emoji est son glyphe, celui d'un média KLIPY son titre")
    func fallbackOfEmojiAndProvider() throws {
        let emoji = StickerReference.emoji(try #require(EmojiStickerRef(glyph: "😀")))
        #expect(SealedStickerProof.sealing(emoji, manifest: nil, prism: [])?.fallbackText == "😀")
        #expect(SealedStickerProof.sealing(emoji, manifest: nil, prism: [])?.claim.revision == nil)
        let media = try #require(ProviderMediaRef.read([
            "provider": .string("klipy"), "media": .string("gif"), "slug": .string("happy-dance-4Xa"),
            "title": .string("Happy Dance"), "width": .number(480), "height": .number(270),
        ]))
        #expect(SealedStickerProof.sealing(.provider(media), manifest: nil, prism: [])?.fallbackText == "Happy Dance")
    }
}
