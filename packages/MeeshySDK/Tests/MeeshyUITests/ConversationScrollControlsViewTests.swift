import XCTest
@testable import MeeshyUI

/// Le bouton de retour au bas affiche les auteurs en cours de frappe SANS
/// suffixe « écrit » (l'animation de points suffit) et ne doit jamais
/// afficher deux fois le même auteur.
final class ConversationScrollControlsViewTests: XCTestCase {

    func test_typingLabel_empty_returnsEmptyString() {
        XCTAssertEqual(ConversationScrollControlsView.typingLabel(for: []), "")
    }

    func test_typingLabel_singleAuthor_hasNoEcritSuffix() {
        XCTAssertEqual(ConversationScrollControlsView.typingLabel(for: ["André"]), "André")
    }

    func test_typingLabel_twoAuthors_joinedWithComma_noVerb() {
        XCTAssertEqual(
            ConversationScrollControlsView.typingLabel(for: ["André", "Bob"]),
            "André, Bob"
        )
    }

    func test_typingLabel_threeOrMoreAuthors_compactsToFitWidth() {
        XCTAssertEqual(
            ConversationScrollControlsView.typingLabel(for: ["André", "Bob", "Cléo"]),
            "André +2"
        )
    }

    func test_typingLabel_duplicateAuthor_appearsOnlyOnce() {
        XCTAssertEqual(
            ConversationScrollControlsView.typingLabel(for: ["André", "André"]),
            "André"
        )
    }

    func test_typingLabel_duplicateAmongMany_dedupedPreservingOrder() {
        XCTAssertEqual(
            ConversationScrollControlsView.typingLabel(for: ["André", "Bob", "André"]),
            "André, Bob"
        )
    }

    // MARK: - shouldShowAttachmentPreview (no stale preview once read)

    func test_shouldShowAttachmentPreview_withUnreadAndAttachment_isTrue() {
        XCTAssertTrue(
            ConversationScrollControlsView.shouldShowAttachmentPreview(unreadCount: 2, hasAttachmentPreview: true))
    }

    /// Conversation is READ (count 0) but the last unread message's attachment
    /// inputs linger (only cleared on tap). A mere typing indicator must NOT
    /// resurface the now-read message's attachment preview.
    func test_shouldShowAttachmentPreview_noUnread_isFalse_evenWithAttachment() {
        XCTAssertFalse(
            ConversationScrollControlsView.shouldShowAttachmentPreview(unreadCount: 0, hasAttachmentPreview: true))
    }

    func test_shouldShowAttachmentPreview_noAttachment_isFalse() {
        XCTAssertFalse(
            ConversationScrollControlsView.shouldShowAttachmentPreview(unreadCount: 3, hasAttachmentPreview: false))
    }

    // MARK: - isCompactShape (circle at rest, capsule for rich content)

    func test_isCompactShape_restState_isFalse() {
        XCTAssertFalse(
            ConversationScrollControlsView.isCompactShape(hasUnreadContent: false, isOffline: false, isSearchingQuotedMessage: false))
    }

    func test_isCompactShape_hasUnreadContent_isTrue() {
        XCTAssertTrue(
            ConversationScrollControlsView.isCompactShape(hasUnreadContent: true, isOffline: false, isSearchingQuotedMessage: false))
    }

    func test_isCompactShape_offline_isTrue() {
        XCTAssertTrue(
            ConversationScrollControlsView.isCompactShape(hasUnreadContent: false, isOffline: true, isSearchingQuotedMessage: false))
    }

    func test_isCompactShape_searchingQuotedMessage_isTrue() {
        XCTAssertTrue(
            ConversationScrollControlsView.isCompactShape(hasUnreadContent: false, isOffline: false, isSearchingQuotedMessage: true))
    }

    // MARK: - hasAttachmentPreview (call notice branch)

    func test_hasAttachmentPreview_unreadCallSymbolPresent_isTrue() {
        XCTAssertTrue(
            ConversationScrollControlsView.hasAttachmentPreview(
                unreadAttachmentIsAudio: false,
                unreadAttachmentThumbHash: nil,
                unreadAttachmentThumbnailUrl: nil,
                unreadAttachmentFullUrl: nil,
                unreadAttachmentSymbol: nil,
                unreadCallSymbol: "phone.fill"
            ))
    }

