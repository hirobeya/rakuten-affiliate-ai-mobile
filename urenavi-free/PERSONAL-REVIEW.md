# ウレナビ個人専用統合の実装記録

2026年12月7日（JST）。基準は PR #191 の b8e17ea12160969c446e589f334dddf811f0c2f8。終了SHAと変更ファイルはDraft PRのコミットと差分を参照。

## 提供元とG6の判定

| 項目 | 楽天 | Yahoo! |
|---|---|---|
| 今回の判定 | 不成立。個人Workerの登録・資格を照合できず実通信停止 | 条件付き成立。既存QAとは別に今回の用途・資格・登録・残枠の確認が必要で実通信停止 |
| 規約・正規リンク | 商品情報と該当する楽天商品リンクの対応が必要。APIのアプリID・アクセスキー・本人提携は未確認。リンクは公式発行・商品一致を確認する | 商品APIの案内はValueCommerceを掲載。一般Web API商用FAQの適用範囲と、別制度の公式直接リンクの利用は分けて確認。本人提携とリンクの実商品の一致は未確認 |
| API原文の6操作 | メモリ解析、ローカル生成、キャッシュ、永続保存、外部AI送信、SNS掲載は今回の用途に対して個別未確認 | 同左 |
| 無料枠・制限単位・既存との共有 | 実資格、登録オリジン、共用台帳、実残量とも未確認 | 同左 |

