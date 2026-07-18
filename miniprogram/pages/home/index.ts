import {
  clearRecentSearches,
  getDatabase,
  recordRecentSearch
} from '../../services/database';
import { collectTags, searchItems } from '../../services/search';
import { getExpiryMeta } from '../../utils/expiry';
import { buildLocationPath, locationMap } from '../../utils/location';
import {
  isActiveItem,
  isExpiryManagedItem,
  itemCategoryLabel,
  itemStatusLabel,
  quantityLabel
} from '../../utils/item';
import { getAiConfigStatus } from '../../services/ai-config';
import { confirmItem, getReviewCandidates } from '../../services/memory';
import { buildMemoryStatement, getMemoryMeta } from '../../utils/memory';

function decorateItem(
  item: any,
  locations: any[],
  searchResult?: any,
  locationsById?: Map<string, any>
) {
  const path =
    (searchResult && searchResult.path) ||
    buildLocationPath(item.locationId, locations, locationsById);
  const memory = searchResult ? searchResult.memory : getMemoryMeta(item);
  return {
    ...item,
    path,
    categoryLabel: itemCategoryLabel(item.category),
    categoryClass: `category-${item.category}`,
    quantityLabel: quantityLabel(item),
    statusLabel: itemStatusLabel(item.status, item.category),
    memory,
    memoryStatement: searchResult
      ? searchResult.statement
      : buildMemoryStatement(item, path, memory),
    expiryMeta: getExpiryMeta(
      item.expiryDate,
      item.remindDays,
      new Date(),
      item.expiryPrecision
    )
  };
}

