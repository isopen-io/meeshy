package me.meeshy.feature.kit

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.runAndroidComposeUiTest
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class K23DiagSnapshotTest {
    @Test
    fun diag() {
        val entry = MeeshyKitCatalog.listedEntry("K23")!!
        val report = StringBuilder()
        entry.states.forEach { state ->
            try {
                runAndroidComposeUiTest<ComponentActivity> {
                    KitSnapshot.show(this, entry.key, state, KitSnapshot.Variant.Clair)
                    KitSnapshot.capture(this, entry.name, KitSnapshot.imageStem(state.id, KitSnapshot.Variant.Clair))
                }
                report.append("${state.id}: ok\n")
            } catch (e: Throwable) {
                report.append("${state.id}: ${e.javaClass.name}: ${e.message}\n")
                e.stackTrace.take(12).forEach { report.append("   at $it\n") }
                e.cause?.let { c -> report.append("  cause ${c.javaClass.name}: ${c.message}\n"); c.stackTrace.take(8).forEach { report.append("   at $it\n") } }
            }
        }
        throw AssertionError("DIAG\n$report")
    }
}
