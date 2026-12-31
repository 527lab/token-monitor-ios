import qrcode from 'qrcode-generator';

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function field(label, value) {
  return `<label>${label}<span><input readonly value="${escape(value)}"><button type="button">複製</button></span></label>`;
}

export function pairPage({ url, mobileKey, hubSecret }) {
  const link = `${url}/#k=${mobileKey}`;
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();

  return `<!doctype html>
<html lang="zh-Hant-TW">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Token Monitor 配對</title>
<style>
  body { max-width: 640px; margin: 48px auto; padding: 0 24px; font: 17px/1.6 "Segoe UI", "Microsoft JhengHei", sans-serif; color: #0a1430; background: #fff; }
  h1 { font-size: 30px; } h2 { margin-top: 40px; font-size: 21px; }
  label { display: block; margin-top: 16px; font-size: 15px; font-weight: 600; }
  span { display: flex; gap: 8px; margin-top: 4px; }
  input { flex: 1; min-width: 0; padding: 10px 12px; font: 15px Consolas, monospace; border: 1px solid #8b95ad; border-radius: 8px; }
  button { padding: 0 18px; font: 600 15px inherit; color: #fff; background: #1450e8; border: 0; border-radius: 8px; cursor: pointer; }
  svg { display: block; width: 260px; height: 260px; margin: 16px 0; }
  .warn { margin-top: 40px; padding-top: 16px; font-size: 15px; color: #55607c; border-top: 1px solid #dfe4ef; }
</style>
<h1>最後兩步</h1>

<h2>1. 讓這台電腦開始回報</h2>
<p>打開 Token Monitor 的「設定 → 多裝置同步」，選「連接到 Hub」，貼上：</p>
${field('Hub 網址', url)}
${hubSecret ? field('密鑰', hubSecret) : '<p>密鑰：沿用你之前設定的那一組。</p>'}

<h2>2. 用 iPhone 掃描</h2>
<p>用相機掃描後在 Safari 打開，再按「分享 → 加入主畫面」。</p>
${qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}
${field('手機連結（掃不到時用）', link)}

<p class="warn">不要把這一頁或 .keys.json 傳給別人。手機連結只能看用量，不能修改；Hub 密鑰可以寫入和刪除資料。</p>
<script>
  for (const button of document.querySelectorAll('button')) {
    button.onclick = () => {
      const input = button.previousElementSibling;
      input.select();
      document.execCommand('copy');
      button.textContent = '已複製';
      setTimeout(() => { button.textContent = '複製'; }, 1500);
    };
  }
</script>
</html>
`;
}
