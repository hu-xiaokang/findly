import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: stripTypeScriptTypes(
          fs.readFileSync(new URL(url), 'utf8'),
          { mode: 'transform' }
        )
      };
    }
    return nextLoad(url, context);
  }
});

const storage = new Map();
globalThis.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
  removeStorageSync: (key) => storage.delete(key)
};

storage.set('findly_database_v1', {
  schemaVersion: 4,
  locations: [{ id: 'legacy' }],
  items: []
});

const database = await import('../miniprogram/services/database.ts');
const memory = await import('../miniprogram/services/memory.ts');
const backup = await import('../miniprogram/services/backup.ts');
const search = await import('../miniprogram/services/search.ts');
const memoryUtils = await import('../miniprogram/utils/memory.ts');
const itemUtils = await import('../miniprogram/utils/item.ts');
const expiryUtils = await import('../miniprogram/utils/expiry.ts');
const aiSchema = await import('../miniprogram/utils/ai-schema.ts');
const aiLocationSchema = await import(
  '../miniprogram/utils/ai-location-schema.ts'
);
const aiResolver = await import('../miniprogram/services/ai-resolver.ts');
const aiCommit = await import('../miniprogram/services/ai-commit.ts');

assert.equal(database.initializeDatabase().items.length, 0);
assert.equal(database.getDatabase().schemaVersion, 2);
assert.equal(
  itemUtils.inferTrackingMode('general', '', '银行卡'),
  'memory',
  '证件卡片默认只记位置'
);
assert.equal(
  itemUtils.quantityLabel({
    quantity: null,
    quantityUnit: '',
    stockLevel: 'unknown',
    trackingMode: 'memory'
  }),
  '',
  '位置记忆不应显示余量不确定'
);
assert.equal(
  itemUtils.quantityLabel({
    quantity: null,
    quantityUnit: '',
    stockLevel: 'unknown',
    trackingMode: 'stock'
  }),
  '余量不确定',
  '消耗品仍应保留余量提示'
);
assert.equal(
  itemUtils.isExpiryManagedItem({
    category: 'food',
    trackingMode: 'stock',
    expiryDate: ''
  }),
  true,
  '暂未设置日期的食品也应进入到期管理'
);
assert.equal(
  itemUtils.isExpiryManagedItem({
    category: 'general',
    trackingMode: 'memory',
    expiryDate: ''
  }),
  false
);
assert.equal(
  itemUtils.inferTrackingMode('general', '2027-01-01', '银行卡'),
  'expiry',
  '明确设置日期时应优先启用到期跟踪'
);
const expiryNow = new Date(2026, 6, 18, 12, 0, 0);
assert.equal(
  expiryUtils.getExpiryMeta('2026-07-18', 7, expiryNow, 'day').state,
  'today'
);
assert.equal(
  expiryUtils.getExpiryMeta('2026-07-21', 7, expiryNow, 'day').state,
  'warning'
);
assert.equal(
  expiryUtils.getExpiryMeta('2026-08-01', 7, expiryNow, 'day').state,
  'future'
);
assert.equal(
  expiryUtils.getExpiryMeta('2026-06-30', 7, expiryNow, 'day').state,
  'expired'
);
assert.equal(
  expiryUtils.getExpiryMeta('2026-07', 7, expiryNow, 'month').label,
  '本月到期'
);
assert.equal(
  expiryUtils.getExpiryMeta('', 7, expiryNow).state,
  'none'
);

const kitchen = database.createLocation({
  name: '厨房',
  parentId: null,
  type: '房间',
  imagePath: '',
  remark: ''
});
const shelf = database.createLocation({
  name: '架子',
  parentId: kitchen.id,
  type: '架子',
  imagePath: '',
  remark: ''
});
const scissors = database.createItem({
  name: '剪刀',
  locationId: shelf.id,
  imagePath: '',
  trackingMode: 'memory',
  quantity: null
});
const tissue = database.createItem({
  name: '抽纸',
  locationId: shelf.id,
  imagePath: '',
  trackingMode: 'stock',
  stockLevel: 'available',
  quantity: null
});
assert.equal(
  database.getDatabase().itemLocationAppearances.length,
  2,
  '首次位置应加入每件物品的曾放位置集合'
);

