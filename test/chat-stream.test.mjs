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
  const model = {
    [Symbol.asyncIterator]() {
      return {
        async next() { pulled++; await new Promise(r => setTimeout(r, 5)); return { done: false, value: { type: 'text-delta', textDelta: 'x' } } },
        async return() { returned = true; return { done: true, value: undefined } },
      }
    },
  }
  const stream = createChatStream(model, [])
  const reader = stream.getReader()
  await reader.read() // meta
  await reader.read() // first text
  await reader.cancel()
  const pulledAtCancel = pulled
  await new Promise(r => setTimeout(r, 30))
  assert.equal(returned, true)
  assert.ok(pulled <= pulledAtCancel + 1, `kept pulling after cancel: ${pulled} vs ${pulledAtCancel}`)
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
