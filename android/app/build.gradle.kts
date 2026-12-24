import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// The personal signing key lives outside git (README, "Signing").
val signing = Properties().apply {
    rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

android {
    namespace = "app.clipforge.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.clipforge.android"
        minSdk = 31 // Real backdrop blur (RenderEffect) starts here.
        targetSdk = 36
        versionCode = 24
        versionName = "1.18.0"
    }

    // The very files the export burns captions with, so the phone's preview draws the same letters.
    sourceSets["main"].assets.srcDir("../../public/fonts")

    testOptions.unitTests {
        isIncludeAndroidResources = true
        all {
            it.systemProperty("robolectric.graphicsMode", "NATIVE")
            it.systemProperty("screens", if (project.hasProperty("screens")) "on" else "off")
            // Robolectric fetches a whole Android to draw them: only with -Pscreens.
            if (!project.hasProperty("screens")) it.exclude("**/ScreensTest*")
            if (!project.hasProperty("screens")) { it.exclude("**/PagesTest*"); it.exclude("**/NotifierTest*"); it.exclude("**/DeckTest*"); it.exclude("**/WritingTest*") }
            // The app's calls against a running ClipForge (ServerTest): -Pserver=http://127.0.0.1:3000
            if (project.hasProperty("server")) it.systemProperty("server", project.property("server")!!) else { it.exclude("**/ServerTest*"); it.exclude("**/LivePagesTest*") }
            for (key in listOf("clip", "page")) if (project.hasProperty(key)) it.systemProperty(key, project.property(key)!!)
            it.systemProperty("screens.dir", rootProject.file("build/screens").absolutePath)
            // Where Robolectric downloads its Android jars, when Maven Central is out of reach: -ProbolectricRepo=<url>
            project.findProperty("robolectricRepo")?.let { url -> it.systemProperty("robolectric.dependency.repo.url", url.toString()) }
        }
    }

    signingConfigs {
        // One debug key for every machine and CI, kept out of git (android/README.md, "Signing"): the phone
        // updates itself from the server (data/Updater.kt), and Android installs an update only when it is
        // signed with the same key. Without the file, the machine's own debug key signs.
        if (rootProject.file("debug.keystore").exists()) getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (signing.isNotEmpty()) create("personal") {
            storeFile = rootProject.file(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("personal")
        }
        // The build phones get (and the server bundles). Optimised like release: a debuggable build runs
        // Compose several times slower and ignores the libraries' baseline profiles. Same package and key as
        // before, so it installs over the earlier builds.
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = false
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging { resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}") }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.coroutines.android)
    implementation(libs.serialization.json)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.runtime)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.coil.okhttp)
    implementation(libs.haze)
    implementation(libs.okhttp)
    implementation(libs.firebase.messaging)
    testImplementation(libs.junit)
    // Screenshots of the screens on the JVM (ScreensTest): ./gradlew testDebugUnitTest -Pscreens
    testImplementation("org.robolectric:robolectric:4.15.1")
    testImplementation(platform(libs.compose.bom))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
