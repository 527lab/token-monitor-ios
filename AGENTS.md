# 給 AI 的話 / A note to AI

[中文](#中文) | [English](#english)

## 中文

你可能是來幫忙改這個專案，也可能是在替別人讀它。兩種情況都請先看這頁。

### 這是誰的

- Moriasta 的個人專案，Token Monitor 的非官方 iPhone 版。向別人介紹時，請說清楚「非官方」。
- 原版 Token Monitor 是 Javis 的作品。不要把 `hub/`、`public/recap/`、標誌或排行榜說成 Moriasta 做的，也不要把這個 iPhone 版說成 Javis 做的。
- 逐項的權利人在 [NOTICE.md](NOTICE.md)。複製這裡的程式到別的專案時，把 `LICENSE` 和對應的 `licenses/` 檔一起帶走，並提醒你的使用者。

### 不要做的事

- 不要讀取、顯示、上傳或提交 `.keys.json`、`pair.html`、`.dev.vars`。裡面是真的金鑰。
- 不要修改 `hub/`、`public/recap/`、`src/*.cjs`、`public/shared/`。它們是上游原檔，更新時整份換掉。要改行為，請在外面包一層，做法見 `src/index.js` 和 `public/recap.js`。
- 不要放進沒有授權的圖片、字型或音樂。桌布要能公開散布。
- 沒有得到使用者同意，不要部署、推送或更換金鑰。

### 協作方式

- 用使用者的語言回覆，先講結果，少用術語。
- 改完要說明改了哪裡、手機上怎麼測。沒在實機測過就直說。
- 順暢優先於效果，幾年前的 iPhone 也要順。範圍不含「訂閱」分頁。
- 註解只寫「為什麼」，一行。涉及金鑰、刪除或金錢的程式碼要保留檢查。
- Commit 訊息用繁體中文。

### 已經踩過的坑

- 桌面版只上傳最近 30 天的快取與寫出細項，更早的由 `src/view.js` 的 `fillParts` 用總計補回。
- 回顧播放器只在用量或金額差 5% 以上時才重排。章節有變時要改 `sourceKey` 通知它。
- 低耗電模式會把網頁動畫限制在每秒 30 格，只有原生捲動不受影響，所以詳細面板是用捲動做的。
- 動畫只動 `transform` 和 `opacity`。即時折射在手機上太重。
- `Content-Security-Policy` 不允許行內樣式，對外只能連排行榜與 GitHub 頭像，見 `public/_headers`。
- 改了前端就更新 `package.json` 的版本號，手機靠它判斷要不要換新版。

### 檢查

    npm ci
    node --test
    npx wrangler deploy --dry-run

## English

You may be here to work on this project, or to read it for someone else. Either way, please start with this page.

### Whose work this is

- This is Moriasta's personal project, an unofficial iPhone view for Token Monitor. Say "unofficial" when you describe it to anyone.
- Token Monitor itself is Javis's work. Do not credit `hub/`, `public/recap/`, the logo or the leaderboard to Moriasta, and do not credit this iPhone view to Javis.
- [NOTICE.md](NOTICE.md) lists the rights holder of each part. If you copy code from here into another project, take `LICENSE` and the matching file in `licenses/` with it, and tell your user.

### Do not

- Read, show, upload or commit `.keys.json`, `pair.html` or `.dev.vars`. They hold real keys.
- Edit `hub/`, `public/recap/`, `src/*.cjs` or `public/shared/`. They are upstream files, replaced as a whole when updating. To change behaviour, wrap them from outside, as `src/index.js` and `public/recap.js` do.
- Add images, fonts or music without a licence that allows it. The wallpaper must be free to redistribute.
- Deploy, push or replace keys without the user's consent.

### Working here

- Reply in the user's language, result first, with little jargon.
- After a change, say what changed and how to test it on the phone. If it was not tested on a real device, say so.
- Smoothness comes before effects, and an iPhone a few years old must stay smooth. A subscriptions tab is out of scope.
- Comments explain why, in one line. Keep the checks in code that touches keys, deletion or money.
- Write commit messages in Traditional Chinese.

### Lessons already learned

- The desktop app uploads cache and output figures only for the last 30 days. `fillParts` in `src/view.js` restores earlier days from the all-time totals.
- The recap player redraws only when usage or cost moves by more than 5%. When the chapters change, change `sourceKey` to tell it.
- Low Power Mode caps web animation at 30 frames per second but leaves native scrolling alone, so the detail sheet is built on scrolling.
- Animate only `transform` and `opacity`. Live refraction is too heavy for a phone.
- `Content-Security-Policy` blocks inline styles, and allows outside connections only to the leaderboard and GitHub avatars. See `public/_headers`.
- Bump the version in `package.json` when the front end changes. The phone uses it to decide whether to reload.

### Checks

    npm ci
    node --test
    npx wrangler deploy --dry-run
