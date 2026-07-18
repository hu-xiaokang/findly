import { getDatabase } from '../../services/database';
import { countLocationContents } from '../../utils/location';

Page({
  data: {
    locations: [] as any[],
    totalLocations: 0,
    totalItems: 0
  },

  onShow() {
    const database = getDatabase();
    const locations = database.locations
      .filter((location) => !location.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
      .map((location) => ({
        ...location,
        ...countLocationContents(location.id, database.locations, database.items)
      }));
    this.setData({
      locations,
      totalLocations: database.locations.length,
      totalItems: database.items.filter((item) => item.status === 'active').length
    });
  },

  openLocation(event: any) {
    wx.navigateTo({
      url: `/pages/location-detail/index?id=${event.currentTarget.dataset.id}`
    });
  },

  addLocation() {
    wx.navigateTo({ url: '/pages/location-form/index?mode=add' });
  },

  openAiLocationCreate() {
    wx.navigateTo({ url: '/pages/ai-location-input/index' });
  }
});
