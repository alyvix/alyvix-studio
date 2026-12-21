// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The Alyvix Server of the guide, on this computer: the routes of the test cases, their leases,
// schedules and runs that the pictures need, in the shapes of the real server, without its
// database. The test cases of other people that it lists are made for the guide.

import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:https";
import { inflateRawSync } from "node:zlib";
import type { Certificate } from "../certificate.js";

/** The address of the server in the pictures; the start of Studio maps it to this computer. */
export const GUIDE_SERVER = "https://alyvix.example";
/** The personal access token of the guide: the shape of a real one, valid nowhere else. */
export const GUIDE_TOKEN = `axp_${"5e".repeat(32)}`;
const TENANT = "shop-team";
/** Who saves from Studio, as the real server takes it from the token. */
const USER = "alex";

/** What the real server says of a test case set to Firefox when no runner has it. */
const NO_FIREFOX =
  'No runner of the tenant has the browser Firefox. An administrator can add it to a runner (the container image is built with the browsers of BROWSERS, for example "chromium firefox"), or the test case can use another browser: its settings, Browser engine.';

interface Revision {
  readonly id: string;
  readonly content_sha256: string;
  readonly created_by: string;
  readonly created_at: string;
  readonly bytes: Buffer;
}
interface Testcase {
  readonly id: string;
  readonly name: string;
  readonly created_at: string;
  readonly revisions: Revision[];
  lease: { holder: string; client_id: string; expires_at: string } | null;
}
interface Run {
  readonly id: string;
  readonly testcase_id: string;
  readonly started_at: string;
  readonly exit: "ok" | "warning" | "critical" | "failed";
  readonly trigger: "schedule" | "manual" | "upload";
  readonly duration_us: number;
}

export interface GuideServer {
  /** Gives a test case of the server the runs of a few days, as its schedule made them. */
  addRuns(name: string): void;
  close(): void;
}

/** An entry of a zip archive, stored or deflated, by its name. */
function zipEntry(zip: Buffer, name: string): Buffer | undefined {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1) return undefined;
  let at = zip.readUInt32LE(end + 16);
  for (let index = 0; index < zip.readUInt16LE(end + 10); index += 1) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data;
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return undefined;
}

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

/**
 * The port of this computer where the server of the guide listens. It is not 443, which needs
 * the rights of an administrator on Linux: the browser engine of Studio maps the address of the
 * guide to it.
 */
export const GUIDE_PORT = 8443;

