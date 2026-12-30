# 《御剑太虚 (Sword Odyssey)》阶段一 v5 纯程序化 3A 精雕任务清单（Tasks）

## 阶段一 v3/v4 已完成基线
- [x] **V3-T01 ~ V3-T08** 3.4 km 六幕写实仙山、真实 Jolt 物理（45/45 回归通过）、多角度自由环绕与自动电影镜头、120m「太虚飞舟」登舟与老法师签字放行
- [x] **V4-T01** 1.12m 宽刃巨阙飞剑 + 16 座写实浮空仙山与锁链跨岛系统落地

## 阶段一 v5 第 1 轮：严格遵守 `prompt.pdf` 纪律，纯程序化专杀 Top 3 视觉硬伤
- [x] **V5-T01** 拍摄改动前固定问题机位全尺寸 `BEFORE` 基准图（580m 悬瀑入口、774m/805m 瀑布与水雾近景、1250m/2580m 两侧岩石近景、1863m 浮空山天瀑）
- [x] **V5-T02** 彻底重构瀑布与水雾系统（`worldBuilder.ts`）：废除一切无径向羽化矩形 `PlaneGeometry`，改为多股立体交错瀑流 + 径向软羽化 FBM 翻滚水雾团，消灭所有大方块
- [x] **V5-T03** 彻底封死悬瀑峡谷（`540..1210m`）岩石河床与深潭底盆（`landscape.ts`）：与第一幕山脊、第三幕赤壁无缝闭合衔接，升级水深衰减翡翠水面着色（浅水透见水底基岩鹅卵石、潭心深碧），彻底消灭薄水面与透出远海穿帮
- [x] **V5-T04** 按 `ASHLINE` 标准重雕纯程序化岩石与 50m / 5m / 0.5m 三尺度材质（`pbrTextures.ts`、`curvatureShader.ts`、`landscape.ts`）：废除 80 面十二面体，程序化生成 6 套高细分（350–650 面）带缝隙 AO 岩石原型 + 5m 裂隙法线/AO + 0.5m 微颗粒法线/微光粗糙度贴图，加密近景地表与岩壁网格
- [x] **V5-T05** 跑通 `npm run typecheck`、`npm test`（45+ 真实 Jolt 单测全绿）、`npm run build`，在完全相同机位拍全尺寸 `AFTER` 图并生成并排对比图 `output/playwright/v5_r1_compare.jpg`（0 控制台/Shader 报错）
- [x] **V5-T06** 「老法师」独立审查源码、57/57 测试与同机位对比图并清零 P0/P1 阻断项（岩石包络净空 + Raycaster 零遮挡、GPU 贴图释放顺序、实例岩石片元着色、树洞光柱曲率对齐），正式签字放行并更新 `http://localhost:4174/` 交付

## 阶段一 v5 第 2 轮：真手控高弯道挑战 + 下一批 Top 3 纯程序化精雕
- [x] **V5-T07** 拍摄第 2 轮改动前固定机位全尺寸 `BEFORE` 图（浮空仙山近景、苍松海崖针叶林、剑修环绕近景与登舟特写）
- [x] **V5-T08** 彻底移除自动转向磁铁与跃舟自动居中锁死（`joltPhysics.ts`、`simulation.ts`），重构 3.4 km 高弯度 S 弯/发卡赛道（`courseVerticalSlice.ts` 保持严格 C0/C1 连续）并新增悬瀑河心礁岩与海崖突岩真实 Jolt 障碍（视觉物理严格对齐）
- [x] **V5-T09** 完成第 2 轮 Top 3 纯程序化视觉精雕（浮空仙山柱岩与绕腰云雾、古松立体枝干与冠层明暗、剑修近景面部/发丝/宽剑材质细节）
- [x] **V5-T10** 更新并跑通全部测试（新增“只按 W 不操舵必偏出/碰壁无法躺赢”与“主动操舵丝滑通关登舟”真实 Jolt 回归，保持 C0/C1、Raycaster 零遮挡、P0 登舟/峡谷/镜头避障全部全绿），生成同机位并排对比图 `output/playwright/v5_r2_compare.jpg`（0 控制台/Shader 报错）
- [x] **V5-T11** 拉起「老法师」（`codex/gpt-6.3-astra`, `xhigh`）独立审查第 2 轮改动与对比图，清零阻断项并刷新 `http://localhost:4174/` 交付（94/94 测试全绿，老法师复审零 P0/P1 正式签字放行）

