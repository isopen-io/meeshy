plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.hilt)
    alias(libs.plugins.ksp)
}

android {
    namespace = "me.meeshy.feature.kernel"
    compileSdk = 37

    defaultConfig { minSdk = 26 }

    buildTypes { release { isMinifyEnabled = false } }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            isReturnDefaultValues = true
        }
    }
    sourceSets {
        getByName("test") {
            java.srcDir(rootProject.file("test-support/compose-robolectric/kotlin"))
            resources.srcDir(rootProject.file("test-support/compose-robolectric/resources"))
        }
    }
}

// KernelNoDiskTest lit les SOURCES de tout module qui importe le Kernel (#24584) : celles de tous les modules sont des
// entrées de la tâche de test, sinon un lot qui n'en touche qu'une trouverait la tâche à jour (cache de construction) et le
// témoin resterait vert sans l'avoir relue — une suite sautée est verte (#21126, relecture de la PR #24478).
apply(from = rootProject.file("gradle/source-guard-inputs.gradle.kts"))

// KernelNameInSevenLanguagesTest lit les textes de deux autres modules (#26175) : même raison, leurs ressources sont des entrées.
tasks.withType<Test>().configureEach {
    inputs.files(listOf("feature/settings", "sdk-ui").map { module -> rootProject.fileTree("$module/src/main/res") { include("values*/*.xml") } })
        .withPropertyName("kernelWrittenWords").withPathSensitivity(PathSensitivity.RELATIVE)
}

dependencies {
    implementation(project(":sdk-core"))
    implementation(project(":sdk-ui"))
    implementation(project(":core:common"))
    implementation(project(":core:kernel"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.bundles.compose)
    // Le média gardé se lit par OkHttp : lui seul coupe net une lecture annulée.
    implementation(libs.okhttp)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.hilt.navigation.compose)
    implementation(libs.androidx.lifecycle.process)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.robolectric)
    testImplementation(libs.turbine)
    testImplementation(libs.truth)
    testImplementation(libs.okhttp.mockwebserver)
    // Le refus d'une page de messages se joue avec l'exception que Retrofit lève (#26055).
    testImplementation(libs.retrofit)
    testImplementation(libs.mockk)
    // Le sceau d'un ajout sans code (#25158) s'exécute dans ces tests : même natif de bureau que `:core:kernel`.
    testImplementation(libs.libsignal.client)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
}
