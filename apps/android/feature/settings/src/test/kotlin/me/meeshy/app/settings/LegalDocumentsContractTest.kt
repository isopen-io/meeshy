package me.meeshy.app.settings

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import me.meeshy.app.settings.SettingsResourceTree as Tree
import org.junit.Test

class LegalDocumentsContractTest {

    private val legal = "legal.xml"
    private val writtenLocales = listOf("fr", "es", "pt")

    @Test
    fun `english french spanish and portuguese carry the same legal keys`() {
        val expected = Tree.entriesOf(null, legal).keys
        assertThat(expected).isNotEmpty()
        writtenLocales.forEach { locale ->
            assertThat(Tree.entriesOf(locale, legal).keys).isEqualTo(expected)
        }
    }

    @Test
    fun `terms and privacy share one last-updated date`() {
        (listOf<String?>(null) + writtenLocales).forEach { locale ->
            val names = Tree.entriesOf(locale, legal).keys
            assertThat(names).contains("legal_last_updated")
            assertThat(names.filter { it.endsWith("last_updated") }).containsExactly("legal_last_updated")
        }
        val dates = writtenLocales.map { Regex("""\d{4}""").find(Tree.entriesOf(it, legal).getValue("legal_last_updated").text)?.value }
        assertThat(dates.toSet()).hasSize(1)
    }

    @Test
    fun `the terms say once what KLIPY receives, in every written language`() {
        (listOf<String?>(null) + writtenLocales).forEach { locale ->
            val body = Tree.entriesOf(locale, legal).getValue("legal_tos_third_party_body").text
            assertWithMessage("values-$locale").that(body).contains("KLIPY")
            assertWithMessage("values-$locale").that(body).contains("IP")
        }
    }

    @Test
    fun `the terms say how sign-up and sign-in work, in every written language`() {
        (listOf<String?>(null) + writtenLocales).forEach { locale ->
            val body = Tree.entriesOf(locale, legal).getValue("legal_tos_account_access_body").text
            listOf("7 ", "28 ", "365 ", "30 ", "10 ").forEach { figure ->
                assertWithMessage("values-$locale $figure").that(body).contains(figure)
            }
        }
    }

    @Test
    fun `the terms say the minimum age and the rules for minors, in every written language`() {
        (listOf<String?>(null) + writtenLocales).forEach { locale ->
            val body = Tree.entriesOf(locale, legal).getValue("legal_tos_minors_body").text
            listOf("13", "17", "safety@meeshy.me", "privacy@meeshy.me", "meeshy.me/minors").forEach { expected ->
                assertWithMessage("values-$locale $expected").that(body).contains(expected)
            }
            listOf("15", "16").forEach { otherAge ->
                assertWithMessage("values-$locale $otherAge").that(body).doesNotContain(otherAge)
            }
        }
    }

    @Test
    fun `the terms say what the Blood circle opens, in every written language`() {
        val expected = mapOf(
            null to listOf("Ghost mode holds back none", "delivery receipts", "read receipts", "story views", "presence in the conversation", "typing indicator", "media you have viewed", "whatever your age", "from Blood to Close", "report them"),
            "fr" to listOf("Le mode fantôme ne retient aucune", "accusés de remise", "accusés de lecture", "vues de stories", "présence dans la conversation", "indicateur de frappe", "médias que vous avez consultés", "quel que soit votre âge", "de Sang à Proche", "signalez-le"),
            "es" to listOf("El modo fantasma no retiene ninguno", "confirmaciones de entrega", "confirmaciones de lectura", "vistas de historias", "presencia en la conversación", "indicador de escritura", "contenido multimedia que has visto", "sea cual sea tu edad", "de Sangre a Cercano", "denúncialo"),
            "pt" to listOf("O modo fantasma não retém nenhum", "confirmações de entrega", "confirmações de leitura", "visualizações de stories", "presença na conversa", "indicador de digitação", "mídias que viu", "seja qual for a sua idade", "de Sangue para Próximo", "denuncie-a"),
        )
        assertThat(expected.keys).containsExactlyElementsIn(listOf<String?>(null) + writtenLocales)
        expected.forEach { (locale, phrases) ->
            val entries = Tree.entriesOf(locale, legal)
            assertWithMessage("values-$locale titre").that(entries.getValue("legal_tos_blood_circle_title").text).isNotEmpty()
            val body = entries.getValue("legal_tos_blood_circle_body").text
            phrases.forEach { phrase -> assertWithMessage("values-$locale $phrase").that(body).contains(phrase) }
        }
    }

