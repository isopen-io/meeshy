import XCTest
import MeeshySDK
@testable import Meeshy
@testable import MeeshyUI

/// **Épingler la décoration d'un message-sticker** (directive porteur
/// 2026-09-05 : « permettre de pouvoir ajouter dans favoris par long-press sur
/// les stickers dans les composers ET messages »).
@MainActor
final class MessageStickerFavoriteTests: XCTestCase {

    private func store() -> StickerUsageStore {
        StickerUsageStore(defaults: UserDefaults(suiteName: "test.\(UUID().uuidString)")!)
    }

    // MARK: - Le pont entre les deux modèles

    /// **LE témoin du lot.** Un gabarit porte AUSSI un emoji de repli ; lire
    /// l'emoji en premier épinglerait « 📍 » là où l'auteur a envoyé une carte
    /// postale — le repli servi à la place de la chose, alors que la chose est
    /// disponible.
    ///
    /// C'est le même piège que le RENDU, où `FocalRow` documente que le bloc
    /// sticker doit passer avant l'emoji-only. La mémoire a le même ordre à
    /// tenir, et rien ne l'aurait rappelé au second site.
    func test_unGabaritAvecReplyEmoji_epingleLeGABARIT() {
        let sticker = MessageSticker(templateId: "location.postcard",
                                     slots: ["place.name": "Paris"],
                                     emoji: "📍")
        let entree = MessageStickerFavorite.entry(for: sticker)
        XCTAssertEqual(entree?.kind, .template)
        XCTAssertEqual(entree?.value, "location.postcard")
    }

    func test_unStickerEmoji_epingleLEmoji() {
        let entree = MessageStickerFavorite.entry(for: MessageSticker(emoji: "🎬"))
        XCTAssertEqual(entree?.kind, .emoji)
        XCTAssertEqual(entree?.value, "🎬")
    }

    /// **Un sticker de pack tiers ne s'épingle pas encore (#10688)** : la
    /// palette ne sait relire que le catalogue, et un favori `pack.…` y serait
    /// invisible à jamais. Son emoji de repli non plus : ce serait épingler le
    /// repli à la place de la chose.
    func test_unStickerDePack_neRendRienTantQueLaPaletteNeSaitPasLeRelire() {
        XCTAssertNil(MessageStickerFavorite.entry(for: MessageSticker(templateId: "pack.chats.c1", emoji: "🐱")))
    }

    /// **Un sticker du catalogue Meeshy reçu s'épingle comme la case de la feuille l'épingle** (#23235) : la même
    /// entrée `.catalogue(templateId:)`, que l'onglet Favoris relit.
    func test_unStickerDuCatalogue_sEpingleCommeLaCaseDeLaFeuille() {
        let entree = MessageStickerFavorite.entry(for: MessageSticker(templateId: "cat.joie.saut", emoji: "🤸"))
        XCTAssertEqual(entree, .catalogue(templateId: "cat.joie.saut"))
    }

    func test_unIdentifiantCatMalForme_neRendRien() {
        XCTAssertNil(MessageStickerFavorite.entry(for: MessageSticker(templateId: "cat.joie", emoji: "🤸")))
    }

    /// Le magasin le garde, le relit après relance, et la feuille le dessine là où l'hôte sert le catalogue.
    func test_unStickerDuCatalogueEpingle_revientDansLesFavorisDeLaFeuille() {
        let suite = "test.\(UUID().uuidString)"
        let ecrit = StickerUsageStore(defaults: UserDefaults(suiteName: suite)!)
        MessageStickerFavorite.toggle(for: MessageSticker(templateId: "cat.joie.saut"), in: ecrit)

        let relu = StickerUsageStore(defaults: UserDefaults(suiteName: suite)!)
        let entree = StickerUsageEntry.catalogue(templateId: "cat.joie.saut")
        XCTAssertTrue(relu.isFavorite(entree))
        XCTAssertEqual(StickerUsageEntry.drawnBySheet(relu.favorites, hasMee: false, hasCatalogue: true), [entree])
    }

    func test_unGabaritInconnuDuCatalogue_neRendRien() {
        XCTAssertNil(MessageStickerFavorite.entry(for: MessageSticker(templateId: "future.template", emoji: "✨")))
    }

    func test_unMee_sEpingleCommeMee() {
        XCTAssertEqual(MessageStickerFavorite.entry(for: MessageSticker(templateId: "mee.mee-coucou"))?.kind, .mee)
    }

