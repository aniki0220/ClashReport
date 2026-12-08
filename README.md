# 部落戰情室

純前端的 Clash of Clans 成員表現儀表板，追蹤台中太陽餅 #9092U0LL。瀏覽器直接讀取 ClashKing 公開 API，計算報表並保存快取。

## 使用與部署

將根目錄的 index.html、app.js、source.js、style.css 與 .nojekyll 放到任一靜態網站空間，例如 GitHub Pages 或 NAS 的靜態網站目錄，透過 HTTP 或 HTTPS 開啟。

GitHub Pages 可在儲存庫 Settings → Pages 選擇 Deploy from a branch，選擇要發布的分支與 / (root)，儲存後使用 GitHub 提供的網址。所有網頁資源使用相對路徑，支援儲存庫子路徑。網站只需上述五個檔案，notify/ 與 .github/ 屬於催刀通知，網站不讀取。

部落標籤設定在 source.js 的 clanTag。公開查詢免金鑰，不需安裝套件或建置。data/ 若仍存在，是舊版留下的本機歷史備份，已由 .gitignore 排除，網站不讀取此目錄。

## 報表

- 預設近 30 天（台灣時間今天及前 29 天），另有週報、曆月月報及前後期切換。
- 進攻積分 = 四捨五入［取得星數 ×（對手大本營等級 + 排名權重）］。
- 防守積分 = 四捨五入［守住星數 ×（進攻者大本營等級 + 排名權重）］。守住星數為 3 減去該場最佳受攻紀錄的星數，每場結算一次，未受攻擊不給分。
- 排名權重 = 5 ×（戰爭人數 − 對手順位）÷（戰爭人數 − 1），最高加 5 點；零星仍為 0 分。
- 總積分為進攻與防守相加。有可計分紀錄的成員依總積分選出前十五名 CWL 候選。同分依有效進攻次數、玩家標籤排列。
- 主表及進攻、防守明細表可點欄名排序，Shift 加點擊可加入多欄排序；主表也可勾選多欄排序。支援搜尋、大本營圖片、以顏色區分的三星率及逐筆積分明細。

## 更新與資料涵蓋

每次開啟先顯示此瀏覽器的快取；超過十分鐘便重新查詢，也可按更新資料立即更新。網頁關閉後停止抓取，每個裝置各自保存快取。快取更新失敗時保留上次資料並顯示錯誤。

查詢近十二個曆月的已收錄完整戰爭，分頁整理目前部落成員的進攻及最佳受攻紀錄。歷史完整度取決於 ClashKing，缺少等級、順位或戰爭人數的攻擊不計積分。積分反映累積量，尚未處理重複目標淨增星、漏打與出賽意願。首都突襲與部落競賽尚未串接。

需要網路，並依賴 ClashKing 端點持續允許瀏覽器跨網域存取。

資料來自 [ClashKing](https://clashk.ing/)，圖片由 [ClashKing Assets](https://github.com/ClashKingInc/ClashKingAssets) 提供，遊戲資產屬於 Supercell。

## 催刀通知

GitHub Actions 每小時執行一次 notify/war.mjs，經 RoyaleAPI 代理查詢 Supercell 官方 API 的部落戰與 CWL 戰況，把還沒打完的成員發到 Discord。

- 只在進攻日發送。預設在距離結束 3 小時內第一次檢查時發一則催刀提醒，每小時檢查一次，收到時通常還剩 2 到 3 小時。
- 每個提醒點只發一次，排程延遲或重複執行都不會重發。一次跨過多個提醒點時只發一則。
- 到了提醒時間全員已打完就不發。
- 戰爭紀錄未公開時改查 CWL。
- 查詢失敗時發一則錯誤通知。同樣的錯誤不重複發，恢復後清除。
- 已發送紀錄存在 Actions 快取的 notify/state.json，不會 commit 回儲存庫，也不會觸發 Pages 重新部署。

設定步驟：

1. 到 developer.clashofclans.com 建立金鑰，允許 IP 填 RoyaleAPI 代理的 45.79.218.79。
2. 在 Discord 伺服器設定 → 整合 → Webhook 建立 Webhook，選擇要發通知的頻道，複製網址。
3. 在儲存庫 Settings → Secrets and variables → Actions 設定下表的值。
4. 要標記身分組時，在 Discord 使用者設定 → 進階開啟開發者模式，到伺服器設定 → 身分組，在該身分組按右鍵選「複製身分組 ID」，填入 NOTIFY_ROLE_ID。
5. 到 Actions 分頁選「部落戰催刀通知」，按 Run workflow 試跑，執行紀錄會顯示輸出。

| 分頁 | 名稱 | 值 |
|---|---|---|
| Secrets | COC_API_KEY | 步驟 1 的金鑰 |
| Secrets | DISCORD_WEBHOOK_URL | 步驟 2 的 Webhook 網址 |
| Variables | CLAN_TAGS | 選填，逗號分隔的部落標籤，預設 #9092U0LL |
| Variables | NOTIFY_HOURS | 選填，結束前幾小時提醒，可填多個，例如 12,3，預設 3 |
| Variables | NOTIFY_ON_START | 選填，填 1 在進攻日開始時多發一則，預設不發 |
| Variables | NOTIFY_ROLE_ID | 選填，催刀提醒要標記的 Discord 身分組 ID，例如首領身分組 |
| Variables | NOTIFY_EVERYONE | GitHub Actions 預設為 1，正式提醒標記 @everyone。設為 0 可關閉全頻道標記，改用已設定的 NOTIFY_ROLE_ID |

本機執行需要 Node.js 22 以上。本機同樣經 RoyaleAPI 代理，可用同一把金鑰。在 PowerShell 設定 `$env:COC_API_KEY` 後，於儲存庫根目錄執行：

```powershell
node notify/war.mjs status "#9092U0LL" --missing   # 顯示戰況，--missing 只列還有刀沒打的成員
$env:DRY_RUN="1"; node notify/war.mjs               # 只印出通知內容，不發到 Discord
```

本機紀錄寫在 notify/state.json，已由 .gitignore 排除。刪除這個檔案即可重新測試同一個提醒點。

限制：

- GitHub 排程可能延遲數分鐘到數十分鐘。延遲很久時，收到提醒可能已不到 2 小時。
- 金鑰會經過 RoyaleAPI 這個第三方伺服器。
- Actions 快取 7 天沒有使用會被清除。排程停擺超過 7 天後恢復時，紀錄從空白開始，進行中的戰爭可能重發一次通知。
- 公開儲存庫 60 天沒有任何活動時，GitHub 會停用排程，需到 Actions 分頁重新啟用。