    @Test
    fun `the terms say what My Kernel keeps, what Meeshy still sees and when it is erased, in every written language`() {
        val expected = mapOf(
            null to listOf("stores a copy", "it still can", "the approximate location it indicates", "sent by someone else", "tenth in a row", "without asking for that password. An interrupted opening does not count as a wrong code; repeated interruptions may lead to a pause."),
            "fr" to listOf("y dépose une copie", "il le peut toujours", "le lieu approximatif qu'elle indique", "envoyé par quelqu'un d'autre", "Au dixième d'affilée", "sans demander ce mot de passe. Une ouverture interrompue ne compte pas comme un code faux ; des interruptions répétées peuvent imposer une pause."),
            "es" to listOf("guarda una copia", "sigue pudiendo hacerlo", "la ubicación aproximada que esta indica", "enviado por otra persona", "Al décimo seguido", "sin pedir esa contraseña. Una apertura interrumpida no cuenta como un código erróneo; las interrupciones repetidas pueden imponer una pausa."),
            "pt" to listOf("guarda uma cópia", "continua a poder", "a localização aproximada que este indica", "enviada por outra pessoa", "Ao décimo seguido", "sem pedir essa senha. Uma abertura interrompida não conta como um código errado; interrupções repetidas podem impor uma pausa."),
        )
        assertThat(expected.keys).containsExactlyElementsIn(listOf<String?>(null) + writtenLocales)
        expected.forEach { (locale, phrases) ->
            val entries = Tree.entriesOf(locale, legal)
            assertWithMessage("values-$locale").that(entries.getValue("legal_tos_kernel_title").text).isEqualTo("My Kernel")
            val body = entries.getValue("legal_tos_kernel_body").text.replace("\\'", "'")
            phrases.forEach { phrase -> assertWithMessage("values-$locale $phrase").that(body).contains(phrase) }
        }
    }

    @Test
    fun `the terms say what sending an audio and accepting voice cloning allow, in every written language`() {
        val expected = mapOf(
            null to listOf("the right to request its transcription and translation", "translated with your voice", "never reproduced", "withdraw the cloning agreement at any time", "neither transcribe nor translate"),
            "fr" to listOf("le droit d'en demander la transcription et la traduction", "traduits avec votre voix", "n'est jamais reproduite", "retirer l'accord de clonage à tout moment", "ne les transcrivent pas"),
            "es" to listOf("el derecho a pedir su transcripción y su traducción", "se traduzcan con tu voz", "nunca se reproduce", "retirar el acuerdo de clonación en cualquier momento", "no los transcriben"),
            "pt" to listOf("o direito de pedir a sua transcrição e a sua tradução", "traduzidos com a sua voz", "nunca é reproduzida", "retirar o acordo de clonagem a qualquer momento", "não os transcrevem"),
        )
        assertThat(expected.keys).containsExactlyElementsIn(listOf<String?>(null) + writtenLocales)
        expected.forEach { (locale, phrases) ->
            val entries = Tree.entriesOf(locale, legal)
            assertWithMessage("values-$locale titre").that(entries.getValue("legal_tos_voice_title").text).isNotEmpty()
            val body = entries.getValue("legal_tos_voice_body").text.replace("\\'", "'")
            phrases.forEach { phrase -> assertWithMessage("values-$locale $phrase").that(body).contains(phrase) }
        }
    }

    @Test
    fun `the terms say where a call transcript lives and what hiding the IP address changes, in every written language`() {
        val expected = mapOf(
            null to listOf("keeps on its servers the text of what was said", "Only the people who took part in that call", "not the one on Meeshy's servers", "Meeshy does not receive this text", "may then learn your IP address", "through a Meeshy relay"),
            "fr" to listOf("garde sur ses serveurs le texte de ce qui a été dit", "Seules les personnes qui ont participé à cet appel", "pas celle des serveurs de Meeshy", "Meeshy ne reçoit pas ce texte", "peuvent alors connaître votre adresse IP", "par un relais de Meeshy"),
            "es" to listOf("guarda en sus servidores el texto de lo que se dijo", "Solo las personas que participaron en esa llamada", "no la de los servidores de Meeshy", "Meeshy no recibe ese texto", "pueden entonces conocer tu dirección IP", "por un relé de Meeshy"),
            "pt" to listOf("guarda nos seus servidores o texto do que foi dito", "Só as pessoas que participaram nessa chamada", "não a dos servidores do Meeshy", "o Meeshy não recebe esse texto", "podem então ficar a conhecer o seu endereço IP", "por um relé do Meeshy"),
        )
        assertThat(expected.keys).containsExactlyElementsIn(listOf<String?>(null) + writtenLocales)
        expected.forEach { (locale, phrases) ->
            val entries = Tree.entriesOf(locale, legal)
            assertWithMessage("values-$locale titre").that(entries.getValue("legal_tos_calls_title").text).isNotEmpty()
            val body = entries.getValue("legal_tos_calls_body").text.replace("\\'", "'")
            phrases.forEach { phrase -> assertWithMessage("values-$locale $phrase").that(body).contains(phrase) }
        }
    }

    @Test
    fun `german italian and arabic have no legal file and fall back to english`() {
        Tree.exemptedLegalLocales.forEach { locale ->
            assertWithMessage("values-$locale/$legal").that(Tree.files(locale).map { it.name }).doesNotContain(legal)
        }
    }

    @Test
    fun `the exemption file lists exactly those locales and only legal xml`() {
        val lines = File(Tree.androidRoot(), "app/src/test/resources/i18n/legal-locale-exemptions.txt").readLines()
            .map { it.substringBefore('#').trim() }.filter { it.isNotEmpty() }
        assertThat(lines.map { it.split(Regex("\\s+")) }.map { it[1] }.toSet()).containsExactly(legal)
        assertThat(lines.map { it.substringBefore(' ') }).containsExactlyElementsIn(Tree.exemptedLegalLocales)
    }
}
