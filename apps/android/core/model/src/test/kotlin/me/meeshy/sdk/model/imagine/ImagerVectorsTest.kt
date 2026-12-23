package me.meeshy.sdk.model.imagine

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * Les lois de l'atelier « Imager » (#25964, #25967), rejouées sur les fichiers PARTAGÉS que `MeeshySDKTests` et le web
 * rejouent aussi : le même contenu offre les mêmes réglages sur les trois plateformes, ou un des trois témoins rougit.
 */
class ImagerVectorsTest {

    @Serializable
    private data class Facts(
        val composes: Boolean,
        val publication: Boolean,
        val quote: Boolean,
        val header: Boolean,
        val names: Boolean,
        val visuals: Int,
        val withdrawn: Int,
        val framable: Int,
        val audio: Int,
        val languages: Int,
        val moving: Boolean,
        val scrolls: Boolean,
        val link: Boolean,
        val mediaPlace: String,
        val arrangement: String,
        val linkForm: String,
    ) {
        fun toFacts() = ImagerFacts(
            composes = composes, publication = publication, quote = quote, header = header, names = names, visuals = visuals,
            withdrawn = withdrawn, framable = framable, audio = audio, languages = languages, moving = moving, scrolls = scrolls, link = link,
            mediaPlace = named(CardMediaPlace.entries, mediaPlace) { it.id },
            arrangement = named(CardMediaArrangement.entries, arrangement) { it.id },
            linkForm = named(CardLinkForm.entries, linkForm) { it.id },
        )
    }

    @Serializable
    private data class Offer(val section: String, val facets: List<String>)

    @Serializable
    private data class SectionVector(@SerialName("_label") val label: String, val facts: Facts, val sections: List<Offer>)

    @Serializable
    private data class TouchVector(@SerialName("_label") val label: String, val part: String, val facts: Facts, val facet: String)

    @Serializable
    private data class SettleVector(@SerialName("_label") val label: String, val current: String, val facts: Facts, val facet: String)

    @Serializable
    private data class FacetVectors(val sections: List<SectionVector>, val touches: List<TouchVector>, val settles: List<SettleVector>)

    @Serializable
    private data class VisibilityVector(
        @SerialName("_label") val label: String,
        val present: List<String>,
        val hidden: List<String>,
        val visible: List<String>,
        val offered: List<String>,
    )

    @Serializable
    private data class ToggleVector(
        @SerialName("_label") val label: String,
        val present: List<String>,
        val hidden: List<String>,
        val part: String,
        val next: List<String>,
    )

    @Serializable
    private data class Pick(val excluded: List<String>, val featured: String? = null)

    @Serializable
    private data class PickVector(
        @SerialName("_label") val label: String,
        val ids: List<String>,
        val excluded: List<String>,
        val featured: String? = null,
        val exclusive: Boolean,
        val tap: String,
        val next: Pick,
    )

    @Serializable
    private data class PartVectors(val visibility: List<VisibilityVector>, val toggles: List<ToggleVector>, val picks: List<PickVector>)

    @Serializable
    private data class Detected(val url: String, val host: String, val address: String, val words: String)

    @Serializable
    private data class DetectionVector(@SerialName("_label") val label: String, val text: String, val expected: Detected? = null)

    @Serializable
    private data class FormVector(
        @SerialName("_label") val label: String,
        val image: Boolean,
        val backdropTaken: Boolean,
        val content: Boolean,
        val wanted: String,
        val offered: List<String>,
        val painted: String,
    )

    @Serializable
    private data class TextVector(
        @SerialName("_label") val label: String,
        val text: String,
        val form: String,
        val textHidden: Boolean,
        val linkHidden: Boolean,
        val painted: String? = null,
    )

    @Serializable
    private data class Preview(val title: String? = null, val description: String? = null)

    @Serializable
    private data class Face(val title: String, val detail: String? = null, val host: String, val monogram: String)

    @Serializable
    private data class FaceVector(@SerialName("_label") val label: String, val url: String, val preview: Preview? = null, val expected: Face)

