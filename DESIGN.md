# 小盛开AI 设计文档

## Mac 本地运行用户与权限

- Mac 浏览器连接、Cookie 导出、采集、LaunchAgent 及本地运行文件操作必须以登录用户 zcy 执行；管理员会话须显式 `sudo -u zcy -H`，不得用 root 创建该用户的浏览器 pid/socket、日志或任务数据。
- 修改本地常驻进程/运行文件写入路径时检查执行用户、父目录和现有目标文件属主/可写性；权限问题明确报 LOCAL_PERMISSION，不归为网站登录失败。仅核实后定点修复属主，不递归 chown 用户目录；Linux 服务器使用部署用户，不套用 Mac 禁 root 规则。
- Cookie 导出无论手动或按钮调用均写 `logs/tasks/tasks-日期.log`，不记录凭据值。Mac 本地详细日志与服务器日志分属不同机器，服务器记录控制指令及最终回执。

> 本文档记录当前有效的设计决策、规范与约定。模块职责与实现见 `ARCHITECTURE.md`，版本历史见 `CHANGELOG.md`。按主题维护，不按开发日期追加；变更既有规则时同步修改原章节，兼容规则必须注明适用边界。

## 聊天上下文与历史保留

- 完整原始历史与模型工作上下文分离；整理只生成检查点，不用摘要覆盖消息。服务端按实际路由型号窗口预算提前整理，手动整理作为阶段交接入口。
- 模型静态基础元数据归 `packages/shared/llm/models.js`，包含核验日期与官方来源；接入端点/套餐的窗口覆盖归 provider 配置。聊天包只管理预算策略、消息选择与检查点，不私存模型参数表。
- 摘要是有损交接资料，必须结合最近完整轮次和按需查回旧历史；不得承诺摘要无损。分块保留早期主题、用户纠正、产物路径、URL与执行状态；失败不切换，原文是核实依据。
- 检查点在预算阈值或手动要求时更新，不逐轮重写；固定前缀尽量稳定。上下文缓存减少重复计算，不扩大上下文窗口；实际缓存读取以 provider usage 为准。
- 第一版使用保守 token 估算与安全余量；不做后台预摘要、额外长期记忆库或自动重放副作用工具。单轮本身过大明确报错保留记录。

## 店铺辅助物料制作

- 第一关门头、第四关线下菜单为可选辅助功能，不影响关卡就绪；操作界面沿用店铺 brutal UI，生成物料默认东亚竖排朱砂红风格。桌面大弹窗、移动端全屏，各自独立生成记录。
- 线下菜单首次打开从已保存外卖商品投影，成功保存（包括空菜单）后永久独立维护，不自动同步、不同步回外卖商品。成本物料不进入物料设计。生成前保存草稿，旧 revision 拒绝覆盖。
- AI 决定 HTML/CSS 布局，服务端绑定可信店名/商品/价格/说明；禁止脚本、外链、可见额外文案，渲染检查隐藏/越界/过小字体。复用本地中文字体生成 PNG 与按毫米尺寸 PDF。A3/A4 横竖、门头比例预设和自定义毫米尺寸；极端画幅拒绝。
- 每次生成新增不可变输入快照记录，可重命名、载入编辑再生成、删除和显式发布。每种物料一个发布指针，失败不替换旧成品；删除发布成品须确认撤下。当前为单 Node 写入进程（同步读改写），生成任务通过 Next after，重启或超过十分钟标失败可重试，不自动续跑模型。没有外部任务队列。
- 数字店铺打开已发布预览；门头使用同一发布 PNG，固定底板内等比适配、不拉伸裁切。首次生成和新增版本都不自动发布。店铺删除级联清理物料。

## 经营证据核对

- 已核对校园取餐点通过主体pickupDestinationId明确存储，须为启用成员才参与选择；多校区归组只在对应成员范围使用，不以自动猜测替代人工核对。实际入口骑行距离决定覆盖及计费。
- 跨店对比限定同品类、固定1%份额和30天基准；展示区域需求及各自情景份额，不把二者混作选址排名。
- 实际订单校准记录月份、经营月序、营业天数、自然订单和来源，以相同季节/爬坡/价格公式反推基准份额。非法输入、零需求、份额超过100%拒绝；预览后显式采用并撤销确认，不自动改销量。真实证据由用户提供，不自动编造人口或取餐入口。
- 缓存不得掩盖文件变化或损坏，调用方修改读取结果不得污染后续读取；读取不得隐式修改磁盘数据。

## 预测快照与情景表达

- 跨校区归组按启用成员识别独立校园，不将一个主体总人数复制给多个校区；跨校区规模退回显式假设并提示核对。楼区I/E等后缀不视为学校名称一部分，技术转移中心排除学生需求。校门候选优先实际骑行距离，校区POI只作暂用点，展示入口待核对；半径外/路线待核对明确展示，不静默隐藏校园。
- 紧凑快照一次保存主体、身份与有效计费距离，每月只存份额及客群；完整路线只在当前需求模型保留。兼容旧完整快照，转换不得改变历史订单和财务结果；各月事实不同则保留原结构。读取只作内存投影不改盘，正常保存才落盘。
- evidence-v7主三档固定同一人口需求、只改变获取份额，人口/行为叠加极端边界单独显示压力测试；同为1%份额提供选址需求参照。AI份额按中性价格估计，价格由年度公式单独调整。人口全为假设时不得评高可信，评分明确是资料覆盖不是准确率。
- AI「采用份额并确认」一次填入份额并绑定当前reviewedKey；手动输入保留确认入口，主体/参数/营业时段变化重新确认。UI客群占比先展示，需求参数按三类卡片编辑，百分比用0–100显示、小数持久化；合计格式化避免浮点尾差。

## 容量订单统一口径

- 容量模式不再手工输入客群百分比。范围内启用主体的需求是唯一真源：人口/户数、目标年龄、品类频次、可服务比例和距离衰减产生基础需求；每月先逐类季节化，再归一化得到客群和目的地份额。商圈/其他没有人口口径时不外推。
- 精确规模优先、未知规模用显式类型假设，允许混合计算；同校区精确规模冲突取较小值并提示，稳定ID消除列表顺序影响。校门/主点只从启用成员选择，过滤配送半径外主体。
- 品类频次以30天营业为基准。有效营业天数=min(配置天数,当月自然天数)，月需求乘有效天数/30；产能=日产能×有效天数，不重复扣时段。AI份额预览也按配置营业天数折算需求，不再扣第二次。
- 新预测各月保存需求分配快照（客群、主体及规模、目的地、有效距离），订单总量、配送成本、利润分布和需求拆解使用同份权重；产能封顶不改变份额。修改主体/地址不改写历史分配，重新生成并采用才替换。地图及覆盖编辑器展示当前资料，供新预测使用。
- schemaVersion维持5，需求快照为可选字段兼容旧数据；没有快照的历史预测保留旧分配口径。依据变化只标记过期，不重写销量；采用时服务端复算销量及需求快照，拒绝篡改。容量模式要求正需求及已确认份额，不依赖旧手工客群确认。
- 本节适用于容量预测；历史竞店预测与旧需求记录保留兼容读取，不自动改写。参数仍是待校准情景，不宣称统计准确率。

## 市场容量预测与 AI 份额

- 新预测界面不再提供竞店模式选择。旧配置展示“开始市场容量估算”，用户主动启用后核对需求/估算份额，生成接口统一要求容量门禁；旧字段与底层计算保留历史兼容，旧销量不自动迁移。竞店改为周边经营参照。
- AI份额只在输出空或 JSON 不完整时有限重试；调用异常及数值校验错误不重试，失败不填默认值。模型档位、预算及诊断位置见架构文档。

- 份额支持「AI估算→预览→采用份额并确认」，手动输入保留独立确认入口。先排空保存队列，服务端读取可信资料，以人口需求/未知规模/竞店/价格/营业/产能证据生成三档获取份额；程序换算月单，避免 AI 自报绝对订单数抵消区域需求差异。份额非负有序且≤100%，无隐含默认值，超产能只提示。
- 建议明确列依据、限制、缺失资料及是否竞店辅助校准，不声称独立市场验证。建议接口不写盘，前后校验依据指纹；请求或预览期间资料/手工份额变化后禁止采用。采用绑定当前确认指纹，不自动生成或覆盖销量；失败保留原输入。

- profile.marketCapacity 保存模式、三档份额与确认指纹；旧配置仅兼容保存与展示，生成新预测须主动启用容量模式。三档份额存0–1递增比例，界面按百分数显示；本店份额不复用历史相对竞店系数。
- 复用audiencePotential：人数（居民户数×每户人数）×目标年龄比例×品类月频次×可服务比例×距离衰减，筛除配送半径外主体。默认/相对规模明确标记假设，不写回真实人数；同校区去重复用现有规则，不明确归属仍需人工归组并确认。
- 容量模式逐类季节化、按有效营业天数折算，再乘获取份额、爬坡及价格并受产能封顶；不重复扣客群季节或营业时段。推广净增无法排除重复计入时为0。
- 竞店销量只作经营参照，不与容量相加、不作为容量硬上限。主三档只变化获取份额；未知规模与行为变化另列人口压力测试，不是统计置信区间。
- 主体、选址、品类、营业时段或潜力参数变化使reviewedKey不一致，需重新确认。前端和服务端共用forecastBlockers，容量无竞店也可生成，但须有有效主体和已确认份额。
- 算法版本变化标记旧预测过期，保留已采用销量；新采用必须匹配当前依据与确定性月份，拒绝过期草稿。

## 竞店采样：列表建档与选店补菜单

- 入口分为「批量录入竞店」（多张搜索列表→多店）和「补充菜单」（选中一家→多图商品）。每批最多12张、单张8MB、合计24MB，前后端统一验证；超限整次追加拒绝，不截断已选图片。
- 前端逐图串行识别并展示进度；成功草稿保留，失败可单独重试。重试汇入原草稿且不覆盖人工修改；未确认不写店铺。
- 同平台完整店名规范化括号/空白去重，保留分店；跨图数值、口径冲突明确选择来源或人工核对，不自动取最大值。已有同名竞店默认跳过，更新须显式勾选；目标不存在、多行更新同目标、同名新增冲突拒绝提交。
- 月售保留原文、下限与订单/件数/未知口径；缺品类/距离可先建档，但不承诺预测可用。列表采样不识别或覆盖菜单。
- 菜单按完整名称（含规格）合并，跨图冲突需核对，不同规格可另存；补菜单仅更新hotProducts并追加menuSamples，不覆盖店名/月售/原店铺采样。菜单原文、来源token、observed/confirmed保留。
- v5兼容新增可选sample.sources与menuSamples；旧记录无需迁移，已存在非合法字段仍按strict schema拒绝。来源图上限由6扩为12，菜单单批最多360项，识别草稿仍不自动落盘。
- 主页面紧凑竞店列表，编辑/列表核对/补菜单使用单层原生dialog抽屉，手机全屏；焦点约束、Escape和关闭按钮共用未提交确认。确认后走宿主saveNow的CAS保存队列，成功才关闭，失败保留核对草稿并显示重试文案。关闭无论是否保存成功都不暗中覆盖旧记录。

