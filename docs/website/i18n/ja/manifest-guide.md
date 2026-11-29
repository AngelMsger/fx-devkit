# マニフェストのソースを作成する

fx には CLI、既定のツール定義、内蔵 Agent Skill が含まれます。ワークスペースの宣言は各チームが用意します。既存のソースを使用する、checkout をインポートする、または以下の最小構成から始められます。プライベートレジストリはマニフェスト形式の要件ではありません。

## ディレクトリ構成 {#source-layout}

ソースは業務リポジトリを置くワークスペースの外に置きます。

```text
team-workspace/
  manifest/
    workspace.yaml
    environments.yaml
    tools.yaml
    members.yaml
    harness.yaml
  AGENTS.md
  docs/
  skills/
```

必須なのは `manifest/workspace.yaml` だけで、リポジトリとワークスペースの provider を記述します。environments は環境とプラットフォーム座標、tools は内蔵ツール定義の上書き、members はメンバー情報、harness は MCP とルールです。これらは任意ですが、members には `sensitive: true` が必要です。

AGENTS.md、docs/、skills/ にはチームのガイドや Skill を追加できます。環境、メンバー、harness 文書を省略すると、その能力は未設定になります。資格情報は各ツールが管理し、これらの文書には保存しません。

fx はどのツールも前提にしません。同梱する CLI は「fx が動かし方を知っているツールの目録」であり、ワークスペースのツールチェーンは結び付けた provider から導出されます。`ci` を `jenkins-cli` に結び付ければ Jenkins の配下ツールがツールチェーンに入り、最低バージョン、インストール方法、コマンドは引き続き fx が維持します。したがって多くのチームに tools.yaml は不要です。

tools.yaml で宣言するのは、どの結び付けもそのツールをもたらさない場合だけです。チーム独自のツールや、fx が知らないツールが該当します。同梱ツールの名前を書くこともまた宣言のすべてで、fx のコマンドは信頼されたままなので確認は不要です。内蔵の事実と異なる場合だけフィールドを上書きしてください。上書きしたフィールドはチームのものとなり、実行前に fx が改めて確認します。

`fx tool list` はこのワークスペースが持つツールと、それが「なぜここにあるか」を示します。`binding` は結び付けによる導出、`manifest` はこの文書での宣言です。`fx tool list --catalog` は、fx が知っていてもこのワークスペースが選んでいないツールも併せて表示します。

この文書が同名のツールを宣言していれば、fx が実装していない provider を能力に結び付けることもできます。その場合 fx は入口座標を示さず、準備状況はそのツールだけから判断します。

内蔵ツールには最低バージョンが定義されています。`fx tool show <tool>` で有効な要件を確認し、`fx tool update <tool> --dry-run` で更新を事前確認できます。互換性のために別の基準が必要な場合は、`manifest/tools.yaml` の `min_version` を上書きしてください。最低バージョンは npm のインストール先バージョンを固定するものではありません。

## 初期化時にチームツールをインストールする {#install-a-team-tool-during-initialization}

fx 0.4.0 以降では、`manifest/tools.yaml` で初期化時のインストールを指定できます。

```yaml
schema_version: 3
min_cli: '0.4.0'
tools:
  - name: example-team-tool
    install_on_init: true
    install: [{ via: npm, spec: '@example/team-tool' }]
```

新しいマシンにすべて入れたいチームは `defaults` に一度だけ書けます。個々のエントリで `false` に戻せます。

```yaml
schema_version: 3
defaults:
  install_on_init: true
tools:
  - name: example-optional-tool
    install_on_init: false
```

上記のパッケージ名と実行名は架空です。Registry と認証は利用者の npm 設定を使います。`fx init` は `install_on_init: true` の有効なツールが見つからない場合だけ、リポジトリと Skill の同期前にインストールします。実行前にインストールとバージョン確認の正確なコマンドを承認します。既存のツールは最低バージョン未満でも保持され、更新は `fx tool update` で行います。通常の `fx sync` はパッケージをインストールせず、初期化もサービスにログインしません。

成功時の `tool_install` に実行結果が入ります。dry-run はソースを取得・保存せず、インストーラーを実行しないため、`tool_install` と `sync` は null です。読み取り専用ではインストールできません。インストールまたはバージョン確認に失敗すると `INIT_TOOL_INSTALL_FAILED` になります。登録済みの場合もあるため、npm のアクセスや PATH を修復し、同じディレクトリとソースで再実行してください。

