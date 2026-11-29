interface StreamPart {
  type: string
  textDelta?: string
  error?: unknown
}

// Consume fullStream rather than textStream: the latter filters out SDK error
// events, which would otherwise turn a failed reply into a successful empty one.
//
// If the client goes away (Stop button, closed tab), the request signal aborts
// and the response stream is cancelled. Either can arrive first. Stop pulling
// from the model, never write to a closed controller, and do not log the
// resulting abort as a server error.
export function createChatStream(parts: AsyncIterable<StreamPart>, contextItems: unknown[], signal?: AbortSignal) {
  const encoder = new TextEncoder()
  const iterator = parts[Symbol.asyncIterator]()
  let cancelled = false
  const stopped = () => cancelled || Boolean(signal?.aborted)

  // Release the model stream exactly once, whichever path ends the reply.
  // Cleanup failures are swallowed: the response is already finished.
  let released = false
  const release = async () => {
    if (released) return
    released = true
    try {
      await iterator.return?.()
    } catch {
      // nothing left to clean up
    }
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (payload: unknown) => {
        if (!cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
      }
      try {
        emit({ type: 'meta', shouldRespond: true, contextItems })
        while (!stopped()) {
          const { done, value: part } = await iterator.next()
          if (done || stopped()) break
          if (part.type === 'error') throw part.error ?? new Error('Reply interrupted')
          if (part.type === 'text-delta') emit({ type: 'text', content: part.textDelta })
        }
        // A reply the client abandoned is not complete, even if the model
        // stream happened to end cleanly after the abort.
        if (stopped()) {
          await release()
          return
        }
        emit({ type: 'done' })
      } catch (error) {
        if (stopped()) return
        // Release the model stream on failure too, not only on cancellation.
        await release()
        console.error('[mesh] Stream error:', error)
        emit({ type: 'error', message: 'The reply was interrupted. Please try again.' })
      } finally {
        if (!cancelled) {
          try { controller.close() } catch { /* already closed by cancellation */ }
        }
      }
    },
    async cancel() {
      cancelled = true
      await release()
    },
  })
}
