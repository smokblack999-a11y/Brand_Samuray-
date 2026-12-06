package com.samurai.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class X10CommandRouterTest {
    private val apps = listOf(
        X10AppTarget("Telegram", "org.telegram.messenger"),
        X10AppTarget("Camera", "com.android.camera")
    )

    @Test
    fun recognizesLaunchCommandByLabel() {
        val result = X10CommandRouter.resolve("открой Telegram", apps)
        assertTrue(result is X10LocalCommand.LaunchApp)
        assertEquals("org.telegram.messenger", (result as X10LocalCommand.LaunchApp).target.packageName)
    }

    @Test
    fun recognizesRussianTelegramAlias() {
        val result = X10CommandRouter.resolve("открой телеграм", apps)
        assertTrue(result is X10LocalCommand.LaunchApp)
        assertEquals("org.telegram.messenger", (result as X10LocalCommand.LaunchApp).target.packageName)
    }

    @Test
    fun recognizesLaunchCommandByPackageName() {
        val result = X10CommandRouter.resolve("launch org.telegram.messenger", apps)
        assertTrue(result is X10LocalCommand.LaunchApp)
    }

    @Test
    fun recognizesSystemSettingsShortcut() {
        assertTrue(X10CommandRouter.resolve("открой настройки", apps) is X10LocalCommand.OpenSettings)
    }

    @Test
    fun recognizesLocalAppSearch() {
        val result = X10CommandRouter.resolve("найди камера", apps)
        assertEquals("камера", (result as X10LocalCommand.SearchApps).query)
    }

    @Test
    fun rejectsBlankAndUnknownCommands() {
        assertTrue(X10CommandRouter.resolve("   ", apps) is X10LocalCommand.Unknown)
        assertTrue(X10CommandRouter.resolve("запусти несуществующее приложение", apps) is X10LocalCommand.Unknown)
    }
}
