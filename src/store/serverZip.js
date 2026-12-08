/**
 * Server mode: a folder or selection downloaded as one .zip the server streams (any size; nothing is built in this
 * tab's memory). Files whose current bytes the server stores are read there; the rest (documents edited in the app,
 * uploads still on their way) are made here one at a time with blobOf and sent first.
 */
import { serverApi, zipUrl } from '../data/storage/serverApi';
import { blobRegistry } from './DriveStore';

/**
 * files: [{ it, path }] and empty: ['Folder/'] (selectors.zipPlan). link: the share-link token when downloading
 * through a link. onProgress(done, total) while files are sent. Resolves to the address to download.
 */
export async function prepareServerZip({ name, files, empty, link = null, blobOf, onProgress }) {
  const entries = files.map((f) => ({ path: f.path, id: f.it.id, ...(blobRegistry.storedEtag(f.it.id) ? {} : { local: true }) }));
  const job = await serverApi.zipStart({ name, entries, empty, ...(link ? { link } : {}) });
  let done = 0;
  for (const i of job.need) {
    const blob = await blobOf(files[i].it); // eslint-disable-line no-await-in-loop
    await serverApi.zipPart(job.id, i, blob); // eslint-disable-line no-await-in-loop
    onProgress?.(++done, job.need.length);
  }
  return zipUrl(job.id);
}
