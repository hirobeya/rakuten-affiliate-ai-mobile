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


// Owner-pasted Yahoo! share URL: not a verified affiliate or destination.
// Keep the regular PR intent URL-free; only this explicit handoff can append
// a short link, and only after the owner confirms the selected item.
export function yahooOwnerLinkPost(text, pasted, confirmed, channel, fixture) {
  if (confirmed !== true || !threadsIntent(text, channel, fixture) ||
      typeof pasted !== 'string' || !/^https:\/\/yahoo\.jp\/[A-Za-z0-9]{3,64}$/.test(pasted.trim())) return null;
  const publication = text + '\n' + pasted.trim();
  return [...publication].length <= 500 ? publication : null;
}

function unique(values) {
  const all = new Set(values);
  return all.size === 1 ? [...all][0] : null;
}
export function extract(title, description = "") {
  const name = title.normalize('NFKC');
  const all = name + ' ' + description.normalize('NFKC');
  const models = s => [...s.matchAll(/(?<![A-Za-z0-9-])[A-Z]{1,8}-[A-Z0-9-]{2,20}(?![a-zA-Z0-9-])/g)]
    .map(m => m[0]).filter(v => /\d/.test(v));
  const model = unique(models(name));
  if (!model || unique(models(all)) !== model ||
      /交換用|互換|専用ケース|カバー|部品|フィルム|スタンドのみ|保護|対応機種|非対応|ではない|セット|選べる(?!\d+色)|いずれか|中古|ジャンク/.test(name)) return null;
  if (/折り(?:たた|畳)み傘/.test(name)) {
    const unit = re => unique([...all.matchAll(re)].map(m=>Number(m[1])));
    const lengthCm = unit(/(?:収納時|折りたたみ時)(?:の)?(?:全長|長さ)?[:\s]*(\d+)\s*cm/gi);
    const grams = unit(/(?:重量|重さ)[:\s]*(\d+)\s*g(?![a-z])/gi);
    const ribCm = unit(/親骨(?:の長さ)?[:\s]*(\d+)\s*cm/gi);
    if (!lengthCm || !grams || !ribCm || lengthCm > ribCm) return null;
    return {title:'折りたたみ傘 '+model,spec:{kind:'umbrella',lengthCm,grams,ribCm}};
  }
  const bottle = /水筒|ステンレスマグ|マグボトル/.test(name);
  const display = /ディスプレイ|モニター/.test(name);
  if (bottle === display) return null;
  if (bottle && /シームレスせん|せんとパッキンが一体/.test(name) &&
      !/シームレスせん.{0,6}(?:非対応|なし|では|対象外)|パッキン.{0,4}別売/.test(all)) {
    const volume = s => unique([...s.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(ml|l)(?![a-z])/ig)]
      .map(([,n,u]) => Number(n)*(u.length===1 ? 1000 : 1)));
    const ml = volume(name);
    if (ml && ml === volume(all) && Number.isSafeInteger(ml))
      return { title:'水筒 '+model, spec:{kind:'bottle',ml,integrated:true} };
  }
  if (display && !/テレビ|ノートパソコン|モニター用|モニターアーム|最大入力/.test(name)) {
    const size = s => unique([...s.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(?:型|インチ)/g)].map(m=>Number(m[1])));
    const resolution = s => unique([...s.matchAll(/(\d{3,5})\s*[×xX]\s*(\d{3,5})/g)].map(m=>m[1]+'×'+m[2]));
    const inches = size(name);
    const pixels = resolution(name);
    if (inches && inches === size(all) && pixels && pixels === resolution(all) &&
        !/非対応|入力信号のみ|表示不可/.test(all))
      return { title:'ディスプレイ '+model, spec:{kind:'display',inches,pixels} };
  }
  return null;
}


// Normal editorial posts are transferred only after the Worker revalidates the
// currently approved plan. This is not the PR intent (which requires PR).
export function threadsEditorialIntent(text, fixture) {
  if (fixture !== false || typeof text !== 'string' || !text.trim() ||
      /(?:https?:|www\.|yahoo\.jp\/|^PR\b)/iu.test(text) || [...text].length > 500) return null;
  return 'https://www.threads.com/intent/post?text=' + encodeURIComponent(text);
}

