# 8. Convert an existing script

Do you have scripts of the browser library in Python, TypeScript or JavaScript? Studio turns such
a script into a test case. The script itself does not change.

## Import a script

1. Click **Import a script…** in the top bar and choose the script. You can also drag the file
   from your folder and drop it on the window.
2. A Python file (`.py`) can become a test case in two ways, and Studio asks:
   - **Convert into nodes**: each step becomes a node that you can change on the canvas. What
     cannot become a node is kept as code.
   - **Run as it is**: the file stays as it is, in one **Script** node. Every action in the
     browser is still measured.
   - **Cancel**: nothing is imported.

   A TypeScript or JavaScript file (`.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`, `.tsx`,
   `.jsx`) is always converted into nodes.

![The question for a Python file](images/import-choice.png)

3. The new test case has the name of the script. It is not saved yet: click **Save** to choose
   where to keep it.

The canvas shows the new test case once Studio has put its nodes in order. A test case too long
to read on one screen opens on its first nodes, from **Start**, at a size where you can read
them: scroll down to follow them, or click **Whole graph** at the top right of the canvas to see
all of it.

## Read the notes of the conversion

The tab **Conversion** of the bottom panel lists what you should know about the new test case,
each note with its line in the script:

- **Look at these before you use the test case**: things you must check, for example a password
  that is written in the script.
- Lines that were kept as code.
- Notes for your information.

A note that names a node leads to it: click the note, and the canvas selects the node and shows
it. The note about a password, for example, leads to the node that types it.

![The test case made from a script, and the notes of the conversion](images/import-conversion.png)

The tab stays while this test case is open, also after you save it.

## When the script cannot be converted

If the script cannot become a test case, the status bar says why and what to do. The test case
that was open stays as it was. A file that is neither a test case nor a script is refused with
this sentence: "Studio cannot import … Drop a script of the browser library (.py, .ts, .mts, .cts,
.js, .mjs, .cjs, .tsx, .jsx) to import it, or an .alyvix file to open it."

Next: [the assistant and the tool server](09-assistant.md).
