import MeeshySDK
import MeeshyUI
import SwiftUI

/// Ce que la feuille « Ajouter au Kernel » dit d'un message (#26055) : lequel, et où il va AVEC ses fichiers.
struct KernelKeptParcelHeader: View {
    let parcel: KernelKeptParcel
    /// Le dossier d'un de ces fichiers a son propre code : gardé dans un message, c'est celui du Kernel qui l'ouvre.
    let ownCode: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.md) {
                emblem.accessibilityHidden(true)
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(parcel.author).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold)).lineLimit(1)
                    Text(parcel.excerpt ?? KernelKeptCopy.kind(parcel.messageType))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize)).foregroundStyle(.secondary).lineLimit(2)
                }
            }
            .accessibilityElement(children: .combine)
            Text(KernelKeptCopy.goesTo(parcel.shape))
                .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if ownCode { MeeshyNote(KernelKeptCopy.opensWithKernelCode, form: .band, kind: .security) }
        }
        // À sa hauteur : la bande du kit s'étire, et prendrait celle du pavé.
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("kernel.keep.message")
    }

    @ViewBuilder private var emblem: some View {
        if let image = parcel.thumbnail.flatMap(UIImage.init(data:)) {
            Image(uiImage: image).resizable().scaledToFill()
                .frame(width: 56, height: 56)
                .clipShape(MeeshyRadius.card(MeeshyRadius.md))
        } else {
            MeeshyMedallion(systemImage: KernelKeptCopy.symbol(parcel.messageType), shape: .squircle, size: .s52)
        }
    }
}
