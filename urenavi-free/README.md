# 無料ウレナビ

楽天市場とYahoo!ショッピングの商品発掘・比較用Worker。UIはログイン不要。隔離QAの固定URLにのみ Basic 認証を適用する。既存のVercel環境・有料版・本番DBと設定を共有しない。

## 取得元と表示

- 楽天の売れ筋・リアルタイムは公式ランキングAPIの順位。急上昇は取得元更新時刻が5分以上離れた同条件の2回に共通する商品について、公式順位が改善した幅を表示する。履歴は最長1時間。比較元の時刻も表示する。
- Yahoo!の高評価トレンドは注文人数・レビューなどを組み合わせた公式順位。キーワード検索の人気候補は取得範囲内のレビュー件数順。高料率候補はYahoo!の掲載料率順。
- 楽天の高報酬候補は取得した商品の価格×掲載料率（1商品1,000円上限）を参考額として並べる。成果の確定は楽天のレポートで確認する。価格、掲載料率、レビュー件数、順位が欠ける場合はその値を補わない。
- 季節の注目商品は日本時間の季節に合う編集キーワードから商品検索する。商品カード、詳細、比較は取得元を表示し、取得日時と提供元更新日時を区別する。お気に入りには商品識別子のみ保存する。
- 楽天の購入リンクは対象商品と照合済みの公式アフィリエイトURLを優先する。Yahoo!は公式の商品リンクを使用する。Amazonは公式ページへのリンクのみ。
- [楽天商品検索API](https://webservice.rakuten.co.jp/documentation/ichiba-item-search) ／ [楽天キャッシュ条件](https://webservice.faq.rakuten.net/hc/ja/articles/900001974343) ／ [楽天の他社商品併置](https://webservice.faq.rakuten.net/hc/ja/articles/900001970786) ／ [Yahoo!商品検索](https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html) ／ [Yahoo!高評価トレンド](https://developer.yahoo.co.jp/webapi/shopping/shopping/v1/highRatingTrendRanking.html)

## 隔離QA

- 専用の `urenavi-free-qa-191` Workerで、対象ブランチの作業ツリーから `node urenavi-free/deploy-qa.mjs` を実行する。Workerのバージョンを `verify` エイリアスにアップロードし、認証付きのメタデータで実行SHAとバージョンIDを照合する。QAの通常ルートは `workers_dev: false`。
- 設定はWorkers Buildsの変数・シークレットを使用する。従来の `URENAVI_FREE_PREVIEW_PASSWORD`、`URENAVI_FREE_REDIS_URL`、`URENAVI_FREE_REDIS_TOKEN` を再利用する。集計用の `URENAVI_FREE_EVENT_SECRET` が未設定なら、QAに限りパスワードから用途別に導出する。
- 楽天は登録済みのQA URL、アプリID・アクセスキー・運営者のアフィリエイトIDとその照合用SHA-256、`URENAVI_FREE_RAKUTEN_ENABLED=true` を使用する。Yahoo!は `URENAVI_FREE_YAHOO_APP_ID`、`URENAVI_FREE_YAHOO_TERMS_CONFIRMED=true`、`URENAVI_FREE_YAHOO_ENABLED=true` を使用する。各社の条件と該当する利用登録を確認できた設定だけ有効にする。
- 楽天キャッシュの利用条件を確認した環境で `URENAVI_FREE_CACHE_APPROVED=true` を設定すると、共有キャッシュが60秒間有効になる。さらに `URENAVI_FREE_RANK_HISTORY_APPROVED=true` を設定すると急上昇を利用できる。Yahoo!商品データの共有キャッシュは使用しない。
- 配備先の照合後、利用可能な提供元のランキングと楽天リアルタイム／Yahoo!検索を各1回実行し、件数と取得日時を出す。停止・設定不足は提供元別に記録する。商品や認証情報をビルドログに書かない。

## 無料枠と停止

- Workers Freeは1日100,000リクエスト。Upstash Freeは月500,000コマンド、250 MB。予約・完了に加えて詳細、クリック、楽天キャッシュなどに1取得あたり36コマンドを見込み、拒否・監視用に25%を確保し、31日で割った上限は336取得/日。楽天・Yahoo!共通の上限を `URENAVI_FREE_DAILY_LIMIT` で1〜336、IPごとの1分上限を `URENAVI_FREE_SEARCHES_PER_IP_MINUTE` で1〜8に設定できる。UTCの日次枠は公開・QAで同じRedisを使用した場合も共有する。
- 楽天とYahoo!は独立した送信中フラグで保護し、同じ提供元への予約は最低2秒間隔。Yahoo!商品検索APIの30件/分に対応する。429、通信結果不明、Redis障害では送信を自動再試行しない。通信枠を先に計上し、提供元の送信枠は60秒で解放する。成功時は予約を完了し、結果不明の同一条件には計上記録と同じ48時間の保存期間中に再送しない。明示的な429を受けた提供元はUTCの日付が変わるまで停止する（最低60秒）。旧版の期限なし予約は記録を照合してから復旧する。
- [Yahoo!商品検索の利用制限](https://developer.yahoo.co.jp/changelog/2022-05-20-shopping294.html) ／ [Upstash Free](https://upstash.com/pricing/redis)

## 公開判定

隔離QAで公式データ取得、順位と根拠の表示、最大3商品の比較、お気に入り再取得、購入リンクの一致を確認する。成功した提供元と機能から公開可否を判定する。一般公開は専用の `urenavi-free-public` Workerに限定し、対象URL・バージョン・`URENAVI_FREE_PUBLIC_SHA`・`URENAVI_FREE_PUBLIC_ENABLED=true` を照合する。公開先に登録したアプリ情報と無料枠を使用する。公開URLの設定はQAスクリプトの対象外。

公開用の構成は `wrangler.public.jsonc` を使う。初期状態では workers.dev、プレビューURL、公開ルートを無効にしている。公開先が確定したら、公開専用Workerの `URENAVI_FREE_PUBLIC_ORIGIN` に正確なHTTPS originを設定し、検証済みコミットのタグと `URENAVI_FREE_PUBLIC_SHA` を一致させる。公開先で利用できるYahoo!の登録設定、無料プランのRedis接続、公開用の集計シークレットを設定する。QAパスワードは公開用Workerに設定しない。楽天が利用できない間は楽天のフラグを有効化しない。承認後に限り公開フラグと公開ルートを有効にする。
