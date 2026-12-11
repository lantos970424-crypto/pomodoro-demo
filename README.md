# 靜謐時光 · 個人化番茄鐘 (Customized Pomodoro Timer)

一個整合時間科學、防分心機制與唯美動態美學的單一檔案網頁番茄鐘，無需註冊帳號即可跨裝置保存學習軌跡並與好友連線共讀。

## Live Website / 線上展示

- **Live Website**: https://lantos970424-crypto.github.io/pomodoro-demo/
- **Repository**: https://github.com/lantos970424-crypto/pomodoro-demo

## Features & What I Changed / 核心功能與改造亮點

1. **四款漸進式美學風格與彈性物理交互**
   - 內建**晨霧毛玻璃（Glassmorphism）**、**日系手帳紙（Japanese Planner）**、**月夜星砂（Midnight Sanctuary）**與**京都薄霧綠（Kyoto Matcha）**四種主題。
   - 切換時採用雙層背景交叉淡入淡出轉場，全站按鍵統一搭載類 iOS / ColorOS 物理彈簧按壓與回彈動態，並針對 iOS、Android、Windows 與 Linux 進行跨系統 RWD 零溢出優化。

2. **科學化計時核心與心流延展**
   - 提供**微光初啟（25 分專注 · 5 分小憩）**、**深潛沉思（50 分專注 · 12 分遠眺）**與自訂時長（1–180 分鐘）。
   - 採用系統時間戳差值計算，確保背景執行、鎖屏或重新整理後倒數依然精準；倒數結束支援**心流延展（Flow Mode）**正向超時計時，休息階段提供遠眺、伸展與呼吸恢復引導。

3. **無帳號本機延續儲存與防分心系統**
   - **小憩回神輕喚**：暫停時啟動離席計時並可標記原因，暫停滿 3 分鐘自動觸發溫和提醒，防止一停就忘。
   - **思緒寄存處 & 今日心緒手札**：專注途中可一秒暫存突發雜念，無需切換視窗。
   - **光陰足跡（階層式折疊帳本）**：以 `YYYY/MM/DD（星期X）` 格式自動記錄每日專注時數，並依「年 → 月 → 週 → 日」四層聚合收納，支援兩段式確認的全站快速重製。

4. **環境聲景與靜室共讀連線**
   - **Web Audio API 柔和聲景**：無需外部音檔即可即時合成「靜謐無聲 / 暖爐低語 / 檐下細雨」三段環境音與溫潤結束提示音。
   - **靜室共讀 & 同行時光錄**：透過 PeerJS 點對點連線與遠方夥伴同步專注狀態；亦支援複製與匯入專屬「時光印記」，在離線狀態下更新累積時數排行榜。

## License & Credit / 授權與致謝

- **Built with**: Gemini (Neon)
- **Credit**: Forked from [hollowmanx-coder/pomodoro-demo](https://github.com/hollowmanx-coder/pomodoro-demo)
- **License**: [MIT License](LICENSE)
