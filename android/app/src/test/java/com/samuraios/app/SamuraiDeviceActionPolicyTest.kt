package com.samuraios.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SamuraiDeviceActionPolicyTest {
    @Test fun acceptsWellFormedPackageNames() {
        assertTrue(SamuraiDeviceActionPolicy.validPackageName("com.example.app"))
        assertTrue(SamuraiDeviceActionPolicy.validPackageName("com.samsung.android.settings"))
    }

    @Test fun rejectsMalformedPackageNames() {
        listOf("", "com", ".com.app", "com..app", "com.example.", "com.example.app;evil", "com.example app")
            .forEach { assertFalse("accepted: $it", SamuraiDeviceActionPolicy.validPackageName(it)) }
    }

    @Test fun textInputIsBoundedAndRejectsNul() {
        assertTrue(SamuraiDeviceActionPolicy.validTextInput("hello"))
        assertFalse(SamuraiDeviceActionPolicy.validTextInput(""))
        assertFalse(SamuraiDeviceActionPolicy.validTextInput("x".repeat(2049)))
        assertFalse(SamuraiDeviceActionPolicy.validTextInput("bad\u0000text"))
    }

    @Test fun swipeMustStayInsideScreenAndHaveSafeDuration() {
        assertTrue(SamuraiDeviceActionPolicy.validSwipe(20f, 300f, 20f, 100f, 400, 800, 350))
        assertFalse(SamuraiDeviceActionPolicy.validSwipe(-1f, 300f, 20f, 100f, 400, 800, 350))
        assertFalse(SamuraiDeviceActionPolicy.validSwipe(20f, 300f, 420f, 100f, 400, 800, 350))
        assertFalse(SamuraiDeviceActionPolicy.validSwipe(20f, 300f, 20f, 100f, 400, 800, 40))
        assertFalse(SamuraiDeviceActionPolicy.validSwipe(Float.NaN, 300f, 20f, 100f, 400, 800, 350))
        assertFalse(SamuraiDeviceActionPolicy.validSwipe(20f, 300f, 21f, 301f, 400, 800, 350))
    }
}
