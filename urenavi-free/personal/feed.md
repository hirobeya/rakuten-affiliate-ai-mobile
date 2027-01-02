# 個人用の独立提供データ

初期状態は無効。商品検索の結果は商品URLの完全一致照合に限って使う。
Yahoo! や楽天の API 本文、レビュー、商品ページの転載やスクレイピングは入れない。
本人が利用条件を確認した独立提供元の一括エクスポートだけが対象。
この方式は外部サーバーへアクセスしない。配布元からの取得や契約の検証は自動化していない。

## 入力契約

個人専用 Worker のサーバー側にのみ次の2つを設定する。テストデータは配備しない。
- PERSONAL_SUPPLIER_JSON は UTF-8 の Product 配列。各行の @type は Product、
  brand はブランド名、model は英数とハイフンの型番、category は分類名、
  name は brand、category、model を半角空白で結合した正規名。
  url は根拠の HTTPS URL、offers.url は同じ型番に限定された Yahoo! 商品URL。
  複数型番の混在、対応違い、権利不明の行を含むファイルは承認しない。
  additionalProperty は @type が PropertyValue の配列。name と value を持ち、
  数値は整数と unitText が必要。属性名と単位は feed.mjs、必要な組み合わせは scenes.mjs を参照。
- PERSONAL_SUPPLIER_GRANT は独立した管理者確認記録。source は independent-supplier、
  host はメーカーのホスト名、license は許諾文書の参照先、until は有効期限の Unix ミリ秒、
  sha256 は一括データそのものの SHA-256 小文字16進。
  analysis、generation、cache、storage、social、affiliate、threads、instagram は
  各用途の許諾を個別に確認できたときのみ true にする。外部 AI には送信しない。
  ファイルの更新時は再照合する。失効時は grant を取り除く。

ハッシュは承認時と同じデータかを判定する。権利の有無、商品対応や仕様の真偽を証明しない。
一括ファイルが環境変数の上限を超える場合は有効にしない。
テスト用の契約例は test/feed.test.mjs にある。
