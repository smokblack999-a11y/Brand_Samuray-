package com.samuraios.app

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.IDN
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Fail-closed loopback CONNECT proxy for task WebViews.
 *
 * Only HTTPS CONNECT to port 443 is accepted. Engine ownership additionally
 * requires an exact task-allowlisted hostname; manual ownership allows public hosts.
 * DNS is resolved once per tunnel; mixed public/private answers are rejected and
 * the upstream socket connects to the selected resolved IP, never the hostname.
 * TLS remains end-to-end between WebView and origin (no certificate interception).
 */
/**
 * Conservative public-unicast filter for resolved proxy destinations.
 * Rejects special-purpose IPv4/IPv6 ranges in addition to Java's local/link/site checks.
 */
internal fun isPublicUnicastAddress(address: InetAddress): Boolean {
    if (address.isAnyLocalAddress || address.isLoopbackAddress ||
        address.isLinkLocalAddress || address.isSiteLocalAddress ||
        address.isMulticastAddress) return false
    val b = address.address.map { it.toInt() and 0xff }
    if (address is Inet4Address) {
        val a = b[0]; val c = b[1]; val d = b[2]
        if (a == 0 || a == 10 || a == 127 || a >= 224) return false
        if (a == 100 && c in 64..127) return false // 100.64.0.0/10
        if (a == 169 && c == 254) return false // link-local
        if (a == 172 && c in 16..31) return false // RFC1918
        if (a == 192 && (c == 0 || c == 2 || c == 168)) return false
        if (a == 192 && c == 88 && d == 99) return false // 6to4 relay anycast
        if (a == 198 && c in 18..19) return false // benchmarking
        if (a == 198 && c == 51 && d == 100) return false // documentation
        if (a == 203 && c == 0 && d == 113) return false // documentation
        return true
    }
    if (address is Inet6Address) {
        // Permit global-unicast 2000::/3 only; reject IETF protocol assignments,
        // documentation, 6to4 and other transition/special-purpose prefixes.
        if ((b[0] and 0xe0) != 0x20) return false
        if (b[0] == 0x20 && b[1] == 0x01 && (b[2] and 0xfe) == 0x00) return false // 2001:0000::/23
        if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8) return false // 2001:db8::/32
        if (b[0] == 0x20 && b[1] == 0x02) return false // 6to4
        if (b[0] == 0x3f && (b[1] and 0xf0) == 0xf0) return false // 3fff::/20 documentation
        return true
    }
    return false
}

