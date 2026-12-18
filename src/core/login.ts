// `factory login`: T3's /mcp only accepts MCP client credentials, and only an OAuth-approved
// client can carry the full-access ceiling the factory needs (launch full-access threads,
// register projects). Standard OAuth 2.1: dynamic registration + PKCE, loopback redirect.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

export async function login(o: { endpoint: string; tokenFile: string; open: (url: string) => void }): Promise<void> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
  const code = new Promise<string>((res, rej) =>
    server.on("request", (req, rs) => {
      const u = new URL(req.url ?? "/", redirect);
      if (u.pathname !== "/callback") return void rs.writeHead(404).end();
      const c = u.searchParams.get("code");
      rs.end(c ? "Factory approved. You can close this tab." : `Not approved: ${u.searchParams.get("error") ?? "no code"}`);
      c ? res(c) : rej(new Error(`T3 did not approve the factory: ${u.searchParams.get("error") ?? "no code"}`));
    }));

  let client: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  const provider: OAuthClientProvider = {
    get redirectUrl() { return redirect; },
    get clientMetadata() {
      return { client_name: "Agent Software Factory", redirect_uris: [redirect], grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" };
    },
    clientInformation: () => client,
    saveClientInformation: (c) => { client = c; },
    tokens: () => tokens,
    saveTokens: (t) => { tokens = t; },
    redirectToAuthorization: (url) => o.open(url.href),
    saveCodeVerifier: (v) => { verifier = v; },
    codeVerifier: () => verifier,
  };

  try {
    if ((await auth(provider, { serverUrl: o.endpoint })) === "REDIRECT") {
      await auth(provider, { serverUrl: o.endpoint, authorizationCode: await code });
    }
    if (!tokens?.access_token) throw new Error("T3 returned no access token");
    mkdirSync(dirname(o.tokenFile), { recursive: true });
    writeFileSync(`${o.tokenFile}.tmp`, tokens.access_token, { mode: 0o600 });
    renameSync(`${o.tokenFile}.tmp`, o.tokenFile);
  } finally {
    server.close();
  }
}
