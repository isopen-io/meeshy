import XCTest
import SwiftUI
@testable import Meeshy
import MeeshySDK

/// #5135 — **la date et l'accusé se posent au bas de la bulle, en colonne.**
///
/// Directive porteur 2026-09-04 : « il faudrait mettre la date et coche au
/// niveau de la bulle et non sur une ligne […] un composant de deux colonnes
/// dont la seconde colonne alignée en bas contient la date et l'information de
/// réception si nécessaire ! ce qui permet d'éviter quelques lignes blanches
/// inutiles ! »
///
/// **Ce que ces témoins mesurent, et pourquoi ce n'est pas du rendu.** Le
/// contrat Focal §7 pose « R15 — aucun snapshot, aucun test de rendu ». Le gain
/// demandé est pourtant VISUEL : une ligne qui disparaît. Il se prouve par la
/// RÈGLE qui décide de monter cette ligne — extraite ici précisément pour
/// cesser d'être un `if` inline qu'aucune assertion ne peut atteindre.
@MainActor
final class FocalMetaColumnTests: XCTestCase {

    // MARK: - La règle qui VIDE la ligne basse

    /// **Le cas nominal, et la raison d'être du lot.** Un message sans
    /// traduction et sans réaction ne monte plus AUCUNE ligne basse.
    ///
    /// Avant ce lot, cette ligne se montait toujours — le commentaire de
    /// `flagAndReactionsRow` le disait sans détour : « elle se monte TOUJOURS,
    /// même sans drapeau ni réaction : c'est elle qui porte désormais la méta ».
    /// La méta partie en colonne, la justification tombe avec elle.
    func test_sansDrapeauNiReaction_aucuneLigneBasse() {
        XCTAssertFalse(FocalMetaColumn.mountsBottomLine(
            hasTranslation: false, isBlurred: false, carriesGroupFlags: true, hasReactions: false))
    }

    /// Une traduction sur la FIN d'un groupe porte les drapeaux (#3919) — la
    /// ligne existe alors, et elle a quelque chose à montrer.
    func test_uneTraductionEnFinDeGroupe_monteLaLigne() {
        XCTAssertTrue(FocalMetaColumn.mountsBottomLine(
            hasTranslation: true, isBlurred: false, carriesGroupFlags: true, hasReactions: false))
    }

    /// **Jamais de drapeau EN CLAIR sur un message protégé** (revue
    /// adversariale 2026-08-18) : révéler la langue d'origine d'un message
    /// voilé fuiterait une information. La règle extraite doit porter cette
    /// garde, sans quoi l'extraction l'aurait perdue en route.
    func test_unMessageVOILE_neMontePasSesDrapeaux() {
        XCTAssertFalse(FocalMetaColumn.mountsBottomLine(
            hasTranslation: true, isBlurred: true, carriesGroupFlags: true, hasReactions: false))
    }

    /// UN SEUL jeu de drapeaux par groupe, sur son DERNIER message (#3919).
    func test_uneTraductionHorsFinDeGroupe_neMontePas() {
        XCTAssertFalse(FocalMetaColumn.mountsBottomLine(
            hasTranslation: true, isBlurred: false, carriesGroupFlags: false, hasReactions: false))
    }

    /// Les réactions restent HORS voile — parité bulle historique : un message
    /// voilé sans drapeau garde quand même sa ligne si on y a réagi.
    func test_desReactionsSurUnMessageVOILE_montentQuandMemeLaLigne() {
        XCTAssertTrue(FocalMetaColumn.mountsBottomLine(
            hasTranslation: true, isBlurred: true, carriesGroupFlags: true, hasReactions: true))
    }

    func test_desReactionsSeules_montentLaLigne() {
        XCTAssertTrue(FocalMetaColumn.mountsBottomLine(
            hasTranslation: false, isBlurred: false, carriesGroupFlags: false, hasReactions: true))
    }

    // MARK: - La largeur RÉSERVÉE

    /// **Arbitrage porteur du 2026-09-04 : largeur réservée pour toutes.** Le
    /// texte a la même laisse partout et les dates s'alignent verticalement
    /// d'un message à l'autre.
    ///
    /// Le témoin porte sur l'EXISTENCE d'une constante partagée, pas sur sa
    /// valeur : une largeur recalculée par rangée est exactement ce que
    /// l'arbitrage écarte, et c'est la seule forme qu'une assertion puisse
    /// distinguer sans monter de vue.
    func test_laColonne_reserveUneLargeurStrictementPositive() {
        XCTAssertGreaterThan(FocalMetrics.MetaColumn.reservedWidth, 0)
    }

