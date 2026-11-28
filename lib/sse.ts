// Minimal Server-Sent Events reader for the chat endpoint.
// Network chunks do not line up with events: one chunk can hold several events,
// or end halfway through a line or a multi-byte character. Events are only
// parsed once their terminating blank line has arrived.
export async function* readSseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      buffer = buffer.replace(/\r\n?/g, '\n')

      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const event = parseEvent(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        if (event !== undefined) yield event
      }

      if (done) {
        // A final event without its blank line is incomplete: the connection
        // closed mid-event, so it is dropped rather than half-parsed.
        return
      }
    }
  } finally {
    reader.releaseLock()
  }
}

function parseEvent(block: string): unknown {
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    if (line === 'data' || line.startsWith('data:')) {
      const value = line.slice(5)
      data.push(value.startsWith(' ') ? value.slice(1) : value)
    }
  }
  if (!data.length) return undefined
  const text = data.join('\n')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('The reply stream sent an unreadable event.')
  }
}
