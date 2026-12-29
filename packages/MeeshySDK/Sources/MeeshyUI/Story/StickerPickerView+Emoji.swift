import SwiftUI
import PhotosUI
import MeeshySDK

// MARK: - « Mes stickers »

/// La construction qui existait AVANT la palette (#4579). L'emoji a quitté la
/// vue Stickers : il a son onglet dans le panneau d'ajout (#23116).
extension StickerPickerView {

    // MARK: - « Mes stickers »

    /// Le déclencheur naturel de C8 : coller une image PENDANT que ce panneau
    /// est ouvert la retient. Depuis S1, `StorySticker` porte une image
    /// intégrée (`postMediaId`) : taper une vignette la POSE sur le canevas, la
    /// bibliothèque n'est plus une collection sans sortie.
    var libraryTab: some View {
        // Valeurs `@MainActor` (bundle localisé) hissées hors de la closure de
        // label de `PhotosPicker`, qui est inférée `@Sendable` — même correctif
        // que `ConversationSettingsView.visualSection`, et pour la même raison :
        // `.module` y est « main actor-isolated property referenced from a
        // nonisolated context ».
        let liftLabel = String(localized: "story.sticker.library.lift",
                               defaultValue: "Détourer", bundle: .module)
        let liftA11y = String(localized: "story.sticker.library.lift.a11y",
                              defaultValue: "Détourer le sujet d'une photo", bundle: .module)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Spacer()
                if let stickerLibrary {
                    // **La seconde alimentation** (#3955) : détourer le sujet
                    // d'une photo. Elle n'est rendue QUE si l'app a injecté la
                    // capacité — le détourage est une API iOS 17 et le plancher
                    // du projet est 16 (loi 4 : absent, jamais grisé).
                    if stickerLibrary.canLift {
                        PhotosPicker(selection: $liftSelection, matching: .images) {
                            Label(liftLabel, systemImage: "person.and.background.dotted")
                        }
                        .labelStyle(.iconOnly)
                        .buttonBorderShape(.capsule)
                        .frame(minHeight: 32)
                        .accessibilityLabel(liftA11y)
                        .disabled(isLifting)
                    }
                    PasteButton(supportedContentTypes: StoryPasteStarter.contentTypes) { providers in
                        Task { libraryItems = await stickerLibrary.paste(providers) }
                    }
                    .labelStyle(.iconOnly)
                    .buttonBorderShape(.capsule)
                    .frame(minHeight: 32)
                }
            }
            .task(id: liftSelection) {
                // `nil` ⇒ rien de choisi : la tâche se relance à chaque
                // remise à zéro de la sélection, et sortir tôt évite un
                // détourage fantôme après chaque geste.
                guard let liftSelection, let stickerLibrary else { return }
                defer { self.liftSelection = nil }
                // `nil` du détourage = aucun sujet trouvé, ou photo illisible (octets vides) : c'est l'APP qui le
                // dit à l'utilisateur (elle possède le toast), la grille
                // reste simplement inchangée.
                let data = (try? await PickedMedia.loadImageData(liftSelection)) ?? Data()
                guard !Task.isCancelled else { return }
                if let updated = await stickerLibrary.lift(imageData: data) {
                    libraryItems = updated
                }
            }
            if libraryItems.isEmpty, !isLifting {
                LibraryStickerEmptyNote()
            } else {
                // **Plus de défilement intérieur** (#5012) : les sections se
                // parcourent dans UN défilement, et une grille bornée à 200 pt
                // au milieu volerait le geste vertical de celui qui la contient.
                Group {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 5),
                              spacing: 8) {
                        if isLifting { LibraryStickerLiftingTile() }
                        ForEach(libraryItems) { item in
                            LibraryStickerButton(item: item, usage: usage, onSelect: onLibraryStickerSelected)
                                .accessibilityIdentifier(StickerAccessibilityID.library(item.id))
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        }
        .padding(.top, MeeshySpacing.sm)
    }

    /// Du choix de la photo au sticker rangé : sa case paraît tout de suite, avec son anneau (#26812).
    private var isLifting: Bool { liftSelection != nil }
}

