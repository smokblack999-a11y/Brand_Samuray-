package com.samuraios.app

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

    fun clear() {
        latestBySource.clear()
    }
}
