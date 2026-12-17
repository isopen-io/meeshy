import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'auteur et la langue du détail d'un post, entre (x) et (⋯)** (#24315).
///
/// Deux lignes, et rien d'autre : le bloc auteur (avatar, décoration,
/// présence, humeur, cercle, portée, étincelles) et la marque « Traduit du … ·
/// Voir l'original » ont quitté la page pour que le média prenne leur hauteur.
///
/// 1. « Auteur · durée » : le nom ouvre le profil, la durée ouvre le profil
///    sur la publication. Une publication encore en envoi montre l'horloge à la
///    place de la durée, comme sur la carte (#14879).
/// 2. Les drapeaux des AUTRES langues disponibles (trois, puis « +N »), puis le
///    glyphe des traductions. Un drapeau REMPLACE le texte lu ; le glyphe et
///    « +N » ouvrent le panneau des traductions, d'où l'on en demande une autre.
///
/// La seconde ligne s'efface quand l'en-tête se replie : la barre repliée n'a
/// la hauteur que d'une ligne.
struct PostDetailHeaderIdentity: View {
    let author: String
    let age: String?
    let isPending: Bool
    let flags: (codes: [String], overflow: Int)
    let offersTranslations: Bool
    let collapse: CGFloat
    let textColor: Color
    let mutedColor: Color
    let onAuthor: () -> Void
    let onAge: () -> Void
    let onFlag: (String) -> Void
    let onTranslations: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            authorLine
            if showsLanguageLine {
                languageLine
                    .opacity(Double(1 - collapse))
                    .frame(height: 30 * (1 - collapse), alignment: .top)
                    .clipped()
                    .allowsHitTesting(collapse < 0.5)
                    .accessibilityHidden(collapse >= 0.5)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var showsLanguageLine: Bool {
        !flags.codes.isEmpty || offersTranslations
    }

    private var authorLine: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Button(action: onAuthor) {
                Text(author)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(textColor)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .buttonStyle(.plain)
            .layoutPriority(0)
            .accessibilityLabel(String(format: String(localized: "a11y.post.author_profile", defaultValue: "Profil de %@", bundle: .main), author))
            .accessibilityHint(String(localized: "a11y.post.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
            if isPending {
                Text("·").font(.caption).foregroundStyle(mutedColor).accessibilityHidden(true)
                PendingSendClock(color: mutedColor)
            } else if let age {
                Text("·").font(.caption).foregroundStyle(mutedColor).accessibilityHidden(true)
                Button(action: onAge) {
                    Text(age)
                        .font(.caption)
                        .foregroundStyle(mutedColor)
                        .lineLimit(1)
                        .fixedSize()
                }
                .buttonStyle(.plain)
                .layoutPriority(1)
                .accessibilityHint(String(localized: "a11y.post.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
            }
        }
        .frame(minHeight: 26)
        .contentShape(Rectangle())
    }

    private var languageLine: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            ForEach(flags.codes, id: \.self) { code in
                LanguageFlagChip(code: code, isActive: false, metrics: .overlay) { onFlag(code) }
            }
            if flags.overflow > 0 {
                Button(action: onTranslations) {
                    Text("+\(flags.overflow)")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(mutedColor)
                        .frame(minWidth: 32, minHeight: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "a11y.post.translations", defaultValue: "Traductions", bundle: .main))
            }
            if offersTranslations {
                TranslationsBadge(metrics: .overlay, action: onTranslations)
            }
        }
    }
}