internal class TaskWebViewProxy(
    private val allowedHosts: () -> Set<String>,
    private val manualMode: () -> Boolean = { false }
) : Closeable {
    private val workers = Executors.newCachedThreadPool()
    private val permits = Semaphore(MAX_CONNECTIONS)
    private val activeSockets = ConcurrentHashMap.newKeySet<Socket>()
    @Volatile private var running = false
    private var server: ServerSocket? = null
    private var acceptThread: Thread? = null

    val port: Int
        get() = server?.localPort ?: error("Proxy is not started")

    @Synchronized
    fun start(): Int {
        check(!running) { "Proxy already started" }
        val socket = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
        socket.soTimeout = 0
        server = socket
        running = true
        acceptThread = Thread({
            while (running) {
                try {
                    val client = socket.accept()
                    if (!permits.tryAcquire()) {
                        runCatching {
                            client.getOutputStream().write(RESPONSE_BUSY)
                            client.close()
                        }
                        continue
                    }
                    activeSockets.add(client)
                    workers.execute {
                        try { handle(client) } finally { activeSockets.remove(client); permits.release() }
                    }
                } catch (_: SocketException) {
                    if (running) continue
                } catch (_: IOException) {
                    if (!running) break
                }
            }
        }, "samurai-task-proxy-accept").apply { isDaemon = true; start() }
        return socket.localPort
    }

    private fun handle(client: Socket) {
        client.use { incoming ->
            incoming.soTimeout = HEADER_TIMEOUT_MS
            val input = BufferedInputStream(incoming.getInputStream())
            val output = BufferedOutputStream(incoming.getOutputStream())
            val requestLine = readLine(input, MAX_LINE_BYTES) ?: return
            val parts = requestLine.split(' ')
            if (parts.size != 3 || parts[0] != "CONNECT" || parts[2] !in setOf("HTTP/1.0", "HTTP/1.1")) {
                output.write(RESPONSE_FORBIDDEN)
                output.flush()
                return
            }
            if (!consumeHeaders(input)) {
                output.write(RESPONSE_BAD_REQUEST)
                output.flush()
                return
            }

            val authority = parseAuthority(parts[1]) ?: run {
                output.write(RESPONSE_FORBIDDEN)
                output.flush()
                return
            }
            val (host, targetPort) = authority
            val normalizedAllowed = allowedHosts().mapNotNull(::normalizeHost).toSet()
            if (targetPort != 443 || (!manualMode() && host !in normalizedAllowed)) {
                output.write(RESPONSE_FORBIDDEN)
                output.flush()
                return
            }

            val addresses = try {
                InetAddress.getAllByName(host).distinctBy { it.hostAddress }
            } catch (_: Exception) {
                emptyList<InetAddress>()
            }
            if (addresses.isEmpty() || addresses.any { !isPublicUnicastAddress(it) }) {
                output.write(RESPONSE_FORBIDDEN)
                output.flush()
                return
            }

            var upstream: Socket? = null
            for (address in addresses) {
                val candidate = runCatching {
                    Socket().apply {
                        connect(java.net.InetSocketAddress(address, targetPort), CONNECT_TIMEOUT_MS)
                        soTimeout = 0
                    }
                }.getOrNull()
                if (candidate != null) {
                    upstream = candidate
                    break
                }
            }
            val remote = upstream ?: run {
                output.write(RESPONSE_BAD_GATEWAY)
                output.flush()
                return
            }

            activeSockets.add(remote)
            try {
                remote.use { destination ->
                    incoming.soTimeout = 0
                    output.write(RESPONSE_ESTABLISHED)
                    output.flush()
                    tunnel(incoming, destination)
                }
            } finally { activeSockets.remove(remote) }
        }
    }

    private fun tunnel(client: Socket, remote: Socket) {
        val firstDirectionClosed = CountDownLatch(1)
        workers.execute {
            try {
                client.getInputStream().copyTo(remote.getOutputStream())
            } catch (_: IOException) {
            } finally {
                runCatching { remote.shutdownOutput() }
                firstDirectionClosed.countDown()
            }
        }
        workers.execute {
            try {
                remote.getInputStream().copyTo(client.getOutputStream())
            } catch (_: IOException) {
            } finally {
                runCatching { client.shutdownOutput() }
                firstDirectionClosed.countDown()
            }
        }
        // Once either peer closes, allow a short response-drain window, then
        // close both sockets so abandoned keep-alive tunnels cannot linger.
        firstDirectionClosed.await(TUNNEL_DRAIN_SECONDS, TimeUnit.SECONDS)
        runCatching { client.close() }
        runCatching { remote.close() }
    }

    private fun parseAuthority(raw: String): Pair<String, Int>? {
        if (raw.length > 512 || raw.contains('@') || raw.any { it <= ' ' || it == '\\' }) return null
        val host: String
        val portText: String
        if (raw.startsWith("[")) {
            val end = raw.indexOf(']')
            if (end <= 1 || end + 1 >= raw.length || raw[end + 1] != ':') return null
            host = raw.substring(1, end)
            portText = raw.substring(end + 2)
        } else {
            val colon = raw.lastIndexOf(':')
            if (colon <= 0 || raw.indexOf(':') != colon) return null
            host = raw.substring(0, colon)
            portText = raw.substring(colon + 1)
        }
        val port = portText.toIntOrNull() ?: return null
        if (port !in 1..65535) return null
        val normalized = normalizeHost(host) ?: return null
        // IP literals are deliberately not accepted as task destinations.
        if (normalized.contains(':') || normalized.matches(Regex("[0-9.]+"))) return null
        return normalized to port
    }

    private fun normalizeHost(raw: String): String? {
        return runCatching {
            val trimmed = raw.trim().trimEnd('.')
            require(trimmed.isNotEmpty() && trimmed.length <= 253)
            IDN.toASCII(trimmed, IDN.USE_STD3_ASCII_RULES).lowercase(Locale.ROOT)
        }.getOrNull()?.takeIf { it.isNotBlank() && !it.contains('*') }
    }

    private fun consumeHeaders(input: BufferedInputStream): Boolean {
        var total = 0
        while (true) {
            val line = readLine(input, MAX_LINE_BYTES) ?: return false
            total += line.length + 2
            if (total > MAX_HEADER_BYTES) return false
            if (line.isEmpty()) return true
            if (line.startsWith(" ") || line.startsWith("\t") || ':' !in line) return false
            val name = line.substringBefore(':').trim().lowercase(Locale.ROOT)
            if (name == "proxy-authorization") return false
        }
    }

    private fun readLine(input: BufferedInputStream, limit: Int): String? {
        val bytes = ArrayList<Byte>()
        var previous = -1
        while (bytes.size <= limit) {
            val next = input.read()
            if (next < 0) return if (bytes.isEmpty()) null else throw IOException("Truncated proxy header")
            if (previous == 13 && next == 10) {
                bytes.removeAt(bytes.lastIndex)
                return bytes.toByteArray().toString(Charsets.ISO_8859_1)
            }
            bytes.add(next.toByte())
            previous = next
        }
        throw IOException("Proxy header line too long")
    }


    fun closeActiveConnections() {
        activeSockets.toList().forEach { runCatching { it.close() } }
    }

    @Synchronized
    override fun close() {
        running = false
        runCatching { server?.close() }
        server = null
        activeSockets.toList().forEach { runCatching { it.close() } }
        activeSockets.clear()
        workers.shutdownNow()
        acceptThread?.interrupt()
        acceptThread = null
    }

    private companion object {
        const val MAX_CONNECTIONS = 8
        const val MAX_LINE_BYTES = 8192
        const val MAX_HEADER_BYTES = 32768
        const val HEADER_TIMEOUT_MS = 10000
        const val CONNECT_TIMEOUT_MS = 8000
        const val TUNNEL_DRAIN_SECONDS = 5L
        val RESPONSE_ESTABLISHED = "HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray()
        val RESPONSE_FORBIDDEN = "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray()
        val RESPONSE_BAD_REQUEST = "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray()
        val RESPONSE_BAD_GATEWAY = "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray()
        val RESPONSE_BUSY = "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray()
    }
}
