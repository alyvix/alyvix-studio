# 7. Work with an Alyvix Server

An Alyvix Server keeps the test cases of a team and runs them on a schedule, on its runners. From
Studio you open a test case of the server, save it there, choose how often the server runs it,
run it once, and open the reports of its runs.

The pictures of this chapter use an example server, `https://alyvix.example`, with the tenant
`shop-team`. Ask the administrator of your server for its address and your tenant.

## Add the server

1. Click **Settings** in the top bar and go to the section **Servers**.
2. Click **Add a server**.
3. Fill in:
   - **Name of the profile**: a name for you, for example `Production`.
   - **Address of the server**: the address that starts with `https://`.
   - **Tenant**: the tenant of your team on the server.
   - **How you sign in**: **In the browser, at the identity provider of the server**, or **With a
     personal access token**.
4. Click **Save**.

![A new server profile](images/server-profile.png)

Studio keeps the profile. It keeps your sign-in in its **vault**, encrypted, never in a file you
can read.

## Sign in

1. Click **Sign in** on the profile.
2. With a personal access token: make a token on the server and copy it whole: it is
   `axp_` followed by 64 digits and small letters a to f. Paste it into **Personal access token**,
   and click **Sign in**.

   ![The field for the personal access token](images/server-token.png)

   With the identity provider: your browser opens the page of the identity provider. Sign in
   there, then come back to Studio.

3. The profile shows **Signed in**.

![The profile is signed in](images/server-signed-in.png)

If the server has a certificate that your computer does not trust (a certificate of a private
authority of your company), Studio asks first: "This computer does not trust the certificate of
alyvix.example." with its SHA-256 fingerprint. Choose **Trust this certificate** only if the
administrator of the server gave you the same fingerprint. The profile then shows "You trusted
this certificate", and **Stop trusting it** takes it back.

## Open a test case of the server

1. Click **Open from server…** in the top bar.
2. Choose the **Server**, if you have several.
3. Each test case shows who saved it and when, whether somebody is editing it, and whether the
   server runs it. Click **Open** to edit it, or **Open read-only** to look at it or run it on your
   computer.

![The test cases of the server](images/server-open.png)

While you edit a test case of the server, nobody else can: the others see "Being edited by" and
your name. When somebody else edits it, open it read-only. To keep your own changes of a
read-only test case, save them on the server as a new test case.

## Save a test case to the server

1. Click **Save to server…** in the top bar.
2. Choose the **Server**, and type the **Name on the server**.
3. To let the server run the test case on a schedule, turn on **Enabled for execution** and type
   **Every how many minutes**.
4. Click **Save**.

![The dialog Save to server, with a run every 15 minutes](images/server-save.png)

The second line of the top bar now shows "On Production" and **Runs on the server**. Each save
of this test case to the server makes a new revision of it.

![The top bar of a test case of the server](images/server-saved.png)

If the server already has a test case with the same name, or the same test case under another
name, the dialog says so and lets you choose what happens.

## The runs on the server

1. Click **Runs on the server** in the top bar.
2. The list shows the runs, the newest first: when, the result (**OK**, **Warning**, **Failed**),
   who started it (its schedule, Run once, or an upload) and how long it took.
3. Click **Open** on a run to open its report (see [chapter 6](06-reports.md)).

![The runs of the test case on the server](images/server-runs.png)

**Run once on the server** asks the server to run its revision now, once. When the run is
finished, the dialog says "The run finished, and the server stored it." and offers **Open the
run**. **Verify on the server** runs it in the same way, then opens the report with its vision
nodes in front: found or not, and the best score next to the threshold.

![A run once has finished](images/server-run-once.png)

## When the server warns you

The runners of a server do not have every browser. When the test case asks for a browser that no
runner of the server has, the server says so each time you save a test case that it runs on a
schedule, also when the schedule stays as it was. **Save to server** shows the warning in its
dialog, and **Save** in the status bar at the bottom of the window: for example that no runner can
run Firefox. Change the **Browser engine** in the settings
of the test case ([chapter 4](04-edit.md#the-settings-of-the-test-case)), or ask the administrator
for a runner with that browser.

![The warning of the server after the save](images/server-warning.png)

Next: [convert an existing script](08-convert-a-script.md).
