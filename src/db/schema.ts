// ─────────────────────────────────────────────────────────────────────────────
// LOCAL_STORE — Dexie.js (IndexedDB), version 2.
// v2 realigns the offline mirror to the REAL Supabase schema:
//   periods            <- cashbook_period (via get_or_create_period RPC at sync)
//   lineItems          <- cashbook_line_item
//   (proof Blob fields) <- cashbook_attachment (created at sync from the Blob)
//   congregationSettings <- congregation_settings (proof_mandatory)
// The obsolete v1 `captureQueue` (cashbook_service shape) is dropped. There is no
// production offline data yet, so the v2 upgrade clears legacy local rows.
// ─────────────────────────────────────────────────────────────────────────────

import Dexie, { type Table } from "dexie";
import type { Role, HierarchyLevel, LineSection } from "@/lib/types";
import type { RequiredManifest } from "@/lib/completeCapture";
import type { DepositCoverage } from "@/lib/depositCombination";
import type {
  AttendanceType,
  CensusBucket,
  NewMemberType,
  MonthStatus,
  MonthlyAggregate,
} from "@/lib/phaseTypes";

export type LocalSyncStatus = "pending" | "syncing" | "synced" | "conflict" | "failed";

// Real cashbook_period.status vocabulary (from f6145ff1) — NOTE this differs from the
// ServiceStatus enum in @/lib/types (Draft/PendingAudit/...); the app must write these
// real values. Discrepancy recorded for a later steering reconciliation.
export type PeriodStatus = "Draft" | "Rejected" | "Submitted" | "AuditApproved";

export type ItemType =
  | "EFT"
  | "DirectDebit"
  | "Cash"
  | "CashPending"
  | "CashBanked"
  | "Burial"
  | "Expense";

// ─── Offline_User_Profile (non-secret display/scope cache; offline-pin-multiuser) ──
// Holds ONLY non-secret display + scope data, joined to a Cached_Credential by
// userId. PIN material lives exclusively in `credentials` + crypto.ts (never here).
export interface OfflineUserProfile {
  userId: string; // pk; matches CachedCredential.userId
  email: string;
  role: Role;
  displayName: string; // capitalized email prefix
  initials: string; // first two chars of displayName, uppercased
  congregationId: string | null;
  congregationName: string | null; // denormalized; survives a cleared congregations cache
  scopeLevel: HierarchyLevel;
  hierarchyId: string | null;
  lastSyncAt: string; // ISO; refreshed on each online login
}

// ─── Cached_Credential (offline PIN auth) ────────────────────────────────────
export interface CachedCredential {
  userId: string;
  pinHash: string;
  salt: string;
  kdfIterations: number;
  hmac: string;
  role: Role;
  accessStartDate: string;
  accessEndDate: string | null;
  activatedAt: string;
  failedAttempts: number;
  lockedUntil: string | null;
}

// ─── Reference lookups (populated online by cacheLoader) ─────────────────────
export interface CongregationLookup {
  id: string;
  name: string;
  code: string;
  overseership_id: string | null;
  eldership_id: string | null;
  apostleship_id: string | null;
  district_id: string | null;
}

export interface HierarchyLookup {
  id: string;
  name: string;
  code: string;
  level_type: HierarchyLevel;
  parent_id: string | null;
}

export interface OfficerLookup {
  id: string;
  congregation_id: string;
  officer_code: string;
  first_name: string;
  last_name: string | null;
  rank: string; // "Priest" | "Underdeacon" | ...
  is_active: boolean;
  initials?: string | null;
  // Interim officer request flow (pending HO approval). Usable in capture immediately.
  is_interim?: boolean;
  status?: string | null; // e.g. "pending_ho_approval"
}