    func test_hasAttachmentPreview_allNil_isFalse() {
        XCTAssertFalse(
            ConversationScrollControlsView.hasAttachmentPreview(
                unreadAttachmentIsAudio: false,
                unreadAttachmentThumbHash: nil,
                unreadAttachmentThumbnailUrl: nil,
                unreadAttachmentFullUrl: nil,
                unreadAttachmentSymbol: nil,
                unreadCallSymbol: nil
            ))
    }

    // MARK: - typingDotTimer property wrapper (audit backlog 2026-07-20,
    // lane "Perf divers", P2)
    //
    // `ConversationScrollControlsView` is a computed leaf view rebuilt by
    // `ConversationView.scrollToBottomButton` on every unrelated body
    // re-evaluation. A plain stored `let private let typingDotTimer =
    // Timer.publish(...).autoconnect()` re-runs its initializer — a fresh,
    // not-yet-ticked publisher — on every one of those reconstructions. If
    // they arrive faster than the 0.5s interval, `.onReceive(typingDotTimer)`
    // never sees a tick and the typing-dot animation freezes. `@State`'s
    // initial-value expression runs once per view identity, preserving the
    // same connected publisher across re-renders — this is a source-guard
    // locking the property wrapper (no ViewInspector dependency in this repo,
    // cf. `AvatarBannerNoRetryWiringTests`).

    // MARK: - L'ŒIL voit des POINTS, VoiceOver entend un NOM (#5963)