## 菜单复制

- 第 4 关顶部「从其他店铺复制菜单」：读取来源店已保存的物料/商品/购物篮，整菜单覆盖当前店（`applyCopiedMenu` 深拷贝三者并清空客群购物篮偏好与确认态）。引用 ID 原样保留（与 `copyStore` 一致），不改变选址、成本、人员、平台规则、销量与报告；菜单变化使证据指纹失效，既有年度预测标记待重算。来源无商品时禁用确认，不新增服务端接口，复用列表/详情 GET 与自动保存 PUT。复制后客群购物篮偏好需重新确认。
- 第 6 关长文本块（开店前证据与可行性、可调整情景假设、客群建议依据与提示）统一改为 `<details>` 默认收起，内容与计算不变。

## 大学/校区学生需求归属

- 学生需求以“大学 + 校区”为最小单元：`school-affiliation.ts` 从 POI 名称/地址提取大学主名与校区（别名字典 `绍兴文理学院→绍兴大学`，可扩展），同一大学同校区的学院/书院/楼栋/教工宿舍只计一次规模（默认 8000 人/校区），不再按每个学院各算 8000。
- 多校区（南山/河西/河东）为独立配送点：每个校区一个代表点，优先校门/主入口 POI，其次校区主 POI，其次距店最近成员；学院楼内部坐标不再作为学生配送点。校区判定顺序：名称 `XX校区` → 地址校区标识 → 就近校区主 POI 锚点 → 单校区；无法判定或跨校区混并标「校区待核对」，不自动计入。
- 非学历机构（老年大学/社区大学/成教/函授/考级/实习基地等）不计入学生需求，POI 搜索分类时一并排除；泛化无父校的「XX学院」不自动按独立大学计入，需人工指定归属。
- `audiencePotential` 学生按校区单元聚合需求；`allocateAudienceDestinations`/距离分布/配送利润/地图共用同一校区级代表点，地图不再展示学生学院成员点。主体编辑提供自动归属展示、手动大学/校区覆盖与「不计入学生需求」标记，以及「同校同校区归并建议」一键合并；计算层即使未手动合并也会自动去重。
- 主体新增可选 `affiliation`（旧数据兼容，无迁移）；学生归属、排除与合并的变化使证据指纹失效，需重新推导距离分布并确认后重新生成预测。
- 重新推导距离分布满足条件时自动确认模型并保存；不满足时提示阻塞原因（待计算路线数、POI 搜索未接受样本、规模缺失、代表点禁用）。需求主体搜索同时匹配成员 POI 名/地址并显示匹配成员；需求支撑明细按成员回退匹配校区配送点。
- 需求主体管理按搜索/筛选与选择/批量操作/归并建议/列表分区，统一输入框、下拉与按钮样式；保留同类型合并限制并在按钮旁显示禁用原因；提供全选当前筛选与取消全选；第 2 关配送覆盖分析默认展开。
- 自动保存遇 409 冲突停止自动重试并进入 conflict 状态，界面提供「加载最新版本」「以本页覆盖保存（取最新 updatedAt）」；同店标签页通过 BroadcastChannel 提醒。路线计算每 20 个目的地回调部分快照并自动保存，可复用 ready 路线续算，不因中途刷新全部重来。

## 离线迁移事务与恢复

- exchange 抛错不代表未交换。apply/rollback 在尝试交换前持久化父目录独立 journal（原子替换、文件与父目录 fsync），保存 root/staging/backup、sourceHash/targetHash、phase 和来源 manifest；不向 source 注入准备信息。
- 恢复以目录 hash 为准：root=target、staging=source 时收尾（apply 写 backup manifest 后 rename）；root=source、staging=target 时可重试；root=target、backup=source 且 staging 不存在时仅清 journal。其他状态中止并保留全部文件，禁止凭 phase 或异常盲删 staging。
- `--recover --dir DIR --stopped-confirm` 可幂等恢复 apply/rollback；apply 在检查 changed 前检测 journal。锁仅在 `kill(pid, 0)` 明确返回 ESRCH 后接管；活进程、权限不足、无效 PID 均拒绝，stale 接管串行化。
- removedFields 记录实际输入→输出中消失的路径，数组对象按 id 对齐；保留的材料 lossRate、活动 type 不计删除。
- reportsInvalidated 大于 0 即需执行事务，不能只按 changed 判断 noop；清空报告后再次 apply 才可无操作。

## merchant-takeout 编辑草稿与完成门禁

### 配送需求独立模型 v2

- 顶层仍 strict v5，非空 deliveryDemand 必须 modelVersion=2 与 subjects[]；每个 POI 恰属一个同类主体，代表点必须成员。归组保留全部地理路线事实；默认搜索不做语义归组或数量截断，明确门/楼栋/期后缀规范化同名且 ≤300m 仅建议，用户确认才合并。
- subject.scale 唯一真源：居民 households、学生/办公 people、商圈 class（禁止 exact）；basis=default/estimated/verified。null/0 exact 可保存，确认须正数。旧 destination.sizeMode/exactSize/sizeClass 暂留离线迁移档案，所有运行时消费者禁止读取；下一次独立模型迁移删除三字段和旧 size selection API。
- 历史非容量分配：同类启用主体全部合法 exact 同单位才使用数值，否则整类用相对 class=1/3/6、default/未采用 exact=3。容量模式使用上文统一需求口径，允许精确规模与显式假设混合。主体一次权重、代表路线距离，其他成员不重复计权；缺少定位主体不能放大其他类。
- active 统一要求代表点 enabled；草稿允许禁用代表，但仍有启用成员时禁止确认。POI 启用切换自动选启用成员为代表，代表下拉禁选禁用点；coverage/support/allocation 共用 active helper。编辑器权重排序使用当前选址原点。
- other 固定回退 2.5km 基础档，不读取已确认 mix；距离整数百分比使用最大余数法。PUT 按提交的主体/路线/客群重新确定推导验证 confirmed mix，一致即保留，错误返回400，不依赖保存快慢或磁盘旧主体。地图 childPois 按 name+coord 与顶层及其他 child 去重，静态列表复用同一结果。
- 合并保留首主体规模为待复核草稿，拆组重置规模，避免复制总人口；编辑即 analyzedAt=null、mix.confirmed=false。财务订单分布拒绝未确认模型，旧 demand 运行时 strict 拒绝；确认先 derive，ready 路线复用，也可离线重新推导。
- 覆盖统计是主体填写率、POI 路线率与 basis 分类，非统计置信度。第六关只拆现有月订单：客群/主体/集中度/>4km/缺资料/单校依赖；全 exact 同单位才展示订单/户或人/月，明确“所需订单强度，非渗透率”，不写 sales/annualForecast。
- 独立迁移 `npm run migrate:merchant-demand-v2 -- --check|--apply --dir DIR` 要求显式目录，apply 还需 --stopped-confirm；复用 lock/staging/hash/journal/backup/atomic exchange，处理 stores、snapshots.input，报告失效。旧每 POI→单主体，不猜归组，exact/class basis=estimated，default basis=default；保留路线/坐标/偏好/mix 数值，撤销确认并审计。旧 shoppers exact 无法无损表示为 class 时整批中止，要求离线明确档位。apply 需要 Linux renameat2，macOS 可 check；恢复回滚沿用原迁移命令。
- 独立命令显式使用 demand-v2 scope，仅接受 strict v5 旧 demand 的安全投影（增加 modelVersion/subjects、撤 analyzedAt/confirmed）；不调用 v1-v5 历史路线清空转换，目标路线不合法则整批拒绝、源字节不变。原 v1-v5 授权迁移规则保留。

- 完整 PUT 保留 strict 结构、有限数值范围、唯一性和引用校验；购物篮总占比可暂不为 100，菜单选项组/选项配方可为空、配方数量/selectCount 可为 0 草稿。通关与报告仍要求占比 100 和完整菜单，AI 菜单提案使用同一配方完成度校验（含重复物料拒绝）。
- 主体精确规模 null/0 是可保存的编辑态，分析确认须为正数。可关闭平台字段用 null，禁止 undefined 导致完整 PUT 缺字段。
- 离线迁移仅对已知缺失字段补默认，不对已存在的金额/数量/比例作 Number 强制转换或用默认覆盖坏值；明确 nullable 字段保留 null。未知结构和错误类型报错，半迁移 v5 同样执行此约束。
- 用户批准旧配送路线离线降级：ready 缺 v5 轨迹/来源、failed 信息不完整时改 pending，全部路线结果置 null，保留目的地/规模/偏好/distanceMix，不推测路径；完整合法 v5 路线保持不变。临时 idx 仅允许非负整数并移除，否则报错。所有目的地改动逐字段记入 manifest corrections（结构化 old/new，缺失/删除用 null），原始数据完整保留在 backup；check 只读。
- 单一配送费搜索引用只作距离计价建议，不把已配置距离阶梯改为固定计价；已有固定模式可更新费用。
- 满减门槛/减免及红包金额允许 0 草稿；`validateActivities` 统一完成/计算校验，满减须正数且减免不超过门槛、红包须正数、折扣须在 (0,1]、承担比例在 [0,1]。报告同时校验逐月活动覆盖。
- 空购物篮 items 可保存，第四关、报告与经营结算必须阻止；非空 items 仍由 schema 保证有效商品引用和正数量。固定/option 配方下拉禁用其他行已用物料，事件处理再防重复。
- 旧商品 ingredientCost/packagingCost/lossRate 先验证原始有限非负 number；全部为 0 才可移除，任一非零以路径及 `legacy product cost cannot be migrated losslessly` 整批中止，即使已有配方也不猜测成本对应关系。

## merchant-takeout 配送目的地与动画

- 流量决战结果仅展示订单/趋势/客群/需求支撑，利润、现金与回本统一经营结算；预算/增量成本作为参数保留。预测采用响应由宿主acceptForecast接入自动保存基准并立即更新store，旧版本保存响应不回退最新store；报告输入变化即时标过期，偏好异步响应依赖变化时拒绝旧建议。地图InfoWindow使用HTMLElement+textContent，不能传Text节点。

- 年度预测采用：v2依据指纹排除保存时间、店名与未选候选地址；有指纹的预测按依据而非updatedAt判断失效，实际写入仍使用最新读取版本CAS。生成/采用先flush宿主保存队列，同预测ID重复采用幂等，旧算法指纹须重新生成。按自然月保留手工活动与备注。推广单量向下取整。
- 月度客群：基础客群比例×自然月客群系数后归一化，仅调整既有月订单的分配，不二次折扣总单；需求支撑、配送利润与年度月度配送距离成本共用同一月度权重。已采用预测使用其客群快照，当前主体资料变化时显示旧预测拆解警示。AI不再输出与实际公式相冲突的计算事实，公式解释由程序生成。

