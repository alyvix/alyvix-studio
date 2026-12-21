// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  LEASE_RENEWAL_MS,
  listTestcases,
  MAX_ARCHIVE_BYTES,
  ServerCopies,
  type TenantCall,
} from "./server-testcases.js";

const HOLDER = "ada on lab-1";

interface StoredRevision {
  readonly id: string;
  readonly content_sha256: string;
  readonly created_by: string | null;
  readonly created_at: string;
  readonly archive: Uint8Array;
}

interface StoredTestcase {
  readonly id: string;
  name: string;
  readonly revisions: StoredRevision[];
  lease?: { holder: string; client_id: string };
}

interface Asked {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

const failure = (status: number, code: string, message: string): Response =>
  json(status, { code, message, request_id: "r1" });

function revision(archive: Uint8Array, by: string | null): StoredRevision {
  return {
    id: randomUUID(),
    content_sha256: createHash("sha256").update(archive).digest("hex"),
    created_by: by,
    created_at: new Date().toISOString(),
    archive,
  };
}

const info = (testcase: StoredTestcase): object => {
  const head = testcase.revisions.at(-1);
  return {
    id: testcase.id,
    name: testcase.name,
    head_revision_id: head?.id ?? null,
    created_at: "2026-12-01T10:00:00Z",
    head: head === undefined ? null : { ...head, archive: undefined },
    lease: testcase.lease ? { ...testcase.lease, expires_at: "2026-12-13T10:02:00Z" } : null,
  };
};

/**
 * The routes of the tenant of an Alyvix Server, as `ServerProfiles.callTenant` reaches them, with
 * the shapes of the answers of the real server. `pageSize` cuts the lists into small pages.
 */
function fakeServer(pageSize = 500): {
  readonly call: TenantCall;
  readonly testcases: StoredTestcase[];
  readonly schedules: Record<string, unknown>[];
  readonly runs: Record<string, unknown>[];
  /** The report file of each run, by its id. */
  readonly reports: Map<string, Buffer>;
  /** The requests of "run now", by their id, with the state the server says. */
  readonly requests: Map<string, Record<string, unknown>>;
  locations: string[];
  readonly asked: Asked[];
  viewer: boolean;
} {
  const state = {
    testcases: [] as StoredTestcase[],
    schedules: [] as Record<string, unknown>[],
    runs: [] as Record<string, unknown>[],
    reports: new Map<string, Buffer>(),
    requests: new Map<string, Record<string, unknown>>(),
    locations: [] as string[],
    asked: [] as Asked[],
    viewer: false,
    call: (async () => new Response()) as TenantCall,
  };
  const page = <Item>(items: Item[], query: URLSearchParams): [Item[], number | null] => {
    const offset = Number(query.get("offset") ?? 0);
    const limit = Math.min(Number(query.get("limit") ?? 100), pageSize);
    const next = offset + limit < items.length ? offset + limit : null;
    return [items.slice(offset, offset + limit), next];
  };
  state.call = async (path, init = {}) => {
    const url = new URL(path, "https://server.example.com/alpha/v1/ours/");
    const method = init.method ?? "GET";
    const headers = init.headers ?? {};
    const raw = init.body;
    const body =
      typeof raw === "string" ? (JSON.parse(raw) as unknown) : (raw as Uint8Array | undefined);
    state.asked.push({ method, path, headers, body });
    const parts = url.pathname.split("/").slice(4);
    const found = state.testcases.find((testcase) => testcase.id === parts[1]);
    const writer = (): Response | undefined =>
      state.viewer
        ? failure(
            403,
            "forbidden",
            "Your role on this server, or the tenants you belong to, do not allow this request. Ask the administrator of the server.",
          )
        : undefined;

    if (parts[0] === "testcases" && parts.length === 1 && method === "GET") {
      const sorted = [...state.testcases].sort((a, b) => a.name.localeCompare(b.name));
      const [items, next] = page(sorted, url.searchParams);
      return json(200, { testcases: items.map(info), next_offset: next });
    }
    if (parts[0] === "testcases" && parts.length === 1 && method === "POST") {
      const name = url.searchParams.get("name") ?? "";
      if (state.testcases.some((testcase) => testcase.name === name)) {
        return failure(409, "name_taken", "The tenant has another test case with this name.");
      }
      const created: StoredTestcase = {
        id: randomUUID(),
        name,
        revisions: [revision(body as Uint8Array, "ada")],
      };
      state.testcases.push(created);
      return json(201, info(created));
    }
    if (parts[0] === "testcases" && found === undefined) return failure(404, "not_found", "No.");
    if (found !== undefined && parts.length === 2 && method === "PATCH") {
      const refused = writer();
      if (refused !== undefined) return refused;
      const { name } = body as { name: string };
      if (state.testcases.some((testcase) => testcase.name === name && testcase !== found)) {
        return failure(409, "name_taken", "The tenant has another test case with this name.");
      }
      found.name = name;
      return json(200, { id: found.id, name, created_at: "2026-12-01T10:00:00Z" });
    }
    if (found !== undefined && parts.length === 2) return json(200, info(found));
    if (found !== undefined && parts[2] === "revisions" && parts[4] === "graph") {
      const stored = found.revisions.find((each) => each.id === parts[3]);
      return stored === undefined
        ? failure(404, "not_found", "No.")
        : json(200, {
            testcase: { archive: Buffer.from(stored.archive).toString() },
            layout: { version: 1 },
          });
    }
    if (found !== undefined && parts[2] === "revisions" && parts[4] === "archive") {
      const stored = found.revisions.find((each) => each.id === parts[3]);
      return stored === undefined
        ? failure(404, "not_found", "No.")
        : new Response(new Uint8Array(stored.archive), {
            headers: { "content-type": "application/vnd.alyvix.testcase+zip" },
          });
    }
    if (found !== undefined && parts[2] === "head" && method === "PUT") {
      const base = (headers["if-match"] ?? "").replaceAll('"', "");
      if (base !== found.revisions.at(-1)?.content_sha256) {
        return failure(412, "head_changed", "Someone else saved.");
      }
      const saved = revision(body as Uint8Array, "ada");
      found.revisions.push(saved);
      return json(200, { ...saved, archive: undefined, testcase_id: found.id });
    }
    if (found !== undefined && parts[2] === "lease" && method === "PUT") {
      const asking = body as { holder: string; client_id: string };
      const refused = writer();
      if (refused !== undefined) return refused;
      if (found.lease !== undefined && found.lease.client_id !== asking.client_id) {
        return failure(
          409,
          "lease_held",
          `The test case is being edited by ${found.lease.holder}.`,
        );
      }
      found.lease = asking;
      return json(200, { ...asking, expires_at: "2026-12-13T10:02:00Z" });
    }
    if (found !== undefined && parts[2] === "lease" && method === "DELETE") {
      if (found.lease?.client_id === url.searchParams.get("client_id")) delete found.lease;
      return new Response(null, { status: 204 });
    }
    if (found !== undefined && parts[2] === "run-now" && method === "POST") {
      const refused = writer();
      if (refused !== undefined) return refused;
      const { location } = body as { location?: string };
      if (location !== undefined && !state.locations.includes(location)) {
        return failure(422, "location_unknown", "The tenant has no place there.");
      }
      const requestId = randomUUID();
      state.requests.set(requestId, { state: "queued", run_id: null, reason: null });
      return json(202, { request_id: requestId });
    }
    if (parts[0] === "runs" && parts.length === 1) {
      const wanted = url.searchParams.get("testcase_id");
      const [items, next] = page(
        state.runs.filter((run) => run["testcase_id"] === wanted),
        url.searchParams,
      );
      return json(200, { runs: items, next_offset: next });
    }
    if (parts[0] === "runs" && parts[2] === "report") {
      const report = state.reports.get(parts[1] ?? "");
      return report === undefined
        ? failure(404, "not_found", "Nothing was found at this address for the tenant.")
        : new Response(new Uint8Array(report), {
            headers: {
              "content-type": "application/vnd.alyvix.report+zip",
              "content-disposition": 'attachment; filename="../../escape.report.alyvix"',
            },
          });
    }
    if (parts[0] === "locations") {
      const refused = writer();
      return refused ?? json(200, { locations: state.locations });
    }
    if (parts[0] === "run-requests") {
      const status = state.requests.get(parts[1] ?? "");
      return status === undefined
        ? failure(404, "request_unknown", "The server does not know this request.")
        : json(200, status);
    }
    if (parts[0] === "schedules") {
      const refused = writer();
      if (refused !== undefined) return refused;
      const warnings = [{ code: "location_unset", message: "The runs may go to any location." }];
      if (method === "GET" && parts.length === 2) {
        const found = state.schedules.find((each) => each["id"] === Number(parts[1]));
        return found === undefined
          ? failure(404, "not_found", "Nothing was found at this address for the tenant.")
          : json(200, { schedule: found, warnings });
      }
      if (method === "GET") {
        const [items, next] = page(state.schedules, url.searchParams);
        return json(200, { schedules: items, next_offset: next });
      }
      const fields = body as Record<string, unknown>;
      const id = method === "POST" ? state.schedules.length + 1 : Number(parts[1]);
      const schedule = { ...fields, id, last_run_at: null, next_run_at: null };
      if (method === "POST") state.schedules.push(schedule);
      else state.schedules[state.schedules.findIndex((each) => each["id"] === id)] = schedule;
      return json(method === "POST" ? 201 : 200, { schedule, warnings });
    }
    return failure(404, "not_found", "No route.");
  };
  return state;
}

/** A test case on the fake server, with one revision. */
function stored(
  server: ReturnType<typeof fakeServer>,
  name: string,
  archive = "v1",
): StoredTestcase {
  const testcase: StoredTestcase = {
    id: randomUUID(),
    name,
    revisions: [revision(Buffer.from(archive), "bob")],
  };
  server.testcases.push(testcase);
  return testcase;
}

function schedule(testcaseId: string, enabled: boolean, interval: number): Record<string, unknown> {
  return {
    id: 0,
    testcase_id: testcaseId,
    revision_id: null,
    interval_minutes: interval,
    timeperiod_id: 7,
    location: "rome",
    enabled,
    parameters: { city: "Rome" },
    last_run_at: null,
    next_run_at: null,
  };
}

let folder: string;
const owner = {};
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "studio-copies-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(folder, { recursive: true, force: true });
});

