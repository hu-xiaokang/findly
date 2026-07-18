# “一句话收纳”技术方案

## 1. 背景与目标

“在手边”当前通过表单创建位置和物品，数据只保存在微信小程序本地。本方案新增自然语言录入能力：用户输入一段描述，大模型将其转换为结构化操作草稿，应用完成本地匹配和校验，展示确认单，只有用户明确确认后才写入数据库。

示例输入：

> 面条放在厨房的柜子的第二层，保质期到明年7月份。

期望确认结果：

```text
操作        新增物品
物品        面条
位置        厨房 → 柜子
备注        第二层
保质期      2027 年 7 月（具体日期未提供）
数量        未提供
```

本方案必须满足：

1. 用户自行配置模型名称和 API Key。
2. 模型只生成草稿，不能直接修改位置或物品数据。
3. 识别完成后必须展示确认单。
4. 用户解决歧义并明确确认后，才以单次事务写入数据库。
5. API Key 不进入备份、不进入日志、不进入模型提示词。
6. 保留现有手动录入方式，AI 不可用时不影响核心功能。

## 2. 范围

### 2.1 第一阶段支持

- 单段文本，最多 1,000 个字符。
- 一次最多生成 10 个操作。
- 新增一个或多个物品。
- 移动物品。
- 更新物品的数量、标签、备注和保质期。
- 识别物品名称、数量、单位、位置层级和保质期。
- 识别绝对日期和相对日期。
- 匹配已有位置和物品。
- 提议创建缺失的位置层级。
- 展示确认单，支持逐项编辑、删除和解决歧义。
- 用户确认后批量、原子地写入。

### 2.2 第一阶段不支持

- 模型直接删除物品或位置。
- 模型自动覆盖已有物品。
- 未确认的后台自动更新。
- 跨多次输入的自然语言指代，例如“把刚才那些放回原处”。
- API Key 云端托管。
- 任意模型供应商协议自动适配。
- 将模型识别结果作为可信事实直接执行。

## 3. 核心设计原则

### 3.1 职责分离

```text
大模型：理解自然语言，生成结构化操作提议
本地程序：匹配 ID、检查歧义、校验字段、生成确认计划
用户：确认位置、重复项、更新方式和最终写入内容
数据库：只接受通过本地校验的确定性操作
```

### 3.2 模型无写权限

模型返回的内容统一命名为 `AiModelResponse` 或 `AiDraft`，不能直接调用 `createItem`、`updateItem` 或 `createLocation`。唯一允许写入的入口是本地 `commitAiDraft()`，并且只能由确认页触发。

### 3.3 不依赖模型自报置信度

模型可以返回警告和缺失字段，但不能以自报置信度决定是否自动执行。是否需要用户处理由本地规则决定，例如：

- 位置匹配数量不是 1。
- 被更新物品匹配数量不是 1。
- 必填字段为空。
- 日期格式或精度非法。
- 提议创建新位置。
- 发现疑似重复物品。
- 数据库在确认期间发生变化。

## 4. 总体架构

```mermaid
flowchart TD
    A["用户输入自然语言"] --> B["检查 AI 配置"]
    B --> C["构造最小化提示词"]
    C --> D["模型适配层"]
    D --> E["供应商 API"]
    E --> F["结构化响应校验"]
    F --> G["本地实体解析器"]
    G --> H["匹配位置和物品"]
    H --> I["生成确认草稿"]
    I --> J["确认单：编辑与消歧"]
    J --> K["生成确定性 CommitPlan"]
    K --> L["最终本地校验"]
    L --> M["单次事务写入"]
```

建议新增模块：

```text
miniprogram/
  pages/
    ai-input/              自然语言输入页
    ai-confirm/            确认单
    ai-settings/           模型与 API Key 设置
  services/
    ai-config.ts           配置和密钥的本地存储
    ai-client.ts           请求编排、超时和错误归一化
    ai-context.ts          当前日期和必要上下文
    ai-resolver.ts         位置、物品、重复项解析
    ai-draft.ts            草稿生命周期和本地暂存
    ai-commit.ts           CommitPlan 生成
    providers/
      types.ts             统一适配器接口
      openai-compatible.ts 第一阶段协议适配器
  utils/
    ai-schema.ts           模型响应 schema 与运行时校验
```

