# The user guide of Alyvix Studio

Alyvix Studio is the program where you make and change Alyvix test cases. A test case checks a
web application the way a person uses it: it opens pages, clicks, types, and checks what the
pages show. Alyvix measures how long each step takes.

In Studio a test case is a **graph**: boxes, called **nodes**, joined by lines, called **edges**.
Each node is one step. The edges say which step comes next. You build the graph with the mouse,
or you let Studio record what you do in a browser.

This guide is for people who have never used Studio. You do not need to write code. Each chapter
has short steps and pictures of the window.

## The chapters

1. [Install Alyvix Studio](01-install.md)
2. [The window, and a first test case](02-the-window.md)
3. [Record a web page](03-record.md)
4. [Change a test case](04-edit.md)
5. [Run and debug a test case](05-run-and-debug.md)
6. [Reports of runs](06-reports.md)
7. [Work with an Alyvix Server](07-server.md)
8. [Convert an existing script](08-convert-a-script.md)
9. [The assistant and the tool server](09-assistant.md)
10. [Settings, the log file and updates](10-settings.md)
11. [When something goes wrong](11-troubleshooting.md)
12. [Keyboard shortcuts](12-shortcuts.md)

In the window, **Help, User guide** opens this guide in your browser.

## How the parts work together

```mermaid
flowchart LR
    FILE["shop.alyvix: a file on your computer"]
    subgraph computer ["Your computer"]
        STUDIO["Alyvix Studio: the window"]
        RUNTIME["Alyvix runtime"]
        BROWSER["browser"]
    end
    subgraph server ["Alyvix Server"]
        STORE["test cases, schedules and runs"]
        RUNNER["runner"]
    end
    STUDIO -->|"Open, Save, Run, Debug, Record"| RUNTIME
    RUNTIME -->|"reads and writes"| FILE
    RUNTIME -->|"opens the pages, clicks, types"| BROWSER
    RUNTIME -->|"steps, measures, report of the run"| STUDIO
    STUDIO -->|"Save to server: a new revision"| STORE
    STORE -->|"on its schedule, or Run once"| RUNNER
    RUNNER -->|"report of the run"| STORE
    STORE -->|"Runs on the server, Open"| STUDIO
```

_The way of a test case from a file to a run on a server. Studio is the window. The Alyvix runtime
does the work on your computer: it reads and writes the file, and it drives the browser in a run or
a recording. When you save the test case to an Alyvix Server, the server keeps it and its runners
run it at the interval you chose. You open the reports of those runs in Studio._

## The words of this guide

| Word      | What it means                                                                        |
| --------- | ------------------------------------------------------------------------------------ |
| Test case | A file that ends with `.alyvix`. It holds the graph, its settings and its pictures   |
| Node      | One step of the test case, such as Go to, Click or Fill                              |
| Edge      | A line between two nodes. It goes from a pin of one node to a pin of another         |
| Pin       | A small round or arrow mark on the side of a node, where an edge starts or ends      |
| Run       | One execution of the test case, from Start to the end                                |
| Measure   | The time that a step took, with a limit for a warning and a limit for a critical one |
| Report    | A file that ends with `.report.alyvix`. It holds what a run did, step by step        |
| Runtime   | The Alyvix program that runs test cases. Studio starts it for you                    |
| Server    | An Alyvix Server: it keeps test cases and runs them on a schedule                    |

## The pictures of this guide

The pictures show the real window of Studio, in the light theme. A script takes them: it does
each step of this guide in a window, on a small example shop that it serves on the computer
(`http://localhost:8765`), and with a small example server (`https://alyvix.example`). The test
case of the pictures is `shop.alyvix`: it opens the shop, searches for a product, puts it into the
cart and checks the cart.

To take the pictures again after a change of the window, from a clone of the repository:

1. Install the Alyvix runtime in a Python environment (see the runtime repository).
2. Set the variable `ALYVIX_STUDIO_PYTHON` to the full path of the Python of that environment.
3. Run `npm run guide:pictures`.

The script builds Studio, deletes the folder `docs/guide/images` and writes every picture again.
It needs the ports 8765 and 8443 of the computer to be free. It is not a test: `npm test` and
`npm run test:e2e` do not run it.
