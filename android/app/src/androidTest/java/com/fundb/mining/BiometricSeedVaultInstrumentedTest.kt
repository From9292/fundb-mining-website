package com.fundb.mining

import android.content.Context
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Uses synthetic data only; no real recovery phrase or biometric secret is used. */
@RunWith(AndroidJUnit4::class)
class BiometricSeedVaultInstrumentedTest {
    private lateinit var context: Context
    private lateinit var biometric: BiometricSeedVault
    private lateinit var password: PasswordProtectedSeedVault

    @Before fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        biometric = BiometricSeedVault(context)
        password = PasswordProtectedSeedVault(context)
        biometric.delete()
        password.delete()
    }

    @After fun tearDown() {
        biometric.delete()
        password.delete()
    }

    @Test fun biometricEnvelopeIsOptInAndNotCreatedForAnEmptyWallet() {
        assertFalse(biometric.exists())
    }

    @Test fun missingBiometricEnvelopeFailsClosed() {
        assertThrows(Exception::class.java) { biometric.prepareDecryption() }
        assertFalse(biometric.exists())
    }

    @Test fun passwordFallbackRemainsReadableWhenBiometricCopyIsDisabled() {
        val fixture = "synthetic-fundb-wallet-fallback".toByteArray(Charsets.UTF_8)
        val pass = "synthetic-test-password-2026".toCharArray()
        try {
            password.store(fixture, pass)
            biometric.delete()
            assertTrue(password.exists())
            val recovered = password.load(pass)
            assertArrayEquals(fixture, recovered)
            recovered.fill(0)
        } finally {
            fixture.fill(0)
            pass.fill('\u0000')
        }
    }

    @Test fun deviceCapabilityCheckIsSafeAcrossSupportedAndroidVersions() {
        assertNotNull(BiometricManager.from(context))
        val available = biometric.isAvailable(context)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            assertFalse(available)
        }
        // On API 30+ the result depends on emulator/device enrollment. The call
        // itself must be safe; physical biometric verification remains separate.
    }
}
