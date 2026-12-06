import sourceCopy from '../../lib/urenavi-core/source-purchase-relations.js';
import safety from '../../public/fact-safety.js';
import quality from '../../public/purchase-copy-quality.js';

const channels = new Set(['room', 'threads', 'instagram']);
const control = /[\p{Cc}\p{Cf}]/u;
const risk = /(?:使ってみた|愛用|買ってよかった|使用済|実際に使|完治|治る|絶対|最安|必ず|100%)/u;
const line = s => typeof s === 'string' ? s.normalize('NFKC').trim() : '';

export function sourceContract(body, permissions = {}) {
  const title = line(body.title);
  const fact = line(body.fact);
  const valid = title && title.length <= 120 && fact && fact.length <= 600 &&
    !control.test(title) && !control.test(fact) && !risk.test(fact);
  if (!valid || !['A', 'B'].includes(body.input)) return null;
  if (body.input === 'A' && (!permissions.analysis || !permissions.generation)) return null;
  if (body.input === 'B' && body.confirmed !== true) return null;
  return { title, fact, input: body.input, publication: body.input === 'B' || permissions.social === true };
}

export function copyResult(body, permissions) {
  const input = sourceContract(body, permissions);
  if (!input || !channels.has(body.channel)) return null;
  const item = { itemName: input.title, itemCaption: input.fact };
  const identity = sourceCopy.declaredProductName(item) || (input.input === 'B' ? input.title : '');
  const diagnostics = {};
  const draft = sourceCopy.composeSourceCopy(item, identity, { inputOwner: true, diagnostics });
  const original = draft?.text ?? null;
  const edited = body.edited === undefined ? original : line(body.edited);
  // Approval is limited to source-supported lines or lines already reviewed by the local engine.
  const licensed = new Set([input.title, input.fact, ...(original ?? '').split('\n')].map(line));
  const supported = Boolean(edited) && edited.split('\n').every(value => licensed.has(line(value)));
  const acceptable = supported && !risk.test(edited) && !quality.catalogueOnly(edited) &&
    safety.guardUnsupportedBenefitCopy(item, edited) === edited;
  return {
    input: input.input,
    original, draftState: original ? 'generated' : (diagnostics.reviewRejected ? 'review-rejected' : 'insufficient-draft'),
    text: acceptable && input.publication ? ['PR', edited].join(body.channel === 'threads' ? '\n' : '\n\n') : null
  };
}
