package com.samuraios.app.messenger

/**
 * Fail-closed gate for HIGH PROTECTION message transmission.
 *
 * A send is allowed only after a reviewed E2EE engine is integrated,
 * the peer identity has been verified, and ratchet state persistence
 * is durable. The current branch deliberately supplies false capabilities.
 */
internal object HighProtectionGate {
    fun canSend(
        reviewedEngineInstalled: Boolean,
        peerIdentityVerified: Boolean,
        ratchetStatePersisted: Boolean
    ): Boolean = reviewedEngineInstalled && peerIdentityVerified && ratchetStatePersisted
}
