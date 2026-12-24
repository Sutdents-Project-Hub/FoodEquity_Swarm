# 學生專案 Profile

## 基本資訊

- Project name：FoodEquity Swarm
- Repository name：`FoodEquity_Swarm`
- Project slug：`foodequity-swarm`
- Local Docker Compose project：`foodequity_swarm`
- Stage：`competition`
- Product type：`web`
- Bootstrap mode：`scaffold`
- Deployment：`planned`
- Team collaboration：`true`
- Technology policy：未指定時採公司技術基線
- Structure exception：無；使用固定 component root

## 摘要

Helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting under each sharing rule.

## 元件

- `web`：path=`web`，kind=`web`，framework=`Vite`，package_manager=`pnpm`，quality=lint, typecheck, test, build，technology_source=`specified`

## 功能領域

- Live delivery map and disruption handling
- Allocation policies and route replanning
- Agent board, review loop and NGO approval
- Policy experiment

## 專案限制

- GenHacks 2026 entry. Finish and freeze by 2026-12-26 12:00 Asia/Taipei; Devpost lists 2026-12-26 17:00 ET.
- English is the default for UI, docs, tests and code. Traditional Chinese is a complete UI option.
- The public demo works without an account or an API key. A language model is optional and its output is always checked by code.
- Simulated data and recorded runs are labelled where they appear.

## 關注事項

- ai

## 假設

- Demand, stock and vans are simulated on real Toronto neighbourhood data.

## 未決定事項

- Whether to enable a paid model in the public demo