- 客群潜力采用数值规模优先、缺失时显式类型假设：校区8000人/住宅500入住户/办公500人；每户2.5人，目标年龄比例0.95/0.3/0.6、品类月频次2.5/1.2/1.5、可服务比例0.7/0.9/0.8。全部是可修改的起始压力假设，非调查统计；计算人数×目标年龄比例×频次×可服务比例×距离衰减。只生成相对建议，不推总销量；商圈无客流口径时不伪造人数，需人工校正。名称明确同校区的附属点只计一次；不明确的跨院校关系不自动合并。独立敏感性范围不是置信区间，不把假设写回真实规模。
- 加载使用小橙色圆环与状态文字，不使用骨架；店铺标记26px图钉，名称悬停/点击展示。年度趋势刷新后保留已采用曲线，情景卡突出税后利润/现金回本，需求支撑默认收起，月固定成本明细默认展开。

- 规模检索必须按城市/街道/主体分期或校区消歧，引用来自实际抓取正文且含提取数字；候选不自动填值，无结果保持未知。规划户数不视为入住户数，总人口不等于年轻人口，年轻人须保留来源年龄口径；候选由用户核对来源后采用，不自动覆盖既有数据。批量只查所选缺资料主体并串行显示进度。
- 主体摘要常驻代表点真实骑行距离/时间，失败显示估算；成员路线/坐标、规模资料按需展开，列表每页20条。黄金选址地址/地图与场地成本/竞店区收起时展示摘要。确认按钮常驻：条件不足禁用，保存中显示状态，已确认重复点击只提示；成功通知在保存完成后出现，刷新恢复已确认数据，不因空的临时签名要求重复确认。

- 新容量预测不使用 POI×40、竞店×0.8 或 AI 自由销量校正；历史竞店模式仅兼容旧记录。同名同平台竞店去重，下限/件数/未知口径不充当精确月订单。截图确认提交后才新增/替换竞店，来源图与识别、确认记录保留。
- 历史竞店模式的获客水平 0.3/0.5/0.8 仅为旧记录的情景假设，不是容量模式默认份额，也不是行业统计。爬坡/季节/价格同样是待回测假设；产能未知不臆测，明确填写后总单量封顶，不另加复购重复计数。AI 解释经营证据，无联网时不把模型自报URL计为来源；资料完整度不等于预测准确率。
- 客群建议优先读取当前选址归组主体的相对档位与距离，不跨户/人数直接求和；未归组的校园楼栋不宣称独立高校人口。旧首批POI仅低可信线索，不再固定高校40/50%下限或品类+8。现有确认比例不自动改写。主体默认规模可直接模拟，批量相对调档只记估计，不覆盖已核实/数值规模。

- 住宅查询使用 `120300`（住宅区含小区/宿舍），办公仍为 `120200`；所有类 POI 全部保留，无总数上限。路线建议 100 个仅作耗时提示，不截断。配送地图移动端 420px、桌面 600px。
- PlaceSearch 沿用每页 50 条、串行请求起始间隔至少 600ms；已知 count 按 `ceil(count/50)` 查询，未知 count 到短页/no_data 停止。按 POI id（缺失时按数据特征）去重，重复页停止并报告 API 截断；已知 count 未拿齐的提前结束也报告不完整，不通过拆范围等方式绕过 API 硬限制。未知 count 的自然结束仅说明 API 已结束返回，不保证地理数据穷尽。
- 搜索完整性事实（各类「接口声明 count / 去重后获取数」、截断页码与原因、暂停原因）随 `deliveryDemand.poiSearch` 持久化。截断默认拦截确认模型；仅返回不足/重复页或历史完整性未知时，用户可明确「接受已返回 POI 作为样本」写入 `acceptedSampleAt` 后继续（规模→路线→确认），UI 与报告持续标注「非全量样本」。鉴权/配额/限流/超时等真实 API 错误与暂停不得通过接受样本放行；schema、服务端 PUT 与前端共同校验。重搜开始即落盘未完成状态并撤销接受，异常同样落盘，刷新不能复活旧接受。旧店铺无 `poiSearch` 字段视为「完整性未知」，不自动当作完整，未确认的历史草稿可明确接受为样本。
- 目的地份额计算不按展示精度舍入，仅校正浮点尾差；地图和利润共用此分配，正权重、正客群份额不因目的地多而归零。每条正占比路线一个动画点和一个可替换 timer，首次立即启动，零占比无动画；重复等待时间为 `30000 - 27000 * sqrt(share/maxShare)` 毫秒，以相对权重连续区分 3–30 秒频率，尊重 reduced-motion。

## UI 风格

**Neo-Brutalism 糖果色** — 后续所有 UI 开发均遵循此风格，组件库使用 shadcn/ui。多主题可切换（`data-theme` 作用域覆盖 token）。

### 视觉规范

| 元素 | 规范 |
|------|------|
| 背景 | 纯白 `#FFFFFF`，次背景 `--muted #F5F5F5` |
| 边框 | 界面统一 2px 纯黑实线 + 零模糊纯黑硬阴影（`Npx Npx 0 #000`）；聊天气泡/输入区保留 3px 签名重量 |
| 阴影分级 | 静态面 2px（`--shadow-1`）/ hover·浮空 4px（`--shadow-2`）/ 浮层 6px（`--shadow-3`） |
| 主色 | 电光黄 `#FFE135`（黑字），粉/蓝/紫/橙/深绿点缀 |
| 气泡 | 用户黑底白字 + 黄硬阴影（`bg-ink`）、AI 白底黑字（`bg-card`），3px 黑边 |
| 头像 | AI 黄底黑字、ME 粉底白字，2px 黑边 |
| 按钮 | 黑边硬阴影，hover 位移 + 阴影扩大，active 按压 |
| 圆角 | 直角（`--radius: 0`） |
| 字体 | Inter（正文）/ Plus Jakarta Sans（标题）/ JetBrains Mono（标签） |
| 加载 | 黄色旋转环 + 滑块进度条 |
| 禁用 | 渐变 / 模糊 / 毛玻璃 / 荧光亮绿 |

### 组件规则

- 店铺所有折叠指示统一为收起向右、展开向下的 Chevron，原生 details 保留键盘语义；同级面板使用一致边框、标题与间距。按钮、链接及折叠标题提供小手、hover 和可见焦点，禁用态不触发按压反馈；小屏操作区允许换行，尊重 reduced-motion。
- 基础组件用 shadcn/ui（Button、Input 等），不手写
- 主题样式通过 CSS 变量 + `data-theme` 作用域，经 `@theme inline` 映射成 Tailwind 类
- 所有 token 定义在 `globals.css` 的 `[data-theme="*"]` 块，无额外依赖
- **品牌锁排**：「开」字旋转贴纸（`components/ui/logo.tsx`）+ 「小盛开AI」wordmark；竖排 mark+wordmark 用于 splash 场景（聊天空态、登录页），横排用于侧栏——贴纸字与 wordmark 的字面重复是品牌签名，不改
- **登录页背景三层景深**：点阵网格底纹（radial-gradient 24px、前景色 14%、走 token）→ 出屏 soft 大色块（无边框无阴影，远景）→ 黑边旋转小贴纸（近景）；装饰元素 md 以下隐藏，登录页不透出会话时长等内部信息
- **设置页左菜单三分组**：模型（配置+模块选择）/ 服务 / 安全（密码+登出），菜单纯文字无图标；窄屏菜单变横向 chips 行；菜单状态点（模型=dirty、服务=有非 running）+ 保存按钮全局可见，跨栏不丢未保存态；新配置域=新菜单项或栏内新 section，不再整页堆叠

## 架构流程

```mermaid
flowchart TD
  subgraph ON["⚡ 在线请求 — POST /api/chat"]
    direction TB
    U["浏览器 useChat"]
    R1["① 提取 userQuery"]
    R2["② retrieve.ts<br/>智谱 embed → queryVec"]
    R3["③ vector-store.ts<br/>Chroma cosine Top-5（动态多表）"]
    R4["④ knowledgeContext<br/>注入 system prompt"]
    R5["⑤ getMCPClient<br/>stdio spawn node ../mcp/index.js"]
    R6["MCP 工具<br/>知识库/文件/多模态/skill 加载"]
    R7["⑥ streamText<br/>策略模式(deepseek/minimax/glm/qwen)"]
    R8["⑦ SSE 流式返回 + iframe 预览"]
    U -->|"POST {messages}"| R1
    R1 --> R2 --> R3 --> R4
    R1 --> R5 --> R6
    R4 --> R7
    R6 --> R7
    R7 --> R8 --> U
  end

  subgraph PROC["📦 进程拓扑"]
    direction TB
    A1["ai-chat (Next.js)"]
    A2["chromadb (standalone)<br/>:8000, data/chroma/"]
    A4["mcp (stdio)<br/>35 tools: skill/exec/search/file/chroma/media/diagram/xiaohongshu/document"]
    A5["searxng (python venv)<br/>:8080, baidu/sogou/bing"]
    A6["search-service (node)<br/>:8090, SearXNG + Firecrawl"]
    A1 -->|"instrumentation spawn"| A2
    A1 -->|"HTTP :8000"| A2
    A1 -->|"stdio spawn"| A4
    A4 -->|"HTTP :8090"| A6
    A6 -->|"HTTP :8080"| A5
  end
```

## 环境与外部依赖

### 运行时

| 依赖 | 要求 | 验证 |
|---|---|---|
| Node.js | ≥ 20 | `node --version` |
| Python | ≥ 3.10(仅 Chroma 需要) | `python3 --version` |
| uv | latest(安装 Chroma 用) | `uv --version` |

### 外部 API

| 服务 | URL | 用途 |
|---|---|---|
| 智谱 AI | `https://open.bigmodel.cn/api/paas/v4` | Embedding(`embedding-3`) |
| DeepSeek V4 Pro | `https://api.deepseek.com/v1` | 对话生成 |
| MiniMax | `https://api.minimaxi.com/v1` | 图片生成、图片理解、TTS/BGM |
| MiniMax-M3 | `https://api.minimaxi.com/v1/chat/completions` | 对话/图片理解（OpenAI 兼容） |
| 阿里 Qwen | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 对话（qwen3.8-max，已接入，额度待配置） |
| Firecrawl Cloud | `https://api.firecrawl.dev` | 网页正文抓取（scrape/map/crawl/parse，key 在 `.env`） |

### 本地依赖

| 路径 | 是否必须 | 用途 |
|---|---|---|
| `data/chroma/` | 运行时持久化 | Chroma 数据 |
| `packages/mcp/` | 必选 | MCP 服务器集合 |

### 工作流数据存储

执行记录与资产库分离（v0.11.8 起）：

| 路径 | 内容 |
|---|---|
| `data/workflows/tasks/<executionId>/` | 工作流执行记录（state.json + 产物） |
| `data/workflows/assets/characters/` | 角色参考图（图片 + 元信息，跨执行复用） |
| `data/workflows/assets/styles/` | 风格（纯文本，跨执行复用） |

决策：资产（参考图/风格）是跨执行持久数据，不能与执行记录混放（`listExecutions` 扫描目录会误判）；故执行记录下沉 `tasks/`、资产独立 `assets/`，统一收拢在 `data/workflows/` 命名空间下。资产库定位为**工作流级通用**（非某模板专属），comic 模板通过 `characterRef`/`styleId` 参数引用。

## API 约定

### POST /api/chat

