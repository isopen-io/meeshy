import SwiftUI
import MeeshyUI

// MARK: - Le repli d'un espace commentaire (#9122)
//
// dans TOUT espace commentaire, la barre affiche
// ⌄ par défaut ; le toucher la replie en une icône de commentaire (brouillon
// conservé) ; toucher l'icône la rouvre. Le lecteur de story le fait déjà
// (#8431, #8642) ; les commentaires du fil et du détail d'un post montent ce
// modificateur, sous la MÊME loi (`StoryComposerFold`).

private struct ComposerFoldControlKey: EnvironmentKey {
    static let defaultValue: ComposerFoldControl? = nil
}

extension EnvironmentValues {
    /// Le ⌄ qu'un hôte confie à la barre sans passer par son initialiseur.
    var composerFoldControl: ComposerFoldControl? {
        get { self[ComposerFoldControlKey.self] }
        set { self[ComposerFoldControlKey.self] = newValue }
    }
}

extension View {
    /// Rend la barre de commentaire repliable. Une réponse en cours la rouvre :
    /// sa bannière « Réponse à X » vit dedans.
    func foldableComment(isReplying: Bool) -> some View {
        modifier(CommentComposerFoldModifier(isReplying: isReplying))
    }

    /// Rend la barre d'une CONVERSATION repliable (#9955) — le MÊME repli que la
    /// story et les commentaires. Le ⌄ s'efface pendant qu'on écrit ou enregistre,
    /// une saisie qui commence rouvre la barre ; une réponse en cours survit au
    /// repli. Le repli se RETIENT par conversation (`memoryKey`, #16341).
    func foldableConversationComposer(isComposing: Bool, memoryKey: String? = nil) -> some View {
        modifier(CommentComposerFoldModifier(
            isReplying: false, isComposing: isComposing, wording: .conversation,
            foldSurvivesPanel: ConversationComposerFold.foldSurvivesPanel, memoryKey: memoryKey, memory: memoryKey == nil ? nil : ConversationComposerFoldMemory.shared))
    }
}

/// **Quand la barre d'une conversation offre son ⌄** (#9955) : la loi de la
/// story (#8431, #9122 — déplié ⇒ ⌄), moins les instants où l'on compose.
nonisolated enum ConversationComposerFold {
    static func isComposing(isFocused: Bool, isRecording: Bool) -> Bool {
        isFocused || isRecording
    }

    /// Ouvrir le panneau d'ajout, c'est composer : son ⌄ ne lui survit pas
    /// (écran 10 de la barre, `vues/Panneau.png` ; décision 19).
    static let foldSurvivesPanel = false

    /// En écrivant aussi : le glissé vers le bas réduit la barre focalisée (#24354, D1) — plus aucun ⌄ ne
    /// s'affiche au repos, le repli ne gêne donc pas la frappe.
    static func offersFoldButton(presentation: StoryComposerFold.Presentation) -> Bool {
        StoryComposerFold.offersFoldButton(presentation: presentation)
    }

    /// Une saisie qui commence sur une barre repliée la rouvre.
    static func reopens(userFolded: Bool, isComposing: Bool) -> Bool {
        userFolded && isComposing
    }
}

/// Les deux libellés VoiceOver d'un repli : ceux d'un espace commentaire, ou
/// ceux de la barre d'une conversation (#9955).
struct ComposerFoldWording {
    let fold: String
    let unfold: String

    static var comment: ComposerFoldWording {
        ComposerFoldWording(
            fold: String(localized: "story.composer.fold",
                         defaultValue: "Masquer la zone de commentaire", bundle: .main),
            unfold: String(localized: "story.composer.unfold",
                           defaultValue: "Afficher la zone de commentaire", bundle: .main))
    }

    static var conversation: ComposerFoldWording {
        ComposerFoldWording(
            fold: String(localized: "conversation.composer.fold",
                         defaultValue: "Réduire la barre de message", bundle: .main),
            unfold: String(localized: "conversation.composer.unfold",
                           defaultValue: "Afficher la barre de message", bundle: .main))
    }
}