## 5. BYOK 模型配置

### 5.1 用户界面

在“我的”页面新增“智能录入设置”：

```text
服务协议      OpenAI Compatible
服务地址      供应商预设
模型名称      用户输入，例如具体模型 ID
API Key       用户输入，默认掩码显示

[验证设置]    [保存]
```

模型名称必须允许自由输入，不维护硬编码模型列表。供应商或协议必须单独选择，因为仅凭模型名称无法确定 API 地址、鉴权头和请求格式。

第一阶段建议提供：

- `OpenAI Compatible / Chat Completions`
- 后续按需求增加 `Responses`、`Anthropic Messages`、`Gemini generateContent` 等适配器。

每个适配器声明能力：

```ts
export type StructuredOutputMode =
  | 'json_schema'
  | 'json_object'
  | 'prompt_json';

export interface AiProviderCapabilities {
  structuredOutput: StructuredOutputMode;
  supportsCustomModel: boolean;
}
```

如果模型不支持 JSON Schema，适配器可以降级到 JSON Object 或纯提示词 JSON，但设置页必须提示“结构化输出能力较弱，识别结果可能需要更多确认”。

### 5.2 配置与密钥分离存储

非敏感配置：

```ts
export interface AiModelConfig {
  version: 1;
  enabled: boolean;
  protocol: 'openai_chat_completions';
  providerPresetId: string;
  baseUrl: string;
  model: string;
  structuredOutputMode: StructuredOutputMode;
  updatedAt: number;
}
```

单独保存密钥：

```text
findly_ai_config_v1     非敏感配置
findly_ai_secret_v1     API Key
```

要求：

- API Key 不放入现有 `Database.settings`。
- API Key 不进入 JSON 备份。
- API Key 不进入模型上下文、错误日志或埋点。
- 设置页只显示是否已配置和末尾 4 位，不支持回显完整 Key。
- 提供“清除 API Key”和“关闭智能录入”操作。
- 更换服务协议或服务地址时要求重新验证。
- 不宣称本地 Storage 是硬件级安全存储；界面明确提示密钥保存在当前设备的小程序数据中。

### 5.3 微信小程序网络限制

正式版微信小程序只能请求后台配置过的 HTTPS 合法域名。因此“任意 Base URL 直连”不能在正式版中自然成立。

推荐第一阶段采用“供应商预设直连”：

1. 在小程序后台登记计划支持的供应商 API 域名。
2. 用户选择供应商预设。
3. 用户自由输入该供应商支持的模型 ID 和 API Key。
4. Key 从用户设备直接发送给对应供应商，不经过“在手边”的服务器。

自定义 Base URL 可作为开发版或自托管发行版能力，但不能承诺在微信正式版中支持任意域名。

如果未来必须支持任意供应商地址，只能增加固定域名的中转网关。此方案会使用户 API Key 经过中转服务器，必须单独进行安全、隐私、合规和零留存设计，不建议作为第一阶段方案。

### 5.4 验证设置

“验证设置”执行一次最小请求：

```text
测试输入：铅笔放在书桌抽屉
期望：返回符合 schema 的 add_item 草稿
```

验证内容：

- 域名是否可访问。
- API Key 是否有效。
- 模型是否存在或可用。
- 模型是否可以返回 JSON。
- 返回是否符合 schema。
- 结构化输出能力是否与配置一致。

验证失败只展示脱敏后的供应商错误，不保存原始响应。

## 6. 模型输入协议

### 6.1 最小化上下文

第一阶段采用一次模型调用：

```json
{
  "currentDate": "2026-07-17",
  "timezone": "Asia/Shanghai",
  "locale": "zh-CN",
  "existingLocationPaths": ["有阳台卧室→衣柜"],
  "userText": "面条放在厨房的柜子的第二层，保质期到明年7月份。"
}
```

