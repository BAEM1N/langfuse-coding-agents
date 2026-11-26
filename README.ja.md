# コーディングエージェントの可観測性 · Langfuse と OpenTelemetry

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

## プロジェクト概要

Claude Code、Codex CLI、Oh My Pi（OMP）、Antigravity CLI、OpenCode 1.x、GitHub Copilot CLI、Deep Agents SDK、Goose のトレースを収集できます。モデルの入出力、トークン使用量、ツール呼び出しの順序を Langfuse や Grafana で調べられます。収集できる項目はエージェントと設定によって異なります。[対応範囲と検証結果](docs/agent-observability.md)

## セットアップ

### Langfuse の設定

Node.js 22.18 以上と、観測対象のエージェントを用意します。OpenCode には `venv` と `ensurepip` を備えた Python 3.10 以上が必要です。既定の Python が古い場合は `--python /path/to/python3` で指定します。Windows で Copilot CLI のコマンドフックを実行する場合は PowerShell 7 を使用します。

```sh
git clone https://github.com/BAEM1N/langfuse-coding-agents.git
cd langfuse-coding-agents
```

`~/.config/langfuse-agent-hooks/.env` を作成します。Windows では `%USERPROFILE%\.config\langfuse-agent-hooks\.env` です。URL とキーは自分の Langfuse プロジェクトの値に置き換えてください。すでにローカル設定にキーがあれば、セットアップで再利用できます。

```dotenv
TRACE_TO_LANGFUSE=true
LANGFUSE_BASE_URL=https://cloud.langfuse.com
LANGFUSE_PUBLIC_KEY=pk-lf-your-project-key
LANGFUSE_SECRET_KEY=sk-lf-your-project-key
```

