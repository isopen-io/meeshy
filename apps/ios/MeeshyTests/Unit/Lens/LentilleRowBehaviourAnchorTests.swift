import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Ancrages complémentaires de la matrice comportementale liste (contrat
/// LWS-7/LWS-8, `packages/shared/fixtures/conformance/behaviour-matrix.json`,
/// ids L01..L17) — REV-3, blocker B1, TROUS FERMÉS par REV-3/V3ter.
///
/// **Pourquoi une suite séparée.** À l'armement de la garde d'ensemble
/// (`packages/shared/__tests__/vectors/behaviour-matrix.test.ts`, Porte V1),
/// un audit ligne par ligne des 17 lignes `list` contre les suites Lentille
/// existantes (`LentilleFlatRowTests`, `LentilleRowSourceGuardTests`,
/// `SectionDropTargetTests`, `StickySectionStructureTests`,
/// `BridgeFingerprintTests`, `PeekViewModelTests`…) a trouvé, pour PLUSIEURS
/// ids, soit AUCUN témoin réel (un comportement existant mais jamais
/// vérifié), soit un témoin qui prouverait le CONTRAIRE de ce que la matrice
/// exige (un TROU RÉEL — le comportement décrit n'est PAS implémenté).
/// Même discipline que `FocalRealtimeMatrixTests` (F-090/F-083ter) : un
/// témoin qui affirme l'invariant CORRECT (celui que la matrice décrit) était
/// ROUGE au moment de l'audit B1 quand le trou était réel — c'est la preuve
/// du trou, pas une erreur de rédaction. AUCUN jeton `behaviour-matrix:<id>`
/// n'est posé sans un test RÉEL en face (jamais de jeton de complaisance).
/// **REV-3/V3ter** a fermé les 8 trous identifiés par B1 (L01, L03, L06,
/// L07, L08, L10, L13, L17-partiel) — chaque témoin renommé ci-dessous
/// (le suffixe `_realGapDocumented` retiré) affirme désormais l'invariant
/// CORRECT et est VERT parce que le correctif existe, pas par
/// affaiblissement de l'assertion : chaque commentaire cite l'implémentation
/// qui le ferme.
///
/// **Nommage** — aucun jeton de `FINAL_PHASE_CLASS_PATTERN`
/// (`apps/ios/meeshy.sh:1591`, qui contient notamment `Conversation`,
/// `Message`, `Presence`, `Draft`, `Sync`…) : `LentilleRowBehaviourAnchorTests`
/// n'en porte aucun, reste en phase 1 (suites isolées).
final class LentilleRowBehaviourAnchorTests: XCTestCase {

    // MARK: - Localisation des sources

    private static var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Lens
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
    }

    private func source(at relativePath: String) throws -> String {
        try String(contentsOf: Self.iosRoot.appendingPathComponent(relativePath), encoding: .utf8)
    }

    private func rowSource() throws -> String {
        try source(at: "Meeshy/Features/Lens/Row/LentilleConversationRow.swift")
    }

    private func avatarSource() throws -> String {
        try source(at: "Meeshy/Features/Main/Views/ConversationRowAvatar.swift")
    }

    private func timestampSource() throws -> String {
        try source(at: "Meeshy/Features/Main/Views/LiveRelativeTimestamp.swift")
    }

    private func magnificationSource() throws -> String {
        try source(at: "Meeshy/Features/Lens/Mode/LentilleMagnification.swift")
    }

    private func providersSource() throws -> String {
        try source(at: "Meeshy/Features/Lens/Core/LentilleProviders.swift")
    }

    /// Les branches vides de la liste (enum + rendu) vivent dans leur fichier depuis l'extraction.
    private func listViewSource() throws -> String {
        try source(at: "Meeshy/Features/Main/Views/ConversationListView+EmptyState.swift")
    }

    private func normalizedCode(_ source: String) -> String {
        AppSourceGuard.stripComments(source)
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    // MARK: - L01 — typing multi-membres : reduce-motion (réel) + dot de présence forcé vert (FERMÉ, V3ter)

    /// Volet RÉEL de L01 : les points de frappe du rang respectent Reduce
    /// Motion — au repos à la phase HAUTE (`scaleEffect`/`opacity` à `1.0`),
    /// jamais figés à mi-animation (`0.5`/`0.4`). Depuis #9891, le rang monte
    /// l'unique indicateur du SDK (`MeeshyTypingDots`) au lieu de sa copie
    /// `LentilleTypingDots` : la garde suit la règle là où elle vit désormais.
    /// La sélection DÉTERMINISTE du typeur affiché (l'autre volet de L01) est
    /// couverte par `ConversationListViewModelTests
    /// .test_typingSelection_pickIsDeterministicAndNilWhenEmpty`.
    func test_L01_typingDots_restAtTheHighPhase_underReduceMotion() throws {
        let row = normalizedCode(try rowSource())
        let dots = normalizedCode(try source(at: "../../packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyTypingDots.swift"))
        XCTAssertTrue(
            row.contains("MeeshyTypingDots(color: Color(hex: accentColorHex))"),
            "Le rang monte l'unique indicateur de frappe du SDK — L01, #9891."
        )
        XCTAssertFalse(row.contains("struct LentilleTypingDots"), "La copie locale des points ne revient pas — #9891.")
        XCTAssertTrue(
            dots.contains("@Environment(\\.accessibilityReduceMotion) private var reduceMotion"),
            "Les points doivent lire @Environment(\\.accessibilityReduceMotion) — L01."
        )
        XCTAssertTrue(
            dots.contains("restsStill || isAnimating ? 1.0 : 0.5"),
            "Sous Reduce Motion, les points doivent rester à l'échelle 1.0 (phase HAUTE), jamais figés à mi-animation (0.5) — L01."
        )
    }

    // behaviour-matrix:L01 — « … et force le dot de présence au vert. »
    /// FERMÉ (REV-3/V3ter). `LentilleConversationRow.effectivePresenceState`
    /// combine désormais `typingUsername` avec `.online` — vol.5 §5.3
    /// (docs/design/2026-08-15-conversation-list-lentille.html, ré-prouvé à
    /// CINQ endroits distincts du document normatif : lignes 188/355/406/
    /// 456/491-492, « dot présence forcé vert (typing = preuve d'activité) »)
    /// exige exactement ce câblage — le `presenceState` transmis à
    /// `ConversationRowAvatar` est `.online` dès qu'un typeur est affiché, quel
    /// que soit l'état de présence réel. Voir aussi
    /// `test_L10_presenceDot_isShownForGroupsToo`, même ligne de source,
    /// trou voisin fermé dans le même lot.
    func test_L01_presenceDot_isForcedOnline_whenTyping() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertTrue(
            code.contains("typingUsername != nil ? PresenceState.online")
                || code.contains("typingUsername != nil ? .online")
                || code.contains(".online : presenceState"),
            "behaviour-matrix:L01 : « force le dot de présence au vert » — " +
            "LentilleConversationRow.swift doit combiner typingUsername avec .online : " +
            "le dot de présence doit être forcé en ligne pendant qu'un membre écrit."
        )
    }

    // MARK: - L03 / L04 / L05 — la préview composée (#7548)
    //
    // Les trois ancres lisaient le CODE de branches que la rangée ne porte
    // plus : la préview est composée par le SDK (`ConversationPreviewComposer`,
    // qui rejoue le fichier de cas commun au web) et peinte par
    // `ConversationPreviewLine`. Elles vérifient désormais ce que la ligne
    // DIT, sur une conversation construite.

    private func composed(_ configure: (inout MeeshyConversation) -> Void) -> ConversationPreview {
        var row = MeeshyConversation(id: "c", identifier: "c", type: .group,
                                     lastMessageAt: Date(timeIntervalSince1970: 1_790_000_000),
                                     lastMessagePreview: "", lastMessageId: "m")
        row.lastMessageSenderName = "Alice"
        configure(&row)
        return ConversationPreviewLine.preview(
            for: row, viewerId: "u-me", preferredLanguages: ["fr"],
            now: Date(timeIntervalSince1970: 1_790_000_060)
        )
    }

    // behaviour-matrix:L03
    /// Les protections portent le vocabulaire de `MessageProtectionSymbols`
    /// (#7452) — celui du composeur, où l'utilisateur choisit la protection.
    func test_L03_protectionGlyphs_comeFromMessageProtectionSymbols() {
        XCTAssertEqual(ConversationPreviewLine.symbol(for: .viewOnce), MessageProtectionSymbols.viewOnce)
        XCTAssertEqual(ConversationPreviewLine.symbol(for: .ephemeral), MessageProtectionSymbols.ephemeral)
        XCTAssertEqual(ConversationPreviewLine.symbol(for: .hidden), MessageProtectionSymbols.blurred)
        XCTAssertEqual(ConversationPreviewLine.symbol(for: .expired), MessageProtectionSymbols.expired)

        let viewOnce = composed { $0.lastMessagePreview = "4242"; $0.lastMessageIsViewOnce = true }
        XCTAssertEqual(viewOnce.icon, .viewOnce)
        XCTAssertTrue(ConversationPreviewLine.isItalic(viewOnce), "un placeholder de protection se lit en italique")
        XCTAssertFalse(viewOnce.segments.map(\.text).joined().contains("4242"), "une vue unique ne dit jamais son texte")
    }

    // behaviour-matrix:L04
    /// Plusieurs pièces jointes sans texte : la ligne dit leur NOMBRE et leur
    /// famille (« 2 photos »), jamais un « +N » sans nom.
    func test_L04_severalAttachmentsWithoutText_sayTheirCountAndFamily() {
        let preview = composed {
            $0.lastMessageAttachments = [
                MeeshyMessageAttachment(id: "a", mimeType: "image/jpeg", fileSize: 1000),
                MeeshyMessageAttachment(id: "b", mimeType: "image/png", fileSize: 1000),
            ]
            $0.lastMessageAttachmentCount = 2
        }
        XCTAssertEqual(preview.icon, .photo)
        XCTAssertEqual(ConversationPreviewLine.symbol(for: preview.icon), "photo")
        XCTAssertTrue(preview.segments.first?.text.contains("2") ?? false, "\(preview.segments)")
    }

    // behaviour-matrix:L05
    /// Un message position-seule dit « Position » et le nom du lieu, sous
    /// `meeshy.pin`, la goutte Meeshy.
    func test_L05_locationOnlyMessage_saysThePlaceName() {
        let preview = composed {
            $0.lastMessageLocation = SharedPlace(latitude: 48.8, longitude: 2.3, name: "Gare de Lyon")
        }
        XCTAssertEqual(ConversationPreviewLine.symbol(for: preview.icon), "meeshy.pin")
        XCTAssertTrue(preview.segments.contains(.label("Gare de Lyon")), "\(preview.segments)")
    }

    // MARK: - L06 — timestamp rouge sur non-lu : FERMÉ, V3ter (le badge, lui, était déjà retiré — voir LentilleFlatRowTests)

    // behaviour-matrix:L06
    /// FERMÉ (REV-3/V3ter). La matrice exige : « le timestamp rouge sur
    /// non-lu [est] supprimé […] l'heure reste TERTIAIRE ».
    /// `LentilleConversationRow.timestampColor(unreadCount:accent:isDark:)`
    /// (pure, testable sans vue) retourne désormais TOUJOURS
    /// `MeeshyColors.textMuted(isDark:)` — le rouge sémantique
    /// (`MeeshyColors.error`, comportement copié de `ThemedConversationRow`
    /// §0) est retiré, quel que soit l'état de lecture. Le retrait du BADGE
    /// 99+ (l'autre volet de L06) était déjà réel — voir
    /// `LentilleFlatRowTests.test_sourceGuard_rowFiles_containNoUnreadBadgeBackground`.
    func test_L06_timestampColor_isTertiary_neverErrorOnUnread() {
        XCTAssertNotEqual(
            LentilleConversationRow.timestampColor(unreadCount: 5, accent: .blue),
            MeeshyColors.error,
            "behaviour-matrix:L06 : « le timestamp rouge sur non-lu [est] " +
            "supprimé […] l'heure reste tertiaire » — timestampColor(unreadCount: 5, …) " +
            "ne doit JAMAIS retourner MeeshyColors.error (rouge)."
        )
    }

    /// **AMENDEMENT L06 (lot 2, 2026-08-22).** Le premier volet de L06 (« le
    /// badge rouge 99+ … supprimé, remplacé par un point accent 8 px ») est
    /// RENVERSÉ par une décision produit : la pastille rouge CHIFFRÉE
    /// revient sur le rang plat, à la place exacte du glyphe outbox retiré
    /// (voir L09 ci-dessous), et c'est le point accent de 8 px qui disparaît
    /// — il portait la même donnée (`unreadCount > 0`) à quelques points de
    /// la pastille. Le SECOND volet de L06 (« le timestamp rouge sur non-lu
    /// est supprimé, l'heure reste tertiaire ») reste INTACT : c'est le
    /// témoin ci-dessus, inchangé.
    ///
    /// `behaviour-matrix.json` L06 a été amendé dans le même lot (le texte
    /// normatif porte désormais l'amendement daté) : sans cela, la matrice
    /// affirmerait le contraire de ce que la peau rend.
    func test_L06_amended_countedUnreadBadgeIsBackAndTheEightPointDotIsGone() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertTrue(
            code.contains("UnreadCountBadge(count: conversation.userState.unreadCount, isDark: isDark)"),
            "behaviour-matrix:L06 (amendé lot 2) : la pastille rouge chiffrée revient " +
            "sur le rang plat via l'atome partagé UnreadCountBadge."
        )
        let bridge = normalizedCode(try source(at: "Meeshy/Features/Lens/Row/LentilleBridgeLine.swift"))
        XCTAssertFalse(
            bridge.contains("UnreadDot"),
            "behaviour-matrix:L06 (amendé lot 2) : le point accent de 8 px est retiré du pont ✦ " +
            "— doublon strict de la pastille chiffrée."
        )
    }

    // MARK: - L07 — glyphe 📌 avant le nom : FERMÉ, V3ter (la sourdine et le drop-cible, eux, étaient déjà réels)

    // behaviour-matrix:L07
    /// FERMÉ (REV-3/V3ter). « L'épingle ajoute un glyphe 📌 avant le nom » —
    /// `LentilleConversationRow.headerLine` rend désormais « 📌 » gated par
    /// `conversation.userState.isPinned`, juste avant `Text(conversation
    /// .displayName)` — même position que la sourdine (🔕, voir
    /// `LentilleRowSourceGuardTests
    /// .test_mutedGlyph_gatedByUserStateIsMuted_inLentilleConversationRow`),
    /// même style décoratif. Le classement dans la section dédiée (le drop
    /// range bien sous le sticker épingles) était déjà réel — voir
    /// `SectionDropTargetTests.test_dropOnSectionN_landsInSectionN_forFourTargets`.
    func test_L07_pinnedGlyph_isPresentInTheRow() throws {
        let code = try rowSource()
        XCTAssertTrue(
            code.contains("📌"),
            "behaviour-matrix:L07 : « l'épingle ajoute un glyphe 📌 avant le nom » " +
            "— LentilleConversationRow.swift doit contenir 📌, gated par isPinned, comme la " +
            "sourdine (🔕)."
        )
    }

    // MARK: - L08 — badge de type absorbé par la focus card (FERMÉ, V3ter) ; tags ≤ 3 pastilles (réel)

    // behaviour-matrix:L08
    /// FERMÉ (REV-3/V3ter). « Le badge de type (groupe/canal/bot +
    /// memberCount) est absorbé par la focus card » — `LentilleFocusCard
    /// .typeBadge` (coin bas-gauche, `allowsHitTesting(false)`) référence
    /// désormais `conversation.type` (icône, `Self.typeBadgeIcon(for:)`,
    /// reproduit depuis `ThemedConversationRow.typeBadgeIcon` — fichier
    /// interdit d'édition, lu seulement) et `conversation.memberCount`
    /// (compteur, seuil `> 1`, identique au badge historique) : le type de
    /// conversation et le nombre de membres sont maintenant affichés sur la
    /// carte de focus, pas sur le rang.
    ///
    /// **2026-08-23 — le porteur a changé, pas la loi.** La focus card a été
    /// dissoute (la magnification vit dans la rangée) ; le badge de type et
    /// l'effectif vivent désormais dans `LentilleMagnifiedRow`/`LentilleMemberCountChip`
    /// (`Lens/Mode/LentilleMagnification.swift`), montés par la rangée
    /// SEULEMENT sous magnification. Ce que L08 protège — « ni le type ni
    /// l'effectif sur le rang au REPOS » — est inchangé, et ce témoin le dit
    /// désormais dans les deux sens.
    func test_L08_typeBadgeAndMemberCount_areAbsorbedByTheMagnification() throws {
        let magnification = normalizedCode(try magnificationSource())
        XCTAssertTrue(
            magnification.contains("conversation.memberCount") && magnification.contains("conversation.type"),
            "behaviour-matrix:L08 : « le badge de type (groupe/canal/bot + memberCount) est " +
            "absorbé par la magnification » — LentilleMagnification.swift doit porter les deux."
        )
        let row = normalizedCode(try rowSource())
        XCTAssertFalse(
            row.contains("conversation.memberCount"),
            "… et le rang au REPOS ne doit toujours pas les afficher : il ne connaît que la " +
            "pastille, montée sous `if let magnification`."
        )
    }

    /// Réel. Les tags utilisateur sont bornés à `LentilleMetrics.Tags.maxCount`
    /// (3, verrouillé par token — `LentilleMetricsTests.test_tags`) — ce
    /// témoin verrouille le CÔTÉ CONSOMMATEUR : que le rang tronque
    /// effectivement avec CE token, jamais un `.prefix(3)` littéral
    /// concurrent.
    func test_L08_tagPastilles_arePrefixedByTheMaxCountToken_neverALiteral() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertTrue(
            code.contains("ForEach(conversation.tags.prefix(LentilleMetrics.Tags.maxCount)) { tag in"),
            "L08 : les tags utilisateur doivent être tronqués via " +
            "LentilleMetrics.Tags.maxCount (3), jamais un .prefix(3) littéral concurrent."
        )
    }

    // MARK: - L09 — glyphe hasPendingSync : RETIRÉ par décision produit (lot 2, 2026-08-22)

    // behaviour-matrix:L09
    /// **AMENDEMENT (lot 2, 2026-08-22).** La matrice d'origine gravait « le
    /// glyphe hasPendingSync (outbox) est conservé tel quel :
    /// arrow.triangle.2.circlepath en accent à 70 % », et ce témoin le
    /// vérifiait VERT. Décision produit : le renvoi automatique par l'outbox
    /// est conservé côté mécanique, seule l'AFFORDANCE VISUELLE de la liste
    /// disparaît — sa place en queue de ligne de titre revient à la pastille
    /// chiffrée de non-lus (L06 amendé ci-dessus). Le témoin est donc
    /// INVERSÉ, jamais supprimé : ce que la matrice affirme et ce que la peau
    /// rend doivent continuer de se répondre, dans un sens comme dans
    /// l'autre.
    ///
    /// L'état outbox reste ANNONCÉ à VoiceOver (`accessibility.pending_sync`,
    /// composé par `ThemedConversationRow.conversationAccessibilityLabel`
    /// dont le rang plat dérive son libellé) : le retrait est visuel, pas
    /// informationnel.
    func test_L09_amended_pendingSyncGlyphIsRemovedFromTheRow() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertFalse(
            code.contains("arrow.triangle.2.circlepath"),
            "behaviour-matrix:L09 (amendé lot 2) : le glyphe outbox ne doit plus " +
            "être rendu par le rang plat — l'outbox continue de renvoyer, sans affordance de " +
            "liste."
        )
        XCTAssertFalse(
            code.contains("hasPendingSync"),
            "behaviour-matrix:L09 (amendé lot 2) : plus aucun rendu du rang plat ne " +
            "doit dépendre de userState.hasPendingSync."
        )
    }

    // MARK: - L10 — dots de présence pour les groupes (FERMÉ, V3ter) ; propagation mood/présence (réel)

    // behaviour-matrix:L10
    /// FERMÉ (REV-3/V3ter). « … avec des dots de présence AUSSI pour les
    /// groupes (agrégat PresenceManager, "quelqu'un d'actif") » —
    /// `ConversationRowAvatar` transmet désormais `presenceState` à
    /// `MeeshyAvatar` dès que `moodStatus == nil` (`isDirect` retiré du
    /// gate) : pour une conversation de groupe, `presenceState` transmis
    /// est l'agrégat réel (offline = aucun dot, verrouillé par
    /// `MeeshyAvatar`), plus jamais `nil` par construction. Voir aussi
    /// `test_L01_presenceDot_isForcedOnline_whenTyping`, même ligne de
    /// source, trou voisin fermé dans le même lot.
    func test_L10_presenceDot_isShownForGroupsToo() throws {
        let code = normalizedCode(try avatarSource())
        XCTAssertFalse(
            code.contains("presenceState: (isDirect && moodStatus == nil) ? presenceState : nil"),
            "behaviour-matrix:L10 : « des dots de présence aussi pour les groupes » " +
            "— ConversationRowAvatar ne doit plus court-circuiter presenceState avec isDirect."
        )
    }

    /// Réel, même discipline que `FocalIdentityHeader
    /// .test_F03_presenceStateIsPropagatedNotReinterpreted` (Focal) : la
    /// règle « un seul coin, mood gagne, présence sinon » vit dans
    /// `MeeshyAvatar` (§1.3, frozen) — `ConversationRowAvatar` PROPAGE
    /// `moodStatus?.moodEmoji`/`presenceState` sans réinterpréter les cas.
    func test_L10_moodAndPresence_arePropagatedNotReinterpreted_toMeeshyAvatar() throws {
        let code = normalizedCode(try avatarSource())
        XCTAssertTrue(
            code.contains("moodEmoji: moodStatus?.moodEmoji,"),
            "L10 : ConversationRowAvatar doit transmettre moodStatus?.moodEmoji tel quel à " +
            "MeeshyAvatar — la règle « un seul coin, mood gagne » vit dans MeeshyAvatar, " +
            "jamais réécrite ici."
        )
    }

    // MARK: - L11 — sélection iPad → style de focus card persistant (réel)

    // behaviour-matrix:L11
    /// Réel. La barre latérale accent (3 pt) de sélection iPad/macOS
    /// split-view est bien le style « focus card persistant » du rang
    /// sélectionné — jamais un fond de carte.
    func test_L11_selectedRow_rendersThreePointAccentSidebar_notABackground() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertTrue(
            code.contains("if isSelected { RoundedRectangle(cornerRadius: 1.5, style: .continuous) .fill(accent) .frame(width: 3)"),
            "L11 : la sélection iPad doit rester une fine barre accent de 3 pt (jamais un fond) " +
            "— le style de la focus card persistant sur le rang sélectionné."
        )
    }

    // MARK: - L13 — appel en cours (Scène) : FERMÉ, V3ter (câblage d'injection amont documenté comme restant)

    // behaviour-matrix:L13
    /// FERMÉ CÔTÉ RANG (REV-3/V3ter). Le type `ConversationLiveCall` (voix,
    /// `startedAt`, `joined`) — miroir Swift GELÉ du protocole
    /// `ConversationLiveCallProviding` (LWS-2bis, `LentilleProviders.swift`)
    /// — est désormais CONSOMMÉ par `LentilleConversationRow` : un paramètre
    /// `liveCall: ConversationLiveCall? = nil` (même contrat que
    /// `moodStatus`/`draftSummary` — `nil` ⇒ rien de fabriqué) pilote un
    /// badge « ● n voix · depuis X » (`LentilleLiveCallBadge`, ticker 60 s)
    /// et un bouton « Rejoindre » (`joinLiveCallButton`) quand `!joined`.
    /// ÉCART RESTANT, documenté et assumé (garde `LentilleRowMuxSourceGuardTests
    /// .test_rowCore_onBranch_buildsLentilleConversationRow_withSameArgumentSet`
    /// verrouille le site d'appel EXACT de `ConversationListView+Rows.swift`
    /// — un argument de plus y casserait cette garde) : le CÂBLAGE amont
    /// (résoudre `ConversationLiveCallProviding` puis passer sa valeur au
    /// paramètre `liveCall` depuis `ConversationListView`) reste à faire
    /// dans un lot séparé qui rouvrira sciemment cette garde ; le rang, lui,
    /// est prêt à consommer une valeur réelle honnêtement dès qu'elle
    /// existe.
    func test_L13_liveCallBanner_isConsumedByTheRow() throws {
        XCTAssertTrue(
            try providersSource().contains("struct ConversationLiveCall"),
            "Prérequis : ConversationLiveCall doit exister (LWS-2bis, LentilleProviders.swift) " +
            "pour que ce témoin ait un sens — sinon c'est un trou plus large que L13 seul."
        )
        let rowCode = normalizedCode(try rowSource())
        XCTAssertTrue(
            rowCode.contains("ConversationLiveCall") || rowCode.contains("liveCall") || rowCode.contains("Rejoindre"),
            "behaviour-matrix:L13 : « l'appel en cours (Scène) affiche un point " +
            "pulsant accent … un bouton Rejoindre » — LentilleConversationRow.swift doit " +
            "consommer ConversationLiveCall."
        )
    }

    // MARK: - L14 — timestamp ticker, hors gate Equatable (réel)

    // behaviour-matrix:L14
    /// Réel. `LiveRelativeTimestamp` ticke via `TimelineView(.periodic(…))`,
    /// et `LentilleConversationRow.==` (copié de `ThemedConversationRow.==`
    /// puis étendu au pont, I-068) ne compare AUCUN champ de date direct —
    /// le ticker vit hors du portillon `.equatable()`, seul élément vivant
    /// du rang au repos. Le second volet de L14 (« sert aussi à la durée
    /// d'appel ») est BLOQUÉ par le trou L13 (aucune UI d'appel en cours à
    /// faire ticker) — non testable tant que L13 n'est pas comblé.
    func test_L14_timestampTicker_livesOutsideTheEquatableGate() throws {
        let code = normalizedCode(try rowSource())
        XCTAssertTrue(
            normalizedCode(try timestampSource()).contains("TimelineView(.periodic(from: date, by: 60)) { _ in"),
            "L14 : LiveRelativeTimestamp doit ticker via TimelineView(.periodic(…, by: 60)) — " +
            "seul élément vivant du rang au repos."
        )
        XCTAssertFalse(
            code.contains("lhs.conversation.lastMessageAt == rhs.conversation.lastMessageAt"),
            "L14 : le portillon .equatable() ne doit JAMAIS comparer lastMessageAt directement " +
            "— sinon le ticker serait geléerait derrière le gate au lieu d'être son SEUL élément vivant."
        )
    }

    // MARK: - L17 — résolveur d'états vides : inchangé (réel) ; restylage plat (TROU PARTIEL)

    // behaviour-matrix:L17
    /// Réel — volet « résolveur ConversationListEmptyBranch non modifié » :
    /// les quatre cas d'avant la Lentille, dans leur ordre, puis le seul que les
    /// archives et les chats protégés vides ont ajouté (#26776). Rien d'autre.
    func test_L17_emptyBranchResolver_keepsItsFourOriginalCases_andTheEmptyShelf() throws {
        let code = normalizedCode(try listViewSource())
        XCTAssertTrue(
            code.contains("enum ConversationListEmptyBranch: Equatable { case skeleton case searchNoResults case syncError case createFirstConversation case emptyShelf(ConversationShelf) }"),
            "L17 : ConversationListEmptyBranch doit rester EXACTEMENT ces cas, dans cet " +
            "ordre — le résolveur des branches vides n'a pas été modifié par la Lentille."
        )
    }

    /// FERMÉ (REV-3/V3ter). « … avec des états vides restylés plats » —
    /// les TROIS branches restantes (`.searchNoResults`, `.syncError`,
    /// `.createFirstConversation`), en plus de `.skeleton`
    /// (`LentilleSkeletonGeometryTests
    /// .test_emptyBranchSkeletonMux_isGatedByLentilleFeatureFlag`), branchent
    /// désormais sur `LentilleFeatureFlag.isLentilleListEnabled` : restylage
    /// minimal cohérent (`EmptyStateView(compact: true)`, mêmes
    /// icône/titre/sous-titre/action, même `.padding(.top, 60)`) sous le
    /// drapeau ; drapeau OFF ⇒ construction `EmptyStateView` historique
    /// EXACTE (mêmes arguments, sans `compact:`), bit à bit identique.
    func test_L17_allFourEmptyBranches_areRestyledUnderTheLentilleFlag() throws {
        let raw = try listViewSource()
        guard
            let searchCaseStart = raw.range(of: "case .searchNoResults:")?.lowerBound,
            let createCaseEnd = raw.range(of: "case .createFirstConversation:")?.lowerBound,
            let elseRange = raw.range(of: "} else {", range: createCaseEnd..<raw.endIndex)
        else {
            XCTFail("Repères de branches vides introuvables dans ConversationListView+EmptyState.swift — cette garde doit être re-pointée.")
            return
        }
        let threeNonSkeletonBranches = String(raw[searchCaseStart..<elseRange.lowerBound])
        XCTAssertTrue(
            threeNonSkeletonBranches.contains("LentilleFeatureFlag"),
            "behaviour-matrix:L17 : « des états vides restylés plats » — les branches " +
            ".searchNoResults/.syncError/.createFirstConversation doivent référencer " +
            "LentilleFeatureFlag (restylage sous drapeau), comme .skeleton " +
            "(LentilleSkeletonGeometryTests)."
        )
    }

    // MARK: - #21692 (M1) — « Rejoindre » n'est plus sous la couche de gestes

    func test_joinHitRect_shortButton_growsTo44Tall_aroundItsCentre() {
        let row = CGRect(x: 0, y: 0, width: 390, height: 80)
        let rect = LiveCallJoinHitRule.hitRect(for: CGRect(x: 300, y: 30, width: 70, height: 20), in: row)
        XCTAssertEqual(rect.height, MeeshyControlSize.tapTarget)
        XCTAssertEqual(rect.midY, 40)
        XCTAssertEqual(rect.width, 70 + 2 * LiveCallJoinHitRule.sideSlack)
    }

    func test_joinHitRect_nearTheRowEdge_neverLeavesTheRow() {
        let row = CGRect(x: 0, y: 0, width: 390, height: 80)
        let rect = LiveCallJoinHitRule.hitRect(for: CGRect(x: 330, y: 2, width: 58, height: 20), in: row)
        XCTAssertGreaterThanOrEqual(rect.minY, 0)
        XCTAssertLessThanOrEqual(rect.maxX, 390)
    }

    func test_customRowBranch_placesTheJoinTargetAboveItsGestureLayer() throws {
        let rows = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView.swift"))
        let layer = try XCTUnwrap(rows.range(of: ".modifier(RowPressBounceModifier("))
        let join = try XCTUnwrap(rows.range(of: ".overlayPreferenceValue(LiveCallJoinBoundsKey.self)"))
        XCTAssertLessThan(layer.lowerBound, join.lowerBound, "la cible se pose APRÈS (au-dessus de) la couche de gestes")
        let preview = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationPreviewLine.swift"))
        XCTAssertTrue(preview.contains(".anchorPreference(key: LiveCallJoinBoundsKey.self, value: .bounds)"))
    }
}

