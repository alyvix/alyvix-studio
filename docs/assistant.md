# The assistant

The tools of an assistant, the panel of the assistant in the window and the tool server.

## The tools of an assistant

`packages/assistant-tools` is what an assistant gets to work on a test case: a list of tools,
each with a name, a description and the JSON Schema of its input, and the object that does a
tool call. No tool is written by hand twice:

- **The edit tools are the commands of `graph-model`.** `scripts/generate.ts` reads the type
  `Command` (`packages/graph-model/src/commands.ts`) and makes one tool of each command, with
  the same name: the comment above a command is the description of the tool, and the members
  of the command are its input. A new command is a new tool after `npm run generate --workspace
@alyvix/assistant-tools`; a command without a comment stops the generator. `add_screenshot` is
  left out: a screenshot comes with a picture, which only a capture makes.
- **The other tools** are the members of the interface `ToolInputs` (`src/inputs.ts`), read the
  same way: `get_testcase_outline`, `get_node`, `get_node_type`, `read_guide`, `read_code_node`,
  `write_code_node`, `validate`, `run`, `get_run_result`, `start_recording`, `inspect_page`,
  `test_locator`.
- **The user guide comes with the tools.** The generator also writes `src/generated/guide.ts`
  from `docs/guide/*.md`, without the lines of pictures. `read_guide` without input lists the
  chapters with their first paragraph and the titles of their sections (a topic such as clicking
  a sub of a vision node is a section of a chapter with a broader title); with a chapter id it
  gives the whole chapter. So the panel and the tool server answer a how-to question from the
  same text that people read, and a change
  of the guide is a change of the answers after `npm run generate`. The instructions
  (`ASSISTANT_INSTRUCTIONS`) tell the assistant to read the guide and the node type before it
  answers such a question, to use the names that the screen shows, and to say so when the guide
  does not cover it.
- **The node types come from the descriptors.** `toolDefinitions` writes the id and the title of
  every node type of the catalog that is not `editor_only` into the description of `add_node`, and `get_node_type` answers
  with the whole descriptor of one type, so no text about the nodes is kept by hand.

The results, `src/generated/tool-schemas.ts` and `src/generated/guide.ts`, are kept in Git and checked by `npm run
generate:check`. The three members of a tool definition (`name`, `description`, `inputSchema`)
are the ones that the tool protocols of the assistants ask for. A tuple of the types (`from` and
`to` of `connect` are a node and a pin) is written as an array of one item type with
`minItems` and `maxItems`, not as a list in `items`: some providers refuse a request with that
form of draft 7 (Z.ai answers 400). A tuple of different types stops the generator.

```mermaid
sequenceDiagram
    participant A as Assistant
    participant T as AssistantTools
    participant H as Host (AssistantHost)
    participant E as TestcaseEditor
    A->>T: call("add_node", input)
    Note over T: the input is checked against the schema of the tool
    T->>T: applyCommand on the test case of the proposal
    T-->>A: the ids it made, or the refusal with its reason
    A->>T: call("get_testcase_outline")
    T-->>A: the test case with the changes that wait
    A->>T: call("validate")
    T->>H: validate(the test case with the changes, its code)
    H-->>T: the problems the runtime finds
    T-->>A: the problems
    Note over A,H: the turn of the assistant is over
    H->>T: settle()
    T->>H: review(proposal)
    H-->>T: the answer of the user, accept or reject
    T->>E: execute(the commands), when accepted
    T->>H: writeCode(the new code files, the texts they replace), when accepted
    T-->>H: accepted, rejected, testcase_changed or nothing
```

_One turn of an assistant. Nothing reaches the test case of the editor before the user accepts._

- **A change waits in a proposal** (`AssistantTools`, `src/assistant.ts`). A command is applied
  to a copy that shares everything unchanged with the test case of the editor, so a refused
  command answers at once with its reason, and the reading tools and `validate` see the changes
  made so far. The new text of a code file waits in the same proposal.
- **The user accepts or rejects the whole proposal.** `settle` asks the host to show it
  (`review`): `before` and `after` are two test cases, which the view that compares two
  revisions can draw. Accepted, the commands become one step of the undo list. With `autoApply`,
  which the user sets for a conversation, nobody is asked.
- **`run` and `start_recording` work on the test case of the editor**, so they settle the
  proposal first, and start nothing when the user rejects it.
- **When the user changes the test case meanwhile**, the proposal no longer fits: it is dropped,
  and the next tool call tells the assistant to read the test case again.
