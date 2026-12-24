import org.gradle.api.tasks.Exec

plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.serialization)
}

// My Kernel côté Android (#21489, parité #23825) : le miroir Kotlin de `packages/MeeshySDK/Sources/MeeshySDK/Kernel`.
// Aucun import `android.*` dans `src/main` : le module se compile et se teste aussi sur une JVM nue
// (`./meeshy.sh jvm-check`). Le client OPAQUE est NATIF (packages/KernelOpaque/rust, opaque-ke via UniFFI),
// construit depuis les sources du dépôt par `buildKernelOpaque` : une libkernel_opaque_ffi.so par ABI pour
// l'APK, et la bibliothèque HÔTE que les tests JVM chargent par JNA.
android {
    namespace = "me.meeshy.core.kernel"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    sourceSets {
        getByName("main") {
            // La liaison UniFFI est GÉNÉRÉE (uniffi-bindgen) : hors de src/main, donc hors du budget de taille,
            // et `buildKernelOpaque` vérifie qu'elle est bien celle que le crate produit.
            kotlin.srcDir("src/generated/kotlin")
            jniLibs.srcDir(layout.buildDirectory.dir("kernel-opaque/jniLibs"))
        }
    }
    testOptions {
        unitTests.all { test ->
            test.systemProperty("jna.library.path", layout.buildDirectory.dir("kernel-opaque/host").get().asFile.absolutePath)
        }
    }
}

val kernelOpaqueCrate = rootDir.resolve("../../packages/KernelOpaque")
val kernelOpaqueOut = layout.buildDirectory.dir("kernel-opaque")
val cargoAvailable = listOf(System.getenv("HOME") + "/.cargo/bin/cargo", "/usr/local/bin/cargo", "/usr/bin/cargo")
    .any { file(it).canExecute() } || (System.getenv("PATH") ?: "").split(File.pathSeparator).any { File(it, "cargo").canExecute() }
val onCi = System.getenv("CI") == "true"

// Sans cargo, un poste construit l'app sans Kernel (l'écran le dit indisponible) ; la CI, elle, échoue :
// une APK sans sa bibliothèque native ne doit jamais sortir d'une chaîne de livraison.
val buildKernelOpaque by tasks.registering(Exec::class) {
    description = "Construit libkernel_opaque_ffi.so (ABI Android + hôte) depuis packages/KernelOpaque/rust"
    inputs.dir(kernelOpaqueCrate.resolve("rust/src"))
    inputs.files(kernelOpaqueCrate.resolve("rust/Cargo.toml"), kernelOpaqueCrate.resolve("rust/Cargo.lock"), kernelOpaqueCrate.resolve("rust/rust-toolchain.toml"))
    inputs.file(kernelOpaqueCrate.resolve("scripts/build-kernel-opaque-android.sh"))
    outputs.dir(kernelOpaqueOut)
    onlyIf { cargoAvailable || onCi }
    val out = kernelOpaqueOut.get().asFile
    val committed = file("src/generated/kotlin/uniffi/kernel_opaque_ffi/kernel_opaque_ffi.kt")
    inputs.file(committed)
    commandLine(
        "bash", kernelOpaqueCrate.resolve("scripts/build-kernel-opaque-android.sh").absolutePath,
        out.absolutePath, "--bindings", out.resolve("bindings").absolutePath,
    )
    doLast {
        val generated = out.resolve("bindings/uniffi/kernel_opaque_ffi/kernel_opaque_ffi.kt")
        if (generated.readText() != committed.readText()) {
            throw GradleException(
                "core:kernel — la liaison UniFFI committée a dérivé du crate : copier $generated vers $committed",
            )
        }
    }
}
if (!cargoAvailable && !onCi) {
    logger.warn("core:kernel — cargo absent : l'APK de ce poste n'embarque pas le client OPAQUE (My Kernel indisponible).")
}
tasks.named("preBuild") { dependsOn(buildKernelOpaque) }

dependencies {
    api(project(":core:model"))
    implementation(project(":core:crypto"))
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.core)
    implementation("net.java.dev.jna:jna:${libs.versions.jna.get()}@aar")
    // Le sceau HPKE d'un ajout sans code (#25158), et rien d'autre : `:core:e2ee` reste hors de ce module.
    implementation(libs.libsignal.android)

    testImplementation(libs.jna)
    // Le natif de bureau que les tests JVM chargent, comme `:core:e2ee`.
    testImplementation(libs.libsignal.client)
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.kotlinx.coroutines.test)
}