    @Serializable
    private data class LinkVectors(
        val detections: List<DetectionVector>,
        val forms: List<FormVector>,
        val texts: List<TextVector>,
        val faces: List<FaceVector>,
    )

    @Serializable
    private data class Framing(val zoom: Double, val focusX: Double, val focusY: Double) {
        fun toFraming() = CardFraming(zoom, focusX, focusY)
    }

    @Serializable
    private data class Pixels(val width: Double, val height: Double) {
        fun toPixels() = CardPixels(width, height)
    }

    @Serializable
    private data class Box(val x: Double, val y: Double, val width: Double, val height: Double) {
        fun toBox() = CardBox(x, y, width, height)
    }

    @Serializable
    private data class DrawnVector(
        @SerialName("_label") val label: String,
        val framing: Framing,
        val pixels: Pixels,
        val frame: Box,
        val expected: Box,
    )

    @Serializable
    private data class PanVector(
        @SerialName("_label") val label: String,
        val framing: Framing,
        val dx: Double,
        val dy: Double,
        val pixels: Pixels,
        val frame: Box,
        val expected: Framing,
        val hitEdge: Boolean,
    )

    @Serializable
    private data class ZoomVector(
        @SerialName("_label") val label: String,
        val framing: Framing,
        val factor: Double,
        val anchorX: Double,
        val anchorY: Double,
        val pixels: Pixels,
        val frame: Box,
        val expected: Framing,
        val hitEdge: Boolean,
    )

    @Serializable
    private data class FramingVectors(
        val tolerance: Double,
        val drawn: List<DrawnVector>,
        val pans: List<PanVector>,
        val zooms: List<ZoomVector>,
    )

    @Serializable
    private data class OfferedIdentities(@SerialName("_label") val label: String, val handle: String? = null, val expected: List<String>)

    @Serializable
    private data class Painted(val text: String, val mask: String? = null)

    @Serializable
    private data class NameVector(
        @SerialName("_label") val label: String,
        val name: String,
        val handle: String? = null,
        val identity: String,
        val painted: Painted? = null,
        val reveals: Boolean,
    )

    @Serializable
    private data class LegacyVector(
        @SerialName("_label") val label: String,
        val showAuthors: Boolean,
        val anonymized: Boolean,
        val usePseudonyms: Boolean,
        val expected: String,
    )

    @Serializable
    private data class Grains(val width: Double, val height: Double, val count: Int)

    @Serializable
    private data class GrainVectors(val width: Double, val height: Double, val count: Int, val smallest: Grains, val largest: Grains)

    @Serializable
    private data class IdentityVectors(
        val anonymousLabel: String,
        val offered: List<OfferedIdentities>,
        val names: List<NameVector>,
        val legacy: List<LegacyVector>,
        val particles: GrainVectors,
    )

    @Serializable
    private data class KindVector(
        @SerialName("_label") val label: String,
        val support: String? = null,
        val supportPainted: Boolean,
        val comment: Boolean,
        val expected: String? = null,
    )

    @Serializable
    private data class PaintedBadge(val kind: String, val icon: Boolean, val label: Boolean)

    @Serializable
    private data class BadgeVector(
        @SerialName("_label") val label: String,
        val kind: String? = null,
        val badge: String,
        val expected: PaintedBadge? = null,
    )

    @Serializable
    private data class KindVectors(val kinds: List<KindVector>, val badges: List<BadgeVector>)

    @Serializable
    private data class Window(val start: Double, val duration: Double) {
        fun toWindow() = CardClipWindow(start, duration)
    }

    @Serializable
    private data class LengthsVector(
        @SerialName("_label") val label: String,
        val output: String,
        val total: Double? = null,
        val expected: List<String>,
        val default: String,
    )

    @Serializable
    private data class WindowVector(
        @SerialName("_label") val label: String,
        val output: String,
        val total: Double? = null,
        val length: String,
        val start: Double,
        val expected: Window,
    )

    @Serializable
    private data class TrimVector(
        @SerialName("_label") val label: String,
        val handle: String,
        val to: Double,
        val output: String,
        val total: Double,
        val window: Window,
        val expected: Window,
    )

