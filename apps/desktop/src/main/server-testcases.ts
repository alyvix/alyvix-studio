// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The test cases of the tenant of a server profile, as the windows open and save them. A window
// works on a copy of the file of a revision, in a folder of the main process, which its runtime
// loads and saves; this module sends the copy back as a new revision, on top of the revision it
// is based on (`If-Match`). While a copy is open for edit, its editing lease is renewed. The
// window also lists the runs of its test case on the server, opens one as a report file that this
// module downloads, and asks the server to run the test case once. The requests go through
// `ServerProfiles.callTenant`, which adds the token: a window names only a profile, a test case
// and a run, from a closed list of operations.

import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Validator } from "@cfworker/json-schema";
import {
  HostError,
  type ExecutionSaved,
  type RevisionGraph,
  type ServerCopy,
  type ServerExecution,
  type ServerRevision,
  type ServerRun,
  type ServerRunPage,
  type ServerRunRequest,
  type ServerTestcase,
} from "@alyvix/editor-ui/host";
import { LOCATION_PATTERN } from "../shared/ipc.js";
import { jsonOf } from "./sign-in.js";

/** Calls a route of the tenant of one profile: `path` is below `/alpha/v1/{tenant}/`. */
export type TenantCall = (
  path: string,
  init?: RequestInit & { headers?: Record<string, string> },
  timeoutMs?: number,
) => Promise<Response>;

/** The largest test case file that a server takes and gives (`ARCHIVE_MAX_BYTES` there). */
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

/** The longest wait for a test case file to reach the server, or to come back from it. */
const ARCHIVE_TIMEOUT_MS = 5 * 60 * 1000;

/** A lease ends two minutes after it was taken; Studio takes it again well before. */
export const LEASE_RENEWAL_MS = 60 * 1000;

const ARCHIVE_TYPE = "application/vnd.alyvix.testcase+zip";
const REPORT_TYPE = "application/vnd.alyvix.report+zip";

/** The largest page of a list of the server. */
const PAGE = 500;

/** The runs that the window shows at a time: the newest first, the older ones on request. */
const RUNS_PAGE = 50;

/** The longest wait for the state of a "run once": the window asks again a few seconds later. */
const REQUEST_STATE_TIMEOUT_MS = 10_000;

/** No tenant has more pages: a server that never ends its list is stopped there. */
const MAX_PAGES = 200;

/** The largest graph of a revision (`testcase.json` and `layout.json`) that Studio reads. */
const MAX_GRAPH_BYTES = 32 * 1024 * 1024;

const uuid: object = { type: "string", format: "uuid" };
const nullable = (schema: object): object => ({ oneOf: [{ type: "null" }, schema] });
const nextOffset = nullable({ type: "integer", minimum: 0 });

const REVISION: object = {
  type: "object",
  properties: {
    id: uuid,
    content_sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
    created_by: nullable({ type: "string", maxLength: 255 }),
    created_at: { type: "string", format: "date-time" },
  },
  required: ["id", "content_sha256", "created_at"],
};

const NAME: object = { type: "string", minLength: 1, maxLength: 100 };

/** A test case with its head revision and its editing lease, in a list or alone. */
const INFO: object = {
  type: "object",
  required: ["id", "name", "head", "lease"],
  properties: {
    id: uuid,
    name: NAME,
    head: nullable(REVISION),
    lease: nullable({
      type: "object",
      properties: { holder: { type: "string", maxLength: 100 } },
      required: ["holder"],
    }),
  },
};

const TESTCASE_INFO = new Validator(INFO, "2020-12");

const TESTCASE_PAGE = new Validator(
  {
    type: "object",
    properties: { testcases: { type: "array", items: INFO }, next_offset: nextOffset },
    required: ["testcases"],
  },
  "2020-12",
);

/** The answer to a new name: the test case without its head and lease. */
const RENAMED = new Validator(
  { type: "object", properties: { id: uuid, name: NAME }, required: ["id", "name"] },
  "2020-12",
);

/** The graph of a revision, as `TestcaseModel.load` of the window takes it. */
const GRAPH = new Validator(
  {
    type: "object",
    properties: { testcase: { type: "object" }, layout: { type: "object" } },
    required: ["testcase", "layout"],
  },
  "2020-12",
);

const SCHEDULE: object = {
  type: "object",
  properties: {
    id: { type: "integer" },
    testcase_id: uuid,
    revision_id: nullable(uuid),
    interval_minutes: { type: "integer", minimum: 1 },
    timeperiod_id: nullable({ type: "integer" }),
    location: nullable({ type: "string" }),
    enabled: { type: "boolean" },
    parameters: { type: "object" },
  },
  required: [
    "id",
    "testcase_id",
    "revision_id",
    "interval_minutes",
    "timeperiod_id",
    "location",
    "enabled",
    "parameters",
  ],
};

