import { describe, expect, it } from "vitest";

import { ApiRequestError } from "@/lib/api-client";
import { isFetchTransportFailure } from "@/lib/requests";

describe("isFetchTransportFailure", () => {
  it.each([
    "Failed to fetch",
    "Failed to fetch: private transport detail",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
    "The network connection was lost.",
    "network error",
    "fetch failed",
  ])("reconoce la falla de red de fetch «%s»", (message) => {
    expect(isFetchTransportFailure(new TypeError(message))).toBe(true);
  });

  it.each([
    new TypeError("Cannot read properties of undefined (reading 'receipt_id')"),
    new TypeError("Do not know how to serialize a BigInt"),
    new Error("Failed to fetch"),
    new ApiRequestError(409, { statusCode: 409, message: "Failed to fetch", error: "Conflict", timestamp: "", path: "" }),
  ])("no confunde un error local o una respuesta del servidor con una falla de red (%s)", (error) => {
    expect(isFetchTransportFailure(error)).toBe(false);
  });
});
