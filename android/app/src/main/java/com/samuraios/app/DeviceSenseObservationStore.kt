package com.samuraios.app

import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/**
 * Ephemeral in-process handoff for local sensor observations.
 * It deliberately has no network, disk persistence, or action execution.
 */
class DeviceSenseObservationStore {
    private val latestBySource = ConcurrentHashMap<DeviceObservationSource, DeviceSenseObservation>()

    fun publish(observation: DeviceSenseObservation) {
        val errors = observation.validate()
        require(errors.isEmpty()) { "Rejected Device Sense observation: ${errors.joinToString(",")}" }
        latestBySource[observation.source] = observation
    }

    fun latest(source: DeviceObservationSource): DeviceSenseObservation? = latestBySource[source]

    fun snapshot(): List<DeviceSenseObservation> =
        latestBySource.values.sortedBy { it.observedAt }

    /** Returns only observations within the freshness window; malformed/future timestamps fail closed. */
    fun freshSnapshot(
        maxAgeMs: Long = 5_000L,
        nowEpochMs: Long = System.currentTimeMillis()
    ): List<DeviceSenseObservation> {
        require(maxAgeMs >= 0) { "maxAgeMs must not be negative" }
        return latestBySource.values.filter { observation ->
            val observedAt = runCatching { Instant.parse(observation.observedAt).toEpochMilli() }.getOrNull()
                ?: return@filter false
            val ageMs = nowEpochMs - observedAt
            ageMs in 0..maxAgeMs
        }.sortedBy { it.observedAt }
    }

    fun clear() {
        latestBySource.clear()
    }
}
