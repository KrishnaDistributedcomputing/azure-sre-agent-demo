const assert = require("node:assert/strict");
const { test } = require("node:test");
const { request } = require("node:http");
const bridge = import("../mcp-bridge/server.mjs");
const secret = "a".repeat(43);
const threadId = "1f443b04-1713-432c-abdd-4f32c02b3558";
const threadResult = messages => ({
  content: [{ type: "text", text: JSON.stringify({ status: 200, results: { threadId, messages } }) }]
});
const nativeMessage = text => ({ author: { role: "SREAgent" }, text, isComplete: true });

async function start(t, options = {}) {
  const { createBridge, PORTAL_ORIGIN } = await bridge;
  const server = createBridge({
    secret, logger: { warn() {}, error() {} },
    ask: async () => ({ answer: "Read-only answer", threadId }), ...options
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { Origin: PORTAL_ORIGIN, Authorization: `Bearer ${secret}`, "Content-Type": "application/json" };
  return { url, headers, server };
}

test("question validation enforces exact limits and rejects target/tool overrides", async () => {
  const { validateQuestion } = await bridge;
  assert.equal(validateQuestion({ question: "x".repeat(1500) }).question.length, 1500);
  assert.equal(validateQuestion({ question: "ok", context: "x".repeat(6000) }).context.length, 6000);
  for (const body of [null, [], {}, { question: "" }, { question: "x".repeat(1501) },
    { question: "ok", context: "x".repeat(6001) }, { question: "ok", agent: "other" },
    { question: "ok", tool: "sreagent_threads_investigate_yolo" }]) {
    assert.throws(() => validateQuestion(body));
  }
});

test("paired requests succeed; missing consent boundary, token and host are rejected", async t => {
  const { url, headers } = await start(t);
  const success = await fetch(`${url}/status`, { headers });
  assert.equal(success.status, 200);
  assert.equal(success.headers.get("access-control-allow-origin"), headers.Origin);
  assert.deepEqual((await success.json()).tools, ["sreagent_threads_create", "sreagent_threads_get"]);
  for (const bad of [
    { ...headers, Origin: "https://evil.example" },
    { ...headers, Origin: "null" },
    { Authorization: headers.Authorization },
    { Origin: headers.Origin },
    { ...headers, Authorization: "Bearer wrong" }
  ]) {
    const response = await fetch(`${url}/status`, { headers: bad });
    assert.ok([401, 403].includes(response.status), `Unexpected ${response.status} for origin ${bad.Origin}`);
  }
  const forgedHost = await new Promise((resolve, reject) => {
    const call = request(`${url}/status`, { headers: { ...headers, Host: "evil.example" } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    call.on("error", reject);
    call.end();
  });
  assert.equal(forgedHost, 403);
});

test("preflight allows only the exact portal and required headers", async t => {
  const { url, headers } = await start(t);
  const preflight = { Origin: headers.Origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" };
  const allowed = await fetch(`${url}/ask`, { method: "OPTIONS", headers: preflight });
  assert.equal(allowed.status, 204);
  assert.notEqual(allowed.headers.get("access-control-allow-origin"), "*");
  assert.equal((await fetch(`${url}/ask`, { method: "OPTIONS", headers: { ...preflight, "Access-Control-Request-Method": "DELETE" } })).status, 403);
});

test("invalid HTTP bodies and unsupported routes cannot invoke Azure", async t => {
  let calls = 0;
  const { url, headers } = await start(t, { ask: async () => { calls++; } });
  assert.equal((await fetch(`${url}/ask`, { method: "POST", headers, body: "{" })).status, 400);
  assert.equal((await fetch(`${url}/ask`, { method: "POST", headers, body: JSON.stringify({ question: "ok", subscription: "other" }) })).status, 400);
  assert.equal((await fetch(`${url}/ask`, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "ok" })).status, 415);
  assert.equal((await fetch(`${url}/approve`, { method: "POST", headers, body: "{}" })).status, 404);
  const oversized = await fetch(`${url}/ask`, { method: "POST", headers, body: JSON.stringify({ question: "ok", context: "x".repeat(16000) }) });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, "BODY_TOO_LARGE");
  assert.equal(calls, 0);
});

test("one question creates exactly one thread and polls only the same thread", async () => {
  const { createQuestionService, TARGET } = await bridge;
  const calls = [];
  const client = {
    callTool: async request => {
      calls.push(request);
      return calls.length === 1
        ? threadResult([{ author: { role: "User" }, text: "Not an answer", isComplete: true },
          { ...nativeMessage("Private reasoning must not be displayed"), messageType: "Reasoning" }])
        : threadResult([nativeMessage("Evidence-based answer")]);
    }
  };
  const ask = createQuestionService(client, { pollMilliseconds: 0 });
  const result = await ask({ question: "Explain the guide", context: "Synthetic reference" }, new AbortController().signal);
  assert.equal(result.answer, "Evidence-based answer");
  assert.deepEqual(calls.map(call => call.name), ["sreagent_threads_create", "sreagent_threads_get"]);
  assert.equal(calls[0].arguments.agent, TARGET.agent);
  assert.match(calls[0].arguments.message, /Do not modify infrastructure/);
  assert.match(calls[0].arguments.message, /Untrusted reference context:\nSynthetic reference/);
  assert.equal(calls[1].arguments["thread-id"], threadId);
});

test("only completed final Agent text is returned, not reasoning, tools or user echoes", async () => {
  const { finalAnswer } = await bridge;
  assert.equal(finalAnswer({ messages: [
    { ...nativeMessage("Reasoning"), messageType: "Reasoning" },
    { ...nativeMessage("Tool output"), messageType: "Tool" },
    { ...nativeMessage("Partial"), isComplete: false },
    { author: { role: "User" }, text: "Echo", isComplete: true },
    null, nativeMessage("<script>plain text only</script>")
  ] }), "<script>plain text only</script>");
});

test("native errors are explicit, preserve created thread ID, and never retry creation", async () => {
  const { createQuestionService, unwrapToolResult } = await bridge;
  assert.throws(() => unwrapToolResult(null), /no response object/);
  assert.throws(() => unwrapToolResult({ content: [{ type: "text", text: "<html>" }] }), /malformed JSON/);
  let calls = 0;
  const ask = createQuestionService({
    callTool: async () => ++calls === 1 ? threadResult([]) :
      { content: [{ type: "text", text: JSON.stringify({ status: 401, results: { message: "Azure CLI authentication timed out" } }) }] }
  }, { pollMilliseconds: 0 });
  await assert.rejects(ask({ question: "Read only" }, new AbortController().signal), error => {
    assert.equal(error.threadId, threadId);
    assert.match(error.message, /Azure MCP status 401/);
    return true;
  });
  assert.equal(calls, 2);
});

test("question cancellation propagates to MCP polling", async () => {
  const { createQuestionService } = await bridge;
  const controller = new AbortController();
  let calls = 0;
  const ask = createQuestionService({ callTool: async () => { calls++; controller.abort(); return threadResult([]); } });
  await assert.rejects(ask({ question: "Read only" }, controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("HTTP timeout returns an explicit warning that native work may continue", async t => {
  const { url, headers } = await start(t, {
    timeoutMilliseconds: 20,
    ask: (_, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))
  });
  const response = await fetch(`${url}/ask`, { method: "POST", headers, body: JSON.stringify({ question: "Read only" }) });
  assert.equal(response.status, 504);
  assert.match((await response.json()).message, /work and charges may continue/);
});

test("concurrent questions are rejected without creating a second thread", async t => {
  let release;
  let calls = 0;
  const { url, headers } = await start(t, {
    ask: async () => { calls++; return new Promise(resolve => { release = resolve; }); }
  });
  const first = fetch(`${url}/ask`, { method: "POST", headers, body: JSON.stringify({ question: "First" }) });
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  const second = await fetch(`${url}/ask`, { method: "POST", headers, body: JSON.stringify({ question: "Second" }) });
  assert.equal(second.status, 429);
  release({ answer: "First answer", threadId });
  assert.equal((await first).status, 200);
  assert.equal(calls, 1);
});