export interface CongregationSettings {
  congregation_id: string; // pk
  proof_mandatory: boolean;
  expense_approval_threshold?: number | null;
  // ── Phase A: treasurer/chair dashboard flags (additive, non-indexed) ────────
  // All optional so existing v2 rows (proof_mandatory only) stay valid; the
  // dashboard repo defaults the flags to false when absent.
  hall_capacity?: number | null;
  allow_treasurer_census?: boolean;
  allow_treasurer_new_members?: boolean;
  allow_treasurer_baptisms?: boolean;
  last_census_verified_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

// ─── Phase B–D stub mirrors (schema-only in Phase A; no UI/write path yet) ────
export interface LocalCensusCongregation {
  id: string;
  congregation_id: string;
  year: number;
  month: number;
  total_members: number | null;
  // ── Phase B: additive breakdown fields (non-indexed object fields; no .stores() change) ──
  families?: number | null;
  contact_points?: number | null;
  total_souls?: number | null;
  adults?: number | null;
  children_0_15?: number | null;
  unconfirmed_youth?: number | null;
  confirmed_youth?: number | null;
  seniors?: number | null;
  mem_breakdown?: Record<string, unknown> | null;
  source?: "upload" | "manual" | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface LocalCensusPriestship {
  id: string;
  congregation_id: string;
  priest_id: string | null;
  member_count: number | null;
  // ── Phase B: additive split metrics ──
  families?: number | null;
  contact_points?: number | null;
  souls?: number | null;
  last_verified_at: string | null; // 3mo/6mo staleness anchor
  created_at: string | null;
  updated_at: string | null;
}

export interface LocalAttendanceMonthly {
  id: string;
  congregation_id: string;
  year: number;
  month: number;
  attendance_type: AttendanceType;
  attendance_count: number | null;
  visitors: number; // EXCLUDED from the attendance % calculation
  signatures: Record<string, unknown> | null; // jsonb
  created_at: string | null;
  updated_at: string | null;
}

export interface LocalNewMemberRegister {
  id: string;
  congregation_id: string;
  type: NewMemberType;
  first_name_enc: string | null; // ciphertext only
  last_name_enc: string | null; // ciphertext only
  census_bucket: CensusBucket;
  photo_path: string | null;
  consent_path: string | null;
  created_at: string | null;
  updated_at: string | null;
}

// ─── Local period (mirrors cashbook_period) ──────────────────────────────────
// A provisional period is created offline keyed by naturalKey; the sync engine
// reconciles it to a server cashbook_period.id via get_or_create_period.
export interface LocalPeriod {
  localId: string; // client UUID (pk)
  naturalKey: string; // `${congregationId}|${weekKey}|${service}` (unique)
  serverId: string | null; // cashbook_period.id once reconciled
  congregationId: string;
  year: number;
  month: number;
  week: number;
  weekKey: string; // YYYY-MM-Wn
  service: "AM" | "PM";
  status: PeriodStatus; // Draft/Rejected editable; Submitted locks
  submittedAt: string | null;
  capturedByUserId: string;
  // R500 governance comments (Req 1.15), stored on submit.
  requestorComment: string | null;
  elderApprovalComment: string | null;
  // Bulk cash deposit slip (offline): one slip applied to all cash items on sync.
  depositBlob: Blob | null;
  depositFileName: string | null;
  depositDate: string | null;
  depositBankRef: string | null;
  // Tranche 4 (item 4): stable deposit-slip object-key filename; reused across retries.
  depositObjectKey?: string | null;
  // Tranche 4 r2 (R06): deposit-slip integrity expectation.
  depositHash?: string | null;
  depositSize?: number | null;
  // ── Banked-cash deposit coverage (additive, optional, non-indexed; no .stores() change) ──
  // A slip may cover only its own service's cash ("OwnService") or be a COMBINED slip
  // covering the AM+PM cash of the SAME week ("CombinedWeek"). The combine/separate choice
  // is recorded in the PM capture (design §4). On the slip-holding (PM) period:
  depositCoverage?: DepositCoverage | null;
  depositCoversServices?: ("AM" | "PM")[] | null;
  // On the covered (AM) period: the localId of the PM period whose slip covers this AM cash,
  // so its Banking tab shows "banked (combined)" and does not prompt for its own slip.
  coveredByDepositPeriodLocalId?: string | null;
  localStatus: LocalSyncStatus;
  createdAt: string;
  updatedAt: string;
  syncAttempts: number;
  lastError: string | null;
  // ── MVP hardening v5 (additive; optional so pre-existing v2/v3 rows stay valid) ──
  // R0 "No tithing this week" audit trail (Decisions 4 & 5; R0 RULE).
  r0ConfirmedBy?: string | null;
  r0ConfirmedAt?: string | null;
  r0DeviceId?: string | null;
  // Chairperson acting-as-Treasurer (Decision 5).
  actingAsRole?: Role | null;
  actingAsAuditedAt?: string | null; // set once the ACTING_AS_TREASURER audit row is written
  // Same-device audit gate (Decision 4; Task 4): syncMeta deviceId at capture time.
  captureDeviceId?: string | null;
  // Lifecycle: closedAt set when status -> AuditApproved (UI "Closed").
  closedAt?: string | null;
  // Month-level machine (Decision 2) — duplicated across a month's weeks by design.
  monthStatus?: MonthStatus; // default "Open"
  monthSubmittedToOverseerAt?: string | null;
  monthSubmittedBy?: string | null;
  // ── Complete_Capture freeze (PRIORITY 1; additive, optional, non-indexed) ────
  // Set at Complete_Capture (submit). `completeCaptureRevision` is a monotonic marker:
  // a re-submission after a rejection freezes a NEW revision with a FRESH manifest, so
  // declared-present vs declared-outstanding proofs always belong to an exact revision.
  completeCaptureRevision?: number | null;
  completedAt?: string | null;
  completedByUserId?: string | null;
  // Sign-off: Treasurer is the DEFAULT signer; anyone else is a recorded EXCEPTION.
  signOffRole?: Role | null; // role signed off AS (Treasurer)
  signOffIsException?: boolean | null;
  signOffReason?: string | null;
  // The frozen proof LIST belonging to this revision (Required_Manifest, §2.2.1).
  requiredManifest?: RequiredManifest | null;
  // Stable op-ledger id for the cashbook_submit_period RPC, reused across submit-RPC
  // retries so a lost ack never double-applies; a re-submission mints a fresh one.
  submitOpId?: string | null;
  // ── Phase 2: shared-device offline audit handoff (LOCAL only; no upload) ─────
  // The Auditor's offline decision on a locally-submitted period, recorded under the
  // AUDITOR's identity. capturedByUserId (the Treasurer) is NEVER changed, the sync
  // queue (localStatus/syncAttempts) is untouched, and the period stays locally
  // "Submitted" — this is only the "Approval pending sync" marker. The server performs
  // the real AuditApproved finalisation + origin/authority verification on reconnect
  // (Phase 3), not here. Additive/optional + non-indexed, so no schema version bump.
  offlineAuditDecision?: "approved" | null;
  offlineAuditByUserId?: string | null;
  offlineAuditByRole?: Role | null;
  offlineAuditAt?: string | null;
  offlineAuditComment?: string | null;
  // Deterministic fingerprint of the line-item CONTENT frozen at submit. The offline
  // Auditor must approve the EXACT submitted version, so recordOfflineAuditApproval
  // re-checks the current content against this and fails closed on any drift (defence
  // in depth: the capture UI already locks a Submitted period). It is also the
  // client-side anchor the server re-verifies on reconnect (Phase 3). Non-cryptographic
  // (change-detection only). Additive/optional + non-indexed, so no schema version bump.
  submittedContentHash?: string | null;
  // ── Phase 3: server revision coordinates (learned from cashbook_submit_period) ───
  // The submit RPC returns { server_revision, capture_generation }. They are persisted
  // when the Treasurer's capture reaches the server so the offline-audit relay can bind
  // its cashbook_review_decision call to the EXACT revision the server holds. Additive/
  // optional + non-indexed, so no schema version bump.
  serverRevision?: number | null;
  captureGeneration?: number | null;
  // ── Phase 3: offline audit RELAY binding + outcome (additive, optional, non-indexed) ─
  // The offline audit decision (offlineAudit* above) is a DRAFT INTENT, never server
  // evidence. It is finalised ONLY in the Auditor's own authenticated session via
  // cashbook_review_decision, which re-derives the actor's authority from the JWT (a
  // Dexie-stored PIN/user-id is never trusted as origin). These fields carry the intent's
  // server-bound coordinates, the Auditor's in-session confirmation, and the relay outcome.
  offlineAuditOpId?: string | null; // stable op-ledger id -> idempotent decision replay
  offlineAuditReviewedRevision?: number | null; // local completeCaptureRevision reviewed
  offlineAuditReviewedContentHash?: string | null; // submittedContentHash at decision time
  offlineAuditConfirmedAt?: string | null; // the Auditor's in-session WYSIWYS confirmation
  offlineAuditServerStatus?: "Submitted" | "AuditApproved" | null; // server outcome of the sign-off
  offlineAuditFinalizedAt?: string | null; // when the server finalised AuditApproved
  offlineAuditFlagReason?: string | null; // fail-closed flag (changed submission / failed verification)
}

// ─── Local line item (mirrors cashbook_line_item + offline proof) ────────────
export interface LocalLineItem {
  localId: string; // pk
  periodLocalId: string; // FK -> LocalPeriod.localId
  serverId: string | null; // cashbook_line_item.id once synced
  section: LineSection;
  is_officer: boolean;
  item_type: ItemType;
  payment_type: string | null;
  officer_id: string | null;
  amount: number;
  item_count: number | null;
  receipt_number: string | null; // Burial
  manual_reference: string | null; // Expense description
  transaction_date: string | null;
  proof_status: string | null; // "uploaded" once synced
  proof_reference: string | null; // EFT/DD bank ref
  // Offline proof: held locally as a Blob; uploaded to cashbook-proofs + a
  // cashbook_attachment row created at sync time.
  proofBlob: Blob | null;
  proofFileName: string | null;
  proofBankRef: string | null;
  proofDate: string | null;
  // Tranche 4 (item 4): stable proof object-key filename; reused across retries.
  proofObjectKey?: string | null;
  // Tranche 4 r2 (R06): per-version integrity expectation for duplicate verification.
  proofHash?: string | null; // sha-256 hex of the proof bytes
  proofSize?: number | null;
  localStatus: LocalSyncStatus;
}

// ─── Sync bookkeeping ─────────────────────────────────────────────────────────
export interface SyncMeta {
  key: string; // pk, e.g. 'global' or 'deviceId'
  lastSyncAt: string | null;
  lastReferenceRefreshAt: string | null;
  schemaVersion: number;
  // Generic string payload for singleton rows keyed by `key` (e.g. the stable
  // deviceId under key "deviceId"). Independent of the "global" sync-bookkeeping row.
  value?: string | null;
}

// ─── Database ────────────────────────────────────────────────────────────────
export class OacCashbookLocalDB extends Dexie {
  credentials!: Table<CachedCredential, string>;
  offlineUsers!: Table<OfflineUserProfile, string>;
  monthAggregates!: Table<MonthlyAggregate, string>;
  congregations!: Table<CongregationLookup, string>;
  hierarchyLevels!: Table<HierarchyLookup, string>;
  officers!: Table<OfficerLookup, string>;
  congregationSettings!: Table<CongregationSettings, string>;
  periods!: Table<LocalPeriod, string>;
  lineItems!: Table<LocalLineItem, string>;
  syncMeta!: Table<SyncMeta, string>;
  // Phase B–D stub stores (added in v3; schema-only, no UI yet).
  censusCongregation!: Table<LocalCensusCongregation, string>;
  censusPriestship!: Table<LocalCensusPriestship, string>;
  attendanceMonthly!: Table<LocalAttendanceMonthly, string>;
  newMembersRegister!: Table<LocalNewMemberRegister, string>;