/// **Replié, la barre reste MONTÉE** — à hauteur nulle et invisible : le texte,
/// les pièces jointes et la prise vocale vivent dans ses `@State` et dans
/// l'hôte. La démonter jetterait le brouillon.
struct CommentComposerFoldModifier: ViewModifier {
    let isReplying: Bool
    /// On écrit ou on enregistre : une barre repliée se rouvre (#9955). Toujours
    /// `false` dans un espace commentaire.
    var isComposing: Bool = false
    var wording: ComposerFoldWording = .comment
    /// Un espace commentaire garde son ⌄ panneau ouvert ; la conversation, non.
    var foldSurvivesPanel = true
    var onFold: (() -> Void)? = nil
    var memoryKey: String? = nil
    var memory: ConversationComposerFoldMemoryProviding? = nil
    @State private var userFolded = false
    @State private var pending = false

    func body(content: Content) -> some View {
        let isFolded = StoryComposerFold.presentation(userFolded: userFolded, isReplying: isReplying) == .folded
        VStack(spacing: 0) {
            if isFolded {
                unfoldButton
                    .padding(.vertical, MeeshySpacing.sm)
                    .meeshyPopTransition(scale: 0.6)
            }
            content
                .environment(\.composerFoldControl, foldControl(isFolded: isFolded))
                .frame(height: isFolded ? 0 : nil, alignment: .top)
                // AUCUNE découpe (#10802) : un `.clipped()` ici range le champ
                // dans un conteneur UIKit que SwiftUI recrée pendant la montée
                // du clavier sur iPad, et le champ, déplacé hors fenêtre, perd
                // le clavier ~0,5 s après le toucher. Replié, l'opacité nulle
                // suffit à cacher ce qui dépasse de la hauteur nulle.
                .opacity(isFolded ? 0 : 1)
                .allowsHitTesting(!isFolded)
                .accessibilityHidden(isFolded)
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.82), value: isFolded)
        .onPreferenceChange(ComposerPendingContentKey.self) { pending = $0 }
        .adaptiveOnChange(of: isComposing) { _, composing in
            guard ConversationComposerFold.reopens(userFolded: userFolded, isComposing: composing) else { return }
            setFolded(false)
        }
        .adaptiveOnChange(of: memoryKey, initial: true) { _, key in
            guard let key, let memory else { return }
            userFolded = memory.isFolded(conversationId: key)
        }
    }

    private func setFolded(_ folded: Bool) {
        withAnimation(.spring(response: 0.32, dampingFraction: 0.82)) { userFolded = folded }
        if let memoryKey { memory?.remember(folded: folded, conversationId: memoryKey) }
    }

    private func foldControl(isFolded: Bool) -> ComposerFoldControl? {
        guard ConversationComposerFold.offersFoldButton(presentation: isFolded ? .folded : .expanded) else { return nil }
        return ComposerFoldControl(
            symbol: StoryComposerFold.foldSymbol,
            label: wording.fold,
            survivesPanel: foldSurvivesPanel,
            action: fold)
    }

    private func fold() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        HapticFeedback.light()
        onFold?()
        setFolded(true)
    }

    private func unfold() {
        HapticFeedback.light()
        setFolded(false)
    }

    private var unfoldButton: some View {
        Button(action: unfold) {
            Image(systemName: StoryComposerFold.unfoldSymbol)
                .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(.primary)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .adaptiveLiquidGlass(in: Circle(), interactive: true)
                .overlay(alignment: .topTrailing) { if pending { ComposerPendingDot() } }
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .accessibilityLabel(wording.unfold)
        .accessibilityValue(pending ? ComposerPendingDot.label : "")
    }
}

/// Le point violet de la barre réduite (D3) : un contenu attend d'être envoyé.
struct ComposerPendingDot: View {
    static let side: CGFloat = 10

    static var label: String {
        String(localized: "composer.pending", defaultValue: "Message en attente", bundle: .main)
    }

    var body: some View {
        Circle()
            .fill(MeeshyColors.indigo500)
            .frame(width: Self.side, height: Self.side)
            .overlay(Circle().stroke(Color(uiColor: .systemBackground), lineWidth: 1.5))
            .accessibilityHidden(true)
            .transition(.scale.combined(with: .opacity))
    }
}
