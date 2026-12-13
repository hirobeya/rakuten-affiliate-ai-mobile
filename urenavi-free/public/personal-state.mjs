const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function personalStorage(storage, owner, now = Date.now) {
  const draftKey = 'urenavi-personal-draft:' + owner;
  const pendingKey = 'urenavi-personal-pending:' + owner;
  const read = key => JSON.parse(storage.getItem(key) ?? 'null');

  function pending() {
    const record = read(pendingKey);
    if (record === null) return null;
    if (!uuid.test(record.operationId) || (record.epoch !== null && !uuid.test(record.epoch))) {
      throw new Error('Invalid pending operation receipt');
    }
    return record;
  }

  function writePending(record) {
    storage.setItem(pendingKey, JSON.stringify({ operationId: record.operationId, epoch: record.epoch }));
  }

  return {
    loadDraft() {
      const draft = read(draftKey);
      if (draft?.operationId && uuid.test(draft.operationId) && !pending()) {
        writePending({ operationId: draft.operationId, epoch: null });
      }
      if (!draft || draft.expires <= now()) {
        storage.removeItem(draftKey);
        return {};
      }
      const { operationId, ...rest } = draft;
      return rest;
    },
    saveDraft(draft) { storage.setItem(draftKey, JSON.stringify({ ...draft, expires: now() + 86400000 })); },
    clearDraft() { storage.removeItem(draftKey); },
    pending,
    begin(operationId, epoch) {
      if (!uuid.test(operationId) || !uuid.test(epoch) || pending()) return false;
      writePending({ operationId, epoch });
      return true;
    },
    finish(record, receipt) {
      const active = pending();
      if (active?.operationId !== record.operationId || active.epoch !== record.epoch ||
          receipt.operationId !== record.operationId || (record.epoch !== null && record.epoch !== receipt.epoch)) return false;
      if (receipt.outcome !== 'saved' && receipt.outcome !== 'rejected') return false;
      // Remove a legacy UUID before deleting its migrated copy so the stale draft cannot revive it.
      const previous = read(draftKey);
      if (previous?.operationId === record.operationId) {
        delete previous.operationId;
        storage.setItem(draftKey, JSON.stringify(previous));
      }
      storage.removeItem(pendingKey);
      return true;
    }
  };
}

// Only the approved publication text belongs in the external composer.
export function threadsIntent(text, channel, fixture) {
  if (fixture !== false || channel !== 'threads' || typeof text !== 'string' ||
      !/^PR\n{1,2}\S/u.test(text) || /(?:https?:\/\/|www\.|yahoo\.jp\/)/iu.test(text) ||
      Array.from(text).length > 500) return null;
  return 'https://www.threads.com/intent/post?text=' + encodeURIComponent(text);
}