適用資料は [楽天のAPI規約](https://webservice.rakuten.co.jp/guide/rule)、[利用目的FAQ](https://webservice.faq.rakuten.net/hc/ja/articles/900001974363)、[商品検索](https://webservice.rakuten.co.jp/documentation/ichiba-item-search)、[Yahoo!商品API](https://developer.yahoo.co.jp/webapi/shopping/)、[API提携案内](https://developer.yahoo.co.jp/webapi/shopping/affiliate.html)、[商用FAQ](https://support.yahoo-net.jp/PccDeveloper/s/article/H000011080)、[公式直接プログラム](https://shopping.yahoo.co.jp/notice/affiliates/)。[楽天の次回案内](https://affiliate.rakuten.co.jp/info/)は12月15日まで。復旧日は未確定。両社とも `personal/providers.mjs` の実通信判定は閉鎖。商品API・生成AIへの通信は0回。Upstash・D1の実サービス消費は未計測。

## 工程と合格状態

| 工程 | 実施・再利用 | 基準・検証 | 残作業 |
|---|---|---|---|
| G1 | 個人Worker、別ホスト拒否、Access固定チームJWT、静的配信前の認証。既存静的資産を再利用 | 署名、本人、audience、期限、鍵ローテーション、未認証資産をローカル確認 | 対象アカウントでAccess・プレビューURL・実バインディング確認 |
| G2 | 商品アダプター・検索・比較・お気に入りを再利用。模擬商品と実通信停止を分離。予約と不明時停止をLuaで実装 | 2社の正規化、順位、予算、詳細、予約不成立・429相当時の重複送信0を模擬で確認 | 実Upstashの隔離照合、実制限単位・残枠を確認。停止解除用の確認手順と実送信ゲートの接続は保留 |
| G3 | 既存商品理解・根拠・生成・審査、B入力、編集とPR付きコピーを接続。Aの処理別許可契約をテスト | 模擬入力でPR保持、根拠外の拒否、AのSNS掲載未確認でコピー0 | Aの許可済み原文による実運用と6軸独立採点、初稿・本人編集の実測、媒体別の実機確認 |
| G4 | 専用D1スキーマ、初回一意、再紹介、操作指紋、書き出しと隔離復元、本人投稿と確定報酬を分離。楽天公式リンクと商品先を本人入力から通信なしで照合 | SQLiteで重複、異内容、再紹介、応答消失、古い復元世代の拒否、書き出し復元を確認 | 実D1とTime Travel、iPhone再認証、Yahoo!公式短縮リンクの照合と本人資格の確認。正規リンク確認前の実運用は保留 |
| G5 | 既存回帰＋追加境界テストとWranglerのdry-run | リポジトリ回帰とバンドル。隔離Preview、実行SHA・CPU・無料枠・iPhone実機は未確認 | 個人Worker専用Cloudflare認証・Access・D1の設定と隔離配備後に合否判定 |

配備時は `wrangler.personal.jsonc` を個人Workerだけに使う。ルートとプレビューは既定OFF。承認済みアカウントでAccess保護済みの個人URL、正しい `PERSONAL_ORIGIN`、Access issuer/audience/本人subject、専用D1 binding `PERSONAL_DB` を確認する。Cloudflareの実際の契約・バインディング確認前にルートを開けない。模擬で使用する場合のみ `PERSONAL_FIXTURES=true`。

台帳の復元は書込みを閉じた専用環境で実施する。復元前に書出し・現在のチェックポイントと未確定の操作を保全し、復元後に新しい `PERSONAL_LEDGER_EPOCH` を設定する。復元前の未確定操作はD1で追跡し、不明の間は該当書込みを再開しない。隔離のマイグレーションは `personal-migrations/0001_ledger.sql` と `personal-migrations/0002_operation_rejections.sql` を順に適用する。古い操作IDが復元先で見つからない場合は再登録を認めない。

## PR #192 限定修正

| 指摘 | 実装と確認 |
|---|---|
| A-1 | サーバーの提供元・出所・アフィリエイト投稿目的ごとの6操作を接続。Aはサーバー所有のfixture参照のみ。生成とSNS掲載の許可を分け、実原文と外部AI送信は停止。Bは独自確認の事実を受け付け、クライアントの提供元原文参照や許可指定を拒否する。任意の自由入力の出所は機械で判定できない。 |
| A-2 | 既存の原文照合・文章審査を再実行し、承認済みの主張を維持する範囲で接続句の読点・丁寧体を許す。コピー時に本人認証・媒体・許可・現在本文を再検証。主張変更・異なる媒体・認証失効・審査キーなしのコピーを模擬試験で拒否。 |
| B-1 | 端末の下書きと本人別の操作記録を分離。24時間後も操作IDと世代を保持し、別本人から見えないことを検証。 |
| B-2 | D1で投稿と確定拒否を排他的に記録。初回重複・入力不正は元IDで理由を取得可能。照会不能・404・応答消失は不明扱いとして元IDを維持する。 |
| B-3 | 未確定操作と保存済み投稿に送信世代を保持。再紹介元は下書きに保存。旧世代の確定結果だけを照会で回収し、旧世代の再登録を拒否。書き出しv1の読込みと、確定拒否・送信世代を保持するv2の復元を扱う。iPhone Safari実測は保留。 |

ローカルD1模擬環境で2本のマイグレーション、同時登録と確定拒否、元IDでの照会を確認した。隔離クラウド配備はCloudflareの無料契約、専用Worker・Access・D1、個人環境のUpstashの確認後に行う。

## 2026年12月8日 本人認証の変更

Zero Trustの初期設定が支払い方法を求めるため、ヒロの承認で、本人認証のみGitHub OAuthへ切り替えた。専用WorkerとD1、データ分離、実商品APIとAIの停止は既存の構成を使用する。GitHubユーザーの不変IDで本人一名を確認。認可コードにはstate・PKCE S256を使用し、要求するGitHub権限は空欄。GitHubトークンは本人確認の一回に使用し保持しない。WorkerのHTTP専用Cookieは1時間で失効する。

GitHub OAuthアプリのコールバックは `https://urenavi-personal.hirobeya.workers.dev/auth/github/callback`。専用Workerの `PERSONAL_GITHUB_CLIENT_ID` とシークレット `PERSONAL_GITHUB_CLIENT_SECRET` を設定する。設定と隔離配備済みバージョンを確認してから専用workers.devのみ有効化し、プレビューURLは無効を維持する。未認証時はログイン案内だけを返し、資産・API・台帳は401。実GitHubログインと別本人の拒否は配備後に確認する。
