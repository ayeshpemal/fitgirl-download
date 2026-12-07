/**
 * Resolves any queued items in targetIds that do not yet have a finalUrl,
 * updating the store and notifying the renderer as items resolve.
 */
async function resolveMissingQueueUrls({ store, resolver, sendToMain, targetIds }) {
  const currentItems = store.list().filter((item) => targetIds.has(item.id));
  const unresolved = currentItems.filter((item) => !item.finalUrl);

  if (unresolved.length > 0) {
    for (const item of unresolved) {
      store.updateItem(item.id, { status: 'Resolving', resolveError: null }, { persist: false });
    }
    sendToMain('download:updated', store.list());

    const resolvedResults = await resolver.resolveAll(unresolved);
    for (const result of resolvedResults) {
      if (result.resolved && result.finalUrl) {
        store.updateItem(result.id, {
          finalUrl: result.finalUrl,
          filename: result.filename || result.text,
          status: 'Ready',
          resolveError: null
        });
      } else {
        store.updateItem(result.id, {
          status: 'Failed',
          resolveError: result.resolveError || 'Could not resolve final URL'
        });
      }
    }
    sendToMain('download:updated', store.list());
  }

  return store.list().filter((item) => targetIds.has(item.id));
}

module.exports = { resolveMissingQueueUrls };

