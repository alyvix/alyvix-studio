// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

import { computed, onMounted, shallowRef, type ComputedRef, type Ref } from "vue";

/** One entry of a context menu of the canvas. */
export interface MenuItem {
  readonly id: string;
  readonly label: string;
  /** The key that does the same. */
  readonly key?: string;
  /** Why the entry cannot be chosen now: it is then drawn quiet, with this text under its label. */
  readonly unavailable?: string;
}

/**
 * Where a menu of the canvas stands: at the point it was opened for, moved in so that it stays
 * inside the canvas. Set as a style binding, which the content security policy of the window
 * allows.
 */
export function useMenuPlace(
  menu: Readonly<Ref<HTMLElement | undefined>>,
  at: () => { readonly x: number; readonly y: number },
): ComputedRef<{ left: string; top: string }> {
  // How far right and down the menu can go: known once it is in the page.
  const room = shallowRef({ x: Infinity, y: Infinity });
  onMounted(() => {
    const element = menu.value;
    const canvas = element?.offsetParent;
    if (element === undefined || !(canvas instanceof HTMLElement)) return;
    room.value = {
      x: canvas.clientWidth - element.offsetWidth,
      y: canvas.clientHeight - element.offsetHeight,
    };
  });
  return computed(() => {
    const { x, y } = at();
    return {
      left: `${Math.max(0, Math.min(x, room.value.x))}px`,
      top: `${Math.max(0, Math.min(y, room.value.y))}px`,
    };
  });
}
