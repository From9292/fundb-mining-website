pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
val trustWalletPackagesToken = providers.environmentVariable("TRUST_WALLET_PACKAGES_TOKEN").orNull
val trustWalletPackagesUsername = providers.environmentVariable("TRUST_WALLET_PACKAGES_USERNAME").orNull ?: "From9292"

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        if (!trustWalletPackagesToken.isNullOrBlank()) {
            maven {
                name = "TrustWalletGitHubPackages"
                url = uri("https://maven.pkg.github.com/trustwallet/wallet-core")
                credentials {
                    username = trustWalletPackagesUsername
                    password = trustWalletPackagesToken
                }
                content {
                    includeGroup("com.trustwallet")
                }
            }
        }
    }
}
rootProject.name = "FundBMiningAndroid"
include(":app")
