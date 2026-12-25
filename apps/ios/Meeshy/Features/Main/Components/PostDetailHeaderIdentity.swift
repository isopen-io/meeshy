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
/// 2. « Voir en français » ou « Voir l'original » (#26315), quand il y a quelque
///    chose à en dire ; l'appui long ouvre la feuille de traduction.
///
/// La seconde ligne s'efface quand l'en-tête se replie : la barre repliée n'a
/// la hauteur que d'une ligne.
struct PostDetailHeaderIdentity<LanguageLine: View>: View {
    let author: String
    let age: String?
    let isPending: Bool
    let showsLanguageLine: Bool
    let collapse: CGFloat
    let textColor: Color
    let mutedColor: Color
    let onAuthor: () -> Void
    let onAge: () -> Void
    @ViewBuilder let languageLine: () -> LanguageLine

    var body: some View {
        VStack(spacing: 0) {
            authorLine
            if showsLanguageLine {
                languageLine()
                    .opacity(Double(1 - collapse))
                    .frame(height: 30 * (1 - collapse), alignment: .top)
                    .clipped()
                    .allowsHitTesting(collapse < 0.5)
                    .accessibilityHidden(collapse >= 0.5)
            }
        }
        .frame(maxWidth: .infinity)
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
                MetaSeparator().font(.caption).foregroundStyle(mutedColor)
                PendingSendClock(color: mutedColor)
            } else if let age {
                MetaSeparator().font(.caption).foregroundStyle(mutedColor)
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
}
