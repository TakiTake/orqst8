export interface Settings {
  origin: string;
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  client: string;
  secret: string;
  owner: string;
  machineAudience?: string;
}

export function parseSettings(raw: string): Settings {
  const s: Settings = JSON.parse(raw);
  if (
    ![s.client, s.secret, s.owner].every(
      (v) => typeof v === "string" && v.trim() && !v.includes("<"),
    ) ||
    (s.machineAudience !== undefined &&
      (typeof s.machineAudience !== "string" ||
        !s.machineAudience.trim() ||
        s.machineAudience === s.client))
  )
    throw Error();
  for (const value of [
    s.origin,
    s.issuer,
    s.authorization_endpoint,
    s.token_endpoint,
    s.jwks_uri,
  ]) {
    if (typeof value !== "string" || /[<>\s]/.test(value)) throw Error();
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error();
  }
  if (new URL(s.origin).origin !== s.origin) throw Error();
  return s;
}