Page({
  data: {
    query: '',
    recentSearches: [] as string[],
    recentItems: [] as any[],
    importantItems: [] as any[],
    attentionFoods: [] as any[],
    reviewItems: [] as any[],
    results: [] as any[],
    resultCount: 0,
    showResults: false,
    locationFilterId: '',
    locationFilterName: '',
    tagFilter: '',
    tagFilterOptions: ['全部标签'] as string[],
    tagFilterIndex: 0,
    hasLocations: false,
    activeItemCount: 0,
    foodCount: 0,
    foodReminderCount: 0,
    expiredFoodCount: 0
    ,
    reviewCount: 0
  },

  onShow() {
    this.loadData();
  },

  loadData() {
    const database = getDatabase();
    const now = Date.now();
    const locationsById = locationMap(database.locations);
    const activeItems = database.items.filter(isActiveItem);
    const decorated = activeItems.map((item) =>
      decorateItem(item, database.locations, undefined, locationsById)
    );
    const recentItems = [...decorated]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5);
    const importantItems = decorated
      .filter((item) => item.important)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5);
    const allFoods = decorated.filter(isExpiryManagedItem);
    const attentionFoods = allFoods
      .filter(
        (item) =>
          item.expiryMeta.shouldRemind &&
          Number(item.reminderSnoozedUntil || 0) <= now
      )
      .sort(
        (a, b) =>
          a.expiryMeta.sortValue - b.expiryMeta.sortValue ||
          b.updatedAt - a.updatedAt
      );
    const availableTags = collectTags(activeItems);
    const reviewCandidates = getReviewCandidates(99);
    const currentTagIndex = this.data.tagFilter
      ? availableTags.indexOf(this.data.tagFilter) + 1
      : 0;

    this.setData(
      {
        recentSearches: database.settings.recentSearches,
        recentItems,
        importantItems,
        attentionFoods: attentionFoods.slice(0, 3),
        reviewItems: reviewCandidates
          .slice(0, 3)
          .map((item) =>
            decorateItem(item, database.locations, undefined, locationsById)
          ),
        tagFilterOptions: ['全部标签', ...availableTags],
        tagFilterIndex: Math.max(0, currentTagIndex),
        hasLocations: database.locations.length > 0,
        activeItemCount: activeItems.length,
        foodCount: allFoods.length,
        foodReminderCount: attentionFoods.length,
        expiredFoodCount: attentionFoods.filter(
          (item) => item.expiryMeta.state === 'expired'
        ).length,
        reviewCount: reviewCandidates.length
      },
      () => this.refreshResults()
    );
  },

  onQueryInput(event: any) {
    this.setData({ query: event.detail.value }, () => this.refreshResults());
  },

  onSearchConfirm() {
    const query = String(this.data.query || '').trim();
    if (query) recordRecentSearch(query);
    this.loadData();
  },

  useRecentSearch(event: any) {
    const query = event.currentTarget.dataset.query;
    this.setData({ query }, () => {
      recordRecentSearch(query);
      this.loadData();
    });
  },

  clearRecent() {
    wx.showModal({
      title: '清空最近搜索？',
      content: '只会清除搜索词，不会删除物品。',
      success: (result: any) => {
        if (!result.confirm) return;
        clearRecentSearches();
        this.setData({ recentSearches: [] });
      }
    });
  },

  refreshResults() {
    const database = getDatabase();
    const query = String(this.data.query || '').trim();
    const locationFilterId = String(this.data.locationFilterId || '');
    const tagFilter = String(this.data.tagFilter || '');
    const showResults = Boolean(query || locationFilterId || tagFilter);
    const results = showResults
      ? searchItems(query, database.items, database.locations, {
          locationId: locationFilterId || undefined,
          tag: tagFilter || undefined
        }).map((result) =>
          decorateItem(result.item, database.locations, result)
        )
      : [];

    this.setData({
      showResults,
      results,
      resultCount: results.length
    });
  },

  chooseLocationFilter() {
    wx.navigateTo({
      url: '/pages/location-picker/index?mode=filter',
      events: {
        selected: (selection: any) => {
          this.setData(
            {
              locationFilterId: selection.id,
              locationFilterName: selection.name
            },
            () => this.refreshResults()
          );
        }
      }
    });
  },

  onTagFilterChange(event: any) {
    const index = Number(event.detail.value);
    const options = this.data.tagFilterOptions as string[];
    this.setData(
      {
        tagFilterIndex: index,
        tagFilter: index === 0 ? '' : options[index]
      },
      () => this.refreshResults()
    );
  },

  clearLocationFilter() {
    this.setData(
      { locationFilterId: '', locationFilterName: '' },
      () => this.refreshResults()
    );
  },

  clearTagFilter() {
    this.setData(
      { tagFilter: '', tagFilterIndex: 0 },
      () => this.refreshResults()
    );
  },

  openItem(event: any) {
    const query = String(this.data.query || '').trim();
    if (query) recordRecentSearch(query);
    wx.navigateTo({
      url: `/pages/item-detail/index?id=${event.currentTarget.dataset.id}`
    });
  },

  openExpiry() {
    wx.navigateTo({ url: '/pages/expiry/index' });
  },

  openReview() {
    wx.navigateTo({ url: '/pages/review/index' });
  },

  confirmResult(event: any) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    try {
      confirmItem(id, { source: 'search' });
      wx.showToast({ title: '已确认', icon: 'success' });
      this.loadData();
    } catch (error: any) {
      wx.showToast({ title: error.message || '确认失败', icon: 'none' });
    }
  },

  openAiInput() {
    const status = getAiConfigStatus();
    if (status.verified) {
      wx.navigateTo({ url: '/pages/ai-input/index' });
      return;
    }
    wx.showModal({
      title: '先设置一句话录入',
      content: '填写自己的模型名称和 API Key，并完成一次验证。',
      confirmText: '去设置',
      success: (result: any) => {
        if (result.confirm) {
          wx.navigateTo({ url: '/pages/ai-settings/index' });
        }
      }
    });
  },

  openAddMenu() {
    wx.showActionSheet({
      itemList: ['记普通物品', '记食品或药品', '✦ 一句话录入'],
      success: (result: any) => {
        if (result.tapIndex === 0) this.addItem();
        if (result.tapIndex === 1) this.addFood();
        if (result.tapIndex === 2) this.openAiInput();
      }
    });
  },

  addItem() {
    this.openItemForm('general');
  },

  addFood() {
    this.openItemForm('food');
  },

  openItemForm(category: 'general' | 'food') {
    if (!this.data.hasLocations) {
      wx.showModal({
        title: '先创建一个位置',
        content: '物品需要放在一个位置中，可以先从冰箱、柜子或抽屉开始。',
        confirmText: '创建位置',
        success: (result: any) => {
          if (result.confirm) {
            wx.navigateTo({
              url: '/pages/location-form/index?mode=add&continueToItem=1'
            });
          }
        }
      });
      return;
    }
    wx.navigateTo({
      url: `/pages/item-form/index?mode=add&category=${category}`
    });
  }
});
