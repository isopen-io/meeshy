import SwiftUI
import MeeshySDK
import MeeshyUI

struct PieceInPhoneGlyph: View {
    static let side: CGFloat = 18

    var body: some View {
        Image(systemName: "iphone")
            .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .semibold))
            .foregroundStyle(MeeshyColors.mediaChromeForeground)
            .frame(width: Self.side, height: Self.side)
            .meeshyGlass(in: Circle())
    }
}

struct PieceInPhoneMark: View {
    let attachmentId: String
    let isHiddenByProtection: Bool

    @State private var isRecordedInAlbum = false
    @State private var hasOriginLink = false

    private var isShown: Bool {
        GallerySaveLaw.showsInPhoneMark(isRecordedInAlbum: isRecordedInAlbum, hasOriginLink: hasOriginLink,
                                        isHiddenByProtection: isHiddenByProtection)
    }

    var body: some View {
        Group {
            if isShown {
                PieceInPhoneGlyph()
                    .padding(MeeshySpacing.xs)
                    .allowsHitTesting(false)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(AlreadyInPhoneCopy.markLabel)
            }
        }
        .task(id: attachmentId) { refresh() }
        .onReceive(GalleryInPhoneIndex.changes) { changed in
            guard changed == attachmentId else { return }
            refresh()
        }
    }

    private func refresh() {
        let state = GalleryInPhoneIndex.isInPhone(attachmentId: attachmentId)
        isRecordedInAlbum = state.recorded
        hasOriginLink = state.linked
    }
}
