// Sends a public page's request to the portal's own relay. Never throws.
export async function call(path, { method = 'POST', body, idempotencyKey } = {}) {
  try {
    const res = await fetch(path, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, code: data?.code ?? null, data: data?.data ?? null };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK', data: null };
  }
}
