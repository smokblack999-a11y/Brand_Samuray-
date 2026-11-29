package com.samurai.whatsapp

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Switch
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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

    @Test
    fun settingsSwitchAppliesSecureWindowFlagAndSurvivesActivityRecreation() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val protectionSwitch = findProtectionSwitch(activity.window.decorView)
                assertNotNull("Screenshot protection switch must be present in the UI", protectionSwitch)
                if (!protectionSwitch!!.isChecked) {
                    protectionSwitch.performClick()
                }
                assertTrue(ScreenshotProtection.isEnabled(activity))
                assertTrue(
                    "Enabling screenshot protection must set FLAG_SECURE on the Activity window",
                    activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
                )
            }

            scenario.recreate()

            scenario.onActivity { activity ->
                assertTrue("The setting must persist after Activity recreation", ScreenshotProtection.isEnabled(activity))
                assertTrue(
                    "FLAG_SECURE must be restored when the Activity resumes",
                    activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
                )
            }
        }
    }

    private fun findProtectionSwitch(view: View): Switch? {
        if (view is Switch && view.text.toString() == "Блокировать скриншоты и запись экрана") {
            return view
        }
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findProtectionSwitch(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }
}
