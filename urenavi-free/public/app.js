'use strict';

const find = id => document.getElementById(id);
const results = find('results');
const status = find('status');
const panel = find('panel');
const selected = new Map();
const favoriteProducts = new Map();
const personalMode = document.body.dataset.personalFixture;
const favoriteKey = personalMode === 'true' ? 'urenavi-personal-fixtures-v2' :
  personalMode === 'false' ? 'urenavi-personal-fixture-favorites-v1' : 'urenavi-free-favorites-v1';
const codePattern = /^(?:[\w-]{1,64}:[\w-]{1,80}|yahoo\/[\w-]{1,160})$/;
const formatter = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', timeZone: 'Asia/Tokyo' });
const yen = value => value.toLocaleString('ja-JP') + '円';
let currentRequest;
let personalSearchBusy=false;
let rakutenHandoff=false;
let rakutenProxyAvailable=false;
let leavingForRakuten=false;
function selectedProvider(){return find('personal-provider')?.value || null;}
function useRakutenHandoff(query,provider){return rakutenHandoff&&!available.rakuten&&(provider==='rakuten'||(!provider&&selectedProvider()==='rakuten'))&&['search','popular','budget','commission'].includes(query.mode)&&typeof query.keyword==='string'&&Boolean(query.keyword.trim());}
let personalCandidates = [];
const randomUsed = new Set();
const discoveryKeywords = new Set();
// The owner's ROOM is about practical everyday goods. Rotate lifestyle
// categories without narrowing manual search or changing evidence thresholds.
const discoveryGroups=[
  ['水筒','キッチンスケール','キッチンペーパーホルダー','保存容器','調理器具','弁当箱','水切りラック'],
  ['収納ボックス','引き出し収納','収納ラック','仕切りケース','圧縮袋','ケーブル収納'],
  ['電動掃除ブラシ','洗濯ネット','掃除ブラシ','フローリングワイパー','洗濯ハンガー','室内物干し'],
  ['折りたたみ傘','携帯工具','保冷バッグ','詰め替えボトル','スマホスタンド','針なしホッチキス'],
  ['電気ケトル','衣類スチーマー','デスクライト','モバイルモニター','炊飯器','電子レンジ','冷蔵庫','シーリングライト','LED電球','テレビ']
];
const discoveryTopics=discoveryGroups.flat();
const discoveryDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
let discoveryDay=discoveryDate();
function nextDiscoveryTopic() {
  const day=discoveryDate();
  if (day!==discoveryDay) {discoveryDay=day;discoveryKeywords.clear();}
  // Only app-authored search topics are stored, not catalogue products or proof.
  try {
    const history=JSON.parse(localStorage.getItem('urenavi-personal-discovery-topics-v1')||'null');
    if(history?.day===day && Array.isArray(history.topics)) for(const topic of history.topics) if(discoveryTopics.includes(topic)) discoveryKeywords.add(topic);
  } catch {}
  // In each five-topic cycle, four daily-goods areas precede one appliance.
  // Exhausted groups do not create duplicate searches or automatic retries.
  const start=discoveryKeywords.size%discoveryGroups.length;
  let remaining=[];
  for(let offset=0;offset<discoveryGroups.length;offset++){
    remaining=discoveryGroups[(start+offset)%discoveryGroups.length].filter(topic=>!discoveryKeywords.has(topic));
    if(remaining.length)break;
  }
  if(!remaining.length) return null;
  const keyword=remaining[Math.floor(Math.random()*remaining.length)];
  discoveryKeywords.add(keyword);
  try {localStorage.setItem('urenavi-personal-discovery-topics-v1',JSON.stringify({day,topics:[...discoveryKeywords]}));} catch {}
  return keyword;
}
const available = {};

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function savedCodes() {
  try {
    const value = JSON.parse(localStorage.getItem(favoriteKey) || '[]');
    return Array.isArray(value) ? value.filter(code => typeof code === 'string' && codePattern.test(code) &&
      (personalMode !== 'false' || !/^(?:fixture:|yahoo\/fixture_)/.test(code))).slice(0, 30) : [];
  } catch {
    return [];
  }
}

