import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge"

const page = spawn(process.argv[2], { stdio: ["pipe", "pipe", "inherit"] })
const seen = []
const transport = {
  start: async () => {
    createInterface({ input: page.stdout }).on("line", (line) => transport.onmessage?.(JSON.parse(line)))
  },
  send: async (message) => void page.stdin.write(`${JSON.stringify(message)}\n`),
  close: async () => page.stdin.end(),
}
const bridge = new AppBridge(null, { name: "host", version: "1" }, { serverTools: {}, serverResources: {}, message: { text: {} } })
const ready = new Promise((resolve) => { bridge.oninitialized = resolve })
const sized = new Promise((resolve) => { bridge.onsizechange = resolve })
bridge.oncalltool = async (params) => {
  seen.push(["tool", params])
  return { content: [{ type: "text", text: "ok" }] }
}
bridge.onmessage = async (params) => {
  seen.push(["message", params])
  return {}
}
bridge.onreadresource = async (params) => {
  seen.push(["read", params])
  return { contents: [{ uri: params.uri, text: "a" }] }
}
bridge.onrequestdisplaymode = async (params) => {
  seen.push(["mode", params])
  return { mode: params.mode }
}
const limit = setTimeout(() => { console.error("the page did not finish", JSON.stringify(seen)); process.exit(1) }, 10_000)
await bridge.connect(transport)
await ready
await bridge.sendToolInput({ arguments: { a: 1 } })
seen.push(["size", await sized])
await bridge.teardownResource({})
const code = await new Promise((resolve) => { page.on("exit", resolve) })
clearTimeout(limit)
const got = JSON.stringify(seen.toSorted(([a], [b]) => a.localeCompare(b)))
const want = JSON.stringify([
  ["message", { role: "user", content: [{ type: "text", text: 'echo gave {"content":[{"type":"text","text":"ok"}]}' }] }],
  ["mode", { mode: "fullscreen" }],
  ["read", { uri: "note://a" }],
  ["size", { width: 320, height: 200 }],
  ["tool", { name: "echo", arguments: { a: 1 } }],
])
if (code !== 0 || got !== want) {
  console.error(`exit ${code}\ngot  ${got}\nwant ${want}`)
  process.exit(1)
}
console.log("page ok")
