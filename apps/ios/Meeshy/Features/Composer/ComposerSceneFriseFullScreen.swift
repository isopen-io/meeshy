import SwiftUI
import AVFoundation
import MeeshySDK
import MeeshyUI

/// Les deux sorties du mode plein écran de la frise (planche S9).
struct ComposerSceneFriseFullScreen {
    let onQuit: () -> Void
    let onValidate: () -> Void
}
