# blood-mcp

[![BloodPkg](https://bloodpkg.org/badge/ericfode/blood-mcp.svg)](https://bloodpkg.org/pkg/ericfode/blood-mcp/)

Model Context Protocol servers and clients for [Blood](https://github.com/anomalyco/blood) 0.0.19: tools, resources, prompts and interactive pages over streamable HTTP, with input schemas made from Blood types. Servers and clients speak the 2026-07-28 protocol and the three before it (2025-11-25, 2025-06-18, 2025-03-26).

```sh
blood pkg add https://github.com/ericfode/blood-mcp --tag v0.1.0 --path pkg/mcp
```

`pkg/mcp` is the protocol and needs no capability. To serve it over HTTP, add `pkg/mcp_http` the same way, with `http` as a direct dependency:

```
Dep { name: "mcp_http", source: .Git { url: "https://github.com/ericfode/blood-mcp", tag: "v0.1.0", path: "pkg/mcp_http" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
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
| `mcp.Changes.announce(change)` | tells every client that asked: `.Tools`, `.Prompts`, `.Resources`, or `.Resource(uri)`; set `announces: true` in `mcp.Server` |
| `mcp_http.Runway.Live(handle)` | carries slow calls and standing streams, and gives `mcp.Flights` and `mcp.Changes`; `Runway.None` with `mcp.Flights.None` answers every call at once |
| `mcp_http.Gate` | decides who the caller is from the request; `Gate.Open` lets everyone in |
| `mcp.Server.receive` | the protocol without HTTP: caller, body and a header lookup in, status and body out |

A template value is decoded, so it can hold `/` and `..`: check it before you use it as a path.

`mcp_page.View` does no messaging itself. Give each message from the host to `receive`, act on the events it returns, and post what `to_send` holds. A page may call tools after `Opened`, and answers `Closing` with `closed`. In a browser, take messages only from the parent window.

A field renamed for `std.Json` needs the same `rename` in `@mcp.Schema`. A browser page may call the server only from this machine or from an address in `Site.origins`.

Slow calls run on `Site.slow_calls` tasks of their own, four by default. Only a 2026-07-28 client that leaves stops its call: older versions say that a lost connection is no cancellation.

A server with `announces: true` keeps standing streams. A 2026-07-28 client opens one with `subscriptions/listen`. An older client gets a session when it opens, watches resources with `resources/subscribe` and reads its stream with GET. Changes that come while an older client is away wait for it, one for each thing that changed. Sessions live in the memory of one process: after a restart, or when more than 1,024 clients are known, an old session is answered with 404 and the client opens a new one. Without `announces` the server keeps nothing between requests.

Quiet streams carry an empty comment every `Site.beat_ms`, 20 seconds by default, so that proxies and clients do not give up on them.

## Client

`pkg/mcp_client` is the protocol without I/O or capabilities, and `pkg/mcp_client_http` sends it with Blood's `http.Client`. Add both like the server packages.

```blood
priv fn add(url: str) -> str needs { http.Client } fails { mcp_client_http.Lost } {
    provide { mcp_client_http.Listener.None } {
        let remote = mcp_client_http.Remote.at(url, mcp_client.Client.new("caller", "1.0.0"))
        remote.connect()?
        defer remote.close()
        let _ = remote.tools()?
        remote.call_tool("add", r#"{"a":2,"b":3}"#)?.text
    }
}
```

| Entry point | Use |
|---|---|
| `Remote.connect` | asks for the newest protocol first and opens a session with an older server |
| `Remote.tools` | every page of tools, and the names and reasons of those left out because their header marks are broken; call it before `call_tool`, because some tools need arguments in headers |
| `Remote.call_tool(name, arguments)` | an `Outcome`: `text`, `structured`, `failed`, and `data<T>()` to decode it |
| `Remote.ask(method, params)` | any other request; the result as JSON |
| `mcp_client_http.Listener` | hears progress and notes, and answers what a server asks for, such as `elicitation/create` |
| `Client.offering(capabilities)`, `.following()` | what the client can answer, and whether it asks for progress |
| `mcp_client.Client`, `mcp_client.Ear` | the same without HTTP: letters to send, and what each answer means |

Provide `http.Client.Bearer` around it for a token. `Lost.Unauthorized` holds the server's challenge. The timeouts are `Remote.timeout`: a call may take any time, but not stay silent for more than 60 seconds. One `Remote` makes one call at a time.

To hear of changes, fork a task that follows a standing stream and stop it with `task.cancel()`:

```blood
priv fn follow(standing: mcp_client_http.Standing) -> bool needs { http.Client, mcp_client_http.Listener } {
    let ended: Result<(), mcp_client_http.Lost> = try standing.follow()
    ended.is_ok()
}
```

`remote.stand(mcp.Interest { tools: true, uris: ["note://a"] })` makes the `Standing`, and the `Listener` hears each change. `follow` returns when the server ends the stream; after `Lost.Cut`, read your lists again, because changes may have passed. An older server may also ask its client something on this stream. When an older server's stream is torn, the client returns to it and does not ask twice.

Not here yet: this library's server does not resume a cut stream.

`bash gate.sh` runs the tests, the protocol models, `check` and `lint`. `bash conformance.sh` runs the scenarios in `conformance.txt` and `conformance_client.txt` from the official MCP conformance suite, the client against servers that lose a session or tear a stream, the official client on standing streams, and a page against the host library of `@modelcontextprotocol/ext-apps`.

## Status

Early, like Blood itself. It is tested with Blood 0.0.19 and may need changes for later versions. The interface can change between tags, so pin one.

Bug reports are welcome as issues. Include the Blood version and a small example. For a security problem, use "Report a vulnerability" on the Security tab instead.

MIT license, see [LICENSE](LICENSE).

Other libraries in this set:

- [blood-oauth](https://github.com/ericfode/blood-oauth): OAuth 2.1 authorization server
- [blood-passkey](https://github.com/ericfode/blood-passkey): passkey sign-in (WebAuthn)
- [blood-pgkit](https://github.com/ericfode/blood-pgkit): PostgreSQL sessions, transactions with a known outcome, and typed rows
- [blood-workers](https://github.com/ericfode/blood-workers): work in separate processes
- [blood-views](https://github.com/ericfode/blood-views): derived views that update only what changed
- [blood-spacemolt](https://github.com/ericfode/blood-spacemolt): typed client and fake server for the game SpaceMolt
