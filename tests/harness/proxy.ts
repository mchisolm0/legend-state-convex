import net from 'node:net'

/**
 * A TCP proxy between test clients and the local Convex backend. It cuts the
 * network for real (the Convex client sees its websocket drop), and it can hold
 * the server's replies so a write commits on the server but its answer never
 * reaches the client.
 */
export async function startProxy(target: URL) {
  const pairs = new Set<{ client: net.Socket; upstream: net.Socket; held: (Buffer | string)[] }>()
  let online = true
  let holding = false

  const server = net.createServer((client) => {
    if (!online) return client.destroy()
    const upstream = net.connect(Number(target.port), target.hostname)
    const pair = { client, upstream, held: [] as (Buffer | string)[] }
    pairs.add(pair)
    client.on('data', (data) => upstream.write(data))
    upstream.on('data', (data) => (holding ? pair.held.push(data) : client.write(data)))
    const close = () => {
      pairs.delete(pair)
      client.destroy()
      upstream.destroy()
    }
    client.on('close', close).on('error', close)
    upstream.on('close', close).on('error', close)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as net.AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    setOnline(value: boolean) {
      online = value
      if (!value) for (const { client, upstream } of pairs) client.destroy(), upstream.destroy()
    },
    holdReplies(value: boolean) {
      holding = value
      if (!value)
        for (const pair of pairs) {
          for (const data of pair.held) pair.client.write(data)
          pair.held = []
        }
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const { client, upstream } of pairs) client.destroy(), upstream.destroy()
        server.close(() => resolve())
      }),
  }
}