## 阶段一 v6：双试炼场模式（保留初级「山海游历道」+ 新建中级「绝壁天坠道」）
- [x] **V6-T01** 扩展核心多路线架构（`types.ts`、`spline3d.ts`、`courses.ts`、`coursePlunge.ts`、`obstacles.ts`）：支持 `classic` / `plunge` 路线配置、放宽 `Spline3D` 俯仰限幅至 `-70°`、实现中级 3.1 km 五幕高落差 C0/C1 连续样条（含 `-60°` 垂直天坠、左侧贴壁、11.0m 双峰刀缝、寒玉冰渊、雷云破霄登舟）与 8 处新障碍（3 悬壁突岩 + 5 寒冰晶棱）
- [x] **V6-T02** 扩展 Jolt 物理与模拟引擎（`joltPhysics.ts`、`simulation.ts`）：支持多走廊、单侧悬崖碰撞墙、路线速度包络（130–320 km/h）与高落差重力俯冲，确保中级路线同样真手控（W-only 与无输入绝无法躺赢通关，主动操舵无伤登舟，离道安全回退召回，偏航落海安全重试）
- [x] **V6-T03** 构建中级「绝壁天坠道」五幕纯程序化 3D 世界（`worldBuilder.ts`、`landscape.ts`、`plungeWorld.ts`、`sceneController.ts`、`volumetricClouds.ts`、`postProcess.ts`）：云巅仙舟跃台、百丈湿润绝壁（侧向阳光实时投射剑修岩壁身影）+ 可直穿巨瀑幕帘、11.0m 双峰刀缝黑岩绝壁、半透明发光寒玉冰渊与晶棱、深蓝雷暴体积云 + 实时分叉闪电 + 屏幕镜头雨滴水痕特效 + 锁链浮峰与太虚飞舟（100% 纯程序化，零外部模型/贴图）
- [x] **V6-T04** 实现首页双试炼场无泄漏热切换 UI（`index.html`、`style.css`、`hud.ts`、`main.ts`）：支持「初级试炼 · 山海游历道」与「中级试炼 · 绝壁天坠道」一键切换、实时预览背景切换、安全资源释放顺序及 `window.__ODYSSEY__.selectCourse` 接口
- [x] **V6-T05** 补齐双试炼场全量自动化测试（`tests/plunge.test.ts` + 原有 94 项无回归）：覆盖中级 3.1 km C0/C1 连续性、W-only/无输入不可通关、主动操舵无伤登舟、8 处新障碍精确碰撞、双峰/冰渊视觉-物理零穿模 Raycaster、自由镜头零遮挡、初级↔中级反复切换零泄漏，跑通 `npm run typecheck`、`npm test`（110/110 全绿）、`npm run build`
- [x] **V6-T06** Playwright 生产构建高清多机位实拍验证：拍摄首页双试炼场切换、中级「绝壁天坠道」全五幕关键奇观（云巅跃台、破云俯冲、贴壁投影、直穿巨瀑、11.0m 双峰刀缝、寒玉冰渊、雷云闪电雨滴、浮峰登舟）并合成高清总览图 `output/playwright/v6_plunge_hd.jpg`，验证初级路线完整保留且浏览器 WebGL/Shader/JS 0 报错
- [x] **V6-T07** 拉起独立「老法师」审查 v6 全部改动、测试与实拍图，清零阻断项并刷新 `http://localhost:4174/` 交付（110/110 全绿，老法师复审零 P0/P1 正式签字放行）

## 阶段一 v7：玄侠流线劲装精雕（v7-A）+ OpenAI 指南 3D 空间音效引擎（v7-B）+ 带音轨视频重录
- [x] **V7-T01** 拍摄改动前人物与飞剑多角度全尺寸 `BEFORE` 基准图（背后追视、侧面 3/4、登舟英雄正面特写、剑锋第一人称视角）
- [x] **V7-T02** 重塑 `cultivatorRig.ts`（玄侠流线劲装 + 流线雕翼云纹玄铁宽剑 + 程序化布料/锻造/皮甲微法线 PBR + 披风双摆动态 + 高速俯冲伏身姿态，完整释放全部新增纹理与几何体）
- [x] **V7-T03** 重构 `odysseyAudio.ts` 与 `main.ts`（HRTF 空间化 `PannerNode` + `AudioListener` 同步相机 + 4 频段空气动力学风场与衣袍抖动 + 雷电炸裂与延迟山谷滚雷 + 立体声雨幕 + 穿瀑巨响 + 冰渊晶振 + 贴壁/掠障多普勒呼啸 + 动态声场混响与树洞遮挡）
- [x] **V7-T04** 补齐 `tests/v7_polish.test.ts`（人物/飞剑几何与完整资源释放断言 + Web Audio 节点图/HRTF/雷暴/穿瀑/暂停安全/双释放回归），跑通 `npm run typecheck`、`npm test`、`npm run build`，并在完全相同机位拍全尺寸 `AFTER` 图生成并排对比图 `output/playwright/v7_character_compare.jpg`（0 控制台/Shader 报错）
- [x] **V7-T05** 拉起独立「老法师」审查 v7 全部改动、测试与对比图，清零阻断项并刷新 `http://localhost:4174/` 交付（112/112 全绿，老法师终审零 P0/P1/P2 正式签字放行）
- [x] **V7-T06** 升级 `record-gameplay.cjs` 同步渲染 48kHz 立体声 3D 音轨并 mux 产出带震撼完整音效的两段 X.com 高清 MP4 视频，同步更新 `output/x_post/` 配图与发布包

## 阶段一 v8：宽界护道流风 + 一路物理撞行（取消途中剑气召回）
- [x] **V8-T01** 扩展 `spline3d.ts`（新增平滑连续 `outerBoundaryAt(s, side)`）与 `joltPhysics.ts`（全开放段铺设连续物理外边界兜底墙，与既有实岩走廊/湿壁无缝衔接，撞壁真实火花减速并顺滑前推）
- [x] **V8-T02** 改造 `simulation.ts` 与 `hud.ts`：彻底取消途中 `off_corridor` 与 `stall` 倒退「剑气召回」（改极罕见卡滞为静默前向微推脱困），仅保留终点落海「重跃登舟」兜底
- [x] **V8-T03** 新增纯程序化 `src/render/boundaryGuides.ts`（「护道流风」可见边界气流带，接入世界曲率与 `uSwordPos` 近距高亮预警），挂载至初级 `worldBuilder.ts` 与中级 `plungeWorld.ts` 并在 `dispose()` 完整释放
- [x] **V8-T04** 更新全量测试（新增 `tests/v8_boundaries.test.ts` 并对齐旧召回断言：验证全程 0 途中召回、贴外边界物理碰撞一路前行、主动切弯显著快于纯按 W 撞墙、可见边界零中心遮挡与完整释放），跑通 `typecheck + test + build` + Playwright 实拍验证（0 控制台/Shader 报错），经独立「老法师」验收放行并刷新 `http://localhost:4174/`（126/126 全绿，零 P0/P1 正式签字放行）
