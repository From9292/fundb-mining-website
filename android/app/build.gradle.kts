import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val trustWalletPackagesToken = providers.environmentVariable("TRUST_WALLET_PACKAGES_TOKEN").orNull

android {
    namespace = "com.fundb.mining"
    compileSdk = 35

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "com.fundb.mining"
        minSdk = 24
        targetSdk = 35
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 4
        versionName = "1.0.2"
        resValue("string", "app_name", "FundB Secure Preview")
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (!keystorePath.isNullOrBlank()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("debug") {
            // Keep the password-protected staging wallet side-by-side with the
            // user's existing preview app until a stable release signing key is configured.
            applicationIdSuffix = ".securepreview"
            versionNameSuffix = "-securepreview"
        }
        getByName("release") {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
        }
        create("securePreview") {
            // One-time migration package: a new application ID avoids replacing the
            // old debug-signed preview, while the protected FundB release key gives
            // this package a stable signer for all future updates.
            initWith(getByName("release"))
            applicationIdSuffix = ".securepreview2"
            versionNameSuffix = "-securepreview2"
            resValue("string", "app_name", "FundB Wallet Migration")
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            matchingFallbacks += listOf("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    // Turnkey HPKE import encryption; plaintext SafePal recovery words never leave the Android process.
    implementation("com.turnkey:crypto:1.0.2")
    implementation("androidx.biometric:biometric:1.1.0")
    // Keep Activity Result APIs compatible with the FragmentActivity lint contract.
    implementation("androidx.fragment:fragment-ktx:1.8.6")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.6.1")
    implementation("com.google.android.gms:play-services-ads:25.5.0")
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    implementation("com.google.zxing:core:3.5.3")
    if (!trustWalletPackagesToken.isNullOrBlank()) {
        implementation("com.trustwallet:wallet-core:4.11.2")
    }
}

// Staging build verification marker; no runtime behavior changes.
