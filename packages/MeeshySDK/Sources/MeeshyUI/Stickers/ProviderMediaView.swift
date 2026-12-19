import SwiftUI
import MeeshySDK

/// **Un GIF ou un sticker de fournisseur (KLIPY), tel que le LECTEUR le voit (#23146).** Toujours à SES
/// proportions — celles que la référence porte —, donc la bulle ne saute pas quand le média arrive :
///
/// - en attente : une carte titrée, sans « indisponible » ;
/// - résolu : le rendu animé chargé depuis le CDN du fournisseur (première image sous Réduire les animations,
///   par `AnimatedImageView`) ;
/// - manquant (retiré, fournisseur fermé, hors ligne, clé non servie) : la carte, son titre et le libellé que
///   l'application passe (« GIF indisponible ») — jamais une bulle vide.
///
/// Elle ne charge rien elle-même : `StickerRefLoader` résout, `StickerRefView` lui remet l'état.
struct ProviderMediaView: View {
    enum Phase: Equatable {
        case pending
        case loaded(Data)
        case missing
    }

    let media: ProviderMediaRef
    let phase: Phase
    let labels: StickerRefLabels

    var body: some View {
        ZStack {
            switch phase {
            case .loaded(let data):
                StickerImageArtwork(data: data)
            case .pending:
                ProviderMediaCard(title: media.title, unavailable: nil)
            case .missing:
                ProviderMediaCard(title: media.title, unavailable: labels.mediaUnavailable)
            }
        }
        .aspectRatio(CGFloat(media.width) / CGFloat(max(1, media.height)), contentMode: .fit)
    }
}

/// La carte d'un média de fournisseur qui ne se montre pas (encore) : son titre, et la raison quand il manque.
struct ProviderMediaCard: View {
    let title: String
    let unavailable: String?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
            .fill(Color.primary.opacity(colorScheme == .dark ? 0.12 : 0.06))
            .overlay(
                VStack(spacing: 4) {
                    if !title.isEmpty {
                        Text(title)
                            .font(.footnote.weight(.semibold))
                            .lineLimit(3)
                    }
                    if let unavailable {
                        Text(unavailable)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                }
                .multilineTextAlignment(.center)
                .padding(8)
            )
    }
}
