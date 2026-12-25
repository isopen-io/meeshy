package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #24428 — conception § 5.3 : ni clé ni clair du Kernel ne quitte la mémoire du processus. Les clés vivent dans
 * `KernelKeyRing`, le clair dans la composition, et rien d'autre ne s'écrit. Ce témoin lit les sources du coffre (le
 * cœur, l'écran et le transport) et de TOUT module qui en importe quelque chose (#24584), et refuse toute API qui persiste ou fait sortir une donnée du processus : disque,
 * Bundle d'état sauvegardé, journal système (`Log`, `Timber`, `println`), partage de fichier, presse-papiers
 * (`ClipboardManager`, `LocalClipboard`). Un ajout qui en aurait besoin se discute, il ne passe pas en silence.
 *
 * Ses fichiers ne s'énumèrent pas : ils se déduisent de leurs imports, dans tous les modules. `feature/kernel/build.gradle.kts`
 * déclare les mêmes sources en entrées de sa tâche de test : sans cela, un lot qui ne touche qu'un consommateur trouverait
 * la tâche à jour en cache, et le témoin serait vert sans avoir rien relu (relecture de la PR #24478).
 */
class KernelNoDiskTest {

    private val forbidden: List<Pair<String, Regex>> = listOf(
        "FileOutputStream", "openFileOutput", "RandomAccessFile", "Files.write", "createTempFile",
        "writeBytes(", "writeText(", "appendBytes(", "appendText(",
        "SharedPreferences", "DataStore", "androidx.datastore", "EncryptedFile", "MediaStore",
        "cacheDir", "filesDir", "externalCacheDir", "getExternalFilesDir",
        "SQLiteDatabase", "androidx.room", "java.io.File",
        "SavedStateHandle", "onSaveInstanceState", "FileProvider", "ContentResolver", "ClipboardManager", "rememberSaveable",
        "LocalClipboard", "println(",
    ).map { it to Regex(Regex.escape(it)) } + listOf(
        "Log." to Regex("""(?<![A-Za-z0-9_])Log\."""),
        "Timber" to Regex("""(?<![A-Za-z0-9_])Timber\b"""),
    )

    /**
     * Les usages BÉNINS de l'état sauvegardé, nommés un par un par le fichier et la déclaration qu'ils remplissent : ce
     * qu'ils gardent n'est ni une clé ni un clair (un drapeau, la puce choisie, la position de défilement de l'accueil).
     * Une exception qui ne désigne plus aucune ligne est refusée ; une nouvelle se discute ici.
     */
    private val namedExceptions: List<Pair<String, String>> = listOf(
        "KernelScreen.kt" to "settingUp",
        "KernelScreen.kt" to "homeState",
        "KernelHomeView.kt" to "shown",
        "KernelKeepSheet.kt" to "settingUp",
    )

    /** Importer l'état sauvegardé ne garde rien : seuls ses USAGES sont lus, un par un. */
    private val savedStateImport = "import androidx.compose.runtime.saveable."

    /**
     * Ce qui est du Kernel, ou s'en sert, importé ou nommé en entier. `core.kernel.scenes` n'y compte pas pour un
     * consommateur : ce sont les scènes publiées d'un compte, ni une clé ni un contenu du coffre.
     */
    private val kernel = Regex("""\bme\.meeshy\.(core|app|sdk)\.kernel\b(?!\.scenes\.)""")

    private fun isOfTheKernel(lines: List<String>): Boolean = lines.any(kernel::containsMatchIn)

    private fun androidRoot(): File = generateSequence(File(".").absoluteFile) { it.parentFile }
        .firstOrNull { File(it, "settings.gradle.kts").isFile && File(it, "core/kernel/src/main").isDirectory }
        ?: throw AssertionError("Racine d'apps/android introuvable depuis ${File(".").absolutePath}")

    private fun sources(): List<File> = androidRoot().walkTopDown()
        .onEnter { !(it.name == "build" && File(it.parentFile, "build.gradle.kts").isFile) }
        .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }
        .filter { isOfTheKernel(it.readLines()) }
        .toList()

    private fun code(file: File): List<Pair<Int, String>> = file.readLines()
        .mapIndexed { index, line -> index + 1 to line.trim() }
        .filterNot { (_, line) -> line.startsWith("*") || line.startsWith("/*") || line.startsWith("//") }

    private fun declares(line: String, declaration: String): Boolean =
        Regex("""^va[lr] ${Regex.escape(declaration)}\b""").containsMatchIn(line) && "rememberSaveable" in line

    private fun excused(file: File, line: String): Boolean =
        line.startsWith(savedStateImport) || namedExceptions.any { (name, declaration) -> file.name == name && declares(line, declaration) }

    private fun caught(line: String): List<String> = forbidden.filter { (_, pattern) -> pattern.containsMatchIn(line) }.map { it.first }

    @Test
    fun `aucune source du Kernel ne fait sortir une donnée de la mémoire du processus`() {
        val hits = sources().flatMap { file ->
            code(file)
                .filterNot { (_, line) -> excused(file, line) }
                .flatMap { (number, line) -> caught(line).map { "${file.name}:$number « $it »" } }
        }

        assertThat(hits).isEmpty()
    }

    @Test
    fun `chaque exception nommée désigne encore une ligne du Kernel`() {
        val lines = sources().flatMap { file -> code(file).map { file.name to it.second } }

        val stale = namedExceptions.filterNot { (name, declaration) -> lines.any { (file, line) -> file == name && declares(line, declaration) } }

        assertThat(stale).isEmpty()
    }

    @Test
    fun `les jetons attrapent les voies qu'ils nomment, et pas leurs voisins`() {
        assertThat(caught("""Log.d("kernel", code)""")).containsExactly("Log.")
        assertThat(caught("val handle: SavedStateHandle")).containsExactly("SavedStateHandle")
        assertThat(caught("val clipboard = context.getSystemService(ClipboardManager::class.java)")).containsExactly("ClipboardManager")
        assertThat(caught("rememberSaveable { mutableStateOf(code) }")).containsExactly("rememberSaveable")
        assertThat(caught("""Timber.d("kernel %s", code)""")).containsExactly("Timber")
        assertThat(caught("println(code)")).containsExactly("println(")
        assertThat(caught("LocalClipboard.current.setClipEntry(entry)")).containsExactly("LocalClipboard")
        assertThat(caught("val timberline = TimberlineView()")).isEmpty()
        assertThat(caught("KernelDialog.open(entry)")).isEmpty()
    }

    @Test
    fun `le témoin lit bien le coffre, l'écran et le transport`() {
        val names = sources().map { it.name }

        assertThat(names).containsAtLeast("KernelVault.kt", "KernelKeyRing.kt", "KernelScreen.kt", "RetrofitKernelTransport.kt")
        assertThat(names.size).isAtLeast(30)
    }

    @Test
    fun `un consommateur du Kernel est lu dans quelque module qu'il vive`() {
        assertThat(sources().map { it.name }).containsAtLeast("ChatKernelKeep.kt", "KernelKeepHost.kt", "ShareTargetActivity.kt", "ImageViewerActions.kt")

        assertThat(isOfTheKernel(listOf("package me.meeshy.app.chat", "import me.meeshy.core.kernel.vault.KernelPickEvent"))).isTrue()
        assertThat(isOfTheKernel(listOf("    val picked: me.meeshy.core.kernel.vault.KernelEntry"))).isTrue()
        assertThat(isOfTheKernel(listOf("package me.meeshy.core.kernel.scenes"))).isTrue()
        assertThat(isOfTheKernel(listOf("import me.meeshy.core.kernel.scenes.SceneFreshness"))).isFalse()
        assertThat(isOfTheKernel(listOf("import me.meeshy.core.model.Message"))).isFalse()
    }
}
