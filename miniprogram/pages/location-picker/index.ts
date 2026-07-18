import { getDatabase } from '../../services/database';
import {
  buildLocationPath,
  getBreadcrumbs,
  getDescendantIds
} from '../../utils/location';

Page({
  data: {
    currentId: '',
    currentName: '全部位置',
    breadcrumbs: [] as any[],
    children: [] as any[],
    canSelectCurrent: false,
    allowRoot: false,
    mode: 'item'
  },

  onLoad(options: any) {
    const allowRoot = options.allowRoot === '1';
    const excludeId = String(options.excludeId || '');
    const database = getDatabase();
    (this as any)._excludeIds = excludeId
      ? getDescendantIds(excludeId, database.locations, true)
      : new Set<string>();
    (this as any)._eventChannel = this.getOpenerEventChannel();
    this.setData(
      {
        allowRoot,
        mode: options.mode || 'item',
        currentId: String(options.startId || '')
      },
      () => this.loadLevel()
    );
  },

  loadLevel() {
    const database = getDatabase();
    const currentId = String(this.data.currentId || '');
    const excluded: Set<string> = (this as any)._excludeIds || new Set<string>();
    const current = currentId
      ? database.locations.find((location) => location.id === currentId)
      : null;
    const safeCurrentId = current ? current.id : '';
    const children = database.locations
      .filter(
        (location) =>
          (location.parentId || '') === safeCurrentId && !excluded.has(location.id)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
      .map((location) => ({
        ...location,
        childCount: database.locations.filter(
          (candidate) => candidate.parentId === location.id && !excluded.has(candidate.id)
        ).length,
        itemCount: database.items.filter(
          (item) => item.status === 'active' && item.locationId === location.id
        ).length
      }));
    const breadcrumbs = current
      ? getBreadcrumbs(current.id, database.locations)
      : [];

    this.setData({
      currentId: safeCurrentId,
      currentName: current ? current.name : '全部位置',
      children,
      breadcrumbs,
      canSelectCurrent:
        safeCurrentId !== ''
          ? !excluded.has(safeCurrentId)
          : Boolean(this.data.allowRoot)
    });
  },

  enterLocation(event: any) {
    this.setData({ currentId: event.currentTarget.dataset.id }, () => this.loadLevel());
  },

  goRoot() {
    this.setData({ currentId: '' }, () => this.loadLevel());
  },

  goBreadcrumb(event: any) {
    this.setData({ currentId: event.currentTarget.dataset.id }, () => this.loadLevel());
  },

  selectCurrent() {
    if (!this.data.canSelectCurrent) return;
    const database = getDatabase();
    const id = String(this.data.currentId || '');
    const name = id ? String(this.data.currentName) : '全部位置';
    const path = id ? buildLocationPath(id, database.locations) : '全部位置';
    const channel = (this as any)._eventChannel;
    if (channel && channel.emit) {
      channel.emit('selected', { id, name, path });
    }
    wx.navigateBack();
  }
});
