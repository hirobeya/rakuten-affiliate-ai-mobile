'use strict';

(async () => {
  const section = find('personal-section');
  if (!section) return;
  const info = await fetch('/api/personal-status').then(response => response.json()).catch(() => null);
  if (!info?.owner) return;
  if (info.fixture) section.before(element('p', '隔離検証用の模擬商品です。価格・順位・リンクは実データではありません。', 'meta'));
  else section.before(element('p', '提供元の実通信は停止中です。', 'meta'));

  const storageKey = 'urenavi-personal-draft:' + info.owner;
  function storedDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (draft?.expires > Date.now()) return draft;
      localStorage.removeItem(storageKey);
    } catch {}
    return {};
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith('urenavi-personal-draft:') && key !== storageKey) localStorage.removeItem(key);
    }
  } catch {}
  let draft = storedDraft();
  let approvedText = null;
  let revision = 0;
  let selectedSource = draft.source || 'rakuten';
  let itemKey = info.fixture ? draft.itemKey : undefined;
  let reintroOf = null;
  if (!draft.channel) draft.channel = 'room';
  const note = element('p', '');
  note.role = 'status';
  const form = document.createElement('form');
  function field(label, control, initial) {
    const wrapper = element('label', label);
    if (initial !== undefined) control.value = initial;
    wrapper.append(control);
    form.append(wrapper);
    return control;
  }
  const title = field('商品名', document.createElement('input'), draft.title);
  title.maxLength = 120;
  const fact = field('本人が確認した商品事実', document.createElement('textarea'), draft.fact);
  fact.maxLength = 600;
  const edited = field('本人編集', document.createElement('textarea'), draft.edited);
  edited.maxLength = 600;
  const linkSource = document.createElement('select');
  for (const [value, label] of [['rakuten', '楽天市場'], ['yahoo', 'Yahoo!']]) {
    const option = element('option', label);
    option.value = value;
    linkSource.append(option);
  }
  field('商品の提供元', linkSource, selectedSource);
  const productUrl = field('商品の公式ページURL', document.createElement('input'));
  const affiliateUrl = field('公式発行のアフィリエイトURL', document.createElement('input'));
  for (const input of [productUrl, affiliateUrl]) {
    input.type = 'url';
    input.maxLength = 2048;
    input.autocomplete = 'off';
  }
  const channel = document.createElement('select');
  for (const [value, label] of [['room', '楽天ROOM'], ['threads', 'Threads'], ['instagram', 'Instagram']]) {
    const option = element('option', label);
    option.value = value;
    channel.append(option);
  }
  field('媒体', channel, draft.channel);
  const confirmed = document.createElement('input');
  confirmed.type = 'checkbox';
  field('本人が事実を確認済み', confirmed);

  function persist(changes = {}) {
    draft = { ...draft, title: title.value, fact: fact.value, edited: edited.value,
      channel: channel.value, source: selectedSource, itemKey, expires: Date.now() + 86400000, ...changes };
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      return true;
    } catch {
      note.textContent = '端末内に準備状態を保存できません。';
      return false;
    }
  }
  async function request(path, data) {
    const response = await fetch(path, data === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    return { ...await response.json(), status: response.status };
  }
  async function review(useEdited) {
    approvedText = null;
    const reviewing = ++revision;
    try {
      const response = await request('/api/personal-copy', {
        input: 'B', title: title.value, fact: fact.value, channel: channel.value,
        confirmed: confirmed.checked, ...(useEdited ? { edited: edited.value } : {})
      });
      if (reviewing !== revision) return;
      if (!useEdited && response.original) edited.value = response.original;
      approvedText = response.text ?? null;
      persist();
      note.textContent = approvedText ? '確認済み。PR表記付きでコピーできます。' : 'コピーできる根拠付き文章がありません。事実や表現を確認してください。';
    } catch {
      note.textContent = '審査結果を確認できません。';
    }
  }
  let approvedLink = null;
  linkSource.addEventListener('change', () => {
    selectedSource = linkSource.value;
    itemKey = undefined;
    reintroOf = null;
    productUrl.value = affiliateUrl.value = '';
  });
  for (const name of ['input', 'change']) form.addEventListener(name, () => {
    revision++;
    approvedText = approvedLink = null;
    persist();
  });
  async function matchLink() {
    approvedLink = null;
    const reviewing = ++revision;
    try {
      const result = await request('/api/personal-link', {
        source: selectedSource, target: productUrl.value, affiliate: affiliateUrl.value
      });
      if (reviewing !== revision) return;
      approvedLink = result.link ?? null;
      note.textContent = approvedLink ? '公式リンクの商品先が一致しました。' :
        (selectedSource === 'yahoo' ? 'Yahoo!のリンク照合は未対応です。' : '公式リンクの商品先を確認できません。');
    } catch { note.textContent = 'リンクの確認結果を取得できません。'; }
  }
  form.addEventListener('submit', event => event.preventDefault());
  const table = element('div');
  const resultsForm = document.createElement('form');
  const period = document.createElement('input');
  period.type = 'month';
  const resultsProvider = channel.cloneNode();
  for (const [value, label] of [['rakuten', '楽天市場'], ['yahoo', 'Yahoo!']]) {
    const option = element('option', label);
    option.value = value;
    resultsProvider.append(option);
  }
  const count = document.createElement('input');
  const amount = document.createElement('input');
  for (const input of [count, amount]) { input.type = 'number'; input.min = '0'; input.required = true; }
  period.required = true;
  for (const [label, input] of [['提供元', resultsProvider], ['対象月', period], ['確定件数', count], ['確定報酬額', amount]]) {
    const wrapper = element('label', label);
    wrapper.append(input);
    resultsForm.append(wrapper);
  }
  let resultsBusy = false;
  resultsForm.append(button('確定実績を記録', async () => {
    if (resultsBusy || !resultsForm.reportValidity()) return;
    resultsBusy = true;
    try {
      const data = await renderLedger();
      if (!data) return;
      const saved = await request('/api/personal-ledger', {
        action: 'results', epoch: data.epoch, provider: resultsProvider.value, period: period.value,
        count: Number(count.value), amount: Number(amount.value)
      });
      note.textContent = saved.status === 200 ? '確定実績を記録しました。' : '確定実績の保存を確認できません。';
      await renderLedger();
    } catch {
      note.textContent = '保存結果が未確認です。自動再送は行いません。';
    } finally {
      resultsBusy = false;
    }
  }));
  resultsForm.addEventListener('submit', event => event.preventDefault());
  async function renderLedger() {
    const data = await request('/api/personal-ledger');
    table.replaceChildren();
    if (data.status !== 200) {
      table.append(element('p', '専用台帳は現在利用できません。'));
      return null;
    }
    table.append(element('h3', '投稿履歴'));
    for (const post of data.posts) {
      const row = element('p', post.title + ' ｜ ' + post.channel + ' ｜ ' + (post.state === 'posted' ? '投稿済み' : '準備済み'));
      if (post.state === 'prepared') row.append(button('投稿済みにする', async () => {
        const out = await request('/api/personal-ledger', { action: 'posted', postId: post.post_id, epoch: data.epoch });
        note.textContent = out.status === 200 ? '投稿済みを記録しました。' : '台帳の保存状態を確認してください。';
        await renderLedger();
      }));
      if (post.state === 'posted' && post.item_key && info.fixture) row.append(button('再紹介する', () => {
        if (draft.operationId) { note.textContent = '先に保存結果を照会してください。'; return; }
        selectedSource = linkSource.value = post.source;
        productUrl.value = affiliateUrl.value = '';
        approvedLink = null;
        itemKey = post.item_key;
        reintroOf = post.post_id;
        title.value = post.title;
        channel.value = post.channel;
        fact.value = edited.value = '';
        confirmed.checked = false;
        revision++;
        approvedText = null;
        note.textContent = '再紹介として準備しています。';
        persist();
      }));
      table.append(row);
    }
    table.append(element('h3', '確定報酬'));
    for (const entry of data.results) table.append(element('p', entry.report_period + ' ｜ ' + entry.provider +
      ' ｜ ' + entry.confirmed_count + '件 ｜ ' + yen(entry.confirmed_amount)));
    table.append(button('本人の台帳を書き出す', () => {
      const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const link = element('a');
      link.href = URL.createObjectURL(file);
      link.download = 'urenavi-personal-ledger.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }));
    return data;
  }
  async function savePreparation() {
    if (!title.value.trim()) return;
    try {
      const data = await renderLedger();
      if (!data) return;
      if (draft.operationId) {
        const saved = await request('/api/personal-ledger?operation=' + encodeURIComponent(draft.operationId));
        if (saved.status !== 200) {
          note.textContent = '前回の保存結果が未確認です。新しい登録は停止しています。';
          return;
        }
        persist({ operationId: null });
        note.textContent = '前回の保存を確認しました。';
        return;
      }
      if ((productUrl.value || affiliateUrl.value) && !approvedLink) {
        note.textContent = 'リンクを保存する場合は、先に商品先を照合してください。';
        return;
      }
      const operationId = crypto.randomUUID();
      if (!persist({ operationId })) return;
      const out = await request('/api/personal-ledger', {
        action: 'prepare', source: selectedSource, title: title.value, channel: channel.value,
        operationId, epoch: data.epoch, itemKey, reintroOf, reintroConfirmed: reintroOf !== null,
        ...(approvedLink ? { target: productUrl.value, affiliate: approvedLink } : {})
      });
      if (out.status === 200 || out.status === 201) {
        persist({ operationId: null });
        note.textContent = '準備済みとして記録しました。';
        await renderLedger();
      } else note.textContent = '保存を確認できません。同じ操作IDで結果を照会します。';
    } catch {
      note.textContent = '保存結果が未確認です。自動再送は行いません。';
    }
  }
  form.append(button('初稿を作成', () => review(false)), button('編集後を審査', () => review(true)),
    button('PR付き文章をコピー', async () => {
      if (!approvedText) { note.textContent = '先に文章の審査を行ってください。'; return; }
      try { await navigator.clipboard.writeText(approvedText); note.textContent = 'コピーしました。'; }
      catch { note.textContent = 'クリップボードを利用できません。'; }
    }), button('リンクを照合', matchLink), button('確認済みリンクをコピー', async () => {
      if (!approvedLink) { note.textContent = '先にリンクを照合してください。'; return; }
      try { await navigator.clipboard.writeText(approvedLink); note.textContent = 'リンクをコピーしました。'; }
      catch { note.textContent = 'クリップボードを利用できません。'; }
    }), button('準備を保存・照会', savePreparation), button('端末の下書きを消去', () => {
      if (draft.operationId) { note.textContent = '先に保存結果を照会してください。'; return; }
      try { localStorage.removeItem(storageKey); } catch {}
      draft = {};
      approvedText = approvedLink = null;
      form.reset();
      selectedSource = linkSource.value;
      itemKey = undefined;
      reintroOf = null;
      title.value = fact.value = edited.value = '';
    }));
  section.append(element('h2', '投稿準備'), form, note, table, resultsForm);
  addEventListener('urenavi-personal-select', event => {
    if (draft.operationId) { note.textContent = '先に保存結果を照会してください。'; return; }
    selectedSource = linkSource.value = event.detail.source;
    productUrl.value = affiliateUrl.value = '';
    approvedLink = null;
    itemKey = info.fixture ? event.detail.itemKey : undefined;
    reintroOf = null;
    revision++;
    title.value = event.detail.title;
    fact.value = edited.value = '';
    confirmed.checked = false;
    approvedText = null;
    persist();
    section.scrollIntoView();
  });
  renderLedger().catch(() => { note.textContent = '台帳を読み込めません。'; });
})().catch(() => {});
