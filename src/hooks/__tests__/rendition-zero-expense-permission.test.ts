import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { canDeclareRenditionZeroExpense } from "@/hooks/use-requests";
import { bindGiofLeaseCredential, clearGiofLeaseCredentials } from "@/lib/giof-work-lease-session";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { GiofWorkMetadata } from "@/types/giof-work";
import type { PaymentRequest } from "@/types/requests";

const REQUEST_ID = "rexan-1";

function actor(id: string, role: string): void {
  useAuthStore.setState({ user: { id, role: { code: role, name: role } } as AuthUser, accessToken: "synthetic", isLoading: false });
  bindGiofLeaseCredential({ requestId: REQUEST_ID, pool: "REXAN", ownerId: id, assignmentVersion: "7", token: "lease-token",
    expiresAt: "2099-01-01T00:00:00Z", heartbeatAt: null, ttlSeconds: 300, heartbeatIntervalSeconds: 30 });
}

// What the server sends to an operator holding the lease: canEdit implies canAcquire.
function rexan(work: Partial<GiofWorkMetadata>): Pick<PaymentRequest, "id" | "giof_work" | "request_type" | "status" | "requester_id"> {
  return { id: REQUEST_ID, request_type: "ADVANCE_SETTLEMENT", status: "SUBMITTED",
    giof_work: { pool: "REXAN", assignmentVersion: "7", canAcquire: true, canEdit: true, readOnly: false, ...work }, requester_id: "requester-x" } as Pick<PaymentRequest, "id" | "giof_work" | "request_type" | "status" | "requester_id">;
}

beforeEach(() => { clearGiofLeaseCredentials(); });
afterEach(() => { clearGiofLeaseCredentials(); useAuthStore.getState().clearAuth(); });

describe("«Sin gasto en esta POA» follows the GIOF operation rule", () => {
  it("an assigned GIOF manager can declare zero expense", () => {
    actor("manager-1", "GIOF_MANAGER");
    expect(canDeclareRenditionZeroExpense(rexan({ assigneeId: "manager-1", assignmentState: "SELF" }))).toBe(true);
  });

  it("an unassigned GIOF manager cannot, even holding a lease", () => {
    actor("manager-1", "GIOF_MANAGER");
    expect(canDeclareRenditionZeroExpense(rexan({ assigneeId: null, assignmentState: "UNASSIGNED" }))).toBe(false);
    expect(canDeclareRenditionZeroExpense(rexan({ assigneeId: "gestor-1", assignmentState: "OTHER" }))).toBe(false);
  });

  it("an assigned GIOF gestor keeps declaring zero expense", () => {
    actor("gestor-1", "GIOF_GESTOR");
    expect(canDeclareRenditionZeroExpense(rexan({ assigneeId: "gestor-1", assignmentState: "SELF" }))).toBe(true);
  });

  it("a requester cannot declare zero expense", () => {
    actor("owner-1", "SOLICITANTE_EPE");
    expect(canDeclareRenditionZeroExpense(rexan({ assigneeId: "owner-1", assignmentState: "SELF" }))).toBe(false);
  });
});

describe("«Sin gasto en esta POA» for the requester who owns the rendition", () => {
  const owned = (status: string, requesterId = "owner-1") => ({ id: REQUEST_ID, request_type: "ADVANCE_SETTLEMENT", status, requester_id: requesterId, giof_work: undefined }) as unknown as Pick<PaymentRequest, "id" | "giof_work" | "request_type" | "status" | "requester_id">;

  it.each(["DRAFT", "OBSERVED"])("the owner can declare while the request is %s", (status) => {
    actor("owner-1", "SOLICITANTE_EPE");
    expect(canDeclareRenditionZeroExpense(owned(status))).toBe(true);
  });

  it.each(["SUBMITTED", "PAID", "APPROVED"])("the owner cannot declare while the request is %s", (status) => {
    actor("owner-1", "SOLICITANTE_EPE");
    expect(canDeclareRenditionZeroExpense(owned(status))).toBe(false);
  });

  // The server lets an administrator who owns the rendition declare it like any owner.
  it("a system administrator who owns the rendition can declare while it is a draft", () => {
    actor("owner-1", "ADMIN_SISTEMA");
    expect(canDeclareRenditionZeroExpense(owned("DRAFT"))).toBe(true);
  });

  it("a system administrator cannot declare on someone else's rendition", () => {
    actor("admin-1", "ADMIN_SISTEMA");
    expect(canDeclareRenditionZeroExpense(owned("DRAFT"))).toBe(false);
  });

  it("a requester who does not own the rendition cannot declare", () => {
    actor("someone-else", "SOLICITANTE_EPE");
    expect(canDeclareRenditionZeroExpense(owned("DRAFT"))).toBe(false);
  });
});
