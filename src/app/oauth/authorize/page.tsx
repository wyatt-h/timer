import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Card } from "@/components/ui/card";
import { ConnectForm } from "@/components/mcp/connect-form";
import { getClient } from "@/lib/server/mcp-store";

/*
 * The page an MCP client (Claude) opens when someone adds the Timer connector.
 * Everything in the query string is checked against the registered client
 * before the form is shown, so the browser is only ever sent back to a
 * redirect URI that client registered.
 */

export const metadata: Metadata = { title: "Connect to Timer" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function Problem({ message }: { message: string }) {
  return (
    <Card className="mt-12 grid justify-items-center gap-3 p-6 text-center">
      <AlertCircle className="text-over" size={28} aria-hidden />
      <h1 className="text-[22px] font-semibold tracking-[-0.04em]">Can’t connect</h1>
      <p className="text-[14px] leading-relaxed text-text-muted">{message}</p>
    </Card>
  );
}

async function loadClient(clientId: string) {
  try {
    return await getClient(clientId);
  } catch {
    return null;
  }
}

export default async function AuthorizePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const clientId = first(params.client_id) ?? "";
  const redirectUri = first(params.redirect_uri) ?? "";
  const codeChallenge = first(params.code_challenge) ?? "";
  const method = first(params.code_challenge_method) ?? "";
  const state = first(params.state);
  const responseType = first(params.response_type);

  let body: React.ReactNode;
  const client = /^[0-9a-f-]{36}$/i.test(clientId) ? await loadClient(clientId) : null;

  if (!client || !client.redirectUris.includes(redirectUri)) {
    body = <Problem message="This connection request isn’t valid. Start again from the app you were connecting." />;
  } else if (responseType !== "code" || method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    body = <Problem message="This app asked to connect in a way Timer doesn’t support." />;
  } else {
    body = (
      <ConnectForm
        clientId={clientId}
        clientName={client.clientName}
        redirectHost={new URL(redirectUri).host}
        redirectUri={redirectUri}
        codeChallenge={codeChallenge}
        state={state}
      />
    );
  }

  return (
    <main className="min-h-svh bg-paper px-5 py-8" id="main">
      <div className="mx-auto w-[min(480px,100%)]">
        <BrandMark />
        {body}
      </div>
    </main>
  );
}
