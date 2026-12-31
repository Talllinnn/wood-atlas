@echo off
chcp 65001 > nul
echo ========================================================
echo   Wood Atlas (木材図鑑 Web アプリケーション)
echo ========================================================
echo.
echo 依存関係の確認中...
call npm.cmd install
if errorlevel 1 (
  echo [エラー] npm install に失敗しました。
  pause
  exit /b 1
)
echo.
echo 開発サーバーを起動します (http://localhost:5173)...
echo ブラウザでアクセスしてください。終了時は Ctrl+C を押してください。
echo.
call npm.cmd run dev
pause
