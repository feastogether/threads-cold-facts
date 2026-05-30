# Threads 每日冷知識自動發文系統

一個 Threads 風格的冷知識發文台。網頁可以部署到 GitHub Pages，每日自動發文由 GitHub Actions 執行，Threads 憑證放在 GitHub Secrets，不會出現在前端。

## 線上架構

- `public/`: GitHub Pages 靜態網站
- `data/store.json`: 冷知識佇列與發文紀錄
- `scripts/publish-daily.js`: GitHub Actions 每天執行的發文腳本
- `.github/workflows/publish-daily.yml`: 每天 09:00 Asia/Taipei 發下一則
- `.github/workflows/pages.yml`: 部署 GitHub Pages

## GitHub Secrets

到 repo 的 `Settings -> Secrets and variables -> Actions` 新增：

- `THREADS_USER_ID`
- `THREADS_ACCESS_TOKEN`

Token 需要 Threads API 權限：

- `threads_basic`
- `threads_content_publish`

想先測試不要真的發文，可以在 `Variables` 新增：

- `DRY_RUN=true`

## 本機開發

```powershell
copy .env.example .env
node server.js
```

開啟：

```text
http://localhost:4173
```

本機版有新增、刪除、重設、手動試發功能。GitHub Pages 版是展示與狀態頁，實際自動發文靠 GitHub Actions。

## 手動觸發每日發文

在 GitHub repo 的 `Actions -> Publish daily Threads fact -> Run workflow` 可以立即跑一次。
