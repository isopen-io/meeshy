import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La sélection du champ (#7849, #25078)

/// La sélection du champ, lue à partir d'iOS 18 (`TextField(text:selection:axis:)`)
/// pour poser le curseur et insérer au bon endroit. La mise en forme, elle, passe
/// par le menu système de la sélection (`ComposerSelectionMenu`, #25078), sur
/// iOS 16+. `TextSelection` n'existant pas avant iOS 18, elle est rangée dans un
/// `Any?` (`formatSelectionStorage`) : une propriété stockée ne peut pas être
/// marquée `@available`.
extension UniversalComposerBar {

    @available(iOS 18.0, *)
    var formatSelection: Binding<TextSelection?> {
        Binding(
            get: { formatSelectionStorage as? TextSelection },
            set: { formatSelectionStorage = $0 }
        )
    }

    /// Le champ, avec la sélection quand le système la donne.
    @ViewBuilder
    var composerTextFieldBase: some View {
        if #available(iOS 18.0, *) {
            TextField("", text: typedText, selection: formatSelection, axis: .vertical)
        } else {
            TextField("", text: $text, axis: .vertical)
        }
    }

    /// **Ce qu'on colle part toujours** (#9037) : l'objet collé devient pièce
    /// jointe, un texte trop long un `.txt`. Seulement chez un hôte qui reçoit
    /// les pièces (`onIngest`) — sinon le collage reste celui du système.
    @ViewBuilder var composerPasteInterceptor: some View {
        if let ingest = pasteSink?.ingest ?? onIngest {
            ComposerPasteInterceptor(limit: pasteLimit, onIngest: ingest, onTextPasted: pasteSink?.textAccepted ?? {})
        }
    }

    /// La limite du mode, sinon celle d'un message (`MessageLimits`, 2000 comme `@meeshy/shared`).
    var pasteLimit: Int { resolvedMaxLength ?? MessageLimits.maxMessageLength }

    /// Ce que le champ écrit arrive avec la sélection qu'il vient de poser.
    var typedText: Binding<String> {
        Binding(
            get: { text },
            set: { typed in
                selectionText = typed
                text = typed
            }
        )
    }

    /// **Un texte écrit par programme pose le curseur à SA fin** (#8791).
    ///
    /// La sélection désigne des positions du texte pour lequel elle a été
    /// posée. Une mention validée, un emoji ajouté, un brouillon rechargé
    /// écrivent un AUTRE texte : la garder replaçait le curseur à l'ancienne
    /// position — après `@al`, au milieu de `@alice`.
    func caretFollowsWrite(_ written: String) {
        guard #available(iOS 18.0, *), written != selectionText else { return }
        selectionText = written
        formatSelectionStorage = TextSelection(insertionPoint: written.endIndex)
    }

    var fieldCaret: (start: Int, end: Int)? { ComposerCaretInsertion.caret(in: text, selection: formatSelectionStorage, selectedText: selectionText) }

    /// Un emoji de la bande, ou un saut de ligne, s'insère au curseur ou remplace la sélection (#22483).
    func insertAtCaret(_ inserted: String) {
        let result = ComposerCaretInsertion.insert(inserted, into: text, replacing: fieldCaret)
        (text, selectionText) = (result.text, result.text)
        formatSelectionStorage = ComposerCaretInsertion.selection(at: result.caret, in: result.text)
    }
}
