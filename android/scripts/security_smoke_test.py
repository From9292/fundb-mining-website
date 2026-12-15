#!/usr/bin/env python3
"""Static safety regression checks for the FundB Android preview host.

These checks protect the deliberately limited WebView wrapper. They are not
a penetration test, cryptographic audit, or proof of runtime security.
"""
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID_NS = "{http://schemas.android.com/apk/res/android}"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> int:
    manifest_path = ROOT / "app/src/main/AndroidManifest.xml"
    activity_path = ROOT / "app/src/main/java/com/fundb/mining/MainActivity.kt"
    gradle_path = ROOT / "app/build.gradle.kts"
    wallet_policy_path = ROOT / "wallet/SECURITY_DESIGN.md"

    manifest = ET.parse(manifest_path).getroot()
    permissions = {
        node.attrib.get(ANDROID_NS + "name")
        for node in manifest.findall("uses-permission")
    }
    require(permissions == {"android.permission.INTERNET"},
            f"Unexpected Android permissions: {sorted(permissions)}")

    app = manifest.find("application")
    require(app is not None, "Manifest application element is missing")
    require(app.attrib.get(ANDROID_NS + "allowBackup") == "false",
            "Android backup must remain disabled")
    require(app.attrib.get(ANDROID_NS + "usesCleartextTraffic") == "false",
            "Cleartext network traffic must remain disabled")
    require(app.attrib.get(ANDROID_NS + "debuggable") != "true",
            "Do not enable debuggable in the manifest")
    require(app.attrib.get(ANDROID_NS + "icon") == "@mipmap/ic_launcher",
            "FundB launcher icon must be declared in the manifest")
    icon_path = ROOT / "app/src/main/res/mipmap-anydpi/ic_launcher.xml"
    adaptive_icon_path = ROOT / "app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml"
    foreground_path = ROOT / "app/src/main/res/drawable/ic_launcher_foreground.xml"
    require(icon_path.is_file() and adaptive_icon_path.is_file()
            and foreground_path.is_file(),
            "Legacy and adaptive FundB launcher icon resources must exist")
    adaptive_icon = ET.parse(adaptive_icon_path).getroot()
    require(adaptive_icon.tag == "adaptive-icon",
            "Android 8+ launcher icon must use an adaptive-icon resource")

    activity = app.find("activity")
    require(activity is not None, "Launcher activity is missing")
    require(activity.attrib.get(ANDROID_NS + "exported") == "true",
            "Launcher activity must explicitly declare exported=true")
    actions = {
        node.attrib.get(ANDROID_NS + "name")
        for node in activity.findall("./intent-filter/action")
    }
    categories = {
        node.attrib.get(ANDROID_NS + "name")
        for node in activity.findall("./intent-filter/category")
    }
    require(actions == {"android.intent.action.MAIN"}
            and categories == {"android.intent.category.LAUNCHER"},
            "Only the standard launcher intent should be declared")

    source = activity_path.read_text(encoding="utf-8")
    require('uri.scheme == "https" && uri.host == appHost' in source,
            "Only the exact HTTPS FundB host may load inside the WebView")
    require("SslErrorHandler" in source and "handler.cancel()" in source,
            "TLS errors must be rejected")
    require("handler.proceed()" not in source,
            "TLS errors must never be bypassed")
    require("WebSettings.MIXED_CONTENT_NEVER_ALLOW" in source,
            "Mixed content must remain blocked")
    require("allowFileAccess = false" in source
            and "allowContentAccess = false" in source,
            "WebView file and content access must remain disabled")
    require("addJavascriptInterface" not in source,
            "Do not expose a JavaScript-to-native bridge")
    require("Intent.ACTION_VIEW" in source,
            "External web links must be handed to the Android browser")
    require("https://" in source,
            "The configured app origin must use HTTPS")
    require("fundb_native_wallet" in source and "WalletActivity::class.java" in source,
            "Native wallet route must be handled internally by the Android host")
    vault_path = ROOT / "app/src/main/java/com/fundb/mining/EncryptedSeedVault.kt"
    require(vault_path.is_file(),
            "Native Android Keystore wallet vault foundation must exist")
    vault = vault_path.read_text(encoding="utf-8")
    for required in ("AndroidKeyStore", "AES/GCM/NoPadding",
                     "KeyGenParameterSpec", "setRandomizedEncryptionRequired(true)",
                     "GCMParameterSpec", "AtomicFile", "context.noBackupFilesDir",
                     "updateAAD", "fun delete()", "envelope.fill(0)",
                     "encrypted.fill(0)"):
        require(required in vault,
                f"Encrypted wallet vault is missing required safeguard: {required}")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "SharedPreferences",
                      "addJavascriptInterface", "https://", "http://"):
        require(forbidden not in vault,
                f"Wallet secret vault must not log, use browser storage, or access network: {forbidden}")
    require("Mnemonic(" not in vault and "HDWallet(" not in vault
            and "eth_sendRawTransaction" not in vault,
            "Encrypted storage foundation must not create wallets or broadcast transactions")

    wallet_activity_path = ROOT / "app/src/main/java/com/fundb/mining/WalletActivity.kt"
    require(wallet_activity_path.is_file(),
            "Native wallet readiness screen must be included in the Android app")
    wallet_activity = wallet_activity_path.read_text(encoding="utf-8")
    for forbidden in ("Mnemonic(", "HDWallet(", "PrivateKey", "SecretKey",
                      "addJavascriptInterface", "eth_sendRawTransaction"):
        require(forbidden not in wallet_activity,
                f"Wallet readiness screen must not create or expose key material: {forbidden}")
    require("BNB Smart Chain Testnet" in wallet_activity
            and "Chain ID: 97" in wallet_activity
            and "Wallet setup is not enabled yet" in wallet_activity,
            "Native wallet screen must clearly identify the testnet and disabled state")

    # Wallet remains design-only: no keys, mnemonics, or signing APIs may
    # accidentally appear in the WebView host while the wallet is disabled.
    for forbidden in ("PrivateKey", "SecretKey", "Mnemonic", "signTransaction", "eth_sendRawTransaction"):
        require(forbidden not in source,
                f"Wallet functionality is not approved in the WebView host: {forbidden}")
    require(wallet_policy_path.is_file(),
            "Wallet security design and release gates must be documented")
    wallet_policy = wallet_policy_path.read_text(encoding="utf-8")
    for required in ("design-only / wallet disabled", "Android Keystore",
                     "Never transmit it", "Independent review",
                     "Explicitly disabled until every gate is passed"):
        require(required in wallet_policy,
                f"Wallet security policy is missing required safeguard: {required}")

    # Keep the native AdMob test panel in debug builds only and use Google's
    # official sample rewarded-ad unit. A test callback must never credit users.
    test_ad_unit = "ca-app-pub-3940256099942544/5224354917"
    require(test_ad_unit in source,
            "Android preview must use Google's official sample rewarded-ad unit")
    require("if (BuildConfig.DEBUG)" in source
            and "FUNDB ADMOB TEST — DEBUG BUILD" in source,
            "AdMob test controls must be visibly restricted to debug builds")
    require("if (!BuildConfig.DEBUG) return" in source,
            "Rewarded test ads must not load in release builds")
    require("Intentionally no points, wallet balance, or mining credit" in source,
            "Google test ad callbacks must never credit FundB rewards")
    ad_unit_ids = set(re.findall(r"ca-app-pub-[0-9]+/[0-9]+", source))
    require(ad_unit_ids == {test_ad_unit},
            f"Only Google's sample rewarded-ad unit may appear in Android source: {sorted(ad_unit_ids)}")
    app_id_meta = app.find("meta-data[@android:name='com.google.android.gms.ads.APPLICATION_ID']", {"android": "http://schemas.android.com/apk/res/android"})
    require(app_id_meta is not None
            and re.fullmatch(r"ca-app-pub-[0-9]+~[0-9]+",
                             app_id_meta.attrib.get(ANDROID_NS + "value", "")) is not None,
            "Google Mobile Ads application ID must be declared in the manifest")

    gradle = gradle_path.read_text(encoding="utf-8")
    settings_path = ROOT / "settings.gradle.kts"
    workflow_path = ROOT.parent / ".github/workflows/android-build.yml"
    settings = settings_path.read_text(encoding="utf-8")
    workflow = workflow_path.read_text(encoding="utf-8")
    require("https://maven.pkg.github.com/trustwallet/wallet-core" in settings
            and "TRUST_WALLET_PACKAGES_TOKEN" in settings
            and "credentials" in settings,
            "Trust Wallet GitHub Packages must use environment-based credentials")
    require('com.trustwallet:wallet-core:4.11.2' in gradle
            and 'if (!trustWalletPackagesToken.isNullOrBlank())' in gradle,
            "Trust Wallet Core dependency must be pinned and enabled only when the Actions token exists")
    require("secrets.TRUST_WALLET_PACKAGES_TOKEN" in workflow
            and "TRUST_WALLET_PACKAGES_USERNAME: From9292" in workflow,
            "Android CI must pass the package token as a scoped environment secret")
    require("ghp_" not in settings + gradle + workflow,
            "Never hardcode a GitHub personal access token in source")
    require('implementation("com.google.android.gms:play-services-ads:' in gradle,
            "Google Mobile Ads SDK dependency must be present")
    require(re.search(r"minSdk\s*=\s*24", gradle) is not None,
            "Minimum Android SDK must remain 24 for Google Mobile Ads compatibility")
    require(re.search(r"targetSdk\s*=\s*35", gradle) is not None,
            "Target SDK must remain explicitly configured")

    # Guard the product decisions the owner explicitly asked us to preserve.
    website_path = ROOT.parent / "index.html"
    require(website_path.is_file(), "FundB website entry point must exist")
    website = website_path.read_text(encoding="utf-8")
    require('id="balance">FUNDB $0.00' in website,
            "Dashboard must continue to display FUNDB $0.00")
    require("FundB Points" not in website,
            "Do not expose a FundB Points label on the dashboard")
    wallet_start = website.find('<section id="wallet"')
    require(wallet_start >= 0,
            "FundB Wallet preview section must remain present")
    wallet_section = website[wallet_start:website.find("</section>", wallet_start)]
    require("PREVIEW ONLY" in wallet_section
            and "No live wallet, deposit address, custody, transfer, swap or withdrawal service is enabled." in wallet_section
            and "Do not send funds to any address claiming to be your FundB wallet." in wallet_section
            and "Deposit addresses are not available" in wallet_section
            and "Transfers are not available" in wallet_section,
            "Wallet must remain clearly preview-only with no live address or transfer claims")

    print("FundB Android static safety checks: PASS")
    print("Scope: manifest permissions, launcher icon, network policy, WebView boundaries, TLS handling, SDK levels, wallet-disabled policy")
    print("Note: static checks do not replace device testing or an independent security review.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, OSError, ET.ParseError) as error:
        print(f"FundB Android static safety checks: FAIL: {error}", file=sys.stderr)
        raise SystemExit(1)