const copiesOf = (server: ReturnType<typeof fakeServer>): ServerCopies =>
  new ServerCopies(folder, () => server.call, HOLDER);

test("the list has the head, who edits and how often each test case runs, page after page", async () => {
  const server = fakeServer(2);
  const login = stored(server, "login");
  const search = stored(server, "search");
  stored(server, "checkout");
  login.lease = { holder: "Bob on lab-2", client_id: "studio-b" };
  server.schedules.push({ ...schedule(search.id, true, 10), id: 1 });

  const listed = await listTestcases(server.call);
  expect(listed.map(({ name }) => name)).toEqual(["checkout", "login", "search"]);
  expect(listed[1]).toEqual({
    id: login.id,
    name: "login",
    head: { id: login.revisions[0]?.id, savedBy: "bob", savedAt: login.revisions[0]?.created_at },
    editedBy: "Bob on lab-2",
    execution: { enabled: false, intervalMinutes: 5 },
  });
  expect(listed[2]?.execution).toEqual({ enabled: true, intervalMinutes: 10 });
  // One request for each page and one for the schedules: no test case is read alone.
  expect(server.asked.map(({ path }) => path.split("?")[0])).toEqual([
    "testcases",
    "testcases",
    "schedules",
  ]);

  // A viewer may not see the schedules (403): the list has no execution then.
  server.viewer = true;
  expect((await listTestcases(server.call)).map(({ execution }) => execution)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

test("a sign-in that ended and a role that does not allow the request are told apart", async () => {
  const answering =
    (status: number, code: string): TenantCall =>
    async () =>
      failure(status, code, "The server says why.");
  const signedOut = listTestcases(answering(401, "unauthorized"));
  await expect(signedOut).rejects.toMatchObject({
    code: "signed_out",
    message: expect.stringContaining("Sign in again in Settings, Servers") as unknown,
  });
  await expect(signedOut).rejects.not.toMatchObject({
    message: expect.stringContaining("role") as unknown,
  });
  const forbidden = listTestcases(answering(403, "forbidden"));
  await expect(forbidden).rejects.toMatchObject({
    code: "forbidden",
    message: expect.stringContaining("Ask the administrator of the server") as unknown,
  });
  await expect(forbidden).rejects.not.toMatchObject({
    message: expect.stringContaining("Sign in") as unknown,
  });
});

test("a list item in the old shape, without head and lease, is not taken", async () => {
  const old: TenantCall = async () =>
    json(200, { testcases: [{ id: randomUUID(), name: "login" }], next_offset: null });
  await expect(listTestcases(old)).rejects.toMatchObject({ code: "server_answer_invalid" });
});

test("a test case opened for edit takes the lease, keeps it while open, and gives it back", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const server = fakeServer();
  const login = stored(server, "login", "the file of login");
  const copies = copiesOf(server);

  const copy = await copies.open(owner, "Lab", login.id, true);
  expect(copy).toMatchObject({ profile: "Lab", editing: true, testcase: { name: "login" } });
  expect(await readFile(copy.path, "utf8")).toBe("the file of login");
  expect(login.lease?.holder).toBe(HOLDER);
  const clientId = login.lease?.client_id;
  expect(clientId).toMatch(/^studio-/);

  const leases = (): Asked[] =>
    server.asked.filter(({ method, path }) => method === "PUT" && path.endsWith("/lease"));
  vi.advanceTimersByTime(LEASE_RENEWAL_MS * 2);
  await vi.waitFor(() => expect(leases()).toHaveLength(3));
  expect(leases().every(({ body }) => (body as { client_id: string }).client_id === clientId)).toBe(
    true,
  );

  // Opened again for edit, after a conflict: the lease stays with the window, the copy is new.
  const again = await copies.open(owner, "Lab", login.id, true);
  expect(login.lease?.client_id).toBe(clientId);
  expect(again.path).not.toBe(copy.path);
  await expect(stat(copy.path)).rejects.toMatchObject({ code: "ENOENT" });

  await copies.close(owner);
  expect(login.lease).toBeUndefined();
  await expect(stat(dirname(again.path))).rejects.toMatchObject({ code: "ENOENT" });
  // No renewal after the close: the opening again took no new lease either.
  vi.advanceTimersByTime(LEASE_RENEWAL_MS * 2);
  expect(leases()).toHaveLength(3);
});

test("a lease held by another editor is said with its holder; read-only is opened, but not saved", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  login.lease = { holder: "Bob on lab-2", client_id: "studio-b" };
  const copies = copiesOf(server);

  await expect(copies.open(owner, "Lab", login.id, true)).rejects.toMatchObject({
    code: "lease_held",
    message: expect.stringContaining("Bob on lab-2") as unknown,
  });
  // Nothing was downloaded for the refused opening.
  expect(server.asked.some(({ path }) => path.endsWith("/archive"))).toBe(false);

  const copy = await copies.open(owner, "Lab", login.id, false);
  expect(copy).toMatchObject({ editing: false, testcase: { editedBy: "Bob on lab-2" } });
  await expect(copies.save(owner, false)).rejects.toMatchObject({
    code: "read_only",
    message: expect.stringContaining("Bob on lab-2") as unknown,
  });
  await copies.close(owner);
  // The lease of the other editor stays.
  expect(login.lease?.client_id).toBe("studio-b");
});

test("a save is based on the revision of the copy; a newer one is a conflict that names who saved it", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const copies = copiesOf(server);
  const copy = await copies.open(owner, "Lab", login.id, true);

  await writeFile(copy.path, "my change");
  const saved = await copies.save(owner, false);
  const put = server.asked.findLast(({ path }) => path.endsWith("/head"));
  expect(put?.headers["if-match"]).toBe(`"${login.revisions[0]?.content_sha256 ?? ""}"`);
  expect(saved.testcase.head?.id).toBe(login.revisions[1]?.id);

  // Bob saves on the server meanwhile.
  login.revisions.push(revision(Buffer.from("bob's change"), "bob"));
  await writeFile(copy.path, "my second change");
  await expect(copies.save(owner, false)).rejects.toMatchObject({
    code: "head_changed",
    data: { savedBy: "bob", savedAt: login.revisions[2]?.created_at },
  });
  expect(login.revisions).toHaveLength(3);

  // Mine on top of his: the save is based on the head that the conflict found.
  const onTop = await copies.save(owner, true);
  expect(login.revisions).toHaveLength(4);
  expect(Buffer.from(login.revisions[3]?.archive ?? []).toString()).toBe("my second change");
  expect(onTop.testcase.head?.id).toBe(login.revisions[3]?.id);
  await copies.close(owner);
});

