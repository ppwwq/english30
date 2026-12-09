# English30 项目索引与模块地图

开工入口是 本机 `AGENTS.md`。本页只负责从任务定位到代码、关联流程和验收；不重复需求和设计规则。

## 按任务读

- 跑起来或理解环境：[README.md](../README.md)；查本机资料或旧会话时再读 `LOCAL-PROJECT.md` 和 `CONTEXT.md`。
- 改产品行为：[PRODUCT.md](../PRODUCT.md)；改教学、出题或评分时再读 [LEARNING-DESIGN.md](../LEARNING-DESIGN.md)。改前端先按全局入口读核心规范，再读项目 [DESIGN.md](../DESIGN.md)。
- 接续未完成工作：本机 `.projectmem/summary.md` → 相关 `.projectmem/issues/`；只在安排优先级时读 `.projectmem/plan.md`。
- 交付或回归：[验收与阶段状态](ACCEPTANCE.md)。已发布报告和本机测试不要混作当前部署证据。

## 改哪处会影响什么

| 任务 | 先打开 | 同时核对 | 验收入口 |
| --- | --- | --- | --- |
| Part 3 原卷、题号、答案、证据 | [paper-practice](../web/paper-practice.mjs)、[paper-catalogue](../web/paper-catalogue.mjs)、[练习档生成](../scripts/build-paper-practice.mjs) | 年份/卷别/Part/Task 和题号不串；首次作答不泄露；参考答案、自动判分、待自核分开 | [首答保护](../tests/paper-practice-exposure.browser.mjs)、[B1 回归](../tests/release-b1.browser.mjs) |
| 播放、字幕跟随、拖动、证据回听 | [paper-player](../web/paper-player.mjs)、[paper-core](../web/paper-core.mjs)、[transcript-window](../web/transcript-window.mjs) | 正常跳转保持播放/暂停状态；限段证据只播该段；切 Task 不沿用错误状态 | [拖动与跳转](../tests/seek-playback.browser.mjs)、[复盘跟随](../tests/review-follow.browser.mjs)、[原卷播放器](../tests/paper-practice-player.browser.mjs) |
| 原卷手写、PDF 缩放、退出全屏 | [paper-ink](../web/paper-ink.mjs)、[paper-zoom](../web/paper-zoom.mjs) | Part 1 的 [reading-paper](../web/reading-paper.mjs) 和 Part 3 的 [paper-practice](../web/paper-practice.mjs) 都引用共享能力；两边都验 | [手写工具](../tests/paper-ink-tools.browser.mjs)、[阅读原卷](../tests/reading-paper.browser.mjs)、[原卷工作区](../tests/paper-workspace.browser.mjs) |
| 阅读、作答、复测 | [reading-paper](../web/reading-paper.mjs)、[paper-study](../web/paper-study.mjs)、[reading-paper-storage](../web/reading-paper-storage.mjs) | 草稿与已提交分开，首答/复测禁泄露，缺答案不自动判分 | [学习状态护栏](../tests/paper-study-guards.browser.mjs)、[阅读原卷](../tests/reading-paper.browser.mjs) |
| 学习记录、账户、恢复 | [session-save](../web/session-save.mjs)、[paper-recovery](../web/paper-recovery.mjs)、[账户入口](../web/account-controller.mjs)、[账户服务](../cloudflare/account-api.mjs)、[账户存储](../cloudflare/account-store.mjs) | 明确保存、重复提交、失败回滚、回读；本机和联网状态区别 | [保存单测](../tests/session-save.test.mjs)、[账号流程](../tests/account-workflow.browser.mjs) |
| 写作与专项训练 | [training](../web/training.mjs)、[focused-drill](../web/focused-drill.mjs)、[教学规范](../LEARNING-DESIGN.md) | 练习提示、复测、保存范围，不影响原卷流程 | [训练流程](../tests/training-journey.browser.mjs) |

项目级入口只留必要指针。模块或验收脚本迁移时同时更新本页对应一行；不要把自动目录树拉长当作模块地图。
