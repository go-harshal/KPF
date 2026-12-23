// Opens an order's GST invoice (M22). The PDF is fetched with the person's own sign-in into the app's private cache and handed to the
// phone's PDF viewer, from where it can be saved or shared. The download library is loaded only when someone asks for an invoice.
const folder = blobs => `${blobs.fs.dirs.CacheDir}/invoices`;
const library = () => {
  const loaded = require('react-native-blob-util');
  return loaded.default ?? loaded;
};

/** Removes the invoices kept on the phone; called on sign-out. */
export async function clearInvoices() {
  try {
    const blobs = library();
    await blobs.fs.unlink(folder(blobs));
  } catch {
    // Nothing was saved, or the phone would not delete it: sign-out carries on.
  }
}

export async function openInvoice(api, { invoiceId, invoiceNumber, language }) {
  // An ordinary call first: it renews an expired sign-in, and says plainly when there is no connection.
  const meta = await api.get(`/invoices/${encodeURIComponent(invoiceId)}`, { auth: 'required' });
  if (!meta.ok) return meta.code === 'NETWORK' || meta.code === 'TIMEOUT' ? 'NETWORK' : 'FAILED';
  const source = api.fileSource(`/invoices/${encodeURIComponent(invoiceId)}/download?language=${language === 'hi' ? 'hi' : 'en'}`);
  if (!source) return 'FAILED';
  let path;
  let blobs;
  try {
    blobs = library();
    const name = `${String(invoiceNumber ?? invoiceId).replace(/[^A-Za-z0-9-]/g, '-')}${language === 'hi' ? '-hi' : ''}.pdf`;
    path = `${folder(blobs)}/${name}`;
    const res = await blobs.config({ path }).fetch('GET', source.uri, source.headers);
    if (res.info().status !== 200) {
      await blobs.fs.unlink(path).catch(() => {});
      return 'FAILED';
    }
  } catch {
    return 'NETWORK';
  }
  try {
    await blobs.open.file(path, { mime: 'application/pdf' });
  } catch {
    return 'NO_VIEWER';
  }
  return 'OPENED';
}
