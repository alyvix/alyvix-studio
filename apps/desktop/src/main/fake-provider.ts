// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// A provider of assistants for the tests, on this computer: it answers each route with the
// answers a test gave it, in order, as the documentation of the providers shows them, and keeps
// what it was sent. The unit tests and the end-to-end tests use it; the program never does.

import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** One answer to one request. */
export interface FakeAnswer {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** A JSON body. */
  readonly json?: unknown;
  /** The pieces of a stream of server-sent events, written one after the other. */
  readonly stream?: readonly string[];
  /** The stream stays open after its pieces, until the client goes away. */
  readonly hold?: boolean;
}

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
  /** The client went away before the answer was complete. */
  closedEarly: boolean;
}

/** The events of a Chat Completions stream, ended as the providers end it. */
export function chatStream(chunks: readonly unknown[]): string[] {
  return [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), "data: [DONE]\n\n"];
}

/** The events of a stream of the Messages API, each with its type. */
export function messageStream(events: readonly { readonly type: string }[]): string[] {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

export class FakeProvider {
  readonly requests: FakeRequest[] = [];
  readonly #answers = new Map<string, FakeAnswer[]>();
  readonly #server: Server;

  private constructor(server: Server) {
    this.#server = server;
  }

  /** A provider on a free port of 127.0.0.1. */
  static async start(): Promise<FakeProvider> {
    const server = createServer();
    const provider = new FakeProvider(server);
    server.on("request", (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const seen: FakeRequest = {
          method: request.method ?? "",
          path: request.url ?? "",
          headers: request.headers,
          body: text === "" ? undefined : (JSON.parse(text) as unknown),
          closedEarly: false,
        };
        provider.requests.push(seen);
        response.on("close", () => {
          if (!response.writableFinished) seen.closedEarly = true;
        });
        const route = `${seen.method} ${seen.path.split("?")[0] ?? ""}`;
        const answer = provider.#answers.get(route)?.shift() ?? {
          status: 404,
          json: { error: { message: `Nothing at ${route}.`, type: "not_found" } },
        };
        response.writeHead(answer.status ?? 200, {
          "content-type": answer.stream === undefined ? "application/json" : "text/event-stream",
          ...answer.headers,
        });
        if (answer.stream === undefined) {
          response.end(answer.json === undefined ? undefined : JSON.stringify(answer.json));
          return;
        }
        for (const piece of answer.stream) response.write(piece);
        if (answer.hold !== true) response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return provider;
  }

  /** The address of the provider, without a slash at the end. */
  get url(): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Adds the next answer to `route`, such as `POST /v1/chat/completions`. */
  answer(route: string, answer: FakeAnswer): void {
    this.#answers.set(route, [...(this.#answers.get(route) ?? []), answer]);
  }

  close(): Promise<void> {
    this.#server.closeAllConnections();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }
}
