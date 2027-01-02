import { explicitApiRelation } from './api-copy.mjs';
import { editorialDraft } from './editorial.mjs';
import sourceCopy from '../../lib/urenavi-core/source-purchase-relations.js';
import safety from '../../public/fact-safety.js';
import quality from '../../public/purchase-copy-quality.js';

const channels = new Set(['room', 'threads', 'instagram']);
const control = /[\p{Cc}\p{Cf}]/u;
const editControl = /[\p{Cf}\u0000-\u0009\u000b-\u001f\u007f]/u;
const risk = /(?:使ってみた|愛用|買ってよかった|使用済|実際に使|完治|治る|絶対|最安|必ず|100%)/u;
const line = s => typeof s === 'string' ? s.normalize('NFKC').trim() : '';

function publicationText(body, text) {
  if (body.channel !== 'threads') return 'PR\n\n' + text;
  if (body.provider === 'yahoo') return ['PR', text, '▼Yahoo!ショッピングで見る'].join('\n\n');
  if (body.provider === 'rakuten' && (body.webProof||body.match||body.catalogProof)) return ['PR', text, '▼楽天市場で見る'].join('\n\n');
  return 'PR\n' + text;
}

function equivalentLine(value) {
  return line(value)
    .replace(/(ので|ため|ことで|により)[,、]/gu, '$1')
    .replace(/(やすい|にくい)です(?=[。.]?$)/u, '$1')
    .replace(/[。.]$/u, '');
}

export function copyResult(body, source) {
  if (!source || !channels.has(body.channel)) return null;
  const { input, origin, permissions } = source;
  if (input === 'A' && (!['fixture','api'].includes(origin) || !permissions?.analysis || !permissions.generation)) return null;
  if (input === 'B' && origin !== 'owner') return null;

  const title = line(source.title);
  const fact = line(source.fact);
  if (!title || title.length > 120 || !fact || fact.length > (origin === 'api' ? 4000 : 600) ||
      control.test(title) || editControl.test(fact) || risk.test(title) || (origin !== 'api' && risk.test(fact))) return null;

  const item = { itemName: title, itemCaption: fact };
  if (input === 'C' || source.assisted) {
    const original = source.assisted ? source.text : editorialDraft(source);
    if (!original || (body.edited !== undefined && body.edited !== original) ||
        risk.test(original) || quality.catalogueOnly(original) ||
        safety.guardUnsupportedBenefitCopy(item, original) !== original) return null;
    return { input, original, title, evidence:source.fact, maker: source.maker, ...(source.sources ? {sources:source.sources} : {}), draftState: 'generated',
      text: publicationText(body, original) };
  }
  if (!['A', 'B'].includes(input)) return null;
  const identity = sourceCopy.declaredProductName(item) || (input === 'B' ? title : '');
  const diagnostics = {};
  const draft = sourceCopy.composeSourceCopy(item, identity, { inputOwner: input === 'B', providerEvidence: input === 'A', diagnostics }) ??
    (origin === 'api' ? explicitApiRelation(item) : null);
  const original = draft?.text ?? null;
  const edited = body.edited === undefined ? original : line(body.edited);
  const reviewedLines = new Set((original ?? '').split('\n').map(equivalentLine).filter(Boolean));
  // Keep the old engine's reviewed claims intact and allow only punctuation and equivalent polite phrasing.
  const lines = edited?.split('\n').map(equivalentLine).filter(Boolean) ?? [];
  const claims = [...reviewedLines].filter(value => value !== equivalentLine(identity) && !value.startsWith('※'));
  const supported = lines.some(value => claims.includes(value)) && lines.every(value => reviewedLines.has(value));
  const acceptable = supported && !editControl.test(edited) && !risk.test(edited) && !quality.catalogueOnly(edited) &&
    safety.guardUnsupportedBenefitCopy(item, edited) === edited;
  const publication = input === 'B' || permissions?.social === true;
  return {
    input, original, ...(origin === 'api' ? {title, evidence:draft?.proof?.literal?.quote ?? draft?.proof?.benefit?.quote ?? ''} : {}), draftState: original ? 'generated' : (diagnostics.reviewRejected ? 'review-rejected' : 'insufficient-draft'),
    text: acceptable && publication ? publicationText(body, edited) : null
  };
}