模型先负责语义抽取，不负责匹配数据库 ID。位置和物品 ID 在本地解析，避免把完整家庭物品清单发送给供应商。

`existingLocationPaths` 是当前设备已有位置的纯文字叶子路径，不包含位置 ID、物品、照片或备注。每条叶子路径已经包含其全部祖先，因此无需再重复发送各级前缀。模型必须优先使用其中的规范名称，但不能仅凭已有路径生成物品操作。

验证模型配置时传入空的 `existingLocationPaths`，避免把与固定测试句无关的用户位置发送给模型。

系统提示词必须包含：

- 只提取用户明确表达的信息。
- 禁止根据常识补充数量、单位、日期和位置。
- 缺失字段返回 `null`。
- 相对日期以传入的 `currentDate` 和 `timezone` 为准。
- 保留原始日期文本和日期精度。
- 位置层级只保存稳定、可复用、可单独选择的空间或收纳实体，不按“的”字机械切分。
- “第一层”“第二层”“顶层”“底层”等容器内部层级写入备注，不创建虚拟位置实体。
- 物品在最终实体内的“最上方”“最里面”“靠左”等方位细节同样写入备注。
- “靠窗的抽屉”“左边第二个抽屉”等用于区分实体的前置修饰词保留在实体名称中。
- 位置末尾表示进入容器的“里”“里面”“内部”“内”“中”不进入 `segments`。
- 禁止输出数据库 ID。
- 禁止生成删除操作。
- 只允许输出 schema 中定义的操作。
- 最多输出 10 个操作。

### 6.2 模型响应类型

```ts
export type AiOperationType =
  | 'add_item'
  | 'move_item'
  | 'update_item';

export type DatePrecision = 'none' | 'month' | 'day';

export interface AiQuantity {
  value: number | null;
  unit: string | null;
}

export interface AiExpiry {
  value: string | null;       // YYYY-MM 或 YYYY-MM-DD
  precision: DatePrecision;
  originalText: string | null;
}

export interface AiLocationRef {
  segments: string[];
}

export interface AiItemRef {
  name: string;
  qualifiers: string[];
}

export interface AiProposedOperation {
  type: AiOperationType;
  item: AiItemRef;
  category: 'general' | 'food' | 'medicine';
  important: boolean;
  quantity: AiQuantity | null;
  location: AiLocationRef | null;
  expiry: AiExpiry | null;
  tags: string[];
  remark: string | null;
}

export interface AiModelWireResponse {
  operations: AiProposedOperation[];
  warnings: string[];
}
```

`schemaVersion`、`clientOperationId` 和位置草稿 ID 均由本地校验器生成，不要求模型回传。物品、数量和位置中未被界面或入库使用的 `originalText` 也不进入响应协议；仅保留用于展示的 `expiry.originalText`。

示例响应：

```json
{
  "operations": [
    {
      "type": "add_item",
      "item": {
        "name": "面条",
        "qualifiers": []
      },
      "category": "food",
      "important": false,
      "quantity": {
        "value": null,
        "unit": null
      },
      "location": {
        "segments": ["厨房", "柜子"]
      },
      "expiry": {
        "value": "2027-07",
        "precision": "month",
        "originalText": "明年7月份"
      },
      "tags": [],
      "remark": "第二层"
    }
  ],
  "warnings": []
}
```

## 7. 响应校验

供应商响应必须经过本地运行时校验，不能只依赖 TypeScript 类型。

校验包括：

- 顶层必须是对象。
- `operations` 必须是数组且长度为 1～10。
- 操作类型必须在白名单内。
- 物品名称长度为 1～50。
- 位置层级最多 10 层，每层名称为 1～50 个字符。
- 数量为空或为 1～99,999 的整数。
- 标签最多 8 个，每个最多 12 个字符。
- 备注最多 500 个字符。
- 日期必须为空、`YYYY-MM` 或合法的 `YYYY-MM-DD`。
- 日期精度必须与日期字符串一致。
- 不接受响应中的未知写操作、数据库 ID 或可执行内容。

