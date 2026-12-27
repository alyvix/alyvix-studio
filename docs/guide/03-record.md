# 3. Record a web page

The recorder writes the nodes for you. You work in a browser as usual, and each action becomes a
node on the canvas: a click becomes **Click**, typing in a field becomes **Fill**, and so on.

## Record from the start

1. Click **New** in the top bar, or open the test case to which you want to add steps.
2. Click **Record**. The dialog **Record browser actions** opens.
3. Type the address of the first page into **Start address**, for example
   `http://localhost:8765`. Leave it empty to start on an empty page.
4. Click **Record**.

![The dialog Record browser actions](images/record-form.png)

A browser opens on the page. Studio adds two nodes at once: **Go to**, which opens the address,
and **Expect URL**, which checks that the browser arrived there. The top bar now shows **Stop
recording** and **Add vision step**, and the status bar says "Recording: work in the browser, the
nodes appear here."

![The recording has begun: Go to and Expect URL are on the canvas](images/recording.png)

5. Work in the browser: click, type into fields, choose options. Each action adds a node after the
   last one, with a small picture of the page. Select a node to see the picture in its
   properties, under **Preview**.
6. Click **Stop recording** when you are done. The browser closes.

You can change the test case while you record. One **Undo** after the recording takes the whole
recording back.

## Prepare the page first

Sometimes the recording must begin on a page that takes several steps to reach, for example after
a login that you do not want to record.

1. In the dialog **Record browser actions**, turn on **Prepare the page before recording**.
2. Click **Record**. The browser opens, and nothing is recorded yet.
3. Bring the page to the place where the recording must begin.
4. Press **Start recording** in the bar at the top of the page.

## Record from a node

To add steps in the middle of a test case:

1. Right-click the node after which the new steps must come.
2. Choose **Record from here**. Studio runs the test case up to that node, then records in the
   same browser.

**Record from here and replace the rest** does the same, and the nodes that came after the node
are no longer connected. Delete them if you do not need them.

## Add a vision step

Some things on a screen have no element that a web page can find, for example a picture, a chart
or a part of another program. A **vision step** finds them on a picture of the screen.

1. While the browser records, bring the page to the screen that the step must find.
2. Click **Add vision step**. Studio takes a picture of the page and adds a **Vision object**
   node. Its picture opens in a tab, next to Main, Fail and Exit.
3. Drag a box on the picture around the thing to find. The box becomes a **component**. The
   first one is the **Main** component; the next ones are found near it.
4. Press Enter or Escape to go back to the graph. The recording goes on.

![The picture of a vision node with one component drawn](images/vision-picture.png)

The panel on the right of the picture lists the components; in a narrow window it is under the
picture. **Test on the picture** tries them on the picture; **Test on the page** tries them on the
page of the open browser. When a test cannot use one component, for example a text that checks
a pattern you did not write, the message names the component and its settings open. **Change
picture** takes another picture for the node. Later, the button
**Draw on the picture** in the properties of the node opens the picture again, at the place and
zoom where you left it.

![The recorded test case: Go to, Expect URL and the Vision object](images/recorded.png)

## Click a component that a vision step found

A vision node can click any of its components: the **Main** or one of the subs, for example
the second sub.

1. Select the **Vision object** node and click **Draw on the picture** in its properties.
2. Find the component in the list beside or under the picture. The **Main** comes first, then
   the subs in the order they are looked for: the second sub is the third row. Click a row to see
   its box on the picture.
3. Right-click the row (or select it and press Shift+F10) and choose **Add click here**.

Studio adds a **Click at** node next to the vision node. Its input `point` is connected to the
place where that component is found at run time. When nothing comes after the vision node yet,
the click comes right after it; otherwise connect it yourself.

- The click goes to the center of the component. To click another place of it, choose **Set
  point** in the same menu, then click that place on the picture.
- **Add typing here** adds the same click and then a **Type keys** node, which types where the
  click put the focus.
- To connect the place yourself, choose **Show as pins**. The node on the canvas then shows the
  pins of that sub, named after the id of the sub: its area on the page (`_area`) and its
  point (`_point`). A text sub also has the text that was read there (`_scraped`), and with
  the mode **Extract** the value taken out of that text (`_extracted`). An image or a
  rectangle has no text, so it has no text pin. Connect the `_point` pin to the input `point`
  of a **Click at** or **Move to** node.
- When a change would take away a pin that is connected to another node (a text sub becomes
  an image, a sub is removed), Studio lists the connections and asks before it removes them.
- A test case saved by an older Alyvix names these pins `_rect` and `_text`. Studio brings
  them to the names of today when it opens the file, and the connections follow. A node that
  took the text of an image or of a rectangle keeps the empty text it always got, as its own
  value.

## Settings of the recorder

In **Settings**, section **Recorder**:

- **Group the new nodes by page**: each page of the site gets a group of its own, named after its
  address.
- **Take a definition screenshot for each action**: the small picture of the page on each node.
  The pictures are in the tab **Screenshots** of the left panel.

Next: [change the test case](04-edit.md).