    /// La colonne doit tenir « 88:88 » plus deux coches sans tronquer — sous
    /// une cinquantaine de points, l'heure s'élide et la mesure ne dit plus
    /// rien. Au-delà d'une centaine, elle vole au texte plus qu'elle ne rend.
    func test_laLargeurReservee_tientUneHeureEtSesCoches_sansVolerLeTexte() {
        XCTAssertGreaterThanOrEqual(FocalMetrics.MetaColumn.reservedWidth, 50)
        XCTAssertLessThanOrEqual(FocalMetrics.MetaColumn.reservedWidth, 100)
    }

    // MARK: - Ce que la colonne MONTE

    /// **« si nécessaire »** — l'accusé de réception ne concerne que ce qu'on a
    /// envoyé soi-même. Un message reçu porte sa date, jamais de coche.
    func test_unMessageRECU_neMontreAucuneCoche() {
        XCTAssertFalse(FocalMetaColumn.showsDeliveryChecks(isMe: false, hasStatus: true))
    }

    func test_unMessageENVOYE_avecStatut_montreSesCoches() {
        XCTAssertTrue(FocalMetaColumn.showsDeliveryChecks(isMe: true, hasStatus: true))
    }

    /// Un envoi dont le statut n'est pas encore connu ne peint rien — pas une
    /// coche grise « par défaut », qui mentirait sur un état non su.
    func test_unEnvoiSansStatutConnu_neMontreAucuneCoche() {
        XCTAssertFalse(FocalMetaColumn.showsDeliveryChecks(isMe: true, hasStatus: false))
    }
}

/// #5135 — gardes de SOURCE : la géographie demandée se lit dans le code, pas
/// dans un rendu (contrat Focal §7, R15).
final class FocalMetaColumnSourceGuardTests: XCTestCase {

    private func rowSource(_ fileName: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Focal
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy/Features/Focal/Row/\(fileName)")
        return try String(contentsOf: url, encoding: .utf8)
    }

    /// **Les deux colonnes existent, et la seconde s'aligne en BAS.** C'est la
    /// forme exacte que la directive demande ; un `.top` ou un `.center`
    /// poserait la date au niveau de la première ligne du texte.
    func test_focalRow_composeDeuxColonnes_alignéesEnBas() throws {
        let stripped = AppSourceGuard.stripComments(try rowSource("FocalRow.swift"))
        XCTAssertTrue(stripped.contains("HStack(alignment: .bottom"),
                      "FocalRow.swift doit composer la bulle et sa méta en DEUX colonnes alignées en bas")
        XCTAssertTrue(stripped.contains("FocalMetaColumn("),
                      "FocalRow.swift doit monter FocalMetaColumn")
    }

    /// **La méta ne se monte plus SUR la ligne basse.** Sans cette garde, un
    /// retour en arrière rendrait la ligne basse à nouveau inconditionnelle
    /// sans qu'aucun test de valeur ne tombe : les deux dispositions
    /// compilent, et seule celle-ci récupère le blanc.
    func test_focalRow_neMonteplusLaMetaSurLaLigneBasse() throws {
        let stripped = AppSourceGuard.stripComments(try rowSource("FocalRow.swift"))
        XCTAssertFalse(stripped.contains("FocalMetaRow("),
                       "FocalRow.swift ne doit plus monter FocalMetaRow directement — elle vit dans FocalMetaColumn")
    }

    /// La ligne basse est CONDITIONNELLE, et sa condition est la règle
    /// éprouvée ci-dessus — jamais un `if` réécrit sur place.
    func test_laLigneBasse_passeParLaRegleEprouvee() throws {
        let stripped = AppSourceGuard.stripComments(try rowSource("FocalRow.swift"))
        XCTAssertTrue(stripped.contains("mountsBottomLine("),
                      "FocalRow.swift doit décider de la ligne basse via FocalMetaColumn.mountsBottomLine")
    }

}

/// #16672 — la colonne méta ne pousse jamais la bulle.
@MainActor
final class FocalMetaColumnWidthTests: XCTestCase {