// Local, owner-scoped record of explicit user confirmations. A copied or opened
// composer is never evidence that anything was published.
export function threadsHistory(storage, owner, fixture, now = Date.now) {
  const key = 'urenavi-personal-threads-history:' + owner;
  const date = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(now());
  const list = () => {
    if (fixture !== false) return [];
    const value = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(value)) throw new Error('Invalid history');
    return value;
  };
  return {
    list,
    date,
    confirm(reviewKey, slot, text, {metadataOnly=false,editorialKey} = {}) {
      if (fixture !== false || typeof metadataOnly !== 'boolean' || !/^[a-f0-9]{64}$/.test(reviewKey) ||
          !['morning','midday','evening'].includes(slot) ||
          (editorialKey!==undefined && (slot==='evening' || typeof editorialKey!=='string' || !/^[a-f0-9]{64}$/.test(editorialKey))) ||
          (!metadataOnly && (typeof text !== 'string' || !text.trim() || [...text].length > 500))) return false;
      const records = list();
      const day=date();
      if (records.some(r=>r.date===day && r.reviewKey===reviewKey && r.slot===slot)) return true;
      // API/web-derived results can record the owner's act of confirmation
      // without persisting provider content, title, URL or publication text.
      const entry=metadataOnly ? {date:day,reviewKey,slot,metadataOnly:true} : {date:day,reviewKey,slot,text};
      // Only the independently written, non-advertising morning/midday
      // text gets a digest; do not persist a fingerprint of the PR itself.
      if (editorialKey!==undefined) entry.editorialKey=editorialKey;
      storage.setItem(key, JSON.stringify([entry, ...records].slice(0, 180)));
      return true;
    }
  };
}

// Keep one reviewed daily input, never a provider API original or affiliate URL.
// A signed independent match is owner-, target- and grant-bound, not a login token.
// Reopening always re-runs the Worker review, not a cached publication.
export function threadsDraft(storage, owner, fixture, now = Date.now) {
  const key = 'urenavi-personal-threads-draft:' + owner;
  const date = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(now());
  const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[^/?#]+\/[^/?#]+\.html$/u;
  const text = (s,n) => typeof s === 'string' && s.length > 0 && s.length <= n;
  function sanitize(input) {
    if (fixture !== false || input?.channel !== 'threads') return null;
    const {provider} = input;
    if (!['yahoo','rakuten'].includes(provider)) return null;
    if (input.input === 'C' && typeof input.target === 'string' && (provider === 'yahoo' && listing.test(input.target) || provider === 'rakuten' && /^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/$/.test(input.target) && (typeof input.webProof === 'string'||input.match!==undefined))) {
      const clean = {input:'C',provider,target:input.target,channel:'threads'};
      if (input.webProof !== undefined) {
        // Signed, owner-bound independent factual proof only; no API originals,
        // affiliation URL, credentials, or cached publication text.
        if (input.match !== undefined || typeof input.webProof !== 'string' ||
            input.webProof.length>8000 || !/^(?:(?:wikidata-public-v1|energy-public-v1)\.)?[\w-]+\.[a-f0-9]{64}$/.test(input.webProof)) return null;
        return {...clean,webProof:input.webProof};
      }
      if (input.match === undefined) return clean;
      const m = input.match;
      if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length !== 2 ||
          typeof m.signature !== 'string' || !/^[a-f0-9]{64}$/.test(m.signature)) return null;
      if (typeof m.modelEvidence==='string' && /^[a-f0-9]{64}$/.test(m.modelEvidence))
        return {...clean,match:{modelEvidence:m.modelEvidence,signature:m.signature}};
      if (typeof m.gtin!=='string'||!/^(?:\d{8}|\d{13})$/.test(m.gtin))return null;
      return {...clean,match:{gtin:m.gtin,signature:m.signature}};
    }
    if (input.input !== 'B' || input.confirmed !== true) return null;
    if (input.selection) {
      const {local,title,spec} = input.selection;
      if (provider !== 'yahoo' || local !== true || !listing.test(input.target) || !text(title,120) || !spec ||
          (!['bottle','display','umbrella'].includes(spec.kind) && !validateGeneric(title,spec)) || JSON.stringify(spec).length > 600) return null;
      return {input:'B',provider,target:input.target,channel:'threads',confirmed:true,selection:{local:true,title,spec}};
    }
    if (!text(input.title,120) || !text(input.fact,600) || !text(input.edited,600)) return null;
    return {input:'B',provider,channel:'threads',confirmed:true,title:input.title,fact:input.fact,edited:input.edited};
  }
  return {
    load() {
      if (fixture !== false) return null;
      const record = JSON.parse(storage.getItem(key) ?? 'null');
      if (!record || record.date !== date()) return null;
      return sanitize(record.input);
    },
    save(input) {
      const clean = sanitize(input);
      if (!clean) return false;
      storage.setItem(key,JSON.stringify({date:date(),input:clean}));
      return true;
    },
    clear() { if (fixture === false) storage.removeItem(key); }
  };
}