    /// **La frappe s'annonce par `(avatar) …`, pas par un nom** (directive
    /// porteur 2026-09-10).
    ///
    /// La rangée de frappe posait la pile de visages PUIS `Text(typingLabel)`.
    /// Le nom y était redondant à deux titres : la pile porte déjà la photo et
    /// les initiales de celui qui écrit, et le libellé d'accessibilité du
    /// bouton entier (`ConversationView.scrollToBottomAccessibilityLabel`)
    /// annonce déjà « <nom>, Défiler vers le bas ». Le texte volait la largeur
    /// de la capsule à l'aperçu du dernier message, qui vit sur la même ligne.
    ///
    /// `typingLabel(for:)` reste — c'est lui que le libellé VoiceOver consomme.
    /// Ce qui disparaît, c'est son rendu VISUEL : une même chaîne ne peut pas
    /// servir l'œil et le lecteur d'écran quand les deux n'ont pas besoin de la
    /// même chose.
    ///
    /// Garde de SOURCE, assumée : le rendu SwiftUI n'est pas inspectable dans
    /// ce dépôt (pas de ViewInspector, cf. `AvatarBannerNoRetryWiringTests`).
    func test_laRangeeDeFrappeNAfficheAucunNom() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertFalse(
            source.contains("Text(typingLabel)"),
            "La frappe s'annonce par les visages et les points ; le nom appartient à VoiceOver."
        )
    }

    /// Retour porteur (#24679) : dans la pastille de frappe, le visage de l'auteur suffit — ni pastille de
    /// présence (les points disent déjà qu'il est là), ni contour équipé.
    func test_typingFace_showsTheBareAvatar_withoutPresenceNorRing() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        guard let start = source.range(of: "private func typingFace(") else { return XCTFail("typingFace introuvable") }
        let face = source[start.upperBound...].prefix(600)
        XCTAssertTrue(face.contains("MeeshyAvatar("))
        XCTAssertFalse(face.contains("presenceState:"), "aucune présence sur le visage de frappe")
        XCTAssertFalse(face.contains("ring:"), "aucun contour équipé sur le visage de frappe")
    }

    /// Et la pile RESTE montée : retirer le texte ne doit pas retirer l'annonce.
    /// Sans cette moitié, le témoin ci-dessus passerait au vert sur une rangée
    /// de frappe entièrement supprimée.
    func test_laPileDeVisagesResteMontee() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertTrue(source.contains("if hasTypingIndicator {"))
        let apresGarde = source.components(separatedBy: "if hasTypingIndicator {")[1].prefix(2600)
        XCTAssertTrue(
            apresGarde.contains("typingAvatarStack"),
            "La rangée de frappe doit continuer de poser les visages et les points animés."
        )
    }

    /// Le NOM survit là où il sert : la fonction pure que le libellé
    /// d'accessibilité consomme.
    func test_leNomResteDisponiblePourVoiceOver() {
        XCTAssertEqual(ConversationScrollControlsView.typingLabel(for: ["André"]), "André")
    }

    // MARK: - Les points APRÈS le visage, sans cadre (#5987)

    /// **Les trois points étaient posés SUR les visages, dans une pastille
    /// sombre** — un cadre dans un cadre, qui masquait la photo même qu'il
    /// annonce.
    ///
    /// Directive porteur (2026-09-10) : « Les `...` de la frappe doivent être
    /// APRÈS l'avatar de l'auteur et ne pas être dans un cadre, juste sans fond
    /// et animé ».
    ///
    /// La pastille sombre n'était pas décorative : elle existait pour garder les
    /// points BLANCS lisibles par-dessus une photo quelconque. Les sortir du
    /// cadre retire cette raison — et rend les points illisibles s'ils restent
    /// blancs sur une capsule claire. Ils prennent donc `contentColor`, l'encre
    /// que la capsule élit déjà pour tout son contenu (`readableInk`, #5950).
    func test_lesPointsNeSontPlusDansUnCadre() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertFalse(
            source.contains("typingDotsBadge"),
            "La pastille sombre posait un cadre par-dessus le visage qu'elle annonce."
        )
        XCTAssertFalse(
            source.contains(".overlay(typingDotsBadge)"),
            "Les points ne se superposent plus aux visages : ils les SUIVENT."
        )
    }

    /// Et sans fond, ils doivent prendre l'encre de la capsule — blancs, ils
    /// disparaîtraient sur un accent clair, exactement le défaut que #5950 a
    /// fermé pour le reste du contenu.
    func test_lesPointsPrennentLEncreDeLaCapsule() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        let dots = source.components(separatedBy: "private var typingDotsView")[1].prefix(300)
        XCTAssertTrue(
            dots.contains("contentColor"),
            "Hors de sa pastille sombre, un point blanc est invisible sur un accent clair."
        )
    }

    // MARK: - Le détail du média SOUS la miniature (#5987)

    /// **Le détail suivait le libellé sur la même ligne** — « Photo · 1280×720
    /// · 2,3 Mo » — au lieu de se poser sous la miniature qu'il décrit.
    ///
    /// Directive porteur : « met les détails du média en bas de la miniature
    /// (image, vidéo, son, lien) et non à la suite directement ».
    ///
    /// Ce n'est pas qu'une place : la ligne de texte partage sa largeur avec
    /// l'aperçu du dernier message, et le détail la lui volait. Sous la
    /// miniature, il occupe une place que rien d'autre ne réclame.
    func test_leDetailNeSuitPlusLeLibelleSurLaMemeLigne() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertFalse(
            source.contains("attachmentSummary"),
            "Joindre le détail au libellé par « · » est précisément la mise en ligne que le porteur retire."
        )
    }

    /// Et il doit être RENDU quelque part : retirer la jonction sans reposer le
    /// détail le ferait disparaître, ce qui passerait le témoin ci-dessus au
    /// vert pour la mauvaise raison.
    ///
    /// Directive porteur du 2026-12-21 (règle 9, #25407) : la taille et l'état
    /// d'un média se lisent SUR son bouton de téléchargement ou de lecture. Une
    /// vignette d'image ou de vidéo n'est pas un contrôle (son toucher fait
    /// défiler) : elle garde son détail dessous. Le ▶ d'un VOCAL en est un :
    /// son détail passe sur lui, par le contrôle média du kit.
    func test_leDetailEstPoseSousLaMiniature() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        let colonne = source.components(separatedBy: "private var unreadAttachmentColumn")
        XCTAssertEqual(colonne.count, 2, "La miniature et son détail vivent désormais dans une colonne nommée.")
        XCTAssertTrue(
            colonne[1].prefix(700).contains("!unreadAttachmentIsAudio, let detail = unreadAttachmentDetail"),
            "Le détail d'une vignette se pose SOUS elle ; celui d'un vocal n'y est plus écrit."
        )
        let apercu = try XCTUnwrap(source.components(separatedBy: "private var unreadAttachmentPreview").last)
        XCTAssertTrue(apercu.prefix(900).contains("MeeshyMediaTransferControl("),
                      "Le ▶ d'un vocal est le contrôle média du kit")
        XCTAssertTrue(apercu.prefix(900).contains("caption: unreadAttachmentDetail"),
                      "Sa durée et sa taille se lisent SUR le bouton de lecture")
        XCTAssertFalse(apercu.prefix(900).contains("Circle().fill"), "plus de ▶ dessiné à la main")
    }

    private func sdkSource(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // MeeshyUITests/
            .deletingLastPathComponent()   // Tests/
            .deletingLastPathComponent()   // MeeshySDK/
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    // MARK: - #3921 : nom de l'expéditeur devant l'aperçu, seuil de 5 avant
    // le format condensé « N nouveaux messages »

    func test_lastMessageLineText_withSenderName_prefixesDisplayName() {
        XCTAssertEqual(
            ConversationScrollControlsView.lastMessageLineText(senderName: "Maiza Biyoko", content: "Bonjour à tous"),
            "Maiza Biyoko : Bonjour à tous"
        )
    }

    func test_lastMessageLineText_noSenderName_returnsContentAlone() {
        XCTAssertEqual(
            ConversationScrollControlsView.lastMessageLineText(senderName: nil, content: "Bonjour à tous"),
            "Bonjour à tous"
        )
    }

    func test_lastMessageLineText_emptySenderName_returnsContentAlone() {
        XCTAssertEqual(
            ConversationScrollControlsView.lastMessageLineText(senderName: "", content: "Bonjour à tous"),
            "Bonjour à tous"
        )
    }

    func test_lastMessageLineText_noContent_returnsNil() {
        XCTAssertNil(ConversationScrollControlsView.lastMessageLineText(senderName: "Maiza", content: nil))
        XCTAssertNil(ConversationScrollControlsView.lastMessageLineText(senderName: "Maiza", content: ""))
    }

    /// Jusqu'à 5 messages accumulés : pas de ligne de décompte, juste
    /// l'aperçu (nom + dernier message) — le format condensé « N nouveaux
    /// messages » n'apparaît qu'au-delà.
    func test_shouldShowCountHeadline_upToFive_isFalse() {
        for count in [0, 1, 2, 5] {
            XCTAssertFalse(
                ConversationScrollControlsView.shouldShowCountHeadline(unreadCount: count),
                "count=\(count) ne doit pas afficher la ligne de décompte"
            )
        }
    }

    func test_shouldShowCountHeadline_beyondFive_isTrue() {
        for count in [6, 7, 200] {
            XCTAssertTrue(
                ConversationScrollControlsView.shouldShowCountHeadline(unreadCount: count),
                "count=\(count) doit afficher « N nouveaux messages »"
            )
        }
    }

    // MARK: - contentColor (#5950 — le seuil d'égalité de contraste WCAG,
    // pas le seuil arrondi 0.6 qui se trompait sur la plage 0,179 → 0,6)

    func test_contentColor_doesNotHardcodeFormerWrongThreshold() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertFalse(
            source.contains("luminance > 0.6"),
            "contentColor doit déléguer à Color.readableInk (seuil d'égalité WCAG), " +
            "pas comparer la luminance à 0.6 — cette comparaison élit l'encre illisible " +
            "sur toute la plage 0,179 → 0,6 (ex. #46BDCA)."
        )
        XCTAssertTrue(
            source.contains("Color(hex: accentColor).readableInk"),
            "contentColor doit consommer Color.readableInk."
        )
    }

    func test_typingDotTimer_isDeclaredAsState() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        XCTAssertTrue(
            source.contains("@State private var typingDotTimer = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()"),
            "typingDotTimer must be @State — a plain `let` gets re-initialized " +
            "(a fresh, not-yet-ticked Timer publisher) every time ConversationView " +
            "reconstructs this leaf view, which can starve the 0.5s interval and " +
            "freeze the typing-dot animation."
        )
        XCTAssertFalse(
            source.contains("private let typingDotTimer = Timer.publish"),
            "typingDotTimer must not be a `let` — see @State requirement above."
        )
    }

    // MARK: - Verre et mouvement du kit (#21691)

    /// La capsule de retour au bas est du verre du KIT qui répond à l'appui,
    /// ses points sont ceux du kit, et aucune courbe locale ne survit : tout
    /// mouvement lit les deux interrupteurs de mouvement réduit.
    func test_capsule_usesKitGlassAndMotion_readingBothReduceMotionSwitches() throws {
        let source = try sdkSource("Sources/MeeshyUI/Conversation/ConversationScrollControlsView.swift")
        let code = source.split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")
        for token in [".adaptiveGlass(", ".spring(", ".easeInOut(", ".repeatForever("] {
            XCTAssertFalse(code.contains(token), "la capsule garde une surface ou une courbe locale (\(token))")
        }
        XCTAssertTrue(code.contains(".buttonStyle(MeeshyGlassPressStyle())"), "le verre répond à l'appui")
        XCTAssertTrue(code.contains("MeeshyTypingDots(color: contentColor)"), "les trois points sont ceux du kit")
        XCTAssertTrue(code.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }
}