const SCHEDULE_PAGE = new Validator(
  {
    type: "object",
    properties: { schedules: { type: "array", items: SCHEDULE }, next_offset: nextOffset },
    required: ["schedules"],
  },
  "2020-12",
);

const SCHEDULE_SAVED = new Validator(
  {
    type: "object",
    properties: {
      schedule: SCHEDULE,
      warnings: {
        type: "array",
        items: {
          type: "object",
          properties: { message: { type: "string", maxLength: 1000 } },
          required: ["message"],
        },
      },
    },
    required: ["schedule", "warnings"],
  },
  "2020-12",
);

const REVISION_ANSWER = new Validator(REVISION, "2020-12");

const RUN_PAGE = new Validator(
  {
    type: "object",
    properties: {
      runs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: uuid,
            started_at: { type: "string", format: "date-time" },
            duration_us: { type: "integer", minimum: 0 },
            exit: { enum: ["ok", "warning", "critical", "failed"] },
            trigger: { enum: ["schedule", "manual", "upload"] },
            error_message: nullable({ type: "string" }),
            runtime_version: nullable({ type: "string" }),
          },
          required: ["id", "started_at", "duration_us", "exit", "trigger"],
        },
      },
      next_offset: nextOffset,
    },
    required: ["runs"],
  },
  "2020-12",
);

const LOCATIONS = new Validator(
  {
    type: "object",
    properties: {
      locations: { type: "array", items: { type: "string", pattern: LOCATION_PATTERN } },
    },
    required: ["locations"],
  },
  "2020-12",
);

const RUN_REQUESTED = new Validator(
  { type: "object", properties: { request_id: uuid }, required: ["request_id"] },
  "2020-12",
);

const REQUEST_STATUS = new Validator(
  {
    type: "object",
    properties: {
      state: { enum: ["queued", "running", "finished", "not_started", "not_stored"] },
      run_id: nullable(uuid),
      reason: nullable({ type: "string", maxLength: 2000 }),
    },
    required: ["state"],
  },
  "2020-12",
);

const ERROR_BODY = new Validator(
  {
    type: "object",
    properties: {
      code: { type: "string", pattern: "^[a-z_]{1,64}$" },
      message: { type: "string", minLength: 1, maxLength: 1000 },
    },
    required: ["code", "message"],
  },
  "2020-12",
);

interface Revision {
  readonly id: string;
  readonly content_sha256: string;
  readonly created_by?: string | null;
  readonly created_at: string;
}

interface TestcaseInfo {
  readonly id: string;
  readonly name: string;
  readonly head: Revision | null;
  readonly lease: { readonly holder: string } | null;
}

interface Run {
  readonly id: string;
  readonly started_at: string;
  readonly duration_us: number;
  readonly exit: ServerRun["exit"];
  readonly trigger: ServerRun["trigger"];
  readonly error_message?: string | null;
  /** `null` for a run that could not start, of which the server keeps no report. */
  readonly runtime_version?: string | null;
}

interface RequestStatus {
  readonly state: ServerRunRequest["state"];
  readonly run_id?: string | null;
  readonly reason?: string | null;
}

interface Schedule {
  readonly id: number;
  readonly testcase_id: string;
  readonly revision_id: string | null;
  readonly interval_minutes: number;
  readonly timeperiod_id: number | null;
  readonly location: string | null;
  readonly enabled: boolean;
  readonly parameters: object;
}

function tooLarge(): HostError {
  return new HostError(
    "too_large",
    "The test case file is larger than 64 MiB, the most that a server takes. Make it smaller, for example with fewer or smaller screenshots.",
  );
}

function notUnderstood(): HostError {
  return new HostError(
    "server_answer_invalid",
    "The server sent an answer that Studio cannot read. Check that it is an Alyvix Server that works with this version of Studio, or ask its administrator.",
  );
}

function reportTooLarge(): HostError {
  return new HostError(
    "report_too_large",
    "This run holds more than a report file may hold (64 MiB), so Studio cannot open it. Its result, duration and error are in the list of the runs.",
  );
}

/**
 * What Studio says itself about some refusals of a request, by the code of the error; the others
 * have the sentence of `refusal`, or the message of the server.
 */
type OwnSentences = Readonly<Record<string, string>>;

const RUN_SENTENCES: OwnSentences = {
  not_found:
    "The server does not have this run any more: the server keeps runs for a limited time. Read the list of the runs again.",
  report_too_large: reportTooLarge().message,
};

