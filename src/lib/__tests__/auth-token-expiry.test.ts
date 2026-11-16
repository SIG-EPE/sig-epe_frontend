import { describe, expect, it } from "vitest";

import { readAccessTokenExpiry } from "@/lib/auth-token-expiry";

function base64Url(value: string): string {
  return btoa(value).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function tokenWithClaims(claims: string): string {
  return [base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" })), base64Url(claims), "firma-sintetica"].join(".");
}

describe("readAccessTokenExpiry", () => {
  it("devuelve el exp del token como fecha ISO", () => {
    const exp = Date.UTC(2026, 10, 16, 10, 15) / 1000;
    expect(readAccessTokenExpiry(tokenWithClaims(JSON.stringify({ sub: "user-1", exp })))).toBe("2026-11-16T10:15:00.000Z");
  });

  it("lee payloads base64url con caracteres - y _", () => {
    // "~~~" produce "+" y "/" en base64 estándar.
    const exp = Date.UTC(2026, 10, 16, 10, 15) / 1000;
    const token = tokenWithClaims(JSON.stringify({ name: "~~~???", exp }));
    expect(token.split(".")[1]).toMatch(/[-_]/);
    expect(readAccessTokenExpiry(token)).toBe("2026-11-16T10:15:00.000Z");
  });

  it.each([
    ["sin segmentos", "token-opaco"],
    ["payload que no es JSON", `cabecera.${base64Url("no-json")}.firma`],
    ["sin exp", tokenWithClaims(JSON.stringify({ sub: "user-1" }))],
    ["exp no numérico", tokenWithClaims(JSON.stringify({ exp: "2026-11-16" }))],
    ["exp negativo", tokenWithClaims(JSON.stringify({ exp: -1 }))],
    ["payload nulo", tokenWithClaims("null")],
  ])("devuelve undefined con un token %s", (_label, token) => {
    expect(readAccessTokenExpiry(token)).toBeUndefined();
  });
});
