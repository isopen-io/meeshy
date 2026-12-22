//
//  SettingsComponents.swift
//  MeeshyUI
//
//  Trame commune des écrans de réglages : carte groupée, ligne, en-tête de
//  section, bouton (i) et sa fiche en verre.
//
//  Ces composants vivent dans le SDK parce qu'ils sont des ATOMES : ils ne
//  prennent que des paramètres opaques (titre, icône, teinte hexadécimale,
//  contenu de fin) et n'encodent aucune règle produit. Ils remplacent des
//  helpers `settingsSection` / `settingsRow` qui étaient recopiés à
//  l'identique dans chaque écran de réglages de l'app — une refonte visuelle
//  s'y payait autant de fois qu'il y avait d'écrans.
//

import SwiftUI

// MARK: - Métriques

/// Constantes de la trame, et les deux valeurs qu'on en DÉRIVE.
///
/// Dériver plutôt que régler : le filet séparateur doit commencer au texte, pas
/// au bord de la carte. Le fixer à la main le désaligne à la première retouche
/// de la pastille d'icône.
public enum SettingsRowMetrics {
    public static let iconSize: CGFloat = 34
    public static let iconTextSpacing: CGFloat = 14
    public static let horizontalPadding: CGFloat = 16
    public static let verticalPadding: CGFloat = 15
    /// Cible tactile minimale (Apple HIG).
    public static let minimumHeight: CGFloat = MeeshyControlSize.tapTarget

    /// Décalage gauche du filet séparateur — aligné sur le titre.
    public static var separatorInset: CGFloat {
        horizontalPadding + iconSize + iconTextSpacing
    }

    /// « Titre, Valeur » — ou le titre seul quand il n'y a rien à annoncer.
    /// Une valeur vide produirait une virgule orpheline, que VoiceOver marque
    /// par une pause sur du vide.
    public static func accessibilityLabel(title: String, value: String?) -> String {
        guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return title
        }
        return "\(title), \(value)"
    }
}

// MARK: - En-tête de section

/// **L'en-tête de section des Réglages, en UN site** (#25634) : le glyphe et le
/// titre en capitales suivies, dans la teinte de la section. Le glyphe est
/// décoratif — VoiceOver n'entend que le titre, lu comme un en-tête. Les
/// écrans de l'app ne redessinent plus leur copie.
public struct SettingsSectionHeader: View {
    private let title: String
    private let icon: String
    private let tint: Color

    public init(title: String, icon: String, color: String) {
        self.init(title: title, icon: icon, tint: Color(hex: color))
    }

    public init(title: String, icon: String, tint: Color) {
        self.title = title
        self.icon = icon
        self.tint = tint
    }

    public var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Image(systemName: icon)
                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                .accessibilityHidden(true)
            Text(title.uppercased())
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold, design: .rounded))
                .tracking(1.1)
        }
        .foregroundStyle(tint)
        .padding(.leading, MeeshySpacing.sm)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Carte groupée

/// Conteneur d'un groupe de lignes.
///
/// Les filets sont posés EXPLICITEMENT par l'appelant, via `SettingsSeparator`,
/// plutôt que dérivés de la position des enfants. Intercaler automatiquement
/// suppose de savoir quel enfant est le dernier, ce que SwiftUI n'expose qu'à
/// travers `_VariadicView` — de la SPI, sans aucun précédent dans le dépôt. Le
/// filet explicite se lit dans le code, se grep, et ne peut pas apparaître sous
/// la dernière ligne (qui donnerait une carte visuellement coupée).
public struct SettingsCard<Content: View>: View {
    private let tint: String
    private let content: Content
    private var theme: ThemeManager { ThemeManager.shared }

    public init(tint: String, @ViewBuilder content: () -> Content) {
        self.tint = tint
        self.content = content()
    }

    public var body: some View {
        VStack(spacing: 0) { content }
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
                    .fill(theme.surfaceGradient(tint: tint))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
                            .stroke(theme.border(tint: tint), lineWidth: 1)
                    )
            )
    }
}

/// Filet entre deux lignes, aligné sur le titre — pas sur le bord de la carte.
/// Un filet pleine largeur redonne à la carte l'aspect « tableau » dense qu'on
/// cherche à quitter.
public struct SettingsSeparator: View {
    private let tint: String

    public init(tint: String) {
        self.tint = tint
    }

    public var body: some View {
        Rectangle()
            .fill(Color(hex: tint).opacity(MeeshyOpacity.light))
            .frame(height: 0.5)
            .padding(.leading, SettingsRowMetrics.separatorInset)
            .accessibilityHidden(true)
    }
}

// MARK: - Ligne

/// Une ligne de réglage : pastille d'icône teintée, titre, sous-titre
/// optionnel, note (i) optionnelle, contenu de fin libre (valeur, chevron,
/// interrupteur).
public struct SettingsRow<Trailing: View>: View {
    private let icon: String
    private let title: String
    private let subtitle: String?
    private let color: String
    /// L'épure (#17584) : la note dépliée SOUS la rangée, derrière un (i) dont le
    /// nom accessible est la question. `openNoteID` tient la note ouverte de
    /// l'écran (une seule à la fois).
    private let note: MeeshyInfoNote?
    private let openNoteID: Binding<String?>?
    private let trailing: Trailing

    private var theme: ThemeManager { ThemeManager.shared }

    public init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        color: String,
        note: MeeshyInfoNote? = nil,
        openNoteID: Binding<String?>? = nil,
        @ViewBuilder trailing: () -> Trailing
    ) {
        self.icon = icon
        self.title = title
        self.subtitle = subtitle
        self.color = color
        self.note = note
        self.openNoteID = openNoteID
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: SettingsRowMetrics.iconTextSpacing) {
            iconTile

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack(spacing: MeeshySpacing.xsPlus) {
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .medium))
                        .foregroundStyle(theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let note, let openNoteID {
                        MeeshyInfoNoteButton(
                            note: note,
                            isExpanded: openNoteID.wrappedValue == note.id,
                            tint: Color(hex: color).opacity(MeeshyOpacity.intense)
                        ) {
                            openNoteID.wrappedValue = MeeshyInfoNote.toggled(open: openNoteID.wrappedValue, tapped: note.id)
                        }
                    }
                }
                if let subtitle {
                    Text(subtitle)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .regular))
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let note, let openNoteID, openNoteID.wrappedValue == note.id {
                    Text(verbatim: note.text)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular))
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityHidden(true)
                }
            }

            Spacer(minLength: MeeshySpacing.sm)

            trailing
        }
        .padding(.horizontal, SettingsRowMetrics.horizontalPadding)
        .padding(.vertical, SettingsRowMetrics.verticalPadding)
        .frame(minHeight: SettingsRowMetrics.minimumHeight)
        .contentShape(Rectangle())
    }

    private var iconTile: some View {
        Image(systemName: icon)
            .font(MeeshyFont.relative(15, weight: .medium))
            .foregroundStyle(Color(hex: color))
            .frame(width: SettingsRowMetrics.iconSize, height: SettingsRowMetrics.iconSize)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                    .fill(Color(hex: color).opacity(MeeshyOpacity.light))
            )
            .accessibilityHidden(true)
    }
}