/** What went wrong with an answer that is not a success, in a sentence for the user. */
async function refusal(answer: Response, own: OwnSentences = {}): Promise<HostError> {
  const body = await jsonOf(answer);
  const error =
    body !== undefined && ERROR_BODY.validate(body).valid
      ? (body as { code: string; message: string })
      : undefined;
  if (answer.status === 401) {
    return new HostError(
      "signed_out",
      "The server did not accept your sign-in: it ended, or the token is not valid any more. Sign in again in Settings, Servers, then try again.",
    );
  }
  if (answer.status === 403) {
    return new HostError(
      "forbidden",
      "Your role on this server does not allow this, or the tenant is not one of yours. Reading test cases and their runs needs the role viewer on the tenant; saving them, running them once and changing their runs needs the role editor. Ask the administrator of the server.",
    );
  }
  const code = error?.code ?? (answer.status === 404 ? "not_found" : undefined);
  const sentence = code === undefined ? undefined : own[code];
  if (code !== undefined && sentence !== undefined) return new HostError(code, sentence);
  if (code === "not_found") {
    return new HostError(
      "not_found",
      "The server does not have this test case any more: it may have been deleted. Open the list of the server again.",
    );
  }
  if (answer.status === 413) return tooLarge();
  // The server writes the message of its error for the user; a 503 says when to try again.
  if (error !== undefined && (answer.status < 500 || answer.status === 503)) {
    return new HostError(error.code, error.message);
  }
  return new HostError(
    "server_failed",
    `The server answered with the error ${answer.status}. Try again later, or ask its administrator.`,
  );
}

/** The JSON of a successful answer, checked against its schema. */
async function answerOf(
  answer: Response,
  validator: Validator,
  maxBytes?: number,
): Promise<unknown> {
  if (!answer.ok) throw await refusal(answer);
  const body = await jsonOf(answer, maxBytes);
  if (body === undefined || !validator.validate(body).valid) throw notUnderstood();
  return body;
}

function revisionOf(revision: Revision): ServerRevision {
  const { id, created_at: savedAt, created_by: savedBy } = revision;
  return typeof savedBy === "string" && savedBy !== "" ? { id, savedAt, savedBy } : { id, savedAt };
}

function testcaseOf(info: TestcaseInfo, execution: ServerExecution | undefined): ServerTestcase {
  return {
    id: info.id,
    name: info.name,
    ...(info.head ? { head: revisionOf(info.head) } : {}),
    ...(info.lease ? { editedBy: info.lease.holder } : {}),
    ...(execution === undefined ? {} : { execution }),
  };
}

/** A test case that no schedule runs; five minutes is the interval offered when it is turned on. */
const DISABLED: ServerExecution = { enabled: false, intervalMinutes: 5 };

const executionOf = (schedule: Schedule): ServerExecution => ({
  enabled: schedule.enabled,
  intervalMinutes: schedule.interval_minutes,
});

function runOf(run: Run): ServerRun {
  const { id, started_at: startedAt, duration_us: durationUs, exit, trigger } = run;
  const error = run.error_message ?? "";
  // A server that does not say is asked for the report, which then says whether there is one.
  const hasReport = run.runtime_version !== null;
  return {
    id,
    startedAt,
    durationUs,
    exit,
    trigger,
    hasReport,
    ...(error === "" ? {} : { error }),
  };
}

function requestOf({ state, run_id: runId, reason }: RequestStatus): ServerRunRequest {
  return {
    state,
    ...(typeof runId === "string" ? { runId } : {}),
    ...(typeof reason === "string" && reason !== "" ? { reason } : {}),
  };
}

/** Every item of a list of the server, page after page. */
async function allPages<Item>(
  call: TenantCall,
  route: string,
  validator: Validator,
  items: (page: unknown) => readonly Item[],
): Promise<Item[]> {
  const all: Item[] = [];
  let offset: number | null = 0;
  for (let page = 0; offset !== null && page < MAX_PAGES; page += 1) {
    const body = await answerOf(await call(`${route}?limit=${PAGE}&offset=${offset}`), validator);
    all.push(...items(body));
    offset = (body as { next_offset?: number | null }).next_offset ?? null;
  }
  return all;
}

async function readInfo(call: TenantCall, testcaseId: string): Promise<TestcaseInfo> {
  const answer = await call(`testcases/${testcaseId}`);
  return (await answerOf(answer, TESTCASE_INFO)) as TestcaseInfo;
}

/** The schedules of the tenant; undefined when the user may not see them (the role viewer). */
async function schedulesOf(call: TenantCall): Promise<Schedule[] | undefined> {
  try {
    return await allPages(
      call,
      "schedules",
      SCHEDULE_PAGE,
      (page) => (page as { schedules: Schedule[] }).schedules,
    );
  } catch (error) {
    if (error instanceof HostError && error.code === "forbidden") return undefined;
    throw error;
  }
}