function track(product, event) {
  const token = event === 'view' ? product.viewToken : product.clickToken;
  if (!token || product.expires <= Date.now()) return;
  fetch('/api/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, code: product.code, expires: product.expires, token }),
    keepalive: true
  }).catch(() => {});
}

function buyLink(product) {
  if (!product.productUrl) return element('span', '検証用リンクなし', 'meta');
  if (product.source === 'yahoo') {
    const link = element('a', 'Yahoo!ショッピングで見る', 'buy');
    link.href = product.productUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }
  if ((!product.affiliateUrl && !product.productUrl) || product.expires <= Date.now()) return element('span', '購入リンクを表示できません。', 'meta');
  const link = element('a', '楽天市場で見る', 'buy');
  link.href = product.affiliateUrl || product.productUrl;
  link.target = '_blank';
  link.rel = product.affiliateUrl ? 'sponsored noopener' : 'noopener noreferrer';
  link.addEventListener('click', event => {
    if (product.expires <= Date.now()) {
      event.preventDefault();
      link.replaceWith(element('span', '商品情報の表示期限が切れました。再検索してください。', 'meta'));
      return;
    }
    track(product, 'click');
  });
  return link;
}

function showPanel(title, body) {
  find('panel-title').textContent = title;
  find('panel-body').replaceChildren(body);
  if (!panel.open) panel.showModal();
}

function review(product) {
  const parts = [];
  if (product.reviews > 0 && Number.isFinite(product.rating)) parts.push(product.rating + ' / 5');
  if (Number.isFinite(product.reviews)) parts.push(product.reviews.toLocaleString('ja-JP') + '件');
  return parts.join(' ｜ ') || 'レビュー情報なし';
}

function productImage(product, size = 146) {
  if (!product.imageUrl) return null;
  const image = element('img', undefined, 'product-image');
  image.alt = product.title;
  image.width = size;
  image.height = size;
  image.loading = size === 104 ? 'eager' : 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    const fallback = element('span', '画像を表示できません', 'image-unavailable');
    image.replaceWith(fallback);
  }, { once: true });
  image.src = product.imageUrl;
  return image;
}

function descriptionText(value) {
  return String(value).replace(/<br\s*\/?\s*>/gi, '\n');
}

function favoriteCodeFor(product) {
  return product.source === 'yahoo' ? 'yahoo/' + product.sourceCode : product.code;
}

function detail(product) {
  const body = element('div');
  body.append(element('h3', product.title), element('p', yen(product.price), 'money'),
    element('p', (product.shop || 'ショップ名未取得') + ' ｜ ' + review(product), 'meta'));
  const image = productImage(product);
  if (image) body.append(image);
  if (product.description) body.append(element('p', descriptionText(product.description), 'product-description'));
  else if (product.source === 'yahoo') body.append(element('p', '商品説明はYahoo!ショッピングの商品ページでご確認ください。', 'meta'));
  body.append(element('p', sourceName(product.source) + ' ｜ ' + dateLabel(product.fetchedAt), 'meta'), buyLink(product));
  showPanel('商品情報', body);
  track(product, 'view');
}

const sourceName = source => source === 'yahoo' ? 'Yahoo!ショッピング' : '楽天市場';

function dateLabel(value) {
  return Number.isFinite(Date.parse(value)) ? formatter.format(new Date(value)) + '（日本時間）' : '取得日時不明';
}

