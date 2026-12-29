package com.samuraios.app

import java.net.InetAddress
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskWebViewProxyTest {
    private fun address(value: String) = InetAddress.getByName(value)

    @Test fun acceptsPublicIpv4() {
        assertTrue(isPublicUnicastAddress(address("8.8.8.8")))
        assertTrue(isPublicUnicastAddress(address("1.1.1.1")))
    }

    @Test fun rejectsPrivateAndSpecialIpv4() {
        listOf(
            "0.0.0.1", "10.0.0.1", "100.64.0.1", "127.0.0.1",
            "169.254.1.1", "172.16.0.1", "192.0.2.1", "192.168.1.1",
            "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1"
        ).forEach { assertFalse("$it must be rejected", isPublicUnicastAddress(address(it))) }
    }

    @Test fun acceptsGlobalIpv6() {
        assertTrue(isPublicUnicastAddress(address("2606:4700:4700::1111")))
    }

    @Test fun rejectsIpv6SpecialAndTransitionRanges() {
        listOf(
            "::1", "fc00::1", "fe80::1", "2001:0:1::1",
            "2001:1::1", "2001:db8::1", "2002::1", "3fff::1"
        ).forEach { assertFalse("$it must be rejected", isPublicUnicastAddress(address(it))) }
    }
}