    /// **Un message SANS sticker ne rend rien** — c'est ce `nil` qui retire
    /// l'entrée du menu, jamais un grisé (loi 4).
    func test_unMessageSansSticker_neRendRien() {
        XCTAssertNil(MessageStickerFavorite.entry(for: nil))
        XCTAssertNil(MessageStickerFavorite.state(for: nil))
    }

    /// **Un `templateId` VIDE n'est pas un gabarit.** Le contrat le dit — « nil
    /// ou vide = sticker emoji » — et une chaîne vide passée telle quelle
    /// aurait épinglé une entrée que le catalogue ne peut pas résoudre : un
    /// favori définitivement invisible, sans erreur.
    func test_unTemplateIdVide_retombeSurLEmoji() {
        let entree = MessageStickerFavorite.entry(for: MessageSticker(templateId: "", emoji: "🔥"))
        XCTAssertEqual(entree?.kind, .emoji)
        XCTAssertEqual(entree?.value, "🔥")
    }

    /// …et sans emoji non plus, il n'y a RIEN à retenir. Épingler une entrée
    /// vide remplirait les favoris d'une case que rien ne peut dessiner.
    func test_unStickerSansRien_neRendRien() {
        XCTAssertNil(MessageStickerFavorite.entry(for: MessageSticker()))
    }

    // MARK: - L'état servi au menu

    func test_lEtat_suitLeMagasin() {
        let magasin = store()
        let sticker = MessageSticker(emoji: "⭐️")
        XCTAssertEqual(MessageStickerFavorite.state(for: sticker, in: magasin), false)
        MessageStickerFavorite.toggle(for: sticker, in: magasin)
        XCTAssertEqual(MessageStickerFavorite.state(for: sticker, in: magasin), true)
        MessageStickerFavorite.toggle(for: sticker, in: magasin)
        XCTAssertEqual(MessageStickerFavorite.state(for: sticker, in: magasin), false)
    }

    /// **Basculer sans décoration ne touche à rien.** Le geste ne peut pas être
    /// offert dans ce cas ; ce no-op est la ceinture de la règle qui l'en
    /// empêche, pas un second chemin.
    func test_basculerSansDecoration_neTouchePasAuMagasin() {
        let magasin = store()
        MessageStickerFavorite.toggle(for: nil, in: magasin)
        XCTAssertEqual(magasin.favorites, [])
    }

    // MARK: - Le geste relit la loi de sortie du message (#23113)

    private func message(_ effects: MessageEffects = .none) -> MeeshyMessage {
        MeeshyMessage(id: "m1", conversationId: "c1", senderId: "u2", content: "",
                      effects: effects, sticker: MessageSticker(emoji: "🎬"))
    }

    func test_leGeste_surUnMessageOrdinaire_epingleEtLeDit() {
        let magasin = store()
        XCTAssertTrue(MessageStickerFavorite.toggle(of: message(), in: magasin))
        XCTAssertEqual(magasin.favorites.map(\.value), ["🎬"])
    }

    /// Copier, enregistrer et partager relisent la loi avant d'agir (`MessageExitTransport`) ; le favori d'un
    /// sticker aussi. Un menu composé avant que le message change de nature n'écrit rien.
    func test_leGeste_surCeQueLaLoiRetient_nEcritRien() {
        let retenus: [(String, MessageEffects)] = [
            ("flou", MessageEffects(flags: .blurred)),
            ("flamme à durée", MessageEffects(flags: .ephemeral, ephemeralDuration: 300)),
            ("flamme après lecture", MessageEffects(flags: [.ephemeral, .ephemeralAfterRead])),
            ("vue unique", MessageEffects(flags: .viewOnce)),
        ]
        retenus.forEach { nature, effets in
            let magasin = store()
            XCTAssertFalse(MessageStickerFavorite.toggle(of: message(effets), in: magasin), nature)
            XCTAssertEqual(magasin.favorites, [], nature)
        }
    }

    func test_leGeste_sansDecoration_neDitRien() {
        let magasin = store()
        let texte = MeeshyMessage(id: "m2", conversationId: "c1", senderId: "u2", content: "Bonjour")
        XCTAssertFalse(MessageStickerFavorite.toggle(of: texte, in: magasin))
        XCTAssertEqual(magasin.favorites, [])
    }

    // MARK: - La fiche n'offre de garder que ce que le message laisse sortir (#23113)

    func test_laFiche_dUnMessageRetenu_nOffreAucuneRangeeQuiGarde() {
        XCTAssertNil(StickerSheetKeepRow.offered(favorite: .emoji("🎬"), hasPicture: true, keeps: false))
        XCTAssertNil(StickerSheetKeepRow.offered(favorite: nil, hasPicture: true, keeps: false))
    }

