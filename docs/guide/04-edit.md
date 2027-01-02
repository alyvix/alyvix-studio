# 4. Change a test case

The examples of this chapter use `shop.alyvix`. It opens the example shop, types a product into
the search field, clicks **Search**, adds the product to the cart and checks the cart. The two
middle steps are in a group called "Find the product".

![The graph of shop.alyvix](images/shop-graph.png)

## Add a node

There are two ways:

- **From the left panel.** On the tab **Nodes**, find the node type (type a part of its name into
  **Search node types**) and drag it onto the canvas. Drop it on an edge between two nodes to put
  it between them.
- **From the canvas.** Right-click the empty canvas, or press Tab. A menu opens with a search
  field. Type a part of the name, for example `click`, and choose the node type with the mouse,
  or with the arrow keys and Enter.

![The search menu of the canvas after typing "click"](images/search-menu.png)

When you drag an edge from a pin and let it go on the empty canvas, the same menu opens with only
the node types that can take that edge. The new node comes already connected.

## Connect and disconnect nodes

- Drag from an output pin of one node to an input pin of another. While you drag, the pins that
  can take the edge light up.
- To take an edge away, click it and press Delete, or right-click it and choose **Delete**.
  A new edge dragged onto the same input also takes the old one away, and so does deleting one
  of its nodes.
- A selected node has a blue frame. A selected edge keeps its color and its width, and its line
  is dashed. Where edges run close together, the click takes the one whose line is nearest to
  the mouse.

The arrows (execution edges) say which step comes next. The thin colored edges (data edges) carry
a value from one node to another, for example the text that a node read from the page.

## Change the properties of a node

Click the name of a node. The panel **Properties** on the right shows its settings:

![The properties of the node Search](images/node-properties.png)

- **Title**: the name of the node. Empty: the automatic name that the field shows, made of the
  type and the number of the node.
- **Inputs**: for each input, **Source of the value** says where its value comes from:
  - **Value**: a value you type, for example an address or a locator.
  - **Parameter**: a parameter of the test case (see below).
  - **Variable**: a variable of the test case.
  - **Template**: a text with `${name}` places for variables and parameters.
  - **From a pin**: the value comes from an edge. Without an edge the input takes its default.
- **Run**: **Time limit in milliseconds**, and what happens when the node fails.
- **Measure**: turn on **Measure this node** to measure how long the step takes. Set **Warning
  after** and **Critical after** in milliseconds.

A text field writes its value when you leave it (with Tab, or with a click somewhere else). A
value that does not fit is not written, and the field says why.

## The menu of a node

Right-click a node to see what you can do with it, or with all the selected nodes:

![The menu of the node Search](images/node-menu.png)

- **Turn**: draws the node from left to right instead of from top to bottom (or back).
- **Group**: puts a box with a name around the selected nodes. When some of the selected nodes
  are in a group already, the entry is **Add to the group**: the other nodes go into that group.
  When the selected nodes are in different groups, it is **Merge the groups**: the groups become
  one, named after all of them (for example "Login + Search"), with the measure and the time
  budget of the first of them that has one. You can type a better name afterwards. A
  collapsed group that takes nodes in stays collapsed, at the same place: open it to see the new
  nodes next to the others.
