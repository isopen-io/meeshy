import SwiftUI
import MeeshySDK
import MeeshyUI

extension ComposerObjectEditorView {
    // MARK: - Toutes les options, empilées

    /// **Rendre l'écran à la scène** — dans cet ORDRE, et il compte.
    ///
    /// Le clavier part d'abord : c'est lui qui occupe le plus de place, et le
    /// voir descendre pendant que le panneau se replie donne au geste un seul
    /// mouvement plutôt que deux. L'inverse — replier puis lâcher le clavier —
    /// fait sauter la scène deux fois.
    ///
    /// La dismission passe par le responder GLOBAL parce que le champ n'est pas
    /// à nous : le texte s'édite EN LIGNE dans le canvas UIKit, et l'éditeur
    /// n'en tient que l'identifiant. `exitTextEditingMode()` ferait plus que
    /// demandé — il sortirait de l'édition, alors que le geste ne demande que
    /// de la place.
    func yieldScreenToScene() {
        yieldKeyboard()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            panel = ComposerObjectEditorRail.panelState(explicitlyCollapsed: true)
        }
    }

    /// **Rendre le clavier, sans rien décider d'autre.** Le champ n'est pas à
    /// nous — le texte s'édite EN LIGNE dans le canvas UIKit — donc la
    /// dismission passe par le responder GLOBAL. Deux appelants :
    /// le geste qui rend l'écran à la scène, et le choix d'un outil.
    func yieldKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder),
                                        to: nil, from: nil, for: nil)
    }

    /// **Le panneau bas — UNE boîte, quelle que soit la famille qu'elle montre**
    ///
    /// ## Ce que la boîte mesure
    ///
    /// La boîte se DIMENSIONNE sur une préférence que son contenu publie. Une
    /// branche qui monterait la boîte et lirait la préférence sans la publier
    /// ferait rendre à `height(content:cap:)` son PLANCHER, **1 point**, et les
    /// options se peindraient sous le bord de l'écran : section « Décrire »
    /// ouverte, son titre tomberait à y=839 et son champ de saisie à **y=884 sur
    /// un écran de 874 points**. L'arbre d'accessibilité le décrirait ; aucun
    /// doigt ne pourrait l'atteindre.
    ///
    /// Les trois autres outils du média — filtre, rognage, actions — vivent
    /// sous la même règle. « Décrire » rendrait le défaut VISIBLE en étant le
    /// premier de la famille à porter un champ de SAISIE, donc le premier dont
    /// l'inaccessibilité se constate au doigt plutôt qu'à l'œil.
    ///
    /// > **Deux branches qui montent la même boîte en partagent la TAILLE, pas
    /// > la MESURE** — celle-ci se recopie, donc elle s'oublie. Une boîte qui
    /// > mesure ce qu'on lui DONNE ferme la question pour la troisième famille
    /// > comme pour les deux premières.
    @ViewBuilder
    var options: some View {
        VStack(spacing: 0) {
            mentionStrip
            toolOptions
        }
    }

    @ViewBuilder
    private var toolOptions: some View {
        if !optionsAreCollapsed, family == .media {
            optionsBand(scrollDisabled: false) { mediaOptions }
        } else if !optionsAreCollapsed, family == .audio {
            // **La puce de son a une zone basse.** Elle n'a ni `mediaObject`, ni
            // binding de texte : les deux autres branches la laisseraient tomber et
            // l'écran s'ouvrirait sur un bas VIDE. Son rognage vit ici et non dans la
            // bande `timeline` du bas de scène — sans cette branche, la capacité
            // serait perdue.
            optionsBand(scrollDisabled: false) { audioOptions }
        } else if !optionsAreCollapsed, let binding = viewModel.textObjectBinding(for: objectId) {
            optionsBand(scrollDisabled: planHoldsGesture) { textOptions(binding) }
        }
    }

    /// **Le bas prend ce qu'il LUI faut, jamais tout ce qui reste.**
    ///
    /// Un `ScrollView` est glouton : posé en `maxHeight: .infinity`, il
    /// réclamerait toute la hauteur libre et laisserait une bande VIDE de ≈ 250 pt
    /// sous la grille des polices — mesurée au simulateur —, pendant que la
    /// carte 9:16 resterait à 247 pt là où sa largeur lui en permet 594.
    ///
    /// **`maxHeight:` seul ne suffit pas**, et c'est la vraie cause :
    /// le `ScrollView` prend les 260 points qu'on l'autorise à prendre même
    /// quand son contenu en occupe 168, et le contenu se cale en HAUT de la
    /// boîte. Les quatre-vingt-douze points restants n'appartenaient à personne
    /// et ressemblaient à une marge voulue. L'ancrage au bord (`safeAreaInset`)
    /// déplace la BOÎTE sans rien changer à ce qu'elle contient : les deux
    /// réglages sont nécessaires, aucun ne suffit seul.
    ///
    /// La mesure se prend en FOND et non en overlay — un `GeometryReader` posé
    /// en overlay imposerait sa propre taille au contenu qu'il mesure — et elle
    /// est bornée par le bas à 1 : une hauteur nulle à la première passe ferait
    /// disparaître le panneau une frame, ce qui se voit comme un clignotement à
    /// chaque ouverture d'outil.
    private func optionsBand<Content: View>(
        scrollDisabled: Bool,
        @ViewBuilder content: () -> Content
    ) -> some View {
        ScrollView {
            content()
                .background {
                    GeometryReader { geo in
                        Color.clear.preference(
                            key: ComposerObjectEditorOptionsHeightKey.self,
                            value: geo.size.height)
                    }
                }
        }
        .frame(height: ComposerObjectEditorOptions.height(
            content: optionsContentHeight,
            cap: ComposerObjectEditorRail.optionsMaxHeight))
        .onPreferenceChange(ComposerObjectEditorOptionsHeightKey.self) {
            optionsContentHeight = $0
        }
        .scrollDisabled(scrollDisabled)
        // **La plaque de VERRE du bas** : en bas une plaque de verre dans laquelle
        // apparaissent les options des différents outils d'édition, le tout en
        // adaptive glass.
        .padding(.vertical, MeeshySpacing.smPlus)
        .modifier(ComposerScenePlate(cornerRadius: MeeshyRadius.xlPlus, tint: plateauTint.opacity(0.55)))
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.bottom, MeeshySpacing.xs)
    }

    /// Les options d'un objet TEXTE, dans l'ordre que la rangée du SDK a fixé —
    /// le même que les bulles du rail, pour que passer de l'un à l'autre ne
    /// demande pas de réapprendre.
    @ViewBuilder
    private func textOptions(_ binding: Binding<StoryTextObject>) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            // **POLICE n'est pas un cas particulier** : les éléments Effets et Polices
            // sont alignés correctement, et tout entre bien dans le viewport.
            //
            // Servie par une bande de spécimens — le spécimen `2e`, le vrai texte sur
            // son vrai fond —, une bande HORIZONTALE à deux rangs verrait ses dix-huit
            // vignettes s'étendre de x=16 à **x=512 sur un écran de 402 points** : neuf
            // polices sur dix-huit hors du champ, atteignables par un défilement latéral
            // que rien n'annonce, à l'endroit exact où les sept autres outils
            // s'enroulent proprement.
            //
            // > Le spécimen sur le VRAI texte est plus riche qu'un « Aa », et
            // > c'est ce qui l'a fait garder. Mais une richesse qu'on ne peut
            // > pas PARCOURIR ne se compare pas : le choix d'une police se
            // > fait en balayant les dix-huit du regard, pas en en révélant
            // > neuf au doigt.
            //
            // La grille rend le « Aa » dans l'encre CHOISIE et sous l'effet
            // COURANT (`styleGridCell`) — donc elle montre bien ce que la
            // police donnera, sur la seule chose que la vignette ne peut pas
            // porter : la longueur du texte réel.
            ForEach(TextEditTool.all, id: \.self) { tool in
                section(ComposerObjectEditorCopy.tool(tool), .tool(tool)) {
                    // **L'écran plein demande la GRILLE.**
                    // Les deux hôtes SDK gardent la rangée : au-dessus
                    // du clavier et dans la zone basse de la scène, la
                    // hauteur d'une grille n'existe pas.
                    TextEditToolOptions(tool: tool,
                                        textObject: binding,
                                        layout: .grid)
                }
            }
            timingSection
            planSection
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, 28)
    }

    // Pas de `styleSection` : elle monterait une bande de spécimens pour la
    // seule POLICE, et c'est ce cas particulier qui laisserait neuf polices hors
    // du champ.


    // MARK: - D'où à où, et le plan 2D

    /// **Les MÊMES contrôles que l'édition en place** : extraits dans
    /// `ComposerObjectTimingControls.swift`, ils servent cet écran et le
    /// panneau qui s'ouvre à droite de la scène — deux copies divergeraient au
    /// premier réglage.
    private var timingSection: some View {
        section(ComposerObjectEditorCopy.timing, .timing) {
            ComposerObjectTimingControls(viewModel: viewModel, objectId: objectId)
        }
    }

    private var planSection: some View {
        section(ComposerObjectEditorCopy.plan, .plan) {
            ComposerObjectPlanControls(viewModel: viewModel,
                                       objectId: objectId,
                                       onSelectObject: { openEditor($0) },
                                       holdsGesture: $planHoldsGesture)
        }
    }

    // MARK: - Le gabarit d'une section

    /// **Ce que le BAS montre — l'outil sélectionné, et lui seul.**
    ///
    /// Un `DisclosureGroup` porterait le titre ET la bascule, et ouvrir la
    /// dernière section pousserait la scène hors de l'écran. Le rail porte la
    /// bascule ; il ne reste ici que le titre et le contenu.
    ///
    /// Chaque appelant passe son `content()` ; ce qui compte est QUI décide de
    /// l'afficher.
    @ViewBuilder
    // `internal` : la branche MÉDIA vit dans
    // `ComposerObjectEditorView+Media.swift` — le fichier dépasserait 1000
    // lignes, seuil au-delà duquel un découpage se justifie sans se discuter.
    func section<Content: View>(_ titre: String,
                                        _ id: ComposerObjectEditorSection,
                                        @ViewBuilder content: () -> Content) -> some View {
        if ComposerObjectEditorRail.isSelected(id, selected: selectedTool) {
            // **Aucune légende visible** (« enlève les captions partout ») : le
            // bouton allumé du rail dit
            // déjà quel outil est ouvert. Le titre reste celui que VoiceOver
            // annonce pour le groupe (dimension 5).
            VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
                content()
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(titre)
        }
    }

    func openEditor(_ id: String) {
        viewModel.exitTextEditingMode()
        viewModel.enterTextEditingMode(textId: id)
        onSelectObject(id)
    }
}