let preparationBusy=false;
async function prepareProduct(product,automaticOnly=false) {
  if (preparationBusy) return {ok:false,outcome:'stopped'};
  if (document.body.dataset.personalReady!=='true') {
    status.textContent='投稿準備を読み込み中です。';return {ok:false,outcome:'stopped'};
  }
  preparationBusy=true;
  status.textContent='商品仕様を確認し、紹介文とThreads投稿を作成中です…';
  try {
    const result=await new Promise(resolve=>dispatchEvent(new CustomEvent('urenavi-personal-select', {detail:{
      selection:product.selection,identityState:product.identityState,source:product.source,title:product.title,itemKey:favoriteCodeFor(product),
      productUrl:product.productUrl,affiliateUrl:product.affiliateUrl,rakutenLinkProof:product.rakutenLinkProof,copyFixtureRef:product.copyFixtureRef,
      automaticOnly,finish:(ok,message,outcome)=>resolve({ok,message,outcome})
    }})));
    if (!result.ok) randomUsed.add(product.selection?.modelKey ?? product.code);
    status.textContent=result.ok?'商品紹介文と投稿文を作成しました。':(result.message||'紹介文を作成できませんでした。');
    return result;
  } finally {preparationBusy=false;}
}
function renderProduct(product, mode) {
  const card = element('article');
  const source = sourceName(product.source);
  const info = element('p', product.rank ? product.rank + '位' + (product.rankGain ? '（' + product.rankGain + '位上昇）' : '') + ' ｜ ' + source : source, 'meta');
  if (product.displayRank) card.append(element('p', '取得候補内 ' + product.displayRank + '位', 'meta'));
  card.append(info);
  const summary = element('div', undefined, 'product-summary');
  const image = productImage(product, 104);
  if (image) summary.append(image);
  const copy = element('div', undefined, 'product-copy');
  copy.append(element('h3', product.title), element('p', yen(product.price), 'money'),
    element('p', (product.shop || 'ショップ名未取得') + ' ｜ ' + review(product), 'meta'));
  summary.append(copy);
  card.append(summary);
  if (product.estimatedCommission !== null && mode === 'commission') {
    card.append(element('p', '推定報酬 ' + yen(product.estimatedCommission) + '・確定報酬は楽天のレポートで確認', 'meta'));
  }

  if (mode === 'rate' && Number.isFinite(product.rate)) card.append(element('p', 'API掲載料率 ' + product.rate + '%', 'meta'));

  const actions = element('div', undefined, 'actions');
  const favoriteCode = favoriteCodeFor(product);
  const favorite = button('お気に入り', () => {
    const codes = new Set(savedCodes());
    if (codes.has(favoriteCode)) codes.delete(favoriteCode);
    else if (codes.size < 30) codes.add(favoriteCode);
    else {
      status.textContent = 'お気に入りは30件まで保存できます。';
      return;
    }
    try {
      localStorage.setItem(favoriteKey, JSON.stringify([...codes]));
      favorite.setAttribute('aria-pressed', String(codes.has(favoriteCode)));
      if (codes.has(favoriteCode)) favoriteProducts.set(favoriteCode, product);
      else favoriteProducts.delete(favoriteCode);
    } catch {
      status.textContent = 'このブラウザにお気に入りを保存できませんでした。';
    }
  });
  favorite.setAttribute('aria-pressed', String(savedCodes().includes(favoriteCode)));
  favorite.disabled = !codePattern.test(favoriteCode);

  const compare = button('比較に追加', () => {
    if (selected.has(product.code)) selected.delete(product.code);
    else if (selected.size < 3) selected.set(product.code, product);
    else {
      status.textContent = '一度に比較できる商品は3件までです。';
      return;
    }
    compare.setAttribute('aria-pressed', String(selected.has(product.code)));
    updateCompare();
  });
  compare.setAttribute('aria-pressed', String(selected.has(product.code)));
  actions.append(button('商品情報', () => detail(product)), favorite, compare, buyLink(product));
  if (find('personal-section')) actions.append(button('投稿準備', () => prepareProduct(product)));

  card.append(actions);
  return card;
}

function updateCompare() {
  find('compare-bar').hidden = selected.size === 0;
  find('compare').textContent = '選んだ商品を比較（' + selected.size + '件）';
  find('compare').disabled = selected.size < 2;
}

