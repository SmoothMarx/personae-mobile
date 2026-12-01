package com.personae.loopback

import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder

private const val TAG = "LoopbackAuth"
private const val CALLBACK_PATH = "/callback"

/**
 * The device half of RFC 8252: a one-shot HTTP listener on the loopback interface.
 *
 * The gateway's native sign-in validates `redirect_uri` as `http://` + a loopback IP literal + a
 * port (`dashboard_auth/routes.py::_validate_loopback_redirect_uri`) and rejects a custom scheme, so
 * the only way a phone can receive the one-time code is to answer on 127.0.0.1 itself — the browser
 * and this listener are on the same device.
 *
 * Deliberate choices:
 *  1. **Ephemeral port, never a fixed one.** `ServerSocket(0, …)` lets the kernel pick, so a second
 *     install, a stale socket or another app holding the port cannot wedge sign-in.
 *  2. **Loopback only.** The socket binds `127.0.0.1`; nothing on the LAN can reach it, and the code it
 *     captures is single-use on the server anyway.
 *  3. **One request, then closed.** iOS/Android browsers fire favicon or spec-probe requests after a
 *     redirect; a second callback would otherwise resolve twice. The socket is closed as soon as a
 *     `/callback` request has been answered.
 *  4. **`wait()` may be called after the browser already arrived.** The result is buffered under a
 *     lock, so the common `start()` → open browser → `wait()` sequence cannot lose a fast redirect.
 *  5. **A watchman rejects instead of hanging.** 180 s mirrors the wizard's own budget; a promise that
 *     never settles is what leaves a spinner painting forever.
 */
class LoopbackAuthModule : Module() {

  private val lock = Any()
  private var server: ServerSocket? = null
  private var worker: Thread? = null
  private var watchman: Thread? = null
  private var waiter: Promise? = null
  private var delivered: Map<String, String>? = null
  private var generation = 0

  override fun definition() = ModuleDefinition {
    Name("LoopbackAuth")

    /** Bind an ephemeral loopback port and return `http://127.0.0.1:<port>/callback`. */
    AsyncFunction("start") {
      stop()

      val socket = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
      val uri = "http://127.0.0.1:${socket.localPort}$CALLBACK_PATH"
      val mine = synchronized(lock) {
        server = socket
        generation += 1
        generation
      }
      Log.i(TAG, "listening on $uri")

      worker = Thread({ serve(socket, mine) }, "personae-loopback").apply {
        isDaemon = true
        start()
      }
      watchman = Thread({ watch(mine) }, "personae-loopback-timeout").apply {
        isDaemon = true
        start()
      }
      uri
    }

    /**
     * Resolve with `{code, state}` for the first `/callback` request. A request that arrived before
     * this call is answered immediately from the buffer.
     */
    AsyncFunction("wait") { promise: Promise ->
      val immediate = synchronized(lock) {
        val buffered = delivered
        if (buffered != null) {
          delivered = null
          buffered
        } else {
          waiter = promise
          null
        }
      }
      immediate?.let { promise.resolve(it) }
    }

    /** Close the socket and fail any pending `wait()`: the wizard calls this on every exit path. */
    Function("close") {
      val pending = stop()
      pending?.reject("loopback_closed", "the sign-in listener was closed", null)
    }

    OnDestroy {
      val pending = stop()
      pending?.reject("loopback_closed", "the sign-in listener was destroyed", null)
    }
  }

  // ---- internals -------------------------------------------------------------------------------

  /** Close the socket, stop both threads and hand back a waiter that still needs an answer. */
  private fun stop(): Promise? {
    synchronized(lock) {
      generation += 1
      runCatching { server?.close() }
      server = null
      delivered = null
      val pending = waiter
      waiter = null
      return pending
    }
  }

  private fun serve(socket: ServerSocket, mine: Int) {
    try {
      val client = socket.accept()
      client.use { answer(it, mine) }
    } catch (error: Exception) {
      // A closed socket is the normal end of `close()`; anything else is worth a log line, never a crash.
      if (alive(mine)) Log.w(TAG, "listener stopped: ${error.javaClass.simpleName}")
    } finally {
      synchronized(lock) {
        if (mine == generation) {
          runCatching { server?.close() }
          server = null
        }
      }
    }
  }

