/**
 * Server-Sent Events client hub for the detached floating server.
 *
 * Owns the client set, JSON event framing and 15s keep-alive timer; exposes a
 * single close() used during graceful shutdown.
 */
import type { ServerResponse } from 'node:http'

export interface SseHub {
  readonly clients: Set<ServerResponse>
  readonly heartbeat: ReturnType<typeof setInterval>
  broadcast(event: string, payload: unknown): void
  close(): void
}

export function createSseHub(): SseHub {
  const clients = new Set<ServerResponse>()
  const broadcast = (event: string, payload: unknown): void => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const client of clients) {
      try { client.write(frame) } catch { clients.delete(client) }
    }
  }
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      try { client.write(': keep-alive\n\n') } catch { clients.delete(client) }
    }
  }, 15000)
  heartbeat.unref?.()
  return {
    clients,
    heartbeat,
    broadcast,
    close(): void {
      clearInterval(heartbeat)
      for (const client of clients) {
        try { client.end() } catch { /* gone */ }
        try { client.destroy() } catch { /* gone */ }
      }
      clients.clear()
    },
  }
}
