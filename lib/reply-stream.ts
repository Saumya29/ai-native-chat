export interface ReplyHandlers {
  onMeta?: (contextItems: unknown[]) => void
  onText?: (fullText: string) => void
}

export class ReplyCutOffError extends Error {
  partialText: string
  constructor(partialText: string) {
    super('The reply was cut off before it finished.')
    this.name = 'ReplyCutOffError'
    this.partialText = partialText
  }
}

export class ReplyFailedError extends Error {
  partialText: string
  constructor(message: string, partialText: string) {
    super(message)
    this.name = 'ReplyFailedError'
    this.partialText = partialText
  }
}

// Applies chat stream events in order and returns the finished reply text.
// The server always ends a successful reply with `done`; a stream that ends
// without it lost its connection and must not be shown as a complete answer.
export async function consumeReply(events: AsyncIterable<unknown>, handlers: ReplyHandlers = {}): Promise<string> {
  let text = ''
  for await (const raw of events) {
    const event = raw as { type?: string; content?: unknown; message?: unknown; contextItems?: unknown }
    switch (event?.type) {
      case 'meta':
        if (Array.isArray(event.contextItems) && event.contextItems.length) handlers.onMeta?.(event.contextItems)
        break
      case 'text':
        if (typeof event.content === 'string' && event.content) {
          text += event.content
          handlers.onText?.(text)
        }
        break
      case 'error':
        throw new ReplyFailedError(typeof event.message === 'string' ? event.message : 'The reply was interrupted. Please try again.', text)
      case 'done':
        return text
    }
  }
  throw new ReplyCutOffError(text)
}