**请求体**
```json
{
  "mode": "chat",
  "webSearch": false,
  "messages": [
    {
      "id": "msg_1",
      "role": "user",
      "parts": [{ "type": "text", "text": "记住 Java Stream 是惰性求值" }]
    }
  ]
}
```

**响应** — SSE 流式返回，由 `@ai-sdk/react` 的 `useChat` 自动解析。

**模式（mode）**：`chat`（纯对话，绿）/ `plan`（只读规划，橙）/ `build`（逐步执行，蓝；默认缺省为 chat，每对话独立记忆）。单一真相源在 `lib/modes.ts`：`MODE_INFO`（每模式的 label/canWrite/行为指令）注入 system prompt 头部（`当前模式: <label>` + 行为约束），让模型明确所处状态与能干什么；`READ_TOOLS` + `filterToolsByMode` 给 plan 用**只读白名单**（读文件/搜索/检索/加载技能/yapi，未知工具默认不放行，防止漏判），并剥离 build 才能用的写/生成/转换/导出工具（exec + 文件写 + 知识库写 + 笔记 + 图片/图表/音乐/视频生成 + 文档转换）；chat 额外经 `CHAT_DENY` 再剥 `loadSkill` + 整个小红书笔记能力（`generateXiaohongshuNote`/`checkXiaohongshuNoteProgress`），即「0 副作用」——可搜索/生成图片图表视频/只读知识，但不写、不执行、不加载技能、不产笔记，且**不注入** SKILL_LIST 与 RAG 知识块（纯对话）；`buildToolsSection(mode, hasTools, webSearch)` 按模式拼工具清单——写入/生成段仅 build 广告，plan 只广告只读调研段，chat 不广告 skill 与笔记。三者（实际工具集 / 广告清单 / 行为指令）严格对齐，杜绝模型调用本模式不存在的工具。plan 为真规划模式：只读调研（含技能/知识注入）→ 输出结构化计划（目标/步骤/涉及文件/风险/待确认项）交用户确认，不执行、不生成作品。

**build 逐步确认（工具审批）**：`markApprovalTools` 对只读白名单和已知进度查询以外的工具统一打 `needsApproval` 标记，未知工具默认审批。前端逐条展示工具名和完整入参（滚动查看），不合并审批卡；仅最新消息、build 模式且流结束时可审批。`useChat` 的 `sendAutomaticallyWhen` + `lastAssistantMessageIsCompleteWithApprovalResponses` 在审批后自动续跑；`toModelMessages` 保留调用/审批请求/批准或拒绝响应，已拒绝历史保留明确结果。服务端检查当前模式与工具可用性，模式变化不续执行待审批调用。只读调研可连续进行。每次工具调用单独审批，不提供整批自动授权；模型需在调用前说明意图和影响，exec/批量工具也应只包含当前确认范围。所有模式共用 `CONSTRAINT_RULE`：用户指定的技能/方法/交付物是硬约束，受限或失败应说明原因，不得擅自换路线。

**联网搜索（webSearch）**：输入框开关（默认关，每对话持久化到 `ConversationRecord.webSearch`）。`WEB_TOOLS` = `searchWeb` + Firecrawl 四件套（`scrapeWebPage`/`mapWebsite`/`crawlWebsite`/`parseDocument`）；关时 `filterWebTools` 剥离这 5 个工具且 `buildToolsSection` 不广告联网段（注入「联网搜索已关闭」提示），开时全量广告。

**搜索后端（search.json）**：设置页「搜索后端」卡，`data/settings/search.json`（`{provider: auto|deepseek|firecrawl}`，默认 auto=DeepSeek 优先→Firecrawl→SearXNG 兜底）。search service 每次请求 fresh-read，保存即生效。DeepSeek Search 用 `need_content=true` 内联正文、跳过二次 Firecrawl scrape；`scrapeWebPage` 主走 DeepSeek Fetch、失败兜底 Firecrawl。**边界**：DeepSeek 只有通用网页搜索，images/videos/wechat 分类、PDF(`parseDocument`)/`map`/`crawl` 仍固定走 Firecrawl/SearXNG。`/ready` 返回 `deepseekConfigured`/`firecrawlConfigured`/`searxngReady` 供选择器画状态点。

**小红书笔记（预览/持久化/下载）**：任务状态存 `data/xhs-tasks/<id>`（原 `os.tmpdir()`，重启即丢 → 改持久化；读侧保留 /tmp 回退）。聊天里的笔记预览：`markdown-components` 捕获 `/note/<id>`（含带 basePath/绝对地址/错端口）的 iframe → 改渲染 `NotePreviewCard`（同源 fetch，规避 iframe 的 basePath/端口问题，且修历史消息）；prompt 禁止模型手写 iframe。导出写 `data/exports/<id>`（每次重建、7 天清理），`exportXiaohongshuNote` 返回 `downloadUrl`（优先 `publicBase()` 绝对地址，便于复制到手机/浏览器）；`/api/exports/<id>` 用 `lib/zip.ts`（node:zlib 手写最小 zip，零依赖）打包流式下载。

**处理流程**
1. 提取最后一条用户消息 + mode + webSearch
2. chat 模式跳过 RAG，plan/build 用智谱 `embedding-3` 生成查询向量
3. Chroma cosine 检索 Top-5 知识片段（动态多表：shared + chat 全部 collection；仅 plan/build）
4. 注入 `knowledgeContext`（非 chat）+ `SKILL_LIST`（非 chat）到 system prompt
5. 启动/复用 1 个 MCP client（stdio spawn `node ../mcp/index.js`，33 tools），按 mode 过滤写/副作用工具，再按 webSearch 过滤联网工具
6. `streamText` 按策略模式路由（deepseek / minimax / glm / qwen，DeepSeek 经 classifyTask 分 pro/flash）
7. SSE 流式返回，图表/视频通过 iframe 预览

**第三方 API 接入分级**（判断是否要做「提前查可用性 + 禁用 + 说明」）：
1. **用户主动选择/触发**（搜索后端、图片/TTS 等模型能力）→ 必须做：查可用性、不可用则禁用 + 说明。模型类复用 `balance` 路由的状态点；非模型类用各自 `/ready` 配置位（如 `firecrawlConfigured`）。
2. **后台定时任务**（PushPlus 推送等）→ 只需配置校验 + 明确失败日志，不做 UI 禁用。
3. **抓取类数据源**（新浪/百度/抖音/eastmoney 等）→ 无 key/配额概念，失败靠 `isGarbageResult` 过滤 + 降级，不属「用不了」。

## 环境变量

API Key 统一在项目根目录 `.env` 配置：

```bash
DEEPSEEK_API_KEY=sk-xxx
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
DEEPSEEK_PRO_MODEL=deepseek-v4-pro
DEEPSEEK_FLASH_MODEL=deepseek-flash
GLM_API_KEY=xxx
GLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
GLM_EMBEDDING_MODEL=embedding-3
MINIMAX_API_KEY=xxx
MINIMAX_BASE_URL=https://api.minimaxi.com/v1
MINIMAX_IMAGE_MODEL=image-01
MINIMAX_CHAT_MODEL=MiniMax-M3
QWEN_API_KEY=xxx
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
QWEN_CHAT_MODEL=qwen3.8-max

# Chroma 多库名（默认值，可不配）
CHROMA_SHARED_DB=shared
CHROMA_CHAT_DB=chat
CHROMA_CODE_DB=code

# 登录鉴权（公网部署必需，见「登录鉴权决策」）
AUTH_PASSWORD=xxx            # 登录密码；未配置时生产全拒、dev 放行
AUTH_SECRET=xxx              # Cookie 签名密钥，openssl rand -hex 32
AUTH_SESSION_DAYS=30         # 会话有效期（天）
AUTH_MAX_FAILS=5             # 同 IP 连错锁定阈值（次）
AUTH_LOCK_SECS=600           # 锁定时长（秒）
```

`CHROMA_URL` 从 `config/network.json` 读（hosts.local + ports.chroma），`CHROMA_AUTO_START` 默认开启、无需配置。

## 网络配置

端口 / host 单一真相源，集中在 `config/network.json`（详见 config/README.md）。

```jsonc
{
  "hosts": {
    "local": "localhost",                 // 本机地址
    "public": "118.89.25.12"            // 公网地址（publicBase() 推导：IP→http://IP:prodProxy / 域名→https://；PUBLIC_BASE 覆盖）
  },
  "ports": {
    "aiChat": { "dev": 3000, "prodDirect": 4567, "prodProxy": 4321 },
    "chroma": 8000
  }
}
```

读取方式（三类消费者）：

| 消费者类型 | 方式 | 示例 |
|---|---|---|
| CJS | `require('../config/network.json')` | `proxy.cjs` |
| bash | `node -e "require('./config/network.json').X"` | `prod.sh` / `dev.sh` / `stop.sh` |
| ESM | `loadNetworkConfig()` | mcp 各模块、ai-chat 服务端 / scripts |

`loadNetworkConfig()` 定义在 `packages/shared/network.js`：从 `process.cwd()` 向上遍历找 `config/network.json`（最多 5 层），找到返回解析对象，找不到抛错（带 cwd 信息），调用方无需关心 cwd/项目根在哪。

明确不在 config 里：API key、LLM endpoint、`BASE_PATH`、Chroma DB 名。

## 日志规范

### 测试目录约定

统一包级`test/`、文件`*.test.js`或`*.test.ts`。任务专属测试放`packages/tasks/test/<任务名>/`，通用编排测试放`packages/tasks/test/`；职责子目录映射源码职责，源码目录不混放测试。tools保持现有包级test，ai-chat统一test命名。新增测试须接入包/根测试入口，不能仅单独运行后声称发布门禁已覆盖。涉及运行数据的测试先隔离临时目录，默认不发真实网站/SSH/系统通知。

### 统一约定

所有业务日志统一三条规则：**文件按时间正序追加（避免多写者互相覆盖，页面反转展示最新在前）**、**按本地日期轮转（`xxx-YYYY-MM-DD.log`）**、**保留 7 天自动清理**。由 `packages/shared/logger.js` 的 `createLogger` / `createDateLogger` 实现。升级前已有倒序文件保留原文，切换后的新日志追加到末尾。

诊断日志在调用边界记录事件/阶段、关联ID、状态码、耗时和错误类型/代码；禁止输出Cookie、密钥、登录token、完整请求正文、搜索词及URL查询参数。输入校验与404不等同系统故障；实际I/O错误、持久化损坏和业务降级需要有日志。高频健康检查仅记录状态变化，server-status失败按探针一分钟限频；预期不存在的可选文件、取消及清理路径不逐次刷错。服务端失败日志经现有app logger或services/tasks/workflows包装落盘；静态页面console仅浏览器可见，恢复提交另由服务端requestId与commandId关联。

实时日志可用 `tail -f`；日志页读取文件尾部后反转显示。

### 日志目录

| 目录 | 文件 | 写者 |
|---|---|---|
| `logs/app/` | `app-YYYY-MM-DD.log` | ai-chat（instrumentation）+ MCP |
| `logs/tasks/` | `tasks-YYYY-MM-DD.log` | scheduler + run-task.js + HTTP「立即执行」；每行携带任务名 |
| `logs/services/` | `services-YYYY-MM-DD.log` | search-service + searxng（经 log-wrap） |
| `logs/workflows/` | `workflows-YYYY-MM-DD.log` | 工作流引擎 + detached 输出包装；每行携带执行 ID |

