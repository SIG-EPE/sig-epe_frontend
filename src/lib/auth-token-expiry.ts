// Lee el `exp` del access token solo para agendar su renovación.
// No valida la firma ni decide permisos: eso lo hacen el middleware y el backend.
// Si el token no se puede leer, devuelve undefined y la sesión renueva como antes.
export function readAccessTokenExpiry(token: string): string | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;

  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const claims: unknown = JSON.parse(atob(padded));
    if (typeof claims !== "object" || claims === null || !("exp" in claims)) return undefined;

    const { exp } = claims;
    if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) return undefined;
    return new Date(exp * 1000).toISOString();
  } catch {
    return undefined;
  }
}
