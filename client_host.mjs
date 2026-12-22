import http from "node:http";
import { spawn } from "node:child_process";

const program = process.argv[2];
const schema = (mark) => ({ type: "object", properties: { zone: { type: "string", ...(mark ? { "x-mcp-header": mark } : {}) } } });
const json = (res, status, body, headers = {}) => res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(body));
const result = (id, value) => ({ jsonrpc: "2.0", id, result: value });
const failure = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
const discovered = { resultType: "complete", supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, serverInfo: { name: "h", version: "1" } };

const event = (id, message) => `id: ${id}\nretry: 20\ndata: ${message ? JSON.stringify(message) : ""}\n\n`;

const tearing = (resumed) => {
  let asked;
  let calls = 0;
  let returns = 0;
  const answer = (req, res, m) => {
    if (req.method === "GET") {
      returns++;
      if (req.headers["last-event-id"] !== "e1" || returns > 5) answer.fault = "it came back wrongly";
      res.writeHead(200, { "Content-Type": "text/event-stream" }).flushHeaders();
      return setTimeout(() => resumed(res, asked), 20);
    }
    if (m.method === "server/discover") return json(res, 404, {});
    if (m.method === "initialize") return json(res, 200, result(m.id, { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "h", version: "1" } }));
    if (m.method === "tools/list") return json(res, 200, result(m.id, { tools: [{ name: "place", inputSchema: schema() }] }));
    if (m.method !== "tools/call") return res.writeHead(202).end();
    asked = m.id;
    if (++calls > 1) answer.fault = "it called the tool again";
    res.writeHead(200, { "Content-Type": "text/event-stream" }).write(event("e1"));
    return setTimeout(() => res.destroy(), 50);
  };
  return answer;
};

const hosts = {
  "lost-session": () => {
    let sessions = 0;
    let calls = 0;
    return (req, res, m) => {
      if (req.method === "DELETE") return res.writeHead(204).end();
      if (m.method === "initialize") return json(res, 200, result(m.id, { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "h", version: "1" } }), { "Mcp-Session-Id": `s${++sessions}` });
      if (m.method === "server/discover") return json(res, 400, failure(null, -32000, "no session"));
      if (m.method === "tools/call" && ++calls === 1) return json(res, 404, failure(null, -32001, "Session not found"));
      if (req.headers["mcp-session-id"] !== `s${sessions}`) return json(res, 400, failure(m.id ?? null, -32000, "wrong session"));
      if (m.id === undefined) return res.writeHead(202).end();
      if (m.method === "tools/list") return json(res, 200, result(m.id, { tools: [{ name: "place", inputSchema: schema() }] }));
      return json(res, 200, result(m.id, { content: [{ type: "text", text: `session ${sessions}` }] }));
    };
  },
  "moved-header": () => {
    let lists = 0;
    return (req, res, m) => {
      if (m.method === "server/discover") return json(res, 200, result(m.id, discovered));
      if (m.method === "tools/list") return json(res, 200, result(m.id, { resultType: "complete", tools: [{ name: "place", inputSchema: schema(++lists === 1 ? undefined : "Zone") }] }));
      if (req.headers["mcp-param-zone"] !== "=?base64?w6Q=?=") return json(res, 400, failure(m.id, -32020, "Header mismatch"));
      return json(res, 200, result(m.id, { resultType: "complete", content: [{ type: "text", text: `lists ${lists}` }] }));
    };
  },
  "slow-bytes": () => async (req, res, m) => {
    if (m.method === "server/discover") return json(res, 200, result(m.id, discovered));
    if (m.method === "tools/list") return json(res, 200, result(m.id, { resultType: "complete", tools: [{ name: "place", inputSchema: schema() }] }));
    const answer = JSON.stringify(result(m.id, { resultType: "complete", content: [{ type: "text", text: "Zürich" }] }), null, 1);
    const wire = `: hello\r\n\r\nevent: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: m.id, progress: 1.5, message: "half" } })}\r\n\r\n` + answer.split("\n").map((line) => `data: ${line}\r\n`).join("") + "\r\n";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const byte of Buffer.from(wire)) {
      res.write(Buffer.from([byte]));
      await new Promise(setImmediate);
    }
  },
  "cut-stream": () => (req, res, m) => {
    if (m.method === "server/discover") return json(res, 200, result(m.id, discovered));
    if (m.method === "tools/list") return json(res, 200, result(m.id, { resultType: "complete", tools: [{ name: "place", inputSchema: schema() }] }));
    res.writeHead(200, { "Content-Type": "text/event-stream" }).end(`data: ${JSON.stringify(result(m.id, {}))}`);
  },
  silent: () => {
    let asked;
    const answer = (req, res, m) => {
      if (m.method === "server/discover") return json(res, 404, {});
      if (m.method === "initialize") return json(res, 200, result(m.id, { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "h", version: "1" } }));
      if (m.method === "tools/list") return json(res, 200, result(m.id, { tools: [{ name: "place", inputSchema: schema() }] }));
      if (m.method === "tools/call") return void (asked = m.id);
      if (m.method === "notifications/cancelled") answer.fault = m.params.requestId === asked ? undefined : "it gave up another request";
      return res.writeHead(202).end();
    };
    answer.fault = "it never said that it gave up";
    return answer;
  },
  "torn-stream": () => tearing((res, id) => res.write(event(`e2`, result(id, { content: [{ type: "text", text: "after the tear" }] })))),
  "endless-tears": () => tearing((res) => res.destroy()),
  locked: () => (req, res) => res.writeHead(401, { "WWW-Authenticate": 'Bearer scope="read"' }).end(),
};

const expected = {
  "lost-session": [0, "ok: session 2"],
  "moved-header": [0, "ok: lists 2"],
  "slow-bytes": [0, "progress 1.5 half\nok: Zürich"],
  "cut-stream": [1, "the answer never came"],
  silent: [1, /timed? ?out/i],
  "torn-stream": [0, "ok: after the tear"],
  "endless-tears": [1, "the answer never came"],
  locked: [1, 'status 401: Bearer scope="read"'],
};

const visit = async (name) => {
  const answer = hosts[name]();
  const server = http.createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) body += part;
    answer(req, res, body ? JSON.parse(body) : {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const peer = spawn(program, [`http://127.0.0.1:${server.address().port}/mcp`], { env: { ...process.env, MCP_CONFORMANCE_SCENARIO: name === "silent" ? "one-hurried-place" : "one-place" } });
  let said = "";
  peer.stderr.on("data", (part) => (said += part));
  const timer = setTimeout(() => peer.kill(), 10_000);
  const code = await new Promise((done) => peer.on("close", done));
  clearTimeout(timer);
  server.closeAllConnections();
  server.close();
  const [status, words] = expected[name];
  const fits = words instanceof RegExp ? words.test(said) : said.trim() === words;
  if (code === status && fits && !answer.fault) return true;
  console.log(`FAIL client ${name}: exit ${code}, said ${JSON.stringify(said)} ${answer.fault ?? ""}`);
  return false;
};

const passed = await Promise.all(Object.keys(hosts).map(visit));
if (passed.includes(false)) process.exit(1);
console.log(`client ok (${passed.length} servers)`);
