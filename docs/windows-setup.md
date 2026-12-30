# Windows Collector PC Setup Guide (Section 6)

This guide configures an always-on Windows 10/11 PC to run the **Group Trend Radar** Chrome extension reliably in `auto` mode.

## 1. Dedicated Chrome Profile & Account Isolation

- Create a **dedicated Chrome profile** exclusively for collection (for example under `C:\GTR-Chrome-Profile`).
- **Never** use a personal account or an account that manages company Facebook Pages, Business Manager, or Ad Accounts.
- Log in to Facebook **manually** inside this dedicated profile. The extension never reads, stores, or transmits passwords, cookies, or session tokens.

Create a desktop shortcut or launch command for the dedicated profile:

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --user-data-dir="C:\GTR-Chrome-Profile" `
  --no-first-run `
  --disable-background-timer-throttling
```

Load the built extension inside this profile:
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `d:\Tools\FB Content Scraper\apps\extension\dist`.
4. Open the extension popup → expand **Cài đặt máy chủ & tốc độ (Auto)** → enter your Worker URL (`https://group-trend-radar.<subdomain>.workers.dev`) and your `ingest` token → save.

## 2. Power Settings (Never Sleep on AC Power)

Run PowerShell as Administrator to prevent Windows from sleeping or turning off the network while plugged in:

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change disk-timeout-ac 0
# Optional: keep screen off after 15 minutes while PC stays awake (un-minimised Chrome still runs)
powercfg /change monitor-timeout-ac 15
```

Also verify in **Settings → System → Power & battery** that **Sleep** on AC power is set to **Never**.

## 3. Auto-Start Chrome Profile at Windows Sign-In

Use **Task Scheduler** so the dedicated Chrome profile launches automatically whenever the Windows collector user signs in:

```powershell
$action = New-ScheduledTaskAction `
  -Execute "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  -Argument '--user-data-dir="C:\GTR-Chrome-Profile" --no-first-run'

$trigger = New-ScheduledTaskTrigger -AtLogOn

Register-ScheduledTask `
  -TaskName "GroupTrendRadarCollector" `
  -Action $action `
  -Trigger $trigger `
  -Description "Start dedicated Chrome profile for Group Trend Radar collector" `
  -RunLevel Limited
```

(Alternatively, place a shortcut to the same command inside `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`.)

## 4. Keep the Collector Window Un-Minimised & Verify Background Throttling

Chrome aggressively throttles timers, `requestAnimationFrame`, and DOM rendering inside **minimised** windows or occluded background tabs.

1. Keep the dedicated collector Chrome window **open and un-minimised** on the desktop (you can move it to a secondary monitor or leave it visible behind a non-occluding area, or disable Chrome's **Memory Saver** for `facebook.com` under `chrome://settings/performance`).
2. **Throttling test checklist:**
   - Leave the collector window un-minimised for 15 minutes without touching the mouse.
   - Verify in the web app (`/` Explore banner or `/api/auth/me`) that `lastHeartbeatAt` updates every 15 minutes.
   - Verify during active hours (`08:00–22:00` ICT) that a due group opens in 1 tab, scrolls smoothly, uploads its batch, and closes the tab cleanly.

## 5. Windows Update Restarts & Recovery

- Windows Updates may reboot the PC overnight and stop at the Windows sign-in screen.
- Configure Active Hours in **Settings → Windows Update → Active hours** (`08:00–22:00`) so updates only restart overnight.
- After a restart, **manual Windows sign-in** may be required; once signed in, Task Scheduler launches Chrome automatically.
- Because all scheduler state (`status`, `groupsScannedToday`, `breakUntil`, `uploadQueue`) is persisted in `chrome.storage.local`:
  - Missed scans are **never replayed in a burst**.
  - If the collector stopped due to a **stop rule** (checkpoint, CAPTCHA, login prompt, block notice, or 3 consecutive empty groups), it remains **`STOPPED`** across restarts until you inspect Facebook and click **Tiếp tục thủ công** in the popup.

## 6. Week 1 Ramp-Up & Post Age Cutoff Policy

- Keep **Daily cap = `10` groups/day** for **Week 1** (default in popup).
- Monitor daily for 7 days with **zero** warnings, checkpoints, login prompts, or `parseHealth < 80%` alerts before raising the cap (configurable up to `200` groups/day in popup settings; note that exceeding ~100–120 groups/day may also approach Cloudflare D1 Free Plan's 100,000 rows written/day limit).
- Use **Post age cutoff (`maxPostAgeDays`, default `14` days = 2 weeks, editable `1–30` days)** so each group scan stops automatically as soon as it reaches posts older than 1–2 weeks instead of scrolling deep history.
- Accepted risk: Meta's terms prohibit automated collection without permission; no scan pace is guaranteed safe.
