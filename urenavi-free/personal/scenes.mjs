import { validateGeneric, genericMeasures } from '../public/personal-state.mjs';
// Structured facts only. Selection drafts require owner verification before release.
// Each sentence family requires the complete set of facts behind its benefit.
const positive = n => Number.isSafeInteger(n) && n > 0;
const paragraph = (...parts) => parts.join('\n\n');
const rules = [
  {
    needs:{kind:'bottle', integrated:true, ml:positive},
    write({ml},name) {
      const fact = ml+'mL。せんとパッキンが一体。';
      return {fact,text:paragraph(
        '朝、水筒にお茶を入れようとしたら、昨日洗ったパッキンが見つからない。そんなこと、ありませんか？',
        name+'（'+ml+'mL）は、せんとパッキンが一体になっています。',
        '夜はせんと一緒に洗って、朝はそのまま水筒に。パッキンのつけ忘れが気になる方や、毎日水筒を持って出かける人に。')};
    }
  },
  {
    needs:{kind:'display', inches:n=>Number.isFinite(n)&&n>0, pixels:v=>/^\d{3,5}×\d{3,5}$/.test(v)},
    write({inches,pixels},name) {
      const fact = inches+'型、解像度は'+pixels+'。';
      return {fact,text:paragraph(
        'オンライン会議中、資料を開くたびに相手の顔が隠れてしまう。そんなときは、資料用にもう一画面。',
        name+'は'+fact,
        'ノートPCが拡張表示に対応していれば、手元の画面には会議を、'+inches+'型の画面には資料を。ページをめくりながら、相手の表情も追えます。')};
    }
  },
  {
    needs: {kind:'umbrella',lengthCm:positive,grams:positive,ribCm:positive},
    write({lengthCm,grams,ribCm}, name) {
      if (lengthCm > ribCm) return null;
      const size = 'たたむと全長'+lengthCm+'cm、重さは'+grams+'g';
      return {fact:size+'。親骨は'+ribCm+'cm。',text:paragraph(
        '朝は晴れ、帰りは雨の予報。\n折りたたみ傘を入れる余裕、通勤バッグにありますか？',
        name+'は、'+size+'。\n親骨の長さは'+ribCm+'cmです。',
        'バッグの底に横向きで入るか、内ポケットに立てておけるか。\n雨が降らなかった日の持ち歩きまで考えて選びたい人に。')};
    }
  },
  {
    needs: {kind:'box',stack:true,front:true,widthCm:positive,depthCm:positive,heightCm:positive},
    write({widthCm,depthCm,heightCm}, name) {
      const size = '幅'+widthCm+'×奥行'+depthCm+'×高さ'+heightCm+'cm';
      return {fact:'積み重ねた状態で前から開閉可能。外寸は'+size+'。',text:paragraph(
        '積み重ねた収納ボックス。取りたいものほど、いちばん下に入っていませんか？',name,
        '重ねたまま手前から開けられるので、上の箱を下ろさずに取り出せます。',
        'クローゼットに並べるなら、外寸は'+size+'。\n開け閉めするスペースも、手前に空けておいてくださいね。')};
    }
  },
  {
    needs: { kind:'bottle', dishwasher:'all', lid:true, gasket:true, ml:positive },
    write({ml}, name, brand) {
      if (!brand) return null;
      const identity = name+'（'+ml+'mL）';
      const wash = brand+'のこの水筒、\n本体もフタもパッキンも、全部食洗機OK。';
      const fact = identity+'。本体とフタ、パッキンを含む全パーツが食洗機対応。';
      if (ml < 500) return {fact, text:paragraph(
        '散歩のお供に、500mLだとちょっと多い。\nそんな日は、'+ml+'mLの水筒で出かけませんか？',
        wash, '帰ったら、朝使ったマグカップと一緒に食洗機へ。', identity)};
      if (ml <= 650) return {fact, text:paragraph(
        ml === 500 ? 'お弁当箱は食洗機に入れるのに、\n水筒だけ手洗いするの、地味に面倒じゃないですか？' :
          '職場で飲むお茶、500mLだと夕方にちょっと足りない。\nこの水筒なら、あと'+(ml-500)+'mL入ります。',
        wash, '仕事から帰ったら、ボトル用のスポンジを取り出す前に、\n水筒もお弁当箱と一緒に食洗機へ。',
        '毎日の洗い物を少しでもラクにしたい人に。', identity)};
      return {fact, text:paragraph(
        '部活の水筒が出てきたのは、夕食のお皿を食洗機に入れたあと。\nそこからもう一度、手洗いを始めるのは面倒ですよね。',
        identity, wash, '食洗機に入るサイズなら、'+ml+'mLの水筒も夕食のお皿と一緒に洗えます。')};
    }
  },
  {
    needs: { kind:'binder', binding:'pressure', staples:false, release:'rub', sheets:positive },
    write({sheets}, name) {
      const capacity = 'コピー用紙約'+sheets+'枚';
      return {fact:capacity+'を針なしで圧着。とじ部を硬い物でこすると外せる。', text:paragraph(
        '会議中はひとまとめに。終わったら、1枚ずつスキャンしたい。', name,
        '針を使わずに、'+capacity+'をギュッと圧着。\nとじたところをペンのキャップなど硬いものでこすれば、紙を外せます。',
        'あとでバラす資料なら、とじるときに「外しやすさ」も選んでみませんか？')};
    }
  },
  {
    needs: { kind:'paperRoll', stopper:true, oneHand:true, magnet:true, diameterCm:positive, heightCm:positive },
    write({diameterCm,heightCm}, name) {
      const size = '直径'+diameterCm+'cm・高さ'+heightCm+'cm';
      return {fact:'マグネット式。ストッパーで片手カットに対応。対応ロールは'+size+'。', text:paragraph(
        '片手でボウルを支えたまま、もう片方の手でキッチンペーパーを1枚。',
        'ストッパーがロールを押さえてくれるから、ボウルから手を離さずに切れます。\nマグネットがつく冷蔵庫の側面に取り付ければ、調理台はまな板を置くスペースに。',
        name+'\n対応するロールは'+size+'です。')};
    }
  }
];
export function plan(spec, name, brand) {
  if (!spec || !name) return null;
  if (spec.kind === 'generic') {
    if (!validateGeneric(name,spec,true)) return null;
    const {label,value} = spec.field;
    const measures = genericMeasures(spec);
    const fact = measures.map(f=>f.label+' '+f.value).join('。');
    const capability = measures.find(f=>f.label==='機能');
    if (capability) {
      const action = capability.value;
      const visual = action.match(/(水量|残量|温度|充電残量)を確認できる$/u);
      const adjust = action.match(/^(高さ|角度|高さと角度|角度と高さ)を調整できる$/u);
      const remove = action.match(/^(ふた|カバー|取っ手|仕切り|トレー)を取り外せる$/u);
      let lead,close;
      if (visual) {
        lead = visual[1]+'を確かめたいとき、見る方向によって表示が隠れるのは困りますよね。';
        close = '置く向きを変えることが多い方や、確認する方向を気にせず選びたい方に。';
      } else if (adjust) {
        lead = '使う場所や姿勢が変わるたび、同じ'+adjust[1]+'では使いにくいことも。';
        close = 'いつも同じ場所で使うとは限らない方や、使う姿勢に合わせたい方に。';
      } else if (remove) {
        lead = '使う前や片付けるとき、'+remove[1]+'が外せるかどうかも意外と大切。';
        close = '必要なときに'+remove[1]+'を外して扱いたい方に。';
      } else if (action === '折りたたんで収納できる') {
        lead = '使い終わった道具を出しっぱなしにせず、しまっておきたい。';
        close = '使うときだけ広げて、使わない時間の置き場所も考えて選びたい方に。';
      } else {
        const household = {
          '積み重ねて収納できる':['棚の中を整理したいとき、横に並べるだけでは置く場所が足りないことも。','収納する場所の幅と、重ねたときの高さも考えて選びたい方に。'],
          '吊り下げて収納できる':['床や台に道具を置かずに片付ける場所も考えておきたいですね。','使い終わったら掛けて片付けたい方に。'],
          'マグネットで固定できる':['道具を手の届く場所に置きたいとき、取り付け方も選ぶポイント。','マグネットで取り付けられる場所に道具をまとめたい方に。'],
          '仕切りの位置を変更できる':['収納する物の大きさが変わると、仕切りの位置が合わなくなることも。','入れる物に合わせて区切り方を考えたい方に。'],
          '食器洗い乾燥機で洗える':['食事の後は、調理や保存に使った道具を洗うところまでが家事ですね。','食器洗い乾燥機で洗える範囲も確認しながら選びたい方に。'],
          '長さを調整できる':['道具を使う場所が変わると、手が届く範囲も変わりますね。','普段の作業場所に合わせて長さを選びたい方に。']
        };
        if (!Object.hasOwn(household,action)) return null;
        [lead,close] = household[action];
      }
      const specs = measures.filter(f=>f.label!=='機能').map(f=>f.label+'は'+f.value+'。').join('');
      return {fact,text:paragraph(lead,name+'は'+action+'仕様です。'+specs,close)};
    }
    const scenes = {
      '重量':['同じような道具でも、重さは意外と違うもの。','今使っている道具を量って、重さの違いを比べてみませんか？'],
      '容量':['必要な量は、人によって違いますよね。','普段必要な量を書き出して、この容量で足りるか考えてみませんか？'],
      '外寸':['新しい道具を迎える前に、使う予定の場所の寸法を測っておきたいですね。','幅だけでなく、奥行きと高さも。手元の寸法と照らし合わせてみませんか？']
    };
    const [lead,close] = scenes[label];
    const secondary = measures.slice(1).map(f=>f.label+'は'+f.value+'。').join('');
    const checks = {'外寸':'置く場所に収まるか','容量':'普段必要な量を満たせるか','重量':'普段扱うときに無理のない重さか'};
    const comparison = measures.length > 1 ? measures.map(f=>checks[f.label]).join('、')+'。使う前に確かめておきたい方に。' : close;
    return {fact,text:paragraph(lead,name+'の'+label+'は'+value+'。'+secondary,comparison)};
  }
  const rule = rules.find(({needs}) => Object.keys(needs).length === Object.keys(spec).length &&
    Object.entries(needs).every(([k,v]) => Object.hasOwn(spec,k) &&
      (typeof v === 'function' ? v(spec[k]) : spec[k] === v)));
  return rule?.write(spec,name,brand) ?? null;
}

