import test from "node:test";
import assert from "node:assert/strict";
import { embedText, embedTexts } from "../services/embeddingService";
import type { ResolvedAISettings } from "../services/aiProvider";

const settings = {
  activeProvider: "ollama", ollamaUrl: "http://127.0.0.1:11434", ollamaEmbeddingModel: "batch-test",
} as ResolvedAISettings;

function withAllowPrivate(fn: () => Promise<void>) {
  return async () => {
    const prev = process.env.OLLAMA_ALLOW_PRIVATE;
    process.env.OLLAMA_ALLOW_PRIVATE = "1";
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.OLLAMA_ALLOW_PRIVATE;
      else process.env.OLLAMA_ALLOW_PRIVATE = prev;
    }
  };
}

test("index embeddings batch unique cache misses and preserve chunk order", async t => {
  await withAllowPrivate(async () => {
    const inputs: string[][] = [];
    t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
      const { input } = JSON.parse(String(options.body));
      inputs.push(input);
      return Response.json({ embeddings: input.map((s: string) => [s.length, 1]) });
    });
    assert.deepEqual(await embedTexts(["alpha", "beta", "alpha"], settings), [[5, 1], [4, 1], [5, 1]]);
    assert.deepEqual(await embedTexts(["beta", "gamma"], settings), [[4, 1], [5, 1]]);
    assert.deepEqual(inputs, [["alpha", "beta"], ["gamma"]]);
  })();
});

test("incomplete batches fail indexing and query errors do not fall back to incompatible 64-dim vectors", async t => {
  await withAllowPrivate(async () => {
    let available = false;
    t.mock.method(globalThis, "fetch", async () => Response.json({ embeddings: available ? [[1, 2]] : [] }));
    await assert.rejects(embedTexts(["incomplete"], settings), /incomplete batch/);
    await assert.rejects(embedText("incomplete", settings), /incomplete batch/);
    available = true;
    assert.deepEqual(await embedTexts(["incomplete"], settings), [[1, 2]]);
  })();
});
