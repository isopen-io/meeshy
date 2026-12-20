import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

nonisolated enum AlreadyInPhoneCopy {
    static var title: String {
        String(localized: "media.save.alreadyInPhone.title", defaultValue: "Déjà dans votre téléphone", bundle: .main)
    }

    static var message: String {
        String(localized: "media.save.alreadyInPhone.message",
               defaultValue: "Ce média est déjà dans Photos. Rien n'a été enregistré en double.", bundle: .main)
    }

    static var markLabel: String {
        String(localized: "media.tile.inPhone.a11y", defaultValue: "Dans votre téléphone", bundle: .main)
    }

    static func label(_ action: AlreadyInPhoneAction) -> String {
        switch action {
        case .viewInPhotos:
            return String(localized: "media.save.alreadyInPhone.viewInPhotos", defaultValue: "Voir dans Photos", bundle: .main)
        case .saveCopy:
            return String(localized: "media.save.alreadyInPhone.saveCopy", defaultValue: "Enregistrer une copie", bundle: .main)
        }
    }

    static func symbol(_ action: AlreadyInPhoneAction) -> String {
        switch action {
        case .viewInPhotos: return "photo.on.rectangle"
        case .saveCopy: return "plus.square.on.square"
        }
    }

    static func symbol(for kind: AttachmentKind) -> String {
        kind == .video ? "play.rectangle.fill" : "photo.fill"
    }
}

nonisolated enum AlreadyInPhoneRoute {
    static let photosAppURL = URL(string: "photos-redirect://")
}

struct AlreadyInPhoneSheet: View {
    static let thumbnailSide: CGFloat = 72
    static let sheetHeight: CGFloat = 320

    let notice: AlreadyInPhoneNotice
    let onViewInPhotos: () -> Void
    let onSaveCopy: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            header
            VStack(spacing: MeeshySpacing.sm) {
                ForEach(GallerySaveLaw.alreadyInPhoneActions) { action in
                    MeeshyButton(AlreadyInPhoneCopy.label(action),
                                 systemImage: AlreadyInPhoneCopy.symbol(action),
                                 kind: action == .saveCopy ? .outline : .primary,
                                 width: .fill,
                                 action: { perform(action) })
                        .accessibilityIdentifier("media.save.alreadyInPhone.\(action.rawValue)")
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xl)
        .padding(.bottom, MeeshySpacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .presentationDetents([.height(Self.sheetHeight), .medium])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("media.save.alreadyInPhone.sheet")
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.md) {
            thumbnail
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(AlreadyInPhoneCopy.title)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                Text(AlreadyInPhoneCopy.message)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                    .foregroundStyle(theme.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    private var thumbnail: some View {
        ZStack {
            theme.textMuted.opacity(MeeshyOpacity.light)
            if let preview = notice.request.previewURLString {
                CachedAsyncImage(url: preview,
                                 targetSize: CGSize(width: Self.thumbnailSide, height: Self.thumbnailSide),
                                 autoLoad: true) {
                    placeholderGlyph
                }
                .scaledToFill()
            } else {
                placeholderGlyph
            }
        }
        .frame(width: Self.thumbnailSide, height: Self.thumbnailSide)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
        .overlay(alignment: .bottomTrailing) {
            PieceInPhoneGlyph()
                .padding(MeeshySpacing.xs)
        }
        .accessibilityHidden(true)
    }

    private var placeholderGlyph: some View {
        Image(systemName: AlreadyInPhoneCopy.symbol(for: notice.request.kind))
            .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .medium))
            .foregroundStyle(theme.textMuted)
    }

    private func perform(_ action: AlreadyInPhoneAction) {
        switch action {
        case .viewInPhotos: onViewInPhotos()
        case .saveCopy: onSaveCopy()
        }
    }
}

struct AlreadyInPhoneFlowModifier: ViewModifier {
    @ObservedObject var coordinator: MediaSaveCoordinator
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        content.sheet(item: $coordinator.alreadyInPhone) { notice in
            AlreadyInPhoneSheet(
                notice: notice,
                onViewInPhotos: {
                    coordinator.dismissAlreadyInPhone()
                    if let url = AlreadyInPhoneRoute.photosAppURL { openURL(url) }
                },
                onSaveCopy: { Task { await coordinator.saveCopy(notice) } }
            )
            .preferredColorScheme(colorScheme)
        }
    }
}