const confirmedAt = scissors.lastConfirmedAt;
database.updateItem(scissors.id, { remark: '把手为绿色' });
assert.equal(
  database.getDatabase().items.find((item) => item.id === scissors.id)
    .lastConfirmedAt,
  confirmedAt,
  '编辑资料不应刷新事实确认时间'
);

memory.confirmItem(scissors.id, { source: 'search' });
memory.setStockLevel(tissue.id, 'low');
database.updateItem(tissue.id, { important: true });
assert.equal(
  database.getDatabase().items.find((item) => item.id === tissue.id).stockLevel,
  'low'
);
assert.equal(
  search.searchItems(
    '',
    database.getDatabase().items,
    database.getDatabase().locations
  )[0].item.id,
  tissue.id,
  '同分结果中重要物品应优先'
);
const otherShelf = database.createLocation({
  name: '工具柜',
  parentId: kitchen.id,
  type: '柜子',
  imagePath: '',
  remark: ''
});
const beforeMove = database
  .getDatabase()
  .items.find((item) => item.id === scissors.id).lastConfirmedAt;
memory.moveAndConfirmItem(scissors.id, otherShelf.id);
assert.equal(
  database.getDatabase().items.find((item) => item.id === scissors.id).locationId,
  otherShelf.id
);
assert.ok(
  database.getDatabase().items.find((item) => item.id === scissors.id)
    .lastConfirmedAt >= beforeMove
);
assert.equal(
  database
    .getDatabase()
    .itemLocationAppearances.filter(
      (appearance) => appearance.itemId === scissors.id
    ).length,
  2,
  '直接移动物品应新增并去重曾放位置'
);
const appearanceCountBeforeContainerMove =
  database.getDatabase().itemLocationAppearances.length;
const activityCountBeforeContainerMove = database.getDatabase().activities.length;
database.updateLocation(otherShelf.id, { parentId: null });
assert.equal(
  database.getDatabase().itemLocationAppearances.length,
  appearanceCountBeforeContainerMove,
  '移动物品关联的柜子不应新增曾放位置'
);
assert.equal(
  database.getDatabase().activities.length,
  activityCountBeforeContainerMove,
  '移动物品关联的柜子不应新增物品变化记录'
);
assert.equal(
  memoryUtils.getMemoryMeta(
    {
      ...database.getDatabase().items.find((item) => item.id === scissors.id),
      lastConfirmedAt: Date.now() - 500 * 24 * 60 * 60 * 1000
    },
    Date.now()
  ).level,
  'stale'
);

memory.archiveItem(scissors.id);
assert.equal(
  search.searchItems('', database.getDatabase().items, [kitchen, shelf]).length,
  1,
  '空搜索不应显示已结束记录'
);
assert.equal(
  search.searchItems('剪刀', database.getDatabase().items, [kitchen, shelf])
    .length,
  1,
  '明确名称搜索应能找回已结束记录'
);
memory.reopenItem(scissors.id);

const backupFile = backup.createBackupFile();
const restored = backup.parseBackupText(JSON.stringify(backupFile));
assert.equal(restored.summary.activityCount, 7);
assert.equal(restored.summary.locationAppearanceCount, 3);
assert.equal(restored.database.items[0].quantity, null);
const legacyBackup = structuredClone(backupFile);
legacyBackup.formatVersion = 1;
legacyBackup.schemaVersion = 1;
delete legacyBackup.data.itemLocationAppearances;
const restoredLegacy = backup.parseBackupText(JSON.stringify(legacyBackup));
assert.equal(restoredLegacy.database.schemaVersion, 2);
assert.equal(
  restoredLegacy.database.itemLocationAppearances.length,
  restoredLegacy.database.items.length,
  '旧备份应为每件物品补入当前直接位置'
);
assert.throws(
  () =>
    backup.parseBackupText(
      JSON.stringify({ app: 'findly', formatVersion: 1, data: {} })
    ),
  /支持的备份文件/
);
const revisionBeforeInvalidRestore = database.getDatabase().revision;
const invalidReference = structuredClone(backupFile);
invalidReference.data.items[0].locationId = 'missing_location';
assert.throws(
  () => backup.parseBackupText(JSON.stringify(invalidReference)),
  /存放位置不存在/
);
const invalidEnum = structuredClone(backupFile);
invalidEnum.data.items[0].status = 'missing';
assert.throws(
  () => backup.parseBackupText(JSON.stringify(invalidEnum)),
  /物品状态格式不正确/
);
const duplicateId = structuredClone(backupFile);
duplicateId.data.items[1].id = duplicateId.data.items[0].id;
assert.throws(
  () => backup.parseBackupText(JSON.stringify(duplicateId)),
  /物品 ID 重复/
);
const cyclicLocations = structuredClone(backupFile);
cyclicLocations.data.locations.find(
  (location) => location.id === kitchen.id
).parentId = shelf.id;
assert.throws(
  () => backup.parseBackupText(JSON.stringify(cyclicLocations)),
  /循环/
);
assert.equal(database.getDatabase().revision, revisionBeforeInvalidRestore);

