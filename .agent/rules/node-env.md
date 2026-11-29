# Node.js / npm 執行規範

在此專案執行 `npm` 或 `node` 檢查時，若預設 `PATH` 找不到 `node` / `npm`（例如使用 `fnm`、`nvm`、`volta` 或非互動式 shell 環境），請一律透過專案根目錄的包裝腳本 `./tools/npmw.sh` 執行：

- 執行完整檢查（`check` + `validate` + `test`）：`./tools/npmw.sh` 或 `./tools/npmw.sh run check:all`
- 執行其他 npm script：`./tools/npmw.sh run validate:vocab`、`./tools/npmw.sh run audit:vocab`、`./tools/npmw.sh run index`

