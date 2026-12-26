// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  applyCommand,
  type Command,
  type CommandOptions,
  type CommandRefusal,
} from "./commands.js";
import type { TestcaseModel } from "./model.js";
import type { DefinitionScreenshot } from "./screenshots.js";

export type EditResult =
  | { readonly ok: true; readonly created: readonly string[] }
  | { readonly ok: false; readonly reason: CommandRefusal; readonly message: string };

/**
 * `adjusted`: the change is one of `adjust`, which the user did not ask for. `code`: the code
 * that came along with copied code nodes, by the id of the new node; the editor keeps no code.
 */
type ChangeListener = (
  model: TestcaseModel,
  adjusted: boolean,
  code: Readonly<Record<string, string>>,
) => void;

/** Older steps than this are forgotten. A step shares with its neighbours what did not change. */
const MAX_UNDO_STEPS = 200;

/**
 * The one place where a test case is changed. Every change is a list of commands that becomes
 * one step of the undo list, or nothing at all when one of them is refused.
 */
export class TestcaseEditor {
  private current: TestcaseModel;
  /** Undefined when the test case was never saved as it is now, nor as it was at any step. */
  private saved: TestcaseModel | undefined;
  private made = 0;
  private readonly undone: TestcaseModel[] = [];
  private readonly earlier: TestcaseModel[] = [];
  private readonly listeners = new Set<ChangeListener>();

  constructor(
    model: TestcaseModel,
    /** What `applyCommand` needs to make of a command what this editor makes of it. */
    readonly options: CommandOptions = { defaultOrientation: "vertical" },
  ) {
    this.current = model;
    this.saved = model;
  }

  get model(): TestcaseModel {
    return this.current;
  }

  /**
   * How many changes the user made: grows with every step, undo and redo, not with `adjust` nor
   * with the screenshots of a save.
   */
  get changesMade(): number {
    return this.made;
  }

  get canUndo(): boolean {
    return this.earlier.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** Whether the test case differs from the one that was opened or last marked as saved. */
  get isModified(): boolean {
    return this.current !== this.saved;
  }

  markSaved(): void {
    this.saved = this.current;
  }

  /** The test case counts as changed until it is saved: for example, changes brought back after a crash. */
  markUnsaved(): void {
    this.saved = undefined;
  }

  /** Applies the commands in order, as one step. A refused command leaves everything as it was. */
  execute(...commands: readonly Command[]): EditResult {
    const result = this.applied(commands);
    if (result.ok && result.model !== this.current) {
      this.earlier.push(this.current);
      if (this.earlier.length > MAX_UNDO_STEPS) this.earlier.shift();
      this.undone.length = 0;
      this.made += 1;
      this.show(result.model, false, result.code);
    }
    return result.ok ? { ok: true, created: result.created } : result;
  }

  /**
   * Applies the commands as no step of the undo list: the places of nodes that a file gave
   * none, which the user did not ask for. A test case that counted as saved still does.
   */
  adjust(...commands: readonly Command[]): EditResult {
    const result = this.applied(commands);
    if (!result.ok) return result;
    if (this.saved === this.current) this.saved = result.model;
    if (result.model !== this.current) this.show(result.model, true, result.code);
    return { ok: true, created: result.created };
  }

  /** What the commands make of the test case, in order; the refusal of the first refused one. */
  private applied(commands: readonly Command[]):
    | {
        readonly ok: true;
        readonly model: TestcaseModel;
        readonly created: string[];
        readonly code: Record<string, string>;
      }
    | (EditResult & { readonly ok: false }) {
    let model = this.current;
    const created: string[] = [];
    const code: Record<string, string> = {};
    for (const command of commands) {
      const outcome = applyCommand(model, command, this.options);
      if (!outcome.ok) return outcome;
      model = outcome.model;
      created.push(...outcome.created);
      Object.assign(code, outcome.code);
    }
    return { ok: true, model, created, code };
  }

  /**
   * Makes the steps after `since` one step, so that one undo goes back to `since`: a recording is
   * undone as a whole. Nothing changes when `since` is no longer in the undo list.
   */
  joinSince(since: TestcaseModel): void {
    if (since === this.current) return;
    const index = this.earlier.lastIndexOf(since);
    if (index >= 0) this.earlier.length = index + 1;
  }

  /**
   * Puts these screenshots in the place of the ones of the test case, as no step of the undo
   * list: they are what the file has after a save. A test case that counted as saved still does.
   */
  replaceScreenshots(screenshots: readonly DefinitionScreenshot[]): void {
    const saved = this.saved === this.current;
    const model = this.current.withScreenshots(screenshots);
    if (saved) this.saved = model;
    this.show(model);
  }

  /** Goes back one step. False when there is none. */
  undo(): boolean {
    return this.step(this.earlier, this.undone);
  }

  /** Brings back the step that the last undo took away. False when there is none. */
  redo(): boolean {
    return this.step(this.undone, this.earlier);
  }

  /** Calls the listener after every change of the model. Returns the function that ends it. */
  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private step(from: TestcaseModel[], to: TestcaseModel[]): boolean {
    const model = from.pop();
    if (model === undefined) return false;
    to.push(this.current);
    this.made += 1;
    this.show(model);
    return true;
  }

  private show(
    model: TestcaseModel,
    adjusted = false,
    code: Readonly<Record<string, string>> = {},
  ): void {
    this.current = model;
    for (const listener of this.listeners) listener(model, adjusted, code);
  }
}
