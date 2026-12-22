import XCTest
@testable import Meeshy

/// **La touche RETOUR envoie — mais pas un collage** (directive porteur
/// 2026-09-05).
///
/// Ces témoins gardent la seconde condition de la règle, celle qui n'est pas
/// évidente : un texte qui se termine par un saut de ligne n'est pas
/// nécessairement un appui sur Retour. Sans elle, coller un extrait d'e-mail
/// enverrait le message — et un envoi non demandé ne se reprend pas.
final class ComposerReturnKeyTests: XCTestCase {

    /// Ce qui part si `previous` est devenu `current` ; `nil` : rien ne part.
    private func sent(_ previous: String, _ current: String, literalNewline: Bool = false) -> String? {
        ComposerReturnKey.textToSend(previous: previous, current: current, literalNewline: literalNewline)
    }

    // MARK: - Ce qui ENVOIE

    /// Le cas nominal : un doigt sur Retour, au bout d'un mot. Le saut de ligne
    /// ne part PAS avec le message : il est l'appui, pas le contenu.
    func test_unSautDeLigneTape_envoieLeTexteSansLui() {
        XCTAssertEqual(sent("Salut", "Salut\n"), "Salut")
    }

    /// Sur un texte VIDE aussi — la règle ne juge pas s'il y a quelque chose à
    /// envoyer, c'est `handleSend` qui le fait. Deux gardes du même fait
    /// divergeraient : celle-ci répond « est-ce un appui sur Retour ? », l'autre
    /// « y a-t-il de quoi partir ? ».
    func test_unSautDeLigneSurUnTexteVide_estQuandMemeUnAppui() {
        XCTAssertEqual(sent("", "\n"), "")
    }

    /// Un texte qui contient DÉJÀ des sauts de ligne : ceux de l'auteur partent
    /// avec lui, seul celui de l'appui est retiré.
    func test_unSecondSautDeLigne_envoieEtGardeCeuxDeLAuteur() {
        XCTAssertEqual(sent("a\nb", "a\nb\n"), "a\nb")
        XCTAssertEqual(sent("a\n", "a\n\n"), "a\n")
    }

    /// Le clavier corrige le dernier mot en même temps qu'il insère le saut : c'est toujours un appui.
    func test_unMotCorrigeParLeClavier_envoieLeMotCorrige() {
        XCTAssertEqual(sent("teh", "the\n"), "the")
    }

    // MARK: - Ce qui N'ENVOIE PAS

    /// **LE témoin du lot.** Un collage multi-lignes se terminant par un retour
    /// — un extrait d'e-mail, une note — a la même TERMINAISON qu'une frappe et
    /// une tout autre intention.
    ///
    /// > La direction de l'erreur est choisie : dans le doute, on NE PART PAS.
    /// > Rater un envoi coûte une touche ; envoyer par erreur coûte un message
    /// > que le destinataire a déjà vu passer.
    func test_unCollageMultiLignes_nEnvoiePas() {
        XCTAssertNil(sent("", "Bonjour,\n\nVoici le devis.\n"))
    }

    /// Un collage qui s'ajoute à un texte existant — même règle, autre point de
    /// départ. Le témoin existe parce que le premier ne l'aurait pas attrapé :
    /// il part d'un champ vide, où la longueur précédente est zéro.
    func test_unCollageApresUnTexte_nEnvoiePas() {
        XCTAssertNil(sent("Note : ", "Note : deux lignes\ncollées\n"))
    }

    /// Une frappe ordinaire ne se termine pas par un saut de ligne.
    func test_uneFrappeOrdinaire_nEnvoiePas() {
        XCTAssertNil(sent("Salu", "Salut"))
    }

    /// **Une SUPPRESSION ne peut pas envoyer**, même si ce qui reste finit par
    /// un saut de ligne. Sans la comparaison de longueurs, effacer le dernier
    /// mot d'un texte multi-lignes aurait envoyé le message.
    func test_uneSuppression_nEnvoiePas() {
        XCTAssertNil(sent("a\nbc", "a\n"))
    }

    /// Un texte INCHANGÉ ne déclenche rien — le rappel de changement peut être
    /// rejoué par une passe de rendu sans que le texte ait bougé.
    func test_unTexteInchange_nEnvoiePas() {
        XCTAssertNil(sent("a\n", "a\n"))
    }

