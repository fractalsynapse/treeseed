export async function loadPublishingView<Fields = object>(
  locals: unknown, operation: string, request: Request, params: Record<string, string | undefined>, outgoing: Response,
) {
  const { publishingRequest } = locals as {
    publishingRequest(operation: string, request: Request, params: Record<string, string | undefined>): Promise<Response>;
  };
  const response = await publishingRequest(operation, request, params);
  if (response.headers.get('X-Treeseed-View') !== 'publishing') return response;
  for (const [name, value] of response.headers) {
    if (name !== 'content-type' && name !== 'x-treeseed-view') outgoing.headers.set(name, value);
  }
  return { ...(await response.json() as { title: string; body: string; signedIn: boolean } & Fields), status: response.status };
}
