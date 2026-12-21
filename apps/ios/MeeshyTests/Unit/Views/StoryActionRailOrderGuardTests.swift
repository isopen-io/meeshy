import XCTest

/// **Le son passe en TÊTE du rail** (#4508, arbitrage écrit le 2026-09-02).
///
/// La cible `2f.png` le place au-dessus de tout ; l'app le rendait en 5ᵉ
/// position. L'écart ne venait d'aucune règle — seulement de l'ordre dans lequel
/// les boutons ont été ajoutés au fil des lots.
///
/// La raison de l'arbitrage tient en une phrase, et elle vaut au-delà de ce
/// rail : **le son est le seul élément du rail qui décrit ce qui est en train de
/// SE PASSER ; tous les autres décrivent ce qu'on peut faire.** Un état se lit
/// en premier, une action s'atteint au pouce.
///
/// Ce témoin garde l'ORDRE et rien d'autre. Il ne dit pas quels boutons le rail
/// porte — c'est `StoryActionRailPlan` qui en décide, et la composition est
/// restée hors de ce lot (loi 1 : ce que l'app porte en plus de la maquette se
/// conserve).
final class StoryActionRailOrderGuardTests: XCTestCase {

    private static let sidebarPath = "Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"

    /// Le rail est une liste d'APPELS (`sidebarContent`) vers un bouton par
    /// déclaration. L'ordre se lit donc dans la liste d'appels ; ce que chaque
    /// bouton exige (son drapeau du plan) se lit dans SA déclaration. Les deux
    /// moitiés sont gardées : mesurer l'une sans l'autre laisserait passer un
    /// bouton rangé au bon endroit mais monté sous le mauvais drapeau.
    private static let buttons: [(name: String, flag: String)] = [
        ("soundButton", "railPlan.showsSound"),
        ("reactButton", "railPlan.showsReact"),
        ("replyButton", "railPlan.showsReply"),
        ("bookmarkButton", "railPlan.showsBookmark"),
        ("forwardButton", "railPlan.showsForward"),
        ("repostOrViewsButton", "railPlan.showsRepost"),
        ("composeButton", "railPlan.showsCompose"),
        ("commentsButton", "railPlan.showsComments"),
        ("translationsButton", "railPlan.showsTranslations"),
    ]

    private func sidebarSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.sidebarPath))
    }

    /// **Le témoin s'écrit sur les POSITIONS, jamais sur un numéro de
    /// commentaire.** Les blocs portaient « // 4. Mute/Unmute » : garder ce
    /// texte aurait mesuré la numérotation d'un commentaire — que
    /// `stripComments` retire, et qu'un renumérotage rendrait faux sans que
    /// l'ordre RÉEL ait bougé d'un pouce.
    func test_leSonEstMonteAvantToutesLesAutresActions() throws {
        let source = try sidebarSource()
        guard let corps = bloc(de: "private func sidebarContent(spacing: CGFloat) -> some View {", dans: source) else {
            return XCTFail("`sidebarContent` introuvable — la garde ne mesurerait rien.")
        }
        let son = try XCTUnwrap(corps.range(of: "soundButton"),
                                "Le bouton du son a quitté le rail — ce n'est plus une question d'ordre.")
        for suivant in ["reactButton", "forwardButton", "commentsButton", "translationsButton"] {
            let autre = try XCTUnwrap(corps.range(of: suivant), "`\(suivant)` n'est plus monté par le rail.")
            XCTAssertLessThan(
                son.lowerBound, autre.lowerBound,
                "Le son se monte AVANT `\(suivant)` : il dit ce qui se PASSE, les autres disent ce "
                    + "qu'on peut FAIRE (#4508)."
            )
        }
        let declaration = try XCTUnwrap(
            bloc(de: "private var soundButton: some View {", dans: source),
            "`soundButton` n'est plus déclaré — le son ne serait plus monté.")
        XCTAssertTrue(declaration.contains("railPlan.showsSound"),
                      "Le bouton du son se monte sous `railPlan.showsSound` (une vidéo muette ne montre rien).")
    }

    /// Les neuf boutons que le plan gouverne sont montés, dans l'ordre du rail,
    /// chacun sous son drapeau.
    func test_chaqueBoutonDuRail_estMonteDansLOrdre_sousSonDrapeau() throws {
        let source = try sidebarSource()
        let corps = try XCTUnwrap(bloc(de: "private func sidebarContent(spacing: CGFloat) -> some View {", dans: source))
        var dernier = corps.startIndex
        for (name, flag) in Self.buttons {
            let appel = try XCTUnwrap(corps[dernier...].range(of: name),
                                      "`\(name)` n'est plus monté, ou plus à sa place dans le rail.")
            dernier = appel.upperBound
            let declaration = try XCTUnwrap(bloc(de: "private var \(name): some View {", dans: source),
                                            "`\(name)` n'est plus déclaré.")
            XCTAssertTrue(declaration.contains("if \(flag) {") || declaration.contains("if \(flag),"),
                          "`\(name)` doit se monter sous `\(flag)`.")
        }
    }

    /// **« Envoyer » obéit au plan comme les autres boutons** (#15198). Monté sans
    /// condition, il offrait sur une story EN ATTENTE un partage portant son
    /// identifiant local (`pending_…`) vers le serveur, alors que le plan l'éteint.
    func test_sidebarContent_pendingStory_mountsSendOnlyUnderTheForwardFlag() throws {
        let corps = try XCTUnwrap(bloc(de: "private var forwardButton: some View {", dans: try sidebarSource()))
        let drapeau = try XCTUnwrap(corps.range(of: "if railPlan.showsForward {"),
                                    "« Envoyer » doit se monter sous `railPlan.showsForward`.")
        let bouton = try XCTUnwrap(corps.range(of: "\"paperplane.fill\""))
        XCTAssertLessThan(drapeau.lowerBound, bouton.lowerBound)
    }

    /// **Garde d'aveuglement.** Si `sidebarContent` est renommée ou déplacée, le
    /// témoin ci-dessus tomberait sur un `XCTFail` explicite plutôt que de
    /// passer au vert sur une chaîne absente. Celui-ci le dit tout court : le
    /// rail, ses huit boutons et le contrôle d'enregistrement pèsent ensemble
    /// autant que l'ancien corps unique.
    func test_laGardeMesureBienLeRailEtPasLeVide() throws {
        let source = try sidebarSource()
        let rail = try XCTUnwrap(bloc(de: "private func sidebarContent(spacing: CGFloat) -> some View {", dans: source),
                                 "Le corps de `sidebarContent` doit être trouvable.")
        XCTAssertTrue(rail.contains("StoryExportRailControl("), "Le rail monte le contrôle d'enregistrement.")
        let total = Self.buttons.reduce(rail.count) { somme, bouton in
            somme + (bloc(de: "private var \(bouton.name): some View {", dans: source)?.count ?? 0)
        }
        XCTAssertGreaterThan(total, 2_000,
                             "Un rail minuscule signale une extraction : repointer la garde.")
    }

    private func bloc(de declaration: String, dans source: String) -> String? {
        guard let debut = source.range(of: declaration) else {
            return nil
        }
        var profondeur = 0
        var resultat = ""
        for caractere in source[debut.lowerBound...] {
            resultat.append(caractere)
            if caractere == "{" { profondeur += 1 }
            if caractere == "}" {
                profondeur -= 1
                if profondeur == 0 { return resultat }
            }
        }
        return nil
    }
}