    /// **Une photo en cours d'envoi garde la place qu'elle aura une fois partie.**
    ///
    /// La grille d'une photo est calculée pour la largeur RÉSERVÉE de cette
    /// colonne (`FocalMediaGridLayout.gridWidth`). Pendant l'envoi, la colonne
    /// portait « 13:41 ◯ 0 % », plus large que la réserve : la rangée débordait,
    /// SwiftUI la recentrait, et la photo comme l'avatar se décalaient de 20 pt
    /// vers la gauche, pour revenir à la confirmation.
    func test_envoiEnCours_etEnvoiConfirme_ontLaMemeLargeur() {
        let tempId = "cid_16672_\(UUID().uuidString)"
        MessageUploadProgressStore.shared.begin([tempId])
        MessageUploadProgressStore.shared.report(0, for: tempId)
        defer { MessageUploadProgressStore.shared.end([tempId]) }
        let progress = MessageUploadProgressStore.shared.progress(for: tempId)
        XCTAssertEqual(progress?.percent, 0, "le témoin doit monter l'anneau « 0 % »")

        let enCours = width(of: column(.sending), upload: progress)
        let confirme = width(of: column(.delivered), upload: nil)

        XCTAssertEqual(enCours, FocalMetrics.MetaColumn.reservedWidth, accuracy: 0.5,
                       "pendant l'envoi, la colonne déborde de sa réserve et pousse la photo")
        XCTAssertEqual(enCours, confirme, accuracy: 0.5,
                       "la bulle en cours d'envoi et la bulle confirmée doivent garder la même mise en page")
    }

    /// #25458 — l'accusé se pose AVANT l'heure, sur UNE ligne : la méta d'un
    /// envoi en cours n'est pas plus haute qu'une méta confirmée.
    func test_uneSeuleLigne_lAccuseAvantLHeure() throws {
        let enCours = height(of: column(.sending))
        let lu = height(of: column(.read))
        let sansAccuse = height(of: FocalMetaColumn(isMe: false, timeString: "23:59", deliveryStatus: nil, isDark: false))
        XCTAssertLessThan(enCours, sansAccuse + 6, "l'accusé ne passe jamais sous l'heure : une seconde ligne ajouterait sa hauteur")
        XCTAssertLessThan(lu, sansAccuse + 6)
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Focal/Row/FocalMetaRow.swift"))
        let compact = source.filter { !$0.isWhitespace }
        XCTAssertTrue(compact.contains("editedIndicatordeliverystamp}"), "les coches précèdent l'heure")
        XCTAssertFalse(source.contains("VStack"), "aucun repli sur deux lignes")
    }

    private func height(of view: some View) -> CGFloat {
        let host = UIHostingController(rootView: view
            .environmentObject(FocalTimestampRevealState())
            .fixedSize())
        return host.sizeThatFits(in: CGSize(width: 1_000, height: 1_000)).height
    }

    private func column(_ status: Message.DeliveryStatus) -> FocalMetaColumn {
        FocalMetaColumn(isMe: true, timeString: "23:59", deliveryStatus: status, isDark: false)
    }

    private func width(of view: some View, upload: MessageUploadProgress?) -> CGFloat {
        let host = UIHostingController(rootView: view
            .environment(\.pendingUploadProgress, upload)
            .environmentObject(FocalTimestampRevealState())
            .fixedSize())
        return host.sizeThatFits(in: CGSize(width: 1_000, height: 1_000)).width
    }

    // MARK: - Le sablier hors ligne paraît en Focal (#25135)

    func test_metaRow_equality_seesTheOfflineState() {
        let online = FocalMetaRow(isMe: true, timeString: "23:59", deliveryStatus: .sending, isDark: false)
        var offline = online
        offline.isOffline = true
        XCTAssertNotEqual(online, offline)

        let column = FocalMetaColumn(isMe: true, timeString: "23:59", deliveryStatus: .sending, isDark: false)
        var offlineColumn = column
        offlineColumn.isOffline = true
        XCTAssertNotEqual(column, offlineColumn)
    }

    func test_focalSurfaces_neHardCodentPlusLeHorsLigne() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Focal/Row")
        for name in ["FocalMetaRow.swift", "FocalFocusChrome.swift"] {
            let source = try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
            XCTAssertFalse(source.contains("BubbleDeliveryCheck(status: status, isOffline: false"), name)
        }
        let row = try String(contentsOf: root.appendingPathComponent("FocalRow.swift"), encoding: .utf8)
        XCTAssertTrue(row.contains("isOffline: !NetworkMonitor.shared.isOnline"), "FocalRow doit relayer l'état réseau à la colonne")
    }
}