## ローカル準備と個人のログイン {#local-preparation-and-personal-sign-in}

ツール文書は schema 3 を使い、run 手順ごとに目的を宣言します。

```yaml
schema_version: 3
tools:
  - name: example-team-tool
    required: true
    install: [{ via: npm, spec: '@example/team-tool' }]
    install_on_init: true
    setup:
      - id: local
        kind: run
        phase: prepare
        title: Prepare local files
        run: [prepare]
        verify: { file: ~/.example-tool/ready }
```

`prepare` は正確なコマンドの承認後、初期化中に非対話で実行されます。`authenticate` は init では既存の認証状態だけを確認し、不足時は利用者へ引き継ぎます。manual/file は検証と引き継ぎのみです。検証済みの操作は省略し、`init --resume` は残りを続けます。独自の実行ファイルを宣言しただけでは認証は要求されません。必要なら `auth` を明示します。

無効な項目は準備を停止し、要件から黙って除外しません。通常のソース AGENTS.md で十分です。fx は不足する案内領域を生成先へ追加し、作者の本文と既存領域の位置を保持します。曖昧なマーカーはソースの管理者が修正します。

## 最小の宣言 {#start-with-a-small-declaration}

Bitbucket を使うチームは `team-workspace/manifest/workspace.yaml` を作成できます。

```yaml
schema_version: 2
providers:
  code-host:
    provider: bitbucket-cli
    vars:
      host: ssh://git@git.example.com
      web: https://git.example.com
defaults:
  upstream_project: example
  branch: main
projects:
  example:
    label: Example team
    contact: Ask your repository administrator
repos:
  - name: example-api
    desc: Example API service
```

架空のホスト、プロジェクト、リポジトリ、ブランチを確認済みの値に置き換えてください。Git clone には Git のアクセス権が必要で, API 操作には Bitbucket 連携 CLI が必要です。接続できるデモサービスではありません。`fx tool show bitbucket-cli` で要件を確認します。ほかに実装済みの code-host provider は 2 つあります。`github` は GitHub CLI `gh` を使い、`host` には `https://github.com` のような clone のプレフィックスを指定します（GitHub Enterprise サーバーも同じ方法で指定します）。`local-git` はローカルの bare リポジトリのディレクトリ用で、任意の Git ホスティングサービスのアダプターではありません。`bitbucket-cli` と `github` は `fx source push` の pull request も作成しますが、`local-git` は作成しません。

`fx manifest providers` は各能力と、その結び付けを一覧します。1 つの能力に複数の実装があり得ます。`issue-tracker` は `feishu-project` か `jira-cli`、`knowledge-base` は `confluence` か `lark-wiki`、`calendar` は `lark-calendar`、`wecom-calendar`、`wecom-calendar-cli` のいずれかを選べます。1 つの連携 CLI が複数の能力を担うこともでき、lark-cli は `im` と `knowledge-base` の両方を担いますが、インストールも確認も 1 回だけです。

ワークスペースの `channel` を `wecom-channel-cli` に割り当てると、CLI と Skill をインストールできます。準備状態はエージェントのソケット経由でローカルブローカーに問い合わせます。

team-workspace/ を含むディレクトリから実行します。

```sh
fx init ./work --from ./team-workspace --dry-run
fx init ./work --from ./team-workspace
cd work
fx manifest validate --strict
fx manifest lint
fx manifest providers
fx init --resume --workspace work
```

init の各同期段階と handoff を確認してください。有効なマニフェストだけではリポジトリへのアクセス、ツールの準備、ホストの有効化は証明できません。

角括弧を含むフィールドパスは引用符で囲み、zsh などによるファイル名展開を防ぎます。

```sh
fx manifest explain 'repos[].upstream'
fx manifest explain --kind tools 'tools[].setup'
fx manifest schema --kind environments
```

## WeCom スマートボットのワーカー {#wecom-smart-bot-workers}

この割り当ては、オペレーターが準備した隔離会話ワーカー専用です。`manifest/workspace.yaml` の `providers` に以下を追加し、例の座標をオペレーターが指定したワーカーソケットとスコープに置き換えます。