find('compare').addEventListener('click', () => {
  const body = element('div', undefined, 'comparison');
  const table = element('table');
  const products = [...selected.values()];
  const productRow = element('tr');
  const productHeading = element('th', '商品');
  productHeading.scope = 'row';
  productRow.append(productHeading);
  for (const product of products) {
    const cell = element('td', undefined, 'compare-product');
    const image = productImage(product, 72);
    if (image) cell.append(image);
    const name = element('span', product.title, 'compare-name');
    cell.append(name, button('全文', () => {
      name.classList.toggle('expanded');
    }));
    productRow.append(cell);
  }
  table.append(productRow);
  for (const [label, getter] of [
    ['価格', item => yen(item.price)], ['レビュー', review], ['取得元', item => sourceName(item.source)], ['取得日時', item => dateLabel(item.fetchedAt)],
    ['販売ショップ', item => item.shop || 'ショップ名未取得']
  ]) {
    const row = element('tr');
    const heading = element('th', label);
    heading.scope = 'row';
    row.append(heading, ...products.map(item => element('td', getter(item))));
    table.append(row);
  }
  const links = element('tr');
  const label = element('th', '購入先');
  label.scope = 'row';
  links.append(label);
  for (const product of products) {
    const cell = element('td');
    const link = buyLink(product);
    if (link.tagName === 'A') {
      link.setAttribute('aria-label', link.textContent);
      link.textContent = '見る';
    }
    cell.append(link);
    links.append(cell);
  }
  table.append(links);
  body.append(table, element('p', '送料・クーポン・最新価格は購入先でご確認ください。', 'meta'));
  showPanel('商品を比較', body);
});

