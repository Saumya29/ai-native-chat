import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readSseEvents } from '../lib/sse.ts'

function streamOf(chunks) {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
      controller.close()
    },
  })
}
async function collect(stream) {
  const events = []
  for await (const event of readSseEvents(stream)) events.push(event)
  return events
}

test('events split across chunks are joined before parsing', async () => {
  const events = await collect(streamOf(['data: {"type":"te', 'xt","content":"hel', 'lo"}\n', '\ndata: {"type":"done"}\n\n']))
  assert.deepEqual(events, [{ type: 'text', content: 'hello' }, { type: 'done' }])
})

test('several events in one chunk are all delivered in order', async () => {
  const events = await collect(streamOf(['data: {"n":1}\n\ndata: {"n":2}\n\ndata: {"n":3}\n\n']))
  assert.deepEqual(events.map(e => e.n), [1, 2, 3])
})

test('a multi-byte character split between chunks survives', async () => {
  const bytes = new TextEncoder().encode('data: {"content":"café ✓"}\n\n')
  const cut = bytes.indexOf(0xe2) + 1 // inside the 3-byte check mark
  const events = await collect(streamOf([bytes.slice(0, cut), bytes.slice(cut)]))
  assert.deepEqual(events, [{ content: 'café ✓' }])
})

test('CRLF line endings, comments and multi-line data are handled', async () => {
  const events = await collect(streamOf([': keep-alive\r\n\r\ndata: {"a":\r\ndata: 1}\r\n\r\n']))
  assert.deepEqual(events, [{ a: 1 }])
})

test('a CRLF split between chunks is one line break, not an event boundary', async () => {
  const events = await collect(streamOf(['data: {"a":\r', '\ndata: 1}\r', '\n\r\n']))
  assert.deepEqual(events, [{ a: 1 }])
})

test('a lone CR at the very end of the stream still ends the event', async () => {
  const events = await collect(streamOf(['data: {"a":1}\r\r']))
  assert.deepEqual(events, [{ a: 1 }])
})

test('an event cut off by the connection closing is dropped, not half-parsed', async () => {
  const events = await collect(streamOf(['data: {"type":"text","content":"ok"}\n\ndata: {"type":"te']))
  assert.deepEqual(events, [{ type: 'text', content: 'ok' }])
})

test('a complete done line without its blank line is not treated as done', async () => {
  const events = await collect(streamOf(['data: {"type":"text","content":"ok"}\n\ndata: {"type":"done"}\n']))
  assert.deepEqual(events, [{ type: 'text', content: 'ok' }])
})

test('stopping early cancels the response body', async () => {
  let cancelled = false
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: {"type":"done"}\n\n')) },
    cancel() { cancelled = true },
  })
  for await (const event of readSseEvents(body)) {
    if (event.type === 'done') break
  }
  assert.equal(cancelled, true)
})

test('malformed JSON fails with a readable error', async () => {
  await assert.rejects(collect(streamOf(['data: {nope}\n\n'])), /unreadable event/)
})
