package me.meeshy.sdk.e2ee.libsignal

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.core.e2ee.vault.RecordId
import me.meeshy.core.e2ee.vault.RecordKind
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.SQLiteMode

/**
 * Le stockage durable du coffre s'OUVRE sur le SQLite d'Android (#14617) : `PRAGMA secure_delete = ON` rend une ligne, et
 * `execSQL` refuse une instruction qui en rend une. Le coffre levait à chaque ouverture, et aucun Android ne s'enrôlait.
 */
@RunWith(RobolectricTestRunner::class)
@SQLiteMode(SQLiteMode.Mode.NATIVE)
class SqliteRecordBackendTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val file = File(context.noBackupFilesDir, "e2ee/vault.db").also { it.parentFile?.mkdirs() }
    private val id = RecordId(RecordKind.PLAINTEXT, "m1")

    @Test
    fun `a record survives a reopening of the vault`() {
        SqliteRecordBackend(context, file).commit(mapOf(id to byteArrayOf(1, 2, 3)), clearFirst = false)

        val reopened = SqliteRecordBackend(context, file)

        assertThat(reopened.load(RecordKind.PLAINTEXT, "m1")).isEqualTo(byteArrayOf(1, 2, 3))
        assertThat(reopened.keys(RecordKind.PLAINTEXT)).containsExactly("m1")
        assertThat(reopened.keys(RecordKind.SIGNAL_RECEIVED)).isEmpty()
    }

    @Test
    fun `an erased record leaves no byte of it in the file`() {
        val secret = "un-secret-qui-ne-doit-pas-rester".toByteArray()
        val backend = SqliteRecordBackend(context, file)
        backend.commit(mapOf(id to secret), clearFirst = false)

        backend.commit(mapOf(id to null), clearFirst = false)

        SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READWRITE)
            .use { db -> db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null).use { it.moveToFirst() } }
        assertThat(backend.load(RecordKind.PLAINTEXT, "m1")).isNull()
        assertThat(String(file.readBytes(), Charsets.ISO_8859_1)).doesNotContain(String(secret, Charsets.ISO_8859_1))
    }
}