    @Serializable
    private data class ClipVectors(val lengths: List<LengthsVector>, val windows: List<WindowVector>, val trims: List<TrimVector>)

    private val identities = read("identity", IdentityVectors.serializer())
    private val kinds = read("kind", KindVectors.serializer())
    private val clips = read("clip", ClipVectors.serializer())
    private val facets = read("facets", FacetVectors.serializer())
    private val parts = read("parts", PartVectors.serializer())
    private val links = read("link", LinkVectors.serializer())
    private val framing = read("framing", FramingVectors.serializer())

    @Test
    fun `the shared files are read and none is empty`() {
        assertThat(facets.sections.size).isAtLeast(5)
        assertThat(facets.touches).isNotEmpty()
        assertThat(facets.settles).isNotEmpty()
        assertThat(parts.visibility).isNotEmpty()
        assertThat(parts.toggles).isNotEmpty()
        assertThat(parts.picks).isNotEmpty()
        assertThat(links.detections.size).isAtLeast(8)
        assertThat(links.forms).isNotEmpty()
        assertThat(links.texts).isNotEmpty()
        assertThat(links.faces).isNotEmpty()
        assertThat(framing.drawn).isNotEmpty()
        assertThat(framing.pans).isNotEmpty()
        assertThat(framing.zooms).isNotEmpty()
        assertThat(identities.names.size).isAtLeast(9)
        assertThat(kinds.kinds.size).isAtLeast(10)
        assertThat(clips.windows.size).isAtLeast(10)
    }

    @Test
    fun `an author is named as the format says and a mask never receives the name`() {
        identities.offered.forEach { vector ->
            assertWithMessage(vector.label).that(ImagerIdentity.offered(vector.handle).map(CardIdentity::id)).isEqualTo(vector.expected)
        }
        identities.names.forEach { vector ->
            val identity = named(CardIdentity.entries, vector.identity) { it.id }
            val painted = ImagerIdentity.painted(vector.name, vector.handle, identity, identities.anonymousLabel)
            assertWithMessage(vector.label).that(painted?.let { Painted(it.text, it.mask?.id) }).isEqualTo(vector.painted)
            assertWithMessage(vector.label).that(identity.revealsAuthor).isEqualTo(vector.reveals)
        }
    }

    @Test
    fun `a format saved before the treatments reads back`() {
        identities.legacy.forEach { vector ->
            val identity = ImagerIdentity.ofLegacy(vector.showAuthors, vector.anonymized, vector.usePseudonyms)
            assertWithMessage(vector.label).that(identity.id).isEqualTo(vector.expected)
        }
    }

    @Test
    fun `the grains of a masked name are always the same`() {
        val vector = identities.particles
        val grains = ImagerIdentity.maskParticles(vector.width, vector.height)
        assertThat(grains).hasSize(vector.count)
        assertThat(ImagerIdentity.maskParticles(vector.smallest.width, vector.smallest.height)).hasSize(vector.smallest.count)
        assertThat(ImagerIdentity.maskParticles(vector.largest.width, vector.largest.height)).hasSize(vector.largest.count)
        val first = grains.first()
        assertThat(first.x).isWithin(GRAIN).of(0.03146911)
        assertThat(first.y).isWithin(GRAIN).of(23.80908576)
        assertThat(first.radius).isWithin(GRAIN).of(1.61893647)
        assertThat(first.alpha).isWithin(GRAIN).of(0.50683131)
    }

    @Test
    fun `a card says what it shows`() {
        kinds.kinds.forEach { vector ->
            val kind = ImagerKind.of(vector.support, supportPainted = vector.supportPainted, comment = vector.comment)
            assertWithMessage(vector.label).that(kind?.id).isEqualTo(vector.expected)
        }
        kinds.badges.forEach { vector ->
            val kind = vector.kind?.let { id -> named(CardKind.entries, id) { it.id } }
            val painted = ImagerKind.painted(kind, named(CardKindBadge.entries, vector.badge) { it.id })
            assertWithMessage(vector.label).that(painted?.let { PaintedBadge(it.kind.id, it.icon, it.label) }).isEqualTo(vector.expected)
        }
    }

