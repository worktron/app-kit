// The calls plugin's Android half (src/main/java), which Tauri's Android build takes in from the plugin's build.rs. It
// brings Firebase's messaging library and no Firebase file: an app gives its project's values as string resources
// (README's "Calls"), and one that gives none builds and does not ring.
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.kit.calls"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("com.google.firebase:firebase-messaging:26.0.3")
    implementation(project(":tauri-android"))
    testImplementation("junit:junit:4.13.2")
    // Android's own JSON is not there in a test on the Mac.
    testImplementation("org.json:json:20250517")
}
