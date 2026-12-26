// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the tests of the built application share: its start, the answers to the dialogs of its
// main process, the vault and the questions of a server.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterEach } from "vitest";

export const RUNTIME_PYTHON_VARIABLE = "ALYVIX_STUDIO_PYTHON";
export const applicationFolder = join(import.meta.dirname, "..");
export const canvasNode = (id: string): string => `.vue-flow__node[data-id="${id}"]`;

/** The state a node has in the report of a run, which lies over the editor. */
export const reportStatus = (page: Page, id: string): Promise<string | null> =>
  page
    .locator(`[data-test="report-view"] ${canvasNode(id)} .testcase-node`)
    .getAttribute("data-status");

/** Opens the settings, once the canvas behind them is drawn. */
export async function openSettings(page: Page): Promise<void> {
  await page.waitForSelector(".vue-flow__node");
  await page.click('[data-test="settings-button"]');
  await page.waitForSelector('[data-test="settings"]');
}

/**
 * What the main process of each started application wrote on its standard error during the
 * current test (its log, such as a settings file that could not be written), shown when the test
 * fails. The entry of a closed application goes after the test that closed it. The hook runs after
 * every test of each file that imports this module.
 */
const mainErrors = new Map<ElectronApplication, { text: string; closed: boolean }>();

afterEach(({ task }) => {
  for (const [application, entry] of mainErrors) {
    if (task.result?.state === "fail" && entry.text !== "") {
      console.error(`Standard error of the main process during "${task.name}":\n${entry.text}`);
    }
    entry.text = "";
    if (entry.closed) mainErrors.delete(application);
  }
});

export interface Started {
  readonly application: ElectronApplication;
  readonly page: Page;
  /** The settings file of this start, in a user data folder of its own. */
  readonly settingsFile: string;
  /** Closes the application and removes its user data folder, unless the test gave the folder. */
  stop(): Promise<void>;
}

interface StartOptions {
  readonly runtimePython?: string;
  /** The content of the settings file before the start. */
  readonly settings?: object;
  /** A user data folder to use again, which the test removes itself. */
  readonly userData?: string;
  /** Variables of the environment of the application, and of the programs it starts. */
  readonly environment?: Readonly<Record<string, string>>;
  /** More switches of the program, such as those of its browser engine. */
  readonly switches?: readonly string[];
}