test("a new test case is created only from a file that was prepared for it, under its name", async () => {
  const server = fakeServer();
  stored(server, "login");
  const copies = copiesOf(server);
  const elsewhere = join(folder, "elsewhere.alyvix");
  await writeFile(elsewhere, "x");
  await expect(copies.create(owner, "Lab", "search", elsewhere)).rejects.toMatchObject({
    code: "not_allowed",
  });

  const path = await copies.newCopy(owner);
  await writeFile(path, "the file of search");
  await expect(copies.create(owner, "Lab", "login", path)).rejects.toMatchObject({
    code: "name_taken",
    message: "The tenant has another test case with this name.",
  });
  const created = await copies.create(owner, "Lab", "search & more", path);
  expect(server.asked.findLast(({ method }) => method === "POST")?.path).toBe(
    "testcases?name=search%20%26%20more",
  );
  expect(created).toMatchObject({ editing: true, path, testcase: { name: "search & more" } });
  expect(server.testcases.find(({ id }) => id === created.testcase.id)?.lease?.holder).toBe(HOLDER);
  await copies.close(owner);
});

test("a file saved as a revision of the test case it has the identity of: on the head shown, with the lease, renamed or not", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  stored(server, "search");
  const copies = copiesOf(server);
  const shownHead = login.revisions[0]?.id ?? "";

  const first = await copies.newCopy(owner);
  await writeFile(first, "mine");
  // The name of another test case is refused, and nothing is saved.
  await expect(
    copies.saveAsRevision(owner, "Lab", login.id, shownHead, first, "search"),
  ).rejects.toMatchObject({ code: "name_taken" });
  expect(login.revisions).toHaveLength(1);
  expect(login.lease).toBeUndefined();

  // Somebody else edits it: nothing changes, and the error says who.
  login.lease = { holder: "Bob on lab-2", client_id: "studio-b" };
  await expect(
    copies.saveAsRevision(owner, "Lab", login.id, shownHead, first, "login new"),
  ).rejects.toMatchObject({
    code: "lease_held",
    message: expect.stringContaining("Bob on lab-2") as unknown,
  });
  expect(login.name).toBe("login");
  delete login.lease;

  // A head that is not the one the user was shown is a conflict that says who saved it.
  login.revisions.push(revision(Buffer.from("bob's"), "bob"));
  await expect(
    copies.saveAsRevision(owner, "Lab", login.id, shownHead, first, undefined),
  ).rejects.toMatchObject({ code: "head_changed", data: { savedBy: "bob" } });
  expect(login.lease).toBeUndefined();

  // Renamed, on top of the head shown, with the lease of this window.
  const newest = login.revisions[1];
  const renamed = await copies.saveAsRevision(
    owner,
    "Lab",
    login.id,
    newest?.id ?? "",
    first,
    "login new",
  );
  expect(renamed).toMatchObject({
    editing: true,
    path: first,
    testcase: { id: login.id, name: "login new", head: { id: login.revisions[2]?.id } },
  });
  expect(renamed.testcase.editedBy).toBeUndefined();
  expect(login.name).toBe("login new");
  expect(Buffer.from(login.revisions[2]?.archive ?? []).toString()).toBe("mine");
  const put = server.asked.findLast(({ path }) => path.endsWith("/head"));
  expect(put?.headers["if-match"]).toBe(`"${newest?.content_sha256 ?? ""}"`);
  expect(server.testcases.find(({ id }) => id === login.id)?.lease?.holder).toBe(HOLDER);
  // The next save of the window is a revision on top of the one it saved.
  await writeFile(first, "mine again");
  await copies.save(owner, false);
  expect(login.revisions).toHaveLength(4);
  await copies.close(owner);
  expect(login.lease).toBeUndefined();

  // Keeping the name of the server: no rename.
  const second = await copies.newCopy(owner);
  await writeFile(second, "kept");
  const kept = await copies.saveAsRevision(
    owner,
    "Lab",
    login.id,
    login.revisions[3]?.id ?? "",
    second,
    undefined,
  );
  expect(kept.testcase.name).toBe("login new");
  // The refused name and the rename asked; keeping the name asks no more.
  expect(server.asked.filter(({ method }) => method === "PATCH")).toHaveLength(2);

  // Only a file that was prepared for the server is sent.
  await expect(
    copies.saveAsRevision(owner, "Lab", login.id, login.revisions[4]?.id ?? "", first, undefined),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await copies.close(owner);
});

