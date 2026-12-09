// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// Recovery copies: while a test case has changes that are not saved, its window sends a copy of
// it now and then, and this store keeps it in the `recovery` folder of the user data folder, never
// next to the file of the user. A copy goes away when its window saves or discards the changes.
// When Studio stops without either, the copy stays, and the next start offers it to the user.

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Validator } from "@cfworker/json-schema";
import type { FoundRecoveryCopy } from "@alyvix/editor-ui/host";
import { RECOVERY_COPY_SCHEMA, type HostRequests } from "../shared/ipc.js";
import { writeAtomically } from "./files.js";

export const RECOVERY_FOLDER_NAME = "recovery";
const COPY_EXTENSION = ".json";
/** The end of the name of a file that `writeAtomically` had not finished. */
const UNFINISHED_EXTENSION = ".tmp";

/** A copy as the window sends it: the path is checked by the caller against its own dialogs. */
type CopyToKeep = HostRequests["recovery.keep"]["payload"];

/** A file of the folder: the copy and when it was written. */
type StoredCopy = CopyToKeep & { readonly format: 1; readonly saved_at: string };

const storedValidator = new Validator(
  {
    ...RECOVERY_COPY_SCHEMA,
    properties: {
      ...RECOVERY_COPY_SCHEMA.properties,
      format: { const: 1 },
      saved_at: { type: "string", format: "date-time" },
    },
    required: [...RECOVERY_COPY_SCHEMA.required, "format", "saved_at"],
  },
  "2020-12",
);

/** The owner of a copy: in the application, a window. */
type Owner = object;

export class RecoveryStore {
  readonly #folder: string;
  /** The files of the copies that earlier sessions left and nobody has taken yet. */
  readonly #left: string[];
  /** The file of the copy of each owner, once it has one. */
  readonly #files = new WeakMap<Owner, string>();
  /** The copy left by an earlier session that each owner was offered. */
  readonly #offered = new WeakMap<Owner, string>();
  readonly #offeredNames = new Set<string>();
  /** The work of each owner, one step after the other, so that a removal follows a write. */
  readonly #queues = new WeakMap<Owner, Promise<void>>();

  private constructor(folder: string, left: string[]) {
    this.#folder = folder;
    this.#left = left;
  }

  /**
   * The store of the folder `recovery` in `userData`; the copies already there are left. A write
   * that a crash stopped half way left only its temporary file, which is deleted.
   */
  static async open(userData: string): Promise<RecoveryStore> {
    const folder = join(userData, RECOVERY_FOLDER_NAME);
    await mkdir(folder, { recursive: true });
    const names = await readdir(folder);
    await Promise.all(
      names
        .filter((name) => name.endsWith(UNFINISHED_EXTENSION))
        .map((name) => rm(join(folder, name), { force: true })),
    );
    return new RecoveryStore(
      folder,
      names.filter((name) => name.endsWith(COPY_EXTENSION)),
    );
  }

  /** Writes the copy of an owner over its copy before. */
  keep(owner: Owner, copy: CopyToKeep): Promise<void> {
    return this.#queue(owner, async () => {
      let file = this.#files.get(owner);
      if (file === undefined) {
        file = join(this.#folder, `${randomUUID()}${COPY_EXTENSION}`);
        this.#files.set(owner, file);
      }
      const stored: StoredCopy = { format: 1, saved_at: new Date().toISOString(), ...copy };
      await writeAtomically(file, JSON.stringify(stored));
    });
  }

  /** Removes the copy of an owner, when it has one. */
  forget(owner: Owner): Promise<void> {
    return this.#queue(owner, async () => {
      const file = this.#files.get(owner);
      this.#files.delete(owner);
      if (file !== undefined) await rm(file, { force: true });
    });
  }

  /**
   * A copy that an earlier session left, offered to an owner, or null. A copy offered to
   * another owner is not offered again. A file that cannot be read or is not a copy is skipped and
   * stays in the folder.
   */
  async find(owner: Owner): Promise<FoundRecoveryCopy | null> {
    const mine = this.#offered.get(owner);
    for (const name of [...this.#left]) {
      if (this.#offeredNames.has(name) && name !== mine) continue;
      const stored = await this.#read(name);
      if (stored === undefined) {
        this.#left.splice(this.#left.indexOf(name), 1);
        continue;
      }
      if (mine !== undefined) this.#offeredNames.delete(mine);
      this.#offered.set(owner, name);
      this.#offeredNames.add(name);
      const { name: testcaseName, path, testcase, layout, code, requirements } = stored;
      return {
        name: testcaseName,
        ...(path === undefined ? {} : { location: { kind: "file", path } }),
        testcase,
        layout,
        code,
        ...(requirements === undefined ? {} : { requirements }),
        savedAt: stored.saved_at,
      };
    }
    return null;
  }

  /** Deletes the copy an owner was offered. */
  async discard(owner: Owner): Promise<void> {
    const name = this.#offered.get(owner);
    if (name === undefined) return;
    this.#offered.delete(owner);
    this.#offeredNames.delete(name);
    this.#left.splice(this.#left.indexOf(name), 1);
    await rm(join(this.#folder, name), { force: true });
  }

  async #read(name: string): Promise<StoredCopy | undefined> {
    try {
      const value: unknown = JSON.parse(await readFile(join(this.#folder, name), "utf8"));
      if (storedValidator.validate(value).valid) return value as StoredCopy;
      console.error(`The recovery copy ${name} does not have the form of a copy; it is skipped.`);
    } catch (error) {
      console.error(`The recovery copy ${name} cannot be read; it is skipped.`, error);
    }
    return undefined;
  }

  #queue(owner: Owner, work: () => Promise<void>): Promise<void> {
    const done = (this.#queues.get(owner) ?? Promise.resolve()).then(work);
    this.#queues.set(
      owner,
      done.catch(() => undefined),
    );
    return done;
  }
}
