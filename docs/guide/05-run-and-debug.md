# 5. Run and debug a test case

## Run a test case

1. Click **Run** in the top bar. Studio saves the test case first when it has changes.
2. The dialog **Run the test case** asks for the values of the parameters. The default value is
   filled in; change it if you want. A secret parameter has an empty password field.
3. Leave **Show the browser** on to watch the browser, or turn it off.
4. Click **Run**.

![The dialog Run the test case, with the parameter product](images/run-form.png)

While the test case runs, you cannot change it. Each node shows its state above its name:
**Running**, **Passed**, **Warning**, **Critical**, **Failed**, **Stopped** or **Not run**. The top
bar shows **Pause** and **Stop**.

**Stop** ends the run after the node that is running; the graph **Exit** still runs. A run that you
stopped is not a failed run: the result is **Stopped**, and so is each step that the stop ended, in
gray. A step that failed before you stopped the run stays **Failed**. **Run and take the picture**
of a vision node also stops the run when it has the picture. It works also when other nodes still
have problems: only a node with a problem that comes before the vision node stops it, and Studio
then says which node that is.

When the run ends, the tab **Run** of the bottom panel shows:

- the result, for example **Passed** and "Exit state 0, 1.2 s" (a stopped run shows only how
  long it lasted);
- each step with its state and its duration (click a step to see its node); a step made inside
  a group has a line at its left and the name of the group after its own (for a group in a
  group, the names from the outermost one: "Shop › Login");
- the log of the run on the right;
- **Replay on the graph**, which opens the report of the run (see
  [chapter 6](06-reports.md)).

![A run that passed: the states on the nodes and the steps in the tab Run](images/run-passed.png)

The tab **Measures** shows each measured step with its value, its limits and its state. A
measure made inside a group has the same line at its left and the name of the group after its
own.

![The tab Measures after the run](images/run-measures.png)

## When a run fails

A failed run shows **Failed** in red, and the sentence of the step that failed, for example "The
text of the element does not contain the expected text." Click the failed step in the list: the
canvas shows its node.

The sentence never quotes the page: the texts of a page may hold secrets. When a check of the page
failed, a line under the sentence says how to see the page at that step: click **Replay on the
graph**: the report opens at that step, and its tab **Step** has the picture of the page. When the run took no picture there, the line says which setting to turn on: **Screenshot
when a node fails** in the settings of the test case, or in the properties of the node.

![A run that failed: the node The cart has the product is Failed](images/run-failed.png)

What the most common sentences mean:

| The sentence says                                          | What to do                                                                                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The text of the element does not contain the expected text | The page shows another text. Look at the picture of the step in the report, as the line under the sentence says, then change the expected text or the locator |
| The element was not found or not ready within 30 seconds.  | The page changed, or it is slower than before. Change the locator (use the **Inspector**), or raise the **Time limit in milliseconds** of the node            |
| The run did not start                                      | The tab **Problems** lists what must be corrected first                                                                                                       |
| The Alyvix runtime stopped during the run                  | The runtime ended. Look at the log file (see [chapter 11](11-troubleshooting.md))                                                                             |

## Find an element with the Inspector

A **locator** says how a node finds an element of the page, for example "the button named
Search". The tab **Inspector** of the bottom panel finds locators for you. It works while a
recording goes on, while a debug run waits at a node, or on a page that it opens itself:

1. Open the tab **Inspector** and click **Inspect at URL**.
2. Type the **Address of the page** and click **Open the browser**.
3. Click **Pick in the page**, then click the element in the browser.
4. The Inspector lists **Locators** for it, each with the number of matches. A locator with
   **Unique** finds only this element.
5. Drag a locator onto a node or onto a locator field, or select the node and click **Set on the
   selected node**.

## Debug a test case

Debugging runs the test case and stops it before chosen nodes, so you can look at the values.

1. Set a **breakpoint**: click the left edge of the name of a node. A red dot shows the
   breakpoint. Click again to remove it.
2. Click **Debug** in the top bar, give the parameters, and start the run.
3. The run stops before the node. The node shows **Next**, and the top bar shows **Continue**,
   **Step over**, **Step into**, **Step out** and **Stop**.

![A debug run that waits before the node Search](images/debug-paused.png)

4. Open the tab **Variables** of the bottom panel. It shows the variables of the run (you can
   change them), the **Parameters of the run**, and the values of the pins of the node where the
   run waits.

![The tab Variables while the run waits](images/debug-variables.png)

5. Go on:
   - **Continue** runs up to the next breakpoint.
   - **Step over** runs the next node and stops again.
   - **Step into** goes into a function that the node calls.
   - **Step out** runs to the end of the function and stops after the call.
   - **Stop** ends the run. The graph **Exit** still runs.

To stop the run before the first node, turn on **Wait before the first node** in the dialog of
**Debug**.

### Breakpoints in the code of a node

Studio does not debug Python code itself: your IDE does. A breakpoint on a line of code tells
the run where to wait for the IDE.

1. Choose your IDE in the settings (see [chapter 10](10-settings.md#debug)).
2. In the code of a code node, click left of a line number (or press Control+F8) to set a
   breakpoint on the line.
3. Click **Debug**. When the run reaches the line, it waits, and Studio opens the code in your
   IDE on that line. The **Run** tab says what to do next.
4. In the IDE, start the configuration **Alyvix: attach to the run** that Studio prepared: F5
   in Visual Studio Code and Cursor, the Debug button (Shift+F9) in PyCharm. The IDE stops on
   the line: look at the values, step, and let the code go on from there.

The IDE stays attached until you close Studio or end its debug session, so you start the
configuration only once: the next debug runs stop in the IDE directly. A run started with
**Run** never stops in the IDE, also when the IDE is still attached.

When you end the debug session in the IDE (**Disconnect** or **Stop**), or close the IDE, the
run in Studio goes on to its end: to stop the run, click **Stop** in Studio. The next debug run
waits for the IDE again, and you start the configuration once more.

The code that the IDE shows is a copy of the code of the test case. What you save there comes
back into Studio.

Next: [the reports of runs](06-reports.md).