const inMemory = database.getDatabase();
for (let index = 0; index < 510; index += 1) {
  memory.applySemanticOperationToDatabase(
    inMemory,
    'confirm_item',
    tissue.id,
    {
      source: 'manual',
      clientOperationId: `cap_${index}`
    },
    Date.now() + index
  );
}
assert.equal(inMemory.activities.length, 500);

const beforeFailedCommit = database.getDatabase();
const normalSetStorage = globalThis.wx.setStorageSync;
globalThis.wx.setStorageSync = (key, value) => {
  if (key === 'findly_database_v2') throw new Error('simulated write failure');
  normalSetStorage(key, value);
};
assert.throws(
  () =>
    database.createLocation({
      name: '不应写入',
      parentId: null,
      type: '',
      imagePath: '',
      remark: ''
    }),
  /simulated write failure/
);
globalThis.wx.setStorageSync = normalSetStorage;
assert.deepEqual(database.getDatabase(), beforeFailedCommit);
assert.equal(storage.has('findly_database_staging_v2'), false);

const modelResponse = aiSchema.validateAiModelResponse({
  ops: [
    {
      t: 'confirm_item',
      n: '剪刀',
      x: [],
      c: 'general',
      im: false,
      q: null,
      l: null,
      e: null,
      g: [],
      r: null,
      s: null
    },
    {
      t: 'set_stock_level',
      n: '抽纸',
      x: [],
      c: 'general',
      im: false,
      q: null,
      l: null,
      e: null,
      g: [],
      r: null,
      s: 'available'
    },
    {
      t: 'add_item',
      n: '保鲜膜',
      x: [],
      c: 'general',
      im: false,
      q: null,
      l: ['厨房', '架子'],
      e: null,
      g: [],
      r: null,
      s: null
    }
  ],
  warn: []
});
const draft = aiResolver.resolveAiResponse(
  modelResponse,
  '剪刀还在，抽纸还有，保鲜膜在厨房架子',
  'test',
  'test'
);
assert.deepEqual(
  draft.operations.map((operation) => operation.issues),
  [[], [], []]
);
const commitResult = aiCommit.commitAiDraft(
  aiCommit.buildAiCommitPlan(draft)
);
assert.equal(commitResult.createdItemCount, 1);
assert.equal(commitResult.updatedItemCount, 2);
assert.equal(
  database.getDatabase().items.find((item) => item.id === tissue.id).stockLevel,
  'available'
);
assert.equal(
  database.getDatabase().items.find((item) => item.name === '保鲜膜').stockLevel,
  'available',
  'AI 新增消耗品时应与手动录入一致，默认表示当前还有'
);
assert.throws(
  () => aiCommit.commitAiDraft(aiCommit.buildAiCommitPlan(draft)),
  /已经提交/
);

assert.deepEqual(
  aiLocationSchema.validateAiLocationResponse({
    p: [['主卧', '衣柜', '文件袋']],
    w: []
  }).paths[0].segments,
  ['主卧', '衣柜', '文件袋']
);

const abstractCardDraft = aiResolver.resolveAiResponse(
  aiSchema.validateAiModelResponse({
    ops: [
      {
        t: 'add_item',
        n: '医保卡',
        x: [],
        c: 'medicine',
        im: true,
        q: null,
        l: ['厨房', '架子'],
        e: null,
        g: [],
        r: null,
        s: null
      }
    ],
    warn: []
  }),
  '医保卡在厨房架子',
  'abstract_card',
  'abstract_card'
);
assert.equal(abstractCardDraft.operations[0].category, 'general');
assert.equal(abstractCardDraft.operations[0].trackingMode, 'memory');

