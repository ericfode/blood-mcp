# blood-mcp

Model Context Protocol servers for [Blood](https://github.com/anomalyco/blood) 0.0.19: tools, resources, prompts and interactive pages over streamable HTTP, with input schemas made from Blood types. One endpoint serves the 2026-07-28 protocol and the three before it (2025-11-25, 2025-06-18, 2025-03-26).

```sh
blood pkg add https://github.com/ericfode/blood-mcp --rev <commit> --path pkg/mcp
```

Pin a full commit of `main`; there are no tags. `pkg/mcp` is the protocol and needs no capability. To serve it over HTTP, add `pkg/mcp_http` the same way, with `http` as a direct dependency:

```
Dep { name: "mcp_http", source: .Git { url: "https://github.com/ericfode/blood-mcp", rev: "<commit>", path: "pkg/mcp_http" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }

grants: [
    Grant { via: ["http", "schedule"], caps: [.Clock] }
    Grant { via: ["http", "tls"], caps: [.Fs] }
    Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
]
```

```blood
@derive(std.Json, mcp.Schema)
struct Pair {
    @mcp.Schema(description: "The first number")
    pub a: i64
    pub b: i64
}

layer Desk: mcp.Tools {
    fn list(_caller: mcp.Caller) -> Vec<mcp.Tool> { [mcp.tool<Pair>("add", "Adds two numbers").reads()] }
    fn call(call: mcp.Call) -> mcp.Reply {
        match call.tool {
            "add" => call.using<Pair> { p => mcp.Reply.text("${p.a + p.b}") },
            _ => mcp.Reply.unknown(call),
        }
    }
}

pub fn main() fails { std.sys.IoError, mcp_http.ServeError } {
    provide { std.sys.Host, std.tasks.Tasks = std.tasks.PoolTasks } {
        let (bound, handle) = http.BoundServer.bind(http.ServerConfig { port: 3000 })?
        defer handle.release()
        provide { mcp_http.Runway.Live(handle.share()), Desk, mcp.Resources.None, mcp.Prompts.None, mcp_http.Gate.Open } {
            mcp_http.Site { server: mcp.Server { name: "desk", version: "1.0.0" } }.serve(move bound, http.WorkerConfig {})?
        }
    }
}
```

| Entry point | Use |
|---|---|
| `mcp.Tools` | the service you write: `list` and `call` |
| `mcp.Schema` | derive it for a tool's input or output type; attributes `description`, `rename`, `header`, `minimum`, `maximum`, `any`, `closed` |
| `mcp.tool<I>(name, description)` | a tool whose input schema comes from `I`; then `.returning<O>()`, `.reads()`, `.requiring(scope)` |
| `call.using<I> { input => .. }` | reads the arguments, or answers with a tool failure that says what does not fit |
| `mcp.Reply` | `text`, `data`, `failure`, `with`, `with_data` |
| `call.report(done, total, message)` | progress for a client that asked for it; the layer then says `needs { mcp.Flights }` |
| `call.stopped()` | whether to stop work, because the client left or the server is closing; a long tool asks it now and then |
| `Tool.takes_long()` | answers as a stream, so that a client that leaves is noticed even when it did not ask for progress |
| `mcp.fold(json, budget)`, `Reply.compact` | JSON cut to a number of bytes: small fields and first rows stay, and the rest is counted; add the whole value for a page with `.with_data` |
| `mcp.Resources` | `list`, `templates` and `read`; use `mcp.Resources.None` for a server without them |
| `mcp.Template` | an address with values, such as `row://{table}/{id}`; `{+path}` also takes `/`, `?` and `#` |
| `mcp.Prompts` | `list` and `write`; use `mcp.Prompts.None` for a server without them |
| `mcp.page(uri, name, rules)` | the resource for an interactive page; `PageRules` states the origins and permissions it needs |
| `Tool.showing(uri)`, `.only_for(.Page)` | the page that shows a tool's result, and tools that only the page calls |
| `Caller.side` | whether the model or the page sent the request; a gate that can tell sets it |
| `mcp_page.View` | the page's own end of the bridge to its host, for a page written in Blood; needs no capability |
| `mcp.audit(caller)` | what does not fit together, such as a tool that shows a missing page; call it in a test |
| `mcp_http.Site.serve` | a whole server on a bound socket |
| `mcp_http.Site.answer` | one request to one response, for a server that has its own routes |
| `mcp_http.Runway.Live(handle)` | carries slow calls and gives tools `mcp.Flights`; `Runway.None` with `mcp.Flights.None` answers every call at once |
| `mcp_http.Gate` | decides who the caller is from the request; `Gate.Open` lets everyone in |
| `mcp.Server.receive` | the protocol without HTTP: caller, body and a header lookup in, status and body out |

A template value is decoded, so it can hold `/` and `..`: check it before you use it as a path.

`mcp_page.View` does no messaging itself. Give each message from the host to `receive`, act on the events it returns, and post what `to_send` holds. A page may call tools after `Opened`, and answers `Closing` with `closed`. In a browser, take messages only from the parent window.

A field renamed for `std.Json` needs the same `rename` in `@mcp.Schema`. A browser page may call the server only from this machine or from an address in `Site.origins`.

Slow calls run on `Site.slow_calls` tasks of their own, four by default. Only a 2026-07-28 client that leaves stops its call: older versions say that a lost connection is no cancellation.

Not here yet: sessions and notifications, and a client.

`bash gate.sh` runs the tests, the protocol model, `check` and `lint`. `bash conformance.sh` runs the scenarios in `conformance.txt` from the official MCP conformance suite, and a page against the host library of `@modelcontextprotocol/ext-apps`.
