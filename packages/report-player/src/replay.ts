// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The replay of one report as the state of a view: where it is, whether it plays, and what the
// graph shows there. The clock is the frame clock of the page.

import type { ReportContent } from "@alyvix/graph-model";
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
  type ShallowRef,
} from "vue";
import { wasStopped } from "./stop.js";
import {
  originOf,
  restOf,
  stepsOf,
  Timeline,
  type Moment,
  type ReplayStatus,
  type ReplayStep,
} from "./timeline.js";

/** The speeds a user can choose: the time of the replay against the time of a clock. */
export const SPEEDS: readonly number[] = [0.25, 0.5, 1, 2, 4];

export interface Replay {
  readonly timeline: ComputedRef<Timeline>;
  /** Milliseconds from the start of the replay. A new report opens at its end: the result. */
  readonly position: Ref<number>;
  readonly moment: ComputedRef<Moment>;
  readonly playing: Ref<boolean>;
  readonly speed: Ref<number>;
  readonly skipWaits: Ref<boolean>;
  readonly follow: Ref<boolean>;
  /** The step where the replay is: the last one that began. */
  readonly current: ComputedRef<ReplayStep | undefined>;
  /** The step the marker travels to, and how far it is, while it travels. */
  readonly travel: ComputedRef<{ readonly to: ReplayStep; readonly part: number } | undefined>;
  /** By graph, what each node shows now. At the end, also the nodes that were not executed. */
  readonly statuses: ShallowRef<ReadonlyMap<string, ReadonlyMap<string, ReplayStatus>>>;
  /** By graph, the status of each measured group: known only at the end of the replay. */
  readonly groups: ComputedRef<ReadonlyMap<string, ReadonlyMap<string, ReplayStatus>>>;
  /** The step that the failure of a failed run comes from; none when the run was stopped. */
  readonly failure: ComputedRef<ReplayStep | undefined>;
  /** Plays from here, or from the start when the replay is at its end. */
  play(): void;
  pause(): void;
  /** Goes to the next step (1) or back to the one before (-1), and stops playing. */
  step(by: 1 | -1): void;
  /** Goes to a position of the replay, in milliseconds. */
  seek(play: number): void;
  /** Goes to where a step has just begun. */
  toStep(index: number): void;
  /** Goes to the moment the run failed, also inside a function, and stops playing. */
  toFailure(): void;
}

/** The replay of a report. It stops with the scope (the component) that made it. */
export function useReplay(source: MaybeRefOrGetter<ReportContent>): Replay {
  const report = computed(() => toValue(source));
  const steps = computed(() => stepsOf(report.value));
  const rest = computed(() => restOf(report.value));
  const skipWaits = ref(true);
  const follow = ref(true);
  const speed = ref(1);
  const playing = ref(false);
  const timeline = computed(
    () =>
      new Timeline(steps.value, report.value.run.duration_us, {
        skipWaits: skipWaits.value,
        follow: follow.value,
      }),
  );
  const position = ref(timeline.value.length);
  const moment = computed(() => timeline.value.at(position.value));
  const current = computed(() => timeline.value.steps[moment.value.step]);
  const travel = computed(() => {
    const to = timeline.value.steps[moment.value.step + 1];
    const part = moment.value.travel;
    return to === undefined || part === undefined ? undefined : { to, part };
  });

  const failure = computed(() => {
    const { run } = report.value;
    return run.exit === "failed" && !wasStopped(run)
      ? steps.value[originOf(steps.value)]
      : undefined;
  });

  // Another way to play the same run: the replay stays at the same time of the run. At once,
  // so that a position set after the change is one of the new timeline.
  watch(
    timeline,
    (now, before) => {
      const run = before.at(position.value).run;
      position.value = position.value >= before.length ? now.length : now.playOf(run);
    },
    { flush: "sync" },
  );

  const statuses = shallowRef<ReadonlyMap<string, ReadonlyMap<string, ReplayStatus>>>(new Map());
  watch(
    () => timeline.value.stamp(moment.value),
    () => {
      const now = timeline.value.statuses(moment.value);
      if (position.value >= timeline.value.length) {
        // The end shows the whole result: also what never ran.
        for (const [graph, nodes] of rest.value.nodes) {
          const shown = now.get(graph) ?? new Map<string, ReplayStatus>();
          for (const [node, status] of nodes) if (!shown.has(node)) shown.set(node, status);
          now.set(graph, shown);
        }
      }
      statuses.value = now;
    },
    { immediate: true },
  );

  const NO_GROUPS: ReadonlyMap<string, ReadonlyMap<string, ReplayStatus>> = new Map();
  const groups = computed(() =>
    position.value >= timeline.value.length ? rest.value.groups : NO_GROUPS,
  );

  let frame: number | undefined;
  let last = 0;
  const tick = (now: number): void => {
    const length = timeline.value.length;
    position.value = Math.min(position.value + (now - last) * speed.value, length);
    last = now;
    if (position.value >= length) playing.value = false;
    else frame = requestAnimationFrame(tick);
  };
  watch(playing, (on) => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (!on) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  });
  onScopeDispose(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
  });

  const seek = (play: number): void => {
    position.value = Math.min(Math.max(play, 0), timeline.value.length);
  };
  const toStep = (index: number): void => seek(timeline.value.playOfStep(index));

  return {
    timeline,
    position,
    moment,
    playing,
    speed,
    skipWaits,
    follow,
    current,
    travel,
    statuses,
    groups,
    failure,
    play: () => {
      if (position.value >= timeline.value.length) position.value = 0;
      playing.value = true;
    },
    pause: () => {
      playing.value = false;
    },
    step: (by) => {
      playing.value = false;
      const { step, travel: onTheWay } = moment.value;
      const count = timeline.value.steps.length;
      if (by === 1) {
        if (step + 1 < count) toStep(step + 1);
        else seek(timeline.value.length);
        return;
      }
      // Back from the middle of a step: first to its start, then to the step before.
      const here = timeline.value.playOfStep(step);
      const target = onTheWay === undefined && position.value > here ? step : step - 1;
      if (target >= 0) toStep(target);
      else seek(0);
    },
    seek,
    toStep,
    toFailure: () => {
      playing.value = false;
      const step = failure.value;
      if (step === undefined) return;
      if (step.callStack.length > 0) follow.value = true;
      const index = timeline.value.steps.indexOf(step);
      if (index >= 0) seek(timeline.value.playOfEnd(index));
    },
  };
}
