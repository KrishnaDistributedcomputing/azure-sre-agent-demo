const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const html = readFileSync(path.join(__dirname, "..", "portal", "index.html"), "utf8");
const script = html.match(/<script id="native-mcp-script">([\s\S]*?)<\/script>/)[1];
const secret = "a".repeat(43);
const threadId = "1f443b04-1713-432c-abdd-4f32c02b3558";
class Element {
  constructor() { this.value = ""; this.checked = false; this.dataset = {}; this.textContent = ""; this.listeners = {}; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  removeAttribute(name) { delete this[name]; }
}
function load(fetch) {
  const elements = {};
  const context = vm.createContext({
    fetch, AbortController, setTimeout, clearTimeout,
    localAssistantContext: () => '{"scenario":"queue-backlog","provenance":"Static, not telemetry"}',
    document: { querySelector: selector => elements[selector] ||= new Element() }
  });
  vm.runInContext(script, context);
  return elements;
}
const response = (body, status = 200) => ({
  ok: status === 200, status, headers: { get: () => "application/json" }, json: async () => body
});
async function pair(elements) {
  elements["#mcp-consent"].checked = true;
  elements["#mcp-consent"].listeners.change();
  elements["#mcp-pairing"].value = secret;
  await elements["#mcp-connect"].listeners.click();
}

test("MCP startup performs no network calls and requires separate Azure consent", async () => {
  const elements = load(() => { throw new Error("Unexpected network call"); });
  assert.equal(elements["#mcp-connect"].disabled, true);
  assert.equal(elements["#mcp-ask"].disabled, true);
  elements["#mcp-pairing"].value = secret;
  await elements["#mcp-connect"].listeners.click();
  assert.match(elements["#mcp-status"].textContent, /consent first/);
});

test("paired native request uses only loopback, excludes context by default and renders plain text", async () => {
  const requests = [];
  const elements = load(async (url, options) => {
    requests.push({ url, options });
    return response(url.endsWith("/status") ? { ready: true, agent: "msdn-sre-agent" } : { threadId, answer: "<script>alert(1)</script>" });
  });
  await pair(elements);
  assert.equal(elements["#mcp-pairing"].value, "");
  elements["#mcp-question"].value = "Read only";
  await elements["#mcp-form"].listeners.submit({ preventDefault() {} });
  assert.equal(requests[1].url, "http://127.0.0.1:11435/ask");
  assert.equal(requests[1].options.headers.Authorization, `Bearer ${secret}`);
  assert.equal(requests[1].options.credentials, "omit");
  assert.deepEqual(JSON.parse(requests[1].options.body), { question: "Read only" });
  assert.match(elements["#mcp-result"].textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(elements["#mcp-result"].innerHTML, undefined);
  assert.match(elements["#mcp-thread"].href, /sre.azure.com.*1f443b04/);
  assert.equal(requests.length, 2);
});

test("native scenario sharing sends exactly the approved preview only when enabled", async () => {
  let submitted;
  const elements = load(async (url, options) => {
    if (url.endsWith("/status")) return response({ ready: true, agent: "msdn-sre-agent" });
    submitted = JSON.parse(options.body);
    return response({ threadId, answer: "Native answer" });
  });
  await pair(elements);
  elements["#mcp-context"].checked = true;
  elements["#mcp-context"].listeners.change();
  elements["#mcp-question"].value = "Explain";
  await elements["#mcp-form"].listeners.submit({ preventDefault() {} });
  assert.equal(submitted.context, elements["#mcp-preview"].value);
});

test("native errors are not replaced by an Ollama answer or a success message", async () => {
  let calls = 0;
  const elements = load(async url => {
    calls++;
    return response(url.endsWith("/status") ? { ready: true, agent: "msdn-sre-agent" } : { message: "Azure CLI authentication failed", threadId }, url.endsWith("/status") ? 200 : 502);
  });
  await pair(elements);
  elements["#mcp-question"].value = "Explain";
  await elements["#mcp-form"].listeners.submit({ preventDefault() {} });
  assert.match(elements["#mcp-status"].textContent, /Azure CLI authentication failed/);
  assert.equal(elements["#mcp-status"].dataset.error, "true");
  assert.equal(elements["#mcp-result"].textContent, "");
  assert.equal(elements["#mcp-thread"].hidden, false);
  assert.equal(calls, 2);
});

test("native consent withdrawal aborts waiting and removes local secrets and results", async () => {
  const elements = load(async (url, options) => {
    if (url.endsWith("/status")) return response({ ready: true, agent: "msdn-sre-agent" });
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  });
  await pair(elements);
  elements["#mcp-question"].value = "Question";
  const pending = elements["#mcp-form"].listeners.submit({ preventDefault() {} });
  elements["#mcp-consent"].checked = false;
  elements["#mcp-consent"].listeners.change();
  await pending;
  assert.equal(elements["#mcp-pairing"].value, "");
  assert.equal(elements["#mcp-result"].textContent, "");
  assert.equal(elements["#mcp-ask"].disabled, true);
  assert.match(elements["#mcp-status"].textContent, /native threads are not deleted/);
});