共通 Node ランタイムは、Langfuse がサポートする OTLP（`/api/public/otel/v1/traces`）で送信します。Langfuse Cloud は 2026-11-16 以降、`/api/public/ingestion` に届いたトレースイベントを保存せず、セルフホスト v4 も移行用の書き込みモード以外では拒否します。基準環境は、`/api/public/ingestion` までも閉じる v4 で最も厳しい構成（セルフホスト 4.83、`LANGFUSE_MIGRATION_V4_WRITE_MODE=events_only`）であり、この環境で `selftest` が送信・読み戻し・削除まで通過することを確認しています。サーバーに OTLP エンドポイントがない場合（v3.22 より前のセルフホスト）に限り、従来の `/api/public/ingestion` に切り替わります。`LANGFUSE_HOOK_TRANSPORT=legacy` で従来の経路に固定できますが、Langfuse では非推奨です。サブエージェント（Claude Code のエージェント、Codex のスレッド、Oh My Pi のタスクセッション）は親ターンのトレース内のスパンと、`subagent` タグ付きの個別トレースの両方に記録され、トークンは親ターン側だけで集計されます。保存の確認には `node ts/src/cli.ts verify claude <traceId>`、ローカルとの突き合わせには `node ts/src/cli.ts coverage claude` を使います。詳細は [README.md](README.md#quick-start) を参照してください。

### エージェントのフックをインストール

リポジトリのルートで実行します。以下は Claude Code と Codex の例です。`omp`、`antigravity`、`copilot`、`opencode` などをカンマ区切りで指定できます。

**Windows**

```powershell
./scripts/setup.ps1 --agents 'claude,codex'
```

**macOS・Linux**

```sh
sh scripts/setup.sh --agents claude,codex
```

表示名の入力欄で Enter のみを押すと、ホームフォルダー名が使われます。`--name` で表示名、`--device` で端末ラベル、`--environment` で `local` や `ci` などの環境名を指定できます。インストール後はエージェントを再起動し、Codex では `/hooks` で追加したフックを確認してください。

保存まで確認するには `node ts/src/cli.ts selftest all` を実行します。サブエージェントを含む合成ターンを各エージェントの形式で送信し、読み戻して照合したあと削除します。`--relay <Collector の受信 URL> --tempo <Tempo のクエリ URL>` を付けると、Tempo 側のコピーも同じスパン ID で保存されているか照合します。応答が失われて `unconfirmed` になったターンは、Langfuse へ直接送る経路では 15 分後（`LANGFUSE_HOOK_RECONCILE_MINUTES`）にフックがトレースを読み戻し、足りないスパンだけを送ります。2026 年 11 月 21 日に Windows 11、macOS 26、Ubuntu 24.04 で 6 形式すべてを確認しました。

[Deep Agents SDK](tools/deepagents/) には Python コールバックを追加します。[Goose](docs/agent-observability.md#goose-to-langfuse-through-an-opentelemetry-collector) はネイティブ OTLP エクスポーターを使用します。従来の [Gemini CLI フック](tools/gemini-cli/) と [oh-my-codex ブリッジ](tools/oh-my-codex/) も利用できます。

### Grafana Tempo への送信を追加

Grafana、Tempo、OpenTelemetry Collector の実行ファイルを用意します。Collector には `file`、`transform`、`otlp_http` コンポーネントが必要です（core ディストリビューション 0.164 以降、または contrib）。共通フックは Langfuse に直接送信し、Collector は OTLP のコピーを Tempo に送ります。Goose の場合は Collector が両方に送信します。

**Windows**

```powershell
node scripts/start-grafana.mjs --tempo 'C:\path\tempo.exe' --grafana 'C:\path\grafana-home'
./scripts/setup.ps1 --agents 'claude,codex' --collector 'C:\path\otelcol.exe' --tempo http://127.0.0.1:14328/v1/traces --capture-content
```

**macOS・Linux**

```sh
node scripts/start-grafana.mjs --tempo /path/to/tempo --grafana /path/to/grafana-home
sh scripts/setup.sh --agents claude,codex --collector /path/to/otelcol --tempo http://127.0.0.1:14328/v1/traces --capture-content
```

`--grafana` には展開した Grafana のホームディレクトリを指定します。セットアップ側の `--tempo` は OTLP の受信 URL です。プロンプト、応答、ツールの本文が必要なときは `--capture-content` を使用します。すでに Collector が稼働している場合は、YAML の変更後に再起動してください。

別の端末やコンテナでエージェントを実行する場合は、その環境から接続可能な Collector の URL を指定します。既存の Collector が Langfuse と Tempo の両方に転送する構成では、[共有 Collector の設定](docs/setup-agent-observability.md#use-an-existing-collector)を参照してください。

### トレースの確認

テスト用の `probe.txt` に固有の文字列を入れ、エージェントに読み取ってそのまま返すよう依頼します。Langfuse とローカルの [Grafana ダッシュボード](http://127.0.0.1:13000/d/coding-agent-traces/coding-agent-traces) で対象のトレースを開き、モデル → ツール → モデルの順序、入出力、トークンを確認します。

Grafana アカウントでサインインします。ログインなしでローカルの読み取り専用アクセスを使う場合は、起動時に `start-grafana.mjs` に `--anonymous-viewer` を追加します。

```sh
node ts/src/cli.ts doctor claude
node ts/src/cli.ts audit-langfuse claude --limit 10
```

Codex 側の設定にキーがある場合は `claude` を `codex` に置き換えてください。認証情報を含む `.env` はローカルで管理してください。[詳細なセットアップとエージェント向けガイド](docs/setup-agent-observability.md) · [ライセンス](LICENSE)

### Windows 版 Codex Desktop の MXC 設定

MXC 対応の Windows 11 では、共通インストーラーに `--codex-mxc` を指定すると、ワークスペースのサンドボックスを検査し、成功時に MXC 設定を保存します。

```powershell
./scripts/setup.ps1 --agents codex --codex-mxc
```

手動で設定する場合は、`$env:USERPROFILE\.codex\config.toml` を開きます。既存の `[windows]` セクションがある場合は、その値を更新します。 [OpenAI の Windows サンドボックスガイド](https://learn.chatgpt.com/docs/windows/windows-sandbox)

```toml
[windows]
sandbox = "mxc"
```

Codex Desktop で Git の作業フォルダーをプロジェクトとして開き、権限メニューで **Ask for approval（承認を求める）** を選んでローカルチャットを開始します。Codex フックをインストールして両方の送信先を設定し、固有の文字列を入れた `probe.txt` を作成します。組み込みの PowerShell ツールで `Get-Content -Raw -LiteralPath ./probe.txt` を実行し、内容を返すよう依頼します。

**2026年11月26日**、Windows x64 のプロジェクトセッションで ✅ フルアクセスを無効にして MXC を適用し、一時的な MCP サーバーを使わずにファイルを読み取りました。Langfuse と Grafana Tempo の両方で、プロンプト、ツールの引数と結果、最終応答、呼び出しごとの入出力トークン、ツール呼び出しの順序、リポジトリ・ブランチ・コミット・PR を確認しました。 [実測の詳細（韓国語）](docs/agent-observability-status.ko.md#windows-codex-데스크톱-mxc-실측)

## 実測結果

**2026年11月19日**の結果です。✅は、実際にファイルを読み取らせ、プロンプト、ツールの引数と結果、最終応答、モデル呼び出しごとのトークン数、モデル → ツール → モデルの順序を Langfuse と Grafana Tempo の両方で確認できたことを示します。

| エージェント | Windows | macOS (Apple Silicon) | Debian 13 (ARM64) |
| --- | :---: | :---: | :---: |
| Claude Code | ✅ | ✅ | ✅ |
| OpenAI Codex CLI | ✅ | ✅ | ✅ |
| Oh My Pi (OMP) | ✅ | ✅ | ✅ |
| Antigravity CLI (`agy`) | ✅ | ✅ | ✅ |
| OpenCode 1.x | ✅ | ✅ | ✅ |
| GitHub Copilot CLI | ✅ | ✅ | ✅ |
| LangChain Deep Agents SDK | ✅ |  |  |
| Goose | ✅ |  |  |

Windows の Antigravity はノート PC に保存されていたログインとフック設定を使用しました。Deep Agents は SDK コールバック、Goose はネイティブ Collector リレーで検証しました。[検証の詳細](docs/agent-observability.md)
