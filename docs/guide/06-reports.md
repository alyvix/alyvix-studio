# 6. Reports of runs

A **report** holds what a run did: each step with its state and duration, the pictures, the
video, the network log and the measures, and the test case as it was when it ran. Studio replays
a report on the graph, step by step.

## Open a report

- After a run in Studio: click **Replay on the graph** in the tab **Run** of the bottom panel.
- A report file (it ends with `.report.alyvix`): click **Open…** and choose it. The command
  `alyvix run` of the runtime writes such a file next to the test case.
- A run of a server: see [chapter 7](07-server.md#the-runs-on-the-server).

Studio keeps only the report of the last run of each window: the next run, or the next start of
Studio, removes it. The report of that run says so in a line under its title. To keep it, click
**Save the report as…** at the top of the report and choose where: Studio proposes the name that
the runtime gave the file. A saved report opens again with **Open…**, like a test case. A report
opened from a file or from a server already has its place, so it has no such button.

![The report of a failed run](images/report.png)

The report covers the editor:

- At the top: **Report of a run**, the name of the test case, the date and the duration, the
  result, **Save the report as…** for the report of the last run, and **Close the report**.
- For a failed run, a red line says where and why: "Failed at "The cart has the product": …".
  The report opens at that step, with its picture in the tab **Step**; **Show where it failed**
  brings the replay back to it after you moved.
- For a run that was stopped, the result is **Stopped**, not **Failed**: the report opens at its end.
- The graphs of the run, with the state of each node. A report cannot be changed: close it and
  open the test case to change it.
- The details of the run, in tabs, under the graph.
- The controls of the replay at the bottom.

## Replay the run

| Control                          | What it does                                                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Play**, **Pause**              | Plays the run on the graph, or stops the replay                                                                                                                                                                                             |
| **Step back**, **Step forward**  | Goes one step back or forward                                                                                                                                                                                                               |
| **To the start**, **To the end** | Goes to the first or the last step                                                                                                                                                                                                          |
| **Speed**                        | Plays faster or slower                                                                                                                                                                                                                      |
| **Skip waits**                   | On: the time in which a step only waited passes in a moment                                                                                                                                                                                 |
| **Go into functions**            | On: the replay shows the nodes inside each called function                                                                                                                                                                                  |
| **Open groups**                  | On: a closed group opens when the replay reaches one of its nodes, and closes again when the replay leaves it; so do the closed groups around that node                                                                                     |
| The colored line                 | One block for each step, in the color of its state. Click one to go to it. A bracket over some blocks: those steps are inside a group; point at it to read the name of the group. Of groups in groups the line shows only the outermost one |

A group that was closed in the test case stays closed in the report until the replay reaches
it. Then it opens, the nodes around it make room, and you see each of its nodes run; when the
replay leaves the group, it closes and the nodes around it come back. A group that you open
yourself with a double click stays open. Without **Open groups** a closed group stays closed
and shows the state of its nodes.

## The details of a step

**Step** shows the picture of the page at the step (when the screenshot settings asked for
one), the measure with its value, and the details of the node, such as its locator.

![The tab Step: the picture of the page and the measure](images/report-step.png)

A picture of a run can become the picture of a vision node: **Use as the screenshot of this node**.

The other tabs:

- **Values**: the variables, the outputs of the nodes and the texts read from the page, as they
  were at this moment of the run.
- **Log**: the log of the run up to this step.
- **Video**: the video of the page, which follows the replay. The test case must record a video:
  see the section **Recordings** of the settings of the test case
  ([chapter 4](04-edit.md#the-settings-of-the-test-case)).

![The tab Video](images/report-video.png)

- **Network**: the requests of the page, when the test case records the network log.
- **Transactions**: every measure of the run, with its state and duration. Click one to go to
  its step. A name of more than about 25 characters ends with "…": point at it to read the whole
  name. A long list scrolls from left to right, and follows the replay: the measure of the
  moment is marked, name and box, and stays in view. The measures made inside a group stand on
  a bracket with the name of the group. A group in a group is named with the groups around it,
  from the outermost one: "Shop › Login".

![The tab Transactions](images/report-transactions.png)

- **Vision**: each vision node that the run reached, whether it found what it looks for, and its
  best score next to the threshold.

Next: [work with an Alyvix Server](07-server.md).
