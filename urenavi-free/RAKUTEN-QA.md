# 楽天ウェブサービス復旧後の隔離QA手順

1. [楽天公式のお知らせ](https://affiliate.rakuten.co.jp/info/)で管理画面の復旧を確認する。12月15日は次回案内の期限で、復旧日は未確定。
2. [楽天ウェブサービスのアプリ一覧](https://webservice.rakuten.co.jp/app/list)で無料版専用アプリを登録する。許可サイトは固定QA URLの `https://verify-urenavi-free-qa-191.hirobeya.workers.dev/`。一般公開先は専用の `https://urenavi-free-public.hirobeya.workers.dev/` を候補とする。公開先の確定と利用条件の照合を済ませてから登録する。
3. Cloudflareの隔離Worker `urenavi-free-qa-191` の **Settings → Build → Variables and secrets** に設定する。以下はコードが使用する6項目。6番目のOriginは配備スクリプトが隔離URLで設定する。

| 変数 | 設定 |
| --- | --- |
| `URENAVI_FREE_RAKUTEN_APP_ID` | 専用アプリのIDをビルドシークレットに登録 |
| `URENAVI_FREE_RAKUTEN_ACCESS_KEY` | 同じアプリのアクセスキーをビルドシークレットに登録 |
| `URENAVI_FREE_RAKUTEN_AFFILIATE_ID` | 運営者のアフィリエイトIDをビルドシークレットに登録 |
| `URENAVI_FREE_APPROVED_AFFILIATE_HASH` | 同じIDを改行なしでSHA-256に変換した16進値をビルドシークレットに登録 |
| `URENAVI_FREE_RAKUTEN_ENABLED` | 登録内容と照合値を確認後、ビルド変数に文字列 `true` を設定 |
| `URENAVI_FREE_RAKUTEN_ORIGIN` | Worker実行時変数。配備スクリプトが固定QA URLを末尾スラッシュなしで設定 |

秘密値と照合値は管理画面に直接設定する。チャット、ログ、コード、シェル履歴に貼らない。既存のQA認証とRedisを使用する。順位履歴を検証するときは、楽天の保存条件を確認した上で、任意のビルド変数 `URENAVI_FREE_CACHE_APPROVED` と `URENAVI_FREE_RANK_HISTORY_APPROVED` を有効にする。

4. 隔離QA配備後、認証付きの `/api/qa-version` でSHAとバージョンを照合し、`QA_RAKUTEN_CONFIG_READY` を確認する。次の順で各1回だけ送信する。429、取得停止、形式異常の場合は続けて送信せず、通信枠と診断を確認する。

| 順序 | 操作 | 合格条件 |
| --- | --- | --- |
| 1 | 日次ランキング | HTTP 200、実商品1件以上、公式順位、商品識別子と取得日時 |
| 2 | リアルタイムランキング | HTTP 200、実商品1件以上、公式順位と提供元時刻。履歴は同じ条件の公式時刻で照合 |
| 3 | 商品検索 | HTTP 200、実商品1件以上、価格・レビュー・料率の実値、公式の商品URL。報酬は料率取得時のみ推定表示 |

取得済み商品で詳細・比較・お気に入り・購入リンクを確認する。アフィリエイトリンクは対象商品への一致を確認する。急上昇は5分以上離れた公式更新時刻の履歴が揃うまで履歴不足と表示する。追加取得はこの確認に必要な場合のみ行う。

公式仕様：[検索20260701](https://webservice.rakuten.co.jp/documentation/ichiba-item-search) ／ [ランキング20220601](https://webservice.rakuten.co.jp/documentation/ichiba-item-ranking) ／ [保存条件](https://webservice.faq.rakuten.net/hc/ja/articles/900001974343)
