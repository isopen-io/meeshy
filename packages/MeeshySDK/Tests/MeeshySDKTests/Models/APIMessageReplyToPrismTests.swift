import Testing
import Foundation
@testable import MeeshySDK

/// Le message CITÉ descend le Prisme et honore sa protection — au moment où
/// la citation est COMPOSÉE, sur le fil REST comme au cache (#4945,
/// D-QUOTE-05).
///
/// Trois règles, chacune avec son témoin :
/// 1. la descente est ORDONNÉE et la première langue servie gagne — le témoin
///    de rang s'écrit sur un rang AUTRE que le premier, sinon le court-circuit
///    interdit et la règle juste rendent le même verdict (leçon 261) ;
/// 2. `nil` ⇒ original, JAMAIS `translations.first` ;
/// 3. un message à vue unique / flouté / chiffré ne republie pas son texte
///    dans chaque citation : placeholder, même vocabulaire que
///    `protectedPreview` côté passerelle.
@Suite("APIMessageReplyTo — Prisme, protection et faits du média cité")
struct APIMessageReplyToPrismTests {

    // MARK: - Fabriques

    private static func decodeReplyTo(_ json: String) throws -> APIMessageReplyTo {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIMessageReplyTo.self, from: Data(json.utf8))
    }

    private static func translation(_ lang: String, _ text: String, isEncrypted: Bool = false) -> String {
        """
        {"id":"q1-\(lang)","messageId":"q1","targetLanguage":"\(lang)","translatedContent":"\(text)",
         "translationModel":"nllb","isEncrypted":\(isEncrypted)}
        """
    }

    private static func quoted(
        content: String = "Hello",
        originalLanguage: String? = "en",
        translations: [String] = [],
        protection: String = "",
        attachments: String = "[]"
    ) -> String {
        let lang = originalLanguage.map { "\"originalLanguage\":\"\($0)\"," } ?? ""
        return """
        {"id":"q1","content":"\(content)",\(lang)"senderId":"p-bob",
         "sender":{"id":"p-bob","displayName":"Bob","userId":"u-bob","avatar":"https://cdn.meeshy.me/bob.jpg"},
         "translations":[\(translations.joined(separator: ","))],\(protection)
         "attachments":\(attachments)}
        """
    }

    private static let photo = """
    {"id":"a1","mimeType":"image/jpeg","fileSize":204800,"width":1024,"height":768,
     "thumbnailUrl":"https://cdn.meeshy.me/a1-t.jpg","thumbHash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"}
    """

    private static let location = """
    {"id":"a0","mimeType":"application/x-location","latitude":48.85,"longitude":2.35}
    """

    // MARK: - Décodage complet

    @Test("les champs de Prisme et de protection décodent depuis le fil REST")
    func decodesPrismAndProtectionFields() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("fr", "Bonjour")],
            protection: """
            "isViewOnce":true,"isBlurred":false,"expiresAt":"2026-09-03T10:00:00Z",
            "effectFlags":4,"isEncrypted":false,"encryptionMode":null,
            """
        ))
        #expect(reply.originalLanguage == "en")
        #expect(reply.translations?.count == 1)
        #expect(reply.translations?.first?.translatedContent == "Bonjour")
        #expect(reply.isViewOnce == true)
        #expect(reply.isBlurred == false)
        #expect(reply.expiresAt != nil)
        #expect(reply.effectFlags == 4)
        #expect(reply.isEncrypted == false)
        #expect(reply.encryptionMode == nil)
    }

    @Test("un fil ancien sans ces champs décode toujours — tout est optionnel")
    func legacyWireDecodes() throws {
        let reply = try Self.decodeReplyTo("""
        {"id":"q1","content":"Hello","senderId":"p-bob"}
        """)
        #expect(reply.id == "q1")
        #expect(reply.originalLanguage == nil)
        #expect(reply.translations == nil)
        #expect(reply.isViewOnce == nil)
        #expect(reply.isProtected == false)
    }

    /// Tolérant par ÉLÉMENT, pas par tableau (f7dfb23cf1) : une entrée
    /// malformée est écartée, la clé PRÉSENTE reste un tableau — vide si rien
    /// n'est lisible. Ce témoin attendait `nil`, la forme de l'ancien décodage
    /// qui jetait le tableau entier ; aucun consommateur ne distingue `nil` de
    /// `[]` (`toReplyReference` lit `translations ?? []`), et l'invariant qui
    /// compte est le texte servi.
    @Test("une entrée de traduction malformée ne fait pas tomber la citation")
    func malformedTranslationEntryIsIsolated() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(translations: ["{\"targetLanguage\":\"fr\"}"]))
        #expect(reply.id == "q1")
        #expect(reply.translations?.isEmpty == true)
        #expect(reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"]).previewText == "Hello")
    }

    @Test("une entrée malformée à côté d'une bonne : la bonne reste, et c'est elle qui est servie")
    func wellFormedTranslationSurvivesAMalformedSibling() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: ["{\"targetLanguage\":\"de\"}", Self.translation("fr", "Bonjour")]
        ))
        #expect(reply.translations?.count == 1)
        #expect(reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"]).previewText == "Bonjour")
    }

    // MARK: - Prisme

    @Test("rang 2 servi quand le rang 1 n'a pas de traduction")
    func secondRankWinsWhenFirstIsAbsent() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("es", "Hola"), Self.translation("de", "Hallo")]
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr", "es", "de"])
        #expect(reference.previewText == "Hola")
    }

    @Test("rang 1 servi même quand la langue d'origine occupe un rang inférieur")
    func primaryRankBeatsOriginalAtLowerRank() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(translations: [Self.translation("fr", "Bonjour")]))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr", "en"])
        #expect(reference.previewText == "Bonjour")
    }

    @Test("la langue d'origine gagne À SON RANG : l'original, pas une traduction de rang inférieur")
    func originalWinsAtItsOwnRank() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(translations: [Self.translation("fr", "Bonjour")]))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["en", "fr"])
        #expect(reference.previewText == "Hello")
    }

    @Test("aucune langue servie ⇒ l'original, jamais translations.first")
    func noServedLanguageFallsBackToOriginalNeverFirst() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("es", "Hola"), Self.translation("de", "Hallo")]
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr", "it"])
        #expect(reference.previewText == "Hello")
    }

    @Test("sans prisme du lecteur, l'original")
    func emptyPrismServesOriginal() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(translations: [Self.translation("fr", "Bonjour")]))
        #expect(reply.toReplyReference(currentUserId: nil, preferredLanguages: []).previewText == "Hello")
    }

    @Test("un cryptogramme n'est pas une traduction : la descente le saute")
    func encryptedTranslationIsSkipped() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("fr", "Y2lwaGVy", isEncrypted: true), Self.translation("es", "Hola")]
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr", "es"])
        #expect(reference.previewText == "Hola")
    }

    @Test("les codes régionaux se rapprochent de leur langue primaire")
    func regionTaggedCodesMatchPrimarySubtag() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(translations: [Self.translation("fr", "Bonjour")]))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr-CA"])
        #expect(reference.previewText == "Bonjour")
    }

    /// Deux clés qui se canonisent PAREIL — `"fr"` et `"fr-CA"` coexistent sur
    /// le fil — se départagent par leur CONTENU, jamais par l'ordre du
    /// dictionnaire : un `Dictionary` Swift n'en a aucun, si bien qu'écrire la
    /// dernière rencontrée ferait rendre à la MÊME charge deux textes
    /// différents d'un lancement à l'autre. La clé DÉJÀ canonique gagne.
    @Test("entre « fr » et « fr-CA », la clé déjà canonique gagne")
    func canonicalKeyBeatsRegionTaggedTwin() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("fr-CA", "Salut"), Self.translation("fr", "Bonjour")]
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"])
        #expect(reference.previewText == "Bonjour")
    }

    /// Aucune des deux n'étant canonique, le départage reste STABLE : la plus
    /// petite lexicographiquement. Arbitraire — mais le même texte à chaque
    /// lancement, ce qu'un `Dictionary` seul ne garantit pas.
    @Test("entre deux variantes régionales, le départage est stable")
    func regionTaggedTwinsAreBrokenDeterministically() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            translations: [Self.translation("fr-CA", "Salut"), Self.translation("fr-BE", "Bonjour une fois")]
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"])
        #expect(reference.previewText == "Bonjour une fois")
    }

    // MARK: - Protection

    @Test("vue unique ⇒ placeholder « 👁️ 🖼️ » et citation protégée, jamais le texte")
    func viewOnceQuoteServesPlaceholder() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            content: "le secret",
            translations: [Self.translation("fr", "le secret traduit")],
            protection: "\"isViewOnce\":true,",
            attachments: "[\(Self.photo)]"
        ))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"])
        #expect(reference.previewText == "👁️ 🖼️")
        #expect(reference.attachmentIsProtected == true)
        #expect(reference.quotedMediaIsProtected)
        #expect(!reference.offersMediaGate)
    }

    // MARK: - La nature de disparition du cité (#9573)

    @Test("sans effectFlags, la nature du cité n'est pas déclarée — la citation est illisible")
    func quoteWithoutEffectFlagsDeclaresNoNature() throws {
        let reference = try Self.decodeReplyTo(Self.quoted()).toReplyReference(currentUserId: "u-me", preferredLanguages: ["en"])
        #expect(reference.quotedExitNature == nil)
        #expect(!reference.quotedContentMayLeave(quotedMessage: nil))
    }

    @Test("effectFlags déclaré ⇒ la nature est celle que la loi de sortie lit")
    func quoteWithEffectFlagsDeclaresItsNature() throws {
        func nature(_ protection: String) throws -> ContentExitLaw.Nature? {
            try Self.decodeReplyTo(Self.quoted(protection: protection))
                .toReplyReference(currentUserId: "u-me", preferredLanguages: ["en"]).quotedExitNature
        }
        #expect(try nature("\"effectFlags\":0,") == .ordinary)
        #expect(try nature("\"effectFlags\":1,") == .afterReadFlame, "éphémère sans durée lisible : fermé")
        #expect(try nature("\"effectFlags\":9,") == .afterReadFlame)
        #expect(try nature("\"effectFlags\":4,") == .viewOnce)
        #expect(try nature("\"effectFlags\":0,\"isViewOnce\":true,") == .viewOnce)
        #expect(try nature("\"effectFlags\":0,\"expiresAt\":\"2026-10-14T10:00:00Z\",") == .afterReadFlame)
    }

    @Test("une citation ordinaire déclarée laisse sortir son contenu ; changer son texte garde sa nature")
    func ordinaryDeclaredQuoteMayLeave() throws {
        let reference = try Self.decodeReplyTo(Self.quoted(protection: "\"effectFlags\":0,"))
            .toReplyReference(currentUserId: "u-me", preferredLanguages: ["en"])
        #expect(reference.quotedContentMayLeave(quotedMessage: nil))
        #expect(reference.withPreviewText("autre").quotedExitNature == .ordinary)
    }

    @Test("flouté ⇒ « 🌫️ 💬 » sur un message texte")
    func blurredTextQuoteServesPlaceholder() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(content: "le secret", protection: "\"isBlurred\":true,"))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["en"])
        #expect(reference.previewText == "🌫️ 💬")
        #expect(reference.attachmentIsProtected == true)
    }

    @Test("chiffré ⇒ « 🔒 💬 »")
    func encryptedQuoteServesPlaceholder() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            content: "Y2lwaGVy", protection: "\"isEncrypted\":true,\"encryptionMode\":\"e2ee\","
        ))
        #expect(reply.toReplyReference(currentUserId: nil, preferredLanguages: []).previewText == "🔒 💬")
    }

    @Test("le bitfield canonique protège seul, quand le champ hérité est faux")
    func effectFlagsAloneProtect() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            content: "le secret", protection: "\"isViewOnce\":false,\"effectFlags\":4,"
        ))
        #expect(reply.isProtected)
        #expect(reply.toReplyReference(currentUserId: nil, preferredLanguages: []).previewText == "👁️ 💬")
    }

    @Test("un message éphémère non protégé sert son texte : la protection ne se devine pas")
    func ephemeralAloneIsNotProtected() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(
            content: "à bientôt", protection: "\"expiresAt\":\"2026-09-03T10:00:00Z\",\"effectFlags\":1,"
        ))
        #expect(!reply.isProtected)
        #expect(reply.toReplyReference(currentUserId: nil, preferredLanguages: []).previewText == "à bientôt")
    }

    // MARK: - Média représentatif et faits

    @Test("le média représentatif saute la localisation, et ses sept faits voyagent")
    func representativeSkipsLocationAndCarriesFacts() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(attachments: "[\(Self.location),\(Self.photo)]"))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: [])
        #expect(reference.attachmentType == "image")
        #expect(reference.attachmentThumbnailUrl == "https://cdn.meeshy.me/a1-t.jpg")
        #expect(reference.attachmentThumbHash == "1QcSHQRnh493V4dIh4eXh1h4kJUI")
        #expect(reference.attachmentWidth == 1024)
        #expect(reference.attachmentHeight == 768)
        #expect(reference.attachmentFileSize == 204800)
        #expect(reference.attachmentDurationMs == nil)
        #expect(reference.attachmentPageCount == nil)
        #expect(reference.attachmentMimeType == "image/jpeg")
        #expect(reference.attachmentIsProtected == nil)
    }

    @Test("une localisation seule reste le média représentatif")
    func locationAloneIsRepresentative() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(attachments: "[\(Self.location)]"))
        #expect(reply.attachments?.quotedRepresentative?.id == "a0")
    }

    @Test("la protection déclarée de la pièce jointe voyage quand le message ne l'est pas")
    func attachmentProtectionTravels() throws {
        let protectedPhoto = """
        {"id":"a2","mimeType":"image/jpeg","isViewOnce":true,"thumbnailUrl":"https://cdn.meeshy.me/a2-t.jpg"}
        """
        let reply = try Self.decodeReplyTo(Self.quoted(content: "", attachments: "[\(protectedPhoto)]"))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: [])
        #expect(reference.attachmentIsProtected == true)
        #expect(reference.previewText == "")
    }

    // MARK: - Identité

    @Test("isMe se résout sur l'utilisateur, pas sur l'identifiant de participant")
    func isMeResolvesOnUserId() throws {
        let reply = try Self.decodeReplyTo(Self.quoted())
        #expect(reply.toReplyReference(currentUserId: "u-bob", preferredLanguages: []).isMe)
        #expect(!reply.toReplyReference(currentUserId: "u-me", preferredLanguages: []).isMe)
        #expect(!reply.toReplyReference(currentUserId: nil, preferredLanguages: []).isMe)
    }

    @Test("l'auteur et son avatar sont gravés")
    func authorIsEngraved() throws {
        let reference = try Self.decodeReplyTo(Self.quoted())
            .toReplyReference(currentUserId: nil, preferredLanguages: [])
        #expect(reference.messageId == "q1")
        #expect(reference.authorName == "Bob")
        #expect(reference.authorAvatarUrl == "https://cdn.meeshy.me/bob.jpg")
        #expect(!reference.isStoryReply)
    }

    // MARK: - APIMessage.toMessage câble la même descente

    @Test("toMessage(preferredLanguages:) sert la citation dans la langue du lecteur")
    func toMessageThreadsThePrism() throws {
        let json = """
        {"id":"m1","conversationId":"c1","senderId":"p-me","content":"ma réponse",
         "createdAt":"2026-09-03T10:00:00Z","replyToId":"q1",
         "replyTo":\(Self.quoted(translations: [Self.translation("fr", "Bonjour")]))}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let api = try decoder.decode(APIMessage.self, from: Data(json.utf8))
        #expect(api.toMessage(currentUserId: "u-me", preferredLanguages: ["fr"]).replyTo?.previewText == "Bonjour")
        #expect(api.toMessage(currentUserId: "u-me").replyTo?.previewText == "Hello")
    }

    // MARK: - #8122 — une carte de visite citée se dit par son contact

    @Test("une carte de visite citée sans texte se dit « 👤 nom », jamais par son fichier")
    func quotedContactCardSaysTheContactName() throws {
        let card = """
        {"id":"a2","mimeType":"text/vcard","fileSize":255,"isViewOnce":false,"isBlurred":false,
         "originalName":"contact_80140BD0-3D81-42CA-B339-E67D81528456_Zoé Sanscompte.vcf"}
        """
        let reference = try Self.decodeReplyTo(Self.quoted(content: "", attachments: "[\(card)]"))
            .toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"])
        #expect(reference.previewText == "👤 Zoé Sanscompte")
    }

    @Test("le texte d'un message cité l'emporte sur la carte de visite qu'il porte")
    func quotedContactCardWithTextKeepsTheText() throws {
        let card = """
        {"id":"a2","mimeType":"text/vcard","originalName":"Zoé.vcf"}
        """
        let reference = try Self.decodeReplyTo(Self.quoted(content: "Voici Zoé", attachments: "[\(card)]"))
            .toReplyReference(currentUserId: "u-me", preferredLanguages: ["en"])
        #expect(reference.previewText == "Voici Zoé")
    }

    // MARK: - #6122 — sans texte, la citation dit ce que la pièce porte

    private static func voice(
        kind: String? = "voice", protection: String = "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":0,",
        transcription: String? = "Hello world", spoken: String = "en", tracks: String = """
        "fr":{"type":"audio","transcription":"Bonjour le monde","url":"https://cdn.meeshy.me/fr.m4a"},
        "es":{"type":"audio","transcription":"Hola mundo","url":"https://cdn.meeshy.me/es.m4a"}
        """
    ) -> String {
        let nature = kind.map { "\"audioKind\":\"\($0)\"," } ?? ""
        let text = transcription.map { "\"transcription\":{\"text\":\"\($0)\",\"language\":\"\(spoken)\"}," } ?? ""
        return """
        [{"id":"a-voice","mimeType":"audio/mp4","fileName":"note.m4a","originalName":"note.m4a","duration":12000,
          "fileUrl":"https://cdn.meeshy.me/note.m4a",\(nature)\(protection)\(text)"translations":{\(tracks)}}]
        """
    }

    private static func file(_ name: String, protection: String = "\"isViewOnce\":false,\"isBlurred\":false,") -> String {
        """
        [{"id":"a-doc","mimeType":"application/pdf","fileName":"u-1.pdf",\(protection)"originalName":"\(name)"}]
        """
    }

    private static let contactCard = """
    [{"id":"a-card","mimeType":"text/vcard","isViewOnce":false,"isBlurred":false,"originalName":"Zoé.vcf"}]
    """

    private static func preview(
        _ attachments: String, languages: [String], content: String = "", original: String? = "en", protection: String = ""
    ) throws -> String {
        try decodeReplyTo(quoted(content: content, originalLanguage: original, protection: protection, attachments: attachments))
            .toReplyReference(currentUserId: "u-me", preferredLanguages: languages).previewText
    }

    @Test("un vocal cité montre sa transcription dans la langue du lecteur, au rang qui est servi")
    func quotedVoiceSaysItsTranscriptInTheReadersLanguage() throws {
        #expect(try Self.preview(Self.voice(), languages: ["de", "fr"]) == "Bonjour le monde")
        #expect(try Self.preview(Self.voice(), languages: ["en", "fr"]) == "Hello world")
    }

    @Test("sans traduction voulue ou servie, c'est la transcription d'origine")
    func quotedVoiceWithoutServedTranslationSaysTheOriginal() throws {
        #expect(try Self.preview(Self.voice(), languages: []) == "Hello world")
        #expect(try Self.preview(Self.voice(), languages: ["it"]) == "Hello world")
    }

    @Test("la langue d'origine est celle de la transcription, et la piste jouée part du même point")
    func quotedVoiceElectsTextAndTrackFromItsOwnLanguage() throws {
        let reply = try Self.decodeReplyTo(Self.quoted(content: "", originalLanguage: "fr", attachments: Self.voice()))
        let reference = reply.toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"])
        #expect(reference.previewText == "Bonjour le monde")
        #expect(reference.quotedAudioTracks?.originalLanguage == "en")
    }

    @Test("un vocal sans transcription garde son libellé, jamais le nom de son fichier")
    func quotedVoiceWithoutTranscriptStaysSilent() throws {
        #expect(try Self.preview(Self.voice(transcription: nil, tracks: ""), languages: ["fr"]) == "")
        #expect(try Self.preview(Self.voice(kind: nil, transcription: "  ", tracks: ""), languages: ["fr"]) == "")
    }

    @Test("un talkie ne se lit pas ; un son envoyé comme fichier dit son nom quand rien n'est transcrit")
    func quotedAudioFollowsItsKind() throws {
        #expect(try Self.preview(Self.voice(kind: "talkie"), languages: ["fr"]) == "")
        #expect(try Self.preview(Self.voice(kind: "file", transcription: nil, tracks: ""), languages: ["fr"]) == "note.m4a")
    }

    @Test("un fichier cité dit le nom que son auteur lui a donné, une photo ne dit pas le sien")
    func quotedFileSaysItsName() throws {
        #expect(try Self.preview(Self.file("contrat.pdf"), languages: ["fr"]) == "contrat.pdf")
        #expect(try Self.preview(Self.file(""), languages: ["fr"]) == "u-1.pdf")
        #expect(try Self.preview("[\(Self.photo)]", languages: ["fr"]) == "")
    }

    @Test("le texte du message cité gagne sur ce que dit sa pièce")
    func quotedTextWinsOverItsPiece() throws {
        #expect(try Self.preview(Self.voice(), languages: ["fr"], content: "Écoute") == "Écoute")
    }

    @Test("une pièce protégée, ou qui tait sa protection, ne livre ni transcription ni nom", arguments: [
        "\"isViewOnce\":true,\"isBlurred\":false,", "\"isViewOnce\":false,\"isBlurred\":true,",
        "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":4,", "",
    ])
    func protectedPieceSaysNothing(protection: String) throws {
        #expect(try Self.preview(Self.voice(protection: protection), languages: ["fr"]) == "")
        #expect(try Self.preview(Self.file("secret.pdf", protection: protection), languages: ["fr"]) == "")
    }

    /// Un contenu qui disparaît le DIT de plusieurs façons, et son échéance est absente tant que le décompte du
    /// lecteur n'a pas démarré : c'est la loi de sortie qui tranche, jamais la seule date.
    @Test("un message éphémère cité ne livre ni transcription ni nom, avec ou sans échéance", arguments: [
        "\"expiresAt\":\"2026-09-03T10:00:00Z\",\"effectFlags\":1,",
        "\"effectFlags\":1,", "\"effectFlags\":8,", "\"effectFlags\":0,\"ephemeralDuration\":30,",
        "\"ephemeralDuration\":30,", "\"effectFlags\":0,\"expiresAt\":\"bientôt\",", "\"expiresAt\":\"bientôt\",",
        "\"effectFlags\":0,\"ephemeralDuration\":\"trente\",",
    ])
    func ephemeralMessageSaysNothingOfItsPiece(protection: String) throws {
        #expect(try Self.preview(Self.voice(), languages: ["fr"], protection: protection) == "")
        #expect(try Self.preview(Self.file("secret.pdf"), languages: ["fr"], protection: protection) == "")
        #expect(try Self.preview(Self.contactCard, languages: ["fr"], protection: protection) == Self.sharedContact)
    }

    @Test("les bits éphémères de la seule pièce suffisent à la faire taire", arguments: [1, 8, 9])
    func ephemeralPieceSaysNothing(flags: Int) throws {
        let own = "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":\(flags),"
        let ordinary = "\"effectFlags\":0,"
        #expect(try Self.preview(Self.voice(protection: own), languages: ["fr"], protection: ordinary) == "")
        #expect(try Self.preview(Self.file("secret.pdf", protection: own), languages: ["fr"], protection: ordinary) == "")
    }

    // MARK: - #6122 — une carte de visite retenue ne nomme pas son contact

    private static let open = "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":0,"
    /// Le genre d'une carte, sans son contact, dans la langue du poste.
    private static let sharedContact = ContactCardFile.mediaLabel(mimeType: "text/vcard", fileName: "") ?? "absent"

    /// Le nom du contact est le contenu de sa carte, et l'adresse du fichier le porte aussi.
    private static func namedCard(_ protection: String) -> String {
        """
        [{"id":"a-card","mimeType":"text/vcard","fileSize":255,\(protection)"originalName":"Zoé Sanscompte.vcf",
          "fileUrl":"https://cdn.meeshy.me/2026/12/u-bob/Zo__Sanscompte_1f0c.vcf"}]
        """
    }

    /// Le texte affiché, puis le blob que la base garde.
    private static func citedCard(message: String, piece: String) throws -> (preview: String, blob: String) {
        let json = """
        {"id":"m1","conversationId":"c1","senderId":"p-me","content":"ma réponse","createdAt":"2026-09-03T10:00:00Z","replyToId":"q1",
         "replyTo":\(quoted(content: "", protection: message, attachments: namedCard(piece)))}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let api = try decoder.decode(APIMessage.self, from: Data(json.utf8))
        let blob = try #require(MessagePersistenceActor.replyToJson(
            for: api, currentUserId: "u-me", preferredLanguages: ["fr"], encoder: JSONEncoder()))
        let reference = try #require(api.toMessage(currentUserId: "u-me", preferredLanguages: ["fr"]).replyTo)
        return (reference.previewText, String(decoding: blob, as: UTF8.self))
    }

    @Test("une carte retenue par sa seule pièce ne nomme le contact ni à l'écran ni dans la base", arguments: [
        "\"isViewOnce\":true,\"isBlurred\":false,", "\"isViewOnce\":false,\"isBlurred\":true,",
        "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":4,", "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":2,",
        "\"effectFlags\":4,", "\"effectFlags\":2,",
        "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":1,", "\"isViewOnce\":false,\"isBlurred\":false,\"effectFlags\":8,",
    ])
    func cardRetainedByItsPieceNamesNobody(piece: String) throws {
        let cited = try Self.citedCard(message: "\"effectFlags\":0,", piece: piece)
        #expect(cited.preview == Self.sharedContact)
        #expect(!cited.blob.contains("Sanscompte"))
    }

    @Test("une carte retenue par son message ne nomme le contact ni à l'écran ni dans la base", arguments: [
        ["\"effectFlags\":1,", nil], ["\"effectFlags\":8,", nil], ["\"effectFlags\":0,\"ephemeralDuration\":30,", nil],
        ["\"isViewOnce\":true,", "👁️ 📎"], ["\"effectFlags\":4,", "👁️ 📎"],
        ["\"isBlurred\":true,", "🌫️ 📎"], ["\"effectFlags\":2,", "🌫️ 📎"],
    ])
    func cardRetainedByItsMessageNamesNobody(retention: [String?]) throws {
        let cited = try Self.citedCard(message: #require(retention[0]), piece: Self.open)
        #expect(cited.preview == retention[1] ?? Self.sharedContact)
        #expect(!cited.blob.contains("Sanscompte"))
    }

    @Test("une pièce qui tait sa protection ne nomme pas son contact ; déclarée ouverte, elle le nomme")
    func cardNamesItsContactOnlyWhenDeclaredOpen() throws {
        #expect(try Self.citedCard(message: "\"effectFlags\":0,", piece: "").preview == Self.sharedContact)
        let ordinary = try Self.citedCard(message: "\"effectFlags\":0,", piece: Self.open)
        #expect(ordinary.preview == "👤 Zoé Sanscompte")
        #expect(ordinary.blob.contains("Sanscompte"))
    }

    @Test("un éphémère garde l'adresse du son et de la vidéo que la citation joue, jamais celle d'un document")
    func ephemeralQuoteKeepsOnlyPlayableAddresses() throws {
        func address(_ mimeType: String, _ protection: String) throws -> String? {
            let piece = "[{\"id\":\"a1\",\"mimeType\":\"\(mimeType)\",\(Self.open)\"fileUrl\":\"https://cdn.meeshy.me/a1\"}]"
            return try Self.decodeReplyTo(Self.quoted(content: "", protection: protection, attachments: piece))
                .toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"]).attachmentFileUrl
        }
        for mimeType in ["audio/mp4", "video/mp4", "image/jpeg"] {
            #expect(try address(mimeType, "\"effectFlags\":1,") == "https://cdn.meeshy.me/a1", "\(mimeType)")
        }
        #expect(try address("application/pdf", "\"effectFlags\":1,") == nil)
        #expect(try address("application/pdf", "\"effectFlags\":0,") == "https://cdn.meeshy.me/a1")
    }

    @Test("un message ordinaire dit sa transcription et son nom, champs éphémères servis à vide compris", arguments: [
        "\"effectFlags\":0,", "\"effectFlags\":0,\"ephemeralDuration\":null,\"expiresAt\":null,", "",
    ])
    func ordinaryMessageStillSaysItsPiece(protection: String) throws {
        #expect(try Self.preview(Self.voice(), languages: ["fr"], protection: protection) == "Bonjour le monde")
        #expect(try Self.preview(Self.file("contrat.pdf"), languages: ["fr"], protection: protection) == "contrat.pdf")
        #expect(try Self.preview(Self.contactCard, languages: ["fr"], protection: protection) == "👤 Zoé")
    }

    @Test("la nature gravée lit la durée servie, et une échéance illisible n'est pas une absence")
    func servedLifetimeDecidesTheRecordedNature() throws {
        func nature(_ protection: String) throws -> ContentExitLaw.Nature? {
            try Self.decodeReplyTo(Self.quoted(protection: protection))
                .toReplyReference(currentUserId: "u-me", preferredLanguages: ["fr"]).quotedExitNature
        }
        #expect(try nature("\"effectFlags\":1,\"ephemeralDuration\":30,") == .timedFlame)
        #expect(try nature("\"effectFlags\":0,\"expiresAt\":\"bientôt\",") == .afterReadFlame)
    }

    /// Le chemin LOCAL cite un message déjà lu : une échéance illisible n'y arrive jamais, le message n'étant pas lu du tout.
    @Test("un message dont l'échéance est illisible ne se lit pas : il n'y a rien à citer")
    func messageWithAnUnreadableDeadlineIsNeverRead() {
        let json = """
        {"id":"m1","conversationId":"c1","senderId":"p1","content":"","createdAt":"2026-09-03T10:00:00Z","expiresAt":"bientôt"}
        """
        #expect(throws: DecodingError.self) {
            try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
        }
        let readable = json.replacingOccurrences(of: "bientôt", with: "2026-09-03T11:00:00Z")
        #expect((try? MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(readable.utf8)))?.expiresAt != nil)
    }
}
