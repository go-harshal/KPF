// Getting a ready export file with the person's own session and saving it from memory; it is never put in a link anyone else could open.
export const fetchExportFile = (id) => fetchFile(`/bff/api/admin/exports/${encodeURIComponent(id)}/download`);

export async function fetchFile(path) {
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  }
  if (res.ok) return { ok: true, status: 200, blob: await res.blob() };
  const body = await res.json().catch(() => null);
  return { ok: false, status: res.status, code: body?.code ?? null };
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