test("the graph of the newer revision of a conflict is read for the compare", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const copies = copiesOf(server);
  await copies.open(owner, "Lab", login.id, true);
  await expect(copies.newerGraph(owner)).rejects.toMatchObject({ code: "no_newer_revision" });

  login.revisions.push(revision(Buffer.from("bob's"), "bob"));
  await expect(copies.save(owner, false)).rejects.toMatchObject({ code: "head_changed" });
  expect(await copies.newerGraph(owner)).toEqual({
    testcase: { archive: "bob's" },
    layout: { version: 1 },
  });
  await copies.close(owner);
});

test("the execution changes the oldest schedule and keeps its other fields, or makes one", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const search = stored(server, "search");
  server.schedules.push({ ...schedule(login.id, true, 15), id: 1 });
  const copies = copiesOf(server);

  await copies.open(owner, "Lab", login.id, true);
  const off = await copies.setExecution(owner, { enabled: false, intervalMinutes: 15 });
  expect(off).toEqual({
    execution: { enabled: false, intervalMinutes: 15 },
    warnings: ["The runs may go to any location."],
  });
  expect(server.schedules[0]).toMatchObject({
    enabled: false,
    timeperiod_id: 7,
    location: "rome",
    parameters: { city: "Rome" },
  });

  await copies.open(owner, "Lab", search.id, true);
  // Turned off without a schedule: nothing to change.
  await copies.setExecution(owner, { enabled: false, intervalMinutes: 5 });
  expect(server.schedules).toHaveLength(1);
  await copies.setExecution(owner, { enabled: true, intervalMinutes: 5 });
  expect(server.schedules[1]).toMatchObject({
    testcase_id: search.id,
    revision_id: null,
    enabled: true,
    interval_minutes: 5,
  });
  await copies.close(owner);
});

