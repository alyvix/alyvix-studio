// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

// The frame limits of these tests were measured on a development computer. A machine of the
// workflow is a shared virtual machine without a graphics processor: there a limit has only to
// catch a page that became much slower.

/** How many times slower than its limit a measure may be on this machine. */
export const SLACK = process.env["CI"] === undefined ? 1 : 3;