日志页列文件时将 tasks/workflows 下非标准日文件原样移至各自 `archive/`，日常列表不递归展示；不推断历史日期、不合并、不删除。目标归档同名已存在时保留源文件，避免覆盖。归档不参与按日清理，可从服务器磁盘读取。

### 在线日志页

侧栏「日志」→ `(main)/logs`：左侧按分组（app/tasks/services/workflows/backup）列文件，右侧 tail 展示（`getLogColor` 按 `[ERR]/[INFO]/[WARN]` 着色，5s 自动刷新可关），顶部「下载」走附件流。后端 `/api/logs`：`?list=1` 列文件、`?group&file&tail=N`（≤2000）取行、`?group&file&download=1` 流式下载；分组+文件名白名单防路径穿越。原 right-panel 的临时「运行日志」块已移除。

### 子服务日志（log-wrap）

search-service / searxng 是独立进程，不 import 共享 logger。统一用 `scripts/log-wrap.js <item> -- <cmd>` 包装启动：spawn 子进程、逐行把 stdout→`LOG` / stderr→`ERR` 写进 `services-YYYY-MM-DD.log`，子进程退出即退出、SIGTERM 转发。dev.sh / prod.sh 里 SearXNG 与搜索服务都走它。

后台工作流复用同一包装器，设置 `LOG_GROUP=workflows`、item=执行 ID；独立 detached 包装进程持有 stdout/stderr 管道，按行解码、跨天切文件，记录启动错误、异常堆栈和非零退出，HTTP 请求进程结束不影响收集。

### 踩坑备忘

- `createDateLogger` 只返回 logger 方法、**不自动包装 `console.log`**，需手动包（scheduler / run-task.js / log-wrap 都手动包）。
- searxng 禁用默认引擎要用 **`inactive: true`** 而非 `disabled: true`——`load_engines()` 只跳过 `inactive`，`disabled` 引擎照样 import + init 产生报错噪音；`disabled` 仅在搜索阶段过滤引擎。

## 服务监控

### 贝壳房源分时采集约定（2026-12-22）

2026-12-23规则更新：全部25小区不限户型，URL不附户型码、本地只按小区ID和独立预算过滤；原三室/御景华庭二室规则废止，页面单一房源观察区块。规则变化当天旧progress按rulesKey归档，保留请求预算和已占窗口、清空当前结果重新建基线，不自动补跑。

- Mac运行身份必须与`data/beike-houses`属主一致：采集、恢复接收器在写入前校验；Cookie导出拒绝root。Cookie保持0600，不能放宽权限解决属主错误。使用普通登录用户导出及验收；EACCES/EPERM分类LOCAL_PERMISSION持久化暂停，不当作平台风控，不自动重试。浏览器工具的本地配置/工作目录也归登录用户，不能以root调用规避权限失败。

- 页面恢复：抽屉按钮需登录并确认人工处理，POST仅支持resume、同源校验；Mac每分钟经SSH接收，未执行指令10分钟过期，重复点击复用pending/running、完成后2分钟冷却。Mac离线显示等待，不假报恢复。接收器持久化执行意图，回执失败只补回执，不重复恢复；running结果未知不自动接管。恢复仅清暂停，后续正常窗口执行。首次使用须先部署服务器代码，再以Mac普通用户执行`bash packages/tasks/tasks/beike-houses/control/install.sh install`；卸载参数`uninstall`。现有HTTP站点传输风险仍在，指令通道不增加Mac公网入口；HTTPS接入应优先安排。此阶段不提供网页立即验证按钮。

- Cookie文件v2保留CDP完整属性，不按名称合并。`cookies.js`按目标HTTPS同源、host/domain、路径边界、过期筛选并按路径长度排序，保留合法同名项；适用分区Cookie拒绝猜测重放。旧对象/字符串格式拒绝，需重新导出。导出前校验并检查目标登录凭据，0600临时文件+fsync+原子替换；错误不覆盖旧文件，日志不包含值。导出/本地比对不访问贝壳、不解除暂停。手工Cookie请求头没有domain/path/expiry，不能用来还原完整jar。

快捷命令：`npm run beike:verify`默认验证金地·蘭悦；`npm run beike:verify -- 凤鸣湾`指定小区；暂停且已人工处理后用`npm run beike:verify -- --confirm-risk-resolved`。确认参数不写入npm脚本默认值。

- 手动单小区验证（Mac）：`node --env-file=.env packages/tasks/tasks/beike-houses/index.js --verify`默认金地·蘭悦，可在`--verify`后指定配置内名称或ID。不受工作日/时段限制，仍持锁、遵守30秒间隔、每日预算与Retry-After；单次最多1个实际HTTP请求（重定向不会追加请求），不自动重试或换通道。暂停时须明确加`--confirm-risk-resolved`，只授权本次验证，不解除全局暂停。成功结果写入当天进度并发布页面；失败保留原观察数据，另记verification时间/原因/请求数。恢复定时仍需单独`--resume`。验证不等于平台允许自动化访问。

- 浏览器暂停提醒：Chrome加载已解压扩展目录 `packages/tasks/tasks/daily-reminder-am/extension`；旧版本在chrome://extensions点重新加载，新版本需要批准本站host权限。扩展只读已发布dashboard，不抓贝壳、不恢复采集，每5分钟检查最新pause，通知成功才持久化去重。关闭金融学习任务同时清空本地/服务器cron和crons、enabled=false；扩展不再设置学习和复盘时钟。实际系统通知仍受Chrome/macOS权限及专注模式影响。

- 目标：工作日25个指定小区每日观察，次日看最近工作日对比和每日快照。仅Mac采集、服务器展示，禁止网页在服务器启动采集；账号解除限制不代表自动采集获平台许可，不保证降低频率即可避免限制。
- 工作日10:00–21:30每半小时最多2小区，22:00汇总；五个重点小区优先。总价默认≤99万，悦隽府/中天观樾诚品/宝龙世家≤75万，星尚≤105万；御景华庭仅三期/四五期南北区二室+。单日60次实际HTTP上限（含重定向）、最小间隔30秒，没有自动提速；时间/预算是本地保守约束，不是平台安全阈值。
- 限制/登录错误持久化全局暂停、人工恢复；网络或5xx后停止当前窗口，后续窗口每小区最多再试一次。没有被拦后换客户端、递归细分、整轮重试、补抓遗漏日期。页面生成/上传失败只重做发布。
- 小区满页或来源不完整保留旧数据且标真实日期，只对两日相同规则且均完整范围比较，消失标“未检出”。首轮新规则只建基线；旧快照保留。每日快照可部分完成，不能冒充全量最新。25小区单页不能完整覆盖时明确提示，不以绕开限制的方式补全。
- 安装：`bash packages/tasks/tasks/beike-houses/install-cron.sh install`（Mac UTC+8、普通用户）。检查原因后恢复：`node --env-file=.env packages/tasks/tasks/beike-houses/index.js --resume`（不触发抓取）。仅重新生成/上传：相同命令加`--publish-only`、不加`--resume`。正常手动触发仍受工作日窗口、每日预算和锁约束。


### 清单驱动（不扫进程）

- `packages/services/*/service.json` 是唯一真相源，一个目录可声明多个进程（`services` 数组）。
- 明确**不**扫描进程/端口反推服务定义，也不做 PID 级别进程树管理——清单自带 `start`/`stop` 命令与健康检查 URL，新增独立服务只需补清单。
- 仅管理 `packages/services/*`；AI 工作台、反向代理、Tailscale Funnel、定时任务、MCP 均不纳入。

### 控制语义

- **重启 = 停止 + 启动** 组合，清单只声明 `start`/`stop`，不额外维护 `restart` 字段。
- 停止对 `pkill` 无匹配进程（exit 1）容忍（`allowFail`），保证对已停止服务执行 stop/restart 不报错。
- 启动 detached + 监听 `spawn` 事件 resolve（而非同步 resolve），确保命令 ENOENT/EACCES 等启动失败能上抛、不被吞掉。

### 状态模型

- `running`（健康检查通过）/ `starting`（启动中，60s 超时回退）/ `stopped` / `unknown`（无健康检查）。
- 不做 PID/进程树探测，故不区分「进程存在但不健康」与「进程已停止」。

### 安全边界

- `action` 白名单（start/restart/stop）；`id` 仅用于查仓库内清单；spawn 参数来自 `service.json`，不含请求输入，无命令注入路径。
- 沿用设置页现状，无额外鉴权。

### 日志策略

- 动作触发/完成、命令失败、清单解析失败经 `console.log/error` 写 `logs/app/`（复用 instrumentation 的 `createLogger` 包装）。
- 健康检查与 5s 轮询是正常状态，不打日志（避免刷屏）。

## 图片生成经验

### OSS 签名 URL 规则

MiniMax 返回的图片链接包含三个绑定校验的参数：

| 参数 | 说明 |
|------|------|
| `Expires` | OSS 签名的过期时间（Unix 时间戳） |
| `OSSAccessKeyId` | 访问密钥 ID |
| `Signature` | 基于 Expires 等参数计算出的签名 |

**关键原则：URL 中任何一个字符都不能修改，必须原样透传。** 修改任意参数（如 Expires）会导致签名不匹配，OSS 返回 `SignatureDoesNotMatch`。

### 防护措施

- system prompt 已明确规则：URL 必须原样输出，不得修改
- `generateImage` 工具描述已强调"必须原样使用不得修改任何字符"
- 遇到 `SignatureDoesNotMatch` 错误，重新生成比尝试修复链接更高效

### 火山引擎 Seedream 图片模型

- 新增 provider `volcengine`（Doubao Seedream 5.0 flash，旧 lite 已下线），仅图片生成（`IMAGE_GENERATORS`）。
- 密钥/baseURL/model 放 `.env`（`VOLCENGINE_*`），`env.ts`+`init.ts` 注册，启动时 `initSettings` 种子进 `data/settings/providers.json`（真源仍为 providers.json，env 兜底）。
- baseURL 用 `/api/plan/v3`（plan key 端点），文档示例为 `/api/v3`，可在设置页改。

### 漫画文字渲染决策（AI 画气泡，非程序叠加）

- 生图模型画中文易乱码、气泡归属易错；曾尝试「图文分离 + puppeteer 程序化气泡叠加」（中文无乱码、归属正确），但叠加气泡与画面脱节、观感差，**已回退**。
- 最终决策：气泡框+中文仍由生图模型直接画，靠提示词减轻问题：对白≤3 短句（数组）、单句正文≤12 字硬校验、内部保留「说话人: 台词」供 cast 定位但气泡只画纯台词、每句对白明确映射说话人及尾巴接触方向、画面干净无黑点。**接受少量错字**为模型固有代价（程序化叠字/填字两版均因视觉割裂被用户否决，不再尝试）。
- 微调（tweak）为**指定单页**：两种模式——「AI 微调」（底图=当前页编辑语义，只提交本次反馈）与「直接替换图片」（上传/粘贴 1 张图直接覆盖该页，不调 AI；替换递增 `tweakCount` 复用 `?v=` 缓存破坏刷新）。