test("a save of a test case with an enabled schedule reads the schedule, for the warnings about its runs", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const search = stored(server, "search");
  const kept = { ...schedule(login.id, true, 15), id: 1 };
  server.schedules.push(kept, { ...schedule(search.id, false, 5), id: 2 });
  const copies = copiesOf(server);

  // A new revision: the schedule is read, and nothing of it is sent back.
  const copy = await copies.open(owner, "Lab", login.id, true);
  await writeFile(copy.path, "firefox now");
  server.asked.length = 0;
  const saved = await copies.save(owner, false);
  expect(saved.runCheck).toEqual({ warnings: ["The runs may go to any location."] });
  const sent = server.asked.filter(({ method }) => method === "PUT").map(({ path }) => path);
  expect(sent).toEqual([`testcases/${login.id}/head`]);
  expect(server.asked.filter(({ path }) => path === "schedules/1")).toEqual([
    expect.objectContaining({ method: "GET" }),
  ]);
  expect(server.schedules[0]).toEqual(kept);

  // Saved as a revision with a file of this computer: the same.
  await copies.close(owner);
  const path = await copies.newCopy(owner);
  await writeFile(path, "from a file");
  const head = login.revisions.at(-1)?.id ?? "";
  const revision = await copies.saveAsRevision(owner, "Lab", login.id, head, path, undefined);
  expect(revision.runCheck).toEqual({ warnings: ["The runs may go to any location."] });

  // A schedule that is turned off runs nothing: the server is not asked.
  const other = await copies.open(owner, "Lab", search.id, true);
  await writeFile(other.path, "no runs");
  server.asked.length = 0;
  expect((await copies.save(owner, false)).runCheck).toBeUndefined();
  expect(server.asked.filter(({ path }) => path.startsWith("schedules/"))).toEqual([]);

  await copies.close(owner);

  // The save is done even when the server cannot be asked: the answer says why.
  const busy = new ServerCopies(
    folder,
    () => async (route, init) =>
      route.startsWith("schedules/")
        ? failure(503, "busy", "The server is busy. Try again in a minute.")
        : server.call(route, init),
    HOLDER,
  );
  const again = await busy.open(owner, "Lab", login.id, true);
  await writeFile(again.path, "while busy");
  const revisions = login.revisions.length;
  expect((await busy.save(owner, false)).runCheck).toEqual({
    reason: "The server is busy. Try again in a minute.",
  });
  expect(login.revisions).toHaveLength(revisions + 1);
  await busy.close(owner);

  // A schedule that somebody deleted meanwhile is left out: it is not a failure.
  server.schedules.push({ ...schedule(login.id, true, 30), id: 3 });
  const deleted = new ServerCopies(
    folder,
    () => async (route, init) =>
      route === "schedules/3"
        ? failure(404, "not_found", "Nothing was found at this address for the tenant.")
        : server.call(route, init),
    HOLDER,
  );
  const last = await deleted.open(owner, "Lab", login.id, true);
  await writeFile(last.path, "after a delete");
  expect((await deleted.save(owner, false)).runCheck).toEqual({
    warnings: ["The runs may go to any location."],
  });
  await deleted.close(owner);
});

