import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consumeReply, ReplyCutOffError, ReplyFailedError } from '../lib/reply-stream.ts'

async function* events(values) { yield* values }

test('a completed reply returns the joined text and reports progress', async () => {
  const seen = []
  const meta = []
  const text = await consumeReply(
    events([{ type: 'meta', contextItems: [{ type: 'task', text: 'Ship' }, { type: 'budget', text: '$4,000' }] }, { type: 'text', content: 'Hel' }, { type: 'text', content: 'lo' }, { type: 'done' }]),
    { onText: t => seen.push(t), onMeta: items => meta.push(items) },
  )
  assert.equal(text, 'Hello')
  assert.deepEqual(seen, ['Hel', 'Hello'])
  assert.deepEqual(meta, [[{ type: 'task', text: 'Ship' }, { type: 'budget', text: '$4,000' }]])
})

test('a stream that ends without done is a cut-off reply, keeping the partial text', async () => {
  await assert.rejects(
    consumeReply(events([{ type: 'meta', contextItems: [] }, { type: 'text', content: 'Half an ans' }])),
    error => error instanceof ReplyCutOffError && error.partialText === 'Half an ans',
  )
})

test('a server error event fails the reply with its message and partial text', async () => {
  await assert.rejects(
    consumeReply(events([{ type: 'text', content: 'partial' }, { type: 'error', message: 'Model quota reached for this room.' }])),
    error => error instanceof ReplyFailedError && error.message === 'Model quota reached for this room.' && error.partialText === 'partial',
  )
})

test('empty meta does not trigger context updates', async () => {
  let called = false
  await consumeReply(events([{ type: 'meta', contextItems: [] }, { type: 'done' }]), { onMeta: () => { called = true } })
  assert.equal(called, false)
})