### 漫画场景连续性决策（sceneId + 场景锚点）

- 问题：逐页独立生图导致同一连续对话每页场景重设计（背景/道具/机位漂移）。
- 决策：分镜每页输出 `sceneId`+`scenePrompt`（同 id 逐字一致的固定场景描述），`validateStoryboard` 硬校验；生图 prompt 带场景ID+固定描述；每个 `sceneId` 先生成并持久化一张**无文字、无气泡的独立场景锚点**，该场景全部正式页共同引用，避免首张成品页的气泡方向污染后续页；锚点失败回退角色参考图。
- 锚点人物使用无明显情绪的基础脸和静止姿态，正式页必须按本页分镜重绘脸部、姿态和情绪；构图固定为背景最低、人物居中、气泡与文字最高，背景道具不得穿过人物或气泡。分镜读取所选画风，无肢体角色只使用身体倾斜、距离、视线、嘴型、动作线和情绪符号，不描述手脚动作。
- 锚点文件名按完整锚点 prompt 哈希，`scenePrompt`、画风或锚点规则变化时自动生成新版，避免误复用陈旧锚点。
- 正式页参考图为 `[场景锚点, 原始角色参考图]` 双参考图：锚点锁构图/站位/背景，原始参考图锁人物造型，避免「参考图→锚点→正式页」两跳逐层漂移；provider 支持数组则透传（Seedream），否则取首张（minimax/qwen 防呆）。锚点与正式页 prompt 均强制人物造型复用参考图设计、人物高度占画面 50%-70%、画风文字与参考图冲突时以参考图为准。强制「重新生成」（retryForce）时锚点不复用、同步重建，保证重试能修正坏锚点。
- 人工修正窗口：分镜完成、生图未开始（generate-pages pending）时，执行详情页展示场景分组面板（中文场景名），可「并入上一场景」/「从此页新场景」；生图后不再展示（改了也不影响已生成图）。
- 取舍：成品页作锚点会传播错误并锁住已有气泡方向，逐页串联还会持续累积坏页；故使用独立干净锚点，不让任何正式页回写为锚点。锚点假设 provider 跟参考图（Seedream 验证可用，minimax image-01 不跟参考图且偶发空白，不适用）。
- 重试语义：用户主动点已完成步骤的「重新生成」会传 `force=true`，漫画正式页会重新生成并在单页成功后覆盖旧图；失败/警告步骤的「继续/重试」不传 force，继续复用已有成功页、只补缺失页，避免网络超时造成画廊空洞。

### 网络超时防护决策（withTimeout 硬超时）

- 问题：volcengine 同步生图请求偶发挂起，`AbortController` abort 后底层 fetch 未 settle，`await` 永久 pending，整个逐页 for 循环停住（实测 19 页任务卡在第 13 页 22 分钟）。
- 决策：新增 `shared/utils.js` 的 `withTimeout(promise, ms, label)`（`Promise.race` + `setTimeout`，finally 清 timer），**不依赖底层 fetch 是否响应 abort**，上层一定在超时后继续。所有外部网络调用统一加：volcengine 图片生成 120s、minimax 文本 180s（原本完全无超时）、图片/锚点下载 120s、质检/微调读图 60s、`callLLM` 分发层 300s（兜底 deepseek/glm 无超时 provider）。
- 取舍：Promise.race 只让上层放弃，底层挂起的 fetch 仍占 socket（由 undici 自身超时或 GC 回收），偶发可接受；超时后单页走既有 catch 标记 error 继续下一页，不再阻塞整批。

### 漫画自动质检 + 旁白决策

- **自动质检**：有对白页生成后调 vision（MiniMax-M3）读图校验「气泡文字与台词一致 + 尾巴指向正确说话人」，不通过则把问题反馈拼进 prompt 重试一次（不重检防循环）；质检自身失败降级通过、无对白页跳过，保证不阻断生图主流程。仅做最关键的文字正确性校验，不做全量构图质检。
- **旁白 narration**：分镜 schema 加可选 `narration`（≤30 字、只陈述不抒情不讲道理），生图 prompt 画成顶部灰底方框，锚点图明确禁止旁白框；无对白转场页用它代替空对话。

## 户型改造：四视图交付（v0.11.49）

- **交付形态**：保留原户型 + 每套改造方案都产出四视图——原始建筑图（干净矢量+尺寸标注）、平面布置图（2D 线稿全屋家具俯视图元）、效果图（人视点渲染）、俯视平面图（鸟瞰 3D 渲染）。generate 一步全出，原户型只出前两视图（现状布置），渲染类只出改造方案。
- **家具确定性**：LLM 输出 `furniture:[{roomId|nr, items:[{type,rel}]}]`，`resolveFurniture` 把 rel 相对框解析到空间 bbox 内像素（复用 newRooms 思路），家具类型是封闭词表（render-arch.js GLYPHS 与 prompt 共用）。
- **鸟瞰图生图**：俯视平面图以平面布置图 SVG 栅格化 PNG 作 `image_url` 图生图参考，锁空间布局与家具位置（纯文本鸟瞰易跑偏）；效果图纯文本 prompt 示意性质。
- **装修风格**：参数 `style`（11 种）只影响渲染 prompt（`STYLE_PROMPTS` 材质/色系/氛围描述），不改方案结构；缺省现代简约。
- **失败降级**：渲染图幂等复用（存在即跳过，`retryForce` 重跑）、单张失败写 error 字段不废方案；execution 页 `FloorplanGallery` 占位展示失败项。
- **多视角效果图**：人视点效果图纯文本 prompt（与俯视布局是不同投影，强塞俯视参考反而干扰），按房间类型自动选 3 视角（客餐厅/主卧/厨卫），每视角 prompt 带该空间家具清单 + 风格 + 面积。
- **鸟瞰去文字参考**：图生图参考用 `noLabels` 版布置图（去房间名/面积/家具文字），配 `layoutDescription` 文本布局锚定；AI 图片模型对「精确 3D 顶视户型」训练不足，图生图只能近似，若要 100% 贴合需确定性 SVG 渲染库（酷家乐式，未做）。

## 户型改造：确定性 3D 查看器（v0.11.69）

- **真源不变**：`structure.json` / `plans.json` 仍是唯一真源，3D 是只读派生视图。生成阶段 `scene-3d.js` 确定性派生 `scene-original.json` / `scene-pN.json`（拆墙剔除 / 新墙入列 / 门窗保关联 / 家具 bbox / 比例尺），前端不再自行猜测户型。
- **复用而非抽取**：`three` 已在 @app/tools 使用，直接在 `ai-chat` 声明复用；不抽取 merchant 游戏引擎（其 A*/NPC/订单状态机与户型查看器无关，强抽只会引入耦合）。
- **确定性渲染**：俯视轴测 + 正交相机，墙体按开口区间切段（门窗不贴图覆盖）、窗额外生成窗台下墙 + 玻璃薄片、程序化低多边形家具严格落 bbox、11 种装修风格只改配色。结构准确优先，轻量材质负责视觉质量。
- **共用镜头**：原户型与所有方案同一坐标系 / 场景边界 / 相机状态，切换只换模型根节点，不跳镜头。
- **降级兜底**：WebGL 初始化失败 / context lost / 场景 JSON 缺失 → 自动切 2D 平面图；移动端降像素比、关阴影、简材质；历史执行无 scene 文件仍显示 2D，重跑 generate 自然获得 3D。
- **刻意不做**：家具拖拽、墙体编辑、第一人称漫游、采光 / 碰撞分析、外部 GLTF 模型库、通用 3D 引擎抽取——出现第三个真正同构的 3D 场景再议。

## 户型改造：全屏设计工作室与产物收敛（v0.11.100）

- **独立全屏路由**：`/workflow/execution/:id/design` 放在 `(main)` 组外，只继承根布局，`h-dvh` 铺满——解决 3D 嵌在执行页滚动容器里「太小、不像工具」的根因。generate 首次完成后自动跳转一次，执行页保留入口。
- **交互即时刷新**：Three.js 按需渲染路径必须保证每次拖拽/滚轮/双指缩放后立即 `render()`（此前漏调导致画面不刷新）。
- **删除 MD 派生产物**：`structure.md` / `plan-pN.md` 无聊天、导出或模型消费者，纯展示下载链接，删除 `render-md.js` 与页面入口。
- **删除死产物**：`structure-arch.svg`、`plan-pN.svg`（v12 后无 UI 消费）、`quality.json`（无人读取的落盘残留）；`birdview-pN-ref.svg` 仅作图生图参考临时使用；补 `scene-*.json` 到清理正则。
- **generate 输出收敛**：只返回 `{ layoutOriginal, sceneOriginal, renderings, output }`，`state.json` 不再承载 `pages/mdFiles/architecture` 死字段。
- **后续路线**：统一 `FloorModel`（房间 polygon、毫米坐标、人工标定比例尺、unknown 墙默认不可拆、三档方案），同源驱动 2D/3D/校验——本次先落地展示形态与清理，模型统一按里程碑渐进。

## 户型改造：设计知识库与围合真源（v0.11.43）

- **知识库 v2**（`rules.json` 五段）：知识来源 = 知乎《12套无客厅改造》《卫生间一改二》+ 百度双卫案例 +  curated 设计规范；patterns 带 when/how/limits 供 LLM 组合引用，constructionNotes 承载施工约束（异层排水、抬地找坡、套管洞、防水、配重墙、燃气）。后续看到好文章直接加条目，不动代码。
- **newRooms 为隔断真源**：LLM 只负责放房间（room+rel），未围合边由 `synthesizeEnclosure` 确定性补新墙——把"画墙"从 LLM 的不稳定输出移到代码，悬空舱/缺口墙根除；围合与拆墙孤儿化仍作硬校验兜底。
- **老识别防呆**：structure 无 `source` 字段 = pre-CV vision 产物，确认面板黄条提示重跑 parse，避免在假墙结构上确认。

## 户型改造：CV 几何 + 符号锚点 + MD 派生视图（v0.11.40）

- **几何换源**：黑墙户型图的墙段由 CV 像素确定性提取（`extract-walls.js`），vision 只负责语义（房间/尺寸标注/湿区/邻接）。根因：vision 像素坐标不可靠（实测干净中介图 7 墙 vs 真实 ~20、承重误判 86%），事后吸附救不回。非黑墙图（墨量越界/墙段过少）自动回退 vision 墙路径。
- **符号锚点**：`generate` 的 LLM 不再输出像素坐标，改输出 `{wall,t}` / `{room,edge,t}` 锚点与 `{room,rel}` 相对框，`anchors.js` 确定性解析为像素（validate/render 共用）。旧像素格式仍兼容（plans schemaVersion=2，v1 直传渲染）。
- **MD 派生视图**：`structure.md` / `plan-pN.md`（ASCII 户型画 + 表格）为只读产物，真源仍是 JSON；与叠原图 SVG 双渲染并存，后续择优；execution 页经 step output 的 `mdFiles` 暴露链接。
- **比例尺兜底**：图无尺寸标注时可选参数 `areaM2` 按外围 extent 估算 mm/px，面积校验复活；quality 注明比例尺来源。

