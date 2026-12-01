package com.samurai.whatsapp

import android.content.Intent
import android.content.pm.PackageManager
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LauncherActivityTest {

    @Test
    fun tacticalDashboardShowsPrimaryCommandModules() {
        ActivityScenario.launch(LauncherActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val root = activity.findViewById<ViewGroup>(android.R.id.content)
                assertTrue(containsText(root, "TACTICAL COMMAND"))
                assertTrue(containsText(root, "WHATSAPP HYBRID"))
                assertTrue(containsText(root, "GHOST SHIELD"))
                assertTrue(containsText(root, "APP MATRIX"))
                assertTrue(containsText(root, "REVENUE CENTER"))
            }
        }
    }

    @Test
    fun launcherIsDeclaredAsOptionalAndroidHomeActivity() {
        val context = androidx.test.core.app.ApplicationProvider
            .getApplicationContext<android.content.Context>()
        val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val candidates = context.packageManager.queryIntentActivities(
            homeIntent,
            PackageManager.MATCH_DEFAULT_ONLY
        )
        assertTrue(candidates.any {
            it.activityInfo.packageName == context.packageName &&
                it.activityInfo.name == LauncherActivity::class.java.name
        })
    }

    private fun containsText(view: View, expected: String): Boolean {
        if (view is TextView && view.text?.toString()?.contains(expected, ignoreCase = true) == true) {
            return true
        }
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                if (containsText(view.getChildAt(index), expected)) return true
            }
        }
        return false
    }
}