const legacyAbstractDatabase = database.getDatabase();
legacyAbstractDatabase.items = legacyAbstractDatabase.items.map((item) =>
  item.id === scissors.id
    ? {
        ...item,
        name: '银行卡',
        trackingMode: 'stock',
        stockLevel: 'unknown',
        quantity: null,
        quantityUnit: ''
      }
    : item
);
database.replaceDatabase(legacyAbstractDatabase);
assert.equal(
  database.getDatabase().items.find((item) => item.id === scissors.id)
    .trackingMode,
  'memory',
  '恢复数据时应纠正抽象物品的默认余量跟踪'
);

const melon = database.createItem({
  name: '哈密瓜',
  locationId: shelf.id,
  imagePath: '',
  category: 'food'
});
assert.equal(melon.trackingMode, 'stock');
assert.equal(
  itemUtils.isExpiryManagedItem(melon),
  true,
  '无日期哈密瓜也应出现在到期管理'
);
const futureDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
const futureDateText = [
  futureDate.getFullYear(),
  String(futureDate.getMonth() + 1).padStart(2, '0'),
  String(futureDate.getDate()).padStart(2, '0')
].join('-');
memory.updateItemFacts(melon.id, {
  reminderSnoozedUntil: Date.now() + 24 * 60 * 60 * 1000
});
const datedMelon = memory.updateItemDetails(melon.id, {
  expiryDate: futureDateText,
  expiryPrecision: 'day',
  trackingMode: 'stock'
});
assert.equal(datedMelon.trackingMode, 'expiry');
assert.equal(datedMelon.reminderSnoozedUntil, 0);
assert.throws(
  () =>
    database.createItem({
      name: '错误日期食品',
      locationId: shelf.id,
      imagePath: '',
      category: 'food',
      expiryDate: '2026-02-30'
    }),
  /到期日期格式不正确/
);

const aiExpiryDraft = aiResolver.resolveAiResponse(
  aiSchema.validateAiModelResponse({
    ops: [
      {
        t: 'update_item',
        n: '哈密瓜',
        x: [],
        c: 'food',
        im: false,
        q: null,
        l: null,
        e: { v: futureDateText, o: '十天后到期' },
        g: [],
        r: null,
        s: null
      }
    ],
    warn: []
  }),
  '哈密瓜十天后到期',
  'expiry_update',
  'expiry_update'
);
assert.equal(aiExpiryDraft.operations[0].trackingMode, 'expiry');
assert.equal(
  aiCommit.buildAiCommitPlan(aiExpiryDraft).updateItems[0].patch.trackingMode,
  'expiry',
  'AI 给已有物品补日期时应同步启用到期跟踪'
);
const aiExpiryCreateDraft = aiResolver.resolveAiResponse(
  aiSchema.validateAiModelResponse({
    ops: [
      {
        t: 'add_item',
        n: '芒果',
        x: [],
        c: 'food',
        im: false,
        q: null,
        l: ['厨房', '架子'],
        e: { v: futureDateText, o: '十天后到期' },
        g: [],
        r: null,
        s: null
      }
    ],
    warn: []
  }),
  '芒果在厨房架子，十天后到期',
  'expiry_create',
  'expiry_create'
);
assert.equal(
  aiCommit.buildAiCommitPlan(aiExpiryCreateDraft).createItems[0].trackingMode,
  'expiry',
  'AI 新增带日期食品时应启用到期跟踪'
);

const mismatchedExpiryDatabase = database.getDatabase();
mismatchedExpiryDatabase.items = mismatchedExpiryDatabase.items.map((item) =>
  item.id === melon.id ? { ...item, trackingMode: 'stock' } : item
);
database.replaceDatabase(mismatchedExpiryDatabase);
assert.equal(
  database.getDatabase().items.find((item) => item.id === melon.id).trackingMode,
  'expiry',
  '恢复数据时应修复有日期却未启用到期跟踪的记录'
);

console.log('memory services smoke tests passed');