## 聊天图片附件：内联描述与降级

- **描述内联而非 system 注入**：纯文本 provider 的图片由 vision 逐图描述后**原位替换消息中的占位符**（`[图片:x]` / 裸 URL / file part），不再整块塞 system prompt。根因：system 注入的"图1/图2…"整块描述靠模型自行与占位符对齐，长历史/多相似图时绑定失败导致拒答（2026-09-29 实测）。
- **逐图并行单调用**：描述与占位符 1:1 绑定；同图多占位符去重复用；跨图对比交由 chat 模型基于多份内联描述完成。
- **缺失一律降级注记**（`[图片已失效或无法读取，内容缺失]`）：本地文件缺失/超限、远程下载失败、vision 调用失败均不抛错——上传文件可能被运维清理/迁移丢失，硬抛错会令整条对话永久 500。`missingFileStrategy` 默认 `ignore` 同义覆盖 direct 分支。
- 历史深度语义不变：深度外消息仍 strip 成 `[图片]` 不描述。

## 短视频工作流：分镜确认 + 质量门（v0.11.60）

- **方法论来源**：video-generation 升级借鉴 vibe-knowledge-video（抖音 Vibe知识大赏逆向工程仓）的叙事方法论文档（结构圣经/讲解设计/文案规范/逐拍骨架），改写为竖屏 + TTS 口语形态存 `narrative-rules/`；分阶段注入 prompt——storyboard 阶段只喂叙事规则（不塞排版规则省 token），script 阶段喂分镜表 + 设计规则 + 演法对照。
- **两阶段生成 + 人工确认**：先 storyboard（叙事骨架+旁白句+呈现动作，廉价）停靠 `awaiting_input` 人工确认/带反馈重生成，确认后 script 按分镜逐拍执行（narration 原句、durationSec 硬绑定）——渲染前纠偏，比渲完再 tweak 省整轮渲染。确认动作 `storyboard-confirm`（rearm 模式，与 person-research select/continue 同构）。
- **质量门是增益不是门禁**：quality-check 步骤 ffmpeg 16 帧拼图 + vision LLM（selection.vision）按毛病对照表出 issues；vision 失败/未配置一律降级（拼图照出、issues 空、步骤照常 completed）——不卡交付。修复走**人工确认闭环**：issues 预填进既有 tweak 反馈框（复用 tweak-auto 编排，不新造自动循环，零失控风险）。
- **兼容**：旧执行 retry script 时 `{storyboard.storyboard}` 解析为空 → prompt-builder 降级为无分镜自由生成（旧路径不变）；tweak resetSteps 按 step.id 匹配 template step（索引对齐在模板加步骤后会错位）并排除 storyboard（微调只动 script 层，分镜骨架保持已确认状态）。
- **音画对位公式**：`durationSec = max(2, ceil(字数/4.5) + 0.5)`——分镜表与场景 data-duration 两头对齐 TTS 语速，缓解 LLM 自报时长与实际配音漂移（逐场景 TTS 对齐是 tech-video 的解法，本次不引入）。
- **看图改图双层**（v0.11.61）：16 帧小格拼图（总览）+ beats 关键拍 5 张原尺寸静帧（细节）+ vision 问题帧自动补抽——小格看不清字号/重叠类细节，原尺寸层给人眼；对照 vibe 原片实践（sheet + `--stills`）。
- **数字纪律的结构化载体**（v0.11.61）：分镜表 `note` 字段（数字出处或"示意"标注）+ `thesis`/`instrument`——LLM 没把握的数字在 note 里标"须核验"，确认面板人眼把关；不接联网核实（workflows 子进程接 search 另立项）。
- **warning = 停靠人工重试，不级联**（v0.11.62）：引擎 auto 遇步骤 warning/failed 即停；`next` 遇上游「warning 且无 output」拒绝推进（warning-with-output = 部分成功例外可放行）。根因：script 超时后 auto 曾用空变量跑完 render/quality-check 出垃圾输出。**LLM 超时 420s 统一**（minimax/qwen chat 内层 + shared 外层）：16-20 拍 script 单次 16k+ token，provider 吞吐波动 3.5 倍，180s 只在快时够用；孤儿阈值随之 30→45min。升级路径：若 420s 仍频发超时，上分批生成（storyboard beats 天然分批，单批 4-5k token）。
- **script 分批生成**（v0.11.63）：有分镜走 frame + 4 拍/批；无分镜保留单发。动因：16-20 拍 = 16k+ token 输出，单发贴截断线且长连接被网关掐（fetch failed @301s 实测）——"把调用变小"是根因解。批次缓存 + retryForce 语义对齐 render.js 的 clip 缓存惯例；tweak/switch-version 替换 script 输出必须清缓存（防旧批产物回灌）。json_object 模式要求顶层对象：批输出约定 `{"scenes":[...]}`。
- **模板恢复可用**：`available` 翻 true（此前实验态灰卡）。

## 知识视频：vibe-video 架构（v0.11.64，替换 video-generation/tech-video）

- **废弃卡片风 GSAP 路线的根因**：LLM 生成「GSAP timeline + 私有引擎 API + HyperFrames seek」三方耦合代码，每个幻觉 API/时序错误都是黑屏级故障（实测：幻觉 `getClipStartTime` → 时间线中断 → 15/16 帧纯黑）。render(t) 纯时间函数契约无状态无时序坑，被 vibe-knowledge-video 实测验证 LLM 能写好。
- **骨架填充而非从零生成**：skeleton.html 内置五区布局/双语字幕系统/标题卡/母题库/缓动/固定种子——LLM 只填数据表（确定性组装，零 LLM）+ 每章一个场景函数（分批生成、缓存按主题×画幅隔离）；场景契约 lint 禁非确定性 API/硬编码色与画幅；**冒烟校验**（加载页面跑采样时刻）让坏代码活不到 30 分钟渲染。
- **渲染 = 逐帧 seek + ffmpeg 管道**：puppeteer `__RENDER_MODE__` + `render(t)` 逐帧截图 → ffmpeg stdin 直写 MP4（无 PNG 序列，1.6G VPS 友好）；Mac 实测 18 帧/s，服务器预估 12-40 分钟/条——`/next` 超时 3600s、孤儿阈值 90min 配套。
- **主题/画幅是骨架参数**：vibe 深空金 / 糖糖 Neo-Brutalism（本项目 UI 移植）×横竖屏，创建时选择；场景函数强制用 `T.*`/`W/H/SC`，主题一致性由骨架锁死。`--disable-gpu` 会让糖果主题页 networkidle0 挂死（实测），已从 launch 参数移除。
- **内容质量 = 方法论 + 字幕系统内置**：分镜表走 narrative-rules（结构纪律/讲解设计/双语字幕文体/逐拍骨架），双语字幕/停留节奏由骨架 drawOverlay 确定性渲染——用户验证过的方式锁死，不依赖 LLM 发挥。美术上限靠看图改图循环迭代（v1 已收敛 high 6→2，余「主体太小」为已知 LLM 天花板）。
- **v1 明确不做**：TTS（字幕形态）、BGM（服务器音乐 API 不可用；后续可 Node 合成）、tweak 微调（后续按反馈重生成 html 步骤即可部分替代）。
- 旧执行记录（video-generation/tech-video 模板已删）只读保留，不可重跑（loadTemplate 会 404）。

## 已知问题

| # | 问题 | 影响 | 解决方案 |
|---|---|---|---|
| 1 | Chroma Python 包需 `uv tool install` | 一次性配置 | 已在快速开始文档化 |
| 2 | Chroma v3 where 不支持 `$exists` | 软删改用 `deleted` 字段 + `$ne: true` | 已处理 |
| 3 | Chroma 启动需 Python 进程 | 多了 ~50MB 内存 | standalone server 比 embedded 更稳 |
| 4 | `next/font/google` 构建时下载字体被墙 | 国内构建超时 | 改用本地 `@fontsource` 字体，移除 `Geist` 导入 |
| 5 | `getOrCreateCollection` 误创建大量空 collection | 管理面板有大量垃圾表 | 已清理，后续 `getCollectionSafe` 不自动创建 |

## 登录鉴权决策

- **单密码，无用户名/用户表**：单人应用，账户体系是负资产。登录页只有密码框。
- **无默认密码**：公网部署下默认密码等于没锁。`AUTH_PASSWORD` 未配置时生产 fail-closed（全拒 + 明确报错），dev 放行不打扰本地开发。
- **不用 next-auth / session store**：HMAC 签名过期 token（`过期时间.密码指纹.签名`），无服务端状态；密码指纹掺入 token → 改密即踢掉所有旧会话（含丢失设备），这是无状态方案里最便宜的吊销手段。
- **改密写 `data/auth.json`（hash），`.env` 只作初始兜底**：改密不碰 .env、不重启服务；auth.json 被 gitignore 的 `data/` 覆盖。
- **不加 getCurrentTime 类鉴权旁路工具**；防爆破用进程内存计数（重启清零）——单机个人应用，多进程共享锁定属过度设计。
- **CSP 不加**：与 Next 内联脚本冲突，维护成本高收益低；nosniff/DENY/Referrer-Policy/HSTS 已加。
- **2FA/多用户/WAF**：YAGNI，需求出现再议。

## 生产部署

聊天工具历史：消息转换按 step-start 保留每步 assistant/tool 往返；只有末条 assistant 的最后步骤审批响应可续执行。历史已批准而无执行结果的操作仅标记“执行结果未知”，不自动重放、不伪造成功，避免污染后续普通聊天或图片请求。

连续执行授权：审批卡“允许后续所有操作”同时批准当前待审批项，并为当前页面/对话的 build 请求传 `allowAllOperations: true`；后端不再附加审批要求，提示词明确该授权。输入区可撤销；刷新、切换对话或模式即失效，不持久化，不改变 plan 工具权限。

执行确认入口统一为系统审批卡：需求明确时，模型说明操作与影响后直接提出工具调用，不额外索取文字执行确认；提出调用不等于执行完成。需求澄清、变更交付物或扩大范围仍先询问，连续授权有效时不逐次询问。

聊天审批停靠：输入区常驻显示待审批数量及“尚未执行”，未处理完禁止发送新消息；API 对上一轮仍待审批的新消息返回 409。历史待审批只向模型传递未执行说明，不构造悬空调用。短跟进路由结合最近三条用户消息。

**文档同步**：AI 的 build 提示要求部署前核对结构/职责/依赖对应 `ARCHITECTURE.md`、设计/规范对应 `DESIGN.md`、功能/修复对应 `CHANGELOG.md`、使用/配置对应 README；缺失先逐项请求更新确认，再请求部署审批。`deploy.sh` 在服务器版本读取后、拉取部署前输出同步提醒和服务器 revision 到本地 HEAD 的 Markdown 变更列表；仅提醒，不以文件名自动判断语义或阻断发布，`deploy:smoke` 不进入此流程。

**上线前置**：根 `.env` 必须配置 `AUTH_PASSWORD`（强密码——chat 背后是 exec 工具，密码即服务器）与 `AUTH_SECRET`（`openssl rand -hex 32`），否则生产环境全拒（fail-closed）。