test("the application that quits gives every lease back, and does not wait long for a server", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const cart = stored(server, "cart");
  const copies = copiesOf(server);
  expect(copies.inUse).toBe(false);
  await copies.open(owner, "Lab", login.id, true);
  await copies.open({}, "Lab", cart.id, true);
  expect(copies.inUse).toBe(true);

  await copies.closeAll(5000);
  expect(login.lease).toBeUndefined();
  expect(cart.lease).toBeUndefined();
  expect(await readdir(folder)).toEqual([]);
  expect(copies.inUse).toBe(false);

  // A server that does not answer holds the application for the given time only.
  const silent = new ServerCopies(
    folder,
    () => (path, init) =>
      init?.method === "DELETE" ? new Promise<Response>(() => undefined) : server.call(path, init),
    HOLDER,
  );
  await silent.open(owner, "Lab", login.id, true);
  const began = Date.now();
  await silent.closeAll(50);
  expect(Date.now() - began).toBeLessThan(2000);
});

test("an opening that fails after the download leaves no lease and no copy behind", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const copies = new ServerCopies(
    folder,
    () => async (path, init) =>
      path.startsWith("schedules")
        ? failure(500, "internal", "The server failed.")
        : server.call(path, init),
    HOLDER,
  );
  await expect(copies.open(owner, "Lab", login.id, true)).rejects.toMatchObject({
    code: "server_failed",
  });
  expect(login.lease).toBeUndefined();
  expect(await readdir(folder)).toEqual([]);
});

test("a file larger than a server takes is refused, and leaves nothing behind", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const copies = new ServerCopies(
    folder,
    () => async (path, init) =>
      path.endsWith("/archive")
        ? new Response("x", { headers: { "content-length": String(MAX_ARCHIVE_BYTES + 1) } })
        : server.call(path, init),
    HOLDER,
  );
  await expect(copies.open(owner, "Lab", login.id, true)).rejects.toMatchObject({
    code: "too_large",
  });
  // The lease taken for the opening is given back.
  expect(login.lease).toBeUndefined();
  expect(await readdir(folder)).toEqual([]);
});

