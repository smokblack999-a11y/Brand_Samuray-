package com.samuraios.app.monitor
data class MonitorEvent(val eventId: String, val chatKey: String, val chatTitle: String, val sender: String?, val text: String, val timestampMs: Long, val source: String)
