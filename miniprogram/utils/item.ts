import type {
  ItemCategory,
  ItemRecord,
  ItemStatus,
  StockLevel,
  TrackingMode
} from '../types/index';

const MEDICINE_PATTERN =
  /(药|胶囊|片剂|颗粒|口服液|喷雾|滴眼液|退烧|感冒|止痛|创可贴|碘伏)/;
const FOOD_PATTERN =
  /(食品|食材|零食|饮料|牛奶|酸奶|面包|蛋糕|蔬菜|水果|肉|鱼|蛋|面条|米|油|调味|罐头|饼干|咖啡|茶|酒)/;
const IMPORTANT_PATTERN =
  /(重要|证件|护照|身份证|户口|房产证|合同|钥匙|印章|银行卡|保修卡)/;
const CONSUMABLE_PATTERN =
  /(纸巾|湿巾|厨房纸|保鲜膜|保鲜袋|洗衣液|洗洁精|清洁剂|牙膏|洗发水|沐浴露|肥皂|垃圾袋|电池|墨盒|滤芯|尿布|卫生巾|消毒液|棉签)/;
const LOCATION_ONLY_PATTERN =
  /(证件|身份证|社保卡|医保卡|医疗卡|银行卡|信用卡|会员卡|门禁卡|公交卡|校园卡|电话卡|SIM卡|护照|户口本|房产证|合同|证书|保修卡|票据|钥匙|印章|文件|资料)/i;

export function prefersLocationOnlyTracking(
  name: string,
  tags: string[] = []
): boolean {
  return LOCATION_ONLY_PATTERN.test(`${name} ${tags.join(' ')}`);
}

export function normalizeItemCategory(value: unknown): ItemCategory {
  if (value === 'food' || value === 'medicine') return value;
  return 'general';
}

export function normalizeTrackingMode(value: unknown): TrackingMode {
  if (value === 'stock' || value === 'expiry') return value;
  return 'memory';
}

export function normalizeItemStatus(value: unknown): ItemStatus {
  if (
    value === 'finished' ||
    value === 'discarded' ||
    value === 'archived'
  ) {
    return value;
  }
  return 'active';
}

export function normalizeStockLevel(value: unknown): StockLevel {
  if (value === 'available' || value === 'low') return value;
  return 'unknown';
}

export function inferItemCategory(
  name: string,
  tags: string[] = []
): ItemCategory {
  const text = `${name} ${tags.join(' ')}`;
  if (MEDICINE_PATTERN.test(text)) return 'medicine';
  if (FOOD_PATTERN.test(text)) return 'food';
  return 'general';
}

export function inferItemImportance(name: string, tags: string[] = []): boolean {
  return IMPORTANT_PATTERN.test(`${name} ${tags.join(' ')}`);
}

export function inferTrackingMode(
  category: ItemCategory,
  expiryDate: string,
  name = '',
  tags: string[] = []
): TrackingMode {
  if (expiryDate) return 'expiry';
  if (prefersLocationOnlyTracking(name, tags)) {
    return 'memory';
  }
  if (
    category === 'food' ||
    category === 'medicine' ||
    CONSUMABLE_PATTERN.test(`${name} ${tags.join(' ')}`)
  ) {
    return 'stock';
  }
  return 'memory';
}

export function isActiveItem(item: Pick<ItemRecord, 'status'>): boolean {
  return item.status === 'active';
}

export function isExpiryManagedItem(
  item: Pick<ItemRecord, 'category' | 'trackingMode' | 'expiryDate'>
): boolean {
  return (
    item.category === 'food' ||
    item.category === 'medicine' ||
    item.trackingMode === 'expiry' ||
    Boolean(item.expiryDate)
  );
}

export function itemCategoryLabel(category: ItemCategory): string {
  if (category === 'food') return '食品';
  if (category === 'medicine') return '药品';
  return '普通物品';
}

export function trackingModeLabel(mode: TrackingMode): string {
  if (mode === 'stock') return '余量记忆';
  if (mode === 'expiry') return '临期跟踪';
  return '位置记忆';
}

export function stockLevelLabel(level: StockLevel): string {
  if (level === 'available') return '确认还有';
  if (level === 'low') return '不多了';
  return '余量不确定';
}

export function itemStatusLabel(
  status: ItemStatus,
  category: ItemCategory = 'general'
): string {
  if (status === 'finished') {
    return category === 'food' ? '已吃完' : '已用完';
  }
  if (status === 'discarded') return '已丢弃';
  if (status === 'archived') return '不再记录';
  return '仍在记录';
}

export function finishActionLabel(
  category: ItemCategory,
  mode: TrackingMode
): string {
  if (mode === 'memory') return '不再记录';
  return category === 'food' ? '吃完了' : '用完了';
}

export function quantityLabel(
  item: Pick<
    ItemRecord,
    'quantity' | 'quantityUnit' | 'stockLevel' | 'trackingMode'
  >
): string {
  if (
    item.trackingMode === 'memory' &&
    (item.quantity === null ||
      (item.quantity === 1 && !item.quantityUnit.trim()))
  ) {
    return '';
  }
  if (item.quantity !== null) {
    return `${item.quantity}${item.quantityUnit || '件'}`;
  }
  return stockLevelLabel(item.stockLevel);
}
