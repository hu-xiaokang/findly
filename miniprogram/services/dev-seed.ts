import {
  clearDatabase,
  commitDatabaseSnapshot,
  createItem,
  createLocation,
  getDatabase
} from './database';

function dateAfter(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function seedDevelopmentData(): void {
  clearDatabase();
  const home = createLocation({
    name: '家',
    parentId: null,
    type: '住所',
    imagePath: '',
    remark: ''
  });
  const bedroom = createLocation({
    name: '主卧',
    parentId: home.id,
    type: '房间',
    imagePath: '',
    remark: ''
  });
  const wardrobe = createLocation({
    name: '衣柜',
    parentId: bedroom.id,
    type: '柜子',
    imagePath: '',
    remark: ''
  });
  const fileBag = createLocation({
    name: '文件袋',
    parentId: wardrobe.id,
    type: '文件袋',
    imagePath: '',
    remark: '柜子第二层'
  });
  const kitchen = createLocation({
    name: '厨房',
    parentId: home.id,
    type: '房间',
    imagePath: '',
    remark: ''
  });
  const fridge = createLocation({
    name: '冰箱',
    parentId: kitchen.id,
    type: '冰箱',
    imagePath: '',
    remark: ''
  });
  const bathroom = createLocation({
    name: '卫生间',
    parentId: home.id,
    type: '房间',
    imagePath: '',
    remark: ''
  });
  const cabinet = createLocation({
    name: '洗手台柜',
    parentId: bathroom.id,
    type: '柜子',
    imagePath: '',
    remark: ''
  });

  const passport = createItem({
    name: '护照',
    locationId: fileBag.id,
    imagePath: '',
    category: 'general',
    trackingMode: 'memory',
    important: true,
    tags: ['证件'],
    remark: ''
  });
  createItem({
    name: '社保卡',
    locationId: fileBag.id,
    imagePath: '',
    category: 'general',
    trackingMode: 'memory',
    important: true,
    tags: ['证件'],
    remark: '柜子第二层'
  });
  const tissue = createItem({
    name: '抽纸',
    locationId: cabinet.id,
    imagePath: '',
    trackingMode: 'stock',
    stockLevel: 'low',
    quantity: null,
    quantityUnit: '包',
    tags: ['日用品']
  });
  createItem({
    name: '牛奶',
    locationId: fridge.id,
    imagePath: '',
    category: 'food',
    trackingMode: 'expiry',
    stockLevel: 'available',
    quantity: 2,
    quantityUnit: '盒',
    expiryDate: dateAfter(3),
    expiryPrecision: 'day',
    remindDays: 7
  });
  createItem({
    name: '布洛芬',
    locationId: fileBag.id,
    imagePath: '',
    category: 'medicine',
    trackingMode: 'expiry',
    stockLevel: 'available',
    quantity: null,
    quantityUnit: '盒',
    expiryDate: dateAfter(45),
    expiryPrecision: 'day',
    remindDays: 30,
    tags: ['常用药']
  });

  const database = getDatabase();
  const staleAt = Date.now() - 420 * 24 * 60 * 60 * 1000;
  const agingAt = Date.now() - 70 * 24 * 60 * 60 * 1000;
  database.items = database.items.map((item) => {
    if (item.id === passport.id) return { ...item, lastConfirmedAt: staleAt };
    if (item.id === tissue.id) return { ...item, lastConfirmedAt: agingAt };
    return item;
  });
  commitDatabaseSnapshot(database, database.revision);
}