    @Test
    fun `an excerpt stays in its media`() {
        clips.lengths.forEach { vector ->
            val output = named(CardClipOutput.entries, vector.output) { it.id }
            assertWithMessage(vector.label).that(ImagerClipLaw.lengths(output, vector.total).map(CardClipLength::id)).isEqualTo(vector.expected)
            assertWithMessage(vector.label).that(ImagerClipLaw.defaultLength(output, vector.total).id).isEqualTo(vector.default)
        }
        clips.windows.forEach { vector ->
            val output = named(CardClipOutput.entries, vector.output) { it.id }
            val length = named(CardClipLength.entries, vector.length) { it.id }
            assertWithMessage(vector.label).that(ImagerClipLaw.window(output, vector.total, length, vector.start)).isEqualTo(vector.expected.toWindow())
        }
        clips.trims.forEach { vector ->
            val output = named(CardClipOutput.entries, vector.output) { it.id }
            val handle = named(CardClipHandle.entries, vector.handle) { it.id }
            assertWithMessage(vector.label)
                .that(ImagerClipLaw.trimmed(vector.window.toWindow(), handle, vector.to, output, vector.total)).isEqualTo(vector.expected.toWindow())
        }
    }

    @Test
    fun `the workshop offers the sections and facets that the painted card justifies`() {
        facets.sections.forEach { vector ->
            val offered = ImagerFacets.sections(vector.facts.toFacts())
            assertWithMessage(vector.label).that(offered.map { Offer(it.section.id, it.facets.map(ImagerFacet::id)) }).isEqualTo(vector.sections)
            assertWithMessage(vector.label).that(offered.size).isAtMost(5)
            offered.forEach { offer -> offer.facets.forEach { assertThat(it.section).isEqualTo(offer.section) } }
        }
    }

    @Test
    fun `touching a part opens the facet that settles it`() {
        facets.touches.forEach { vector ->
            val touch = named(ImagerTouch.entries, vector.part) { it.id }
            assertWithMessage(vector.label).that(ImagerFacets.facetOf(touch, vector.facts.toFacts()).id).isEqualTo(vector.facet)
        }
    }

    @Test
    fun `a facet that is no longer offered gives way`() {
        facets.settles.forEach { vector ->
            val current = named(ImagerFacet.entries, vector.current) { it.id }
            assertWithMessage(vector.label).that(ImagerFacets.settled(current, vector.facts.toFacts()).id).isEqualTo(vector.facet)
        }
    }

    @Test
    fun `a card always keeps one element of its body`() {
        parts.visibility.forEach { vector ->
            val present = partsOf(vector.present)
            assertWithMessage(vector.label).that(ImagerParts.visible(present, partsOf(vector.hidden))).isEqualTo(partsOf(vector.visible))
            assertWithMessage(vector.label).that(ImagerParts.offered(present)).isEqualTo(partsOf(vector.offered))
        }
        parts.toggles.forEach { vector ->
            val next = ImagerParts.toggled(partsOf(vector.present), partsOf(vector.hidden), partsOf(listOf(vector.part)).single())
            assertWithMessage(vector.label).that(next).isEqualTo(partsOf(vector.next))
        }
    }

    @Test
    fun `picking a visual keeps the last one and chooses the only one shown`() {
        parts.picks.forEach { vector ->
            val next = CardVisualPick(vector.excluded, vector.featured).tapped(vector.tap, vector.ids, exclusive = vector.exclusive)
            assertWithMessage(vector.label).that(Pick(next.excluded, next.featured)).isEqualTo(vector.next)
        }
    }

    @Test
    fun `the first web link of a text is found with its words`() {
        links.detections.forEach { vector ->
            val found = ImagerLink.of(vector.text)?.let { Detected(it.url, it.host, it.address, it.words) }
            assertWithMessage(vector.label).that(found).isEqualTo(vector.expected)
        }
    }

