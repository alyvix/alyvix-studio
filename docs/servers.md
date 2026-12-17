# Servers in the editor

What the window shows of the server profiles, the vault and the test cases of an Alyvix Server. The main process side (the files, the sign-in, the requests) is in [desktop.md](desktop.md#servers-and-the-vault).

## Servers and the vault

**Settings, Servers** keeps the profiles of the Alyvix Servers the user works with: a name, the
address (`https://`; plain `http://` only for this computer), the tenant and the way to sign in:

- **With a personal access token**: the user makes the token on the server (`axp_` followed by 64
  hexadecimal digits in lower case, the one rule of `checkAccessToken` in `sign-in.ts`) and pastes it. Studio tries it on the testcases of the tenant before it keeps
  it, so the token needs at least the role viewer there.
- **At the identity provider of the server**: Studio asks the server which provider it uses
  (`GET /alpha/v1/sign-in`, the one route of the server that needs no token), then signs the user
  in with the authorisation code flow and PKCE, in the browser of the system, with the redirect to
  a port of this computer that the system chose at random.

The profiles are in `servers.json` in the user data folder; the tokens are only in the vault and in
the main process, never in the window, a file in clear, a log or a message. A certificate that the
system does not trust is shown to the user with its SHA-256 fingerprint before anything is sent;
the user can trust it for that one profile, and take this back later (**Stop trusting it**). Every
other problem of a certificate is refused.

```mermaid
sequenceDiagram
    participant W as Window (ServerSettings)
    participant M as Main process (ServerProfiles)
    participant S as Alyvix Server
    participant B as Browser of the system
    participant P as Identity provider
    W->>M: servers.sign_in (the name of a profile)
    M->>S: GET /alpha/v1/sign-in (no token)
    S-->>M: issuer and client id
    M->>P: GET /.well-known/openid-configuration
    M->>M: listen on 127.0.0.1 (random port), make state and PKCE verifier
    M->>B: open the authorisation address (state, S256 challenge)
    B->>P: the user signs in
    P-->>B: redirect to 127.0.0.1:port/callback with code and state
    B->>M: the code (a wrong state is refused)
    M->>P: POST token endpoint (code and verifier)
    P-->>M: ID token
    M->>S: GET /alpha/v1/{tenant}/testcases with the token
    S-->>M: 200
    M->>M: keep the token in the vault
    M-->>W: signed in (never the token)
```

_A sign-in through the identity provider (`apps/desktop/src/main/sign-in.ts`). A personal access
token skips the provider: the window sends the typed token once, and the main process tries it on
the server and keeps it. The server checks the ID token as a bearer token, so Studio needs no
secret of a client._

The **vault** (`apps/desktop/src/main/vault.ts`) keeps the server tokens and the secret parameters
that the user chose to keep, in one encrypted file, `vault.json`. The operating system protects it
where it can (Electron `safeStorage`: the credential store of Windows, the Keychain of macOS, the
secret service of Linux). On Linux without a secret service Electron would only hide the data with
a fixed key, so Studio refuses that and asks for a passphrase instead (**Settings, Vault**): its key
is made with Argon2id (64 MiB, 3 passes, 4 lanes) and the data is encrypted and authenticated with
AES-256-GCM. The passphrase is typed once in each session; when it is forgotten, the vault is
deleted and the secrets are kept again.

```mermaid
flowchart LR
    subgraph window ["Window (no secret stays here)"]
        RF["RunForm: a secret typed, or 'Keep this value in the vault'"]
        SS["ServerSettings: a token typed once"]
        VS["VaultSettings: the passphrase"]
    end
    subgraph main ["Main process"]
        H["host.ts: checks every request"]
        V["Vault"]
        SP["ServerProfiles"]
        R["runtime process: the run"]
    end
    subgraph disk ["User data folder"]
        VF["vault.json (encrypted)"]
        SF["servers.json (no token)"]
    end
    OS["safeStorage of the system"]
    RF -->|"secrets.store, or the key of a kept secret"| H
    SS -->|"servers.sign_in"| H
    VS -->|"secrets.unlock"| H
    H --> V
    H --> SP
    SP -->|"the token of a profile"| V
    H -->|"the value of a kept secret, at the start of a run"| R
    V -->|"system protection"| OS
    V -->|"writes"| VF
    SP -->|"writes"| SF
```

_Where the vault sits. The window can name a kept secret of a test case only by its key
(`parameter:<testcase id>`, the name of the parameter); it can never name a server token, and it
never gets a value back. The main process puts the value into the run request itself._

### Test cases on a server

**Open from server** lists the test cases of the tenant of a profile: the name, when and by whom
the last revision was saved, who is editing it ("Being edited by ..."), and whether the server runs
it. **Open** takes the editing lease, which Studio renews while the test case is open and releases
when another test case opens or the window closes. When another user holds the lease, Studio says
who and offers **Open read-only**: the test case can be looked at and run here, and changes are
kept with Save as.

**Save to server** asks for the name the first time and sends the test case as a new test case;
from then on **Save** sends a new revision, based on the one that was opened. The same dialog has
the switch **Enabled for execution** and its interval (every 5 minutes by default). When somebody
else saved a newer revision in the meantime, Studio says who and when, and offers plain choices:
**Compare**, **Save mine on top**, **Open theirs**, **Save mine on this computer**, or **Decide
later**. **Compare** shows their revision next to yours, both read-only, one graph at a time (Main,
Fail, Exit and each function), with the nodes that differ marked as added, removed or changed;
**Back to the choices** (or Escape) returns to the question.

When the file is already on the server under another name (it was saved there before, then
renamed here), **Save to server** says under which name and who saved its newest revision, and
offers three choices, each with one line that says what happens: **Rename it on the server**,
**Save as a new test case**, or **Keep the name of the server**. Renaming and keeping take the
editing lease first (when somebody else holds it, Studio says who and saves nothing) and save
the file on top of the newest revision of the server.

A server older than Studio may not take a file that has parts it does not know yet (a server
answers `archive_invalid`). Every save to a server then says that the server did not take the
file, with the reason of the server, and that the server is probably older than Studio: its
administrator updates it, and the save is done again.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Window (editor)
    participant M as Main process (ServerCopies)
    participant S as Alyvix Server
    U->>W: Open from server, Open
    W->>M: servers.open_testcase (profile, id, edit)
    M->>S: take the lease, download the head revision
    M-->>W: a copy that the runtime may load
    U->>W: changes, then Save
    W->>M: servers.save_testcase
    M->>S: PUT head, If-Match: the revision it is based on
    S-->>M: 412: somebody else saved
    M-->>W: head_changed (who, when)
    W->>U: Compare, Save mine on top, Open theirs, Save mine on this computer, Decide later
    U->>W: Compare
    W->>M: servers.newer_graph
    M->>S: GET the graph of their revision
    M-->>W: their graph, shown next to mine with the differences marked
    U->>W: Back to the choices, Save mine on top
    W->>M: servers.save_testcase (on top)
    M->>S: PUT head, If-Match: their revision
    S-->>M: 200: the new revision
```

_Open, save, and a conflict with its compare. The window names a profile and a test case only;
the main process adds the token, and the revision check of the server, not the lease, is what
keeps two saves from losing each other's work. The details, also of the three choices for a name,
are in [desktop.md](desktop.md) ("The test cases of a server")._

**Runs on the server**, next to the name of the server, lists the runs of the test case that the
server stored, the newest first: when each started, how it ended, who started it (its schedule,
Run once, or an upload) and how long it took. **Open** shows a run in the report player, as if
its report file had been opened from disk; Studio downloads the file and removes it when the
report closes. **Run once on the server** asks the server to run its revision now. When the
tenant has more than one place, Studio asks where; when the test case has changes that are not
on the server yet, Studio says so and offers **Save to the server and run** or **Run the revision
of the server**. The dialog then says where the run is (waiting, running, stored, or why it did
not start or was not stored) and offers **Open the run** at the end of a stored run. A run that
could not start has no report: the dialog and its row in the list say so, and what to fix on the
server before running again, instead of offering to open it. **Verify on the server**
runs it once in the same way, with the same questions (**Save to the server and verify**); when
the run is stored, it opens by itself in the report player with the list Vision in front.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Window (ServerRunsDialog)
    participant M as Main process (ServerCopies)
    participant S as Alyvix Server
    U->>W: Run once on the server
    W->>M: servers.locations
    M->>S: GET locations
    S-->>M: two places
    W->>U: where should it run?
    U->>W: rome, Run at this place
    W->>M: servers.run_once (rome)
    M->>S: POST testcases/{id}/run-now { location: rome }
    S-->>M: 202: the id of the request
    loop every 3 seconds while it waits or runs
        W->>M: servers.run_request (its id)
        M->>S: GET run-requests/{id}
        S-->>M: queued, running, then finished with the run id
    end
    U->>W: Open the run (Verify does it by itself)
    W->>M: servers.open_run (the run id)
    M->>S: GET runs/{run id}/report
    S-->>M: the report file (at most 64 MiB)
    M-->>W: a temporary file that the runtime may load
    W->>U: the report player (Verify: with the list Vision in front)
```

_Run once in a tenant with two places, then the report of that run. The window never talks to the
server; closing the dialog stops the questions, not the run. The details are in
[desktop.md](desktop.md) ("The runs of a test case of a server")._