/** A run of the list of the server, as the real one gives it. */
function storedRun(
  testcaseId: string,
  minute: number,
  extra: object = {},
): Record<string, unknown> {
  return {
    id: randomUUID(),
    testcase_id: testcaseId,
    revision_id: randomUUID(),
    schedule_id: 1,
    trigger: "schedule",
    server_id: "server-1",
    hostname: "monitor01",
    runner_id: null,
    location: null,
    runner_identity: null,
    started_at: `2026-12-13T10:${String(minute).padStart(2, "0")}:00Z`,
    utc_offset_minutes: 60,
    duration_us: 2_500_000,
    exit: "ok",
    state: 0,
    error_code: null,
    error_message: null,
    arguments: {},
    runtime_version: "0.1.0",
    ...extra,
  };
}

test("the runs of the open test case are read page after page, the newest first, with how each ended", async () => {
  const server = fakeServer(2);
  const login = stored(server, "login");
  const search = stored(server, "search");
  server.runs.push(
    storedRun(login.id, 30, { trigger: "manual" }),
    storedRun(search.id, 29),
    // A run that could not start: the server has no report of it.
    storedRun(login.id, 20, {
      exit: "failed",
      error_code: "not_started",
      error_message: "No runner could take the run.",
      runtime_version: null,
    }),
    storedRun(login.id, 10),
  );
  const copies = copiesOf(server);
  await expect(copies.runs(owner, 0)).rejects.toMatchObject({ code: "not_on_server" });
  await copies.open(owner, "Lab", login.id, false);

  const first = await copies.runs(owner, 0);
  expect(first).toEqual({
    runs: [
      {
        id: server.runs[0]?.["id"],
        startedAt: "2026-12-13T10:30:00Z",
        durationUs: 2_500_000,
        exit: "ok",
        trigger: "manual",
        hasReport: true,
      },
      {
        id: server.runs[2]?.["id"],
        startedAt: "2026-12-13T10:20:00Z",
        durationUs: 2_500_000,
        exit: "failed",
        trigger: "schedule",
        error: "No runner could take the run.",
        hasReport: false,
      },
    ],
    nextOffset: 2,
  });
  const second = await copies.runs(owner, first.nextOffset ?? 0);
  expect(second.runs.map(({ startedAt }) => startedAt)).toEqual(["2026-12-13T10:10:00Z"]);
  expect(second.nextOffset).toBeUndefined();
  // Only the runs of this test case are asked for.
  expect(
    server.asked.filter(({ path }) => path.startsWith("runs")).map(({ path }) => path),
  ).toEqual([
    `runs?testcase_id=${login.id}&limit=50&offset=0`,
    `runs?testcase_id=${login.id}&limit=50&offset=2`,
  ]);
  await copies.close(owner);
});

test("a run opens as a report file of Studio, which goes with the next run, its closing and the window", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const first = randomUUID();
  const second = randomUUID();
  server.reports.set(first, Buffer.from("the first report"));
  server.reports.set(second, Buffer.from("the second report"));
  const copies = copiesOf(server);
  await copies.open(owner, "Lab", login.id, false);

  const path = await copies.openRun(owner, first);
  expect(await readFile(path, "utf8")).toBe("the first report");
  // The name the server gives is not a path of Studio.
  expect(dirname(dirname(path))).toBe(folder);
  expect(path.endsWith("run.report.alyvix")).toBe(true);
  expect(server.asked.at(-1)?.headers["accept"]).toBe("application/vnd.alyvix.report+zip");
  expect(copies.inUse).toBe(true);

  const next = await copies.openRun(owner, second);
  expect(await readFile(next, "utf8")).toBe("the second report");
  await expect(stat(dirname(path))).rejects.toMatchObject({ code: "ENOENT" });

  await copies.closeRun(owner);
  await expect(stat(dirname(next))).rejects.toMatchObject({ code: "ENOENT" });

  const third = await copies.openRun(owner, first);
  await copies.close(owner);
  await expect(stat(dirname(third))).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readdir(folder)).toEqual([]);
  expect(copies.inUse).toBe(false);
});