/** The schedule that Studio shows and changes for a test case: its oldest one. */
function scheduleOf(schedules: readonly Schedule[], testcaseId: string): Schedule | undefined {
  return schedules.find((schedule) => schedule.testcase_id === testcaseId);
}

/** How the server runs a test case; undefined when the schedules are not known. */
function executionIn(
  schedules: readonly Schedule[] | undefined,
  testcaseId: string,
): ServerExecution | undefined {
  if (schedules === undefined) return undefined;
  const schedule = scheduleOf(schedules, testcaseId);
  return schedule === undefined ? DISABLED : executionOf(schedule);
}

/** The test cases of a tenant, by name, with their head revision, who edits them and their execution. */
export async function listTestcases(call: TenantCall): Promise<ServerTestcase[]> {
  const listed = await allPages(
    call,
    "testcases",
    TESTCASE_PAGE,
    (page) => (page as { testcases: TestcaseInfo[] }).testcases,
  );
  const schedules = await schedulesOf(call);
  return listed.map((info) => testcaseOf(info, executionIn(schedules, info.id)));
}

/** Downloads the file of a revision into `file`, within the size of a test case file. */
async function download(
  call: TenantCall,
  testcaseId: string,
  revisionId: string,
  file: string,
): Promise<void> {
  const answer = await call(
    `testcases/${testcaseId}/revisions/${revisionId}/archive`,
    { headers: { accept: ARCHIVE_TYPE } },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!answer.ok) throw await refusal(answer);
  await writeBody(answer, file, tooLarge);
}

/**
 * Writes the body of an answer into `file`, as it comes: a body larger than a test case file is
 * refused with `tooLarge` before it is whole on the disk.
 */
async function writeBody(answer: Response, file: string, tooLarge: () => HostError): Promise<void> {
  if (Number(answer.headers.get("content-length") ?? 0) > MAX_ARCHIVE_BYTES) {
    await answer.body?.cancel();
    throw tooLarge();
  }
  const reader = answer.body?.getReader();
  if (reader === undefined) throw notUnderstood();
  await mkdir(dirname(file), { recursive: true });
  const handle = await open(file, "w");
  try {
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_ARCHIVE_BYTES) {
        await reader.cancel();
        throw tooLarge();
      }
      await handle.write(value);
    }
  } finally {
    await handle.close();
  }
}

/** The bytes of a copy, for the server. */
async function archiveOf(file: string): Promise<Uint8Array<ArrayBuffer>> {
  if ((await stat(file)).size > MAX_ARCHIVE_BYTES) throw tooLarge();
  return new Uint8Array(await readFile(file));
}

async function takeLease(
  call: TenantCall,
  testcaseId: string,
  holder: string,
  clientId: string,
): Promise<void> {
  const answer = await call(`testcases/${testcaseId}/lease`, {
    method: "PUT",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ holder, client_id: clientId }),
  });
  if (!answer.ok) throw await refusal(answer);
  await answer.body?.cancel();
}

async function releaseLease(call: TenantCall, testcaseId: string, clientId: string): Promise<void> {
  const answer = await call(
    `testcases/${testcaseId}/lease?client_id=${encodeURIComponent(clientId)}`,
    { method: "DELETE" },
  );
  await answer.body?.cancel();
}