async function load(query, title, provider = null, auto = false, expectedModel = null) {
  if(leavingForRakuten)return false;
  if(personalMode==='false'&&personalSearchBusy)return false;
  // A deliberate fresh search is allowed only after the previous one has
  // settled. Never abort an in-flight personal provider request on a tap.
  if(personalMode==='false')personalSearchBusy=true;
  try {
  currentRequest?.abort();
  personalCandidates=[];
  const request = new AbortController();
  currentRequest = request;
  find('results-title').textContent = title;
  results.replaceChildren();
  status.textContent = '商品情報を取得中です。';
  find('search-options').open = false;
  // Dismiss the software keyboard before scrolling; the bar is outside main
  // so its sticky boundary spans the whole document rather than only results.
  if (document.activeElement?.closest?.('#search')) document.activeElement.blur();
  requestAnimationFrame(() => {
    if (request.signal.aborted) return;
    const bar = document.querySelector('.sticky-search');
    const titleNode = find('results-title');
    if (!bar || !titleNode) return;
    const safeTop = Number.parseFloat(getComputedStyle(bar).top) || 0;
    const offset = bar.getBoundingClientRect().height + safeTop + 12;
    window.scrollTo({ top: Math.max(0, window.scrollY + titleNode.getBoundingClientRect().top - offset), behavior: 'instant' });
  });
  const chosen = selectedProvider();
  const activeProviders=['rakuten','yahoo'].filter(source=>available[source] || (source==='rakuten'&&rakutenProxyAvailable&&useRakutenHandoff(query,'rakuten')));
  const providers = provider ? [provider] : chosen ? (available[chosen] || useRakutenHandoff(query,chosen) ? [chosen] : []) : personalMode==='false' ? activeProviders.slice(0,1) : activeProviders;
  const summaries = [];
  let failed = false;
  if (!providers.length) {
    status.textContent = '現在、利用できる商品検索先がありません。';
    return;
  }
  for (const source of providers) {
    if (request.signal.aborted) return;
    const sourceQuery = { ...query, mode: source === 'yahoo' && query.mode === 'commission' ? 'rate' : query.mode };
    try {
    const response = await fetch((source === 'yahoo' ? '/api/yahoo?' : '/api/catalog?') + new URLSearchParams({...sourceQuery,...(personalMode==='false'?{operationId:crypto.randomUUID()}: {})}), { signal: request.signal, cache:'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || '商品情報を読み込めませんでした。');
    if (request.signal.aborted) return;
    const orderedCandidates = ['popular', 'commission', 'rate'].includes(sourceQuery.mode);
    const rankedMode = ['ranking', 'realtime', 'rising', 'trend', 'popular', 'commission', 'rate'].includes(sourceQuery.mode);
    const matched = expectedModel ? data.products.filter(item => {
      if(typeof item.title!=='string')return false;
      const name=item.title.normalize('NFKC').toUpperCase();
      const models=[...new Set((name.match(/(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,20}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/gu)??[]).filter(m=>/\d/.test(m)))];
      // Ignore accessory and altered product listings only in same-model search.
      return models.length===1&&models[0]===expectedModel&&!/中古|互換|交換用|対応機種|専用ケース|ジャンク|別売|部品|セット|カバー|ポーチ|レフィル|詰め替え|名入れ|名前入り/u.test(name);
    }) : data.products;
    const candidates = rankedMode ? matched.slice(0, 10) : matched;
    const items = candidates.map((item, index) => ({
      ...item, fetchedAt: data.fetchedAt, receivedAt: Date.now(), displayRank: orderedCandidates ? index + 1 : null
    }));
    personalCandidates.push(...(personalMode==='false' ? matched.map((item,index)=>({
      ...item,fetchedAt:data.fetchedAt,receivedAt:Date.now(),displayRank:orderedCandidates?index+1:null
    })) : items));
    const favorites = new Set(savedCodes());
    for (const item of items) {
      const key = favoriteCodeFor(item);
      if (favorites.has(key)) favoriteProducts.set(key, item);
    }
    const notes = [sourceName(source), items.length + '件', '取得 ' + dateLabel(data.fetchedAt)];
    if (data.updatedAt) notes.push('提供元更新 ' + dateLabel(data.updatedAt));
    if (data.updatedOn) notes.push('提供元更新日 ' + data.updatedOn);
    if (data.comparedAt) notes.push('比較対象 ' + dateLabel(data.comparedAt));
    const basis = {
      ranking: '楽天市場の日次ランキングの公式順位',
      realtime: '楽天市場のリアルタイムランキングの公式順位',
      rising: '同じ楽天ランキングの2時点に共通する商品の順位差順',
      trend: 'Yahoo!公式順位（注文人数・レビュー評価などを組み合わせた指標）',
      popular: '取得候補内のレビュー件数順',
      commission: '取得候補内で商品価格×掲載料率（1商品1,000円上限）の概算順',
      rate: '取得候補内のAPI掲載料率順',
      budget: '取得候補内の価格が安い順。送料・割引は購入先で確認',
      search: '提供元の商品検索結果'
    }[sourceQuery.mode];
    if (basis) notes.push(basis);
    if(expectedModel) notes.push('型番 '+expectedModel+' の一致候補（仕様・色・セット内容は要確認）');
    if (rankedMode) notes.push('上位最大10件を表示');
    if (!items.length && query.mode === 'detail') notes.push('保存した商品を取得できませんでした。販売終了などにより表示できない場合があります。');
    else if (!items.length) notes.push(query.mode === 'rising' ?
      '比較できる履歴がないか、順位が上がった商品がありません。' : '条件に合う商品が見つかりませんでした。');
    if (providers.length > 1) {
      const heading = element('h3', sourceName(source), 'result-source');
      heading.style.gridColumn = '1 / -1';
      results.append(heading);
    }
    summaries.push(notes.join(' ｜ '));
    results.append(...items.map(item => renderProduct(item, sourceQuery.mode)));
    } catch (error) {
      if (request.signal.aborted) return;
      failed = true;
      summaries.push(sourceName(source) + '：' + (error instanceof SyntaxError ? '商品情報を読み込めませんでした。' : error.message));
      if (personalMode === 'false') { status.textContent = summaries.join(' ／ '); return false; }
    }
    status.textContent = summaries.join(' ／ ') + (source !== providers.at(-1) ? ' ／ 次の検索先を取得中…' : '');
  }
  return !request.signal.aborted && !failed;
  } finally {if(personalMode==='false')personalSearchBusy=false;}
}

function searchOtherMarket(provider,keyword) {
  if(personalMode!=='false'||personalSearchBusy||leavingForRakuten||
      !['rakuten','yahoo'].includes(provider)||typeof keyword!=='string'||!keyword.trim()||keyword.length>120||
      !(available[provider]||provider==='rakuten'&&rakutenHandoff)){
    status.textContent='現在、この検索先を利用できません。通信は行っていません。';
    return false;
  }
  const chooser=find('personal-provider');
  if(chooser && [...chooser.options].some(option=>option.value===provider))chooser.value=provider;
  // Query the single explicit alphanumeric model, not all merchant name/color words.
  // A model match is only a candidate; existing independent evidence gates still apply.
  const normalized=keyword.normalize('NFKC').toUpperCase();
  const models=[...new Set((normalized.match(/(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,20}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/gu)??[]).filter(m=>/\d/.test(m)))];
  const expectedModel=models.length===1?models[0]:null;
  const queryKeyword=expectedModel??keyword;
  find('keyword').value=queryKeyword;
  find('mode').value='search';
  find('min-price').value='';
  find('price').value='';
  find('price').setCustomValidity('');
  return load({keyword:queryKeyword,mode:'search'},'同じ商品の候補 ｜ '+sourceName(provider),provider,false,expectedModel);
}

function search(mode) {
  const min = find('min-price');
  const max = find('price');
  max.setCustomValidity(min.value && max.value && Number(min.value) > Number(max.value) ? '予算上限は下限以上にしてください。' : '');
  if (!find('search').reportValidity()) return;
  const title = { popular: '人気候補', commission: '報酬・料率の高い候補' }[mode] || '検索結果';
  load({ keyword: find('keyword').value, mode, minPrice: min.value, maxPrice: max.value }, title);
}

for (const id of ['min-price', 'price']) find(id).addEventListener('input', () => find('price').setCustomValidity(''));
find('search').addEventListener('submit', event => {
  event.preventDefault();
  search(find('mode').value);
});
const personalRankingFallback = node => (personalMode === 'false' || personalMode === 'true') &&
  node.dataset.mode === 'ranking' && node.dataset.provider === 'rakuten' && available.rakuten !== true;
document.querySelectorAll('nav [data-mode]').forEach(node => {
  node.addEventListener('click', () => {
    if (node.disabled) return;
    if (personalRankingFallback(node)) {
      // Explicit user tap only. No request against the stopped product API.
      window.open('https://ranking.rakuten.co.jp/', '_blank', 'noopener,noreferrer');
      return;
    }
    load({ mode: node.dataset.mode }, node.textContent, node.dataset.provider);
  });
});
for (const [id, getMode] of [['popular-ranking', () => 'popular'],
  ['commission-ranking', () => 'commission']]) {
  find(id).addEventListener('click', () => {
    const mode = getMode();
    find('mode').value = mode;
    if (!find('keyword').value.trim()) {
      find('keyword').focus();
      return;
    }
    search(mode);
  });
}

find('favorites').addEventListener('click', () => {
  const list = element('div');
  const codes = savedCodes();
  if (!codes.length) list.append(element('p', 'お気に入りはまだありません。'));
  for (const code of codes) {
    const row = element('article');
    const saved = favoriteProducts.get(code);
    if (saved) {
      const summary = element('div', undefined, 'product-summary');
      const image = productImage(saved, 88);
      if (image) summary.append(image);
      const copy = element('div', undefined, 'product-copy');
      copy.append(element('h3', saved.title), element('p', sourceName(saved.source) + ' ｜ ' + dateLabel(saved.fetchedAt), 'meta'));
      summary.append(copy);
      row.append(summary);
    } else {
      row.append(element('p', code.startsWith('yahoo/') ? 'Yahoo!ショッピングの保存商品' : '楽天市場の保存商品', 'meta'),
        element('p', '商品番号 ' + (code.startsWith('yahoo/') ? code.slice(6) : code), 'meta'));
    }
    const actions = element('div', undefined, 'actions');
    actions.append(button(saved ? '商品情報' : '商品情報を再取得', () => {
      const product = favoriteProducts.get(code);
      if (product) {
        detail(product);
        return;
      }
      const source = code.startsWith('yahoo/') ? 'yahoo' : 'rakuten';
      if (available[source] === false) {
        if (!row.querySelector('[role="status"]')) {
          const unavailable = element('p', sourceName(source) + 'の商品情報は現在取得できません。保存商品はここから削除できます。', 'meta');
          unavailable.setAttribute('role', 'status');
          row.append(unavailable);
        }
        return;
      }
      panel.close();
      load({ mode: 'detail', code: source === 'yahoo' ? code.slice(6) : code }, 'お気に入りの商品', source);
    }), button('削除', () => {
      try {
        localStorage.setItem(favoriteKey, JSON.stringify(savedCodes().filter(value => value !== code)));
        favoriteProducts.delete(code);
        row.remove();
        if (!list.children.length) list.append(element('p', 'お気に入りはまだありません。'));
        results.replaceChildren();
        status.textContent = 'お気に入りを削除しました。';
      } catch {
        list.append(element('p', 'このブラウザのお気に入りを変更できませんでした。'));
      }
    }));
    row.append(actions);
    list.append(row);
  }
  showPanel('お気に入り', list);
});

const month = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tokyo', month: 'numeric' }).format());
const themes = month >= 3 && month <= 5 ? ['新生活 収納', '折りたたみ傘', 'アウトドア チェア']
  : month >= 6 && month <= 8 ? ['日傘', '冷感 寝具', '保冷バッグ']
    : month >= 9 && month <= 11 ? ['防寒 ベスト', '加湿器', '電気毛布']
      : ['防寒 手袋', '電気毛布', '乾燥対策 加湿器'];
for (const keyword of themes) {
  find('themes').append(button(keyword, () => {
    find('keyword').value = keyword;
    find('mode').value = 'search';
    find('min-price').value = '';
    find('price').value = '';
    find('price').setCustomValidity('');
    load({ keyword, mode: 'search' }, '季節の注目商品 ｜ ' + keyword);
  }));
}

async function capabilities(path) {
  try {
    const response = await fetch(path + '?mode=capabilities');
    return response.ok ? await response.json() : {};
  } catch {
    return {};
  }
}

// A deliberate one-tap search selects one product only; never retry a
// request or switch candidates automatically after a failed result.
const todayButton = find('personal-today');
const todayProgress = todayButton ? element('p','','meta') : null;
if (todayProgress) {
  todayProgress.setAttribute('role','status');
  todayButton.after(todayProgress);
}
if (todayButton) todayButton.addEventListener('click', async () => {
  if (todayButton.disabled) return;
  todayButton.disabled=true;
  todayProgress.textContent='商品を選び、Threads投稿文を作成しています…';
  const identity=p=>p.selection?.modelKey ?? p.code;
  const qualified=()=>personalCandidates.filter(p=>(p.source==='yahoo' || p.source==='rakuten') && p.rating>=4.3 && p.reviews>=100 &&
    Number.isFinite(p.receivedAt) && Date.now()-p.receivedAt>=0 && Date.now()-p.receivedAt<14*60*1000 &&
    !randomUsed.has(identity(p)));
  const eligible=()=>qualified().filter(p=>p.identityState!=='ambiguous').filter(p=>p.selection?.web || p.selection?.api || p.selection?.independent || p.selection?.registered);
  try {
    let candidates=eligible();
    if (!candidates.length) {
      // Select a distinct genre, not several searches of the same bottle family.
      // Stale signed product proofs never enter the automatic candidate pool.
      const keyword=nextDiscoveryTopic();
      if (!keyword) { todayProgress.textContent='本日の自動検索候補を確認済みです。別のキーワードで探してください。'; return; }
      find('keyword').value=keyword;
      if (!await load({keyword,mode:'popular'},'今日の候補 ｜ '+keyword,(selectedProvider() || ((available.rakuten||rakutenProxyAvailable)?'rakuten':available.yahoo?'yahoo':null)),true)) { todayProgress.textContent=status.textContent; return; }
      candidates=eligible();
    }
    if (!candidates.length) {
      const reviewed=qualified();
      const identifiable=reviewed.filter(p=>p.identityState==='identified');
      if(identifiable.length){
        // Select an actual eligible-by-rating product, but never generate from
        // unverified merchant text. The preparation view clearly explains the missing evidence.
        const product=identifiable[Math.floor(Math.random()*identifiable.length)];
        randomUsed.add(identity(product));
        const result=await prepareProduct(product,true);
        todayProgress.textContent=result.ok?'投稿文を作成しました。':status.textContent;
        return;
      }
      if(reviewed.length){
        const ambiguous=reviewed.filter(p=>p.identityState==='ambiguous').length;
        todayProgress.textContent='評価条件を満たす'+reviewed.length+'件のうち、仕様確認済み0件、複数型番・条件不明'+ambiguous+'件、型番未確定'+(reviewed.length-ambiguous)+'件。誤った投稿を防ぐため自動選択を停止しました。';
        return;
      }
      status.textContent+=' ｜ 評価4.3以上・レビュー100件以上の商品がありません。';
      todayProgress.textContent='評価・レビュー件数の条件を満たす商品がありません。';
      return;
    }
    // One user action selects exactly one candidate. Insufficient evidence
    // is a settled result, not permission to search another product.
    // Prefer an explicit model or an already verified source, but keep
    // JAN-only lookup eligible when no stronger identity is available.
    const identifiable=candidates.filter(p=>p.selection?.autoModel===true || p.selection?.api || p.selection?.independent || p.selection?.registered);
    // When several candidates already qualify, use verified independent facts
    // before spending an external search credit. Do not fall through on failure.
    const verified=identifiable.filter(p=>p.selection?.api&&!p.selection?.catalog||p.selection?.independent||p.selection?.registered||(p.selection?.web&&p.selection?.proof));
    const inApp=identifiable.filter(p=>p.selection?.catalog);
    const pool=verified.length?verified:inApp.length?inApp:identifiable.length?identifiable:candidates;
    const product=pool[Math.floor(Math.random()*pool.length)];
    randomUsed.add(identity(product));
    const result=await prepareProduct(product,true);
    todayProgress.textContent=result.ok?'投稿文を作成しました。':status.textContent;
  } finally {todayButton.disabled=leavingForRakuten||(!available.yahoo&&!available.rakuten&&!rakutenHandoff);}
});
Promise.all([capabilities('/api/catalog'), capabilities('/api/yahoo')]).then(([rakuten, yahoo]) => {
  available.rakuten = rakuten.rakuten === true;
  available.yahoo = yahoo.yahoo === true;
  rakutenHandoff=personalMode==='false'&&rakuten.rakutenHandoff===true;
  rakutenProxyAvailable=rakutenHandoff&&rakuten.rakutenProxyAvailable===true;
  if(rakutenHandoff&&!available.rakuten){
    const label=element('label','取得元');
    const select=document.createElement('select');select.id='personal-provider';
    for(const [value,name] of [['','アプリ内自動検索'],...(available.yahoo?[['yahoo','Yahoo!ショッピング']]:[]),['rakuten','楽天市場']]){const option=element('option',name);option.value=value;select.append(option);}
    label.append(select);find('search-options').querySelector('.options').append(label);
  }
  if (todayButton) todayButton.disabled=!available.yahoo&&!available.rakuten&&!rakutenHandoff;
  const enabled = ['rakuten', 'yahoo'].filter(source => available[source]);
  find('search-sources').textContent = enabled.length ? (find('personal-provider') ? '検索先を選択できます。' : '自動検索：' + enabled.map(sourceName).join('・')) : '現在、商品検索は利用できません。';
  if(rakutenHandoff&&!available.rakuten) find('search-sources').textContent=rakutenProxyAvailable?'自動検索：楽天市場を優先。Yahoo!も選択できます。':'楽天市場とYahoo!を検索先として選択できます。';
  else if (available.yahoo && !available.rakuten) find('search-sources').textContent += '（楽天市場の商品検索・アプリ内ランキングは現在停止中）';
  if (available.rakuten && !available.yahoo) find('search-sources').textContent += '（Yahoo!ショッピングの商品検索は現在停止中）';
  for (const node of document.querySelectorAll('nav [data-mode]')) {
    const officialFallback=personalRankingFallback(node);
    node.disabled = !available[node.dataset.provider] && !officialFallback;
    if (officialFallback) {
      node.textContent='売れ筋ランキング（楽天公式）';
      node.title='楽天の公式ランキングを別のタブで開きます';
    }
    if (node.dataset.mode === 'rising') node.hidden = rakuten.rising !== true;
  }
  find('search-fields').disabled = !available.rakuten && !available.yahoo && !rakutenHandoff;
  for (const link of document.querySelectorAll('#themes button, #popular-ranking, #commission-ranking')) {
    link.disabled = !available.rakuten && !available.yahoo && !rakutenHandoff;
  }
  if (!available.rakuten && !available.yahoo && !rakutenHandoff) status.textContent = '商品データを取得できません。公式ランキングのリンクをご利用ください。';
});


addEventListener('pageshow',event=>{if(event.persisted&&leavingForRakuten){leavingForRakuten=false;find('search-fields').disabled=false;if(todayButton)todayButton.disabled=false;status.textContent='キーワードを入力して検索できます。';}});

