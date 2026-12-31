package me.meeshy.sdk.lock

import android.content.Context
import android.content.SharedPreferences
import io.mockk.every
import io.mockk.mockk

/** Les préférences d'un appareil : ce qui y est écrit se relit au lancement suivant ([context]). */
internal class DevicePreferences {
    private val files = mutableMapOf<String, FilePreferences>()

    val context: Context = mockk {
        every { applicationContext } answers { this@mockk }
        every { getSharedPreferences(any<String>(), any()) } answers { file(firstArg()) }
    }

    fun file(name: String): SharedPreferences = files.getOrPut(name, ::FilePreferences)
}

private class FilePreferences : SharedPreferences {
    private val values = mutableMapOf<String, Any?>()

    override fun getAll(): MutableMap<String, *> = values.toMutableMap()
    override fun contains(key: String): Boolean = key in values

    private inline fun <reified T> read(key: String, fallback: T): T = (values[key] as? T) ?: fallback
    override fun getString(key: String, defValue: String?): String? = read(key, defValue)
    override fun getStringSet(key: String, defValues: MutableSet<String>?): MutableSet<String>? = read(key, defValues)
    override fun getInt(key: String, defValue: Int): Int = read(key, defValue)
    override fun getLong(key: String, defValue: Long): Long = read(key, defValue)
    override fun getFloat(key: String, defValue: Float): Float = read(key, defValue)
    override fun getBoolean(key: String, defValue: Boolean): Boolean = read(key, defValue)

    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit

    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
        private val changes = mutableListOf<() -> Unit>()

        private fun change(block: () -> Unit) = apply { changes += block }
        private fun set(key: String, value: Any?) = change { if (value == null) values.remove(key) else values[key] = value }

        override fun putString(key: String, value: String?) = set(key, value)
        override fun putStringSet(key: String, value: MutableSet<String>?) = set(key, value?.toMutableSet())
        override fun putInt(key: String, value: Int) = set(key, value)
        override fun putLong(key: String, value: Long) = set(key, value)
        override fun putFloat(key: String, value: Float) = set(key, value)
        override fun putBoolean(key: String, value: Boolean) = set(key, value)
        override fun remove(key: String) = set(key, null)
        override fun clear() = change(values::clear)
        override fun apply() = changes.forEach { it() }
        override fun commit(): Boolean = true.also { apply() }
    }
}
