import SwiftUI
import MeeshySDK
import MeeshyUI

/// #16979 — Effets, filtres et cadres : UNE famille d'outils. L'hôte se pose au-dessus des deux
/// modes et garde son identité quand on passe de l'un à l'autre : il dit à chacun la rangée de
/// genres de la loi pure, et retient le genre d'Effets demandé depuis le Montage (« Couleur »
/// touché au Montage ouvre Effets sur Couleur, pas sur Visage).
struct CallEffectsFamilyHost<Effects: View, Montage: View>: View {
    let mode: CallScreenMode
    let offersEffects: Bool
    let offersFrames: Bool
    @ViewBuilder let effects: (CallEffectsFamily) -> Effects
    @ViewBuilder let montage: (CallEffectsFamily) -> Montage

    @State private var entry: CallEffectsCategory = .face

    var body: some View {
        let family = CallEffectsFamily(
            genres: CallEffectsGenreRule.row(offersEffects: offersEffects || mode == .effects, offersFrames: offersFrames || mode == .montage),
            entry: entry,
            request: { entry = $0 }
        )
        switch mode {
        case .effects: effects(family)
        case .montage: montage(family)
        }
    }
}

/// Ce que l'hôte de la famille dit à un mode : la rangée de genres, le genre d'Effets où entrer,
/// et de quoi demander un genre d'Effets avant d'y passer.
struct CallEffectsFamily {
    let genres: [CallEffectKind]
    let entry: CallEffectsCategory
    let request: (CallEffectsCategory) -> Void
}

/// #16979 · P8 · C1 — LA rangée de genres de la barre, la même en Effets et en Montage : Visage ·
/// Couleur · Cadres. Le genre dont le carrousel est ouvert est pressé ; au menu de base, aucun
/// (`selected` nul). Toucher un genre ouvre son carrousel, dans le mode qui le porte ; retoucher le
/// genre ouvert le referme (l'hôte en décide par `CallEffectsBarRule.afterGenre`). En grand texte,
/// la rangée défile, effacée en fondu à ses deux bords.
struct CallEffectsGenreChips: View {
    let genres: [CallEffectKind]
    let selected: CallEffectKind?
    let onSelect: (CallEffectKind) -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            row
            ScrollView(.horizontal, showsIndicators: false) { row }
                .mask { ScrollEdgeFadeMask(axis: .horizontal, start: true, end: true) }
        }
        .shadow(color: .black.opacity(MeeshyOpacity.strong), radius: 3)
        .accessibilityElement(children: .contain)
    }

    /// Candidat de `ViewThatFits`, mesuré sur le rendu asynchrone d'iOS 26 : les entrées se
    /// construisent ici, dans le `body`, et le `ForEach` ne fait que les relire (#9135, #9456).
    private var row: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            ForEach(genres.map { AsyncRenderRow(id: $0, content: entry($0)) }, content: asyncRenderRowContent)
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    private func entry(_ genre: CallEffectKind) -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            if genre != genres.first {
                Text(verbatim: "·")
                    .font(.footnote.weight(.semibold))
                    .foregroundColor(.white.opacity(MeeshyOpacity.strong))
                    .accessibilityHidden(true)
            }
            chip(genre)
        }
    }

    private func chip(_ genre: CallEffectKind) -> some View {
        let isSelected = genre == selected
        return Button {
            onSelect(genre)
        } label: {
            Text(CallModeCopy.genreName(genre))
                .font(.footnote.weight(.semibold))
                .foregroundColor(.white.opacity(isSelected ? 1 : 0.55))
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.sm)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
    }
}

/// #17927 — ce qui se pose au-dessus de la barre (carrousel, ambiances, option « Cadre », panneaux,
/// sous-titres) : tel quel quand la hauteur le permet, et sinon dans un défilement vertical. À
/// hauteur compacte (paysage téléphone), c'est ce contenu qui se resserre ou défile, jamais la barre,
/// que l'hôte pose à côté, hors de ce conteneur.
struct CallAboveBarOverflow<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            content()
            ScrollView(.vertical, showsIndicators: false) { content() }
        }
    }
}

