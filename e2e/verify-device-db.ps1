# Muse 真机数据库一致性校验（Windows / adb）
#
# 跑完 Maestro 后执行：
#   .\e2e\verify-device-db.ps1
#
# 说明：不假设真机上存在 sqlite3（多数 Samsung 用户版没有），而是把
# muse.db + WAL/SHM 拉到本机，用 Python 标准库 sqlite3 查询后再断言。
# 内容重复不判失败：同一个人连发两条 "hello" 是合法行为，重复的可能性
# 必须由 id 维度来判，而不是正文文本。

$ErrorActionPreference = "Stop"

$Pkg = "com.anonymous.museapp"
$DbRel = "files/SQLite/muse.db"
$Base = Join-Path $env:TEMP ("muse-e2e-" + [guid]::NewGuid().ToString("N"))
$Db = "$Base.db"

# PowerShell 不会继承 Git Bash 的 PATH；显式定位 SDK 里的 adb。
$Adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $Adb) {
  $Adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
}
if (-not (Test-Path $Adb)) {
  Write-Error "找不到 adb：请安装 Android SDK platform-tools，或把 adb 加入 PATH。"
  exit 1
}

function Pull-Remote([string]$remote, [string]$local) {
  cmd /c "`"$Adb`" exec-out run-as $Pkg cat `"$remote`" > `"$local`"" | Out-Null
}

try {
  Write-Host "=== 1. 从真机拉取 muse.db ==="
  Pull-Remote $DbRel $Db
  Pull-Remote "$DbRel-wal" "$Db-wal"
  Pull-Remote "$DbRel-shm" "$Db-shm"

  if (-not (Test-Path $Db) -or (Get-Item $Db).Length -lt 1024) {
    Write-Error "无法拉取 muse.db：应用未安装、未启动过，或 run-as 被拒绝。"
    exit 1
  }

  $py = @'
import json
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
if "messages" not in tables:
    print(json.dumps({"error": "messages table missing"}))
    sys.exit(2)

def count(sql):
    return db.execute(sql).fetchone()[0]

running_tool_steps = 0
running_plan_tasks = 0
for (raw,) in db.execute("SELECT payload_json FROM messages WHERE payload_json IS NOT NULL"):
    try:
        payload = json.loads(raw)
    except Exception:
        continue
    steps = payload.get("toolSteps") or []
    if any(isinstance(step, dict) and step.get("status") == "running" for step in steps):
        running_tool_steps += 1
    plan = payload.get("plan") or {}
    tasks = plan.get("tasks") or []
    if any(isinstance(task, dict) and task.get("status") == "running" for task in tasks):
        running_plan_tasks += 1

print(json.dumps({
    "total": count("SELECT COUNT(*) FROM messages"),
    "threads": count("SELECT COUNT(DISTINCT thread_id) FROM messages"),
    "duplicateIds": count(
        "SELECT COUNT(*) FROM (SELECT id FROM messages GROUP BY id HAVING COUNT(*) > 1)"
    ),
    "runningToolSteps": running_tool_steps,
    "runningPlanTasks": running_plan_tasks,
}))
'@

  Write-Host "=== 2. 校验 id 唯一性与工具胶囊终态 ==="
  # 写临时 .py 再执行：PowerShell 的 -c 参数会把脚本里的双引号吃掉。
  $PyFile = "$Base.py"
  Set-Content -Path $PyFile -Value $py -Encoding UTF8
  $raw = & python -I $PyFile $Db
  if ($LASTEXITCODE -ne 0) {
    Write-Error "数据库查询失败：$raw"
    exit 1
  }

  $stats = $raw | ConvertFrom-Json
  Write-Host ("消息总数: {0} | 会话数: {1} | 重复 id: {2} | 残留 running 工具: {3} | running 计划任务: {4}" -f `
    $stats.total, $stats.threads, $stats.duplicateIds, $stats.runningToolSteps, $stats.runningPlanTasks)

  if ($stats.duplicateIds -ne 0) {
    Write-Error "E2E 数据库校验失败：存在重复的消息 id。"
    exit 1
  }
  if ($stats.runningToolSteps -ne 0) {
    Write-Error "E2E 数据库校验失败：工具胶囊仍停留在 running 终态。"
    exit 1
  }

  Write-Host "PASS: muse.db 一致性校验全部通过" -ForegroundColor Green
}
finally {
  Remove-Item "$Db", "$Db-wal", "$Db-shm", "$Base.py" -ErrorAction SilentlyContinue
}
