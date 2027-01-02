import { extract, extractOwnerSpec, personalStorage, threadsIntent, threadsEditorialIntent, threadsHistory, threadsDraft, yahooOwnerLinkPost } from './personal-state.mjs';

(async () => {
  const section = find('personal-section');
  if (!section) return;
  const info = await fetch('/api/personal-status').then(response => response.json()).catch(() => null);
  if (!info?.owner) return;
  if (info.fixture) section.before(element('p', '隔離検証用の模擬商品です。価格・順位・リンクは実データではありません。', 'meta'));
  else if (!Object.values(info.release ?? {}).some(provider => provider.live)) {
    section.before(element('p', '提供元の実通信は停止中です。', 'meta'));
  }

  const storage = personalStorage(localStorage, info.fixture ? info.owner + ':fixture' : info.owner);
  let draft;
  try { draft = storage.loadDraft(); } catch {
    section.append(element('p', '端末の保存状態を確認できません。投稿準備を停止しました。'));
    return;
  }
  const dailyHistory = threadsHistory(localStorage, info.owner, info.fixture);
  const dailyDraft = threadsDraft(localStorage, info.owner, info.fixture);
  let approvedText = null;
  let fixtureRef = null;
  let catalogTitle = null;
  let revision = 0;
  let selectedSource = draft.source || 'rakuten';
  let itemKey = info.fixture ? draft.itemKey : undefined;
  let reintroOf = itemKey ? draft.reintroOf ?? null : null;
  if (!draft.channel) draft.channel = 'room';
  const note = element('p', '');
  note.role = 'status';
  const form = document.createElement('form');
  const evidence = element('details');
  evidence.append(element('summary', '本人確認メモで紹介文を作る'));
  evidence.append(element('p', '公式資料で確認した仕様に加え、その機能がどんな場面で何に役立つかを確認済みの範囲で入力してください。商品APIの情報を使う自動生成は利用できません。', 'meta'));
  const linkDetails = element('details');
  linkDetails.append(element('summary', '発行済みリンクを照合する'));
  function field(label, control, initial, container = form) {
    const wrapper = element('label', label);
    if (initial !== undefined) control.value = initial;
    wrapper.append(control);
    container.append(wrapper);
    return control;
  }
  const title = field('商品名', document.createElement('input'), draft.title);
  title.maxLength = 120;
  const fact = field('本人が確認した商品事実', document.createElement('textarea'), draft.fact, evidence);
  fact.maxLength = 600;
  const edited = field('本人編集', document.createElement('textarea'), draft.edited, evidence);
  edited.maxLength = 600;
  const linkSource = document.createElement('select');
  for (const [value, label] of [['rakuten', '楽天市場'], ['yahoo', 'Yahoo!']]) {
    const option = element('option', label);
    option.value = value;
    linkSource.append(option);
  }
  field('商品の提供元', linkSource, selectedSource);
  const productUrl = field('商品の公式ページURL', document.createElement('input'), undefined, linkDetails);
  const affiliateUrl = field('公式発行のアフィリエイトURL', document.createElement('input'), undefined, linkDetails);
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
  field('商品名と事実を公式ページ等で独自に確認した', confirmed, undefined, evidence);
  const officialProduct = element('a', '公式商品ページを開く');
  officialProduct.target = '_blank';
  officialProduct.rel = 'noopener noreferrer';
  const linkUnavailable = element('p', '現在の媒体ではValueCommerceの自動リンク照合を利用できません。', 'meta');
  const linkState=element('p','', 'meta');
  linkState.role='status';
  linkState.hidden=true;
  const direct = element('details');
  direct.append(element('summary', 'アフィリエイトリンクの発行手順'),
    element('p', '① Yahoo!の商品ページのアフィリエイト共有機能で、商品と本人のIDを確認してリンクをコピー。'),
    element('p', '② ウレナビに戻り、夜の投稿に取得したリンクを貼り付け、同じ商品・本人のリンクであることを確認して「PR文とリンクを一緒にコピー」を押す。'),
    element('p', '③ Yahoo!に登録済みのThreadsアカウントの新規投稿に貼り付け、本文とリンク先を確認して投稿。返信欄には掲載しない。'),
    element('p', '短縮URLのリンク先と報酬の受取先はウレナビで照合できません。短縮URLは履歴にも保存しません。', 'meta'));
  function updateProductLinks() {
    yahooHelp.hidden = selectedSource !== 'yahoo';
    linkUnavailable.hidden = selectedSource !== 'yahoo' || (info.yahooLink && channel.value === info.approvedMedium);
    linkDetails.hidden = !linkUnavailable.hidden;
    officialProduct.hidden = true;
    officialProduct.removeAttribute('href');
    try {
      const url = new URL(productUrl.value);
      const host = selectedSource === 'rakuten' ? ['item.rakuten.co.jp'] :
        ['store.shopping.yahoo.co.jp', 'shopping.yahoo.co.jp', 'lohaco.yahoo.co.jp'];
      if (url.protocol === 'https:' && host.includes(url.hostname) && !url.username && !url.password && !url.port) {
        officialProduct.href = url.href;
        officialProduct.hidden = false;
      }
    } catch {}
    officialProduct.textContent=selectedSource==='yahoo' && channel.value==='threads'?'Yahoo!公式商品ページでリンクを取得':'公式商品ページを開く';
    linkState.hidden=info.fixture || officialProduct.hidden || !['rakuten','yahoo'].includes(selectedSource) || channel.value!=='threads';
    linkState.textContent=linkState.hidden?'':selectedSource==='rakuten'?'正規リンク：未照合（楽天APIの取得結果を照合）':'正規リンク：未照合（Yahoo!公式発行リンクを本人が取得・確認）';
    direct.hidden = info.fixture || officialProduct.hidden || selectedSource !== 'yahoo' || channel.value !== 'threads';
    if (selectedSource === "yahoo" && channel.value === "threads") linkUnavailable.hidden = true;
  }

  const yahooHelp = element('a', 'Yahoo!公式のリンク発行手順');
  yahooHelp.href = 'https://support.yahoo-net.jp/PccShopping/s/article/H000014544';
  yahooHelp.target = '_blank';
  yahooHelp.rel = 'noopener noreferrer';
  yahooHelp.hidden = selectedSource !== 'yahoo';
  form.append(linkState, direct, officialProduct, yahooHelp, linkUnavailable, linkDetails, evidence);
  updateProductLinks();

  const library = new Map((info.editorial ?? []).map(row => [row.target, row.title]));
  const chooser = document.createElement('select');
  chooser.append(new Option('メーカー仕様から選ぶ（検索通信なし）', ''));
  for (const [url, name] of library) chooser.append(new Option(name + ' ｜ ' + new URL(url).pathname.split('/')[1], url));
  chooser.hidden = !library.size;
  form.prepend(chooser);
  chooser.setAttribute('aria-label', '紹介文対応商品');
  chooser.addEventListener('change', () => {
    const url = chooser.value;
    chooser.value = '';
    if (library.has(url)) dispatchEvent(new CustomEvent('urenavi-personal-select', {
      detail: {source:'yahoo', productUrl:url, title:library.get(url)}
    }));
  });
  const card = element('div');
  card.hidden = true;
  const preview = element('p');
  preview.style.whiteSpace = 'pre-line';
  const maker = element('a', 'メーカー仕様を確認');
  maker.target = '_blank';
  maker.rel = 'noopener noreferrer';
  const combined = button('PR文と照合済みリンクをコピー', () => copyReviewed(true));
  const makerEvidence = document.createElement('details');
  const makerFacts = element('p');
  const webSources = element('div');
  makerEvidence.append(element('summary', '紹介文の根拠を見る'), makerFacts, maker, webSources);
  let selection = null;
  const candidatePanel = element('div');
  candidatePanel.hidden = true;
  const details = element('p');
  const verify = button('型番と仕様を確認済み・紹介文を作る', async () => {
    if (!selection || verify.disabled) return;
    verify.disabled = true;
    try { await generateCard(true); } finally { verify.disabled = false; }
  });
  candidatePanel.append(element('strong','選択商品から読み取った候補'),details,
    element('p','メーカー仕様や現物と照合し、すべて一致した場合だけ進んでください。','meta'),verify);
  const localFacts = element('details');
  localFacts.hidden = true;
  const paste = document.createElement('textarea');
  paste.placeholder = '商品名: 商品名と型番\n型番: ABC123\n重量: 250g\n機能: 高さを調整できる';
  paste.setAttribute('aria-label','仕様の読み取り');
  localFacts.append(element('summary','手元の仕様を貼り付けて読み取る'),
    element('p','利用できる手元の資料から読み取ります。商品APIの原文は貼り付けないでください。登録外の商品は商品名・型番と、重量／容量／外寸／機能のうち確認済みの項目を記入できます。機能は「高さを調整できる」「折りたたんで収納できる」など、公式に確認できた内容だけ記入してください。読み取り後、原文は端末内で破棄します。','meta'),paste);
  const readFacts = button('仕様を読み取る', () => {
    revision++;
    resetCard();
    clearSelection();
    const entry = extractOwnerSpec(paste.value,title.value) ?? (/^商品名[:：]/mu.test(paste.value) ? null : extract(paste.value));
    const model = entry?.title.split(' ')[1];
    const models = title.value.normalize('NFKC').match(/(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9-]{2,20}(?![A-Z0-9-])/gi)?.filter(v=>/\d/.test(v));
    if (!entry || (entry.spec.kind !== 'generic' && (!models?.length || !models.every(v=>v.toUpperCase()===model)))) {
      note.textContent = '型番の一致と必要な仕様を確認できません。商品名・型番・機能／重量／容量／外寸を確認してください。';
      return;
    }
    paste.value = '';
    note.textContent = '';
    selection = {...entry,local:true};
    localFacts.open = false;
    void generateCard();
  });
  localFacts.append(readFacts);
  paste.addEventListener('input', e=>e.stopPropagation());
  paste.addEventListener('change', e=>e.stopPropagation());
  const heading = element('strong');
  card.append(heading, preview, makerEvidence,
    button('PR文をコピー', () => copyReviewed()), combined);
  const compose = button('PR文を入れてThreadsを開く', () => copyReviewed(false, true));
  compose.dataset.threads = '';
  const transfer = element('div');
  transfer.hidden = true;
  transfer.append(compose, element('p', '紹介文だけをThreadsに渡します。リンクは別途貼り付けてください。自動投稿はしません。', 'meta'));
  const daily = element('section');
  daily.className = 'personal-daily';
  daily.hidden = true;
  const resumeDaily = button('今日の投稿準備を再開', () => restoreDaily());
  function syncResume() {
    try { resumeDaily.hidden = !dailyDraft.load(); }
    catch { resumeDaily.hidden = true; }
  }
  form.prepend(resumeDaily);
  syncResume();
  direct.before(localFacts, candidatePanel, card, transfer);
  // The primary action stays above the optional product/verification fields.
  // A failed lookup is not a reason to leave the user without a next action.
  let generationBusy=false;
  let generationFailed=false;
  const createPosts=button('Threads投稿文を作成',async()=>{
    if (generationBusy || pendingBlocksChanges()) return;
    if (canGenerateCurrent() && canContinueOfficial()) {
      selection.officialContinuationUsed=true;
      selection.officialContinuation=false;
      selection.attempted=false; // explicit distinct official-source operation; server receipts prohibit replay
      const ready=await generateCard();
      if (!linkDetails.hidden && affiliateUrl.value && (ready || generationOutcome==='partial')) await matchLink(true);
      return;
    }
    if (canGenerateCurrent() && !generationFailed) {
      await generateCard(Boolean(selection?.local));
      return;
    }
    const discover=find('personal-today');
    if (!discover || discover.disabled) {
      note.textContent='現在、自動商品選定を利用できません。通信の再送は行いません。';
      return;
    }
    showView('search',true);
    discover.click();
  });
  function canGenerateCurrent() {
    return channel.value==='threads' && (selectedSource==='rakuten' ? Boolean(selection?.web||selection?.independent||selection?.catalog) : selectedSource==='yahoo' &&
      (library.has(productUrl.value) || selection?.web || selection?.api ||
        selection?.independent || selection?.local));
  }
  function canContinueOfficial(){return Boolean(selection?.web && selection.officialContinuation && !selection.officialContinuationUsed);}
  function syncCreatePosts() {
    createPosts.hidden=Boolean(approvedText?.plan?.posts?.length===3);
    createPosts.disabled=generationBusy;
    createPosts.textContent=generationBusy?'Threads投稿文を作成中…':
      canContinueOfficial()?'この商品の公式情報を確認':
      (generationFailed || (productUrl.value && !canGenerateCurrent()))?
      '別の商品でThreads投稿文を作成':'Threads投稿文を作成';
  }
  form.prepend(note,createPosts,daily);
  syncCreatePosts();
  function restorePostControls() {
    // Reparent existing controls, preserving event handlers and authorization state.
    card.insertBefore(makerEvidence, card.querySelector('button'));
    for (const control of [linkState, direct, officialProduct, yahooHelp]) form.insertBefore(control, linkUnavailable);
  }
  function crossMarketAction() {
    // Only a reviewed canonical name from independent evidence is used across
    // markets. Merchant descriptions and existing affiliate links stay scoped
    // to the original provider. A match is never inferred from a search result.
    if(info.fixture!==false||!approvedText?.value||!editorialTarget||
      !((selection?.web&&selection.proof)||selection?.independent||(!selection&&library.has(editorialTarget))))return null;
    const canonical=selection?.title??library.get(editorialTarget);
    const provider=selectedSource==='yahoo'?'rakuten':selectedSource==='rakuten'?'yahoo':null;
    if(!provider||typeof canonical!=='string'||!canonical.trim()||canonical.length>120||canonical!==title.value)return null;
    const approval=approvedText;
    const action=button(provider==='rakuten'?'同じ商品を楽天市場で探す':'同じ商品をYahoo!で探す',()=>{
      if(approval!==approvedText||generationBusy||pendingBlocksChanges()||section.hidden)return;
      showView('search',true);
      searchOtherMarket(provider,canonical);
    });
    return action;
  }
  function syncDaily() {
    restorePostControls();
    daily.replaceChildren();
    const plan = approvedText?.plan;
    daily.hidden = channel.value !== 'threads' || !plan?.posts || plan.posts.length !== 3;
    if (approvedText?.value && channel.value === 'threads' && !selection?.api) {
      try {
        const saved = selection?.api ? false : dailyDraft.save(JSON.parse(approvedText.input));
        syncResume();
        if (!saved && selection?.independent) note.textContent = '今日の投稿準備を保存できません。';
      } catch { note.textContent = '今日の投稿準備を端末に保存できません。'; }
    }
    if (daily.hidden) {
      card.hidden = !(editorialTarget && approvedText?.value);
      return;
    }
    // The night draft already contains the exact reviewed PR. Keep its evidence
    // accessible there rather than exposing a duplicate publication card.
    card.hidden = true;
    if (approvedText?.original) {
      const description = element('p',approvedText.original);
      description.style.whiteSpace='pre-wrap';
      daily.append(element('h3','商品紹介文'),description,button('商品紹介文をコピー（PR付き）',()=>copyReviewed(false,false,true)));
      const otherMarket=crossMarketAction();
      if(otherMarket)daily.append(otherMarket,element('p','候補の型番・仕様を照合し、リンクは通販サイトごとに準備します。','meta'));
    }
    daily.append(element('h3', '今日のThreads投稿（3本）'),
      ...(selection?.catalog?[element('p',selection.family?'複数仕様の掲載商品です。商品名に記載された容量候補のみを紹介します。個々の仕様・価格・在庫は商品ページで確認してください。':selection.listing?'商品名に明記されたセット内容・材質などに基づく下書きです。個別の内訳や対応条件は商品ページで確認してください。':'販売店の記載値に基づく下書きです。メーカー確認済みではありません。投稿前に商品ページで仕様を確認してください。','meta')]:[]),
      element('p', '朝・昼は商品を宣伝しない投稿。夜はPRと公式リンクで紹介します。投稿前に内容を確認し、必要ならThreadsで編集してください。広告にあたる内容を追加する際はPR表記を付けてください。', 'meta'));
    const labels = ['朝｜共感', '昼｜役立つ情報', '夜｜商品紹介（PR）'];
    for (const [index, post] of plan.posts.entries()) {
      const row = element('div', '', 'personal-daily-post');
      let records = [];
      try { records = dailyHistory.list(); } catch {}
      const posted = records.some(r=>r.date===dailyHistory.date() && r.reviewKey===approvedText.key && r.slot===post.slot);
      const previouslyUsed = index !== 2 && records.some(r=>r.text===post.text || (post.editorialKey && r.editorialKey===post.editorialKey));
      if (previouslyUsed && !posted) row.append(element('p','同じ文章が過去に投稿済みです。Threadsで内容を変えてから投稿してください。','meta'));
      const text = element('p', post.text);
      text.style.whiteSpace = 'pre-wrap';
      const approval=approvedText;
      const copyButton=button('文章をコピー', () => copyDaily(index));
      const openButton=button('Threadsを開く', () => copyDaily(index, true));
      // A confirmed post is not a new posting candidate.
      copyButton.disabled=posted;
      openButton.disabled=posted || info.fixture !== false;
      row.append(element('strong', labels[index]), text, copyButton, openButton);
      if (info.fixture === false) {
        const metadataOnly=Boolean(selection?.api || selection?.web);
        const confirm = button(posted ? '投稿済み（本人確認）' : '投稿済みにする', () => {
          if (approvedText!==approval || daily.hidden || section.hidden || document.hidden) return;
          try {
            if (!dailyHistory.confirm(approval.key, post.slot, metadataOnly ? undefined : post.text, {metadataOnly,editorialKey:post.editorialKey})) throw new Error();
            syncDaily();
            renderDailyHistory();
          } catch { note.textContent = '端末に投稿確認を保存できません。'; }
        });
        confirm.disabled = posted;
        row.append(confirm);
      }
      if (index === 2) {
        const withLink = button('PR文と照合済みリンクをコピー', () => copyReviewed(true));
        withLink.dataset.dailyLink = '';
        withLink.disabled=posted;
        withLink.hidden = !canCombineLink();
        row.append(withLink);
        if (editorialTarget) row.append(makerEvidence);
        if (!officialProduct.hidden) {
          const links = element('div', '', 'personal-post-links');
          links.append(linkState,officialProduct);
          if (!direct.hidden) {
            links.append(direct, yahooHelp);
            if (!posted) links.append(ownerYahooLinkControl(approval));
          } else {
            links.append(element('p', '照合済みリンクがない場合は、公式発行リンクを確認して夜の投稿に貼り付けてください。', 'meta'));
          }
          row.append(links);
        }
      }
      daily.append(row);
    }
  }
  async function copyDaily(index, open = false) {
    const approval = approvedText;
    const post = approval?.plan?.posts[index];
    if (!post || daily.hidden || section.hidden || channel.value !== 'threads' || document.body.dataset.personalView !== 'prepare') return;
    if (index === 2) return copyReviewed(false, open);
    const reviewing = revision;
    const input = editorialTarget ? JSON.parse(approval.input) : copyInput(true);
    async function checkedText() {
      const result = await request('/api/personal-copy', {...input, action:'copy', reviewKey:approval.key});
      if (result.status !== 200 || result.text !== approval.value || JSON.stringify(result.plan) !== JSON.stringify(approval.plan) ||
          approvedText !== approval || revision !== reviewing || section.hidden || daily.hidden || document.hidden ||
          document.body.dataset.personalView !== 'prepare') throw new Error('Plan changed');
      return post.text;
    }
    try {
      if (open) {
        const text = await checkedText();
        const url = threadsEditorialIntent(text, info.fixture);
        if (!url) throw new Error('Intent unavailable');
        location.assign(url);
      } else if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({'text/plain':checkedText().then(text=>new Blob([text],{type:'text/plain'}))})]);
        note.textContent = '文章をコピーしました。';
      } else {
        await navigator.clipboard.writeText(await checkedText());
        note.textContent = '文章をコピーしました。';
      }
    } catch { note.textContent = '現在の3投稿を再確認してください。'; }
  }
  function ownerYahooLinkControl(approval) {
    const target=productUrl.value;
    const reviewing=revision;
    const panel=element('div','','personal-post-links');
    const link=document.createElement('input');
    link.type='url'; link.maxLength=100; link.autocomplete='off';
    link.placeholder='https://yahoo.jp/…';
    const label=element('label','Yahoo!で発行したリンクを貼り付け'); label.append(link);
    const confirmed=document.createElement('input'); confirmed.type='checkbox';
    const check=element('label','この商品の自分のアフィリエイトリンクです'); check.prepend(confirmed);
    const stillCurrent=()=>info.fixture===false && approval===approvedText && revision===reviewing &&
      selectedSource==='yahoo' && channel.value==='threads' && productUrl.value===target &&
      !section.hidden && !daily.hidden && !document.hidden && document.body.dataset.personalView==='prepare' && panel.isConnected;
    const textFor=()=>stillCurrent() && yahooOwnerLinkPost(approval.value,link.value,confirmed.checked,channel.value,info.fixture);
    const copy=button('PR文とリンクを一緒にコピー',async()=>{
      const publication=textFor(); if (!publication || copy.disabled) return;
      copy.disabled=true;
      try {
        const verified=async()=>{
          const result=await request('/api/personal-copy',{...JSON.parse(approval.input),action:'copy',reviewKey:approval.key});
          if (result.status!==200 || result.text!==approval.value || textFor()!==publication) throw new Error('Draft changed');
          return publication;
        };
        if (typeof ClipboardItem!=='undefined' && navigator.clipboard?.write) {
          await navigator.clipboard.write([new ClipboardItem({'text/plain':verified().then(value=>new Blob([value],{type:'text/plain'}))})]);
        } else await navigator.clipboard.writeText(await verified());
        note.textContent='PR文と本人確認リンクをコピーしました。Threadsの新規投稿に貼り付けてください。';
      } catch { note.textContent='コピーできません。現在の商品・発行リンク・クリップボードの許可を確認してください。'; }
      finally { copy.disabled=!textFor(); }
    });
    copy.disabled=true;
    link.addEventListener('input',()=>{confirmed.checked=false;copy.disabled=true;});
    confirmed.addEventListener('change',()=>{copy.disabled=!textFor();});
    panel.append(label,check,copy,element('p','Yahoo!で発行した短縮URLのみ対応。商品先・報酬先は自動照合せず、本人確認リンクとして扱います。リンクは保存しません。','meta'));
    return panel;
  }
  function syncTransfer() {
    transfer.hidden = !threadsIntent(approvedText?.value, channel.value, info.fixture);
    syncDaily();
    syncCombined();
    syncCreatePosts();
    compose.hidden = !daily.hidden;
    transfer.querySelector('p').hidden = !daily.hidden;
  }
  let editorialTarget = null;
  function resetCard() {
    editorialTarget = null;
    transfer.hidden = true;
    card.hidden = true;
    preview.textContent = '';
    approvedText = null;
    daily.hidden = true;
    restorePostControls();
    daily.replaceChildren();
    syncCreatePosts();
  }
  function canCombineLink() {
    return Boolean(approvedLink && approvedText?.value && (selectedSource === 'rakuten' ?
      rakutenLinkProof && rakutenLinkProof.until > Date.now() : editorialTarget && info.approvedMedium === channel.value));
  }
  function syncCombined() {
    combined.hidden = !canCombineLink();
    if (!linkState.hidden) linkState.textContent=selectedSource==='rakuten' ? (approvedLink && rakutenLinkProof && rakutenLinkProof.until>Date.now() ? '正規リンク：照合済み' : '正規リンク：未照合・有効期限を確認') : approvedLink && editorialTarget && info.approvedMedium===channel.value ? '正規リンク：照合済み' : '正規リンク：未照合（Yahoo!公式発行リンクを本人が取得・確認）';
    const dailyLink = daily.querySelector('[data-daily-link]');
    if (dailyLink) dailyLink.hidden = combined.hidden;
  }
  let generationOutcome='stopped';
  async function generateCard(verified = false) {
    if (generationBusy) return false;
    generationBusy=true;
    generationFailed=false;
    syncCreatePosts();
    try {
      const ready=await generateCardInternal(verified);
      generationFailed=!ready;
      return ready;
    } finally {
      generationBusy=false;
      syncCreatePosts();
    }
  }
  async function generateCardInternal(verified = false) {
    generationOutcome='stopped';
    const target = productUrl.value;
    if(approvedText?.value&&editorialTarget===target&&approvedText.input){
      try{if(JSON.parse(approvedText.input).channel===channel.value){
        syncTransfer();syncCombined();
        generationOutcome=approvedText.plan?.posts?.length===3?'completed':'partial';
        return generationOutcome==='completed';
      }}catch{}
    }
    resetCard();
    candidatePanel.hidden = true;
    localFacts.hidden = info.fixture || selectedSource !== 'yahoo' || channel.value === 'room' ||
      !productUrl.readOnly || library.has(target) || selection?.independent || selection?.api || selection?.web || !target.startsWith('https://store.shopping.yahoo.co.jp/');
    if (channel.value === 'room' || (selectedSource !== 'yahoo' && !(selectedSource==='rakuten' && (selection?.web||selection?.independent||selection?.catalog)))) return;
    if (selection && !selection.local && !selection.independent && !selection.api && !selection.web && channel.value !== info.approvedMedium) clearSelection();
    if (selection && !selection.independent && !selection.api && !selection.web && !verified) {
      details.textContent = selection.title+' ｜ '+(selection.fact ?? (selection.spec.kind === 'generic' ? selection.spec.field.label+' '+selection.spec.field.value : Object.entries(selection.spec).filter(([k])=>k!=='kind')
        .map(([k,v])=>({inches:v+'型',pixels:'解像度 '+v,ml:v+'mL',integrated:'せんとパッキンが一体',lengthCm:'収納時 '+v+'cm',grams:v+'g',ribCm:'親骨 '+v+'cm'})[k]).join('、')));
      candidatePanel.hidden = false;
      return;
    }
    if (!selection && !library.has(target)) return;
    const token = revision;
    note.textContent = '商品情報から紹介文を作成しています…';
    try {
      if (selection?.web && !selection.proof) {
        const active=selection;
        // An interrupted response may only be recovered from the settled receipt.
        // Never send another provider request for that operation.
        const recoverOnly=Boolean(active.attempted);
        active.attempted=true;
        if (!active.inflight) active.inflight=request('/api/personal-web-search',{target,lookup:active.lookup,...(recoverOnly?{recoverOnly:true}:{})});
        const flight=active.inflight;
        let found;
        try { found=await flight; } finally { if(active.inflight===flight) active.inflight=null; }
        if (found.status===200 && found.proof) active.proof=found.proof;
        if (token!==revision || target!==productUrl.value || selection!==active) return;
        if (!active.proof) {
          generationOutcome=found.state==='insufficient'?'insufficient':'stopped';
          active.officialContinuation=Boolean(found.state==='insufficient' && found.diagnostics?.route==='general' && found.diagnostics?.officialAvailable===true && !found.diagnostics?.conflict && !found.diagnostics?.factDomains && !active.officialContinuationUsed);
          note.textContent=found.state==='insufficient'&&found.diagnostics?.route==='public-data'?'公開商品データで型番・仕様の根拠を確認できませんでした。再送せず選択商品を保持します。':found.state==='insufficient'?'商品仕様の根拠を確認できませんでした。'+(found.diagnostics ? '（検索結果：'+(found.diagnostics.results??0)+'件、商品一致：'+(found.diagnostics.eligibleDomains??0)+'サイト、仕様確認：'+(found.diagnostics.factDomains??0)+'サイト、一致：'+(found.diagnostics.matchedFacts??0)+'項目、公式候補：'+(found.diagnostics.officialCandidates??0)+'件。'+(found.diagnostics.detail?.shape?'詳細抽出：表形式 '+found.diagnostics.detail.shape.pipeRows+'行、HTML表 '+found.diagnostics.detail.shape.htmlTables+'件、型番 '+(found.diagnostics.detail.shape.modelPresent?'検出':'未検出')+'、一致 '+(found.diagnostics.detail.matchedFacts??0)+'項目。':'')+(found.diagnostics.independentDetail?'独立情報源の詳細確認：'+(found.diagnostics.independentDetail.results??0)+'件、一致 '+(found.diagnostics.independentDetail.matchedFacts??0)+'項目。':'')+(found.diagnostics.route==='official-only'?'公式情報限定検索済み':found.diagnostics.route==='general-after-official'?'公式・一般情報確認済み':found.diagnostics.officialAvailable?'公式情報確認準備済み':'公式情報の追加経路なし')+'）' : ''):(found.message||'通信結果を確認できないため停止しました。');
          localFacts.hidden=selectedSource!=='yahoo';
          return;
        }
      }
      const input = selection?.catalog ? {input:'C',catalogProof:selection.proof,provider:selectedSource,target,channel:channel.value} : selection?.web ? {input:'C',webProof:selection.proof,provider:selectedSource,target,channel:channel.value} : selection?.api ? {input:'A',sourceProof:selection.proof,provider:'yahoo',target,channel:channel.value} : selection?.independent ? {input:'C',match:selection.match,provider:selectedSource,target,channel:channel.value} :
        selection ? {input:'B',selection,confirmed:true,provider:'yahoo',target,channel:channel.value} : {input:'C', provider:'yahoo', target, channel:channel.value};
      const result = await request('/api/personal-copy', input);
      if (token !== revision || target !== productUrl.value) return;
      const expectedTitle = selection?.catalog ? selection.title : selection?.web ? undefined : selection?.api ? title.value.normalize('NFKC').trim() : selection?.title ?? library.get(target);
      if (result.status !== 200 || !result.text || !result.reviewKey || typeof result.title !== 'string' ||
          !result.title || (expectedTitle !== undefined && result.title !== expectedTitle)) throw new Error();
      // Restored proof is validated by the Worker against current grant and owner.
      // The browser does not store or supply the product name for this path.
      if (selection?.independent || selection?.web || selection?.catalog) {
        selection.title = result.title;
        title.value = catalogTitle = result.title;
      }
      editorialTarget = target;
      preview.textContent = result.text;
      heading.textContent = selection?.catalog ? '販売店記載に基づく確認用の紹介文' : selection?.web ? '確認済みの商品仕様に基づく紹介文' : selection?.api ? '商品情報に基づく紹介文' : selection?.independent ? '確認済みの商品仕様に基づく紹介文' : selection ? '本人確認済みの仕様に基づく紹介文' : 'メーカー仕様に基づく紹介文';
      maker.hidden = !result.maker;
      if (result.maker) maker.href = result.maker;
      else maker.removeAttribute('href');
      makerFacts.textContent = result.evidence;
      webSources.replaceChildren();
      if (selection?.web && Array.isArray(result.sources)) {
        maker.hidden=true;
        for (const [i,url] of result.sources.entries()) {
          const link=element('a','根拠 '+(i+1)+' を開く');
          link.href=url; link.target='_blank'; link.rel='noopener noreferrer';
          webSources.append(link,document.createElement('br'));
        }
        }
      makerEvidence.open = Boolean(selection?.web||selection?.catalog);
      approvedText = {value:result.text, original:result.original, key:result.reviewKey, plan:result.plan, input:JSON.stringify({...input,edited:result.original})};
      card.hidden = false;
      note.textContent = selection?.catalog ? '販売店記載から作成した下書きです。投稿前に商品ページで仕様を確認してください。' : '';
      syncTransfer();
      syncCombined();
      if (channel.value === 'threads' && result.plan?.posts?.length !== 3) {
        // A reviewed introduction is useful even when the editorial plan fails.
        // Do not discard it or automatically switch to a different product.
        note.textContent='紹介文は完成しました。Threadsの朝・昼・夜の投稿に必要な根拠が不足しているため、3投稿は作成していません。';
        generationOutcome='partial';return false;
      }
      generationOutcome='completed';return true;
    } catch {
      if (token === revision) note.textContent = selection?.web ? '仕様検索または根拠審査を完了できませんでした。自動再送は行いません。' : selection?.api ? '商品情報の利用条件または根拠審査を満たせませんでした。再検索で最新の商品情報を取得できます。' : '商品仕様と紹介文の審査結果を確認できません。';
    }
  }
  function clearSelection() {
    selection = null;
    candidatePanel.hidden = true;
    details.textContent = '';
  }
  function setCopyFixture(ref) {
    localFacts.hidden = true;
    clearSelection();
    resetCard();
    fixtureRef = ref;
    title.readOnly = Boolean(ref);
    fact.disabled = Boolean(ref);
    evidence.open = Boolean(ref);
    evidence.querySelector('summary').textContent = ref ? '模擬商品から紹介文を作る' : '本人確認メモで紹介文を作る';
  }
  confirmed.addEventListener('change', () => {
    if (confirmed.checked && fixtureRef) {
      setCopyFixture(null);
      edited.value = '';
    }
  });

  function persist() {
    if (fixtureRef) return;
    try {
      storage.saveDraft({ title: catalogTitle === title.value && !confirmed.checked ? undefined : title.value,
        fact: fact.value, edited: edited.value,
        channel: channel.value, source: selectedSource, itemKey, reintroOf });
    } catch {
      note.textContent = '端末内に下書きを保存できません。';
    }
  }
  async function request(path, data) {
    const options = { redirect: 'error', cache: 'no-store' };
    if (data !== undefined) Object.assign(options, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const response = await fetch(path, options);
    return { ...await response.json(), status: response.status };
  }
  function copyInput(useEdited) {
    const details = { provider: selectedSource, channel: channel.value, ...(useEdited ? { edited: edited.value } : {}) };
    return fixtureRef ? { input: 'A', fixtureRef, ...details } :
      { input: 'B', title: title.value, fact: fact.value, confirmed: confirmed.checked, ...details };
  }
  async function review(useEdited) {
    resetCard();
    const reviewing = ++revision;
    const input = copyInput(useEdited);
    try {
      const response = await request('/api/personal-copy', input);
      if (reviewing !== revision) return;
      if (!useEdited) edited.value = response.original ?? '';
      if (response.text && response.reviewKey) approvedText = { value: response.text, key: response.reviewKey, plan:response.plan, input: JSON.stringify(copyInput(true)) };
      syncTransfer();
      persist();
      note.textContent = approvedText ? '確認済み。PR表記付きでコピーできます。' :
        fixtureRef && response.original ? '模擬初稿を表示しました。この提供元のSNS掲載許可がないためコピーは停止しています。' :
          'コピーできる根拠付き文章がありません。事実や表現を確認してください。';
    } catch {
      note.textContent = '審査結果を確認できません。';
    }
  }
  async function copyReviewed(withLink = false, toThreads = false, introductionOnly = false) {
    if (introductionOnly && (withLink || toThreads || !approvedText?.original || section.hidden || document.body.dataset.personalView !== 'prepare')) return;
    if (toThreads && (compose.disabled || transfer.hidden || withLink)) return;
    const link = withLink === true ? approvedLink : null;
    if (withLink === true && !canCombineLink()) return;
    const target = productUrl.value;
    const approval = approvedText;
    const input = editorialTarget && approval ? JSON.parse(approval.input) : copyInput(true);
    const reviewing = revision;
    if (!approval || approval.input !== JSON.stringify(input)) {
      note.textContent = '先に現在の文章と媒体を審査してください。';
      return;
    }
    async function verifiedText() {
      const result = await request('/api/personal-copy', { ...input, action: 'copy', reviewKey: approval.key });
      if (result.status !== 200 || result.text !== approval.value || reviewing !== revision ||
          approvedText !== approval || (editorialTarget ? productUrl.value !== input.target || channel.value !== input.channel :
          JSON.stringify(copyInput(true)) !== approval.input) || section.hidden) throw new Error('Approval changed');
      if (introductionOnly) {
        // The introduction must be the exact substring of the re-reviewed
        // publication, and retain the advertising disclosure when copied.
        const intro='PR\n\n'+approval.original;
        if (result.text!==intro && result.text!==intro+'\n\n▼Yahoo!ショッピングで見る' && result.text!==intro+'\n\n▼楽天市場で見る') throw new Error('Introduction changed');
        return intro;
      }
      if (link) {
        const checked = await request('/api/personal-link', {channel:channel.value,source:selectedSource,target,affiliate:link,...linkProofFields()});
        if (checked.link !== link || revision !== reviewing || section.hidden || approvedLink !== link || productUrl.value !== target) throw new Error();
        return result.text + '\n' + link;
      }
      return result.text;
    }
    try {
      if (toThreads) {
        compose.disabled = true;
        const text = await verifiedText();
        const destination = threadsIntent(text, channel.value, info.fixture);
        if (!destination || section.hidden || document.hidden || document.body.dataset.personalView !== 'prepare' ||
            approval !== approvedText || revision !== reviewing || transfer.hidden) throw new Error('Draft changed');
        location.assign(destination);
        return;
      }
      // Safari needs clipboard.write to start in the tap handler, before the network response.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const content = verifiedText().then(text => new Blob([text], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        await navigator.clipboard.writeText(await verifiedText());
      }
      note.textContent = introductionOnly ? '商品紹介文をPR表記付きでコピーしました。' : direct.hidden ? 'コピーしました。' : 'PR文をコピーしました。先にThreadsの新規投稿に貼り付けてください。';
    } catch {
      note.textContent = toThreads ? 'Threadsを開けません。本人認証と現在の紹介文の審査結果を確認してください。' :
        'コピーできません。本人認証、審査結果、クリップボードの許可を確認してください。';
    } finally {
      if (toThreads) compose.disabled = false;
    }
  }
  let approvedLink = null;
  let rakutenLinkProof = null;
  const linkProofFields = () => selectedSource === 'rakuten' && rakutenLinkProof ? {rakutenLinkProof} : {};
  linkSource.addEventListener('change', () => {
    selectedSource = linkSource.value;
    yahooHelp.hidden = selectedSource !== 'yahoo';
    if (fixtureRef) edited.value = '';
    setCopyFixture(null);
    productUrl.readOnly = false;
    itemKey = undefined;
    reintroOf = null;
    productUrl.value = affiliateUrl.value = '';
    rakutenLinkProof = null;
    updateProductLinks();
  });
  for (const name of ['input', 'change']) form.addEventListener(name, event => {
    if (event.target === chooser) return;
    if ([title,productUrl,fact,edited,confirmed].includes(event.target)) clearSelection();
    revision++;
    if (event.target !== affiliateUrl) resetCard();
    if (event.target === productUrl || event.target === affiliateUrl) {
      approvedLink = null;
      rakutenLinkProof = null;
      if (event.target === productUrl) updateProductLinks();
    } else {
      approvedText = null;
      if (event.target === linkSource || event.target === channel) approvedLink = null;
    }
    syncCombined();
    if (name === 'change' && event.target === channel) {
      updateProductLinks();
      if (productUrl.readOnly) void generateCard();
      if (affiliateUrl.value && !linkDetails.hidden) void matchLink();
    }
    persist();
    syncCreatePosts();
  });
  async function matchLink(preserveNote = false) {
    approvedLink = null;
    syncCombined();
    const reviewing = revision;
    try {
      const result = await request('/api/personal-link', {
        source: selectedSource, channel:channel.value, target: productUrl.value, affiliate: affiliateUrl.value, ...linkProofFields()
      });
      if (reviewing !== revision) return;
      approvedLink = result.link ?? null;
      syncCombined();
      const message = approvedLink ? '公式リンクの商品先が一致しました。' :
        (selectedSource === 'yahoo' ? '本人のValueCommerce発行元と商品先を確認できません。照合できない短縮リンクは使用できません。' : '公式リンクの商品先を確認できません。');
      note.textContent = preserveNote && note.textContent ? note.textContent+' '+message : message;
    } catch { if (reviewing === revision) note.textContent = (preserveNote && note.textContent ? note.textContent+' ' : '')+'リンクの確認結果を取得できません。'; }
  }
  form.addEventListener('submit', event => event.preventDefault());
  const table = element('div');
  const earnings = element('div');
  const officialReport = element('a','Yahoo!公式の成果確認へ');
  officialReport.href = 'https://shopping.yahoo.co.jp/my/';
  officialReport.target = '_blank';
  officialReport.rel = 'noopener noreferrer';
  const dailyLog = element('div');
  function renderDailyHistory() {
    dailyLog.replaceChildren(element('h3','Threads 3投稿の本人確認履歴'));
    try {
      const records = dailyHistory.list();
      if (!records.length) dailyLog.append(element('p','投稿済みの確認はまだありません。'));
      for (const entry of records) {
        const label = {morning:'朝',midday:'昼',evening:'夜（PR）'}[entry.slot];
        const detail = element('details');
        detail.append(element('summary',entry.date+' ｜ '+label+' ｜ 本人確認済み'),element('p',entry.metadataOnly?'投稿済みの確認のみ保存（本文・リンクは保存していません）。':entry.text));
        dailyLog.append(detail);
      }
    } catch { dailyLog.append(element('p','端末の投稿確認履歴を読み込めません。')); }
  }
  const historyNote = element('p');
  const earningsNote = element('p');
  historyNote.role = earningsNote.role = 'status';
  const tools = [
    ['search', '商品を探す', find('keyword')],
    ['prepare', '投稿準備', element('h2', '投稿準備')],
    ['history', '投稿履歴', element('h2', '投稿履歴')],
    ['earnings', '収益管理', element('h2', '収益管理')]
  ];
  const navigation = find('personal-nav');
  const navButtons = new Map();
  function showView(view, focus = false) {
    document.body.dataset.personalView = view;
    for (const [key, button] of navButtons) button.setAttribute('aria-pressed', String(view === key));
    if (!focus) return;
    const target = tools.find(([key]) => key === view)[2];
    // Focus the search area without opening the iPhone keyboard.
    (view === 'search' ? navButtons.get(view) : target).focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  for (const [view, label, target] of tools) {
    if (view !== 'search') target.tabIndex = -1;
    const entry = button(label, () => {
      if (view==='prepare' && !approvedText && !selection) {
        try { if(dailyDraft.load()) { void restoreDaily(); return; } } catch {}
      }
      showView(view,true);
      if (view==='prepare' && !approvedText && !selection && !note.textContent) note.textContent='下のボタンを押すと、商品を選び、紹介文と朝・昼・夜の投稿文を作成します。';
    });
    navButtons.set(view, entry);
    navigation.append(entry);
  }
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
      earningsNote.textContent = saved.status === 200 ? '確定実績を記録しました。' : '確定実績の保存を確認できません。';
      await renderLedger();
    } catch {
      earningsNote.textContent = '保存結果が未確認です。自動再送は行いません。';
    } finally {
      resultsBusy = false;
    }
  }));
  resultsForm.addEventListener('submit', event => event.preventDefault());
  async function renderLedger() {
    const data = await request('/api/personal-ledger');
    table.replaceChildren();
    earnings.replaceChildren();
    if (data.status !== 200) {
      table.append(element('p', '専用台帳は現在利用できません。'));
      earnings.append(element('p', '専用台帳は現在利用できません。'));
      return null;
    }
    if (!data.posts.length) table.append(element('p', '商品紹介の投稿履歴はまだありません。'));
    for (const post of data.posts) {
      const row = element('p', post.title + ' ｜ ' + post.channel + ' ｜ ' + (post.state === 'posted' ? '投稿済み' : '準備済み'));
      if (post.state === 'prepared') {
        const posted = button('投稿済みにする', async () => {
          posted.disabled = true;
          try {
            const out = await request('/api/personal-ledger', { action: 'posted', postId: post.post_id, epoch: data.epoch });
            historyNote.textContent = out.status === 200 ? '投稿済みを記録しました。' : '台帳の保存状態を確認してください。';
          } catch {
            historyNote.textContent = '結果が未確認です。履歴を開き直して状態を確認してください。';
          }
          await renderLedger();
        });
        row.append(posted);
      }
      if (post.state === 'posted' && post.item_key && (info.fixture || (post.independent_target && library.has(post.independent_target)) || (info.yahooLink && post.target_url && post.item_key.startsWith('yahoo-link:')))) row.append(button('再紹介する', () => {
        if (pendingBlocksChanges()) return;
        selectedSource = linkSource.value = post.source;
        yahooHelp.hidden = selectedSource !== 'yahoo';
        setCopyFixture(null);
        productUrl.readOnly = false;
        productUrl.value = affiliateUrl.value = '';
        approvedLink = null;
        rakutenLinkProof = null;
        itemKey = post.item_key.startsWith('yahoo-link:') ? undefined : post.item_key;
        reintroOf = post.post_id;
        catalogTitle = null;
        clearSelection();
        title.value = post.independent_title ?? post.title;
        channel.value = post.channel;
        fact.value = edited.value = '';
        confirmed.checked = false;
        revision++;
        approvedText = null;
        note.textContent = '再紹介として準備しています。';
        persist();
        if (post.source === 'yahoo' && post.independent_target && library.has(post.independent_target)) {
          productUrl.value = post.independent_target;
          productUrl.readOnly = true;
        }
        if (post.source === 'yahoo' && post.target_url && info.yahooLink && post.channel === info.approvedMedium) {
          affiliateUrl.value = post.target_url;
          productUrl.value = new URL(post.target_url).searchParams.get('vc_url') ?? '';
          productUrl.readOnly = Boolean(productUrl.value);
          linkDetails.open = true;
          void matchLink();
        }
        updateProductLinks();
        void generateCard();
        showView('prepare', true);
      }));
      table.append(row);
    }
    if (!data.results.length) earnings.append(element('p', '確定報酬の記録はまだありません。'));
    for (const entry of data.results) earnings.append(element('p', entry.report_period + ' ｜ ' + entry.provider +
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
  let saving = false;
  function pendingBlocksChanges() {
    try {
      if (!saving && !storage.pending()) return false;
      note.textContent = '先に保存結果を照会してください。';
    } catch {
      note.textContent = '端末の操作記録を確認できません。';
    }
    return true;
  }
  function resolveReceipt(operation, response) {
    if (!storage.finish(operation, response)) {
      note.textContent = response.reason === 'ledger_epoch_changed' ?
        '台帳が復元されたため、以前の保存結果を確認できていません。再登録は停止中です。' :
        '保存結果が未確認です。同じ操作IDで照会できます。';
      return false;
    }
    const reasons = {
      invalid_input: '入力内容に不備があります。修正してから保存できます。',
      invalid_reintro: '再紹介元を確認できません。投稿履歴から選び直してください。',
      duplicate_initial: 'この商品と媒体の初回投稿は登録済みです。投稿履歴を確認してください。',
      fixture_archived: '過去の模擬検証記録は実運用の履歴から隔離しました。'
    };
    note.textContent = response.outcome === 'saved' ? '保存済みの投稿準備を確認しました。' : reasons[response.reason];
    return true;
  }
  async function savePreparation() {
    if (saving) return;
    saving = true;
    try {
      const pending = storage.pending();
      if (pending) {
        const query = new URLSearchParams({ operation: pending.operationId });
        if (pending.epoch) query.set('epoch', pending.epoch);
        const receipt = await request('/api/personal-ledger?' + query);
        if (resolveReceipt(pending, receipt)) await renderLedger();
        return;
      }
      if (!title.value.trim()) return;
      if (((!linkDetails.hidden && affiliateUrl.value) || (reintroOf && !itemKey && !(selectedSource === 'yahoo' && library.has(productUrl.value)))) && !approvedLink) {
        note.textContent = 'リンクを保存する場合は、先に商品先を照合してください。';
        return;
      }
      const savingRevision = revision;
      const data = await renderLedger();
      if (!data?.epoch || section.hidden || savingRevision !== revision) return;
      if (!data.writes) { note.textContent = '台帳への書込みは停止中です。'; return; }
      const operation = { operationId: crypto.randomUUID(), epoch: data.epoch };
      if (!storage.begin(operation.operationId, operation.epoch)) {
        note.textContent = '先に保存結果を照会してください。';
        return;
      }
      const receipt = await request('/api/personal-ledger', {
        action: 'prepare', source: selectedSource,
        title: (selection?.api || selection?.web) ? '提供元の商品' : editorialTarget && approvedText && JSON.parse(approvedText.input).target === productUrl.value ? (selection?.title ?? library.get(productUrl.value) ?? title.value) :
          catalogTitle === title.value && !confirmed.checked ? '提供元の商品' : title.value,
        channel: channel.value,
        ...operation, itemKey, reintroOf, reintroConfirmed: reintroOf !== null,
        ...(approvedLink ? { target: productUrl.value, affiliate: approvedLink, ...linkProofFields() } :
          selectedSource === 'yahoo' && !officialProduct.hidden ? { target: productUrl.value } : {})
      });
      if (resolveReceipt(operation, receipt)) await renderLedger();
    } catch {
      note.textContent = '保存結果が未確認です。同じ操作IDで照会できます。';
    } finally {
      saving = false;
    }
  }
  evidence.append(button('初稿を作成', () => review(false)), button('編集後を審査', () => review(true)),
    button('PR付き文章をコピー', copyReviewed));
  linkDetails.append(button('リンクを照合', () => matchLink()), button('確認済みリンクをコピー', async () => {
      if (!approvedLink || (rakutenLinkProof && rakutenLinkProof.until <= Date.now())) { note.textContent = '先にリンクを照合してください。'; return; }
      try { await navigator.clipboard.writeText(approvedLink); note.textContent = 'リンクをコピーしました。'; }
      catch { note.textContent = 'クリップボードを利用できません。'; }
    }));
  form.append(button('準備を保存・照会', savePreparation), button('端末の下書きを消去', () => {
      if (pendingBlocksChanges()) return;
      try { storage.clearDraft(); dailyDraft.clear(); syncResume(); } catch { note.textContent = '端末の下書きを消去できません。'; return; }
      approvedText = approvedLink = null;
      rakutenLinkProof = null;
      revision++;
      form.reset();
      selectedSource = linkSource.value;
      yahooHelp.hidden = selectedSource !== 'yahoo';
      setCopyFixture(null);
      productUrl.readOnly = false;
      itemKey = undefined;
      reintroOf = null;
      catalogTitle = null;
      title.value = fact.value = edited.value = '';
      updateProductLinks();
    }));
  for (const [view, , heading] of tools.slice(1)) {
    const panel = element('section');
    panel.dataset.personalPanel = view;
    panel.append(heading, ...(view === 'prepare' ? [form] :
      view === 'history' ? [historyNote, dailyLog, table] : [officialReport, element('p','公式マイページのアフィリエイト → レポートでクリック数・成果報酬を確認してください。確定報酬のみ下に記録します。','meta'), earningsNote, earnings, resultsForm]));
    section.append(panel);
  }
  renderDailyHistory();
  navigation.hidden = false;
  const initialView=location.hash.match(/^#view=(prepare|history|earnings)$/)?.[1];
  showView('search');
  if(initialView){history.replaceState(null,'',location.pathname+location.search);navButtons.get(initialView)?.click();}
  addEventListener('urenavi-personal-select', async event => {
    const finish=event.detail.finish ?? (()=>{});
    try {
    if (pendingBlocksChanges()) {
      if (!event.detail.automaticOnly && !section.hidden) showView('prepare',true);
      finish(false,note.textContent);return;
    }
    if (section.hidden) {finish(false,'本人認証を復元中です。','stopped');return;}
    if (generationBusy) {finish(false,'現在の投稿文を作成中です。','stopped');return;}
    generationFailed=false;
    resetCard();
    candidatePanel.hidden=true;
    localFacts.hidden=true;
    selectedSource = linkSource.value = event.detail.source;
    yahooHelp.hidden = selectedSource !== 'yahoo';
    productUrl.value = event.detail.productUrl ?? '';
    productUrl.readOnly = Boolean(productUrl.value);
    affiliateUrl.value = event.detail.affiliateUrl && (selectedSource !== 'yahoo' || info.yahooLink) ?
      event.detail.affiliateUrl : '';
    rakutenLinkProof = selectedSource === 'rakuten' && !info.fixture ? event.detail.rakutenLinkProof ?? null : null;
    setCopyFixture(info.fixture ? event.detail.copyFixtureRef ?? null : null);
    approvedLink = null;
    itemKey = info.fixture ? event.detail.itemKey : undefined;
    reintroOf = null;
    revision++;
    note.textContent = '';
    if (selectedSource === 'yahoo' || selectedSource === 'rakuten') channel.value = 'threads';
    title.value = library.get(productUrl.value) ?? event.detail.title;
    selection = !info.fixture && !library.has(productUrl.value) ? event.detail.selection ?? null : null;
    catalogTitle = info.fixture || library.has(productUrl.value) ? null : title.value;
    fact.value = edited.value = '';
    confirmed.checked = false;
    approvedText = null;
    persist();
    updateProductLinks();
    linkDetails.open = Boolean(affiliateUrl.value);
    const automatic=!info.fixture && (selectedSource==='rakuten' ? Boolean(selection?.web||selection?.independent||selection?.catalog) : selectedSource==='yahoo' && (library.has(productUrl.value) || selection?.web || selection?.api || selection?.independent));
    // Show the selected product and progress immediately, including random selection.
    note.textContent = '商品仕様を確認し、紹介文とThreads投稿を作成中です…';
    showView('prepare',true);
    if (event.detail.identityState==='ambiguous') {
      selection=null;
      generationFailed=true;
      note.textContent='複数の型番または曖昧な販売条件が含まれます。商品仕様を特定できないため自動生成を停止しました。';
      persist();
      syncCreatePosts();
      finish(false,note.textContent,'ambiguous');
      return;
    }
    if (automatic) {
      const ready=await generateCard();
      // Preserve the selected product and evidence after a failed generation.
      // Existing generation guards still control subsequent requests.
      syncCreatePosts();
      if (!linkDetails.hidden && affiliateUrl.value && (ready || generationOutcome==='partial')) await matchLink(true);
      if (!ready && !note.textContent) note.textContent='この商品の紹介文を作成できませんでした。別の商品を選んでください。';
      finish(Boolean(ready),note.textContent || '紹介文とThreads投稿を生成できませんでした。',generationOutcome);
      return;
    }
    if (event.detail.automaticOnly) {
      note.textContent='商品は見つかりましたが、現在利用できる仕様情報の取得先がありません。選択した商品は保持します。';
      generationFailed=true;
      syncCreatePosts();
      finish(false,note.textContent,'insufficient');
      return;
    }
    await generateCard();
    if (!selection && !library.has(productUrl.value)) note.textContent = '商品は見つかりましたが、現在利用できる仕様情報の取得先がありません。選択した商品は保持します。';
    syncCreatePosts();
    if (!linkDetails.hidden && affiliateUrl.value) await matchLink(true);
    finish(Boolean(approvedText),note.textContent,generationOutcome);
    } catch {
      generationFailed=true;
      syncCreatePosts();
      note.textContent='投稿準備を完了できませんでした。自動再送は行いません。';
      if (!event.detail.automaticOnly && !section.hidden) showView('prepare',true);
      finish(false,note.textContent,'stopped');
    }
  });
  async function restoreDaily() {
    if (pendingBlocksChanges() || section.hidden) return;
    let input;
    try { input = dailyDraft.load(); } catch { note.textContent = '投稿準備を読み込めません。'; return; }
    if (!input) { syncResume(); return; }
    if (input.input === 'C' && !input.match && !input.webProof && !library.has(input.target)) { note.textContent = '現在はこの商品の根拠を確認できません。'; return; }
    resetCard();
    revision++;
    selectedSource = linkSource.value = input.provider;
    channel.value = 'threads';
    productUrl.value = input.target ?? '';
    productUrl.readOnly = Boolean(input.target);
    affiliateUrl.value = '';
    approvedLink = null;
    rakutenLinkProof = null;
    itemKey = undefined;
    reintroOf = null;
    setCopyFixture(null);
    title.value = input.input === 'C' ? (input.match || input.webProof ? '' : library.get(input.target)) : input.selection?.title ?? input.title;
    catalogTitle = null;
    fact.value = input.fact ?? '';
    edited.value = input.edited ?? '';
    confirmed.checked = input.input === 'B';
    selection = input.webProof ? {web:true,proof:input.webProof} : input.match ? {independent:true,match:input.match} : input.selection ?? null;
    updateProductLinks();
    showView('prepare', true);
    if (input.input === 'C' || selection) await generateCard(Boolean(selection));
    else await review(true);
  }
  function lockView() {
    revision++;
    approvedText = approvedLink = null;
    resetCard();
    section.hidden = true;
  }
  async function restoreView() {
    if (document.hidden || !section.hidden) return;
    const lockedRevision = revision;
    try {
      const current = await request('/api/personal-status');
      if (current.owner !== info.owner || lockedRevision !== revision || document.hidden) return;
      if (storage.pending()) note.textContent = '前回の登録は保存結果を照会できます。';
      section.hidden = false;
      if (productUrl.readOnly && !fact.value && !edited.value) {
        if ((!generationFailed || generationOutcome==='partial') && await generateCard(selection?.local === true)) {
          showView('prepare');
          if (!linkDetails.hidden && affiliateUrl.value) await matchLink(true);
        }
      }
      else if (confirmed.checked && edited.value && fact.value) void review(true);
      await renderLedger();
    } catch { section.hidden = true; }
  }
  document.querySelector('form[action="/auth/logout"]')?.addEventListener('submit', () => {
    try { storage.clearDraft(); dailyDraft.clear(); } catch {}
    lockView();
  });
  addEventListener('pagehide', lockView);
  addEventListener('pageshow', restoreView);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lockView();
    else void restoreView();
  });
  document.body.dataset.personalReady='true';
  // Restore same-day approved posts on a fresh load, using the Worker review
  // of the signed evidence without contacting the external search provider.
  try {
    const match=location.hash.match(/^#personal-handoff=([\w-]+\.[\w-]+)$/);
    const ticket=match?.[1] ?? sessionStorage.getItem('urenavi-handoff');
    if(match)history.replaceState(null,'',location.pathname+location.search);
    sessionStorage.removeItem('urenavi-handoff');
    if(ticket && info.rakutenHandoff && !pendingBlocksChanges()){
      showView('prepare',true);
      note.textContent='楽天から選択商品を引き継いでいます…';
      const product=await request('/api/personal-handoff',{ticket});
      if(product.status===200&&product.selection)dispatchEvent(new CustomEvent('urenavi-personal-select',{detail:product}));
      else note.textContent=product.message||'商品引継ぎを確認できません。再送は行いません。';
    }else if(!ticket && dailyDraft.load())void restoreDaily();
  }catch{note.textContent='引継ぎまたは下書きを確認できません。再送は行いません。';}
  renderLedger().catch(() => { note.textContent = '台帳を読み込めません。'; });
})().catch(() => {});