/// P8 · P8b · C1 — la barre d'Effets, LA barre de la famille d'outils (Effets, filtres, cadres :
/// Effets et Montage la partagent, #16979) : UN verre d'une pièce (l'atome partagé de la pilule),
/// qui parle la langue du composer. En haut, la rangée de genres et son filet ; en bas, la rangée de
/// base ‹ · Réglages · (+) — le menu de base, auquel la barre revient après chaque choix (C1
/// généralisée, #18184). Réglages (ou la liste des effets appliqués) ouvert, la MÊME
/// barre perd sa rangée de puces, en fondu, et se resserre par morphisme sur ‹ · Réglages · (+) ;
/// le panneau vit au-dessus d'elle, dans son propre verre. Retoucher Réglages (disque blanc), ou ‹
/// (#17947), rend les puces par le chemin inverse ; un réglage continu laisse le panneau ouvert.
struct CallEffectsBar<Looks: View>: View {
    let mode: CallEffectsBarMode
    let layers: CallEffectLayers
    /// Ce que Réglages ouvre : la luminosité et le flou en Effets, « Chaque visage » au Montage.
    var settingsHint: String = CallModeCopy.settingsHint
    let onBack: () -> Void
    let onSettings: () -> Void
    let onAddLook: () -> Void
    let onShowApplied: () -> Void
    @ViewBuilder let looks: () -> Looks

    private static var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
    }

    var body: some View {
        AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing) {
            VStack(spacing: MeeshySpacing.sm) {
                if CallEffectsBarRule.showsLooks(mode) {
                    lookChips
                        .transition(.opacity)
                }
                baseRow
            }
            .padding(MeeshySpacing.sm)
        }
        .clipShape(Self.shape)
        .callControlsGlass(in: Self.shape)
        .accessibilityElement(children: .contain)
    }

    private var lookChips: some View {
        VStack(spacing: MeeshySpacing.sm) {
            looks()
            Rectangle()
                .fill(Color.white.opacity(MeeshyOpacity.light))
                .frame(height: 1)
                .accessibilityHidden(true)
        }
    }

    private var baseRow: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            CallPillButton(
                symbol: "chevron.backward",
                kind: .normal,
                label: CallEffectsBarRule.afterBack(from: mode) == nil ? CallModeCopy.backToCall : CallControlsCopy.closePanel,
                hint: CallEffectsBarRule.afterBack(from: mode) == nil ? CallModeCopy.backToCallHint : nil,
                diameter: Self.diameter,
                action: onBack
            )
            Spacer(minLength: 0)
            CallPillButton(
                symbol: "gearshape",
                kind: mode == .settings ? .active : .normal,
                label: CallModeCopy.settings,
                caption: CallModeCopy.settings,
                hint: settingsHint,
                toggleState: mode == .settings,
                diameter: Self.diameter,
                action: onSettings
            )
            Spacer(minLength: 0)
            CallEffectsAddButton(
                isFull: layers.isFull,
                hasLayers: !layers.isEmpty,
                onAdd: onAddLook,
                onShowApplied: onShowApplied
            )
        }
        .padding(.horizontal, MeeshySpacing.xs)
    }

    private static var diameter: CGFloat { 44 }
}

/// (+) · #16979 — un toucher ajoute un look d'un autre genre ; un APPUI LONG liste les effets
/// appliqués pour en annuler un. VoiceOver, qui ne voit pas l'appui long, a la même liste par une
/// action nommée. Pile pleine, (+) n'ajoute plus — il le dit à son étiquette, s'atténue — et garde
/// son appui long.
struct CallEffectsAddButton: View {
    let isFull: Bool
    let hasLayers: Bool
    let onAdd: () -> Void
    let onShowApplied: () -> Void

