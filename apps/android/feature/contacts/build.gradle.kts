plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.hilt)
    alias(libs.plugins.ksp)
}

android {
    namespace = "me.meeshy.feature.contacts"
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

val mapPhotosMode: String = providers.gradleProperty("meeshy.map.photos").getOrElse("off")
require(mapPhotosMode in setOf("off", "record")) { "meeshy.map.photos : « off » ou « record », pas « $mapPhotosMode »" }

tasks.withType<Test>().configureEach {
    systemProperty("meeshy.map.photos", mapPhotosMode)
    systemProperty("meeshy.map.photosDir", layout.buildDirectory.dir("outputs/map-photos").get().asFile.absolutePath)
    if (mapPhotosMode == "record") {
        systemProperty("roborazzi.test.record", "true")
        outputs.upToDateWhen { false }
    }
}

val profilePhotosMode: String = providers.gradleProperty("meeshy.profile.photos").getOrElse("off")
require(profilePhotosMode in setOf("off", "record")) { "meeshy.profile.photos : « off » ou « record », pas « $profilePhotosMode »" }

tasks.withType<Test>().configureEach {
    systemProperty("meeshy.profile.photos", profilePhotosMode)
    systemProperty("meeshy.profile.photosDir", layout.buildDirectory.dir("outputs/profile-photos").get().asFile.absolutePath)
    if (profilePhotosMode == "record") {
        systemProperty("roborazzi.test.record", "true")
        outputs.upToDateWhen { false }
    }
}

dependencies {
    implementation(project(":sdk-core"))
    implementation(project(":sdk-ui"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.bundles.compose)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.hilt.navigation.compose)
    implementation(libs.work.runtime)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.robolectric)
    testImplementation(libs.turbine)
    testImplementation(libs.truth)
    testImplementation(libs.mockk)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
}
