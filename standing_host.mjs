import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ResourceUpdatedNotificationSchema, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";

const url = process.argv[2];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (what, holds) => {
  for (let i = 0; i < 60; i++) {
    if (holds()) return;
    await wait(50);
  }
  assert.fail(`never happened: ${what}`);
};
const terms = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const post = (method, params, name) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(name ? { "Mcp-Name": name } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-1`, method, params: { ...params, _meta: terms } }),
  });
const trigger = async (name) => (await post("tools/call", { name }, name)).json();

const listen = async (notifications) => {
  const response = await post("subscriptions/listen", { notifications });
  const heard = { messages: [], beats: 0, over: false };
  (async () => {
    let rest = "";
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      rest += part;
      const events = rest.split("\n\n");
      rest = events.pop();
      for (const event of events) event.startsWith(":") ? heard.beats++ : heard.messages.push(JSON.parse(event.split("data: ")[1]));
    }
    heard.over = true;
  })();
  await until("the acknowledgement", () => heard.messages.length > 0);
  return heard;
};

const newer = await listen({ toolsListChanged: true, resourceSubscriptions: ["test://static-text", "test://nothing"] });
assert.deepEqual(newer.messages[0].params.notifications, { toolsListChanged: true, resourceSubscriptions: ["test://static-text"] });
const deaf = await listen({});

const join = async () => {
  const transport = new StreamableHTTPClientTransport(new URL(url));
  const client = new Client({ name: "standing", version: "1" });
  const heard = [];
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => void heard.push(n.params.uri));
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => void heard.push("tools"));
  await client.connect(transport);
  const session = transport.sessionId;
  return { client, transport, heard, session };
};
const [older, other] = await Promise.all([join(), join()]);
assert.notEqual(older.session, other.session);
await older.client.subscribeResource({ uri: "test://static-text" });
await wait(300);

await trigger("change_static_text");
await trigger("test_trigger_tool_change");
await trigger("test_trigger_prompt_change");
await until("the older client hears both", () => older.heard.length === 2);
await until("the other client hears the tools", () => other.heard.length === 1);
await until("the newer client hears both", () => newer.messages.length === 3);
await older.client.unsubscribeResource({ uri: "test://static-text" });
await trigger("change_static_text");
await until("the newer client hears the text again", () => newer.messages.length === 4);
await until("a beat", () => deaf.beats > 1);
assert.deepEqual(older.heard.sort(), ["test://static-text", "tools"]);
assert.deepEqual(other.heard, ["tools"]);
assert.equal(deaf.messages.length, 1);
assert.ok(newer.messages.every((m) => m.params._meta["io.modelcontextprotocol/subscriptionId"] === "subscriptions/listen-1"));

await older.transport.terminateSession();
const old = (method, session) => fetch(url, { method, headers: { Accept: "text/event-stream", "MCP-Protocol-Version": "2025-11-25", ...(session ? { "Mcp-Session-Id": session } : {}) } });
assert.equal((await old("GET", older.session)).status, 404);
assert.equal((await old("DELETE", older.session)).status, 404);
assert.equal((await old("GET")).status, 400);

const began = Date.now();
await trigger("stop_server");
await until("the newer streams end", () => newer.over && deaf.over);
assert.ok(Date.now() - began < 2_000, "the server ends its streams late");
assert.equal(newer.messages.at(-1).result.resultType, "complete");
await Promise.all([older.client.close(), other.client.close()]);
console.log("standing streams ok");
