package me.meeshy.app.session

import dagger.Component
import dagger.Module
import java.lang.reflect.Method
import java.lang.reflect.ParameterizedType

/**
 * Le graphe que Hilt a RÉELLEMENT généré pour l'application, lu dans ses classes compilées : ce qu'un module déclare ne
 * prouve pas que l'application l'installe, ni que l'ensemble qu'elle assemble porte sa contribution.
 */
internal object SingletonGraph {

    private const val ROOT_COMPONENT = "me.meeshy.app.MeeshyApplication_HiltComponents\$SingletonC"
    private const val GENERATED_GRAPH = "me.meeshy.app.DaggerMeeshyApplication_HiltComponents_SingletonC"

    /** Les modules installés dans le composant racine, par leur nom complet. */
    fun installedModules(): List<String> =
        Class.forName(ROOT_COMPONENT).getAnnotation(Component::class.java).modules.map { it.java }.flatMap(::withIncludes).map { it.name }

    /** Un module `internal` est installé par l'enveloppe publique que Hilt génère (`HiltWrapper_…`), qui l'inclut. */
    private fun withIncludes(module: Class<*>): List<Class<*>> =
        listOf(module) + module.getAnnotation(Module::class.java)?.includes.orEmpty().map { it.java }.flatMap(::withIncludes)

    /** Les classes générées qui assemblent le `Set<element>` du graphe. */
    fun assemblersOf(element: Class<*>): List<Class<*>> =
        classTree(Class.forName(GENERATED_GRAPH)).filter { type -> type.declaredMethods.any { returnsSetOf(element, it) } }

    private fun classTree(root: Class<*>): List<Class<*>> = listOf(root) + root.declaredClasses.flatMap(::classTree)

    private fun returnsSetOf(element: Class<*>, method: Method): Boolean {
        val type = method.genericReturnType as? ParameterizedType ?: return false
        return type.rawType == Set::class.java && type.actualTypeArguments.singleOrNull() == element
    }

    /** [type] appelle-t-il la classe [internalName] (`me/meeshy/…_…Factory`) ? */
    fun references(type: Class<*>, internalName: String): Boolean {
        val bytes = type.classLoader.getResourceAsStream(type.name.replace('.', '/') + ".class")?.use { it.readBytes() }
            ?: return false
        return String(bytes, Charsets.ISO_8859_1).contains(internalName)
    }
}
