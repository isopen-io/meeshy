// Les gardes de source de :core:model lisent les sources de TOUS les modules d'apps/android et les fixtures
// partagées des lois d'apparence. Gradle ne le sait pas : sans cette déclaration, un écran qui change laisse la tâche
// de test « à jour » et le verdict de la garde sort du cache sans qu'elle relise rien (mesuré le 2026-12-07, #22623 :
// une hauteur de bannière en dur chez un hôte rendait exit 0, et deux rouges une fois la tâche forcée).
// Même raison pour les VECTEURS des lois de lecture (`packages/shared/fixtures/reading-modes/`, #25144) : les tests
// de parité les rejouent par chemin, et un cas modifié seul laissait la tâche « à jour » sans rejouer la parité.
// Appliqué par :core:model et par scripts/jvm-check. Le périmètre est celui que les gardes parcourent.

val guardedAndroidRoot: File = generateSequence(projectDir) { it.parentFile }
    .first { File(it, "scripts/check-file-budget.sh").isFile && File(it, "settings.gradle.kts").isFile }

val guardedSharedFixtures: File = generateSequence(projectDir) { it.parentFile }
    .map { File(it, "packages/shared/design/appearance") }
    .first { it.isDirectory }

val guardedReadingVectors: File = generateSequence(projectDir) { it.parentFile }
    .map { File(it, "packages/shared/fixtures/reading-modes") }
    .first { it.isDirectory }

tasks.withType<Test>().configureEach {
    inputs.files(
        fileTree(guardedAndroidRoot) {
            include("**/src/main/**/*.kt")
            exclude("**/build/**", "**/.gradle/**", "**/.git/**", "**/node_modules/**")
        },
    ).withPropertyName("guardedAndroidSources").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.files(fileTree(guardedSharedFixtures) { include("*.json") })
        .withPropertyName("guardedSharedFixtures").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.files(fileTree(guardedReadingVectors) { include("*.json") })
        .withPropertyName("guardedReadingVectors").withPathSensitivity(PathSensitivity.RELATIVE)
}
