// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, test, vi } from "vitest";
import { HostError, type JsonObject, type RuntimeSession } from "../host/index.js";
import {
  matching,
  networkOf,
  useReportPictures,
  videoPlace,
  waterfall,
  type NetworkRequest,
} from "./report-media.js";

const page: NetworkRequest = {
  start_ms: 0,
  duration_ms: 200,
  method: "GET",
  url: "http://127.0.0.1:8000/shop",
  status: 200,
  mime_type: "text/html",
  bytes: 5120,
  timings: { wait: 150, receive: 50 },
};
const missing: NetworkRequest = {
  start_ms: 300,
  duration_ms: 100,
  method: "POST",
  url: "http://127.0.0.1:8000/api/cart",
  status: 404,
  timings: { wait: 100 },
};

test("a video is put on the last picture that was surely taken by the moment", () => {
  // A step that begins at 0.804 s and paints 10 ms later: the recorder puts that picture at
  // 0.80 s, and the moment the step begins must still show the one before it.
  expect(videoPlace(0.804, 6.24)).toBeCloseTo(0.78);
  // Half a picture after its place, a picture was surely taken.
  expect(videoPlace(0.821, 6.24)).toBeCloseTo(0.82);
  expect(videoPlace(0.859, 6.24)).toBeCloseTo(0.82);
  // Never before the first picture or after the end of the video.
  expect(videoPlace(0, 6.24)).toBeCloseTo(0.02);
  expect(videoPlace(-3, 6.24)).toBeCloseTo(0.02);
  expect(videoPlace(100, 6.24)).toBe(6.24);
  expect(videoPlace(0.49, Infinity)).toBeCloseTo(0.46);
});

describe("networkOf", () => {
  test("takes the rows of an answer of report.network", () => {
    const answer = { requests: [{ ...page }, { ...missing }], truncated: true };
    expect(networkOf(answer as unknown as JsonObject)).toEqual({
      requests: [page, missing],
      truncated: true,
    });
  });

  test("refuses an answer of another shape", () => {
    expect(networkOf({ requests: [] })).toBeUndefined();
    expect(networkOf({ requests: [{ ...page, status: "200" }], truncated: false })).toBeUndefined();
    expect(
      networkOf({ requests: [{ ...page, timings: { wait: "slow" } }], truncated: false }),
    ).toBeUndefined();
  });
});

test("matching looks in the address, the method, the status and the type", () => {
  const requests = [page, missing];
  expect(matching(requests, "")).toBe(requests);
  expect(matching(requests, " CART ")).toEqual([missing]);
  expect(matching(requests, "post")).toEqual([missing]);
  expect(matching(requests, "404")).toEqual([missing]);
  expect(matching(requests, "html")).toEqual([page]);
  expect(matching(requests, "nothing")).toEqual([]);
});

test("waterfall places each request on the time of all of them", () => {
  expect(waterfall([page, missing])).toEqual([
    { left: 0, width: 50 },
    { left: 75, width: 25 },
  ]);
  expect(waterfall([{ ...page, duration_ms: 0 }])).toEqual([{ left: 0, width: 100 }]);
});

describe("useReportPictures", () => {
  function fakeRuntime(refuse?: HostError) {
    const requests: JsonObject[] = [];
    const session = {
      request: (_method: string, params: JsonObject) => {
        requests.push(params);
        return refuse === undefined
          ? Promise.resolve({ path: `C:\\session\\report\\${requests.length}-picture.png` })
          : Promise.reject(refuse);
      },
      readPicture: (path: string) => Promise.resolve(`data:image/png;base64,${path}`),
    } as unknown as RuntimeSession;
    return { session, requests };
  }

  test("reads each picture once and gives its address", async () => {
    const { session, requests } = fakeRuntime();
    const pictures = useReportPictures(() => session);
    expect(pictures.pictureOf({ frame: 3 })).toBeUndefined();
    expect(pictures.pictureOf({ frame: 3 })).toBeUndefined();
    await vi.waitFor(() => expect(pictures.pictureOf({ frame: 3 })).toBeDefined());
    expect(pictures.pictureOf({ frame: 3 })).toEqual({
      address: "data:image/png;base64,C:\\session\\report\\1-picture.png",
    });
    pictures.pictureOf({ id: "s0" });
    expect(requests).toEqual([{ frame: 3 }, { id: "s0" }]);
  });

  test("says why a picture cannot be shown", async () => {
    const { session } = fakeRuntime(new HostError("not_found", "The report has no such picture."));
    const pictures = useReportPictures(() => session);
    pictures.pictureOf({ frame: 9 });
    await vi.waitFor(() =>
      expect(pictures.pictureOf({ frame: 9 })).toEqual({
        failure: "The report has no such picture.",
      }),
    );
  });

  test("asks nothing while there is no runtime", () => {
    const pictures = useReportPictures(() => undefined);
    expect(pictures.pictureOf({ frame: 0 })).toBeUndefined();
  });
});