- **A change that the user did not make drops nothing** (`TestcaseEditor.changesMade`): the canvas
  gives places to the nodes that have none when a graph is opened for the first time, and a save
  stores the new screenshots. The commands of the proposal are then applied again to the test case
  as it is now. The places of the canvas stay, except for a node that the assistant moves too: the
  review shows it where the canvas put it and where the assistant puts it, and one undo gives it
  back the place of the canvas.
- **Privacy.** The documents of a test case never hold the value of a secret. `inspect_page`
  gives the content of a page, and `test_locator` tells whether a page holds what a locator asks
  for, so both answer only when `pageContentAllowed` is set, which the user does for a
  conversation. `start_recording` opens only an address that starts with `http://` or `https://`.

The host gives what the package cannot do alone (`AssistantHost`): the code files, the review,
the validation by the runtime and the tools of the session. The package knows nothing of
Electron, of Vue or of a provider of assistants: the panel of Studio and the tool server for
other programs are two hosts of the same tools.

## The panel of the assistant

The button **Assistant** of the top bar, or Control+Shift+A (Shift+Command+A on macOS), opens a
panel at the right of the canvas (`packages/editor-ui/src/assistant`). Its border changes its width,
which the setting `editor.panels` keeps, and closes it. The user writes what to change, and the
assistant changes the test case with the tools above; the panel shows its text as it comes and
what each tool does, in plain words (`assistant.tools` of the translations), never its name.
A tool that refuses tells the assistant why, in words written for the assistant; the panel says
that the tool was not done, and shows those words only to who opens _What the assistant was told_.

- **What leaves the computer** is said in the panel at all times, with the name of the assistant:
  the test case, the graph the user looks at and the selected nodes, and what the tools answer;
  never the value of a secret, never a picture.
- **"This node".** Each message of the user goes with a note (`selectionNote`): the open graph
  and at most 20 selected nodes with id, type and name. It sits in the history before the text,
  so the history says what was selected when; the panel shows only the text.