校验成功后，本地补充协议版本和稳定的操作 ID；格式修复请求只携带精简修复指令、Schema 与首次响应，不再重复发送完整业务提示词。

响应解析失败时：

1. `json_schema` 模式直接提示模型响应不兼容。
2. `json_object` 或 `prompt_json` 模式允许一次“只修复 JSON 格式”的重试。
3. 第二次仍失败则停止，不生成确认草稿。

## 8. 本地实体解析

### 8.1 位置解析

模型只返回位置名称层级：

```text
厨房 → 柜子
```

本地 `ai-resolver.ts` 将其与现有 `LocationRecord[]` 匹配，输出：

```ts
export type LocationResolutionStatus =
  | 'matched'
  | 'ambiguous'
  | 'missing'
  | 'proposed_new';

export interface ResolvedLocation {
  status: LocationResolutionStatus;
  matchedLocationId: string | null;
  candidateLocationIds: string[];
  proposedSegments: string[];
}
```

匹配顺序：

1. 完整路径精确匹配。
2. 从叶子向上匹配名称和父子关系。
3. 同一路径归一化匹配，例如忽略“的”、连续空格和箭头差异。
4. 多个候选返回 `ambiguous`，不自动选第一个。
5. 部分路径存在时，只提议创建缺失的后续层级。
6. 整条路径不存在时，整条路径标记为待创建。

位置创建必须在确认单中逐层展示。

### 8.2 物品解析

对于 `move_item` 和 `update_item`：

1. 物品名称精确匹配。
2. 名称和限定词匹配。
3. 名称、当前路径和最近更新时间排序只用于候选展示，不能自动消除多候选歧义。
4. 没有候选时提示用户改为新增或修改描述。
5. 多个候选时要求用户选择具体物品。

对于 `add_item`：

- 相同名称、位置和保质期：显示“新增一条”或“合并数量”。
- 相同名称、不同保质期：默认建议新增批次。
- 相同名称、不同位置：显示“新增”或“移动已有物品”。

### 8.3 日期精度

现有 `ItemRecord.expiryDate` 只支持 `YYYY-MM-DD`。为了正确表示“明年 7 月”，建议升级为：

```ts
export interface ItemRecord {
  // 其他字段保持不变
  expiryDate: string; // ''、YYYY-MM 或 YYYY-MM-DD
  expiryPrecision: 'none' | 'month' | 'day';
  expirySourceText: string;
}
```

数据库迁移：

- 现有空日期转换为 `none`。
- 现有 `YYYY-MM-DD` 转换为 `day`。
- `expirySourceText` 默认为空。

月精度提醒建议：

- 到期月份开始前 `remindDays` 天进入提醒。
- 到期月份内显示“本月到期”。
- 下个月第一天才显示“已过期”。
- UI 始终显示“具体日期未提供”，不能伪造成某月最后一天。

### 8.4 数量单位

现有数据只有 `quantity: number`，无法保留“两包”“三盒”的单位。建议新增：

```ts
quantityUnit: string;
```

迁移后的旧数据单位为空。数量缺失时，确认单默认值仍为 1，但必须标记“用户未提供，系统默认 1”，避免误认为模型识别到了数量。

## 9. 草稿生命周期

草稿不能写入主数据库，建议使用单独的临时 Storage：

```text
findly_ai_draft_v1
```

```ts
export interface AiDraft {
  id: string;
  schemaVersion: 1;
  baseDatabaseRevision: number;
  rawUserText: string;
  modelConfigSnapshot: {
    providerPresetId: string;
    model: string;
  };
  operations: ResolvedAiOperation[];
  createdAt: number;
  expiresAt: number;
}
```

约束：

- 草稿默认 30 分钟过期。
- 草稿不包含 API Key。
- 草稿不进入备份。
- 用户取消或确认成功后立即删除。
- 启动时清理过期草稿。

## 10. 确认单

确认页是本方案的强制步骤，不能提供“自动保存”开关。

### 10.1 页面内容

每个操作显示一张卡片：