/** Gives a test case another name; its revisions, schedules and runs stay. */
async function rename(call: TenantCall, testcaseId: string, name: string): Promise<string> {
  const answer = await call(`testcases/${testcaseId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ name }),
  });
  return ((await answerOf(answer, RENAMED)) as { name: string }).name;
}

/**
 * Sends a file as the new head revision of a test case, on top of the revision whose content hash
 * is `base`. Undefined when the head is another revision now.
 */
async function putHead(
  call: TenantCall,
  testcaseId: string,
  base: string,
  archive: Uint8Array<ArrayBuffer>,
): Promise<Revision | undefined> {
  const answer = await call(
    `testcases/${testcaseId}/head`,
    {
      method: "PUT",
      headers: {
        "content-type": ARCHIVE_TYPE,
        accept: "application/json",
        "if-match": `"${base}"`,
      },
      body: archive,
    },
    ARCHIVE_TIMEOUT_MS,
  );
  if (answer.status === 412) {
    await answer.body?.cancel();
    return undefined;
  }
  return (await answerOf(answer, REVISION_ANSWER)) as Revision;
}

/** Somebody saved `head` after the revision that a save was based on. */
function headChanged(head: Revision): HostError {
  const { savedAt, savedBy } = revisionOf(head);
  return new HostError(
    "head_changed",
    `${savedBy ?? "Someone"} saved a newer revision of this test case on the server.`,
    savedBy === undefined ? { savedAt } : { savedAt, savedBy },
  );
}

/** The head that a refused save found, for the error that says who saved it. */
async function newHead(call: TenantCall, testcaseId: string): Promise<Revision> {
  const { head } = await readInfo(call, testcaseId);
  if (head === null) throw notUnderstood();
  return head;
}

/**
 * Turns the runs of a test case on the server on or off: its oldest schedule is changed, and
 * keeps everything else it has; without one, a schedule of the head revision is made.
 */
async function changeExecution(
  call: TenantCall,
  testcaseId: string,
  execution: ServerExecution,
): Promise<ExecutionSaved> {
  const schedules = await allPages(
    call,
    "schedules",
    SCHEDULE_PAGE,
    (page) => (page as { schedules: Schedule[] }).schedules,
  );
  const found = scheduleOf(schedules, testcaseId);
  if (found === undefined && !execution.enabled) return { execution, warnings: [] };
  const body = {
    testcase_id: testcaseId,
    revision_id: found?.revision_id ?? null,
    interval_minutes: execution.intervalMinutes,
    timeperiod_id: found?.timeperiod_id ?? null,
    location: found?.location ?? null,
    enabled: execution.enabled,
    parameters: found?.parameters ?? {},
  };
  const answer = await call(found === undefined ? "schedules" : `schedules/${found.id}`, {
    method: found === undefined ? "POST" : "PUT",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const saved = (await answerOf(answer, SCHEDULE_SAVED)) as {
    schedule: Schedule;
    warnings: { message: string }[];
  };
  return {
    execution: executionOf(saved.schedule),
    warnings: saved.warnings.map(({ message }) => message),
  };
}

/**
 * What may go wrong with the scheduled runs of the revision just saved, such as a browser that no
 * runner has. The server says it only in the answer to a change of a schedule, so each enabled
 * schedule of the test case is sent again as it is: none of its fields changes, and with the same
 * interval the server keeps the time of its next run. Undefined when no enabled schedule runs the
 * test case. A failure does not undo the save: its sentence is the `reason`.
 */
async function checkRuns(
  call: TenantCall,
  testcaseId: string,
  known?: readonly Schedule[],
): Promise<ServerCopy["runCheck"]> {
  try {
    const schedules = (known ?? (await schedulesOf(call)) ?? []).filter(
      (schedule) => schedule.testcase_id === testcaseId && schedule.enabled,
    );
    if (schedules.length === 0) return undefined;
    const warnings = new Set<string>();
    for (const schedule of schedules) {
      const answer = await call(`schedules/${schedule.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          testcase_id: schedule.testcase_id,
          revision_id: schedule.revision_id,
          interval_minutes: schedule.interval_minutes,
          timeperiod_id: schedule.timeperiod_id,
          location: schedule.location,
          enabled: schedule.enabled,
          parameters: schedule.parameters,
        }),
      });
      const saved = (await answerOf(answer, SCHEDULE_SAVED)) as { warnings: { message: string }[] };
      for (const { message } of saved.warnings) warnings.add(message);
    }
    return { warnings: [...warnings] };
  } catch (error) {
    if (!(error instanceof HostError)) throw error;
    return { reason: error.message };
  }
}

/** A test case of a server that a window has open, with the copy of its file. */
interface Copy {
  readonly profile: string;
  readonly path: string;
  /** Names this window to the server as the editor that holds the lease. */
  readonly clientId: string;
  testcase: ServerTestcase;
  readonly editing: boolean;
  /** The content hash of the revision the copy is based on: `If-Match` of the next save. */
  base: string;
  /** The head that a refused save found: a save "on top of theirs" is based on it. */
  newer: Revision | undefined;
  readonly renewal: NodeJS.Timeout | undefined;
}

const shown = ({ profile, testcase, editing, path }: Copy): ServerCopy => ({
  profile,
  testcase,
  editing,
  path,
});

/**
 * The test cases of servers that the windows have open, by window (`owner`): one each. The copies
 * are in `folder`, one folder each, and go away when the window opens another test case or closes.
 */
export class ServerCopies {
  readonly #folder: string;
  readonly #call: (profile: string) => TenantCall;
  readonly #holder: string;
  readonly #copies = new Map<object, Copy>();
  /** The files that `newCopy` gave to each window, for its next `create`. */
  readonly #drafts = new Map<object, Set<string>>();
  /** The report file of the run that each window opened last, until its report closes. */
  readonly #reports = new Map<object, string>();