/** Serves the server of the guide on GUIDE_PORT of this computer, with the certificate given. */
export async function startGuideServer(
  certificate: Certificate,
  reportFile: string,
): Promise<GuideServer> {
  const report = await readFile(reportFile);
  const testcases: Testcase[] = [];
  const schedules: { id: number; testcase_id: string; [field: string]: unknown }[] = [];
  const runs: Run[] = [];
  /** The requests of Run once, each with the answers it still has to give. */
  const requests = new Map<string, object[]>();

  function revision(bytes: Buffer, by: string, at = new Date().toISOString()): Revision {
    const sha = createHash("sha256").update(bytes).digest("hex");
    return { id: randomUUID(), content_sha256: sha, created_by: by, created_at: at, bytes };
  }
  function addTestcase(name: string, by: string, at: string): Testcase {
    const testcase: Testcase = {
      id: randomUUID(),
      name,
      created_at: at,
      revisions: [revision(Buffer.from(name), by, at)],
      lease: null,
    };
    testcases.push(testcase);
    return testcase;
  }
  const info = (testcase: Testcase): object => {
    const head = testcase.revisions.at(-1);
    return {
      id: testcase.id,
      name: testcase.name,
      head_revision_id: head?.id ?? null,
      created_at: testcase.created_at,
      head:
        head === undefined
          ? null
          : {
              id: head.id,
              content_sha256: head.content_sha256,
              created_by: head.created_by,
              created_at: head.created_at,
            },
      lease: testcase.lease,
    };
  };
  function addRun(testcase: Testcase, fields: Partial<Run>): Run {
    const made: Run = {
      id: randomUUID(),
      testcase_id: testcase.id,
      started_at: new Date().toISOString(),
      exit: "ok",
      trigger: "schedule",
      duration_us: 8_400_000,
      ...fields,
    };
    runs.unshift(made);
    return made;
  }
  /** A schedule warns when the head of its test case runs in a browser that no runner has. */
  function warnings(testcaseId: string): { message: string }[] {
    const head = testcases.find((each) => each.id === testcaseId)?.revisions.at(-1);
    const logic = head === undefined ? undefined : zipEntry(head.bytes, "testcase.json");
    const engine = (
      JSON.parse(logic?.toString() ?? "{}") as {
        settings?: { browser?: { engine?: string } };
      }
    ).settings?.browser?.engine;
    return engine === "firefox" ? [{ message: NO_FIREFOX }] : [];
  }

  addTestcase("checkout", "ada", hoursAgo(26)).lease = {
    holder: "ada on laptop-3",
    client_id: "studio-of-ada",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const login = addTestcase("login", "ben", hoursAgo(72));
  schedules.push({
    id: 1,
    testcase_id: login.id,
    revision_id: null,
    interval_minutes: 10,
    timeperiod_id: null,
    location: null,
    enabled: true,
    parameters: {},
  });

  const server = createServer(
    { key: certificate.key, cert: certificate.certificate },
    (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        const url = new URL(request.url ?? "/", GUIDE_SERVER);
        const method = request.method ?? "GET";
        const json = (code: number, value: object): void => {
          response
            .writeHead(code, { "content-type": "application/json" })
            .end(JSON.stringify(value));
        };
        const refuse = (code: number, error: string, message: string): void => {
          json(code, { code: error, message, request_id: randomUUID() });
        };
        if (request.headers.authorization !== `Bearer ${GUIDE_TOKEN}`) {
          refuse(401, "unauthorized", "The token is missing, not valid or expired. Sign in again.");
          return;
        }
        const [tenant, collection, id, part] = url.pathname.split("/").slice(3);
        const testcase = testcases.find((each) => each.id === id);
        if (tenant !== TENANT) {
          refuse(404, "not_found", "Nothing was found at this address for the tenant.");
        } else if (collection === "runs" && id === undefined) {
          const listed = runs.filter(
            (each) => each.testcase_id === url.searchParams.get("testcase_id"),
          );
          json(200, {
            runs: listed.map((each) => ({
              ...each,
              error_message: null,
              runtime_version: "0.1.0",
              revision_id: randomUUID(),
            })),
            next_offset: null,
          });
        } else if (collection === "runs" && part === "report") {
          response
            .writeHead(200, {
              "content-type": "application/vnd.alyvix.report+zip",
              "content-disposition": 'attachment; filename="shop.report.alyvix"',
            })
            .end(report);
        } else if (collection === "locations") {
          json(200, { locations: ["local"] });
        } else if (collection === "run-requests") {
          const answers = requests.get(id ?? "") ?? [];
          json(200, answers.length > 1 ? (answers.shift() ?? {}) : (answers[0] ?? {}));
        } else if (testcase !== undefined && part === "run-now") {
          const requestId = randomUUID();
          const made = addRun(testcase, { trigger: "manual" });
          runs.shift();
          requests.set(requestId, [
            { state: "queued", run_id: null, reason: null },
            { state: "running", run_id: null, reason: null },
            { state: "finished", run_id: made.id, reason: null },
          ]);
          // The run is in the list once it is stored.
          setTimeout(() => runs.unshift(made), 5000);
          json(202, { request_id: requestId });
        } else if (collection === "schedules" && method === "GET" && id !== undefined) {
          const found = schedules.find((each) => String(each.id) === id);
          if (found === undefined) refuse(404, "not_found", "Nothing was found at this address.");
          else json(200, { schedule: found, warnings: warnings(found.testcase_id) });
        } else if (collection === "schedules" && method === "GET") {
          json(200, { schedules, next_offset: null });
        } else if (collection === "schedules") {
          const fields = JSON.parse(body.toString("utf8")) as { testcase_id: string };
          const index = schedules.findIndex((each) => String(each.id) === id);
          const schedule = { ...fields, id: index === -1 ? schedules.length + 1 : Number(id) };
          if (index === -1) schedules.push(schedule);
          else schedules[index] = schedule;
          json(index === -1 ? 201 : 200, { schedule, warnings: warnings(fields.testcase_id) });
        } else if (collection !== "testcases") {
          refuse(404, "not_found", "Nothing was found at this address for the tenant.");
        } else if (id === undefined && method === "GET") {
          json(200, { testcases: testcases.map(info), next_offset: null });
        } else if (id === undefined && method === "POST") {
          const made: Testcase = {
            id: randomUUID(),
            name: url.searchParams.get("name") ?? "",
            created_at: new Date().toISOString(),
            revisions: [revision(body, USER)],
            lease: null,
          };
          testcases.push(made);
          json(201, info(made));
        } else if (testcase === undefined) {
          refuse(404, "not_found", "Nothing was found at this address for the tenant.");
        } else if (part === undefined) {
          json(200, info(testcase));
        } else if (part === "head") {
          const saved = revision(body, USER);
          testcase.revisions.push(saved);
          json(200, {
            id: saved.id,
            content_sha256: saved.content_sha256,
            created_by: saved.created_by,
            created_at: saved.created_at,
          });
        } else if (part === "lease" && method === "PUT") {
          const { holder, client_id } = JSON.parse(body.toString("utf8")) as {
            holder: string;
            client_id: string;
          };
          testcase.lease = {
            holder,
            client_id,
            expires_at: new Date(Date.now() + 120_000).toISOString(),
          };
          json(200, testcase.lease);
        } else if (part === "lease") {
          testcase.lease = null;
          response.writeHead(204).end();
        } else {
          refuse(404, "not_found", "Nothing was found at this address for the tenant.");
        }
      });
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(GUIDE_PORT, "127.0.0.1", resolve);
  });
  return {
    addRuns(name) {
      const testcase = testcases.find((each) => each.name === name);
      if (testcase === undefined) throw new Error(`the server has no test case ${name}`);
      addRun(testcase, { started_at: hoursAgo(5), trigger: "upload", duration_us: 9_100_000 });
      addRun(testcase, { started_at: hoursAgo(2), exit: "failed", duration_us: 31_200_000 });
      addRun(testcase, { started_at: hoursAgo(1), exit: "warning", duration_us: 10_800_000 });
      addRun(testcase, { started_at: hoursAgo(0.5) });
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