    // MARK: - Au milieu d'un texte (#25938)

    /// Il reste du texte après le curseur : Retour va à la ligne, rien ne part.
    func test_textToSend_withWordsAfterTheCaret_breaksTheLine() {
        XCTAssertNil(sent("Salut toi", "Salut\n toi"))
        XCTAssertNil(sent("Salut", "\nSalut"))
        XCTAssertNil(sent("a\nb", "a\n\nb"))
    }

    /// C'est le saut TAPÉ qui décide, pas le dernier du texte : un message qui finit déjà par une ligne vide
    /// se coupe au milieu sans partir.
    func test_textToSend_midTextInADraftEndingWithANewline_breaksTheLine() {
        XCTAssertNil(sent("Salut toi\n", "Salut\n toi\n"))
        XCTAssertNil(sent("un\ndeux\n", "un\n\ndeux\n"))
    }

    /// Des blancs seuls après le curseur ne retiennent pas l'envoi, et restent à l'auteur.
    func test_textToSend_withOnlyBlanksAfterTheCaret_sends() {
        XCTAssertEqual(sent("Salut  ", "Salut\n  "), "Salut  ")
        XCTAssertEqual(sent("Salut \n\t", "Salut\n \n\t"), "Salut \n\t")
    }

    /// Une espace tapée après un saut de ligne voulu n'est pas un appui sur Retour.
    func test_textToSend_aSpaceTypedAroundANewline_neverSends() {
        XCTAssertNil(sent("Salut\n", "Salut\n "))
        XCTAssertNil(sent("Salut\n", "Salut \n"))
    }

    /// Quand le système annonce l'envoi lui-même, la même règle décide depuis le curseur.
    func test_sendsFromCaret_onlyWhenNoWordsFollow() {
        XCTAssertFalse(ComposerReturnKey.sendsFromCaret(in: "Salut toi", caret: (start: 5, end: 5)))
        XCTAssertTrue(ComposerReturnKey.sendsFromCaret(in: "Salut  ", caret: (start: 5, end: 5)))
        XCTAssertTrue(ComposerReturnKey.sendsFromCaret(in: "Salut", caret: nil))
    }

    /// Devant du texte, le système a annoncé l'envoi AU LIEU d'insérer : le champ insère lui-même, sinon Retour ne
    /// ferait rien.
    func test_anAnnouncedSubmit_beforeWords_insertsTheNewlineItself() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertTrue(bar.contains(".onSubmit { if returnSends { handleSend() } else { insertAtCaret(\"\\n\")"))
    }

    // MARK: - Clavier MATÉRIEL (iPad) : Maj+Retour passe à la ligne, Cmd+Retour envoie

    /// Un clavier matériel remonte ses touches (iOS 17+, `onKeyPress`) : Maj+Retour ou Option+Retour y insère un saut
    /// de ligne VOULU — il ne doit jamais envoyer. Avant, il envoyait le message, sans retour possible.
    func test_aLiteralNewline_fromAModifiedReturn_neverSends() {
        XCTAssertNil(sent("Salut", "Salut\n", literalNewline: true))
        XCTAssertEqual(sent("Salut", "Salut\n", literalNewline: false), "Salut")
    }

    func test_theModifiersThatMeanANewLine() {
        XCTAssertTrue(ComposerReturnKey.isLiteralNewline(shift: true, option: false))
        XCTAssertTrue(ComposerReturnKey.isLiteralNewline(shift: false, option: true))
        XCTAssertFalse(ComposerReturnKey.isLiteralNewline(shift: false, option: false))
    }

    /// Au-delà de sept mots, Retour passe à la ligne : sans Cmd+Retour, un message long ne s'envoyait pas au clavier.
    func test_commandReturn_sendsFromTheKeyboard_whateverTheLength() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertFalse(bar.contains(".keyboardShortcut(.return, modifiers: .command)"))
        XCTAssertFalse(bar.contains("Button(\"\")"))
        XCTAssertTrue(bar.contains("PublishesComposerSend(send: handleSend)"))
        XCTAssertTrue(bar.contains("let literal = literalNewlinePending") && bar.contains("literalNewline: literal)"))
    }
}