  /**
   * `call` calls the tenant of a profile with its token; `holder` is the name that other users
   * see while a window edits a test case ("being edited by ...").
   */
  constructor(folder: string, call: (profile: string) => TenantCall, holder: string) {
    this.#folder = folder;
    this.#call = call;
    this.#holder = holder;
  }

  list(profile: string): Promise<ServerTestcase[]> {
    return listTestcases(this.#call(profile));
  }

  /** A new file of the window, where its runtime saves a test case for `create`. */
  async newCopy(owner: object): Promise<string> {
    const path = this.#newPath();
    await mkdir(dirname(path), { recursive: true });
    const drafts = this.#drafts.get(owner) ?? new Set<string>();
    this.#drafts.set(owner, drafts.add(path));
    return path;
  }

  /** Opens a test case for a window: its head revision, with the editing lease for `edit`. */
  async open(
    owner: object,
    profile: string,
    testcaseId: string,
    edit: boolean,
  ): Promise<ServerCopy> {
    const call = this.#call(profile);
    const info = await readInfo(call, testcaseId);
    const head = info.head;
    if (!head) {
      throw new HostError(
        "no_revision",
        "This test case has no revision on the server yet, so there is nothing to open.",
      );
    }
    const before = this.#copies.get(owner);
    // Opened again for edit ("take theirs"): the window keeps its lease.
    const kept =
      edit &&
      before?.editing === true &&
      before.profile === profile &&
      before.testcase.id === testcaseId;
    const clientId = kept ? before.clientId : newClientId();
    if (edit && !kept) await takeLease(call, testcaseId, this.#holder, clientId);
    const path = this.#newPath();
    let execution: ServerExecution | undefined;
    try {
      await download(call, testcaseId, head.id, path);
      execution = executionIn(await schedulesOf(call), testcaseId);
    } catch (error) {
      await rm(dirname(path), { recursive: true, force: true });
      if (edit && !kept) await releaseLease(call, testcaseId, clientId).catch(logged);
      throw error;
    }
    return this.#replace(owner, {
      profile,
      path,
      clientId,
      testcase: testcaseOf(info, execution),
      editing: edit,
      base: head.content_sha256,
      newer: undefined,
      renewal: edit ? this.#renewal(call, testcaseId, clientId) : undefined,
    });
  }