**发版 = `npm run deploy`（= `scripts/deploy.sh`，Mac 侧，永远 master；`npm run deploy:smoke` 单跑冒烟）**：push（非致命）→ 服务器脏检查/分支=master 校验 → `timeout 90 git pull --ff-only origin master`，失败自动切 git bundle 兜底（CN 网络 github 抽风免疫）→ 分离启动 prod.sh → 轮询 `/tmp/prod-last-status`（prod.sh EXIT trap 写退出码+ts）≤25min → Mac 公网冒烟五连（超时也冒烟兜底判断）。并发锁防双开。**回滚 = Mac `git revert <sha>` 后重跑 deploy.sh**（服务器永远 ff 前进，无强 reset）。无新提交时直接重跑 prod.sh。

**发布成功标准**：隔离构建且限时，失败保留旧服务；新版启动失败恢复上一构建。发布状态缺失、退出非零或运行 revision 不符都失败，旧版本冒烟成功不能替代新版本验证。具体构建目录及版本接口见 `ARCHITECTURE.md`。

**小内存机预构建兜底**：服务器构建中断时可在同一提交的本地干净工作区执行 `BUILD_DIR=.next-prod-staging npm run build`，将产物同步到服务器同名目录，写入该提交完整 SHA 到目录内 `REVISION`，再于服务器仓库根执行 `PREBUILT_RELEASE=1 PROXY_BIND=0.0.0.0 bash scripts/prod.sh`。此入口只跳过 build，仍执行备份、test/typecheck、产物 revision 校验、切换和启动自检；完成后运行 `npm run deploy:smoke` 并核对公网 `/ai/api/version`。预构建目录名必须一致（Next 产物包含构建目录引用），原生运行依赖仍使用服务器安装版本；同步前保留未完成产物，确认没有发布进程后才清理遗留发布锁。2026-12-22 已按此路径恢复发布；内核日志记录构建期间 soft lockup，随后服务器重启，尚不能认定为 OOM。

**SearXNG 内部请求约定**：仅回环监听，搜索适配器与服务面板 `/healthz` 检查固定发送 `X-Real-IP: 127.0.0.1`，不转发用户 IP。SearXNG 自带代理中间件即使 `server.limiter: false` 仍检查该头，缺头日志本身不表示搜索失败；HTTP 成功和有效结果数量需分别核验。

**机器相关配置全在 `.env`（gitignored）**：`DEPLOY_TARGET=root@<ip>`（换服务器改这一行）、`DEPLOY_PATH`、可选 `PUBLIC_PORT/PUBLIC_BASE`；`network.json` 只留架构性端口/hosts.local，per-server 差异零 git diff。

```bash
npm run prod   # 体检 → 门禁(test/typecheck/build) → stop → start → 打印公网地址 → 启动后自检
npm run stop   # 停止全部服务（无 lsof 环境自动退化 pkill）
npm run log    # 查看实时日志
```

**prod.sh 前置体检**（新机/更新通用）：node≥22（puppeteer engines）、.env 存在且 AUTH_* 齐（硬失败给可执行提示）、占位密码警告、node_modules 缺失自动 `npm install`、ffmpeg/pandoc/xz/chrome 缺失软警告。**门禁先于 stop**：更新失败时旧版本继续服务，不人为停站。

**依赖自动安装分级**：只自动装免 sudo、自包含的——Chrome 走 `npx puppeteer browsers install chrome`；ffmpeg/pandoc 仅 linux-x64 自动下载静态二进制进 `data/bin/`（gitignored，prod.sh 注入 PATH，子服务自动可见，钉死下载 URL 防漂移）；需系统包管理器的一律警告+给命令（mac 走 brew）。下载失败不拦部署，功能用时才报错。

**公网访问**：云服务器直连（`PROXY_BIND=0.0.0.0 npm run prod` 放开 proxy 单口，4567/8080/8090/8000 恒回环），裸 IP 仅 HTTP——Cookie Secure 按 `x-forwarded-proto/protocol` 自动降级；明文风险与 XFF 伪造锁定绕过为已知接受项，补 TLS 用 Caddy(域名)/Cloudflare Tunnel，代码零改动。**本机不再自动开 tailscale funnel**：`tailscale funnel` 在公司网会触发 tailscaled 重配路由/DNS，导致整机断网。

服务端口：

| 服务 | 本地端口 | 公网地址 |
|------|---------|---------|
| AI 工作台 | 4567（仅回环） | `http://118.89.25.12:4321/ai/`（需登录） |
| 博客 | 4321（生产 PROXY_BIND 对外） | `http://118.89.25.12:4321`（公开） |
| ChromaDB | 8000 | 仅本地 |

端口 / host 集中在 `config/network.json`，改这里全局同步。

- 日志文件：见「日志规范」小节（`logs/{app,tasks,services,workflows}/` 按日轮转、倒序）
- 博客静态文件：`site/`，由 `proxy.cjs` 直接 serve（带路径穿越防护）
- 公网访问走云服务器直连，无需内网穿透（已移除自动 tailscale funnel）
- 定时任务推送里的 dashboard 链接：手机首次打开需登录（30 天 Cookie）；链接经 `publicBase()` 推导（DEPLOY_TARGET 源），换部署目标零代码改动
- 新服务器首装清单：git pull → npm install（或体检自动）→ .env → 系统依赖（体检自动/警告）→ huashu-design 依赖（playwright chromium，见下「服务器首跑实测坑」）→ `PROXY_BIND=0.0.0.0 npm run prod` → 防火墙只放行 4321

### 备份与恢复（v0.11.32）

拓扑：**云服务器=生产+博客唯一写入端，Mac=开发+备份副本**。不做双向同步（双活=冲突机器）；chroma 不进备份（活 sqlite 热拷会坏，且可 `scripts/generate-embeddings` 重建）。博客本地留底 = `sync.sh site`（server→Mac 镜像，30min 备份之外的手动/按需拉取）。对话按机器存 `data/conversations/`（本地/服务器两套库，天然分歧，非 bug）；要把服务器独有对话补到本地用 `sync.sh conv-pull`（本地优先，只补服务器独有，不覆盖/不删除）。

```bash
scripts/sync.sh env            # Mac→server 同步 .env（远端自动备份旧版）
scripts/sync.sh migrate-data   # 一次性接班迁移 data/（两端停服）
scripts/sync.sh backup         # server→Mac data-backup/（无 --delete；排除 chroma/bin）
scripts/sync.sh conv-pull      # server→Mac 对话（本地优先 --ignore-existing，只补服务器独有；--with-uploads 连图片）
scripts/sync.sh data-pull      # server→Mac 运行数据（本地优先 --ignore-existing；排除 chroma/chroma.mac-bak/bin/auth.json；含对话，conv-pull 为快速子集）
scripts/sync.sh install-cron   # Mac LaunchDaemon 每 30min + 装即首跑 + wake 补跑
scripts/sync.sh harden         # 服务器加固（见下）
```

- **丢服务器恢复路径**：新机器 git clone → `sync.sh env`（或从 data-backup 旁路取回 .env）→ rsync `data-backup/` 回 `data/` → `PROXY_BIND=0.0.0.0 npm run prod` → `scripts/generate-embeddings` 重建向量。**数据损失上限=一个备份间隔（30min）**。
- **备份缺口语义**：Mac 睡眠/关机期间不备份；要服务器侧快照再说（YAGNI）。
- **服务器加固**（`sync.sh harden`，已跑）：sshd `PasswordAuthentication no` + `PermitRootLogin prohibit-password`（带 90s 自动回滚保险）；fail2ban 在 OpenCloudOS 9 源缺失→降级接受（密码门已关，暴破无效）；停禁用腾讯云自带 myapp.service（原 0.0.0.0:80 暴露）；2G swapfile 防 1.6G 内存 build OOM。上线后建议改一次密码（曾明文出现于对话）。
- **腾讯云安全组（手工）**：放行 22/4321，其余关闭；控制台 VNC 是 sshd 配置失误时的应急通道。

### 服务器首跑实测坑（OpenCloudOS 9.2 / 1.6G / glibc 2.38，v0.11.32）

- **glibc 2.38 < 2.39**：chromadb pip 1.4.4 与 chromadb npm 的 node 绑定 dlopen 失败 → 服务器 chroma 用 **pip 1.3.5**（纯 python CLI）；知识库经「Mac 1.4.4 导出 base64 float32 JSON → 服务器 1.3.5 导入」迁移（多 database：shared/chat/code；一次性脚本用完即删）。
- **npm .bin 遮蔽**：`npm run start` 的 PATH 含 `node_modules/.bin/chroma`（node 版，glibc 炸）遮蔽系统 python CLI → `chroma-server.ts` 支持 `CHROMA_CLI` 环境变量覆盖，prod.sh 导出 `CHROMA_CLI=$(command -v chroma)`。
- **1.6G 内存**：2G swapfile 防 build OOM；onnxruntime-node postinstall 无 CUDA 时误下 GPU tgz（数 GB）→ 安装期 `npm_config_onnxruntime_node_install_cuda=skip` + 空 `libonnxruntime_providers_cuda.so` 标记跳过（CPU EP 不加载该文件）；包自带 linux .so 与 .node 绑定，无需手放。
- **puppeteer**：install.mjs 下载器在服务器 stall（32M 死锁，直连 curl 12MB/s 正常）→ 直连 curl 下载 zip 手放 `/root/.cache/puppeteer/chrome/linux-<ver>/`。
- **ffmpeg**：johnvansickle 与 GitHub 大文件国内外均慢 → prod.sh 改 npmmirror `ffmpeg-static` 镜像优先（服务器 12MB/s）；pandoc 无可用源 → `data/bin/.pandoc-failed` 标记降级（文档转换功能服务器不可用）。
- **腾讯云自带 `myapp.service`** 占 0.0.0.0:80 公网暴露 → 已 disable --now。
- **ssh 脚本坑**：远程后台任务用 `setsid nohup ... &` 仍可能吊住 ssh 会话（本工具环境）；kill 远程进程的 pgrep pattern 不得与同条命令后续字串自匹配（`prod[.]sh` 括号法 + kill/launch 拆两次调用）。
- **huashu-design（playwright chromium）**：polish/design_lint 截图体检依赖 Python playwright + chromium，项目 puppeteer chrome 不通用。官方 CDN 被墙（10min 只下 4KB）→ 走 npmmirror：`PLAYWRIGHT_DOWNLOAD_HOST=https://registry.npmmirror.com/-/binary/playwright pip3 install playwright && python3 -m playwright install chromium`（131.6MiB）；OpenCloudOS 无 apt，chromium 系统库用 dnf：`dnf install -y alsa-lib atk at-spi2-atk cups-libs libdrm libXcomposite libXdamage libXfixes libXrandr libxkbcommon mesa-libgbm pango cairo nss libxshmfence`；ffmpeg 沿用 data/bin/ffmpeg-static（prod.sh 注入 PATH，exec 子进程可见），独立 shell 兜底可软链 playwright 自带：`ln -sf ~/.cache/ms-playwright/ffmpeg-*/ffmpeg-linux /usr/local/bin/ffmpeg`。
