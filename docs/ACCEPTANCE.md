# English30 验收与阶段状态

## 交付前按改动选验收

1. 先定场景、使用设备和预期结果；确认改动入口与关联面，见 [项目地图](PROJECT-MAP.md)。
2. 代码改动先做 `npm run check` 和相关单测，再按 [package.json](../package.json) 选 `test:player`、`test:study`、`test:pastpaper`、`test:release` 或 `test:accounts`，不要把脚本存在当作已跑。
3. 听力典型路径：选原卷 Task → 原题作答 → 交卷 → 对官方参考与上下文证据 → 回到正常播放。测试首次作答遮挡答案、跳转/拖动仍保留播放状态，以及证据片段的结束方式。阅读手写另外检查单双栏、缩放、退出全屏不误选或丢笔迹。
4. iPad Safari 为目标；涉及触摸、Apple Pencil、粘性播放条时验横竖屏和真实设备。桌面 Chromium 或 WebKit 模拟结果必须按实际类型标记。
5. 汇报实际测试日期、版本或工作树、设备/浏览器、入口、通过/失败/未测。有新问题记在本机问题台账；不自动上线，不带个人记录或未授权资料。

## 当前阶段（2026-12-09）

- 基线与打磨分支：在 `e227553`（2026.12.07 工作区快照）之上完成 5 批测试驱动打磨：修复听力首听/复测选卷器隐藏与 390px 页头换行回归，补齐 3 个遗留问题回归，加固账号 API（2 GiB 单账号 / 8 GiB 全局上限、防放大 OOM、限流、旧会话吊销、孤儿 blob 清理），优化静态缓存/启动/内容 JSON 与热路径，清理死 CSS 与重复工具，补全动态语法检查、隔离端口 `npm run test:browser` 与本地 CI 配置。
- 自动化覆盖：见每次交付报告实际结果；桌面 Chromium 与 WebKit 视口模拟不替代真机 iPad Safari 验收。
- 本次打磨未执行生产部署或 GitHub 推送，CI 远端运行标为未验。
- 既有本机模拟记录见 `.local/verification/`；历史 [发布验收记录](superpowers/plans/2026-11-17-release-results.md) 只代表当次范围。
