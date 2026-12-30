package com.samurai.launcher

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class LauncherContractTest {
    @Test
    fun launcherManifestUsesHomeAndLauncherCategoriesWithoutBroadPackagePermission() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android.intent.category.HOME"))
        assertTrue(manifest.contains("android.intent.category.DEFAULT"))
        assertTrue(manifest.contains("android.intent.category.LAUNCHER"))
        assertFalse(manifest.contains("QUERY_ALL_PACKAGES"))
    }

    @Test
    fun cameraShortcutOpensNativeSamuraiOsCameraAndGalleryApp() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("CAMERA + GPS"))
        assertTrue(source.contains("launchPackage(\"com.samuraios.app\")"))
    }

    @Test
    fun appSearchIncludesPackageIdentifiers() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("it.packageName.lowercase(Locale.getDefault()).contains(normalized)"))
    }

    @Test
    fun favoritesPersistInUserPinnedOrder() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("favorites_ordered"))
        assertTrue(source.contains("favorites.joinToString"))
        assertFalse(source.contains("putStringSet(\"favorites\""))
    }

    @Test
    fun launcherAppliesSystemAndKeyboardInsets() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("WindowCompat.setDecorFitsSystemWindows(window, false)"))
        assertTrue(source.contains("WindowInsetsCompat.Type.systemBars()"))
        assertTrue(source.contains("WindowInsetsCompat.Type.ime()"))
    }

    @Test
    fun launcherDoesNotFinishWhenBackIsPressedOnHome() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("override fun onBackPressed()"))
        assertTrue(source.contains("A HOME launcher should remain on the home screen"))
    }

    @Test
    fun launcherSourceDoesNotDeclareNetworkOrTelemetryCapabilities() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertFalse(source.contains("INTERNET"))
        assertFalse(source.contains("Firebase"))
        assertFalse(source.contains("analytics"))
    }
    @Test
    fun missionProfileSelectorPersistsOnlyLocalProfileSelection() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertTrue(source.contains("MISSION PROFILES"))
        assertTrue(source.contains("selected_mode_profile_id"))
        assertTrue(source.contains("Core execution is not connected"))
        assertTrue(source.contains("renderModeProfiles()"))
    }

}