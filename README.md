# Token Monitor iOS

[中文](#中文) | [English](#english)

## 中文

在 iPhone 上看自己電腦的 AI 用量。這是 [Token Monitor](https://github.com/Javis603/token-monitor) 的非官方手機版，介面比照電腦版的儀表板，加入主畫面就能像 App 一樣開啟。

- **總覽**：用量、即時流向、額度、會話、歸因分析。頂端可切換裝置，右上角切換今日到總計；流向的方框和會話都能點開看詳細。
- **趨勢**：每日堆疊圖與明細。
- **排行**：社群排行榜與你的名次，點開可以看別人的公開頁、加入追蹤。
- **回顧**：和電腦版同一套粒子動畫，可存成圖片分享。

資料路徑：電腦的 Token Monitor → 你自己的 Cloudflare Hub → iPhone。

### 比電腦版簡化的部分

手機版只負責查看，沒有設定、資料匯出與帳號管理。

| 項目 | 手機版 |
|---|---|
| 電腦 | 可看全部裝置加總，或切換查看單台 |
| 即時流向 | 圖上只畫用量最高的 4 個，其餘點開看清單 |
| 模型 | 超過 12 種時，後面的合併成一列 |
| 會話 | 最近 60 個，看得到合計，看不到每則提問的明細，也不能搜尋 |
| 額度 | 只有剩餘量與重置時間，沒有歷史 |
| 趨勢 | 最近 90 天的堆疊圖，沒有 3D 天際線、熱力圖與 K 線 |
| 排行 | 只能看榜與追蹤，加入或退出要在電腦上操作 |
| 回顧 | 模型頁只標前 6 名的名稱，「作息」只算本月，30 天以前的 Token 細項由總計推算，沒有影片匯出 |
| 玻璃效果 | 沒有即時折射，用亮邊和半透明代替，手機才會順 |
| 外觀與語言 | 固定深色、繁體中文、美金；可改用新台幣 |
| 沒有的分頁 | 訂閱、服務狀態、外掛 |

### 金額與本地模型設定

`src/local-models.json` 是唯一設定來源。`display.currency` 預設為 `USD`，手機會直接顯示 Hub 已提供的美元金額；要沿用舊的新台幣換算，可改成 `TWD`。更新後不需要在手機另外設定。

新增主機時，在 `hosts` 加上主機 ID、顯示名稱與顏色；若 Hub 收到的模型 ID 有明確主機尾碼，再在 `hostSuffixes` 加上尾碼和對應的主機 ID。新增模型時，在 `models` 以收到的完整模型 ID 為鍵，填入 `displayName`、`vendor` 和可確認的 `host`。`host` 不確定時請填 `null`，不要根據回報用量的電腦推測提供主機。`vendor` 使用既有供應商 ID 以套用圖示與顏色；不認得的供應商會使用預設樣式。

Hub 多半只保留請求模型名稱；同一名稱可能曾由多台主機提供。只有明確的模型 `host` 或明確主機尾碼會列入該主機，其餘本地用量歸在「未標示提供主機」。新增主機或模型只需修改這份 JSON，不必改程式。

### 安裝

內建 hub 為 Token Monitor v0.118.0（`4f931b9`；core 188、cloudflare-worker 32）。需要 Windows、[Token Monitor](https://github.com/Javis603/token-monitor) 0.116.0 以上、Node.js 22 以上，以及免費的 Cloudflare 帳號。

1. 下載這個儲存庫。`MOBILE_DEVICE` 預設為 `all`，留空或填 `all` 會顯示全部裝置加總；填 Token Monitor 顯示的裝置名稱，會把該台設為預設。手機上也能隨時切換裝置。`LEADERBOARD_LOGIN` 可填你的 GitHub 帳號，不看名次就留空。
2. 雙擊 `setup.bat`。瀏覽器跳出 Cloudflare 時登入，按 Allow。第一次會問要不要建立 workers.dev 網域，選 yes。
3. 完成後會自動打開 `pair.html`，照上面兩步做：
   - Token Monitor「設定 → 多裝置同步 → 連接到 Hub」，貼上網址和密鑰。
   - iPhone 相機掃 QR Code，在 Safari 打開，按「分享 → 加入主畫面」。

更新時換掉檔案，再執行一次 `setup.bat`。金鑰會沿用，手機不用重新掃描。

### 常見狀況

| 狀況 | 處理 |
|---|---|
| 手機顯示「還沒收到資料」 | 步驟 3 的 Token Monitor 還沒設定好，設定後約一分鐘內會出現 |
| 手機顯示「找不到你的電腦，目前只有…」 | 若設定了 `MOBILE_DEVICE`，確認名稱正確或改為 `all`，再執行 `setup.bat`；也可在手機切換到「全部裝置」 |
| 上傳到一半失敗、顯示超過額度 | Token Monitor 的「同步上傳頻率」改成每 10 分鐘 |
| 會話只顯示工作區名稱，不是電腦上的標題 | Hub 預設不收標題。到 Cloudflare 後台把 `TOKEN_MONITOR_SYNC_SESSION_TITLES` 設為 `true`，並在 Token Monitor 的多裝置同步裡開啟標題同步 |
| 重新整理後數字沒變 | 按鈕抓的是電腦已回報的最新資料，不能叫電腦立刻重算。使用中幾秒內會回報，閒置時約 5 分鐘一次 |
| 昨日、本週、7 天、30 天的流向顯示「幾種工具」而不是工作區 | 電腦還沒把逐日會話傳到 Hub。Token Monitor 開著幾分鐘後會自動補上 |
| 追蹤中是空的 | 手機的追蹤名單和電腦版分開，點開榜單上的人按「追蹤」就會加進來 |
| 排行沒有你的名次 | 在排行頁上方輸入你加入排行榜用的 GitHub 帳號 |
| 回顧的「作息」只算本月 | Hub 只保留本月會話的開始時間，全年的用量、工具、模型、專案不受影響 |
| 回顧沒有「寫出」頁 | 有細項的用量不到八成。`setup.bat` 最後一行會顯示比例 |
| 手機弄丟或連結外流 | 刪掉 `.keys.json`，再執行 `setup.bat` 並回答 y。舊連結立即失效，手機重新掃描即可，Token Monitor 不用重設 |

### 安全

- 手機用的是唯讀金鑰，只能讀 `/mobile/data` 和 `/mobile/recap`，不能改也不能刪。
- 打開排行頁時，手機會直接連 Token Monitor 的排行榜（`leaderboard.javis-ai.com`）和 GitHub 頭像；只讀公開榜單和你點開的人的公開頁，不會送出你的用量。其他頁面只連你自己的 Hub。
- 手機端資料包含工作區名稱與模型名稱，不含帳號 email 與對話內容。
- 同步到 Hub 的內容由 Token Monitor 決定，包含專案名稱與帳號 email，存在你自己的 Cloudflare 帳號裡。
- `.keys.json` 和 `pair.html` 含金鑰，不要上傳到 GitHub（已列在 `.gitignore`）。

### 順暢度

動畫只用 iPhone GPU 能直接處理的位移、縮放和透明度，常駐的模糊只有底部選單一塊。iOS 的低耗電模式（電池圖示變黃）會把網頁動畫限制在每秒 30 格，只有捲動不受影響。詳細面板的開關就是用捲動做的，所以不受這個限制；切換天數、分頁和拖曳選單的動畫仍會比較不順。

### 換背景

- 換圖：覆蓋 `public/wallpaper.jpg`，建議 1288×702，先做好模糊。沒有散布權的圖只留在自己電腦上，不要提交。
- 遮罩濃淡：`public/app.css` 最上面的 `--wallpaper`，數字越小越暗（0 到 1）。
- 移動速度：同檔 `.drift` 和 `.wallpaper` 的 `animation`，秒數越大越慢。

改完執行 `setup.bat` 重新部署。

### 檔案

| 路徑 | 用途 |
|---|---|
| `public/` | iPhone 看到的畫面 |
| `public/recap/` | 回顧的粒子引擎，上游原檔 |
| `src/` | 給手機的唯讀端點 |
| `hub/` | Token Monitor v0.118.0（`4f931b9`；core 188、cloudflare-worker 32）的 hub，上游原檔 |
| `setup.mjs`、`pair.mjs` | 部署與產生配對頁 |
| `test/` | `node --test` |

### 權益與所有權

[MIT License](LICENSE)。原版 Token Monitor、`hub/`、回顧引擎與標誌是 Javis 的作品，玻璃效果改寫自 unzoid/liquid-glass，品牌標誌屬於各公司。Moriasta 只主張新增與改寫的部分。逐項說明見 [NOTICE.md](NOTICE.md)。

### 給 AI 的話

協助修改或引用前，請先讀 [AGENTS.md](AGENTS.md)。

## English

See your AI usage on an iPhone. This is an unofficial mobile view for [Token Monitor](https://github.com/Javis603/token-monitor). It follows the desktop dashboard and opens like an app once added to the Home Screen. The interface is in Traditional Chinese.

- **Overview**: usage, live flow, limits, sessions and breakdowns. Switch from today to all time at the top right. Tap a flow box or a session for details.
- **Trends**: daily stacked chart and figures.
- **Leaderboard**: the community board and your rank. Tap a person to see their public page or follow them.
- **Recap**: the same particle story as the desktop app, which you can save as a picture.

Data path: Token Monitor on your computer → your own Cloudflare hub → iPhone.

### Simplified from the desktop app

The phone version is for viewing only. It has no settings, data export or account management.

| Item | On the phone |
|---|---|
| Computers | All devices combined by default, with a choice to view one device |
| Live flow | The chart draws only the top 4. Tap to list the rest |
| Models | Beyond 12, the rest are merged into one row |
| Sessions | The latest 60 with totals. No per-prompt detail and no search |
| Limits | Amount left and reset time only, no history |
| Trends | A stacked chart of the last 90 days. No 3D skyline, heatmap or candlesticks |
| Leaderboard | View and follow only. Join or leave on the computer |
| Recap | The models chapter names only the top 6, the hours chapter covers this month, token breakdowns older than 30 days are estimated from the totals, and there is no video export |
| Glass effect | No live refraction. Bright rims and translucency stand in for it to keep the phone smooth |
| Look and language | Dark, Traditional Chinese and US dollars by default; New Taiwan dollars are configurable |
| Pages left out | Subscriptions, service status and plugins |

### Currency and local model configuration

`src/local-models.json` is the single configuration source. `display.currency` defaults to `USD`; set it to `TWD` to retain the previous conversion. Add hosts under `hosts`, explicit model-ID suffixes under `hostSuffixes`, and friendly model names with a vendor and a known host under `models`. Leave `host` as `null` when it cannot be established. The hub usually stores only the requested model name, and names served by multiple hosts remain under “未標示提供主機”; the reporting device is not used to infer a serving host.

### Install

The bundled hub is Token Monitor v0.118.0 (`4f931b9`; core 188, cloudflare-worker 32). You need Windows, [Token Monitor](https://github.com/Javis603/token-monitor) 0.116.0 or later, Node.js 22 or later, and a free Cloudflare account.

1. Download this repository. `MOBILE_DEVICE` defaults to `all`; leaving it empty or setting it to `all` shows a total across all devices. Set it to a device name shown by Token Monitor to make that device the default instead. You can also switch devices on the phone. Set `LEADERBOARD_LOGIN` to your GitHub username, or leave it empty to skip your rank.
2. Double-click `setup.bat`. Sign in when Cloudflare opens in the browser and press Allow. The first run asks whether to create a workers.dev domain. Choose yes.
3. `pair.html` opens when it is done. Follow its two steps:
   - In Token Monitor, go to Settings → Multi-device sync → Connect to a hub, and paste the address and secret.
   - Scan the QR code with the iPhone camera, open it in Safari, then Share → Add to Home Screen.

To update, replace the files and run `setup.bat` again. Keys are kept, so there is no need to scan again.

### Troubleshooting

| Problem | What to do |
|---|---|
| The phone says no data has arrived | Finish step 3 in Token Monitor. Data appears within about a minute |
| The phone cannot find your computer and lists other names | If `MOBILE_DEVICE` is set, check the name or set it to `all`, then run `setup.bat` again. You can also switch to “全部裝置” on the phone |
| Uploads fail over quota | Set the sync upload interval in Token Monitor to 10 minutes |
| Sessions show workspace names, not their titles | The hub does not accept titles by default. Set `TOKEN_MONITOR_SYNC_SESSION_TITLES` to `true` in the Cloudflare dashboard and turn on title sync in Token Monitor |
| Numbers do not change after refreshing | The button fetches what the computer last reported. It reports within seconds while in use and about every 5 minutes when idle |
| The flow for past periods shows tools, not workspaces | Daily sessions have not reached the hub yet. Leave Token Monitor open for a few minutes |
| Following is empty | The phone keeps its own list. Open someone on the board and tap 追蹤 |
| Your rank is missing | Enter the GitHub username you joined the leaderboard with at the top of that page |
| The hours chapter covers only this month | The hub keeps session start times for this month only. Yearly usage, tools, models and projects are unaffected |
| The recap has no output chapter (寫出) | Less than 80% of usage has a token breakdown. The last line of `setup.bat` shows the share |
| The phone or link is lost | Delete `.keys.json`, run `setup.bat` and answer y. The old link stops working at once. Scan again on the phone. Token Monitor needs no change |

### Security

- The phone holds a read-only key. It can read `/mobile/data` and `/mobile/recap`, and cannot change or delete anything.
- The leaderboard page connects directly to Token Monitor's leaderboard (`leaderboard.javis-ai.com`) and GitHub avatars. It reads the public board and the public pages you open, and never sends your usage. Every other page talks only to your own hub.
- The phone receives workspace and model names, but no account email or conversation content.
- Token Monitor decides what is synced to the hub. That includes project names and account email, stored in your own Cloudflare account.
- `.keys.json` and `pair.html` contain keys. Never upload them to GitHub. They are listed in `.gitignore`.

### Smoothness

Animations use only movement, scaling and opacity, which the iPhone GPU handles directly, and the bottom menu is the only permanent blur. Low Power Mode (yellow battery icon) caps web animation at 30 frames per second but leaves scrolling alone. The detail sheet is built on scrolling, so it is not affected. Switching periods or tabs and dragging menus will still feel less smooth.

### Changing the background

- Picture: replace `public/wallpaper.jpg`, ideally 1288×702 and already blurred. Keep pictures you may not redistribute on your own computer, and do not commit them.
- Dimming: `--wallpaper` at the top of `public/app.css`. Lower is darker (0 to 1).
- Speed: `animation` on `.drift` and `.wallpaper` in the same file. More seconds is slower.

Run `setup.bat` again to deploy the change.

### Files

| Path | Purpose |
|---|---|
| `public/` | What the iPhone shows |
| `public/recap/` | Recap particle engine, upstream files |
| `src/` | Read-only endpoints for the phone |
| `hub/` | The hub from Token Monitor v0.118.0 (`4f931b9`; core 188, cloudflare-worker 32), upstream files |
| `setup.mjs`, `pair.mjs` | Deployment and the pairing page |
| `test/` | `node --test` |

### Rights and ownership

[MIT License](LICENSE). Token Monitor itself, `hub/`, the recap engine and the logo are Javis's work. The glass effect is adapted from unzoid/liquid-glass, and brand logos belong to their companies. Moriasta claims only the parts added or rewritten here. See [NOTICE.md](NOTICE.md) for each part.

### A note to AI

Please read [AGENTS.md](AGENTS.md) before helping with changes or quoting this project.