// Owner-supplied independent specification notes, not catalogue API originals.
// Only measured, explicitly labelled fields are accepted across categories.
const positiveMeasure = '(?:[1-9]\\d*(?:\\.\\d+)?|0\\.\\d*[1-9]\\d*)';
// Explicit independent capabilities: no inferred function from product name or measurements.
const capabilityPattern = /^(?:左右(?:どちら側)?から(?:でも)?(?:水量|残量|温度|充電残量)を確認できる|(?:高さ|角度|高さと角度|角度と高さ)を調整できる|折りたたんで収納できる|積み重ねて収納できる|吊り下げて収納できる|マグネットで固定できる|仕切りの位置を変更できる|食器洗い乾燥機で洗える|長さを調整できる|(?:ふた|カバー|取っ手|仕切り|トレー)を取り外せる)$/u;
const genericFields = {
  '機能': capabilityPattern,
  '重量': new RegExp('^(?:約)?'+positiveMeasure+'\\s*(?:g|kg)$','i'),
  '容量': new RegExp('^(?:約)?'+positiveMeasure+'\\s*(?:mL|L)$','i'),
  '外寸': new RegExp('^(?:約)?幅\\s*'+positiveMeasure+'\\s*×\\s*奥行\\s*'+positiveMeasure+'\\s*×\\s*高さ\\s*'+positiveMeasure+'\\s*(?:mm|cm)$','i')
};
const validField = field => field && Object.keys(field).length === 2 &&
  typeof field.label === 'string' && Object.hasOwn(genericFields,field.label) &&
  typeof field.value === 'string' && field.value.length <= 64 && genericFields[field.label].test(field.value);
export function genericMeasures(spec) {
  if (!spec || !validField(spec.field)) return null;
  const rest = Object.hasOwn(spec,'additional') ? spec.additional : [];
  if (!Array.isArray(rest) || rest.length > 3 || !rest.every(validField)) return null;
  const fields = [spec.field,...rest];
  return new Set(fields.map(f=>f.label)).size === fields.length ? fields : null;
}
const modelPattern = /^[A-Z][A-Z0-9-]{2,23}$/;
const validModel = model => typeof model === 'string' && modelPattern.test(model) && /\d/.test(model);
const validSpecModel = model => validModel(model)||typeof model==='string'&&/^\d{4,12}$/.test(model);
const modelTokens = value => value.normalize('NFKC').toUpperCase().match(/[A-Z0-9-]+/g) ?? [];
export function validateGeneric(title,spec,allowNumeric=false) {
  return typeof title === 'string' && title.length <= 100 && title === title.normalize('NFKC').trim() &&
    !/[\p{Cc}\p{Cf}:<>]|https?|www\.|交換用|互換|中古|ジャンク|専用ケース/u.test(title) &&
    spec?.kind === 'generic' && Object.keys(spec).every(k=>['kind','model','field','additional'].includes(k)) && (allowNumeric?validSpecModel(spec.model):validModel(spec.model)) &&
    modelTokens(title).includes(spec.model) && Boolean(genericMeasures(spec));
}
export function extractOwnerSpec(note, listingTitle) {
  if (typeof note !== 'string' || note.length > 3000 || typeof listingTitle !== 'string') return null;
  const rows = note.normalize('NFKC').trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const facts = new Map();
  for (const row of rows) {
    const match = row.match(/^([^:]+):\s*(.+)$/);
    if (!match || facts.has(match[1].trim())) return null;
    const key = match[1].trim();
    if (!['商品名','型番',...Object.keys(genericFields)].includes(key)) return null;
    facts.set(key,match[2].trim());
  }
  const title = facts.get('商品名'), model = facts.get('型番')?.toUpperCase();
  if (!title || !validModel(model) || !modelTokens(listingTitle).includes(model) ||
      /交換用|互換|中古|ジャンク|専用ケース|対応機種/.test(listingTitle)) return null;
  const fields = [...facts].filter(([k])=>Object.hasOwn(genericFields,k));
  if (!fields.length || fields.some(([label,value])=>!genericFields[label].test(value))) return null;
  // Retain every independently confirmed measurement, with a single primary attribute for topic selection.
  const ordered = ['機能','外寸','容量','重量'].filter(k=>facts.has(k)).map(label=>({label,value:facts.get(label)}));
  const [field,...additional] = ordered;
  const spec = {kind:'generic',model,field,...(additional.length ? {additional} : {})};
  return validateGeneric(title,spec) ? {title,spec,fact:ordered.map(f=>f.label+' '+f.value).join('。')} : null;
}