```yaml
providers:
  im:
    provider: wecom-chat-cli
    vars:
      socket: /run/chat-worker/bridge.sock
      bot_id: example-bot
      deployment: support
```

信頼できる supervisor は、ワーカーのツール実行環境だけに `WECOM_CHAT_TASK_TOKEN` を渡します。マニフェスト、コマンド引数、プロンプト、共有環境には保存しません。オペレーターのソケットやボットの Secret をワーカーに渡さないでください。ブローカー、ワーカー、レビュー担当には [Chat のデプロイガイド](https://github.com/AngelMsger/wecom-chat-cli/blob/main/docs/security.md)が定める OS とツールの隔離が必要です。

`fx can im` はこのソケットで `task get` を実行し、信頼されていない内容を示すエンベロープを確認します。準備状態と読み取りコマンドを返し、タスク本文は返さず永続保存もしません。トークンがない、期限切れ、または失効済みなら未設定となります。準備完了は確認時点でそのタスクを読めることだけを意味し、後続の返信の有効性、サンドボックスの設置、実際の WeCom 環境での受け入れ確認を保証しません。

カタログでは `fx tool show/install/update wecom-chat-cli` を利用でき、`version` コマンドで v0.4.0 以上を確認します。CLI は Linux と macOS に対応します。`auth status`、`config init`、`skill install` はないため、fx はこれらの共通既定コマンドを実行しません。対応する npm パッケージの `SKILL.md` は隔離ホストの Skill 機構でインストールしてください。fx が汎用コーディングエージェントへコピーすることはありません。ツールのインストールだけではタスクの準備完了にはなりません。

Chat 0.2.x から更新すると、運用側の watch 出力とカーソルが変わります。スーパーバイザーを再開する前に [Chat 移行ガイド](https://github.com/AngelMsger/wecom-chat-cli/blob/main/docs/host-integration.md#migration-and-acceptance) に従ってください。fx はホストのキューやカーソルを移行しません。

ブローカー設定、タスク発行、セッションの振り分け、独立した返信レビュー、以後の利用者アクセスを左右するメモリー判断は、信頼されたホストまたはオペレーターが担当します。この provider はブローカーの起動、受信一覧の列挙、返信送信、資格情報のコピーを行いません。通常の開発ワークスペースでは `im` を割り当てずにツールだけをインストールできます。

## 既存 checkout のインポート {#import-existing-checkouts}

ソースディレクトリを既存ワークスペースの外に用意します。

```sh
fx manifest import ./existing-work --format json
fx manifest import ./existing-work -o ./team-workspace/manifest/workspace.yaml --dry-run
fx manifest import ./existing-work -o ./team-workspace/manifest/workspace.yaml
```

書き込み後、init の前に、推定されたブランチ、上流、プロジェクト、未解決項目を確認してください。チームのルールと Skill は別途追加します。Git のメタデータからは復元されません。既存ディレクトリの取り込みは自動で、`--adopt` は互換性のためのフラグです。ガイドや Skill の配置を置き換える場合はレビューとバックアップが必要になることがあります。インポートは checkout を変更せず、submodule の管理情報も削除しません。[インポートの契約](manifest-guide.md#import-existing-checkouts)を参照してください。

Provider の推定には根拠が必要です。検証済みのローカル bare リポジトリからは `local-git` バインディングを生成できます。不明または混在するホスティングは明示的な upstream URL と要確認の注記を保持し、provider を推測しません。code host が回答できなかったプロジェクトは「存在しない」ではなく「未回答」として報告され、該当エントリの要確認の注記またはスキップ理由が、検索が完了しなかったことを示します。認証情報、クエリ、フラグメントを含む HTTP remote は、それらを表示せずにスキップします。

`origin` だけが存在し、その URL が宣言された upstream と完全一致する場合、sync は `upstream` を追加します。`origin`、現在のブランチ、ローカルファイルは保持します。プレビューの `upstream_to_add` と結果の `upstream_added` は予定と実際の効果を区別し、競合する remote は変更しません。

```sh
fx init ./existing-work --from ./team-workspace --dry-run
fx init ./existing-work --from ./team-workspace
```

`manifest repo-set` は同時に行われた編集を上書きしません。`MANIFEST_EDIT_CONFLICT` で停止し、ファイルはそのまま残ります。ソースを確認し、`--dry-run` で再試行してください。応答の内容は[マニフェストの同時編集](../skills/fx-workspace/references/commands.md#concurrent-manifest-edits)を参照してください。

`manifest validate/lint/providers/repo-set/render` は、別のソース checkout 内でも明示的な `--workspace` または `FX_WORKSPACE` を優先します。明示した名前が未知ならエラーになり、近くの manifest の編集には切り替えません。明示的な選択がなければ、現在のディレクトリ付近のソース checkout を優先し、単独のソース保守も可能です。`manifest import <dir>` はディレクトリ引数を使い、`manifest record-probe` は選択した登録済みワークスペースを使います。render を含むファイル出力フラグは `-o` と `--out` に対応します。

## ソースの共有と保守 {#share-and-maintain-the-source}

ディレクトリソースはスナップショットです。ローカル Git ソースはコミット済み内容を使い、未コミットの編集を含みません。継続的に共有する場合は、レビュー済みソースを適切なアクセス権を持つ Git リポジトリにコミットし、その URL を `fx init` に渡します。

登録後のソースは `~/.fx/workspaces/<name>/source` にあります。`sync` は条件を満たす Git ソースを先に更新します。ディレクトリや stdin のスナップショットは元のソースの編集を追跡しません。`fx self info --format json` で現在のワークスペースとソースを確認できます。登録済みルートに別のソースを指定しても暗黙の移行は行われません。

`fx workspace rebind <name> --from <source> --dry-run` で明示的なソース変更をプレビューし、ワークスペースの識別情報と個人の選択を保持します。

共有宣言はソース checkout で管理し、個人の選択は `repo pick/unpick`、`env pick/unpick`、`agent pick/unpick` で管理します。エージェント選択は同じ FX_HOME の全ワークスペースに適用されます。検証済み個人フォークからの提案は[ソースへの貢献](cli/README.md#fx-source-push)を参照してください。

## 環境の例

以下の架空の例をそれぞれ `manifest/workspace.yaml` と `manifest/environments.yaml` に置きます。`obs.svc: api` からストリーム名 `example_api_test` が解決されます。確認するまで座標は `unverified` です。宣言だけでは CLI の設定やアクセス権は得られません。

```yaml
schema_version: 2
defaults: { branch: main }
repos:
  - name: example-api
    upstream: https://git.example.com/team/example-api.git
    obs: { svc: api }
```

```yaml
schema_version: 2
platforms:
  logs:
    provider: openobserve-cli
    capability: log-store
    label: Application logs
    command: openobserve-cli search run --use-context {context} --sql "SELECT * FROM {stream} LIMIT 20" --since 1h
envs:
  test:
    label: Test
    platforms:
      logs:
        vars: { context: test, stream: 'example_{svc}_test' }
        confidence: unverified
```

```sh
fx manifest validate --strict --format json
fx where example-api --env test --format json
fx doctor --tool openobserve-cli --format json
```

メトリクスの platform も同じ形です。座標の変数は `job`、つまりサービスの scrape job です。job 名が実際に規則に従う場合だけテンプレートを宣言します。そうでなければ、確認済みの job をリポジトリごとに `obs.overrides.<platform>.<env>.vars` へ記録します。記録のないリポジトリには、推測したセレクターではなく、コマンドなしの結果が返ります。

```yaml
platforms:
  metrics:
    provider: prometheus-cli
    capability: metrics
envs:
  test:
    platforms:
      metrics:
        service:
          base_url: https://metrics.example.com
          context: test
          auth_scheme: none
        vars: { job: 'example-{svc}' }
        confidence: unverified
```

ci の platform は、各環境をビルドする job を指定します。`jenkins-cli` は環境ごとに job の `path` を受け取ります。`github-actions` も `gh` を使います。platform でリポジトリを `OWNER/NAME`（GitHub Enterprise サーバーでは `HOST/OWNER/NAME`）として指定し、各環境でその環境をビルドする workflow と、実行を数えるトリガーを指定します。これにより、pull request や手動実行が正式なビルドの代わりに数えられることはありません。環境では `branch` も指定できます。指定しない場合、`fx release check` は確認しているブランチの実行を数えます。release check はビルドがチェックアウトしたコミットをブランチの先頭と比較します。GitHub Actions は常にそのコミットを示し、Jenkins は jenkins-cli 0.12.0 以降で示します。

```yaml
platforms:
  actions:
    provider: github-actions
    capability: ci
    vars: { repository: 'example/{repo}' }
envs:
  prod:
    platforms:
      actions:
        vars: { workflow: ci.yml, event: push }
```

## AGENTS.md にチーム Skill を宣言する

各 Skill を `skills/<name>/SKILL.md` に置き、frontmatter に `name` と `description` を記述します。ソースの AGENTS.md の希望する位置に次の領域を追加します。

```markdown
<!-- fx:begin team-skills -->
<!-- fx:end team-skills -->
```

`fx manifest render` が名前、利用条件、ソースへのリンクを生成します。新規ガイドには領域を含めます。既存ガイドにない場合は追加を案内し、人が書いた文章には自動挿入しません。ソースガイドは相対リンク、派生したルートガイドは解決済みソースパスを使うため、特定ホストの Skill リンクに依存しません。ソースガイドの相対リンクのうち `CONTRIBUTING.md` のようにソース内のファイルを指すものも、同じように解決します。`fx sync --only docs,skills` が追加、削除、メタデータ変更を反映します。カタログは探索の補助であり、ネイティブのインストールやロードを証明しません。対象はワークスペースルートのみで、業務リポジトリのガイドは変更しません。

文書の書き込み前に、計画時のファイルスナップショットと比較します。`DOCS_WRITE_CONFLICT` は並行編集または安全に置換できないパスを保持したことを示します。パスを確認し、親がリンクなら実際のディレクトリを使って、プレビュー後に再試行してください。各行の `action` は計画、`result` は `planned`、`done`、`skipped`、`failed`、`not_started` です。非ゼロ終了前に一部の書き込みが完了している場合があるため、stdout の `files`（sync では `stage_details.docs.files`、init では `sync.stage_details.docs.files`）を確認してください。再試行では変更のないファイルを省略します。承認済みの外部文書の置換では、元のファイル、ディレクトリ、リンク自体を未使用の同階層 `.fx-backup[-N]` に移動し、既存のバックアップを保持します。

## AGENTS.md にワークスペース構成の規則を配置する

`workspace-layout` 領域は、どのリポジトリにも属さない成果物の置き場所、つまりワークスペースルートの `.workbench/` をエージェントに伝えます。ワークスペースに派生したガイドには必ず含まれ、ソースガイドにマーカーがない場合は末尾に追加されます。ほかのワークスペース規則の近くにマーカーを置くと、その位置に生成されます。

```markdown
<!-- fx:begin workspace-layout -->
<!-- fx:end workspace-layout -->
```

## ルートに Go ワークスペースを保つ

互いを使ってビルドする Go モジュールのリポジトリが複数ある場合は、ワークスペースルートの `go.work` を fx に保たせます。

```yaml
schema_version: 2
min_cli: '0.11.0'
go:
  workspace: true
```

`fx init` と `fx sync` は、選択済みで最上位に `go.mod` がある checkout をすべて `go.work` に列挙し、それらのモジュールが要求する最新の `go` バージョンを指定します。各モジュールは `go.mod` が固定したバージョンではなく、兄弟リポジトリの checkout を使ってビルドされます。固定したバージョンでビルドするには `GOWORK=off` を指定します。未選択またはまだクローンしていないリポジトリは含めないため、存在しないモジュールを指すことはありません。`fx sync --only go` でこのファイルだけを更新できます。

fx は 1 行目のマーカーで自分が書いた `go.work` を識別し、それだけを置換・削除します。本人が書いた `go.work` は報告するだけで変更しません。fx に保たせる場合は退避してください。設定を外すと、次の sync で fx が書いた `go.work` を削除します。`go.work` と `go.work.sum` はワークスペースの一部として扱われ、`fx doctor` は余分なエントリとして報告しません。

## 公開サービスプリセット {#public-service-presets}

fx 0.2.0 ではワークスペース provider、platform のデフォルト、環境別上書きに任意の `service` を宣言できます。利用するドキュメントに `min_cli: '0.2.0'` を指定します。環境別設定は platform から継承します。`base_url` はデプロイパスを含む完全な HTTP(S) URL です。SSH のクローン先とは分けます。`context` は対応 CLI の名前付き context です。Bitbucket/Confluence は `flavor` を指定でき、OpenObserve は `org` が必須です。4 種の対応 CLI は `auth_scheme` が必須で、公開取得ページ `credential_url` は任意です。`auth_scheme` は、fx が存在しない context を作る方法と `fx login` が案内するサインイン方式を決めるもので、準備完了の条件ではありません。同じ `base_url` に対する自分の context が別の方式でサインインしていても、そのまま準備完了として扱われます。Prometheus も `auth_scheme` が必須で、サインイン不要のサーバーには `none` を指定できます。その場合はサーバーが応答するかどうかで準備完了を判定し、ログインは要求しません。`basic` と `bearer` は前段のゲートウェイが要求する場合だけ使います。Sentry は `base_url` と `org` が必須です。デバイス OAuth 非対応のインスタンス向けに `auth_scheme: token`、公開取得ページとして `credential_url` を任意指定できます。方式を省略するとデバイス/ブラウザログインを維持します。Token モードは手動 handoff を使い、コマンドに資格情報を埋め込みません。有効な CLI 認証は取得方式に関係なく利用できます。`provider` を書かない platform は、その名前が示す provider の宣言で検証します（`fx manifest providers` が表示するものと同じです）。

同じプリセットは同じローカル保存先を共有できますが、異なる設定を同じ保存先に宣言すると準備がブロックされます。矛盾する旧 vars は削除して設定元を一つにします。ユーザー名、メールアドレス、パスワード、PAT/API Token の値、Cookie、ブラウザーセッションは配布できません。各メンバーが自分の CLI で取得・保存します。余分な service フィールドは非 strict モードでも検証に失敗し、URL 内の認証情報は値を表示せず拒否します。

必要なバージョンは Bitbucket/Confluence ≥0.20.0、Jenkins ≥0.9.0、OpenObserve ≥0.13.0、Prometheus ≥0.2.0 です。tools.yaml に下限を指定します。init、明示的 sync、login は信頼済みコマンドで準備し、`fx sync --only services --dry-run` でプレビューできます。空でない既存値の競合は自動上書きせず、有効な context も自動変更しません。Sentry の公開ワークスペース設定にも同じ保持方針を適用します。

## メンバーの所属と協力関係 {#member-relationships}

メンバーのスキーマ 2 には fx 0.16.0が必要です。CLI を配布して動作確認してから新しい文書を有効にします。スキーマ 1 も引き続き読めます。移行時は人物 ID、アカウントと不在状態、責任者、役割、リポジトリ参照を保持します。領域に一意の ID、シナリオに領域内で一意の ID を付けます。チームと職能の語彙はマニフェストで定義します。関係ごとに一人の所属先や職能を記録し、複数の職能は行を分けます。領域やシナリオの所管チームは複数指定できます。所属先が不明でも個人の職能を登録できます。従来の `all` はチーム範囲が未指定の集団として保持します。範囲が明確な集団には `person: all` とチームを指定し、必要に応じて職能も指定します。 古い CLI でも起動時に必要なバージョンが表示されるよう、`manifest/workspace.yaml` にも同じ最低バージョンを指定します。

次の架空の `manifest/members.yaml` をワークスペース文書と組み合わせて使用できます。

```yaml
schema_version: 2
min_cli: '0.16.0'
sensitive: true
people: [{ id: fern, email: fern@example.com }]
teams: [{ id: ink, name: Ink Studio }, { id: clay, name: Clay Studio }]
functions: [{ id: illustrator, name: Illustrator }]
areas: [{ id: atlas, group: Illustrated Atlas, responsible_teams: [ink] }]
memberships:
  - {
      person: fern,
      team: clay,
      function: illustrator,
      status: confirmed,
      source: roster/fern,
      verified_at: '2025-04-02',
    }
assignments:
  - {
      person: fern,
      area: atlas,
      team: ink,
      function: illustrator,
      status: confirmed,
      source: atlas/credits,
      verified_at: '2025-04-02',
    }
```

```sh
fx manifest validate --kind members --strict --format json
fx member show fern --area atlas --format json
fx member list --team ink --function illustrator --area atlas --format json
```

各条件には値を一つ指定します。日付は UTC の暦日で、`valid_from` を含み `valid_until` を含みません。省略した境界に制限はありません。`verified_at` は根拠の確認日です。日付の照会は現在の文書に宣言された期間を評価します。候補には `status: unverified` を指定します。確認済みの関係には出典と確認日が必要です。協力関係の設定自体がない `not_configured` と、該当する関係がない `not_covered` を区別します。 業務上の職能だけが分かっている場合、担当関係のチームを省略できます。根拠により職能が確認できても、チームの根拠が得られるまでチーム分類は未確定です。

### メンターと最終責任者

個人間の関係は、業務領域、チーム、職能から独立した `people` の属性です。メンバースキーマ 1 と 2 の両方で、任意の `mentor` と `leader` に人物 ID を指定できます。`mentor` は直接のメンター、`leader` は明示的に指定された最終責任者です。どちらも組織上の報告経路を意味せず、業務上の責任を継承しません。

```yaml
people:
  - { id: learner, mentor: guide, leader: owner }
  - { id: guide, leader: owner }
  - { id: owner }
```

参照先は同じ文書に存在する人物である必要があります。空の値、`all`、自己参照、それぞれの関係内の循環は拒否されます。最終責任者自身の `leader` は自己参照にせず省略してください。未指定は不明を意味し、メンターや責任者がいないという断定ではありません。他の人物の関係から推測することもありません。

`member show` と `member list` は構造化出力と人間向け出力の両方で、人物 ID または `null` として両フィールドを返します。業務の絞り込みや `--as-of` は、有効期間を持たないこれらの個人情報を変更しません。これらのフィールドには fx 0.17.0 以降が必要です。対応する CLI を配布して検証してから有効にし、members と workspace の `min_cli` を `0.17.0` に設定してください。旧 CLI は厳格モードではこれらのフィールドを拒否し、通常の読み込みでは破棄するため、共有マニフェストを先に移行しないでください。

## スタンドアロンおよびクラウド環境向けのリポジトリコンテキストガイド

ローカルの `fx` ワークスペース外で 1 つ以上のリポジトリを直接開く場合（クラウドのマルチリポジトリ環境や単独クローンなど）、ワークスペースルートに派生される `AGENTS.md` は存在しません。`manifest/workspace.yaml` にオプションの `context` を宣言すると、対象リポジトリ自身の `AGENTS.md` に簡潔な `<!-- fx:begin workspace-context -->` ポインター領域を管理できます。

この設定には fx 0.21.0 以降が必要です。有効にする前に `min_cli: '0.21.0'` を設定してください。hub には認証情報、クエリ、フラグメントを含まない HTTP(S) リンクを使います。一致するタグの除外が優先されますが、リポジトリに `covered: true` を明示すると対象にできます。

```yaml
context:
  hub:
    name: team-workspace
    url: https://github.com/example/team-workspace
    docs:
      - AGENTS.md
      - docs/standards.md
  invariants:
    - Keep maintained documentation and commits in English.
  profiles:
    service:
      role: service repository in the example workspace
      carrier:
        name: example-sdk
        locate: "go list -m -f '{{.Dir}}' example.com/sdk"
        doc: docs/contract.md
    external:
      covered: false
```

`context` はオプトインかつ言語中立です。共通の依存パッケージがない場合は `carrier` を省略でき、エージェントは並列にマウントされた hub リポジトリまたは正規 URL から規約を発見します。公開リポジトリや外部リポジトリは、タグプロファイルまたは `repos[].context` の `covered: false` で除外できます。`context.hub.url` には認証情報やローカルパスを含まない正規リポジトリ URL が必要で、`fx manifest lint` は manifest ソースに存在しない `docs` パスや、未使用または重複するタグプロファイルを報告します。

`fx sync`、`fx init`、`fx doctor --fix`、およびフックは業務リポジトリのファイルを変更しません。差分は `fx doctor` または `fx repo context --check` で読み取り専用に確認し、`fx repo context --dry-run` でプレビューしてから `fx repo context` で適用します。未コミットの変更があるリポジトリは既定でスキップされ、意図して更新する場合のみ `--include-dirty` を指定します。