  constructor() {
    super("oac_cashbook_local");

    // v1 — legacy dev shape (cashbook_service), retained only for the upgrade path.
    this.version(1).stores({
      credentials: "userId",
      congregations: "id, district_id, overseership_id",
      hierarchyLevels: "id, parent_id, level_type",
      officers: "id, congregation_id",
      captureQueue: "localId, localStatus, congregationId, createdAt, serverId",
      lineItems: "localId, serviceLocalId",
      syncMeta: "key",
    });

    // v2 — realign to the real cashbook_period / cashbook_line_item model.
    this.version(2)
      .stores({
        captureQueue: null, // drop obsolete dev store
        congregationSettings: "congregation_id",
        officers: "id, congregation_id, rank",
        periods: "localId, &naturalKey, serverId, localStatus, congregationId, weekKey",
        lineItems: "localId, periodLocalId, section, serverId, localStatus",
      })
      .upgrade(async (tx) => {
        // No production offline data exists; clear obsolete v1 line items.
        await tx.table("lineItems").clear();
      });

    // v3 — ADD-ONLY: Phase B–D census/growth stub stores. No existing store is
    // re-declared or altered, and the new congregation_settings columns are
    // non-indexed object fields, so no upgrade function or data migration is needed.
    this.version(3).stores({
      censusCongregation: "id, congregation_id, year, month",
      censusPriestship: "id, congregation_id, priest_id, last_verified_at",
      attendanceMonthly: "id, congregation_id, year, month, attendance_type",
      newMembersRegister: "id, congregation_id, type, census_bucket, created_at",
    });

    // v4 — ADD-ONLY (MVP hardening v5): the offline-pin-multiuser profile store and
    // the model-only monthly aggregate store. No existing store is altered; the new
    // LocalPeriod fields + SyncMeta.value are non-indexed object fields needing no
    // upgrade function or data migration.
    this.version(4).stores({
      offlineUsers: "userId, lastSyncAt",
      monthAggregates: "id, congregationId, year, month",
    });
  }
}

// Singleton Local_Store instance.
export const db = new OacCashbookLocalDB();