- **Three switches**, off at the start of each conversation: _Apply changes without asking_
  (`autoApply`: no review), _Let the assistant read the page of the browser_
  (`pageContentAllowed`: the outline of a page and what a locator finds on it) and _Run and
  record without asking_ (`startWithoutAsking`). Off, `run` and `start_recording` wait for the
  user: the panel asks with **Run** or **Record** and **Not now**, because a run executes the code
  of the test case on this computer; Not now tells the assistant that the user declined, and Stop
  answers the question with no. The switches sit in a section that starts closed, so the
  conversation keeps the room; closed, one sentence says how the three are ("Changes wait for
  your review. The assistant cannot read the page. Runs and recordings ask you first.") beside
  _Change permissions_. The tool server keeps its own rule: it applies each change at once, and
  its client asks its user.
- **The input** starts at two lines and grows with its text up to ten, then scrolls.
- **The review lies over the canvas.** A sentence for each change, such as
  `Add the node “Click” to “Main”`; the graph as it is and as it would be, side by side with the
  changed nodes marked (the view that compares two revisions); and the old and the new text of
  each code file. The test case takes no other change until the user accepts or rejects; one undo
  takes the accepted commands back. The answer goes to the assistant with the next request.
- **Old code can come back.** Undo does not change code, so the entry of a turn that gave
  existing code files a new text keeps their old texts and offers _Put the old code back_, which
  writes them as typing does. When a file was edited after the assistant wrote it, the panel asks
  first: put the old code back and lose those edits, or keep the code. The assistant hears it with
  the next message. A new conversation drops the kept texts, and the entry says so. When the
  code nodes of the files were deleted in the meantime, the panel says that there is no code to
  put back.
- **A turn has an end.** Stop cancels the request at once; after 25 tool calls the turn waits for
  Continue; a request that fails says why, in the sentence of the host (no network, a key that the
  provider refused, no credit left, a model that is gone, too many requests, a refusal of the
  safety system of the provider) and Try again sends it once more, without losing the message.
- **Long texts have limits, said before they hurt.** The panel does not send a message over 50,000
  characters and says so under the input; a tool result over 200,000 characters is cut, and the
  assistant is told how to ask for less; a conversation that the assistant or the host cannot
  take any more ends with _New conversation_ in the place of Try again.
- **Another test case starts another conversation**, because the tools work on one test case.

```mermaid
sequenceDiagram
    actor U as User
    participant P as AssistantPanel (Conversation)
    participant B as HostBridge.assistant
    participant T as AssistantTools
    participant W as EditorApp (window host)
    U->>P: a message
    P->>B: request(instructions, messages, tools)
    B-->>P: events: text, tool_call, end
    P->>T: call(name, input) for each tool call
    T-->>P: the result, or the refusal with its sentence
    P->>B: request(the messages with the results)
    B-->>P: events: text, end
    P->>T: settle()
    T->>W: review(proposal)
    W->>U: the sentences, the two canvases, the old and the new code
    U->>W: Accept or Reject
    W-->>T: the answer
    T-->>P: accepted, rejected or testcase_changed
    Note over P,B: the answer goes with the next request
```

_One turn in the panel. The panel asks the host for the answer of the assistant; the host
chooses the provider, so the panel knows none. `Conversation` (`conversation.ts`) holds the
turn without the page and is tested alone; the window gives the tools its test case, its run and
its recorder (`assistant-host.ts`)._

Without an assistant, the panel says how to add one and its button **Add an assistant** opens
the settings at the section Assistant. A host that offers no assistant at all sets
`capabilities.assistant` to false, and the editor shows neither the button nor the key.

## The providers

The desktop application talks with the provider in its main process
(`apps/desktop/src/main/assistants.ts`); the window sends a conversation and gets events, and
never sees a key. Nearly every provider speaks one of two wire protocols, so there are two
clients and a table of presets (`PROVIDER_PRESETS`, `packages/editor-ui/src/host/assistant-providers.ts`),
not a client per provider:

- **`openai`**: Chat Completions with tools and streaming, through the official package `openai`
  with the base address of the preset (`assistant-openai.ts`).
- **`anthropic`**: the Messages API through the official package `@anthropic-ai/sdk`
  (`assistant-anthropic.ts`): a streamed request with adaptive thinking, `output_config.effort`
  for the effort, no sampling parameters; `stop_reason` `refusal`, `max_tokens` and
  `model_context_window_exceeded` each give their own sentence. The loop of tool calls stays in
  the panel, as for every provider.
- **Another service** (`custom`): a name, one of the two protocols and a base address, for a
  gateway of a company, Azure or any other compatible service.

| Preset     | Protocol    | Base address                                              | Effort as                           | Suggested model       |
| ---------- | ----------- | --------------------------------------------------------- | ----------------------------------- | --------------------- |
| Anthropic  | `anthropic` | `https://api.anthropic.com`                               | `output_config.effort`              | `claude-opus-5-5`     |
| OpenAI     | `openai`    | `https://api.openai.com/v1`                               | `reasoning_effort`                  | `gpt-6.3-astra`       |
| Gemini     | `openai`    | `https://generativelanguage.googleapis.com/v1beta/openai` | `reasoning_effort`                  | `gemini-helium`       |
| xAI        | `openai`    | `https://api.grok.com/v1`                                 | `reasoning_effort`                  | `grok-4.7`            |
| Mistral    | `openai`    | `https://api.mistral.ai/v1`                               | `reasoning_effort`                  | `mistral-large-4-0`   |
| DeepSeek   | `openai`    | `https://api.deepseek.com`                                | `reasoning_effort`                  | `deepseek-flash`      |
| Z.ai       | `openai`    | `https://api.z.ai/api/paas/v4`                            | `thinking` switch: Low off, High on | `glm-5.4`             |
| Groq       | `openai`    | `https://api.groq.com/openai/v1`                          | `reasoning_effort`                  | `openai/gpt-oss-120b` |
| OpenRouter | `openai`    | `https://openrouter.ai/api/v1`                            | `reasoning: { effort }`             | none                  |
| Ollama     | `openai`    | `http://localhost:11434/v1`, no key                       | `reasoning_effort`                  | none                  |
| LM Studio  | `openai`    | `http://localhost:1234/v1`, no key                        | none                                | none                  |

The addresses, the members and the suggested models come from the documentation of each
provider (the pages are listed below). Nothing else about models is fixed: a new assistant is
saved first, then the settings read the list of models of the provider (`models.list()` of both
packages) and take a typed name when the provider has no list or the model is not in it. The
suggested model is chosen first only when that list holds it (`suggestedIn`); otherwise nothing
is chosen and the user chooses, so a suggestion never names a model that the provider refuses.
The effort is one choice, _Provider default_ (nothing is sent), Low, Medium or High, shown only
for a provider that has one; a model that refuses the value it was sent answers with a sentence
that says to choose _Provider default_.

The pages of the presets, read again in December 2026:

- Anthropic: [API overview](https://platform.claude.com/docs/en/api/overview) (address, headers),
  [models](https://platform.claude.com/docs/en/about-claude/models/overview).
- OpenAI: [Chat Completions reference](https://developers.openai.com/api/reference/resources/chat),
  [models](https://developers.openai.com/api/docs/models).
- Gemini: [OpenAI compatibility](https://aistudio.google.com/docs/openai),
  [models](https://aistudio.google.com/docs/models).
- xAI: [quickstart](https://docs.grok.com/developers/quickstart) (`https://api.grok.com/v1`; the
  documentation names no other host), [models](https://docs.grok.com/docs/models).
- Mistral: [models endpoint](https://docs.mistral.ai/api/endpoint/models),
  [Mistral Large 4](https://docs.mistral.ai/models/mistral-large-4-0).
- DeepSeek: [API documentation](https://api-docs.deepseek.com/).
- Z.ai: [quick start](https://docs.z.ai/guides/overview/quick-start),
  [API introduction](https://docs.z.ai/api-reference/introduction).
- Groq: [OpenAI compatibility](https://console.groq.com/docs/openai),
  [models](https://console.groq.com/docs/models).
- OpenRouter: [API overview](https://openrouter.ai/docs/api/reference/overview).
- Ollama: [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility).
- LM Studio: [OpenAI compatibility](https://lmstudio.ai/docs/developer/openai-compat).

**What a model gives back survives the turn.** A model that thinks needs its own blocks again
while a turn with tool calls goes on. The `end` event of an answer carries an opaque `state`
(at most 2,000,000 characters, checked by the IPC schema and again by the main process), which
`Conversation` keeps with the assistant message and sends back as it came, and which the window
never reads. The Anthropic client puts the whole `content` of the message there (thinking blocks
with their signatures included) and sends it back unchanged; the Chat Completions client keeps
`reasoning_content` (DeepSeek, Z.ai), `reasoning_details` (OpenRouter), a content given as a list
of parts (Mistral) and the `extra_content` of each tool call (thought signatures of Gemini).

**Where things are kept.** The list of assistants is the setting `assistant.list`
([settings.md](settings.md)), which only the main process writes. The key of an assistant is in
the vault under the scope `assistant:<id>`, with the base address it was given for: a key is sent
only to that address, a changed address without a new key drops the key, and removing an
assistant removes its scope first, so a locked vault keeps both and says why. The window learns
only whether a key is kept (`hasKey`); no channel gives a value of this scope, and the channels
`secrets.*` of the window refuse it.

**The network.** The requests go through a session of Electron of their own (system proxy and
certificates), with `redirect: "error"`, so a redirect never carries the key to another host. A
base address is `https`, or `http` only on this computer, with no user name, password, query or
fragment. The first byte of an answer must come within 60 seconds and a stream may not be
silent for more than 300 seconds; Stop aborts the HTTP request. A failure becomes one of the
codes of `AssistantFailure` with a sentence that says what to do (`assistant-failures.ts`); the
log gets the status, the codes of the provider and the request id, never a message, a header or
a body.

```mermaid
sequenceDiagram
    actor U as User
    participant P as AssistantPanel (Conversation)
    participant M as main process (Assistants)
    participant V as Vault
    participant C as Client of the protocol
    participant S as Provider
    U->>P: a message, with the selection note
    P->>M: assistant.request(model id, messages with their state, tools)
    M->>V: the key of scope assistant:<id> and its address
    V-->>M: the key, when its address is the address of the assistant
    M->>C: stream(base address, key, model, effort, messages)
    C->>S: HTTPS request, streamed, no redirect
    S-->>C: text, tool calls, thinking, stop reason
    C-->>M: text, tool_call, end with state
    M-->>P: events over the channel of the assistant
    P->>P: the tool calls, the question before run, the review
    P->>M: assistant.request(the results, the state sent back)
    U->>P: Stop
    P->>M: assistant.cancel
    M->>C: abort the HTTP request
```

_One request of the panel through the main process. The key goes from the vault to the client
of the protocol only; the window sees the events and the opaque state, and sends the state back
as it came._

What was tried with a real provider and what only against recorded shapes is listed in the
tests (`assistant-openai.test.ts`, `assistant-anthropic.test.ts`): the shapes of the documentation
of each provider are played by a local HTTP server.

## The tool server

`alyvix-studio --mcp` serves the same tools through the Model Context Protocol on standard input
and output, with no window (`packages/mcp-server`, `apps/desktop/src/main/tool-server.ts`). The
tool server is a plain Node.js program that the Studio program runs as Node.js, so that its
standard output carries only messages of the protocol; the command `alyvix-studio` of an
installation starts it that way. A program in which a user talks with an assistant (the client) starts it and calls the tools; three
more tools open, start and save a test case, because there is no window with an open one. The
server starts the runtime as Studio does, applies a change as soon as it is called (the client
asks its user before each call), and ends with its runtime when the client closes its input.
`--allow-page-content` lets `inspect_page` and `test_locator` tell what pages hold. The parts, one tool call,
the start and the end, the list of the tools, how to register the server in a client, what leaves
the machine and what the client must ask its user are in [tool-server.md](tool-server.md).
