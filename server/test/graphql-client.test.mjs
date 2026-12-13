import assert from "node:assert/strict";
import test from "node:test";
import { createGraphQLClient, SmartShellAuthError } from "../smartshell/graphql-client.mjs";

function withFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve(fn()).finally(() => {
    globalThis.fetch = original;
  });
}

test("GraphQL client sends the documented bearer header and returns data", async () => {
  let captured = null;
  await withFetch(
    async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ data: { hostsOverview: [{ id: 1 }] } }), { status: 200 });
    },
    async () => {
      const client = createGraphQLClient({ endpoint: "http://smart.test/graphql", maxPerMinute: 10_000 });
      const data = await client.request({ query: "query { hostsOverview { id } }", token: "abc" });
      assert.equal(data.hostsOverview[0].id, 1);
    },
  );
  assert.equal(captured.url, "http://smart.test/graphql");
  assert.equal(captured.options.headers.authorization, "Bearer abc");
  assert.equal(captured.options.method, "POST");
});

test("GraphQL client appends the operation name for SmartShell routing", async () => {
  let captured = null;
  await withFetch(
    async (url) => {
      captured = url;
      return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
    },
    async () => {
      const client = createGraphQLClient({ endpoint: "http://smart.test/graphql", maxPerMinute: 10_000 });
      await client.request({ query: "query Login { ok }", operationName: "Login" });
    },
  );
  assert.equal(captured, "http://smart.test/graphql?op=Login");
});

test("GraphQL auth errors are surfaced as SmartShellAuthError", async () => {
  await withFetch(
    async () => new Response(JSON.stringify({ errors: [{ message: "token expired" }] }), { status: 200 }),
    async () => {
      const client = createGraphQLClient({ endpoint: "http://smart.test/graphql", maxPerMinute: 10_000 });
      await assert.rejects(() => client.request({ query: "query { x }", token: "bad" }), SmartShellAuthError);
    },
  );
});

test("GraphQL errors with code 401 are treated as auth errors", async () => {
  await withFetch(
    async () =>
      new Response(JSON.stringify({ errors: [{ message: "not permitted", extensions: { code: 401 } }], data: null }), {
        status: 200,
      }),
    async () => {
      const client = createGraphQLClient({ endpoint: "http://smart.test/graphql", maxPerMinute: 10_000 });
      await assert.rejects(() => client.request({ query: "query { myClubs { id } }", token: "bad" }), SmartShellAuthError);
    },
  );
});

test("temporary 5xx errors are retried", async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls += 1;
      if (calls === 1) return new Response("unavailable", { status: 503 });
      return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
    },
    async () => {
      const client = createGraphQLClient({ endpoint: "http://smart.test/graphql", maxPerMinute: 10_000 });
      const data = await client.request({ query: "query { ok }", token: "abc" });
      assert.equal(data.ok, true);
    },
  );
  assert.equal(calls, 2);
});
