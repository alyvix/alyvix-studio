# 9. The assistant and the tool server

## The panel of the assistant

**Assistant** in the top bar (or Control+Shift+A) opens a panel on the right. There you talk with
an assistant as in a chat: ask for a change ("add a node that clicks the button Login"), or ask
how to do something ("how do I give this code node an output?"). The assistant reads your test
case, changes it, and answers questions from this guide. "This node" means the node you
selected on the canvas.

![The panel of the assistant](images/assistant.png)

## Add an assistant

The assistant works with a service of your choice, such as Anthropic, OpenAI, Google Gemini,
Mistral, DeepSeek, Z.ai, Groq, OpenRouter or xAI. You need an account there and a key that it
gives you. Ollama and LM Studio run models on your own computer and need no key.

1. Open **Settings**, section **Assistant** (or, in the empty panel, click **Add an assistant**).
2. Click **Add an assistant** and choose the **Service**. A service that is not in the list, such
   as a gateway of your company, is **Another service**: give it a name, its protocol and the base
   address of its API.
3. Paste the **Key**. **Where do I get a key of …?** opens the page of the service where you make
   one. Studio keeps the key in its vault and sends it only to the address of that service.
4. Click **Save**. Studio then reads the models of the service. When the service lists the model
   that Studio suggests for it, that model is chosen for you; otherwise choose one in **Model**,
   or type its name when the service gives no list. Click **Save** again.
5. **Effort** (for the services that have it): how long the model thinks before it answers.
   **Provider default** lets the service decide.
6. Click **Test**. "It works" means that the key, the model and the effort are right; otherwise
   the sentence says what to change.

You can add several assistants, for example two models of one service, and choose one in the
panel. **Remove** deletes the assistant and its key.

## What leaves this computer

The panel says it above the conversation. The service of the assistant gets the test case (its
nodes, settings and code), the graph you look at and the nodes you selected, and what the tools
answer. It never gets the value of a secret parameter or a picture.

Three switches, under **Change permissions**, are off at the start of each conversation:

- **Apply changes without asking**: the changes go into the test case without your review. Off,
  you see each change over the canvas and choose **Accept** or **Reject**.
- **Let the assistant read the page of the browser**: the outline of the page of a recording or
  of a run that waits goes to the service, with its texts.
- **Run and record without asking**: off, the panel asks you before the assistant starts a run or
  a recording (**Run**, **Record** or **Not now**). A run executes the code of the test case on
  this computer.

**Stop** ends the answer at once. When the service refuses the key, has no credit left, or cannot
be reached, the panel says so and what to do.

## The tool server

Another program in which you talk with an assistant can use Alyvix through Studio. Started with
`--mcp`, Studio opens no window: it offers its tools to that program over the Model Context
Protocol. The assistant can then open, build, check, save, run and record test cases.

To use it, add Studio to the list of servers of your program. Most programs take an entry like
this one:

```json
{
  "servers": {
    "alyvix": {
      "command": "alyvix-studio",
      "args": ["--mcp"]
    }
  }
}
```

The command `alyvix-studio` comes with the installers of Windows and Linux. On macOS, choose
**Alyvix Studio, Install the Command Line Tool…** first (see [chapter 1](01-install.md)).

Before you start: the assistant reads your test case, its code and the results of its runs, and
your program sends them to the provider of the assistant. It never gets the value of a secret
parameter or the pictures. The tool server applies each change at once, without a review in
Studio: your program must ask you before each change. The details, and the option
`--allow-page-content`, are in [the tool server](../tool-server.md).

Next: [settings, the log file and updates](10-settings.md).
