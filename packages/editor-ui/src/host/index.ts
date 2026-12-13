// SPDX-FileCopyrightText: 2026 Alan Pipitone
// SPDX-License-Identifier: GPL-3.0-or-later

export type { JsonObject, JsonValue } from "./json.js";
export { HostError, IDE_NOT_OPENED_EVENT, parameterScope } from "./host-bridge.js";
export { SETTING_DEFINITIONS, SETTINGS } from "./settings.js";
export type { SettingName } from "./settings.js";
export type {
  ClipboardAccess,
  Disposable,
  FoundRecoveryCopy,
  HostBridge,
  HostCapabilities,
  RecoveryAccess,
  RecoveryCopy,
  RevisionGraph,
  RuntimeAccess,
  RuntimeAvailability,
  RunFile,
  RunSecret,
  RuntimeSession,
  SecretAccess,
  SecretKey,
  ExecutionSaved,
  ServerAccess,
  ServerCopy,
  ServerExecution,
  ServerProfile,
  ServerProfileFields,
  ServerRevision,
  ServerRun,
  ServerRunPage,
  ServerRunRequest,
  ServerTestcase,
  SessionCloseReason,
  SessionEvent,
  SettingsAccess,
  SignInMethod,
  VaultState,
  TestCaseAccess,
  TestCaseLocation,
  UnsavedAnswer,
} from "./host-bridge.js";
export {
  COMPANION_ALLOWED_METHODS,
  COMPANION_PORTS,
  COMPANION_PROTOCOL_VERSION,
  PAIRING_CODE_DIGITS,
} from "./companion-protocol.js";
export type {
  CompanionCommand,
  CompanionEvent,
  CompanionFailure,
  CompanionMessage,
  CompanionResult,
  PageMessage,
  PairAccepted,
  PairChallenge,
  PairHello,
  PairRejected,
  PairRejectionReason,
  PairResume,
} from "./companion-protocol.js";