    @Test
    fun `the forms of a web link follow its preview`() {
        links.forms.forEach { vector ->
            val offered = CardLinkForm.offered(hasImage = vector.image, backdropTaken = vector.backdropTaken, isContent = vector.content)
            assertWithMessage(vector.label).that(offered.map(CardLinkForm::id)).isEqualTo(vector.offered)
            val wanted = named(CardLinkForm.entries, vector.wanted) { it.id }
            assertWithMessage(vector.label)
                .that(wanted.painted(hasImage = vector.image, backdropTaken = vector.backdropTaken, isContent = vector.content).id).isEqualTo(vector.painted)
        }
    }

    @Test
    fun `a web link painted apart leaves the text`() {
        links.texts.forEach { vector ->
            val form = named(CardLinkForm.entries, vector.form) { it.id }
            val painted = ImagerLink.paintedText(vector.text, form, textHidden = vector.textHidden, linkHidden = vector.linkHidden)
            assertWithMessage(vector.label).that(painted).isEqualTo(vector.painted)
        }
    }

    @Test
    fun `a web link writes its preview or its address, never twice the same`() {
        links.faces.forEach { vector ->
            val link = checkNotNull(ImagerLink.of(vector.url)) { vector.label }
            val face = link.face(vector.preview?.title, vector.preview?.description)
            assertWithMessage(vector.label).that(Face(face.title, face.detail, face.host, face.monogram)).isEqualTo(vector.expected)
        }
    }

    @Test
    fun `a framed visual always covers its frame`() {
        framing.drawn.forEach { vector ->
            val frame = vector.frame.toBox()
            val box = vector.framing.toFraming().boxFor(vector.pixels.toPixels(), frame)
            near(vector.label, box.x, vector.expected.x)
            near(vector.label, box.y, vector.expected.y)
            near(vector.label, box.width, vector.expected.width)
            near(vector.label, box.height, vector.expected.height)
            assertWithMessage(vector.label).that(box.x).isAtMost(frame.x + framing.tolerance)
            assertWithMessage(vector.label).that(box.x + box.width).isAtLeast(frame.x + frame.width - framing.tolerance)
        }
    }

    @Test
    fun `panning and zooming stop at the edge and say so`() {
        framing.pans.forEach { vector ->
            val move = vector.framing.toFraming().panned(vector.dx, vector.dy, vector.pixels.toPixels(), vector.frame.toBox())
            moved(vector.label, move, vector.expected, vector.hitEdge)
        }
        framing.zooms.forEach { vector ->
            val move = vector.framing.toFraming()
                .zoomed(vector.factor, vector.anchorX, vector.anchorY, vector.pixels.toPixels(), vector.frame.toBox())
            moved(vector.label, move, vector.expected, vector.hitEdge)
        }
    }

    private fun moved(label: String, move: CardFramingMove, expected: Framing, hitEdge: Boolean) {
        near(label, move.framing.zoom, expected.zoom)
        near(label, move.framing.focusX, expected.focusX)
        near(label, move.framing.focusY, expected.focusY)
        assertWithMessage(label).that(move.hitEdge).isEqualTo(hitEdge)
    }

    private fun near(label: String, actual: Double, expected: Double) {
        assertWithMessage(label).that(actual).isWithin(framing.tolerance).of(expected)
    }

    private companion object {
        const val GRAIN = 1e-6
        val json = Json { ignoreUnknownKeys = true }

        fun partsOf(ids: List<String>): List<ImagerPart> = ids.map { id -> named(ImagerPart.entries, id) { it.id } }

        fun <T> named(values: List<T>, id: String, idOf: (T) -> String): T =
            values.firstOrNull { idOf(it) == id } ?: throw AssertionError("Identifiant partagé inconnu : $id")

        fun <T> read(name: String, serializer: KSerializer<T>): T = json.decodeFromString(serializer, fixture(name))

        fun fixture(name: String): String {
            val path = "packages/shared/fixtures/imager/$name.vectors.json"
            var dir: File? = File(".").absoluteFile
            while (dir != null) {
                val candidate = File(dir, path)
                if (candidate.isFile) return candidate.readText()
                dir = dir.parentFile
            }
            throw AssertionError("Fixture partagée introuvable : $path")
        }
    }
}
