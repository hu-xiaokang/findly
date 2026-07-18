export interface NormalizedAiLocation {
  segments: string[];
  remark: string;
  movedDetails: string[];
}

const ENTITY_NAME_PATTERN =
  /(房间|卧室|客厅|厨房|餐厅|书房|阳台|卫生间|洗手间|储物间|车库|柜|柜子|衣柜|橱柜|抽屉|箱|箱子|收纳箱|盒|盒子|架|架子|置物架|书架|桌|书桌|床|袋|袋子|文件袋|格|格子|篮|篮子|包|行李箱|保险箱)$/;

const ENTRY_SUFFIX_PATTERN = /(里面|内部|里|内|中)$/;
const LAYER_DETAIL_SOURCE =
  '(?:倒数)?第[一二三四五六七八九十百两0-9]+层|最上层|最下层|顶层|底层|上层|下层|中层|中间层';
const LAYER_DETAIL_PATTERN = new RegExp(`^(?:${LAYER_DETAIL_SOURCE})$`);
const LEADING_LAYER_DETAIL_PATTERN = new RegExp(
  `^(${LAYER_DETAIL_SOURCE})(.+)$`
);
const TRAILING_LAYER_DETAIL_PATTERN = new RegExp(
  `^(.+?)(${LAYER_DETAIL_SOURCE})$`
);
const INFIX_LAYER_DETAIL_PATTERN = new RegExp(
  `^(.+?)(${LAYER_DETAIL_SOURCE})(.+)$`
);

const PLACEMENT_DETAILS = [
  '最上方',
  '最下方',
  '最里面',
  '最外面',
  '最左边',
  '最右边',
  '靠左边',
  '靠右边',
  '靠里面',
  '靠外面',
  '上方',
  '下方',
  '顶部',
  '底部',
  '左侧',
  '右侧',
  '左边',
  '右边',
  '前面',
  '后面',
  '靠左',
  '靠右',
  '靠里',
  '靠外',
  '靠窗',
  '靠门'
];

const QUALIFIER_PATTERN =
  /^(最上方|最下方|最里面|最外面|最左边|最右边|靠左边|靠右边|靠里面|靠外面|上方|下方|顶部|底部|左侧|右侧|左边|右边|前面|后面|靠左|靠右|靠里|靠外|靠窗|靠门|第[一二三四五六七八九十百0-9]+个)$/;

function isEntityName(value: string): boolean {
  return ENTITY_NAME_PATTERN.test(value.trim());
}

function stripEntrySuffix(value: string): string {
  const normalized = value.trim();
  if (/(最里面|靠里面)$/.test(normalized)) return normalized;
  const stripped = normalized.replace(ENTRY_SUFFIX_PATTERN, '').trim();
  return stripped || normalized;
}

function joinQualifierAndEntity(qualifier: string, entity: string): string {
  const connector = /^靠(窗|门)$/.test(qualifier) ? '的' : '';
  return `${qualifier}${connector}${entity}`;
}

function appendPlacementDetails(
  existingRemark: string | null,
  details: string[]
): string {
  const parts = String(existingRemark || '')
    .split(/[；;]/)
    .map((item) => item.trim())
    .filter(Boolean);
  details.forEach((detail) => {
    if (!parts.some((part) => part === detail || part.includes(detail))) {
      parts.push(detail);
    }
  });
  return parts.join('；');
}

function isPlacementDetail(value: string): boolean {
  return PLACEMENT_DETAILS.includes(value) || LAYER_DETAIL_PATTERN.test(value);
}

export function normalizeAiLocationDetails(
  inputSegments: string[],
  existingRemark: string | null
): NormalizedAiLocation {
  const source = inputSegments.map((item) => String(item || '').trim()).filter(Boolean);
  const segments: string[] = [];
  const movedDetails: string[] = [];

  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1]
      ? stripEntrySuffix(source[index + 1])
      : '';

    if (QUALIFIER_PATTERN.test(current) && next && isEntityName(next)) {
      segments.push(joinQualifierAndEntity(current, next));
      index += 1;
      continue;
    }

    if (isPlacementDetail(current)) {
      movedDetails.push(current);
      continue;
    }

    const withoutEntrySuffix = stripEntrySuffix(current);
    const infixLayer = withoutEntrySuffix.match(INFIX_LAYER_DETAIL_PATTERN);
    if (infixLayer) {
      const parentEntity = infixLayer[1].replace(/的$/, '').trim();
      const childEntity = infixLayer[3].replace(/^的/, '').trim();
      if (isEntityName(parentEntity) && isEntityName(childEntity)) {
        segments.push(parentEntity, childEntity);
        movedDetails.push(infixLayer[2]);
        continue;
      }
    }

    const leadingLayer = withoutEntrySuffix.match(
      LEADING_LAYER_DETAIL_PATTERN
    );
    if (
      leadingLayer &&
      isEntityName(leadingLayer[2].replace(/^的/, '').trim())
    ) {
      segments.push(leadingLayer[2].replace(/^的/, '').trim());
      movedDetails.push(leadingLayer[1]);
      continue;
    }

    const trailingLayer = withoutEntrySuffix.match(
      TRAILING_LAYER_DETAIL_PATTERN
    );
    if (trailingLayer && isEntityName(trailingLayer[1].trim())) {
      segments.push(trailingLayer[1].trim());
      movedDetails.push(trailingLayer[2]);
      continue;
    }

    let split = false;
    for (const detail of PLACEMENT_DETAILS) {
      if (!withoutEntrySuffix.endsWith(detail)) continue;
      const entity = withoutEntrySuffix.slice(0, -detail.length).trim();
      if (!entity || !isEntityName(entity)) continue;
      segments.push(entity);
      movedDetails.push(detail);
      split = true;
      break;
    }
    if (!split) segments.push(withoutEntrySuffix);
  }

  return {
    segments,
    remark: appendPlacementDetails(existingRemark, movedDetails),
    movedDetails
  };
}
