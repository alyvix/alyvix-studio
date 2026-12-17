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
  same way: `get_testcase_outline`, `get_node`, `get_node_type`, `read_code_node`,
  `write_code_node`, `validate`, `run`, `get_run_result`, `start_recording`, `inspect_page`,
  `test_locator`.
- **The node types come from the descriptors.** `toolDefinitions` writes the id and the title of
  every node type of the catalog that is not `editor_only` into the description of `add_node`, and `get_node_type` answers
  with the whole descriptor of one type, so no text about the nodes is kept by hand.

The result, `src/generated/tool-schemas.ts`, is kept in Git and checked by `npm run
generate:check`. The three members of a tool definition (`name`, `description`, `inputSchema`)
are the ones that the tool protocols of the assistants ask for.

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
  the test case and what the tools answer, never the value of a secret, never a picture.
- **Two switches**, off at the start of each conversation: _Apply changes without asking_
  (`autoApply`: no review) and _Let the assistant read the page of the browser_
  (`pageContentAllowed`: the outline of a page and what a locator finds on it). They sit in a
  section that starts closed, so the conversation keeps the room; closed, one sentence says how
  both are ("Changes wait for your review. The assistant cannot read the page.") beside
  _Change permissions_.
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
  Continue; a request that fails says why (no network, a key that the provider refused, a model
  that is gone, too many requests) and Try again sends it once more, without losing the message.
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

The desktop application has no assistant to set up yet: it answers an empty list, and the panel
says that this Studio has no assistant inside it and points to the chapter of the user guide on
the tool server, with no button: the settings have no section for an assistant yet. A host that
offers no assistant at all sets `capabilities.assistant` to false, and the editor shows neither
the button nor the key.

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