    /// Ce qu'on possède déjà se met en favori, jamais en bibliothèque (#10688) : l'ordre ne change pas.
    func test_laFiche_dUnStickerQuOnPossede_offreLeFavori() {
        XCTAssertEqual(StickerSheetKeepRow.offered(favorite: .emoji("🎬"), hasPicture: true, keeps: true),
                       StickerSheetKeepRow.favorite(.emoji("🎬")))
    }

    func test_laFiche_dUnStickerQuOnNAPas_offreLeDepot_sIlAUneImage() {
        XCTAssertEqual(StickerSheetKeepRow.offered(favorite: nil, hasPicture: true, keeps: true),
                       StickerSheetKeepRow.library)
        XCTAssertNil(StickerSheetKeepRow.offered(favorite: nil, hasPicture: false, keeps: true))
    }
}

/// **L'entrée de menu que la règle sert** — l'autre moitié : une règle juste
/// dont le menu ne porte pas l'entrée n'a rien livré.
@MainActor
final class MessageStickerMenuEntryTests: XCTestCase {

    private func contexte(sticker: Bool?) -> MessageMenuContext {
        MessageMenuContext(isMine: true, canEdit: true, canDelete: true,
                           hasText: true, hasMedia: false, hasTimebasedMedia: false,
                           isPinned: false, isStarred: false, isEdited: false,
                           hasEditRevisions: false, stickerFavorite: sticker)
    }

    private func actions(_ ctx: MessageMenuContext) -> [MoreItem] {
        MessageActionResolver.moreSections(ctx).flatMap { section -> [MoreItem] in
            if case .actions(let items) = section { return items }
            return []
        }
    }

    /// **Un message ORDINAIRE n'offre pas l'entrée.** Le tri-état est là pour
    /// ça : « pas un sticker » et « sticker non épinglé » gouvernent deux
    /// issues, et deux booléens auraient laissé représentable un quatrième
    /// état qui n'existe pas.
    func test_unMessageOrdinaire_nOffrePasLEntree() {
        let items = actions(contexte(sticker: nil))
        XCTAssertFalse(items.contains(.pinSticker))
        XCTAssertFalse(items.contains(.unpinSticker))
    }

    func test_unStickerNonEpingle_offreEpingler() {
        let items = actions(contexte(sticker: false))
        XCTAssertTrue(items.contains(.pinSticker))
        XCTAssertFalse(items.contains(.unpinSticker))
    }

    func test_unStickerEpingle_offreRetirer() {
        let items = actions(contexte(sticker: true))
        XCTAssertTrue(items.contains(.unpinSticker))
        XCTAssertFalse(items.contains(.pinSticker))
    }

    /// **L'entrée voisine le favori du MESSAGE sans le remplacer.** Les deux
    /// désignent des objets différents — le message reste dans sa conversation,
    /// la décoration part dans la palette — et un lot qui confondrait les deux
    /// ferait disparaître l'un en croyant déplacer l'autre.
    func test_lesDeuxFavoris_coexistent() {
        let items = actions(contexte(sticker: false))
        XCTAssertTrue(items.contains(.star), "le favori du MESSAGE reste offert")
        XCTAssertTrue(items.contains(.pinSticker), "…et celui de la DÉCORATION s'y ajoute")
    }

    // MARK: - Un sticker sous son voile ne s'épingle pas (#23010)

    private func floute(sticker: Bool?) -> MessageMenuContext {
        var ctx = contexte(sticker: sticker)
        ctx.isBlurred = true
        return ctx
    }

    /// **Épingler garde le sticker dans la palette** : sur un sticker flouté, le geste le sortait de sous son
    /// voile par « Plus… », alors que le menu compact le refusait déjà. Ce que la production sert, fabrique
    /// comprise, est témoigné dans `MessageMenuContextMakeTests`.
    func test_unStickerFloute_nOffreNiEpinglerNiRetirer() {
        XCTAssertFalse(actions(floute(sticker: false)).contains(.pinSticker))
        XCTAssertFalse(actions(floute(sticker: true)).contains(.unpinSticker))
    }

    /// Non-régression : une vue unique ne servait déjà que Supprimer et Infos.
    func test_unStickerAVueUnique_nOffreJamaisSaDecoration() {
        var scelle = contexte(sticker: false)
        scelle.isViewOnce = true

        let items = actions(scelle)

        XCTAssertFalse(items.contains(.pinSticker))
        XCTAssertFalse(items.contains(.unpinSticker))
    }
}
