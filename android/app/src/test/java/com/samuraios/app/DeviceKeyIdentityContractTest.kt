package com.samuraios.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class DeviceKeyIdentityContractTest {
    @Test fun signingBytesUseVersionedDeviceDomain() {
        val payload = "{\\"requestId\\":\\"test\\"}".toByteArray(Charsets.UTF_8)
        val expected = "SAMURAI-X10\\u0000DEVICE_IDENTITY_PROOF\\u0000v1\\u0000".toByteArray(Charsets.UTF_8) + payload
        assertArrayEquals(expected, deviceIdentitySigningBytes(payload))
    }

    @Test fun signingPayloadIsBounded() {
        assertThrows(IllegalArgumentException::class.java) {
            deviceIdentitySigningBytes(ByteArray(0))
        }
        assertThrows(IllegalArgumentException::class.java) {
            deviceIdentitySigningBytes(ByteArray(256 * 1024 + 1))
        }
        assertEquals(256 * 1024 + 37, deviceIdentitySigningBytes(ByteArray(256 * 1024)).size)
    }
}
