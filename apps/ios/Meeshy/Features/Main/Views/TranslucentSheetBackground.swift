import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

/// Makes a sheet's backdrop translucent (`.ultraThinMaterial`) so the reel /
/// post media shows through behind the comments, in light AND dark. No-op
/// before iOS 16.4 (the `presentationBackground` API is unavailable there).
struct TranslucentSheetBackground: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackground(.ultraThinMaterial)
        } else {
            content
        }
    }
}
