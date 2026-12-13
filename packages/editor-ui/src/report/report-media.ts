// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// What the panels of a report ask the runtime for, besides the answer to `load`: the pictures of
// the run and of the definitions (`report.picture`, then the host gives each one as an address),
// and the requests of the network log (`report.network`). The page never reads a file.

import { shallowReactive } from "vue";
import { HostError, type JsonObject, type JsonValue, type RuntimeSession } from "../host/index.js";

/** How long a picture of a video stays, in seconds: a recorder writes 25 of them a second. */
export const VIDEO_PICTURE_S = 0.04;

/**
 * Where a video of `length` seconds is put to show a moment, in seconds from its start. A
 * recorder gives a picture the place nearest to its time, which can be half a picture before
 * the picture was taken. So the picture to show is the last one that was surely taken by the
 * moment: a video never shows what had not happened yet. The place is the middle of the stay
 * of that picture, where a time that is a little off still shows it.
 */
export function videoPlace(moment: number, length: number): number {
  const picture = Math.max(Math.floor(moment / VIDEO_PICTURE_S - 0.5), 0);
  return Math.min((picture + 0.5) * VIDEO_PICTURE_S, length);
}

/** A picture of a report: a frame of the screenshots of the run, or a definition screenshot. */
export type ReportPictureKey = { readonly frame: number } | { readonly id: string };

/** A picture as the panels show it: its address, or why it cannot be shown. */
export type ReportPicture = { readonly address: string } | { readonly failure: string };

export interface ReportPictures {
  /** The picture, read once; undefined while it is read, and while there is no runtime. */
  pictureOf(key: ReportPictureKey): ReportPicture | undefined;
}

/** The pictures of the report that `session` loaded last, each read once. */
export function useReportPictures(session: () => RuntimeSession | undefined): ReportPictures {
  const pictures = shallowReactive(new Map<string, ReportPicture>());
  const reading = new Set<string>();

  async function read(runtime: RuntimeSession, name: string, key: ReportPictureKey): Promise<void> {
    let picture: ReportPicture;
    try {
      const { path } = await runtime.request("report.picture", { ...key });
      if (typeof path !== "string") {
        throw new HostError(
          "protocol_error",
          "The Alyvix runtime sent an answer Studio cannot read.",
        );
      }
      picture = { address: await runtime.readPicture(path) };
    } catch (error) {
      if (!(error instanceof HostError)) throw error;
      picture = { failure: error.message };
    }
    pictures.set(name, picture);
  }

  return {
    pictureOf: (key) => {
      const name = "frame" in key ? `frame:${key.frame}` : `id:${key.id}`;
      const known = pictures.get(name);
      const runtime = session();
      if (known !== undefined || reading.has(name) || runtime === undefined) return known;
      reading.add(name);
      void read(runtime, name, key);
      return undefined;
    },
  };
}

/** One request of the network log of a report, as `report.network` gives it. */
export interface NetworkRequest {
  /** From the start of the run, on the clock of the machine. */
  readonly start_ms: number;
  readonly duration_ms: number;
  readonly method: string;
  readonly url: string;
  /** 0 when no answer came. */
  readonly status: number;
  readonly mime_type?: string;
  readonly bytes?: number;
  /** The phases of the request that apply to it, in milliseconds. */
  readonly timings: Readonly<Record<string, number>>;
}

export interface NetworkLog {
  readonly requests: readonly NetworkRequest[];
  /** The log has more requests than are given. */
  readonly truncated: boolean;
}

/** The answer to `report.network`; undefined for an answer of another shape. */
export function networkOf(answer: JsonObject): NetworkLog | undefined {
  const { requests, truncated } = answer;
  if (typeof truncated !== "boolean" || !Array.isArray(requests)) return undefined;
  return requests.every(isRequest) ? { requests, truncated } : undefined;
}

function isRequest(value: JsonValue): value is JsonValue & NetworkRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { start_ms, duration_ms, method, url, status, mime_type, bytes, timings } = value;
  return (
    typeof start_ms === "number" &&
    typeof duration_ms === "number" &&
    typeof method === "string" &&
    typeof url === "string" &&
    typeof status === "number" &&
    (mime_type === undefined || typeof mime_type === "string") &&
    (bytes === undefined || typeof bytes === "number") &&
    typeof timings === "object" &&
    timings !== null &&
    !Array.isArray(timings) &&
    Object.values(timings).every((phase) => typeof phase === "number")
  );
}

/** The requests whose address, method, status or type holds `text`, without regard to case. */
export function matching(
  requests: readonly NetworkRequest[],
  text: string,
): readonly NetworkRequest[] {
  const wanted = text.trim().toLowerCase();
  if (wanted === "") return requests;
  return requests.filter((request) =>
    [request.url, request.method, String(request.status), request.mime_type ?? ""].some((part) =>
      part.toLowerCase().includes(wanted),
    ),
  );
}

/** Where the bar of each request lies in the waterfall, in percent of the time of all of them. */
export function waterfall(
  requests: readonly NetworkRequest[],
): { readonly left: number; readonly width: number }[] {
  const first = Math.min(...requests.map((request) => request.start_ms));
  const last = Math.max(...requests.map((request) => request.start_ms + request.duration_ms));
  const span = last - first;
  return requests.map((request) =>
    span > 0
      ? {
          left: ((request.start_ms - first) / span) * 100,
          width: (request.duration_ms / span) * 100,
        }
      : { left: 0, width: 100 },
  );
}