export async function start({
  runtimePython,
  settings,
  userData: given,
  environment = {},
  switches = [],
}: StartOptions = {}): Promise<Started> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== RUNTIME_PYTHON_VARIABLE) env[name] = value;
  }
  if (runtimePython !== undefined) env[RUNTIME_PYTHON_VARIABLE] = runtimePython;
  Object.assign(env, environment);
  // Never the settings of the person who runs the tests.
  const userData = given ?? (await mkdtemp(join(tmpdir(), "studio-e2e-")));
  const settingsFile = join(userData, "settings.json");
  if (settings !== undefined) await writeFile(settingsFile, JSON.stringify(settings));
  const application = await electron.launch({
    args: [applicationFolder, `--user-data-dir=${userData}`, ...switches],
    env,
  });
  const errors = { text: "", closed: false };
  mainErrors.set(application, errors);
  application.process().stderr?.on("data", (chunk: Buffer) => {
    errors.text += chunk.toString("utf8");
  });
  const page = await application.firstWindow();
  // macOS cuts a new window to its screen, and the screen of a machine of the workflow is small.
  if (process.platform === "darwin") {
    await application.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.setSize(1280, 800);
    });
  }
  return {
    application,
    page,
    settingsFile,
    stop: async () => {
      // Changes that a test leaves are lost without a question.
      await answerDialogs(application, { discard: true });
      await application.close();
      errors.closed = true;
      if (given === undefined) await rm(userData, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

interface DialogAnswers {
  /** The file the next dialogs to open give. */
  readonly open?: string;
  /** The file the next dialogs to save give. */
  readonly save?: string;
  /** The answer to the question about changes that are not saved; false means Cancel. */
  readonly discard?: boolean | "save";
  /**
   * The answer to "use this Python interpreter?" and to "use this command to open your IDE?";
   * no answer given means Cancel.
   */
  readonly interpreter?: boolean;
  /**
   * The answer to "install the Python packages of this test case?"; no answer given means
   * Cancel. The text of the last such question is in `installQuestion` of the main process.
   */
  readonly install?: boolean;
}

/**
 * Makes the dialogs of the main process answer as the user would. A native dialog cannot be
 * driven by a test, so the test replaces the functions of Electron that show them, from inside
 * the main process: the application has no way for its window to do the same. The questions
 * asked are counted in `questions` of the main process.
 */
export async function answerDialogs(
  application: ElectronApplication,
  answers: DialogAnswers,
): Promise<void> {
  await application.evaluate(({ dialog }, { open, save, discard, interpreter, install }) => {
    if (open !== undefined) {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [open] })) as typeof dialog.showOpenDialog;
    }
    if (save !== undefined) {
      dialog.showSaveDialog = (() =>
        Promise.resolve({ canceled: false, filePath: save })) as typeof dialog.showSaveDialog;
    }
    const main = globalThis as {
      questions?: number;
      discard?: boolean | "save";
      interpreter?: boolean;
      install?: boolean;
      installQuestion?: string;
    };
    if (discard !== undefined) main.discard = discard;
    if (interpreter !== undefined) main.interpreter = interpreter;
    if (install !== undefined) main.install = install;
    dialog.showMessageBox = ((...given: unknown[]) => {
      const { buttons = [], detail = "" } = given.at(-1) as { buttons?: string[]; detail?: string };
      let response: number;
      if (
        buttons[0] === "Use this interpreter" ||
        buttons[0] === "Use this command" ||
        buttons[0] === "Use this program"
      ) {
        response = main.interpreter === true ? 0 : 1;
      } else if (buttons[0] === "Install") {
        main.installQuestion = detail;
        response = main.install === true ? 0 : 1;
      } else {
        main.questions = (main.questions ?? 0) + 1;
        // The buttons: Save, Discard changes, Cancel.
        response = main.discard === "save" ? 0 : main.discard === true ? 1 : 2;
      }
      return Promise.resolve({ response, checkboxChecked: false });
    }) as typeof dialog.showMessageBox;
  }, answers);
}

export const vaultState = '[data-test="vault-state"]';

/**
 * Gives the vault a passphrase where the system cannot protect it, as on Linux without a secret
 * service; elsewhere the system protects it and there is nothing to do. The settings stay open.
 */
export async function vaultReady(page: Page): Promise<void> {
  await openSettings(page);
  await page.waitForSelector(`${vaultState}[data-state]`);
  if ((await page.getAttribute(vaultState, "data-state")) === "new") {
    await page.fill('[data-test="vault-passphrase"]', "a passphrase for the tests");
    await page.fill('[data-test="vault-passphrase-again"]', "a passphrase for the tests");
    await page.click('[data-test="vault-unlock"]');
    await page.waitForSelector(`${vaultState}[data-state="open"]`, { timeout: 30_000 });
  }
}

/**
 * Answers the questions of the servers, of the vault and of the assistants as the user would, and
 * stands in for the
 * system browser: it follows the address of a sign-in as a browser does, with no one to type.
 * The last question about a certificate is in `trustQuestion` of the main process.
 */
export async function answerServerQuestions(
  application: ElectronApplication,
  { trust }: { readonly trust: boolean },
): Promise<void> {
  await application.evaluate(({ dialog, shell }, trust) => {
    const main = globalThis as { trustQuestion?: string };
    dialog.showMessageBox = ((...given: unknown[]) => {
      const { buttons = [], detail = "" } = given.at(-1) as { buttons?: string[]; detail?: string };
      let response = 1;
      if (buttons[0] === "Trust this certificate") {
        main.trustQuestion = detail;
        response = trust ? 0 : 1;
      } else if (
        buttons[0] === "Delete the vault" ||
        buttons[0] === "Remove the profile" ||
        buttons[0] === "Remove the assistant"
      ) {
        response = 0;
      }
      return Promise.resolve({ response, checkboxChecked: false });
    }) as typeof dialog.showMessageBox;
    shell.openExternal = async (address: string) => {
      await (await fetch(address)).text();
    };
  }, trust);
}