/// « Mes stickers » encore vide : le geste qui la remplit.
struct LibraryStickerEmptyNote: View {
    var body: some View {
        Text(String(
            localized: "story.sticker.library.empty",
            defaultValue: "Collez une image pour commencer votre bibliothèque",
            bundle: .module
        ))
        .font(MeeshyFont.relative(12))
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, alignment: .center)
        .padding(.vertical, 24)
    }
}

/// La case d'un sticker qu'on détoure : la place qu'il prendra, et l'anneau du kit tant que la photo se lit et se découpe.
struct LibraryStickerLiftingTile: View {
    var body: some View {
        MeeshyProgressRing(
            progress: nil,
            label: String(localized: "story.sound.library.preparing", defaultValue: "Préparation…", bundle: .module),
            diameter: MeeshyIconSize.xxxl)
            .frame(width: LibraryStickerThumbnail.side, height: LibraryStickerThumbnail.side)
            .background(Color.secondary.opacity(MeeshyOpacity.light), in: RoundedRectangle(cornerRadius: MeeshyRadius.sm))
    }
}

/// **La vignette d'un sticker de la bibliothèque — animée si elle l'est** (#3956).
///
/// `Image(uiImage:)` ne joue PAS une `UIImage` animée : il lit le `cgImage` de
/// base et ignore le tableau d'images. Une grille écrite avec lui montrerait
/// donc la première image d'un GIF sans qu'aucune ligne soit fausse — la panne
/// muette que `AnimatedImageView` existe pour fermer.
///
/// Le décodage passe par `AnimatedImageMemo` : une grille se re-rend à chaque
/// collage, à chaque changement d'onglet et à chaque frappe dans le champ de
/// recherche, et re-décoder N images à chacun de ces rendus ferait sauter le
/// défilement de la palette.
///
/// Le budget de décodage est celui de la CASE (52 pt), jamais celui de la
/// scène : trente images de 512 px pour une vignette coûteraient trente bitmaps
/// dont on n'utiliserait qu'un dixième des pixels.
/// `internal` : les onglets FAVORIS et RÉCENTS rendent les
/// mêmes vignettes depuis un autre fichier d'extension. La recopier y aurait
/// donné deux dessins de la même chose, à faire converger à chaque retouche.
struct LibraryStickerThumbnail: View {
    let item: StoryStickerLibraryItem

    static let side: CGFloat = 52

    private var decoded: AnimatedImageDecoder.Decoded? {
        guard let bytes = item.animatedData else { return nil }
        return AnimatedImageMemo.decoded(
            key: item.id, bytes: bytes,
            maxPixelSize: StoryStickerLibraryItem.thumbnailPixelBudget)
    }

    var body: some View {
        Group {
            if let decoded {
                // `.scaleAspectFill` : la même règle de remplissage que le
                // `scaledToFill` du chemin fixe — deux cadrages différents dans
                // la même grille se verraient au premier GIF posé à côté d'un
                // PNG.
                AnimatedImageView(decoded: decoded, contentMode: .scaleAspectFill)
            } else {
                Image(uiImage: item.thumbnail)
                    .resizable()
                    .scaledToFill()
            }
        }
        .frame(width: Self.side, height: Self.side)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
    }
}

/// La case d'un sticker de « Mes stickers », la même dans les trois grilles qui
/// le montrent (onglet, favoris et récents, étagère plate).
///
/// **Toucher alimente les RÉCENTS et les FAVORIS** avant de poser : l'oublier
/// dans une grille ferait un chemin de pose sans mémoire, et l'auteur
/// conclurait que les récents ne marchent « que parfois » — le pire mode de
/// panne d'une mémoire. Un seul type, donc une seule fois.
struct LibraryStickerButton: View {
    let item: StoryStickerLibraryItem
    @ObservedObject var usage: StickerUsageStore
    let onSelect: (StoryStickerLibraryItem) -> Void

    var body: some View {
        Button {
            usage.noteUse(.library(item))
            onSelect(item)
        } label: {
            LibraryStickerThumbnail(item: item)
        }
        .buttonStyle(.plain)
        .stickerFavoriteMenu(.library(item), usage: usage)
        .accessibilityLabel(String(localized: "story.sticker.library.a11y",
                                   defaultValue: "Autocollant de votre bibliothèque", bundle: .module))
    }
}
