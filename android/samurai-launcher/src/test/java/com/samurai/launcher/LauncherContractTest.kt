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
    fun launcherSourceDoesNotDeclareNetworkOrTelemetryCapabilities() {
        val source = File("src/main/java/com/samurai/launcher/LauncherActivity.kt").readText()
        assertFalse(source.contains("INTERNET"))
        assertFalse(source.contains("Firebase"))
        assertFalse(source.contains("analytics"))
    }
}