  /** Creates a test case on a server from a file of `newCopy`, and opens it for edit. */
  async create(owner: object, profile: string, name: string, path: string): Promise<ServerCopy> {
    this.#checkDraft(owner, path);
    const call = this.#call(profile);
    const answer = await call(
      `testcases?name=${encodeURIComponent(name)}`,
      {
        method: "POST",
        headers: { "content-type": ARCHIVE_TYPE, accept: "application/json" },
        body: await archiveOf(path),
      },
      ARCHIVE_TIMEOUT_MS,
    );
    const info = (await answerOf(answer, TESTCASE_INFO)) as TestcaseInfo;
    if (!info.head) throw notUnderstood();
    this.#drafts.get(owner)?.delete(path);
    const clientId = newClientId();
    // The lease is advice: the test case is saved, and the renewal takes the lease later.
    await takeLease(call, info.id, this.#holder, clientId).catch(logged);
    return this.#replace(owner, {
      profile,
      path,
      clientId,
      testcase: testcaseOf(info, DISABLED),
      editing: true,
      base: info.head.content_sha256,
      newer: undefined,
      renewal: this.#renewal(call, info.id, clientId),
    });
  }

  /** Sends the copy of a window as the new head revision of its test case. */
  async save(owner: object, onTop: boolean): Promise<ServerCopy> {
    const copy = this.#current(owner);
    if (!copy.editing) {
      throw new HostError(
        "read_only",
        `This test case is open read-only${copy.testcase.editedBy === undefined ? "" : `, because ${copy.testcase.editedBy} is editing it`}. Keep your changes with Save as, in a file of this computer, or open the test case again for edit later.`,
      );
    }
    const call = this.#call(copy.profile);
    const id = copy.testcase.id;
    const base = onTop ? (copy.newer?.content_sha256 ?? copy.base) : copy.base;
    const revision = await putHead(call, id, base, await archiveOf(copy.path));
    if (revision === undefined) {
      copy.newer = await newHead(call, id);
      throw headChanged(copy.newer);
    }
    copy.base = revision.content_sha256;
    copy.newer = undefined;
    copy.testcase = { ...copy.testcase, head: revisionOf(revision) };
    const runCheck = await checkRuns(call, id);
    return runCheck === undefined ? shown(copy) : { ...shown(copy), runCheck };
  }

  /**
   * Saves a file of `newCopy` as the new head revision of a test case that the server has, with the
   * identity of the file, and opens it for edit. The save is based on the head `headId` that the
   * user was shown: `head_changed` when the server has another one now. With `name` the test case
   * is renamed first. The editing lease is taken before anything changes: `lease_held` says who
   * holds it.
   */
  async saveAsRevision(
    owner: object,
    profile: string,
    testcaseId: string,
    headId: string,
    path: string,
    name: string | undefined,
  ): Promise<ServerCopy> {
    this.#checkDraft(owner, path);
    const archive = await archiveOf(path);
    const call = this.#call(profile);
    const info = await readInfo(call, testcaseId);
    if (info.head === null) throw notUnderstood();
    if (info.head.id !== headId) throw headChanged(info.head);
    const clientId = newClientId();
    await takeLease(call, testcaseId, this.#holder, clientId);
    let revision: Revision | undefined;
    let saved: ServerTestcase;
    let schedules: Schedule[] | undefined;
    try {
      const named =
        name === undefined || name === info.name ? info.name : await rename(call, testcaseId, name);
      revision = await putHead(call, testcaseId, info.head.content_sha256, archive);
      if (revision === undefined) throw headChanged(await newHead(call, testcaseId));
      schedules = await schedulesOf(call);
      const execution = executionIn(schedules, testcaseId);
      // The lease is the one of this window: nobody else is editing the test case.
      saved = testcaseOf({ id: testcaseId, name: named, head: revision, lease: null }, execution);
    } catch (error) {
      await releaseLease(call, testcaseId, clientId).catch(logged);
      throw error;
    }
    this.#drafts.get(owner)?.delete(path);
    const opened = await this.#replace(owner, {
      profile,
      path,
      clientId,
      testcase: saved,
      editing: true,
      base: revision.content_sha256,
      newer: undefined,
      renewal: this.#renewal(call, testcaseId, clientId),
    });
    const runCheck = await checkRuns(call, testcaseId, schedules);
    return runCheck === undefined ? opened : { ...opened, runCheck };
  }

  /** The graph of the newer revision that the last save of a window found on the server. */
  async newerGraph(owner: object): Promise<RevisionGraph> {
    const copy = this.#current(owner);
    if (copy.newer === undefined) {
      throw new HostError(
        "no_newer_revision",
        "Studio does not know of a newer revision of this test case. Save again: if somebody else saved meanwhile, Studio says so and you can compare then.",
      );
    }
    const answer = await this.#call(copy.profile)(
      `testcases/${copy.testcase.id}/revisions/${copy.newer.id}/graph`,
      { headers: { accept: "application/json" } },
      ARCHIVE_TIMEOUT_MS,
    );
    return (await answerOf(answer, GRAPH, MAX_GRAPH_BYTES)) as RevisionGraph;
  }

  /** Turns the runs of the test case of a window on the server on or off. */
  async setExecution(owner: object, execution: ServerExecution): Promise<ExecutionSaved> {
    const copy = this.#current(owner);
    const saved = await changeExecution(this.#call(copy.profile), copy.testcase.id, execution);
    copy.testcase = { ...copy.testcase, execution: saved.execution };
    return saved;
  }

  /** One page of the runs of the test case of a window, the newest first. */
  async runs(owner: object, offset: number): Promise<ServerRunPage> {
    const copy = this.#current(owner);
    const answer = await this.#call(copy.profile)(
      `runs?testcase_id=${copy.testcase.id}&limit=${RUNS_PAGE}&offset=${offset}`,
    );
    const page = (await answerOf(answer, RUN_PAGE)) as {
      runs: Run[];
      next_offset?: number | null;
    };
    const next = page.next_offset ?? undefined;
    return { runs: page.runs.map(runOf), ...(next === undefined ? {} : { nextOffset: next }) };
  }

  /**
   * Downloads a run of the server of the window's test case as one report file, in a folder of its
   * own, and gives its path; the file of the run opened before goes. The name that the server gives
   * the file is not used: the path is Studio's.
   */
  async openRun(owner: object, runId: string): Promise<string> {
    const copy = this.#current(owner);
    const answer = await this.#call(copy.profile)(
      `runs/${runId}/report`,
      { headers: { accept: REPORT_TYPE } },
      ARCHIVE_TIMEOUT_MS,
    );
    if (!answer.ok) throw await refusal(answer, RUN_SENTENCES);
    // Only a report: the runtime would take a test case file for the test case of the window.
    const media = answer.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (media !== REPORT_TYPE) {
      await answer.body?.cancel();
      throw notUnderstood();
    }
    const path = join(this.#folder, randomUUID(), "run.report.alyvix");
    try {
      await writeBody(answer, path, reportTooLarge);
    } catch (error) {
      await rm(dirname(path), { recursive: true, force: true });
      throw error;
    }
    await this.closeRun(owner);
    this.#reports.set(owner, path);
    return path;
  }

  /** Removes the report file of the run that a window opened last. */
  async closeRun(owner: object): Promise<void> {
    const path = this.#reports.get(owner);
    this.#reports.delete(owner);
    if (path !== undefined) await rm(dirname(path), { recursive: true, force: true });
  }

  /** The labels of the places where the tenant of the window's test case runs test cases. */
  async locations(owner: object): Promise<string[]> {
    const copy = this.#current(owner);
    const answer = await this.#call(copy.profile)("locations");
    return ((await answerOf(answer, LOCATIONS)) as { locations: string[] }).locations;
  }

  /**
   * Asks the server to run the head revision of the window's test case once, at `location` or at
   * any place; gives the id of the request.
   */
  async runOnce(owner: object, location: string | undefined): Promise<string> {
    const copy = this.#current(owner);
    const answer = await this.#call(copy.profile)(`testcases/${copy.testcase.id}/run-now`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      // The body is required: `{}` runs at any place.
      body: JSON.stringify(location === undefined ? {} : { location }),
    });
    return ((await answerOf(answer, RUN_REQUESTED)) as { request_id: string }).request_id;
  }

  /** Where a run that a window asked for with `runOnce` is. */
  async runRequest(owner: object, requestId: string): Promise<ServerRunRequest> {
    const copy = this.#current(owner);
    const answer = await this.#call(copy.profile)(
      `run-requests/${requestId}`,
      { headers: { accept: "application/json" } },
      REQUEST_STATE_TIMEOUT_MS,
    );
    return requestOf((await answerOf(answer, REQUEST_STATUS)) as RequestStatus);
  }

  /** Ends the lease of the test case of a window, and removes its copies and its run report. */
  async close(owner: object): Promise<void> {
    const copy = this.#copies.get(owner);
    this.#copies.delete(owner);
    const drafts = [...(this.#drafts.get(owner) ?? [])];
    this.#drafts.delete(owner);
    await Promise.all([
      ...drafts.map((path) => rm(dirname(path), { recursive: true, force: true })),
      this.closeRun(owner),
    ]);
    if (copy !== undefined) await this.#end(copy, false);
  }

  /** Whether a window has a test case of a server open, a file prepared for one, or a run report. */
  get inUse(): boolean {
    return this.#copies.size > 0 || this.#drafts.size > 0 || this.#reports.size > 0;
  }

  /**
   * Ends the leases and removes the copies of every window, for the application that quits. The
   * servers are waited for `timeoutMs` at most: a lease that is not given back ends by itself.
   */
  async closeAll(timeoutMs: number): Promise<void> {
    const owners = new Set([
      ...this.#copies.keys(),
      ...this.#drafts.keys(),
      ...this.#reports.keys(),
    ]);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all([...owners].map((owner) => this.close(owner))),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The new copy of a window takes the place of the one before, whose lease ends. */
  async #replace(owner: object, copy: Copy): Promise<ServerCopy> {
    const before = this.#copies.get(owner);
    this.#copies.set(owner, copy);
    if (before !== undefined) await this.#end(before, before.clientId === copy.clientId);
    return shown(copy);
  }

  async #end(copy: Copy, keepLease: boolean): Promise<void> {
    clearInterval(copy.renewal);
    if (copy.editing && !keepLease) {
      await releaseLease(this.#call(copy.profile), copy.testcase.id, copy.clientId).catch(logged);
    }
    await rm(dirname(copy.path), { recursive: true, force: true });
  }

  #renewal(call: TenantCall, testcaseId: string, clientId: string): NodeJS.Timeout {
    const timer = setInterval(() => {
      // A lease is advice: the revision check of a save is the guarantee.
      takeLease(call, testcaseId, this.#holder, clientId).catch(logged);
    }, LEASE_RENEWAL_MS);
    timer.unref();
    return timer;
  }

  #checkDraft(owner: object, path: string): void {
    if (this.#drafts.get(owner)?.has(path) !== true) {
      throw new HostError("not_allowed", "Studio sends to a server only files it prepared for it.");
    }
  }

  #current(owner: object): Copy {
    const copy = this.#copies.get(owner);
    if (copy === undefined) {
      throw new HostError(
        "not_on_server",
        "The open test case is not one of a server. Use Save to server to send it to one.",
      );
    }
    return copy;
  }

  #newPath(): string {
    return join(this.#folder, randomUUID(), "testcase.alyvix");
  }
}

/** Names one opening of a test case to the server, as the editor that holds its lease. */
function newClientId(): string {
  return `studio-${randomUUID()}`;
}

function logged(error: unknown): void {
  console.error("A request about the editing lease of a test case failed.", error);
}
