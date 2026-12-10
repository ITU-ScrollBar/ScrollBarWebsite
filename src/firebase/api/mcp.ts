import { auth } from "..";

export type McpRequestInfo = { client: string; redirectHost: string };

// What the consent screen shows, read from the stored request so a crafted link can't fake it.
export const getMcpRequest = async (requestId: string): Promise<McpRequestInfo> => {
  const response = await fetch(`/mcp/request/${encodeURIComponent(requestId)}`);
  if (!response.ok) {
    throw new Error((await response.text()) || "Unable to load the sign-in request.");
  }
  return (await response.json()) as McpRequestInfo;
};

// Approves an AI tool's sign-in request (see functions/src/mcp) and returns where to send the browser next.
export const approveMcpRequest = async (requestId: string): Promise<string> => {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error("You must be signed in to connect an AI tool.");
  }

  // Same origin on purpose: Hosting routes /mcp/** to the mcp function, which issued this request.
  const response = await fetch("/mcp/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ request: requestId }),
  });
  if (!response.ok) {
    throw new Error((await response.text()) || "Unable to connect the AI tool.");
  }
  return ((await response.json()) as { redirect: string }).redirect;
};
