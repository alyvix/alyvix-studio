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
  readonly asked: Asked[];
  viewer: boolean;
} {
  const state = {
    testcases: [] as StoredTestcase[],
    schedules: [] as Record<string, unknown>[],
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
    if (parts[0] === "schedules") {
      const refused = writer();
      if (refused !== undefined) return refused;
      if (method === "GET") {
        const [items, next] = page(state.schedules, url.searchParams);
        return json(200, { schedules: items, next_offset: next });
      }
      const fields = body as Record<string, unknown>;
      const id = method === "POST" ? state.schedules.length + 1 : Number(parts[1]);
      const schedule = { ...fields, id, last_run_at: null, next_run_at: null };
      if (method === "POST") state.schedules.push(schedule);
      else state.schedules[state.schedules.findIndex((each) => each["id"] === id)] = schedule;
      return json(method === "POST" ? 201 : 200, {
        schedule,
        warnings: [{ code: "location_unset", message: "The runs may go to any location." }],
      });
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