```text
新增物品

物品名称    面条
存放位置    厨房 → 柜子
备注        第二层
保质期      2027 年 7 月（日期待补充）
数量        1（用户未提供）
标签        无

提示：将新建位置“柜子”

[删除此项]  [编辑]
```

移动和更新操作使用变更对比：

```text
移动物品：护照

原位置      书房 → 书桌抽屉
新位置      卧室 → 保险箱
```

### 10.2 必须处理的阻断项

以下任一条件存在时，“确认入库”按钮禁用：

- 物品名称为空。
- 新增物品没有确定位置。
- 移动或更新操作没有唯一物品 ID。
- 位置存在多个候选且尚未选择。
- 日期格式或精度不合法。
- 数量不合法。
- 新建位置与现有位置发生冲突。

### 10.3 最终确认

用户点击“确认入库”后：

1. 再次读取当前数据库。
2. 比较 `database.revision` 和 `draft.baseDatabaseRevision`。
3. 如果 revision 已变化，重新执行本地解析和校验。
4. 如果结果发生变化，返回确认页提示用户重新确认。
5. 如果结果未变化，生成只包含确定性 ID 和字段的 `CommitPlan`。

## 11. 原子写入

现有 `createLocation()` 和 `createItem()` 每次都会独立提交。如果一个 AI 草稿包含多个位置和物品，逐个调用可能导致部分成功、部分失败。

必须新增批量原子入口：

```ts
export interface AiCommitPlan {
  draftId: string;
  baseDatabaseRevision: number;
  createLocations: CreateLocationCommand[];
  createItems: CreateItemCommand[];
  updateItems: UpdateItemCommand[];
}

export function commitAiDraft(plan: AiCommitPlan): AiCommitResult;
```

实现方式：

1. `getDatabase()` 取得副本。
2. 检查 revision。
3. 在副本中按照父子顺序创建位置并映射临时 ID。
4. 在副本中创建或更新物品。
5. 调用现有 `assertDatabase()` 完整校验。
6. 只调用一次 `commit()`。
7. 写入失败时主数据库保持不变。
8. 成功后删除草稿并返回新增、更新统计。

确认按钮必须有 `committing` 锁，避免重复点击。`draftId` 在当前会话内作为幂等键，已经成功提交的草稿不能再次提交。

## 12. 页面交互

### 12.1 AI 输入页

入口建议放在首页搜索框旁或新增按钮菜单中：

```text
＋ 手动添加
✦ 一句话添加
```

输入页：

```text
告诉我东西放在哪里

┌───────────────────────────┐
│ 两包面条放在厨房柜子第二层， │
│ 明年7月到期。               │
└───────────────────────────┘

示例：护照移到卧室保险箱

[开始识别]
```

### 12.2 状态

- 未配置：引导进入 AI 设置。
- 请求中：允许取消，不允许重复提交。
- 识别失败：保留用户输入，允许重试或转为手动录入。
- 识别成功：进入确认单。
- 确认完成：显示“新增 X 件、更新 Y 件、创建 Z 个位置”。

## 13. 隐私与安全

当前“我的”页面声明“纯本地使用，不上传服务器”。启用 AI 后必须改为条件化描述：

```text
默认情况下，位置和物品数据只保存在当前设备。
使用智能录入时，本次输入文本和已有位置的文字路径会发送到你配置的模型服务；
只有与本次识别相关的必要信息会被发送。
```

第一次启用 AI 时展示独立说明并由用户确认。

安全要求：

- 请求必须使用 HTTPS。
- API Key 只放入鉴权请求头，不放 URL。
- 不记录完整请求头。
- 不持久化供应商原始响应。
- 错误信息在展示前移除 Key、Authorization 和请求体。
- 模型输出永远不能作为代码执行。
- 所有写操作使用本地白名单类型。
- 不向模型提供照片、完整备份或无关物品数据。
- API Key 和 AI 配置均不进入备份文件。
- 用户清除小程序数据后配置和 Key 一并删除。

## 14. 错误处理

统一错误类型：

