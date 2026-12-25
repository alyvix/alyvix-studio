# 2. The window, and a first test case

## The parts of the window

![The window of Alyvix Studio with a new test case](images/window.png)

| Part               | Where              | What it is for                                                                                                                       |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Top bar            | at the top         | The files (New, Open…, Save…), Run, Debug, Record, Settings and Assistant                                                            |
| Name and state     | second line, left  | The name of the test case ("New test case" until you save it) and "Not saved" after a change                                         |
| Find a node…       | second line        | Finds a node by its name, its type, its measure or its locator                                                                       |
| Undo, Redo         | second line        | Take back a change, or do it again                                                                                                   |
| Left panel         | on the left        | **Nodes**: every type of node. **Outline**: graphs, functions, variables, parameters. **Screenshots**: the pictures of the test case |
| Tabs of the graphs | above the canvas   | **Main**, **Fail** and **Exit**, then a tab for each function or code file you open                                                  |
| Canvas             | in the middle      | The graph of the chosen tab                                                                                                          |
| Properties         | on the right       | The settings of the selected node, or of the whole test case when nothing is selected                                                |
| Bottom panel       | under the canvas   | **Problems**, **Run**, **Variables**, **Measures** and **Inspector**                                                                 |
| Status bar         | at the very bottom | The version of the Alyvix runtime, and why something was refused                                                                     |

Drag the border of a panel to make it wider or narrower; double-click the border to hide the panel
or to show it again.

Studio hides a panel by itself when the canvas would get too small, and the status bar says which
one and how to show it again:

- Beside the assistant, in a window narrower than about 1500 pixels, the left panel is hidden. It
  comes back when you close the assistant, hide the Properties panel or make the window wider.
- In a low window, or in a page that you made larger with the zoom of the **View** menu, the bottom
  panel is hidden and only its tabs stay. It comes back when the window gets higher.

You can always show such a panel yourself: double-click its border, or click a tab of the bottom
panel. It then stays, and the canvas gets what is left. Only in a window with no room at all for
the left panel or the Properties panel beside the assistant, the panel takes the place of the
assistant.

A test case has three graphs:

- **Main** runs first. It holds the steps of the test case.
- **Fail** runs when a step of Main fails and nothing handles the failure.
- **Exit** always runs at the end, also after Fail. Use it to log out or to clean up.

Each graph begins at its **Start** node.

### The names of the nodes

The block of a node shows its name on top and its type at the bottom. A new node has an automatic
name, made of its type and a number, for example **Click 3**. To give it a name of your own, click
it and fill in **Title** in the panel **Properties**. The tabs **Problems**, **Run** and
**Measures** and the reports use the same names, so you always know which node they mean.

### Move around on the canvas

- Turn the mouse wheel to zoom in and out.
- Drag the empty canvas to move it.
- **Whole graph** (top right of the canvas, or the key Home) shows the whole graph.
- **Selection** (or the key F) shows the selected nodes.
- The small map at the bottom left shows the whole graph. Drag in it to move the canvas.

Studio remembers the place and the zoom of each graph on this computer, also when you close the
test case or Studio without saving.

A graph of up to 200 nodes is always drawn in full, however far you zoom out. When you zoom far out
in a larger one, the nodes keep their size, their place and their name, and Studio leaves out the
other texts, the pictures, the edges that carry data and the small map. This is the **far view**:
it keeps a large graph fast.

![The far view of a large graph: the nodes keep their size and their name](images/far-view.png)

## Make a first test case

This test case opens one page. It has two nodes: Start, which is there already, and Go to.

1. In the left panel, on the tab **Nodes**, find **Go to** under **Web**. You can also type
   `go to` into **Search node types**.
2. Drag **Go to** onto the canvas, under **Start**.
3. Connect the two nodes. Press the mouse on the small mark at the bottom of **Start** (its
   output **then**), drag to the mark at the top of **Go to** (its input), and let go. An edge
   with an arrow joins them.
4. In the node **Go to**, click the field under **url** and type the address of the page, for
   example `http://localhost:8765`. Press Tab to leave the field.
5. Click the name of the node. The panel **Properties** on the right shows the node: its
   **Title**, and its inputs with **Source of the value** and **Value**.

![Start connected to Go to, with the address of the page](images/first-testcase.png)

The panel **Problems** at the bottom says what is still wrong in the test case. "No problems
found." means that the test case is ready to run. A problem names its graph and its node, for
example "Main › Fill 3"; click it to see the node.

### Save the test case

1. Click **Save** in the top bar.
2. Choose a folder and a name, for example `first.alyvix`, and save.

The name of the test case is now at the left of the second line, and "Not saved" is gone.

![The top bar after the save: the name of the test case is "first"](images/first-saved.png)

A test case is one file that ends with `.alyvix`. It holds the graph, the settings, the code of
code nodes and the pictures. Send this one file to share a test case.

### Open, save as, and start again

| Button   | What it does                                                     |
| -------- | ---------------------------------------------------------------- |
| New      | Starts a new, empty test case                                    |
| Open…    | Opens an `.alyvix` file, or a report of a run (`.report.alyvix`) |
| Save     | Saves the test case into its file                                |
| Save as… | Saves it into another file, which becomes the file of the window |

Before a change is lost (with New, Open… or when you close the window), Studio asks whether to
save it.

If Studio stops before you saved (for example the computer turned off), the next start shows
"Alyvix Studio stopped before the changes to … were saved." Choose **Restore the changes** to get
them back, or **Discard them**.

Next: [record a web page](03-record.md) instead of placing each node by hand.
