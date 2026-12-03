# Alyvix Studio

Alyvix Studio is the visual editor of Alyvix test cases: a canvas where a test case is a graph of
nodes, with a recorder, an inspector for locators, a drawing surface for computer vision, run and
debug, and a player that replays a run on the graph.

Studio does not execute test cases itself. It starts the Alyvix runtime (the Python package
`alyvix`, in its own repository) and talks to it.

> **Status:** early development. The repository holds the shared tooling (formatting, linting, type
> checking, tests, dependency checks) and the interface between the editor and its host. The
> packages below are added step by step.

## Architecture

```mermaid
flowchart LR
    subgraph packages ["packages/ (planned)"]
        GM["graph-model: test case model, editing commands, undo"]
        UI["editor-ui: canvas, nodes, panels"]
        RP["report-player: replay of a run on the graph"]
        TH["theme: design tokens, light and dark themes"]
        MCP["mcp-server: editing commands as tools"]
    end
    subgraph apps ["apps/ (planned)"]
        DESK["desktop: Electron main process, packaging"]
    end
    RUNTIME["Alyvix runtime process (other repository)"]
    UI -->|"every edit is a command"| GM
    UI -->|"styles"| TH
    RP -->|"reads the model"| GM
    RP -->|"styles"| TH
    MCP -->|"runs commands"| GM
    DESK -->|"hosts, through the HostBridge interface"| UI
    DESK -->|"JSON-RPC on standard input and output"| RUNTIME
```

_The planned workspaces and how they will depend on each other. Today only the host part of
`editor-ui` exists. The editor talks to the outside only through one interface, `HostBridge`, so
the same editor can later run in a browser host. Every change to a test case is a command of
`graph-model`, which is the only place where a test case is modified._

`HostBridge` and the pairing with the local companion are described, with their own diagrams, in
[docs/host-bridge.md](docs/host-bridge.md).

## Getting started

### Requirements

- Node.js 22.12 or newer in the 22 line
- npm 10

### Installation

```sh
npm ci
```

## Usage

There is no application to start yet. The commands of the next section check the repository.

## Project structure

```text
packages/editor-ui/         the editor; today only src/host: HostBridge and the companion messages
docs/host-bridge.md         the interface between the editor and its host, the companion pairing
tests/                      repository checks: SPDX headers, licenses of the dependencies
eslint.config.js            lint rules
tsconfig.json               strict TypeScript settings for the whole repository
package.json                workspaces, scripts, tool versions
.github/workflows/ci.yml    checks on Windows and Linux
```

## Testing

| Check                                                  | Command                |
| ------------------------------------------------------ | ---------------------- |
| Format                                                 | `npm run format:check` |
| Lint                                                   | `npm run lint`         |
| Types                                                  | `npm run typecheck`    |
| Tests (including SPDX headers and dependency licenses) | `npm test`             |
| Advisories                                             | `npm audit`            |
| All of the first four                                  | `npm run check`        |

The continuous integration runs the same commands on Windows and Linux.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE). Every source file starts with its SPDX lines; a test
checks this.