test("each refusal of a report file says what happened and what to do, and leaves no file", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  const answers = new Map<string, Response>();
  const copies = new ServerCopies(
    folder,
    () => async (path, init) => {
      const answer = [...answers].find(([run]) => path.startsWith(`runs/${run}/`))?.[1];
      return answer ?? server.call(path, init);
    },
    HOLDER,
  );
  await copies.open(owner, "Lab", login.id, false);
  const refused = async (answer: Response): Promise<unknown> => {
    const run = randomUUID();
    answers.set(run, answer);
    return copies.openRun(owner, run);
  };

  await expect(copies.openRun(owner, randomUUID())).rejects.toMatchObject({
    code: "not_found",
    message: expect.stringContaining("Read the list of the runs again") as unknown,
  });
  await expect(
    refused(failure(409, "report_missing", "This run ended before the runtime wrote a report.")),
  ).rejects.toMatchObject({
    code: "report_missing",
    message: "This run ended before the runtime wrote a report.",
  });
  await expect(
    refused(failure(409, "report_too_large", "Its parts can be read one by one.")),
  ).rejects.toMatchObject({
    code: "report_too_large",
    message: expect.stringContaining("Studio cannot open it") as unknown,
  });
  await expect(
    refused(failure(503, "report_timeout", "Try again in a few minutes.")),
  ).rejects.toMatchObject({ code: "report_timeout", message: "Try again in a few minutes." });
  await expect(refused(failure(401, "unauthorized", "Sign in again."))).rejects.toMatchObject({
    code: "signed_out",
  });
  await expect(
    refused(failure(500, "internal_error", "Give the request id to support.")),
  ).rejects.toMatchObject({ code: "server_failed" });
  await expect(
    refused(
      new Response("x", { headers: { "content-type": "application/vnd.alyvix.testcase+zip" } }),
    ),
  ).rejects.toMatchObject({ code: "server_answer_invalid" });
  await expect(
    refused(
      new Response("x", {
        headers: {
          "content-type": "application/vnd.alyvix.report+zip",
          "content-length": String(MAX_ARCHIVE_BYTES + 1),
        },
      }),
    ),
  ).rejects.toMatchObject({ code: "report_too_large" });
  // Only the copy of the test case is in the folder of Studio.
  expect(await readdir(folder)).toHaveLength(1);
  await copies.close(owner);
});

test("run once sends the place chosen, or none, and says where the request is", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  server.locations = ["local", "rome"];
  const copies = copiesOf(server);
  await copies.open(owner, "Lab", login.id, true);
  expect(await copies.locations(owner)).toEqual(["local", "rome"]);

  const anywhere = await copies.runOnce(owner, undefined);
  const posted = server.asked.findLast(({ method }) => method === "POST");
  expect(posted).toMatchObject({ path: `testcases/${login.id}/run-now`, body: {} });
  expect(posted?.headers["content-type"]).toBe("application/json");
  expect(await copies.runRequest(owner, anywhere)).toEqual({ state: "queued" });

  const inRome = await copies.runOnce(owner, "rome");
  expect(server.asked.findLast(({ method }) => method === "POST")?.body).toEqual({
    location: "rome",
  });
  const run = randomUUID();
  server.requests.set(inRome, { state: "not_started", run_id: run, reason: "No place at rome." });
  expect(await copies.runRequest(owner, inRome)).toEqual({
    state: "not_started",
    runId: run,
    reason: "No place at rome.",
  });
  server.requests.set(inRome, { state: "finished", run_id: run, reason: null });
  expect(await copies.runRequest(owner, inRome)).toEqual({ state: "finished", runId: run });

  // The refusals of the server, with its words; a forgotten request says where to look.
  await expect(copies.runOnce(owner, "oslo")).rejects.toMatchObject({
    code: "location_unknown",
    message: "The tenant has no place there.",
  });
  await expect(copies.runRequest(owner, randomUUID())).rejects.toMatchObject({
    code: "request_unknown",
    message: "The server does not know this request.",
  });
  // A role that may only read: the sentence says which role running needs.
  server.viewer = true;
  for (const asked of [copies.locations(owner), copies.runOnce(owner, undefined)]) {
    await expect(asked).rejects.toMatchObject({
      code: "forbidden",
      message: expect.stringContaining("running them once") as unknown,
    });
  }
  await copies.close(owner);
});

test("a full queue and a test case that cannot run are said with the words of the server", async () => {
  const server = fakeServer();
  const login = stored(server, "login");
  let answer: Response = failure(503, "queue_full", "Too many runs wait already.");
  const copies = new ServerCopies(
    folder,
    () => async (path, init) => (path.endsWith("/run-now") ? answer : server.call(path, init)),
    HOLDER,
  );
  await copies.open(owner, "Lab", login.id, true);
  await expect(copies.runOnce(owner, undefined)).rejects.toMatchObject({
    code: "queue_full",
    message: "Too many runs wait already.",
  });
  answer = failure(409, "testcase_unavailable", "Save it to the server first.");
  await expect(copies.runOnce(owner, undefined)).rejects.toMatchObject({
    code: "testcase_unavailable",
    message: "Save it to the server first.",
  });
  answer = json(202, { request_id: "not an id" });
  await expect(copies.runOnce(owner, undefined)).rejects.toMatchObject({
    code: "server_answer_invalid",
  });
  await copies.close(owner);
});