    /// L'appui long a déjà parlé : le relâchement qui le suit n'ajoute rien.
    /// Chaque doigt posé le réarme, même si le relâchement précédent est
    /// sorti du bouton sans le déclencher.
    @State private var longPressFired = false

    private static let fullOpacity = 0.5

    /// #25705 — un vrai `Button` : focus clavier, pointeur d'iPad, et le retour
    /// d'appui de ses voisins (`CallPressButtonStyle`, qui remonte aussi le doigt
    /// au chrome). L'appui long est simultané, à la durée des modes d'appel.
    var body: some View {
        Button(action: add) {
            CallPillButtonLabel(symbol: "plus", kind: .normal, caption: nil, diameter: MeeshyControlSize.tapTarget)
                .opacity(isFull ? Self.fullOpacity : 1)
        }
        .buttonStyle(CallPressButtonStyle())
        .simultaneousGesture(
            LongPressGesture(minimumDuration: CallModeGestureRule.longPressDuration, maximumDistance: 24)
                .onChanged { _ in longPressFired = false }
                .onEnded { _ in showApplied() }
        )
        .accessibilityLabel(isFull ? CallModeCopy.addLookFull : CallModeCopy.addLook)
        .accessibilityHint(isFull ? CallModeCopy.addLookFullHint : CallModeCopy.addLookHint)
        .accessibilityActions {
            if hasLayers {
                Button(CallEffectsCopy.appliedTitle, action: onShowApplied)
            }
        }
    }

    private func add() {
        guard !longPressFired else {
            longPressFired = false
            return
        }
        onAdd()
    }

    private func showApplied() {
        guard hasLayers else { return }
        longPressFired = true
        onShowApplied()
    }
}

/// P8b · C1 — le verre SÉPARÉ posé au-dessus de la barre, à la place de la bande de looks : celui
/// des réglages, celui de la liste des effets appliqués.
struct CallEffectsPanel<Content: View>: View {
    /// P8b.1 — le nom que VoiceOver donne au groupe : « Réglages de mon image » pour les réglages ;
    /// la liste des effets appliqués se nomme par son propre titre, visible dans le verre.
    var label = ""
    @ViewBuilder let content: () -> Content

    private static var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.mdPlus) {
            content()
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .callChromeGlass(in: Self.shape)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
        .padding(.horizontal, MeeshySpacing.lg)
    }
}

/// Appui long sur (+) · #16979 — les effets appliqués, de la couche du dessus à celle du dessous.
/// En annuler un retire cette couche seule ; l'hôte referme la liste et rend le menu de base.
struct CallEffectsAppliedPanel: View {
    let layers: CallEffectLayers
    let onRemove: (CallEffectKind) -> Void

    var body: some View {
        CallEffectsPanel {
            Text(CallEffectsCopy.appliedTitle)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.white)
                .accessibilityAddTraits(.isHeader)
            ForEach(layers.listed, id: \.kind) { layer in
                CallEffectsAppliedRow(layer: layer) { onRemove(layer.kind) }
            }
        }
    }
}

private struct CallEffectsAppliedRow: View {
    let layer: CallEffectLayer
    let onCancel: () -> Void

    @Environment(\.callChromeInteraction) private var reportInteraction

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: CallEffectsCopy.layerSymbol(layer.kind))
                .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: MeeshyControlSize.tapTarget)
                .accessibilityHidden(true)
            Text(CallEffectsCopy.layerTitle(layer))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
            Spacer(minLength: 0)
            // Dessiné à 32 pt, cible de 44 pt gardée par le kit (#25705).
            MeeshyGlassButton(
                systemImage: "xmark",
                label: CallEffectsCopy.cancelLayer(CallEffectsCopy.layerTitle(layer)),
                size: .s32,
                onPressChange: { reportInteraction?(.press($0)) },
                action: onCancel
            )
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .accessibilityElement(children: .contain)
    }
}