- **Group inside …**, **Add as a group inside …**, **New group around the selection**: make a
  group in a group. See [Groups in groups](#groups-in-groups).
- **Remove from the group …**: takes the selected nodes out of their group. See
  [Take nodes out of a group](#take-nodes-out-of-a-group).
- **Create a function**: moves the selected nodes into a function, and puts one node that calls
  it in their place. See [Functions](#functions).
- **Record from here**: see [chapter 3](03-record.md#record-from-a-node).
- **Delete**: takes away the node, or all the selected nodes, with their edges.

To select several nodes, hold Control and click them (Command on macOS). Or hold Shift and
drag a rectangle on the canvas: every node that the rectangle touches is selected, also when
only a corner of it is inside. A right click on the selection opens the same menu. A click
without Control on one of the selected nodes leaves only that node selected.
**Tidy up**, at the top right of the canvas, lays out the selected nodes, or the whole graph.

## Groups

A group is a box around nodes that belong together, such as the steps of a login.

1. Select the nodes.
2. Press Control+G, or right-click and choose **Group**. The new group is called "Group".
3. Click the name of the group: its properties show **Name**, a measure for the whole group and a
   time budget. Type a better name.

The name of a group and the empty part of its box, where no node is, do the same things:

- **Click** selects the whole group; with Control (Command on macOS) it adds the group to what
  is selected.
- **Drag** moves the whole group. A node inside the box is dragged by itself, as any other node.
- **Double-click** collapses the group into one node; a double click on that node opens it again.
- **Right-click** opens the menu of the group, with **Collapse the group** and **Ungroup**.

The wheel moves the canvas from inside a group as from anywhere, and so does a drag with the
middle button. So you can always move the canvas, also when a large group fills the window.
Shift with a drag draws the rectangle that selects from there too.

A new group makes room for its frame: the nodes right next to it move a little away, so that the
frame covers none of them.

### Take nodes out of a group

1. Select the nodes that must leave the group. They are all in the same group.
2. Press Control+Shift+U, or right-click and choose **Remove from the group …**: the entry shows
   the name of the group.

The nodes are in no group any more, and they move out of the frame, to the nearest free place
next to it, so that you see that they left. Their edges stay. One undo puts them back, at their
places. To take away the group itself and keep all its nodes where they are, use **Ungroup**.

A collapsed group is smaller than an open one, and it lies in the middle of the place that the
open group takes. So that an open group covers nothing and a collapsed one leaves no hole, the
nodes and the groups on every side of it follow its border: they come closer when you collapse
the group, and go back to their places when you open it. One undo takes back the group and its
neighbours together. When you collapse a large group while you look at one end of it, the canvas
follows the collapsed group, so that it stays in view.

### Groups in groups

A group can lie in another group. For example, the nodes of a web page are a group, and the
nodes of the login form of that page are a group inside it.

| You select                                         | Control+G, or the first entry      | Control+Shift+G, or the second entry                                    |
| -------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| Some nodes of one group                            | The same as Control+Shift+G        | **Group inside …**: the nodes become a group inside their group         |
| A group and nodes outside it                       | **Add to the group**: as before    | **Add as a group inside …**: the nodes become a group inside that group |
| A whole group (click its name) and nodes or groups | **Add to the group**, when it fits | **New group around the selection**: a new group around all of them      |

When the menu shows two ways to make a group in a group, Control+Shift+G does the first of them,
and the menu shows the key only next to that one.

A group in a group closes and opens as any other group, and the groups around it grow and shrink
with it:

- **Double-click** closes or opens one group. The groups inside it stay as they are: a closed
  one is still closed when you open the group around it.
- **Alt+double-click** (Option on macOS) closes a group with every group inside it, or opens a
  closed group with every group inside it. The menu of the group has the same as **Collapse with
  the groups inside** and **Expand with the groups inside**.
- **Ungroup** takes away one group only: its nodes and the groups inside it now lie in the group
  around it.
- **Remove from the group …** (Control+Shift+U) goes one group outwards: a node of a group in a
  group then lies in the group around it, and once more takes it out of that one too. A whole
  group leaves the group around it in the same way: click its name to select it, then use the
  entry or the key. It moves out of the frame with everything inside it.

A group has no pins of its own. Collapsed, it shows the pins of its nodes that are connected to
nodes outside the group. The dot at the left of its name is its breakpoint (see
[chapter 5](05-run-and-debug.md)): it shows pale under the mouse, and red when the breakpoint is
set.

## Functions

A **function** is a graph of its own, with a name, that other graphs run with one node. Use it
for steps you need in several places, such as a login.

To make a function:

- select the nodes and choose **Create a function** in their menu: the nodes move into the
  function, and one node that calls it takes their place; or
- in the tab **Outline** of the left panel, click **+ Function** and type its name. A click on a
  function in the Outline opens it: a new one has only its **Function entry** and **Return**
  nodes.

To call a function:

- drag it from the **Outline** onto the canvas; or
- add a **Call function** node. The node lists the functions of the test case by name: choose
  one, and the node takes the name and the pins of that function.

To call another function with the same node, select the node and choose it in **Settings**, in
the Properties panel. Edges at pins that the other function does not have are removed.

A function cannot call itself, neither directly nor through another function, so inside a
function the list leaves out the functions that would do that.

Double-click a node that calls a function to open the function in a tab. To give a function
inputs and outputs, open it, click an empty place of the canvas and add them in the Properties
panel: they become pins of every node that calls it.

## Parameters and variables

A **parameter** is a value that you give when the test case runs, such as the product to look
for. A **variable** keeps a value while the test case runs.

1. In the left panel, open the tab **Outline**.
2. Click **+ Parameter** (or **+ Variable**). A new one gets a name with a number, such as
   `parameter2` or `variable1`, and its **Name** field takes the focus.
3. Type a name, choose a **Type**, and if you want, a **Default value**.

![The Outline with the parameter product selected](images/outline.png)

To use a parameter, choose **Parameter** as the **Source of the value** of an input, then the
parameter. Or drag it from the Outline onto the canvas: it becomes a **Get parameter** node. Drag
a variable to read it; hold Alt while you drop it to write it (**Set variable**).

A parameter of type **secret** (a password, for example) has no default value: you type it at
each run, and it is never written into the file.

## Undo and redo

**Undo** and **Redo** in the top bar (or Control+Z and Control+Y) take back every change of the
test case, one step at a time, also the changes of a whole recording.

## Code nodes

When no node type does what you need, a **Python code** node runs your own code.

1. Drag **Python code** (under **Code** in the left panel) onto the canvas.
2. Select it, and click **Edit code** in its properties. The code opens in a tab.
3. Write the code in the function `run`. Its parameters become input pins of the node.

![The code of a new Python code node](images/code-view.png)

To give the node an output:

1. After the parameters of `run`, write `->` and the outputs, each with a name and a type:
   `-> {"greeting": str}`. For several outputs: `-> {"total": float, "count": int}`.
2. At the end of `run`, return the values with the same names: `return {"greeting": text}`.
3. A moment later the code tab shows "The function in the code has other pins than the node."
   Click **Update the pins**. The node now has an output pin for each name.

```python
@node
def run(ctx, name: str = "Ada") -> {"greeting": str}:
    return {"greeting": "Hello " + name}
```

This node has the input `name` and the output `greeting`. Connect `greeting` to the input of
another node, as with any other pin.

- `ctx` is not a pin. A parameter with a default value, like `name` above, is an optional input.
- The types are `str`, `int`, `float`, `bool`, `datetime`, `list`, `dict` and `Any`, also
  `list[str]` or `dict[str, int]`. A parameter without a type takes any value.
- Without `->`, or with `-> None`, the node has no outputs. `*args` and `**kwargs` are not
  accepted.
- **Update the pins** is also in the properties of the node. It removes the edges of the pins
  that are no longer in the code.

- **Open in the IDE** opens the code in your own editor (Visual Studio Code, Cursor, PyCharm or
  another one, chosen in **Settings, Debug**). Save the test case first.
- **Python packages** (in the properties) lists the packages that the code imports, one on a
  line, with its exact version, like `requests==2.32.3`. **Install packages** installs them.

## The settings of the test case

These are not in **Settings** of the top bar, which holds the settings of Alyvix Studio itself.
Click the empty canvas so that nothing is selected (close a report first, with **Close the
report**). The **Properties** panel on the right shows **Test case**, with four sections. If that
panel is hidden, double-click its border at the right of the canvas.

![The settings of the test case, section Browser](images/testcase-settings.png)

- **Browser**: the browser engine (Chromium, Firefox or WebKit), the size of the page (viewport),
  the locale and time zone, and more.
- **Screenshots**: a picture when a node succeeds, or when it fails.
- **Recordings**: a video of each page, the network log and a diagnostic trace of the run, each
  **Off**, **When the run fails** or **Always**.
- **Measures**: the detail level and the default limits of the measures.

![The section Recordings of the settings of the test case](images/testcase-recordings.png)

A change of the size of the page makes the pictures of vision nodes no longer fit: those nodes
show a warning until you take their pictures again.

Next: [run and debug the test case](05-run-and-debug.md).