  private fun answer(client: Socket, mine: Int) {
    client.soTimeout = 5_000
    val reader = BufferedReader(InputStreamReader(client.getInputStream(), Charsets.UTF_8))
    val requestLine = reader.readLine().orEmpty()
    val parts = requestLine.split(' ')
    val method = parts.getOrNull(0).orEmpty()
    val target = parts.getOrNull(1).orEmpty()
    val path = target.substringBefore('?')
    val query = target.substringAfter('?', "")
    val params = parseQuery(query)

    val isCallback = method.equals("GET", ignoreCase = true) && path == CALLBACK_PATH
    val code = params["code"].orEmpty()
    val state = params["state"].orEmpty()
    val accepted = isCallback && code.isNotEmpty()

    val (status, body) = when {
      accepted -> "200 OK" to page(
        "Sessão iniciada" to "Podes voltar à aplicação Personae.",
        "Signed in" to "You can return to the Personae app.",
      )
      else -> "404 Not Found" to page(
        "Pedido inesperado" to "Esta página só recebe o regresso da entrada.",
        "Unexpected request" to "This page only receives the sign-in return.",
      )
    }
    val bytes = body.toByteArray(Charsets.UTF_8)
    client.getOutputStream().apply {
      write(
        ("HTTP/1.1 $status\r\n"
          + "Content-Type: text/html; charset=utf-8\r\n"
          + "Cache-Control: no-store\r\n"
          + "Content-Length: ${bytes.size}\r\n"
          + "Connection: close\r\n\r\n").toByteArray(Charsets.UTF_8)
      )
      write(bytes)
      flush()
    }

    if (!accepted) return
    val result = mapOf("code" to code, "state" to state)
    val pending = synchronized(lock) {
      if (mine != generation) return
      val waiting = waiter
      if (waiting != null) {
        waiter = null
        waiting
      } else {
        delivered = result
        null
      }
    }
    pending?.resolve(result)
  }

  /** One rejection per sign-in attempt, 180 s after the socket opened. */
  private fun watch(mine: Int) {
    try {
      Thread.sleep(180_000)
    } catch (_: InterruptedException) {
      return
    }
    val pending = synchronized(lock) {
      if (mine != generation) return
      val waiting = waiter
      waiter = null
      runCatching { server?.close() }
      server = null
      waiting
    }
    pending?.reject("loopback_timeout", "the sign-in listener timed out", null)
  }

  private fun alive(mine: Int): Boolean = synchronized(lock) { mine == generation && server != null }

  private fun parseQuery(query: String): Map<String, String> {
    if (query.isEmpty()) return emptyMap()
    val out = LinkedHashMap<String, String>()
    for (pair in query.split('&')) {
      if (pair.isEmpty()) continue
      val name = pair.substringBefore('=')
      val value = pair.substringAfter('=', "")
      val key = decode(name) ?: continue
      out[key] = decode(value) ?: ""
    }
    return out
  }

  private fun decode(raw: String): String? = try {
    URLDecoder.decode(raw, "UTF-8")
  } catch (_: IllegalArgumentException) {
    null
  }

  /** A tiny bilingual page: the browser stays here until the app dismisses it. */
  private fun page(pt: Pair<String, String>, en: Pair<String, String>): String = """
    <!doctype html><html lang="pt"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Personae</title>
    <style>
      body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
           background:#0b0f14;color:#e6edf3;font:16px/1.5 system-ui,sans-serif;padding:24px}
      main{max-width:26rem} h1{font-size:1.15rem;margin:0 0 .5rem}
      p{margin:.25rem 0;color:#9aa7b4} hr{border:0;margin:1.25rem 0}
    </style></head><body><main>
      <h1>${pt.first}</h1><p>${pt.second}</p>
      <hr><h1>${en.first}</h1><p>${en.second}</p>
    </main></body></html>
  """.trimIndent()
}
