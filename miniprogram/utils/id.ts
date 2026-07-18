let sequence = 0;

export function createId(
  prefix: 'loc' | 'item' | 'activity' | 'appearance' | 'operation'
): string {
  sequence = (sequence + 1) % 10000;
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${time}_${sequence.toString(36)}_${random}`;
}