```ts
export type AiErrorCode =
  | 'NOT_CONFIGURED'
  | 'DOMAIN_NOT_ALLOWED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'AUTH_FAILED'
  | 'MODEL_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_STRUCTURED_OUTPUT'
  | 'INVALID_MODEL_RESPONSE'
  | 'DRAFT_EXPIRED'
  | 'DATABASE_CHANGED'
  | 'COMMIT_VALIDATION_FAILED';
```

请求策略：

- 请求超时后允许用户主动重试。
- 网络错误不自动无限重试。
- 429 可以显示供应商限流信息，不在前端排队长时间重试。
- JSON 格式修复最多一次。
- 识别失败不影响手动录入。
- 写入失败必须明确提示“原有数据没有被修改”。

## 15. 测试与评估

### 15.1 语料集

建立不少于 100 条脱敏测试语料，覆盖：

- 基础新增。
- 数量和单位。
- 多层位置。
- 多物品。
- 绝对日期。
- 相对日期。
- 月精度日期。
- 移动和更新。
- 位置歧义。
- 同名物品。
- 信息缺失。
- 否定表达。
- 越权删除请求。
- Prompt Injection 文本。

每条语料保存期望的结构化响应，不依赖人工目测。

### 15.2 核心指标

- 操作类型准确率。
- 物品名称准确率。
- 位置层级准确率。
- 数量与单位准确率。
- 日期值及精度准确率。
- 应当追问时的阻断率。
- 不应追问时的直接确认率。
- 非法操作拦截率。
- 确认页人工修改率。
- 提交原子性。

### 15.3 必测数据库场景

- 草稿生成后数据库 revision 变化。
- 多个新位置中途校验失败。
- 位置形成循环。
- 同名位置位于不同父级。
- 多个同名物品。
- 提交按钮重复点击。
- Storage 写入失败。
- 草稿过期后提交。

## 16. 实施阶段

### 阶段一：数据与协议

- 定义 AI 类型和 JSON Schema。
- 增加日期精度和数量单位。
- 数据库升级至下一 schemaVersion。
- 完成旧数据和备份迁移。
- 实现模型响应运行时校验。

### 阶段二：BYOK 与模型适配

- 增加 AI 设置页。
- 实现配置与密钥分离存储。
- 实现 OpenAI Compatible 适配器。
- 实现“验证设置”。
- 配置正式版合法请求域名。

### 阶段三：草稿与确认

- 增加 AI 输入页。
- 实现模型调用和错误归一化。
- 实现本地位置、物品和重复项解析。
- 增加确认页和编辑能力。
- 实现草稿 TTL 和清理。

### 阶段四：原子入库

- 实现 `CommitPlan`。
- 实现 `commitAiDraft()` 单次事务。
- 增加 revision 冲突检测和重新确认。
- 完成端到端测试。

### 阶段五：灰度评估

- 使用测试语料比较不同用户模型。
- 记录仅保存在本机的识别成功与人工修改统计。
- 根据实际失败类型扩展适配器，不扩展自然语言正则解析。

## 17. 验收标准

满足以下条件后可以发布第一版：

1. 用户可以填写并验证模型名称和 API Key。
2. API Key 不出现在备份、日志、草稿或错误信息中。
3. 未通过设置验证时不能进入正式识别流程。
4. 模型返回内容必须通过本地 schema 校验。
5. 模型响应不能直接触发数据库写入。
6. 所有操作都会先进入确认单。
7. 歧义和缺失字段解决前不能确认入库。
8. 多位置、多物品操作以单次事务提交。
9. 任一校验或持久化失败时，原数据保持不变。
10. 手动录入、搜索、备份和恢复不依赖 AI 配置。

## 18. 结论

推荐采用“BYOK 模型适配层 + 结构化操作草稿 + 本地实体解析 + 强制确认单 + 原子事务入库”的方案。

大模型替代的是复杂、边界不断扩张的自然语言规则；程序仍保留有限且确定的安全规则。用户可以自由输入模型名称和 API Key，但正式微信小程序第一阶段应通过预设供应商域名直连，不能承诺任意 Base URL。无论模型能力如何，识别结果都只能作为草稿，必须经过确认单和本地校验后才能写入。
