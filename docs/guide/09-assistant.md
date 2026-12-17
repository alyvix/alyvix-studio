# 9. The assistant and the tool server

## The panel of the assistant

**Assistant** in the top bar (or Control+Shift+A) opens a panel on the right. In this version of
Studio no assistant can be set up yet, so the panel says: "No assistant is set up yet. Assistants
are added in the settings, in a coming version of Studio."

![The panel of the assistant](images/assistant.png)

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
