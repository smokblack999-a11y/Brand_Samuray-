package com.samurai.whatsapp

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ScreenshotProtectionTest {
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Before
    fun setUp() = ScreenshotProtection.clearForTest(context)

    @After
    fun tearDown() = ScreenshotProtection.clearForTest(context)

    @Test
    fun defaultsOff() {
        assertFalse(ScreenshotProtection.isEnabled(context))
    }

    @Test
    fun togglesAndPersists() {
        ScreenshotProtection.setEnabled(context, true)
        assertTrue(ScreenshotProtection.isEnabled(context))
        ScreenshotProtection.setEnabled(context, false)
        assertFalse(ScreenshotProtection.isEnabled(context))
    }
}
