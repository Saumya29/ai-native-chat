import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatStream } from '../lib/chat-stream.ts';

async function* parts(values) { yield* values; }
async function events(stream) {
  return (await new Response(stream).text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
}
test('stream preserves context and text, then emits completion', async () => {
  const result = await events(createChatStream(parts([{type:'text-delta',textDelta:'hello'}]), [{type:'task',text:'Ship demo'}]));
  assert.equal(result[0].contextItems[0].text, 'Ship demo');
  assert.deepEqual(result.slice(1), [{type:'text',content:'hello'}, {type:'done'}]);
});
test('SDK error event is visible to the client and never reported as success', async () => {
  const result = await events(createChatStream(parts([{type:'text-delta',textDelta:'partial'}, {type:'error',error:new Error('fixture failure')}]), []));
  assert.equal(result.at(-1).type, 'error');
  assert.ok(!result.some(event => event.type === 'done'));
});
test('cancelling the response stops pulling from the model and does not throw', async () => {
  let returned = false
  let pulled = 0
  let releasePending
  const model = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          pulled++
          if (pulled === 1) return { done: false, value: { type: 'text-delta', textDelta: 'x' } }
          await new Promise(r => { releasePending = r }) // second pull stays pending until released
          return { done: false, value: { type: 'text-delta', textDelta: 'y' } }
        },
        async return() { returned = true; return { done: true, value: undefined } },
      }
    },
  }
  const reader = createChatStream(model, []).getReader()
  await reader.read() // meta
  await reader.read() // first text
  while (!releasePending) await new Promise(r => setTimeout(r, 1))
  const pulledAtCancel = pulled
  await reader.cancel()
  releasePending()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(returned, true)
  assert.equal(pulled, pulledAtCancel, 'pulled from the model after cancel')
})
test('cleanup failure does not reject cancel()', async () => {
  const model = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { done: false, value: { type: 'text-delta', textDelta: 'x' } } },
        async return() { throw new Error('cleanup failed') },
      }
    },
  }
  const reader = createChatStream(model, []).getReader()
  await reader.read()
  await assert.doesNotReject(reader.cancel())
})
test('a model stream that ends cleanly after a request abort is not reported as done', async () => {
  const controller = new AbortController()
  async function* model() {
    yield { type: 'text-delta', textDelta: 'partial' }
    controller.abort()
  }
  const text = await new Response(createChatStream(model(), [], controller.signal)).text()
  assert.ok(!text.includes('"type":"done"'))
})
test('an SDK error releases the model stream', async () => {
  let returned = false
  const model = {
    [Symbol.asyncIterator]() {
      let n = 0
      return {
        async next() { return n++ ? { done: false, value: { type: 'error', error: new Error('fixture failure') } } : { done: false, value: { type: 'text-delta', textDelta: 'x' } } },
        async return() { returned = true; return { done: true, value: undefined } },
      }
    },
  }
  const text = await new Response(createChatStream(model, [])).text()
  assert.ok(text.includes('"type":"error"'))
  assert.equal(returned, true)
})
test('a request abort that fails the model stream is not reported as an error', async () => {
  const controller = new AbortController()
  async function* model() {
    yield { type: 'text-delta', textDelta: 'partial' }
    controller.abort()
    throw new Error('This operation was aborted')
  }
  const originalError = console.error
  const logged = []
  console.error = (...args) => logged.push(args)
  try {
    const text = await new Response(createChatStream(model(), [], controller.signal)).text()
    assert.ok(!text.includes('"type":"error"'))
    assert.ok(!text.includes('"type":"done"'))
    assert.equal(logged.length, 0)
  } finally {
    console.error = originalError
  }
})
